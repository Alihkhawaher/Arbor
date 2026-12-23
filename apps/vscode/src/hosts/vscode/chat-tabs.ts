/**
 * A tab per session. Every session opens in its own editor tab.
 *
 * A tab is a webview panel with the chat page and one controller (sdk-session-controllers.ts). Closing a tab
 * while its session works leaves the session running; opening it again shows it where it is. Tabs come back
 * after VS Code reloads: the page keeps its task's id (webview-ui/src/hooks/useKeepTaskId.ts).
 */

import { sendChatButtonClickedEvent } from "@core/controller/ui/subscribeToChatButtonClicked"
import { sendShowWebviewEvent } from "@core/controller/ui/subscribeToShowWebview"
import { WebviewProvider } from "@core/webview"
import * as vscode from "vscode"
import { closeStreamsOf, handleGrpcRequest, handleGrpcRequestCancel, waitForStream } from "@/core/controller/grpc-handler"
import { StateManager } from "@/core/storage/StateManager"
import { HostProvider } from "@/hosts/host-provider"
import type { Project } from "@/sdk/projects"
import { Controller, type SessionRouter, type SessionTabView } from "@/sdk/SdkController"
import { SessionControllers } from "@/sdk/sdk-session-controllers"
import type { ParentTask } from "@/sdk/subtasks"
import { taskAsking } from "@/sdk/task-asking"
import type { ExtensionMessage, SettingsNavigation } from "@/shared/ExtensionMessage"
import { Logger } from "@/shared/services/Logger"
import type { Settings } from "@/shared/storage/state-keys"
import type { Asking } from "@/shared/task-asking"
import type { WebviewMessage } from "@/shared/WebviewMessage"
import { isDirectory } from "@/utils/fs"
import { CHAT_VIEW_TYPE, SETTINGS_VIEW_TYPE } from "./chat-column"

const NEW_SESSION_TITLE = "New session"
const SETTINGS_TITLE = "Arbor Settings"
const MAX_TITLE = 32

function shortTitle(title: string | undefined): string {
	const line = (title ?? "").replace(/\s+/g, " ").trim()
	return line.length > MAX_TITLE ? `${line.slice(0, MAX_TITLE - 1).trimEnd()}…` : line
}

/** One session's tab. */
export class ChatTab extends WebviewProvider implements SessionTabView {
	private closed = false
	/** The icon the tab shows now (under assets/icons). */
	icon = "arbor-color.svg"

	constructor(
		context: vscode.ExtensionContext,
		controller: Controller,
		readonly panel: vscode.WebviewPanel,
		private readonly tabs: ChatTabs,
		readonly kind: "chat" | "settings" = "chat",
	) {
		super(context, controller)
		controller.tabView = this
		panel.webview.options = {
			enableScripts: true,
			localResourceRoots: [vscode.Uri.file(HostProvider.get().extensionFsPath)],
		}
		panel.webview.onDidReceiveMessage((message: WebviewMessage) => this.handleMessage(message))
		void this.loadPage()
	}

	private async loadPage(): Promise<void> {
		const html =
			this.context.extensionMode === vscode.ExtensionMode.Development
				? await this.getHMRHtmlContent()
				: this.getHtmlContent()
		if (!this.closed) {
			this.panel.webview.html = html
		}
	}

	override getWebviewUrl(path: string): string {
		return this.panel.webview.asWebviewUri(vscode.Uri.file(path)).toString()
	}

	override getCspSource(): string {
		return this.panel.webview.cspSource
	}

	override isVisible(): boolean {
		return !this.closed && this.panel.visible
	}

	private async handleMessage(message: WebviewMessage): Promise<void> {
		// The controller the message is for: an answer must not reach the page another controller has taken over.
		const controller = this.controller
		const post = async (response: ExtensionMessage): Promise<boolean | undefined> =>
			!this.closed && this.controller === controller ? this.panel.webview.postMessage(response) : undefined
		if (message.type === "grpc_request" && message.grpc_request) {
			const request = message.grpc_request
			// What the request reads and changes is the tab's: its own provider and model among them.
			await StateManager.runIn(controller.stateManager, () => handleGrpcRequest(controller, post, request))
		} else if (message.type === "grpc_request_cancel" && message.grpc_request_cancel) {
			await handleGrpcRequestCancel(post, message.grpc_request_cancel)
		} else {
			Logger.error(`[ChatTabs] Unknown message type from a tab: ${message.type}`)
		}
	}

	close(): void {
		this.panel.dispose()
	}

