/**
 * Fork: the Sessions view, the whole of Arbor's side bar.
 *
 * Every task, grouped by what needs the user, what works and when it was last used, each with its agent team,
 * subagent and teammate sessions, the commands it left running and its continue timers. A row opens its task
 * in its own tab; its buttons send it a message, stop, rename or delete it.
 */

import * as vscode from "vscode"
import { ExtensionRegistryInfo } from "@/registry"
import type { Controller } from "@/sdk/SdkController"
import { CoalescedReload } from "@/sdk/sdk-coalesced-reload"
import { ago, type SessionTreeNode } from "@/sdk/sdk-session-tree"
import { Logger } from "@/shared/services/Logger"
import type { ChatTabs } from "./fork-chat-tabs"

/** How often the view reloads while it is visible (child sessions don't always send events). */
const POLL_MS = 5_000
/** With nothing live, only another window can have changed something. */
const IDLE_POLL_MS = 60_000
/** Changes that come together reload the view once. */
const DEBOUNCE_MS = 300

function iconFor(node: SessionTreeNode): vscode.ThemeIcon | undefined {
	const color = (id: string) => new vscode.ThemeColor(id)
	if (node.kind === "group") {
		return undefined
	}
	if (node.kind === "command") {
		return new vscode.ThemeIcon("terminal", color("charts.blue"))
	}
	if (node.kind === "timer") {
		return new vscode.ThemeIcon("watch", color("charts.purple"))
	}
	if (node.kind === "team") {
		return new vscode.ThemeIcon("organization", node.status === "running" ? color("charts.blue") : undefined)
	}
	switch (node.status) {
		case "running":
			return new vscode.ThemeIcon("sync~spin", color("charts.blue"))
		case "waiting":
			return new vscode.ThemeIcon("bell-dot", color("charts.yellow"))
		case "idle":
			return new vscode.ThemeIcon("circle-large-outline", color("charts.green"))
		case "failed":
			return new vscode.ThemeIcon("error", color("charts.red"))
		case "cancelled":
			return new vscode.ThemeIcon("circle-slash")
		case "done":
			return new vscode.ThemeIcon("pass", color("charts.green"))
		default:
			if (node.kind !== "task") {
				return new vscode.ThemeIcon("person")
			}
			return node.displayed
				? new vscode.ThemeIcon("comment-discussion", color("charts.green"))
				: new vscode.ThemeIcon("comment")
	}
}

function contextValueFor(node: SessionTreeNode): string {
	// e.g. "arbor.task.running", matched by the view/item/context menus in package.json.
	return `arbor.${node.kind}.${node.status ?? "none"}`
}

export class SessionTreeProvider implements vscode.TreeDataProvider<SessionTreeNode>, vscode.Disposable {
	private roots: SessionTreeNode[] | undefined
	private parents = new Map<string, SessionTreeNode>()
	private readonly emitter = new vscode.EventEmitter<SessionTreeNode | undefined>()
	readonly onDidChangeTreeData = this.emitter.event
	private readonly reload = new CoalescedReload(() => this.load(), DEBOUNCE_MS)

	constructor(
		private readonly controller: Controller,
		private readonly onLoaded: (tasks: SessionTreeNode[]) => void,
	) {}

	/** The task rows in the order they are shown. */
	/** Every task row, sub tasks (under their parent) too. */
	tasks(): SessionTreeNode[] {
		const withSubtasks = (node: SessionTreeNode): SessionTreeNode[] => [
			node,
			...node.children.filter((child) => child.kind === "task").flatMap(withSubtasks),
		]
		return (this.roots ?? []).flatMap((group) => group.children).flatMap(withSubtasks)
	}

	getParent(node: SessionTreeNode): SessionTreeNode | undefined {
		return this.parents.get(node.id)
	}

	/** Whether the last rows had something live: a task, agent or command that works or waits, or a timer. */
	hasLive(): boolean {
		const live = (node: SessionTreeNode): boolean =>
			node.kind === "timer" || node.status === "running" || node.status === "waiting" || node.children.some(live)
		return this.roots?.some(live) ?? false
	}

	/** When the rows were last loaded, in performance.now() time. */
	loadedAt = 0

	/** Reloads the rows soon (changes that come together reload once, and reloads never overlap). */
	refresh(): void {
		this.reload.request()
	}

