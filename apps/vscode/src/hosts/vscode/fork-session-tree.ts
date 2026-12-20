/**
 * Fork: the Sessions view, a tree under the chat in Arbor's side bar.
 *
 * Every task that is live (shown, working in the background, waiting for the user) and the recent saved
 * ones, each with its agent team, subagent and teammate sessions, the commands it left running and its
 * continue timers. A row opens its task; its buttons send it a message or stop it.
 */

import * as vscode from "vscode"
import { ExtensionRegistryInfo } from "@/registry"
import type { Controller } from "@/sdk/SdkController"
import { CoalescedReload } from "@/sdk/sdk-coalesced-reload"
import type { SessionTreeNode } from "@/sdk/sdk-session-tree"
import { Logger } from "@/shared/services/Logger"

/** How often the view reloads while it is visible (child sessions don't always send events). */
const POLL_MS = 5_000
/** With nothing live, only another window can have changed something. */
const IDLE_POLL_MS = 60_000
/** Changes that come together reload the view once. */
const DEBOUNCE_MS = 300

function iconFor(node: SessionTreeNode): vscode.ThemeIcon {
	const color = (id: string) => new vscode.ThemeColor(id)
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
			return new vscode.ThemeIcon(node.kind === "task" ? "comment-discussion" : "person")
	}
}

function contextValueFor(node: SessionTreeNode): string {
	// e.g. "arbor.task.running", matched by the view/item/context menus in package.json.
	return `arbor.${node.kind}.${node.status ?? "none"}`
}

export class SessionTreeProvider implements vscode.TreeDataProvider<SessionTreeNode>, vscode.Disposable {
	private roots: SessionTreeNode[] | undefined
	private readonly emitter = new vscode.EventEmitter<SessionTreeNode | undefined>()
	readonly onDidChangeTreeData = this.emitter.event
	private readonly reload = new CoalescedReload(() => this.load(), DEBOUNCE_MS)

	constructor(private readonly getController: () => Controller | undefined) {}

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
			this.roots = (await this.getController()?.getSessionTree()) ?? []
		} catch (error) {
			Logger.error("[SessionTree] Failed to load the sessions:", error)
			this.roots = this.roots ?? []
		}
		this.loadedAt = performance.now()
		this.emitter.fire(undefined)
	}

	getTreeItem(node: SessionTreeNode): vscode.TreeItem {
		const expanded = node.kind === "task" ? node.status !== "saved" && node.children.length > 0 : node.children.length > 0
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
		} else if (node.kind !== "timer") {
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
export function registerSessionTree(context: vscode.ExtensionContext, getController: () => Controller | undefined): void {
	const { commands, views } = ExtensionRegistryInfo
	const provider = new SessionTreeProvider(getController)
	const view = vscode.window.createTreeView(views.SessionTree, { treeDataProvider: provider, showCollapseAll: true })
	context.subscriptions.push(provider, view)

	// A hidden view isn't reloaded; it catches up when it is shown.
	const refreshIfVisible = () => {
		if (view.visible) {
			provider.refresh()
		}
	}

	// Follow the controller's changes; it can be replaced, so subscribe again when it is.
	let subscribed: Controller | undefined
	let unsubscribe: (() => void) | undefined
	const follow = () => {
		const controller = getController()
		if (controller && controller !== subscribed) {
			unsubscribe?.()
			subscribed = controller
			unsubscribe = controller.onSessionsChanged(refreshIfVisible)
			refreshIfVisible()
		}
	}
	follow()
	const poll = setInterval(() => {
		follow()
		if (provider.hasLive() || performance.now() - provider.loadedAt >= IDLE_POLL_MS) {
			refreshIfVisible()
		}
	}, POLL_MS)
	context.subscriptions.push(
		{ dispose: () => clearInterval(poll) },
		{ dispose: () => unsubscribe?.() },
		view.onDidChangeVisibility((event) => {
			if (event.visible) {
				provider.refresh()
			}
		}),
	)

	const withController = async (action: (controller: Controller) => Promise<void>) => {
		const controller = getController()
		if (!controller) {
			void vscode.window.showWarningMessage("Arbor isn't ready yet.")
			return
		}
		try {
			await action(controller)
		} catch (error) {
			void vscode.window.showErrorMessage(`Arbor: ${error instanceof Error ? error.message : String(error)}`)
		} finally {
			provider.refresh()
		}
	}

	context.subscriptions.push(
		vscode.commands.registerCommand(commands.SessionsRefresh, () => provider.refresh()),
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