	/** The user starts something new here. A session that still works goes on without a tab; this tab gets a fresh one. */
	async leaveTask(): Promise<Controller | undefined> {
		const left = this.controller
		if (!left.isBusy()) {
			return undefined
		}
		closeStreamsOf(left)
		left.tabView = undefined
		this.controller = this.tabs.sessions.create(true)
		this.controller.tabView = this
		this.tabs.sessions.setShown(left, false)
		this.tabs.updateTitle(this)
		await this.loadPage()
		return this.controller
	}

	/** The tab is gone; its session goes on if it works. */
	override async dispose(): Promise<void> {
		if (this.closed) {
			return
		}
		this.closed = true
		closeStreamsOf(this.controller)
		if (this.controller.tabView === this) {
			this.controller.tabView = undefined
		}
		this.tabs.sessions.setShown(this.controller, false)
	}
}

export class ChatTabs implements SessionRouter, vscode.Disposable {
	static readonly viewType = CHAT_VIEW_TYPE

	readonly sessions: SessionControllers<Controller>
	private readonly tabs = new Set<ChatTab>()
	/** The tab that was active last. */
	private last?: ChatTab
	/** The Settings tab, while it is open. */
	private settings?: ChatTab
	private settingsSeq = 0
	private readonly titles = new Map<string, string>()
	private readonly activeEmitter = new vscode.EventEmitter<string | undefined>()
	/** The session whose tab became active (undefined: a tab without a task yet). */
	readonly onDidChangeActive = this.activeEmitter.event

	constructor(
		private readonly context: vscode.ExtensionContext,
		main: Controller,
	) {
		this.sessions = new SessionControllers<Controller>({
			create: () => new Controller(context, main),
			onChange: () => this.updateTitles(),
		})
		main.sessionRouter = this
		const stopFollowing = main.onSessionsChanged(() => this.updateTitles())
		context.subscriptions.push({ dispose: stopFollowing }, this.activeEmitter)
	}

	// ---- SessionRouter ----

	controllers(): Controller[] {
		return this.sessions.all()
	}

	/** Shows a session: its tab if it has one, else `from` when that tab is still empty, else a new tab. */
	async open(taskId: string, from?: Controller): Promise<void> {
		const tab = this.tabOf(taskId)
		if (tab) {
			tab.panel.reveal()
			await sendChatButtonClickedEvent(tab.controller)
			return
		}
		const into = from && !from.task && !this.sessions.ownerOf(taskId) ? from : undefined
		const { controller, ready } = this.sessions.obtain(taskId, into)
		const shownIn = into ? this.tabFor(into) : this.show(controller, this.titles.get(taskId))
		try {
			await ready
		} catch (error) {
			if (shownIn && !into) {
				shownIn.panel.dispose()
			}
			throw error
		}
		this.updateTitles()
		await sendChatButtonClickedEvent(controller)
	}

	async deliver(taskId: string, text: string): Promise<string> {
		const { controller, ready } = this.sessions.obtain(taskId)
		await ready
		if (controller.task?.taskId !== taskId) {
			throw new Error(`There is no task ${taskId}.`)
		}
		return controller.deliverToTask(taskId, text)
	}

	async release(taskId: string, except?: Controller): Promise<void> {
		const controller = this.sessions.ownerOf(taskId)
		if (!controller || controller === except) {
			return
		}
		const tab = this.tabFor(controller)
		// Stopped first, so closing the tab doesn't leave it working.
		const stopped = this.sessions.remove(controller)
		tab?.panel.dispose()
		await stopped
	}

	/** Shows the Settings tab (one for all sessions), at a section. */
	async openSettings(navigation: Omit<SettingsNavigation, "seq"> = {}): Promise<void> {
		let tab = this.settings
		if (tab) {
			tab.panel.reveal()
		} else {
			const column = this.current()?.panel.viewColumn ?? vscode.ViewColumn.Active
			const panel = vscode.window.createWebviewPanel(SETTINGS_VIEW_TYPE, SETTINGS_TITLE, column, {
				enableScripts: true,
				enableFindWidget: true,
				retainContextWhenHidden: true,
			})
			tab = this.adoptSettings(panel)
		}
		tab.controller.settingsNavigation = { ...navigation, seq: ++this.settingsSeq }
		await tab.controller.postStateToWebview()
	}