	private async load(): Promise<void> {
		try {
			this.roots = await this.controller.getSessionTree()
			this.parents = new Map()
			const index = (parent: SessionTreeNode) => {
				for (const child of parent.children) {
					this.parents.set(child.id, parent)
					index(child)
				}
			}
			this.roots.forEach(index)
		} catch (error) {
			Logger.error("[SessionTree] Failed to load the sessions:", error)
			this.roots = this.roots ?? []
		}
		this.loadedAt = performance.now()
		this.emitter.fire(undefined)
		this.onLoaded(this.tasks())
	}

	getTreeItem(node: SessionTreeNode): vscode.TreeItem {
		const expanded =
			node.kind === "group" ? node.id !== "group:older" : node.kind !== "task" || (!!node.status && node.status !== "saved")
		const item = new vscode.TreeItem(
			node.label,
			node.children.length === 0
				? vscode.TreeItemCollapsibleState.None
				: expanded
					? vscode.TreeItemCollapsibleState.Expanded
					: vscode.TreeItemCollapsibleState.Collapsed,
		)
		item.id = node.id
		item.description = node.description
		item.tooltip = node.tooltip
		item.iconPath = iconFor(node)
		item.contextValue = contextValueFor(node)
		if (node.kind === "command" && node.logPath) {
			item.command = {
				command: ExtensionRegistryInfo.commands.SessionsOpenLog,
				title: "Open output",
				arguments: [node],
			}
		} else if (node.kind !== "timer" && node.kind !== "group") {
			item.command = { command: ExtensionRegistryInfo.commands.SessionsOpen, title: "Open task", arguments: [node] }
		}
		return item
	}

	async getChildren(node?: SessionTreeNode): Promise<SessionTreeNode[]> {
		if (node) {
			return node.children
		}
		if (!this.roots) {
			await this.reload.now()
		}
		return this.roots ?? []
	}

	dispose(): void {
		this.reload.dispose()
		this.emitter.dispose()
	}
}