	private adoptSettings(panel: vscode.WebviewPanel): ChatTab {
		panel.iconPath = vscode.Uri.joinPath(this.context.extensionUri, "assets", "icons", "arbor-color.svg")
		panel.title = SETTINGS_TITLE
		const tab = new ChatTab(this.context, this.sessions.create(true), panel, this, "settings")
		this.settings = tab
		panel.onDidChangeViewState(() => {
			if (panel.visible) {
				tab.controller.postStateToWebview().catch((error) => Logger.error("[ChatTabs] Failed to post state:", error))
			}
		})
		panel.onDidDispose(() => {
			if (this.settings === tab) {
				this.settings = undefined
			}
			void tab.dispose()
		})
		return tab
	}

	// ---- Tabs ----

	/** The tab commands act on: the active one, or the last that was. */
	current(): ChatTab | undefined {
		return [...this.tabs].find((tab) => tab.panel.active) ?? this.last ?? [...this.tabs].at(-1)
	}

	activeTaskId(): string | undefined {
		return [...this.tabs].find((tab) => tab.panel.active)?.controller.task?.taskId
	}

	/** A tab for a new session: an empty one if there is one. */
	openNew(): ChatTab {
		// Not one waiting to start a sub task or a project's session.
		const empty = [...this.tabs].find(
			(tab) =>
				!tab.controller.task &&
				!tab.controller.subtaskOf &&
				!tab.controller.projectId &&
				!this.sessions.isLoading(tab.controller),
		)
		if (empty) {
			empty.panel.reveal()
			void sendChatButtonClickedEvent(empty.controller)
			return empty
		}
		return this.show(this.sessions.create(true), undefined)
	}

	/** A new tab whose task will be a sub task of `parent`, in the parent's folder when it is still there. */
	async openSubtask(parent: ParentTask, folder?: string, projectId?: string): Promise<void> {
		const tab = this.show(this.sessions.create(true), undefined)
		tab.controller.subtaskOf = parent
		// It belongs to its parent's project too, so it stays there when the parent drops off the list.
		tab.controller.projectId = projectId
		if (folder && (await isDirectory(folder))) {
			await tab.controller.setWorkingFolder(folder)
		} else {
			await tab.controller.postStateToWebview()
		}
	}

	/** Start_session (a sub task of the session that started it) and the example: a session given its first message at once. */
	async startSession(request: {
		parent?: ParentTask
		prompt: string
		folder?: string
		projectId?: string
		selection?: Partial<Settings>
		mode?: Settings["mode"]
		asking?: Asking
		title?: string
		show?: boolean
	}): Promise<string> {
		const controller = this.sessions.create(true)
		const tab = this.show(controller, request.title ?? request.prompt, !request.show)
		controller.subtaskOf = request.parent
		controller.projectId = request.projectId
		if (request.folder && (await isDirectory(request.folder))) {
			await controller.setWorkingFolder(request.folder)
		}
		if (request.selection) {
			controller.stateManager.setModelSelection(request.selection)
		}
		if (request.mode) {
			controller.stateManager.setTabMode(request.mode)
		}
		controller.nextAsking = request.asking ?? "auto"
		const taskId = await controller.initTask(request.prompt)
		if (!taskId) {
			tab.panel.dispose()
			throw new Error(
				`The new session didn't start${request.folder ? `: its folder (${request.folder}) may not be trusted yet; the user can open it and trust it` : ""}.`,
			)
		}
		this.updateTitles()
		return taskId
	}

	/** A new tab whose session is started in a project, in the project's folder. */
	async openInProject(project: Project): Promise<void> {
		const tab = this.show(this.sessions.create(true), undefined)
		tab.controller.projectId = project.id
		if (await isDirectory(project.folder)) {
			await tab.controller.setWorkingFolder(project.folder)
		} else {
			void vscode.window.showWarningMessage(
				`Arbor: the folder of project "${project.name}" is gone (${project.folder}). The session works in the window's folder.`,
			)
			await tab.controller.postStateToWebview()
		}
	}

	/** The current tab, shown, or a new one. */
	focus(preserveFocus: boolean): ChatTab {
		const tab = this.current()
		if (!tab) {
			return this.openNew()
		}
		tab.panel.reveal(undefined, preserveFocus)
		return tab
	}

	/** Shows a page of the current tab (settings, history and so on), once the tab listens. */
	async openPage(method: string, send: (controller: Controller) => Promise<void>): Promise<void> {
		const tab = this.focus(false)
		if (await waitForStream(tab.controller, method)) {
			await send(tab.controller)
		} else {
			Logger.warn(`[ChatTabs] The tab didn't load in time for ${method}`)
		}
	}

	setTitle(taskId: string, title: string): void {
		if (this.titles.get(taskId) !== title) {
			this.titles.set(taskId, title)
			this.updateTitles()
		}
	}

	updateTitle(tab: ChatTab): void {
		const task = tab.controller.task
		const prompt = () => task?.messageStateHandler.getClineMessages().find((m) => m.say === "task")?.text
		const name = task ? shortTitle(this.titles.get(task.taskId) ?? prompt()) || "Session" : NEW_SESSION_TITLE
		const title = taskAsking().of(task?.taskId) === "bypass" ? `⚠ ${name}` : name
		if (!this.sessions.isLoading(tab.controller) && tab.panel.title !== title) {
			tab.panel.title = title
		}
		// The tab shows its session's provider.
		if (tab.kind === "chat") {
			const family = tab.controller.sessionModel()?.family
			const icon = family ? `providers/${family}.svg` : "arbor-color.svg"
			if (tab.icon !== icon) {
				tab.icon = icon
				tab.panel.iconPath = vscode.Uri.joinPath(this.context.extensionUri, "assets", "icons", ...icon.split("/"))
			}
		}
	}

	private updateTitles(): void {
		for (const tab of this.tabs) {
			this.updateTitle(tab)
		}
	}

	/** Registers the tabs that come back after VS Code reloads. */
	registerSerializer(): vscode.Disposable {
		const settings = vscode.window.registerWebviewPanelSerializer(SETTINGS_VIEW_TYPE, {
			deserializeWebviewPanel: async (panel) => {
				if (this.settings) {
					panel.dispose()
					return
				}
				this.adoptSettings(panel)
			},
		})
		const chats = vscode.window.registerWebviewPanelSerializer(ChatTabs.viewType, {
			deserializeWebviewPanel: async (panel, state: { taskId?: string } | undefined) => {
				const taskId = typeof state?.taskId === "string" ? state.taskId : undefined
				if (taskId && this.tabOf(taskId)) {
					// It was opened from the list meanwhile.
					panel.dispose()
					return
				}
				if (!taskId) {
					this.adopt(panel, this.sessions.create(true))
					return
				}
				const { controller, ready } = this.sessions.obtain(taskId)
				this.adopt(panel, controller)
				await ready.catch((error) => {
					Logger.warn(`[ChatTabs] A tab's task could not be shown again: ${error}`)
				})
				this.updateTitles()
			},
		})
		return vscode.Disposable.from(settings, chats)
	}

	private tabFor(controller: Controller): ChatTab | undefined {
		return [...this.tabs].find((tab) => tab.controller === controller)
	}

	private tabOf(taskId: string): ChatTab | undefined {
		const controller = this.sessions.ownerOf(taskId)
		return controller && this.tabFor(controller)
	}

	private show(controller: Controller, title: string | undefined, preserveFocus = false): ChatTab {
		// Next to the other chats, so sessions stay in one place.
		const viewColumn = this.current()?.panel.viewColumn ?? vscode.ViewColumn.Active
		const shown = shortTitle(title) || NEW_SESSION_TITLE
		const panel = vscode.window.createWebviewPanel(
			ChatTabs.viewType,
			shown,
			{ viewColumn, preserveFocus },
			{
				enableScripts: true,
				enableFindWidget: true,
				retainContextWhenHidden: true,
			},
		)
		return this.adopt(panel, controller)
	}

	private adopt(panel: vscode.WebviewPanel, controller: Controller): ChatTab {
		panel.iconPath = vscode.Uri.joinPath(this.context.extensionUri, "assets", "icons", "arbor-color.svg")
		const tab = new ChatTab(this.context, controller, panel, this)
		this.tabs.add(tab)
		this.sessions.setShown(controller, true)
		if (panel.active) {
			this.last = tab
		}
		panel.onDidChangeViewState(() => {
			if (panel.visible) {
				// What changed in shared settings while it was hidden.
				tab.controller.postStateToWebview().catch((error) => Logger.error("[ChatTabs] Failed to post state:", error))
			}
			if (panel.active) {
				this.last = tab
				void sendShowWebviewEvent(false, tab.controller)
				this.activeEmitter.fire(tab.controller.task?.taskId)
			}
		})
		panel.onDidDispose(() => {
			this.tabs.delete(tab)
			if (this.last === tab) {
				this.last = undefined
			}
			void tab.dispose()
		})
		this.updateTitle(tab)
		this.activeEmitter.fire(controller.task?.taskId)
		return tab
	}

	/** Stops every session (VS Code is closing). Their conversations are saved. */
	async disposeAll(): Promise<void> {
		await this.sessions.dispose()
	}

	dispose(): void {
		void this.disposeAll()
	}
}