/** Registers the Sessions view and its commands. */
export function registerSessionTree(context: vscode.ExtensionContext, controller: Controller, chatTabs: ChatTabs): void {
	const { commands, views } = ExtensionRegistryInfo
	const provider = new SessionTreeProvider(controller, (tasks) => {
		for (const task of tasks) {
			chatTabs.setTitle(task.taskId, task.label)
		}
		selectActive()
	})
	const view = vscode.window.createTreeView(views.SessionTree, { treeDataProvider: provider, showCollapseAll: true })
	context.subscriptions.push(provider, view)

	// A hidden view isn't reloaded; it catches up when it is shown.
	const refreshIfVisible = () => {
		if (view.visible) {
			provider.refresh()
		}
	}

	// The row of the tab in front is the selected one.
	function selectActive(): void {
		const taskId = chatTabs.activeTaskId()
		const node = taskId && provider.tasks().find((task) => task.taskId === taskId)
		if (view.visible && node && view.selection[0]?.id !== node.id) {
			view.reveal(node, { select: true, focus: false }).then(undefined, (error) => {
				Logger.debug(`[SessionTree] Could not select the active session: ${error}`)
			})
		}
	}

	const unsubscribe = controller.onSessionsChanged(refreshIfVisible)
	const poll = setInterval(() => {
		if (provider.hasLive() || performance.now() - provider.loadedAt >= IDLE_POLL_MS) {
			refreshIfVisible()
		}
	}, POLL_MS)
	context.subscriptions.push(
		{ dispose: () => clearInterval(poll) },
		{ dispose: unsubscribe },
		chatTabs.onDidChangeActive(selectActive),
		view.onDidChangeVisibility((event) => {
			if (event.visible) {
				provider.refresh()
			}
		}),
	)

	const withController = async (action: (controller: Controller) => Promise<void>) => {
		try {
			await action(controller)
		} catch (error) {
			void vscode.window.showErrorMessage(`Arbor: ${error instanceof Error ? error.message : String(error)}`)
		} finally {
			provider.refresh()
		}
	}

	/** The next or previous session that is open or live, in the list's order. */
	const step = (by: 1 | -1) =>
		withController(async (controller) => {
			if (provider.tasks().length === 0) {
				await provider.getChildren()
			}
			const open = provider.tasks().filter((task) => task.displayed || (task.status && task.status !== "saved"))
			if (open.length === 0) {
				return
			}
			const at = open.findIndex((task) => task.taskId === chatTabs.activeTaskId())
			const next = at < 0 ? (by > 0 ? 0 : open.length - 1) : (at + by + open.length) % open.length
			await controller.openTask(open[next].taskId)
		})

	context.subscriptions.push(
		vscode.commands.registerCommand(commands.SessionsRefresh, () => provider.refresh()),
		vscode.commands.registerCommand(commands.SessionsSearch, () =>
			withController(async (controller) => {
				const now = Date.now()
				const items = controller.listTasks().then((tasks) =>
					tasks.map((task) => ({
						label: task.title.replace(/\s+/g, " ").trim().slice(0, 120),
						description: ago(task.updatedMs, now),
						detail: task.cwd,
						taskId: task.id,
					})),
				)
				const picked = await vscode.window.showQuickPick<vscode.QuickPickItem & { taskId: string }>(items, {
					title: "Sessions",
					placeHolder: "Search your sessions by name or folder",
					matchOnDetail: true,
				})
				if (picked) {
					await controller.openTask(picked.taskId)
				}
			}),
		),
		vscode.commands.registerCommand(commands.SessionsNext, () => step(1)),
		vscode.commands.registerCommand(commands.SessionsPrevious, () => step(-1)),
		vscode.commands.registerCommand(commands.SessionsNewSubtask, (node?: SessionTreeNode) =>
			withController(async (controller) => {
				const target = node ?? view.selection[0]
				if (target?.kind !== "task") {
					return
				}
				const saved = (await controller.listTasks()).find((task) => task.id === target.taskId)
				await chatTabs.openSubtask({ id: target.taskId, title: saved?.title || target.label }, saved?.cwd)
			}),
		),
		vscode.commands.registerCommand(commands.SessionsRename, (node?: SessionTreeNode) =>
			withController(async (controller) => {
				const target = node ?? view.selection[0]
				if (target?.kind !== "task") {
					return
				}
				const title = await vscode.window.showInputBox({ title: "Rename session", value: target.label })
				if (title?.trim()) {
					await controller.renameTask(target.taskId, title.trim())
				}
			}),
		),
		vscode.commands.registerCommand(commands.SessionsDelete, (node?: SessionTreeNode) =>
			withController(async (controller) => {
				const target = node ?? view.selection[0]
				if (target?.kind !== "task") {
					return
				}
				const working = target.status === "running" || target.status === "waiting"
				const answer = await vscode.window.showWarningMessage(
					`Delete "${target.label}"? ${working ? "It still works and is stopped. " : ""}Its conversation is gone for good.`,
					{ modal: true },
					"Delete",
				)
				if (answer === "Delete") {
					await controller.deleteTaskFromState(target.taskId)
				}
			}),
		),
		vscode.commands.registerCommand(commands.SessionsOpen, (node?: SessionTreeNode) =>
			withController(async (controller) => {
				if (node?.taskId) {
					await controller.openTask(node.taskId)
				}
			}),
		),
		vscode.commands.registerCommand(commands.SessionsSend, (node?: SessionTreeNode) =>
			withController(async (controller) => {
				if (!node?.taskId) {
					return
				}
				const forChild = node.kind === "subagent" || node.kind === "teammate"
				const text = await vscode.window.showInputBox({
					title: `Message for ${node.label}`,
					prompt: forChild
						? "It goes to the task that runs this agent, which passes it on."
						: node.status === "running" || node.status === "waiting"
							? "It goes in at the task's next step."
							: "The task carries on with it (a saved task is resumed in the background).",
					placeHolder: "Type a message",
					ignoreFocusOut: true,
				})
				if (!text?.trim()) {
					return
				}
				const message = forChild ? `[For your ${node.kind} ${node.label}, from the user]\n${text.trim()}` : text.trim()
				const how = await controller.sendUserMessageToTask(node.taskId, message)
				vscode.window.setStatusBarMessage(`Arbor: message sent, ${how}.`, 5_000)
			}),
		),
		vscode.commands.registerCommand(commands.SessionsStop, (node?: SessionTreeNode) =>
			withController(async (controller) => {
				if (!node?.taskId) {
					return
				}
				const answer = await vscode.window.showWarningMessage(
					`Stop "${node.label}"? Its turn is cancelled; the task stays in your history.`,
					{ modal: true },
					"Stop",
				)
				if (answer === "Stop") {
					await controller.stopTask(node.taskId)
				}
			}),
		),
		vscode.commands.registerCommand(commands.SessionsCancelTimer, (node?: SessionTreeNode) =>
			withController(async (controller) => {
				if (node?.timerId && !controller.cancelContinueTimer(node.timerId)) {
					void vscode.window.showInformationMessage("Arbor: that timer has already fired or was cancelled.")
				}
			}),
		),
		vscode.commands.registerCommand(commands.SessionsOpenLog, async (node?: SessionTreeNode) => {
			if (node?.logPath) {
				await vscode.window.showTextDocument(vscode.Uri.file(node.logPath), { preview: true })
			}
		}),
	)
}
