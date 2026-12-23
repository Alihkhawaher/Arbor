// Replaces classic src/core/controller/index.ts (see origin/main)
//
// The SDK-backed Controller. It provides the same interface as the classic
// Controller but delegates session lifecycle (initTask, askResponse,
// cancelTask, …) to the Cline SDK (@cline/core) and bridges SDK events to
// the webview's gRPC streams.
import * as fs from "node:fs/promises"
import * as path from "node:path"
import {
	type CompareCheckpointResult,
	type CoreSessionEvent,
	createRestoredCheckpointMetadata,
	createUserInstructionConfigService,
	ensureChatWorkspace,
	findCheckpointForRun,
	getProviderAuthStorageId,
	loadRulesForSystemPromptFromRecords,
	type PreparedRemoteConfigCoreIntegration,
	type RuleConfig,
	readSessionCheckpointHistory,
	resolveDefaultMcpSettingsPath,
	type SessionHistoryRecord,
	setTelemetryOptOutGlobally,
	type UserInstructionConfigService,
} from "@cline/core"
import { loadCloudModels } from "@cline/core/cloud"
import { type AgentToolContext, formatDisplayUserInput, type RemoteConfig, type RemoteConfigBundle } from "@cline/shared"
import { isWorkspaceTrusted, trustWorkspace } from "@cline/shared/storage"
import type { ApiConfiguration } from "@shared/api"
import type { ChatContent } from "@shared/ChatContent"
import { CLINE_ACCOUNT_AUTH_ERROR_MESSAGE } from "@shared/ClineAccount"
import { CLOUD_CREATION_UNCONFIRMED_ERROR_CODE, CLOUD_SESSION_MODE, isCloudSessionId } from "@shared/cloud/cloud-sessions"
import { mentionRegexGlobal } from "@shared/context-mentions"
import type { ClineApiReqInfo, ClineMessage, ExtensionState, SettingsNavigation } from "@shared/ExtensionMessage"
import type { HistoryItem } from "@shared/HistoryItem"
import { DeleteAllTaskHistoryCount, type GetTaskHistoryRequest, TaskHistoryArray, TaskResponse } from "@shared/proto/cline/task"
import type { Settings } from "@shared/storage/state-keys"
import type { Mode } from "@shared/storage/types"
import type { TelemetrySetting } from "@shared/TelemetrySetting"
import type { ClineCheckpointRestore } from "@shared/WebviewMessage"
import { ClineEnv } from "@/config"
import { refreshOpenAiModels } from "@/core/controller/models/refreshOpenAiModels"
import { HookDiscoveryCache } from "@/core/hooks/HookDiscoveryCache"
import { parseMentions } from "@/core/mentions"
import { ensureMcpServersDirectoryExists, getWindowWorkspaceRoots } from "@/core/storage/disk"
import { clearSdkRemoteConfig, refreshSdkRemoteConfig } from "@/core/storage/remote-config/sdk-refresh"
import { StateManager } from "@/core/storage/StateManager"
import { WorkspaceRootManager } from "@/core/workspace/WorkspaceRootManager"
import { HostProvider } from "@/hosts/host-provider"
import { arborBrowser, showBrowserPane } from "@/hosts/vscode/fork-browser-panel"
import { createArborConnectorTools } from "@/hosts/vscode/fork-connectors-host"
import { readMediaGenerationSettings, readMediaSettings } from "@/hosts/vscode/fork-media-settings"
import { createArborVaultTools } from "@/hosts/vscode/fork-vault-host"
import { VscodeTerminalManager } from "@/hosts/vscode/terminal/VscodeTerminalManager"
import { ExtensionRegistryInfo } from "@/registry"
import { OcaAuthService } from "@/services/auth/oca/OcaAuthService"
import { UrlContentFetcher } from "@/services/browser/UrlContentFetcher"
import { CloudSessionsService } from "@/services/cloud/CloudSessionsService"
import { isCloudSessionsFeatureAvailable, isCloudSessionsFeatureEnabled } from "@/services/cloud/cloudSessionsFeature"
import { ClineError } from "@/services/error/ClineError"
import { McpHub } from "@/services/mcp/McpHub"
import { telemetryService } from "@/services/telemetry"
import type { ClineExtensionContext } from "@/shared/cline"
import { toLegacyApiProvider } from "@/shared/model-catalog/provider-helpers"
import { fetch } from "@/shared/net"
import { OpenAiModelsRequest } from "@/shared/proto/cline/models"
import { ShowMessageRequest, ShowMessageType } from "@/shared/proto/host/window"
import { Logger } from "@/shared/services/Logger"
import { resolveDataDirFromEnv } from "@/shared/storage/storage-context"
import { isClineManagedProvider } from "@/shared/utils/cline"
import { isDirectory } from "@/utils/fs"
import { arePathsEqual, getDesktopDir } from "@/utils/path"
import { ClineAccountService } from "./account-service"
import { AuthService, LogoutReason } from "./auth-service"
import { BUILTIN_SLASH_COMMANDS } from "./builtin-slash-commands"
import { assertClineProviderAvailable } from "./cline-provider-gate"
import { buildStartSessionInput, createHistoryItemFromSession, resolveApiKey, resolveBaseUrl } from "./cline-session-factory"
import { createBrowserTools } from "./fork-browser-tools"
import { isExampleTask } from "./fork-example-tasks"
import {
	createMediaGenerationTools,
	forgetMediaCapabilities,
	serverMediaModels,
	withStoredProviderSettings,
} from "./fork-media-generate-tools"
import { createMediaTool } from "./fork-media-tool"
import { memoryTools, observeMemoryEvent, recordBrowserRequests } from "./fork-memory"
import { projects } from "./fork-projects"
import { isLocalAddress, providerLook, selectedModel, sessionModels } from "./fork-session-models"
import { createSessionStartTools, type ProviderSetUp, type StartSessionRequest } from "./fork-session-start"
import { nestSubtasks, type ParentTask, subtaskHeader, subtaskLinks, withoutSubtaskHeader } from "./fork-subtasks"
import { searchFolders } from "./fork-working-folder"
import { MessageTranslatorState, reshapeErrorForWebview } from "./message-translator"
import { createProviderCatalog } from "./model-catalog/catalog"
import type { Disposable, ProviderCatalog, ProviderConfigChange, ProviderConfigStore } from "./model-catalog/contracts"
import { parseProviderId } from "./model-catalog/provider-id"
import { createProviderConfigStore } from "./model-catalog/store"
import {
	PROVIDER_FAILURE_ERROR_TYPE,
	PROVIDER_FAILURE_PHASE,
	type ProviderFailureTelemetry,
	ProviderFailureTelemetryTurnGate,
} from "./provider-failure-telemetry"
import { getProviderSettingsManager } from "./provider-migration"
import { RemoteConfigRefreshCoordinator } from "./remote-config-refresh-coordinator"
import { type BackgroundSession, SdkBackgroundSessions } from "./sdk-background-sessions"
import {
	findVisibleCheckpointUserMessageByRun,
	getCheckpointRunCountForMessage,
	isVisibleCheckpointUserMessage,
} from "./sdk-checkpoints"
import { type CloudTaskInput, SdkCloudSessionCoordinator } from "./sdk-cloud-session-coordinator"
import { SdkCloudTaskTarget } from "./sdk-cloud-task-target"
import { SdkCompactionCoordinator } from "./sdk-compaction-coordinator"
import { SdkContinueTriggers } from "./sdk-continue-triggers"
import { SdkDiffEditCoordinator } from "./sdk-diff-edit-coordinator"
import { SdkFollowupCoordinator } from "./sdk-followup-coordinator"
import { SdkForegroundCommandCoordinator } from "./sdk-foreground-command-coordinator"
import type { DetachedInteraction } from "./sdk-interaction-coordinator"
import { SdkInteractionCoordinator } from "./sdk-interaction-coordinator"
import { carryKeptCompaction, readKeptCompaction } from "./sdk-keep-compacted"
import { SdkMcpCoordinator } from "./sdk-mcp-coordinator"
import { SdkMessageCoordinator, type SessionEventListener } from "./sdk-message-coordinator"
import { SdkModeCoordinator } from "./sdk-mode-coordinator"
import { SdkProviderChangeCoordinator } from "./sdk-provider-change-coordinator"
import { SdkSessionConfigBuilder } from "./sdk-session-config-builder"
import { SdkSessionConfigChangeCoordinator } from "./sdk-session-config-change-coordinator"
import { SdkSessionEventCoordinator } from "./sdk-session-event-coordinator"
import { SdkSessionHistoryLoader } from "./sdk-session-history-loader"
import { SdkSessionLifecycle } from "./sdk-session-lifecycle"
import { SdkSessionRebuildScheduler } from "./sdk-session-rebuild-scheduler"
import { createSessionTools, formatTimerDue, SdkContinueTimers, type SessionSummary } from "./sdk-session-tools"
import {
	buildSessionTree,
	groupSessionTree,
	nameOpenTasks,
	type OpenTask,
	placeInProjects,
	type SessionModel,
	type SessionTreeNode,
} from "./sdk-session-tree"
import { SdkStreamingStatePosts } from "./sdk-streaming-state-posts"
import { SdkTaskControlCoordinator } from "./sdk-task-control-coordinator"
import { SdkTaskHistory, sessionHistoryRecordToHistoryItem } from "./sdk-task-history"
import { prepareTaskResumeStartInput } from "./sdk-task-resume"
import { SdkTaskStartCoordinator } from "./sdk-task-start-coordinator"
import { createVscodeSdkTelemetryHandle, type VscodeSdkTelemetryHandle } from "./sdk-telemetry"
import { isToolAutoApproved } from "./sdk-tool-policies"
import {
	extractSdkUserText,
	findSdkUserMessageIndexByOrdinal,
	getSdkCheckpointRunCountForMessageIndex,
	isSyntheticSdkUserMessage,
	type SdkUserMessage,
} from "./sdk-user-message-mapping"
import { readCurrentMessages } from "./session-host"
import { buildDisabledWorkflowNames, expandSlashCommands } from "./slash-command-expansion"
import { StatePostDebouncer } from "./state-post-debouncer"
import { createTaskProxy, type TaskProxy } from "./task-proxy"
import { syncTelemetrySettingFromSharedGlobalSettings } from "./telemetry-settings-sync"
import { TurnStateTracker } from "./turn-state-tracker"
import { createWorkspaceFileReadExecutor } from "./vscode-file-read-executor"
import { VscodeSessionHost } from "./vscode-session-host"
import type { VscodeTerminalExecutionMode } from "./vscode-terminal-execution-mode"
import { WebviewGrpcBridge } from "./webview-grpc-bridge"
import { resolveWorkspaceManagerPaths, resolveWorkspaceRootPath } from "./workspace-root"

/**
 * Log a stub warning and return undefined.
 */
function stubWarn(name: string): void {
	Logger.warn(`[SdkController] STUB: ${name} not yet implemented`)
}

function metadataNumber(metadata: SessionHistoryRecord["metadata"] | undefined, key: string): number | undefined {
	const value = metadata?.[key]
	return typeof value === "number" && Number.isFinite(value) ? value : undefined
}

function usesClineAccountAuth(providerId: string): boolean {
	return getProviderAuthStorageId(providerId) === "cline"
}

function metadataBoolean(metadata: SessionHistoryRecord["metadata"] | undefined, key: string): boolean | undefined {
	const value = metadata?.[key]
	return typeof value === "boolean" ? value : undefined
}

function metadataString(metadata: SessionHistoryRecord["metadata"] | undefined, key: string): string | undefined {
	const value = metadata?.[key]
	return typeof value === "string" && value.trim().length > 0 ? value.trim() : undefined
}

function dateStringToTimestamp(value: string | null | undefined): number {
	if (!value) {
		return 0
	}
	const timestamp = Date.parse(value)
	return Number.isFinite(timestamp) ? timestamp : 0
}

function historyItemToTaskResponse(item: HistoryItem): TaskResponse {
	return TaskResponse.create({
		id: item.id,
		task: formatDisplayUserInput(item.task),
		ts: item.ts,
		isFavorited: item.isFavorited ?? false,
		size: item.size ?? 0,
		totalCost: item.totalCost ?? 0,
		tokensIn: item.tokensIn ?? 0,
		tokensOut: item.tokensOut ?? 0,
		cacheWrites: item.cacheWrites ?? 0,
		cacheReads: item.cacheReads ?? 0,
		isLegacy: item.isLegacy ?? false,
	})
}

/**
 * A task start that failed before it had a session, kept so the footer's
 * Retry (or a prompt typed into the composer) can run it again: a local start
 * refused with "Sign in to Cline", or a cloud start whose sandbox never came
 * up. `task` is the task view that shows the error.
 */
interface StartRetry {
	task: TaskProxy
	prompt: string
	images?: string[]
	/** Set for a cloud start; the retry runs on the same repository and branch. */
	cloudTarget?: CloudTarget
	/**
	 * The error was shown on a task that already had a conversation, such as
	 * a failed edit or checkpoint restore, rather than on a new task that
	 * failed before its session was created.
	 */
	hasConversation: boolean
}

/** Where a cloud task runs; the composer submits it and a retry reuses it. */
interface CloudTarget {
	repoUrl: string
	branch?: string
}

/** Fork: a tab per session. The other open sessions, as a controller sees them. */
export interface SessionRouter {
	/** Every open session's controller, with or without a tab. */
	controllers(): Controller[]
	/** Shows a session in its tab. */
	open(taskId: string, from?: Controller): Promise<void>
	/** Gives a session a message; one that isn't open is opened without a tab. Says how. */
	deliver(taskId: string, text: string): Promise<string>
	/** Closes a session and its tab (it is being deleted). `except` is the controller that asked. */
	release(taskId: string, except?: Controller): Promise<void>
	/** Fork: shows the Settings tab, at a section. */
	openSettings(navigation?: Omit<SettingsNavigation, "seq">): Promise<void>
	/** Fork: opens a new session in a tab of its own and gives it its first message; its id. */
	startSession?(request: {
		parent?: ParentTask
		prompt: string
		folder?: string
		projectId?: string
		selection?: Partial<Settings>
		title?: string
		show?: boolean
	}): Promise<string>
}

/** Fork: a tab per session. The tab a controller is shown in, if any. */
export interface SessionTabView {
	/** A session's chat, or the Settings tab. */
	readonly kind: "chat" | "settings"
	isVisible(): boolean
	close(): void
	/** The user leaves the task. The tab's new controller when this one still works and goes on without a tab. */
	leaveTask(): Promise<Controller | undefined>
}

// ---------------------------------------------------------------------------
// Controller
// ---------------------------------------------------------------------------

export class Controller {
	// SDK session state and the coordinators that drive it.
	private messageTranslatorState: MessageTranslatorState
	private turnStateTracker!: TurnStateTracker
	private messages: SdkMessageCoordinator
	private sessions: SdkSessionLifecycle
	private sessionRebuilds: SdkSessionRebuildScheduler
	private interactions: SdkInteractionCoordinator
	private diffEdits: SdkDiffEditCoordinator
	private sessionConfigBuilder: SdkSessionConfigBuilder
	private taskHistory: SdkTaskHistory
	private mode: SdkModeCoordinator
	private mcpTools: SdkMcpCoordinator
	private sessionConfigChanges: SdkSessionConfigChangeCoordinator
	private providerChanges: SdkProviderChangeCoordinator
	private followups: SdkFollowupCoordinator
	// Fork: continue triggers (a left-running command's end continues its task).
	private continueTriggers?: SdkContinueTriggers
	// Fork: background sessions, session messaging and continue timers (the Sessions view reads them).
	private background!: SdkBackgroundSessions
	private continueTimers!: SdkContinueTimers
	private readonly backgroundResumes = new Map<string, Promise<void>>()
	private readonly sessionsChangedListeners = new Set<() => void>()
	private readonly teams = new Map<string, { name: string; members: number; activeRuns: number }>()
	/** Fork: background sessions whose media tools are older than the settings. */
	private readonly staleMediaTools = new Set<string>()
	/** Approvals and questions of a session taken back from the background, shown one after another. */
	private adoptedWaiting?: {
		session: NonNullable<ReturnType<SdkSessionLifecycle["getActiveSession"]>>
		queue: DetachedInteraction[]
	}
	private taskControl: SdkTaskControlCoordinator
	private taskStart: SdkTaskStartCoordinator
	private compaction: SdkCompactionCoordinator
	private sessionEvents: SdkSessionEventCoordinator
	private cloud!: SdkCloudSessionCoordinator
	readonly cloudSessions: CloudSessionsService
	readonly cloudTaskTarget: SdkCloudTaskTarget
	private sessionHistory: SdkSessionHistoryLoader
	private readonly sdkTelemetry: VscodeSdkTelemetryHandle
	private readonly providerFailureTelemetryTurnGate = new ProviderFailureTelemetryTurnGate()
	private readonly providerConfigStore: ProviderConfigStore
	private readonly providerCatalog: ProviderCatalog
	private readonly providerConfigStoreSubscription: Disposable
	private providerConfigStatePostScheduled = false
	// Debounces/coalesces postStateToWebview() calls — see StatePostDebouncer.
	private static readonly STATE_POST_DEBOUNCE_MS = 50
	private readonly statePostDebouncer: StatePostDebouncer
	// Fork: posts for streamed text wait longer when the chat is long.
	private readonly streamingStatePosts = new SdkStreamingStatePosts(() => {
		this.postStateToWebview().catch((err) => {
			Logger.error("[SdkController] Failed to post state after event:", err)
		})
	})

	// Bridges SDK events to the webview's gRPC streams.
	private grpcBridge: WebviewGrpcBridge

	// Presents the Task interface that gRPC handlers expect, delegating to the
	// active SDK session.
	/** Fork: a tab per session. Set on the main controller, and read by every tab's. */
	sessionRouter?: SessionRouter
	/** Fork: a tab per session. The tab that shows this controller; none while its session works unseen. */
	tabView?: SessionTabView
	private stopFollowingTools?: () => void
	private shownTask?: TaskProxy
	get task(): TaskProxy | undefined {
		return this.shownTask
	}
	// Fork: a setter, so the Sessions view learns at once that another task, or none, is shown.
	set task(task: TaskProxy | undefined) {
		const changed = this.shownTask?.taskId !== task?.taskId
		this.shownTask = task
		if (changed) {
			this.notifySessionsChanged()
		}
	}

	mcpHub: McpHub
	accountService: ClineAccountService
	authService: AuthService
	ocaAuthService: OcaAuthService
	readonly stateManager: StateManager

	// Lazy terminal manager for foreground (VS Code terminal) command execution.
	// Created on first use; shared across all sessions in this Controller's lifetime.
	// Only used in the `vscodeTerminal` execution mode — `backgroundExec` and the
	// standalone (JetBrains/CLI) host use the custom tool's SDK shell executor.
	private _terminalManager?: VscodeTerminalManager

	// Registry of in-flight foreground (VS Code terminal) command executions.
	// Owned here — not by the session — so it survives session rebuilds, which
	// recreate the tool set. Drives the "Proceed While Running" button.
	private readonly foregroundCommands = new SdkForegroundCommandCoordinator({
		onRunningChanged: () => {
			void this.postStateToWebview()
		},
		onCommandEnded: (ended) => this.continueTriggers?.commandEnded(ended),
		onLeftRunningChanged: () => this.notifySessionsChanged(),
	})

	// Private state kept for stub compatibility
	private backgroundCommandRunning = false
	private backgroundCommandTaskId?: string
	private pendingStartRetry?: StartRetry
	checkpointRestoreInput?: ExtensionState["checkpointRestoreInput"]

	// Timer for periodic remote config fetching (enterprise policy enforcement)
	private remoteConfigTimer?: NodeJS.Timeout
	private remoteConfigCoreIntegration?: PreparedRemoteConfigCoreIntegration
	private remoteConfigRevision = 0
	private remoteConfigAvailable = false
	private readonly remoteConfigRefreshCoordinator = new RemoteConfigRefreshCoordinator<boolean>((isCurrent) =>
		this.performRemoteConfigRefresh(isCurrent),
	)
	private resolveInitialRemoteConfigReady!: () => void
	private readonly initialRemoteConfigReady = new Promise<void>((resolve) => {
		this.resolveInitialRemoteConfigReady = resolve
	})

	// Watches user-instruction files (workflows/skills/rules), including those
	// materialized by remote config under `.cline/remote-config/`. Used to expand
	// `/workflow` and `/skill` slash commands into their instruction bodies before
	// the prompt reaches the model — the same mechanism the CLI uses in
	// `buildUserInputMessage`. The agent loop never auto-expands commands, so this
	// host-side expansion is required. Created lazily (memoized as a promise to be
	// race-free under concurrent first sends) and rebuilt if the workspace root
	// changes.
	private userInstructionService?: Promise<UserInstructionConfigService>
	private userInstructionServiceRoot?: string
	private isDisposed = false

	// Synchronous snapshot of getWorkspaceRoot()'s latest result, for the message
	// translator (which runs synchronously and relativizes the tool paths shown in
	// the chat view). Warmed in the constructor and refreshed on every call.
	private lastKnownWorkspaceRoot?: string

	/** Fork: the folder this session works in, chosen by the user or kept from when it ran; else the window's first. */
	private workingFolder?: { path: string; chosen: boolean }

	get chosenFolder(): string | undefined {
		return this.workingFolder?.path
	}

	/** Fork: the task this tab's next task is a sub task of ("New sub task" in the Sessions view). */
	subtaskOf?: ParentTask

	/** Fork: the project this tab's next task is started in ("New session" on a project in the Sessions view). */
	projectId?: string

	/** Fork: the provider and model this session runs on, as the Sessions view and the tab show them. */
	sessionModel(): SessionModel | undefined {
		const config = this.stateManager.getApiConfiguration()
		const mode = this.stateManager.getGlobalSettingsKey("mode") === "plan" ? "plan" : "act"
		const { provider, modelId } = selectedModel(config, mode)
		return provider ? { ...providerLook(provider, config), modelId } : undefined
	}

	/** Fork: keeps the provider and model the session runs on, so it runs on them when opened again. */
	private keepSessionModel(): void {
		const taskId = this.task?.taskId
		if (taskId && this.main && !this.cloud.isCloudSessionId(taskId)) {
			sessionModels().save(taskId, this.stateManager.modelSelection())
		}
	}

	/** Fork: where the Settings tab is asked to go (this controller is the Settings tab's). */
	settingsNavigation?: SettingsNavigation

	/** Fork: Settings open in their own tab. */
	async openSettingsTab(navigation: Omit<SettingsNavigation, "seq"> = {}): Promise<void> {
		await (this.main ?? this).sessionRouter?.openSettings(navigation)
	}

	/** Fork: the user chose the folder for the session that starts next. */
	async setWorkingFolder(folder: string): Promise<void> {
		this.workingFolder = { path: folder, chosen: true }
		await this.getWorkspaceRoot()
		await this.postStateToWebview()
	}

	/** Fork: the folder the chat's file paths are relative to (opening a file from the chat looks there first). */
	get chatPathsRoot(): string | undefined {
		return this.lastKnownWorkspaceRoot
	}

	get remoteConfig(): RemoteConfig | undefined {
		return this.remoteConfigBundle?.remoteConfig
	}

	get remoteConfigBundle(): RemoteConfigBundle | undefined {
		return this.managedIntegration?.prepared.bundle
	}

	/** Fork: a tab per session. The main controller keeps the managed configuration for all. */
	private get managedIntegration(): PreparedRemoteConfigCoreIntegration | undefined {
		return (this.main ?? this).remoteConfigCoreIntegration
	}

	get isRemoteConfigAvailable(): boolean {
		return (this.main ?? this).remoteConfigAvailable
	}

	get currentRemoteConfigRevision(): number {
		return (this.main ?? this).remoteConfigRevision
	}

	/**
	 * Fork: a tab per session. With `main`, a controller for one tab: MCP servers, provider settings, sign-in,
	 * managed configuration and timers stay the main controller's; the session and its settings are its own.
	 */
	constructor(
		readonly context: ClineExtensionContext,
		private readonly main?: Controller,
	) {
		// StateManager must be initialized before creating the Controller
		// Fork: a chat's tab has its own provider and model; the Settings tab shows and sets the shared ones.
		this.stateManager = main
			? StateManager.get().forTab(
					() => main.postToOtherTabs(this),
					() => this.tabView?.kind !== "settings",
				)
			: StateManager.get()
		syncTelemetrySettingFromSharedGlobalSettings(this.stateManager)
		this.sdkTelemetry = main?.sdkTelemetry ?? createVscodeSdkTelemetryHandle()
		this.statePostDebouncer = new StatePostDebouncer({
			debounceMs: Controller.STATE_POST_DEBOUNCE_MS,
			flush: () => this.streamingStatePosts.track(() => this.flushStateToWebview()),
		})
		this.providerConfigStore = main?.providerConfigStore ?? createProviderConfigStore()
		this.providerCatalog = main?.providerCatalog ?? createProviderCatalog(this.providerConfigStore)
		this.providerConfigStoreSubscription = this.providerConfigStore.subscribe((event) => {
			this.handleProviderConfigChange(event)
		})

		// IMPORTANT: Use ~/.cline/data/settings/ for the settings directory,
		// NOT ensureSettingsDirectoryExists() which returns the VSCode extension
		// storage path (HostProvider.globalStorageFsPath/settings/). The MCP
		// settings file lives at ~/.cline/data/settings/cline_mcp_settings.json
		// (shared across VSCode, CLI, and JetBrains clients).
		this.mcpHub =
			main?.mcpHub ??
			new McpHub(
				() => ensureMcpServersDirectoryExists(),
				async () => {
					const settingsDir = path.dirname(resolveDefaultMcpSettingsPath())
					await fs.mkdir(settingsDir, { recursive: true })
					return settingsDir
				},
				ExtensionRegistryInfo.version,
				telemetryService,
			)

		// Initialize SDK-backed auth and account services.
		this.authService = main ? AuthService.getInstance() : AuthService.getInstance(this, this.sdkTelemetry.telemetry)
		this.ocaAuthService = main ? OcaAuthService.getInstance() : OcaAuthService.initialize(this)
		this.accountService = ClineAccountService.getInstance()

		// Initialize message translator state. The mode getter styles the inferred turn-final
		// completion row (plan → yellow plan box, act → green completion box).
		this.messageTranslatorState = new MessageTranslatorState(
			undefined,
			// Provider backing the active turn — error reshaping branches on it
			// (BYOK credential guidance vs the cline sign-in card). Prefer the
			// active session's start metadata over the current settings
			// selection: a provider/mode switch made while a turn is in flight
			// changes the settings selection immediately, but the failing turn
			// still belongs to the session's provider. Provider switches always
			// start a new session, so start metadata never goes stale the way
			// a mid-task model-only switch does for models below.
			() => this.getSessionProviderId() ?? this.getActiveProviderId(),
			() => this.getDisplayedTaskMode(),
			() => this.lastKnownWorkspaceRoot,
			// Model backing the active turn — lets error reshaping recognize
			// retired cline-free/ models (the error payload itself never names one).
			// The task shim is preferred over session-start metadata: a mid-task
			// model-only switch updates the running session's model in place
			// (updateActiveSessionModel) and refreshes the shim, but never touches
			// startConfig/manifest, which would otherwise report the stale model.
			// The shim starts as "unknown" (filtered out by getTaskModelId), so
			// fresh sessions still resolve through their start metadata.
			() => this.getTaskModelId() ?? this.getSessionModelId(),
		)
		// Warm the synchronous workspace-root snapshot used for display-path
		// relativization (getWorkspaceRoot never rejects — it falls back internally).
		void this.getWorkspaceRoot()
		// Authoritative UI-mode tracker, sharing the one id/seq/epoch authority.
		this.turnStateTracker = new TurnStateTracker(this.messageTranslatorState.getMinter())
		this.messages = new SdkMessageCoordinator({
			getTask: () => this.task,
			owner: this,
			// Stamp seq/epoch on every message flowing to the webview from the shared authority.
			getMinter: () => this.messageTranslatorState.getMinter(),
		})
		this.sessionHistory = new SdkSessionHistoryLoader()
		this.sessionConfigBuilder = new SdkSessionConfigBuilder({
			stateManager: this.stateManager,
			emitHookMessage: (msg) => this.messages.emitHookMessage(msg),
			onConsecutiveMistakeLimitReached: (context) => this.interactions.handleConsecutiveMistakeLimitReached(context),
		})
		this.diffEdits = new SdkDiffEditCoordinator({
			getCwd: () => this.getWorkspaceRoot(),
			isBackgroundEditEnabled: () => !!this.stateManager.getGlobalSettingsKey("backgroundEditEnabled"),
		})
		this.interactions = new SdkInteractionCoordinator({
			messages: this.messages,
			getSessionId: () => this.sessions.getActiveSession()?.sessionId ?? "",
			postStateToWebview: () => this.postStateToWebview(),
			// Share the single id/seq/epoch authority so interaction-minted ids (tool-approval
			// asks, ask_question, user_feedback) never collide with translator-minted ids.
			getMinter: () => this.messageTranslatorState.getMinter(),
			setTurnPhase: (phase, anchorTs) => {
				this.turnStateTracker.set(phase, anchorTs)
				this.notifyIfUnseen(phase)
			},
			// Open the diff editor preview before the approval buttons render.
			onToolApprovalAsk: async (request) => {
				if (!this.isUnseenTab()) {
					await this.diffEdits.openForApproval(request.toolCallId, request.toolName, request.input)
				}
			},
			recordApprovedToolMessage: (toolCallId, messageTs) =>
				this.messageTranslatorState.recordApprovedToolMessageTs(toolCallId, messageTs),
			recordDeniedToolApproval: (toolCallId, toolName, reason) => {
				this.messageTranslatorState.recordDeniedToolApproval(toolCallId, toolName, reason)
				// A denied edit's executor never runs, so close its diff preview here. Covers
				// manual Reject and clearPending (task cancel/abort) in one place.
				void this.diffEdits.discardPreview(toolCallId)
			},
			shouldAutoApproveTool: (request) => {
				const autoApprovalSettings = this.stateManager.getGlobalSettingsKey("autoApprovalSettings")
				return autoApprovalSettings ? isToolAutoApproved(request.toolName, autoApprovalSettings) : false
			},
			getCwd: () => this.lastKnownWorkspaceRoot,
		})
		// Fork: background sessions. Tasks left while they work go on; their approvals wait for the user.
		this.background = new SdkBackgroundSessions({
			stop: (session, reason) => this.sessions.stopSession(session.sdkHost, session.sessionId, reason),
			onUsage: (sessionId, usage) => {
				this.taskHistory.updateTaskUsage(sessionId, usage).catch((error) => {
					Logger.error("[SdkController] Failed to save a background task's usage:", error)
				})
			},
			notifyWaiting: (sessionId, what) => this.notifyBackgroundWaiting(sessionId, what),
			onChange: () => this.notifySessionsChanged(),
		})
		// Fork: continue timers (the continue_later tool).
		this.continueTimers =
			main?.continueTimers ??
			new SdkContinueTimers({
				storePath: path.join(HostProvider.get().globalStorageFsPath, "fork", "continue-timers.json"),
				fire: (timer) => {
					void this.continueTriggers?.wake(timer.sessionId, formatTimerDue(timer), `timer due: ${timer.note}`)
				},
				onChange: () => this.notifySessionsChanged(),
			})
		this.sessions = new SdkSessionLifecycle({
			mcpHub: this.mcpHub,
			stateManager: this.stateManager,
			telemetry: this.sdkTelemetry.telemetry,
			// Fork: background sessions. A parked task's approval or question waits for the user; its edits
			// open nothing in the editor.
			requestToolApproval: (request) => {
				const sessionId = request.sessionId
				return (
					(sessionId &&
						this.background.requestApproval({ ...request, sessionId }, this.interactions.isAutoApproved(request))) ||
					this.interactions.handleRequestToolApproval(request)
				)
			},
			askQuestion: (question, options, context) =>
				(context?.sessionId && this.background.askQuestion(context.sessionId, question, options)) ||
				this.interactions.handleAskQuestion(question, options, context),
			editorExecutor: (input, cwd, context) =>
				this.diffEdits.executeEditorTool(input, cwd, context, this.editsQuietly(context.sessionId)),
			applyPatchExecutor: (input, cwd, context) =>
				this.diffEdits.executeApplyPatchTool(input, cwd, context, this.editsQuietly(context.sessionId)),
			// Fork: session messaging, continue timers and reading media, for every session.
			forkTools: async (session) => [
				...createSessionTools({
					listSessions: () => this.listSessionSummaries(),
					sendToSession: (toSessionId, text) => this.deliverToTask(toSessionId, text),
					timers: this.continueTimers,
				}),
				createMediaTool({ getWorkspaceRoot: () => this.getWorkspaceRoot(), getSettings: readMediaSettings }),
				...(await createMediaGenerationTools({
					session: withStoredProviderSettings(
						session,
						session.providerId ? getProviderSettingsManager().getProviderSettings(session.providerId) : undefined,
					),
					getSettings: readMediaGenerationSettings,
					getWorkspaceRoot: () => this.getWorkspaceRoot(),
				})),
				// Fork: the browser pane, which the model and the user share; its requests go into the session memory.
				...createBrowserTools({
					getBrowser: arborBrowser,
					showPane: showBrowserPane,
					onRequests: (sessionId, entries) =>
						sessionId &&
						recordBrowserRequests(
							sessionId,
							entries.map((e) => ({
								method: e.method,
								url: e.url,
								type: e.type,
								at: e.started,
								...(e.status !== undefined ? { status: e.status, statusText: e.statusText } : {}),
								...(e.ms !== undefined ? { ms: e.ms } : {}),
								...(e.size !== undefined ? { size: e.size } : {}),
								...(e.failure ? { failure: e.failure } : {}),
							})),
						),
				}),
				// Fork: session memory (memory_search, memory_read).
				...memoryTools(session),
				// Fork: connectors. A destructive action asks the user like a question, also in a background task.
				...createArborConnectorTools({
					ask: (question, options, context) =>
						(context.sessionId && this.background.askQuestion(context.sessionId, question, options)) ||
						this.interactions.handleAskQuestion(question, options, context),
				}),
				// Fork: the vault's names, and asking the user for a secret (never its value).
				...createArborVaultTools(),
				// Fork: a session starts another, on the provider and model it chooses.
				...createSessionStartTools({
					providers: () => this.providersSetUp(),
					current: (callerId) => this.modelOf(callerId),
					models: (provider) => this.modelsOf(provider),
					start: (request) => this.startSessionFor(request),
				}),
			],
			// The SDK's built-in reader resolves relative paths against the extension
			// host's process.cwd() (usually "/"); resolve them against the workspace instead.
			readFileExecutor: createWorkspaceFileReadExecutor(() => this.getWorkspaceRoot()),
			onSessionEvent: (event) => {
				// Fork: background sessions and the Sessions view follow every session's events.
				this.observeForSessionsView(event)
				// Fork: session memory. A turn that ends is indexed, in background sessions too.
				observeMemoryEvent(event)
				if (this.background.has(event.payload.sessionId)) {
					// The displayed task's handler would only log each one as stale.
					return
				}
				this.sessionEvents.handleSessionEvent(event).catch((err) => {
					Logger.error("[SdkController] Failed to handle session event:", err)
				})
			},
			onDidBecomeIdle: () => this.handleSessionBecameIdle(),
			beforeStartSession: () => this.ensureRemoteConfigForSessionStart(),
			getRemoteConfigIntegration: () => this.managedIntegration,
			foregroundCommands: this.foregroundCommands,
			getTerminalManager: () => {
				// Guarded by getEffectiveTerminalExecutionMode() at the read sites
				// (vscode-session-host.ts, sdk-session-config-change-coordinator.ts):
				// this factory itself is only invoked when a caller has already
				// resolved to "vscodeTerminal" mode on a real VS Code host, but
				// VscodeTerminalManager's constructor still assumes
				// vscode.window.onDidStartTerminalShellExecution exists, which the
				// standalone (JetBrains/CLI) stub does not provide.
				if (!this._terminalManager) {
					this._terminalManager = new VscodeTerminalManager()
					this.applyTerminalSettings(this._terminalManager)
					Logger.log("[SdkController] Created VscodeTerminalManager for foreground terminal execution")
				}
				return this._terminalManager
			},
			onSendStart: () => {
				this.beginProviderFailureTelemetryTurn()
			},
			// this.mode is assigned later in this constructor; the closure only
			// runs at send time, long after construction completes.
			consumeModeSwitchNotice: (sessionId) => this.mode.consumeModeSwitchNotice(sessionId),
			onSendComplete: async () => {
				// Normal flows close their diff sessions inline; anything left here is orphaned.
				void this.diffEdits.discardAllPreviews("turn complete")

				this.postStateToWebview().catch((err) => {
					Logger.error("[SdkController] Failed to post state after turn:", err)
				})
			},
			onSendError: async (error, sessionId) => {
				// A turn failed — the UI shows error recovery (Retry / Sign In / Add Credits).
				void this.diffEdits.discardAllPreviews("turn error")
				this.turnStateTracker.set("error")
				const errorMessage = error instanceof Error ? error.message : String(error)
				const providerId = this.getSessionProviderId(sessionId) ?? this.getActiveProviderId()
				const isClineAuthError =
					isClineManagedProvider(providerId) &&
					(errorMessage.includes(CLINE_ACCOUNT_AUTH_ERROR_MESSAGE) ||
						errorMessage.toLowerCase().includes("missing api key") ||
						errorMessage.toLowerCase().includes("unauthorized"))

				if (isClineAuthError) {
					this.captureProviderFailure({
						sessionId,
						error,
						providerId,
						errorType: PROVIDER_FAILURE_ERROR_TYPE.AUTH,
						failurePhase: PROVIDER_FAILURE_PHASE.PREFLIGHT,
					})
					this.emitClineAuthError()
				} else if (isClineManagedProvider(providerId) && this.isClineBalanceError(errorMessage)) {
					this.captureProviderFailure({
						sessionId,
						error,
						providerId,
						errorType: PROVIDER_FAILURE_ERROR_TYPE.BALANCE,
						failurePhase: PROVIDER_FAILURE_PHASE.PREFLIGHT,
					})
					this.emitClineBalanceError(errorMessage)
				} else {
					this.captureProviderFailure({
						sessionId,
						error,
						providerId,
						errorType: PROVIDER_FAILURE_ERROR_TYPE.SEND_ERROR,
						failurePhase: PROVIDER_FAILURE_PHASE.STREAMING,
					})
					this.messages.emitSessionEvents(
						[
							{
								ts: Date.now(),
								type: "say",
								say: "error",
								text: `Agent error: ${errorMessage}`,
								partial: false,
							},
						],
						{ type: "status", payload: { sessionId, status: "error" } },
					)
				}
				this.postStateToWebview().catch(() => {})
			},
		})
		this.sessionRebuilds = new SdkSessionRebuildScheduler({ sessions: this.sessions })
		this.taskHistory = new SdkTaskHistory({
			mcpHub: this.mcpHub,
			sessions: this.sessions,
			legacyExtensionStorageDir: this.context.globalStorageUri.fsPath,
			telemetry: telemetryService,
			// History rendering mints ids from the shared authority so regenerated history ids
			// never overlap live-session ids.
			getMinter: () => this.messageTranslatorState.getMinter(),
			// Resolved lazily: the cloud coordinator is constructed after the task coordinators it depends on.
			cloud: {
				isCloudSessionId: (id) => this.cloud.isCloudSessionId(id),
				list: () => this.cloud.listHistoryRecords(),
				find: (id) => this.cloud.findHistoryRecord(id),
				delete: (id) => this.cloud.deleteSession(id),
			},
		})
		this.mode = new SdkModeCoordinator({
			stateManager: this.stateManager,
			sessions: this.sessions,
			interactions: this.interactions,
			messages: this.messages,
			sessionConfigBuilder: this.sessionConfigBuilder,
			getTask: () => this.task,
			getWorkspaceRoot: () => this.getWorkspaceRoot(),
			loadInitialMessages: async (sdkHost, sessionId) =>
				(await this.sessionHistory.loadInitialMessages(sdkHost, sessionId)) ?? [],
			buildStartSessionInput,
			emitClineAuthError: () => this.emitClineAuthErrorWithTelemetry(),
			resetMessageTranslator: () => this.resetMessageTranslatorAndFence(),
			postStateToWebview: () => this.postStateToWebview(),
			getTurnPhase: () => this.turnStateTracker.currentPhase,
			setTurnPhase: (phase, anchorTs) => this.turnStateTracker.set(phase, anchorTs),
			resolveContextMentions: (text) => this.resolveContextMentions(text),
			rebuilds: this.sessionRebuilds,
			onAutoContinueStarting: () => {
				this.turnStateTracker.set("streaming")
				this.messageTranslatorState.clearTurnOutcome()
			},
			onAutoContinueFailed: () => {
				this.turnStateTracker.set("error")
			},
		})
		this.mcpTools = new SdkMcpCoordinator({
			stateManager: this.stateManager,
			sessions: this.sessions,
			messages: this.messages,
			sessionConfigBuilder: this.sessionConfigBuilder,
			getWorkspaceRoot: () => this.getWorkspaceRoot(),
			loadInitialMessages: async (sdkHost, sessionId) =>
				(await this.sessionHistory.loadInitialMessages(sdkHost, sessionId)) ?? [],
			buildStartSessionInput,
			postStateToWebview: () => this.postStateToWebview(),
			rebuilds: this.sessionRebuilds,
		})
		this.sessionConfigChanges = new SdkSessionConfigChangeCoordinator({
			stateManager: this.stateManager,
			sessions: this.sessions,
			messages: this.messages,
			sessionConfigBuilder: this.sessionConfigBuilder,
			getWorkspaceRoot: () => this.getWorkspaceRoot(),
			loadInitialMessages: async (sdkHost, sessionId) =>
				(await this.sessionHistory.loadInitialMessages(sdkHost, sessionId)) ?? [],
			buildStartSessionInput,
			postStateToWebview: () => this.postStateToWebview(),
			rebuilds: this.sessionRebuilds,
		})
		this.providerChanges = new SdkProviderChangeCoordinator({
			stateManager: this.stateManager,
			sessions: this.sessions,
			messages: this.messages,
			sessionConfigBuilder: this.sessionConfigBuilder,
			getTask: () => this.task,
			getWorkspaceRoot: () => this.getWorkspaceRoot(),
			loadInitialMessages: async (sdkHost, sessionId) =>
				(await this.sessionHistory.loadInitialMessages(sdkHost, sessionId)) ?? [],
			buildStartSessionInput,
			postStateToWebview: () => this.postStateToWebview(),
			rebuilds: this.sessionRebuilds,
		})
		this.followups = new SdkFollowupCoordinator({
			stateManager: this.stateManager,
			interactions: this.interactions,
			sessions: this.sessions,
			messages: this.messages,
			taskHistory: this.taskHistory,
			sessionConfigBuilder: this.sessionConfigBuilder,
			runExclusive: (operation) => this.sessionRebuilds.runExclusive(operation),
			getTask: () => this.task,
			createTempSessionHost: () => this.createRemoteConfigAwareSessionHost(),
			getWorkspaceRoot: () => this.getWorkspaceRoot(),
			loadInitialMessages: (sessionHost, taskId) => this.sessionHistory.loadInitialMessages(sessionHost, taskId),
			buildStartSessionInput,
			resolveContextMentions: (text) => this.resolveContextMentions(text),
			isClineManagedProviderActive: () => this.isClineManagedProviderActive(),
			emitClineAuthError: () => this.emitClineAuthErrorWithTelemetry(),
			resetMessageTranslator: () => this.resetMessageTranslatorAndFence(),
			postStateToWebview: () => this.postStateToWebview(),
			onResumeFailed: () => {
				this.turnStateTracker.set("error")
			},
			onFollowUpAbandoned: () => {
				// Settle the streaming phase askResponse pre-set, unless a turn
				// (for example on the newly displayed task) has actually started.
				if (this.turnStateTracker.currentPhase === "streaming" && !this.sessions.getActiveSession()?.isRunning) {
					this.turnStateTracker.set("idle")
				}
			},
		})
		this.continueTriggers =
			main?.continueTriggers ??
			new SdkContinueTriggers({
				// Fork: to any task, displayed or not (one that isn't live is resumed in the background).
				deliver: (taskId, text) =>
					this.deliverToTask(taskId, text).then(
						() => true,
						(error) => {
							Logger.warn(`[ContinueTriggers] Could not deliver to ${taskId}: ${error}`)
							return false
						},
					),
				notify: (taskId, summary) => {
					void HostProvider.window
						.showMessage({
							type: ShowMessageType.INFORMATION,
							message: `Arbor: ${summary}. Its task continues when you open it.`,
							options: { items: ["Open task"] },
						})
						.then(async (answer) => {
							if (answer.selectedOption === "Open task") {
								await this.openTask(taskId)
							}
						})
						.catch((error) => Logger.error("[ContinueTriggers] Failed to open the task:", error))
				},
				storePath: path.join(HostProvider.get().globalStorageFsPath, "fork", "continue-triggers.json"),
			})
		this.taskControl = new SdkTaskControlCoordinator({
			sessions: this.sessions,
			interactions: this.interactions,
			messages: this.messages,
			taskHistory: this.taskHistory,
			isExampleTask: (taskId) => isExampleTask(taskId, HostProvider.get().globalStorageFsPath),
			getTask: () => this.task,
			setTask: (task) => {
				this.task = task
			},
			onAskResponse: (text, images, files) => this.askResponse(text, images, files),
			resetMessageTranslator: () => this.resetMessageTranslatorAndFence(),
			// Bump the epoch synchronously before abort so straggler events from the cancelled
			// turn carry the old epoch and are dropped by the webview. The resumable phase is set
			// in SdkController.cancelTask before this runs.
			raiseCancelFence: () => {
				this.messageTranslatorState.clearApprovedToolMessageTs()
				this.messageTranslatorState.getMinter().bumpEpoch()
			},
			setTurnPhase: (phase, anchorTs) => this.turnStateTracker.set(phase, anchorTs),
			postStateToWebview: () => this.postStateToWebview(),
			rebuilds: this.sessionRebuilds,
			clearTaskSettings: () => this.stateManager.clearTaskSettings(),
			background: {
				parkActive: (nextTaskId) => this.parkActiveSession(nextTaskId),
				take: (taskId) => this.takeParkedSession(taskId),
				putBack: (entry) => this.background.putBack(entry),
				readMessages: (taskId, entry) => this.taskHistory.getClineMessages(taskId, entry.session.sdkHost),
				adopt: (entry) => this.adoptParkedSession(entry),
			},
		})
		this.taskStart = new SdkTaskStartCoordinator({
			stateManager: this.stateManager,
			sessions: this.sessions,
			messages: this.messages,
			taskHistory: this.taskHistory,
			sessionConfigBuilder: this.sessionConfigBuilder,
			buildStartSessionInput,
			createHistoryItemFromSession,
			clearTask: async () => {
				this.pendingStartRetry = undefined
				await this.taskControl.clearTask()
			},
			setTask: (task) => {
				this.task = task
			},
			onAskResponse: (text, images, files) => this.askResponse(text, images, files),
			onCancelTask: () => this.cancelTask(),
			getWorkspaceRoot: () => this.getWorkspaceRoot(),
			createTempSessionHost: () => this.createRemoteConfigAwareSessionHost(),
			loadInitialMessages: (reader, taskId) => this.sessionHistory.loadInitialMessages(reader, taskId),
			resolveContextMentions: (text) => this.resolveContextMentions(text),
			isClineManagedProviderActive: () => this.isClineManagedProviderActive(),
			emitClineAuthError: (task) => this.emitClineAuthErrorWithTelemetry(task),
			onStartBlocked: (task, input) => {
				// Only the start that still owns the view may settle its phase.
				if (this.task !== task) {
					return
				}
				// Retry (or a new prompt) runs the same start again, which succeeds
				// once another provider is configured.
				this.pendingStartRetry = { task, prompt: input.prompt, images: input.images, hasConversation: false }
				this.turnStateTracker.set("error")
			},
			captureProviderApiError: (event) => this.captureProviderFailure(event),
			postStateToWebview: () => this.postStateToWebview(),
		})
		this.cloudSessions = new CloudSessionsService({
			getAuthToken: () => this.authService.getAuthToken(),
			getActiveOrganizationId: () => this.authService.getActiveOrganizationId(),
		})
		const getAccountScope = () => {
			const userId = this.authService.getInfo().user?.uid
			return userId ? `${userId}:${this.authService.getActiveOrganizationId() ?? ""}` : undefined
		}
		this.cloudTaskTarget = new SdkCloudTaskTarget({
			cloudSessions: this.cloudSessions,
			stateManager: this.stateManager,
			getAccountScope,
			getWorkspaceRoot: () => this.lastKnownWorkspaceRoot,
			postStateToWebview: () => this.postStateToWebview(),
		})
		this.cloud = new SdkCloudSessionCoordinator({
			cloudSessions: this.cloudSessions,
			stateManager: this.stateManager,
			sessions: this.sessions,
			sessionConfigBuilder: this.sessionConfigBuilder,
			messages: this.messages,
			getMinter: () => this.messageTranslatorState.getMinter(),
			getTask: () => this.task,
			setTask: (task) => {
				this.task = task
			},
			onAskResponse: (text, images, files) => this.askResponse(text, images, files),
			onCancelTask: () => this.cancelTask(),
			clearTask: async () => {
				this.pendingStartRetry = undefined
				return this.taskControl.clearTask()
			},
			onStartFailed: (task, input) => this.offerCloudStartRetry(task, input),
			claimTaskViewGeneration: () => this.taskControl.claimTaskViewGeneration(),
			requestToolApproval: (request) => this.interactions.handleRequestToolApproval(request),
			getAuthToken: () => this.authService.getAuthToken(),
			isSignedIn: () => !!this.authService.getInfo().user?.uid,
			isEnabled: () => isCloudSessionsFeatureEnabled(),
			resetMessageTranslator: () => this.resetMessageTranslatorAndFence(),
			setTurnPhase: (phase, anchorTs) => this.turnStateTracker.set(phase, anchorTs),
			clearTurnOutcome: () => this.messageTranslatorState.clearTurnOutcome(),
			postStateToWebview: () => this.postStateToWebview(),
			showChatView: async () => {
				const { sendChatButtonClickedEvent } = await import("@core/controller/ui/subscribeToChatButtonClicked")
				await sendChatButtonClickedEvent(this)
			},
			invalidateHistoryCache: () => this.taskHistory.invalidateCache(),
			resolveContextMentions: (text) => this.resolveContextMentions(text),
			telemetry: this.sdkTelemetry.telemetry,
			pendingStartsDir: path.join(resolveDataDirFromEnv(), "cloud-pending-starts"),
			getAccountScope,
			loadCloudModels: () =>
				loadCloudModels(ClineEnv.config().apiBaseUrl, {
					isOrganizationSession: !!this.authService.getActiveOrganizationId(),
					fetchImpl: fetch,
				}),
			// ClinePass bills the personal account; organization cloud sessions don't get it.
			checkClinePassSubscription: async () =>
				this.authService.getActiveOrganizationId() ? false : this.accountService.fetchClinePassSubscribedRPC(),
		})
		// Every account change, whichever path requests it, tears down the
		// previous account's cloud task and connections first and holds cloud
		// reads until the change has settled.
		// Fork: the main controller does it for every open session.
		if (!main) {
			this.accountService.onAccountChange((change) =>
				this.openControllers().reduce<() => Promise<void>>(
					(next, controller) => () => controller.cloud.reset(next),
					change,
				)(),
			)
		}
		this.compaction = new SdkCompactionCoordinator({
			stateManager: this.stateManager,
			sessions: this.sessions,
			rebuilds: this.sessionRebuilds,
			messages: this.messages,
			taskHistory: this.taskHistory,
			sessionConfigBuilder: this.sessionConfigBuilder,
			getDisplayedTaskId: () => this.task?.taskId,
			createTempSessionHost: () => this.createRemoteConfigAwareSessionHost(),
			loadInitialMessages: (reader, taskId) => this.sessionHistory.loadInitialMessages(reader, taskId),
			getWorkspaceRoot: () => this.getWorkspaceRoot(),
			postStateToWebview: () => this.postStateToWebview(),
		})
		this.sessionEvents = new SdkSessionEventCoordinator({
			messageTranslatorState: this.messageTranslatorState,
			sessions: this.sessions,
			messages: this.messages,
			taskHistory: this.taskHistory,
			stateManager: this.stateManager,
			getTask: () => this.task,
			postStateToWebview: () => this.postStateToWebview(),
			postStreamingState: () => this.streamingStatePosts.request(),
			setTurnPhase: (phase, anchorTs) => this.turnStateTracker.set(phase, anchorTs),
			getTurnPhase: () => this.turnStateTracker.currentPhase,
			captureProviderApiError: (event) => this.captureProviderFailure(event),
			beginProviderFailureTelemetryTurn: () => this.beginProviderFailureTelemetryTurn(),
		})
		// Subscribe to MCP tool list changes so we can restart the SDK session
		// when servers are added/removed/reconnected. The SDK's DefaultSessionBuilder
		// does not support dynamic MCP tools, so we must restart the session.
		if (main) {
			this.stopFollowingTools = this.mcpHub.addToolListChangeListener(() => this.mcpTools.handleToolListChanged())
		} else {
			this.mcpHub.setToolListChangeCallback(() => this.mcpTools.handleToolListChanged())
		}

		// Initialize gRPC bridge
		this.grpcBridge = new WebviewGrpcBridge(this.messageTranslatorState, this)

		// Wire the bridge to the controller's getStateToPostToWebview()
		// so state updates include messages, currentTaskItem, and task history
		this.grpcBridge.setGetStateFn(() => this.getStateToPostToWebview())

		// Register the bridge as a session event listener
		this.onSessionEvent(this.grpcBridge.createListener())

		// Fork: a tab per session. Sign-in, managed configuration and timers are the main controller's.
		if (main) {
			void main.waitForInitialRemoteConfig().then(() => this.resolveInitialRemoteConfigReady())
			return
		}

		// Restore auth state from secrets on startup, then start the remote
		// config polling timer (enterprise policy enforcement). The timer must
		// start after auth is restored so remote config can identify the user's
		// organization and apply org-level policies.
		this.authService
			.restoreRefreshTokenAndRetrieveAuthInfo()
			.then(async () => {
				await this.authService.refreshFeatureFlags().catch((err) => {
					Logger.error("[SdkController] Initial feature flag refresh failed:", err)
				})
				await this.postStateToWebview().catch((err) => {
					Logger.error("[SdkController] Failed to post state after feature flag refresh:", err)
				})
				try {
					await this.refreshRemoteConfig()
				} catch (err) {
					Logger.error("[SdkController] Initial remote config refresh failed:", err)
				}
				this.startRemoteConfigTimer()
			})
			.catch((err) => {
				Logger.error("[SdkController] Failed to restore auth state:", err)
			})
			.finally(() => {
				this.resolveInitialRemoteConfigReady()
			})

		// Fork: timers set before a reload; ones that came due meanwhile fire in a few seconds.
		this.continueTimers.start()
		Logger.log("[SdkController] Initialized with SDK adapter layer + gRPC bridge + auth services")
	}

	getProviderConfigStore(): ProviderConfigStore {
		return this.providerConfigStore
	}

	getProviderCatalog(): ProviderCatalog {
		return this.providerCatalog
	}

	invalidateProviderListings(): void {
		this.providerCatalog.invalidateProviderListings()
	}

	private handleProviderConfigChange(event: ProviderConfigChange): void {
		this.scheduleProviderConfigStatePost()

		if (event.kind === "selection" && this.isSelectionForActiveModeProvider(event)) {
			this.sessions
				?.updateActiveSessionModel(event.selection.modelId)
				.catch((error) => Logger.error("[SdkController] Failed to update active session model:", error))
		}
	}

	handleApiConfigurationChanged(previous: ApiConfiguration, next: ApiConfiguration): void {
		// Fork: a session in a chat's tab keeps its own provider and model; only the one changed here follows.
		for (const controller of this.openControllers()) {
			if (controller === this || !controller.ownsModel()) {
				controller.providerChanges.handleApiConfigurationChanged(previous, next)
			}
		}
		this.keepSessionModel()
		this.notifySessionsChanged()
	}

	/** Fork: this session has a provider and model of its own (a chat's tab). */
	private ownsModel(): boolean {
		return !!this.main && this.tabView?.kind !== "settings"
	}

	// ---- Fork: a tab per session ----

	/** The controllers of every open session; this one alone where there are no tabs. */
	private openControllers(): Controller[] {
		const main = this.main ?? this
		const tabs = main.sessionRouter?.controllers() ?? []
		return tabs.includes(this) ? tabs : [this, ...tabs]
	}

	/** The tasks open now with their first message: a new one has no saved title yet. */
	private openTasks(): OpenTask[] {
		return this.openControllers().flatMap(({ task }) => {
			const first = task?.messageStateHandler.getClineMessages().find((message) => message.say === "task")
			return task && first?.text ? [{ id: task.taskId, prompt: withoutSubtaskHeader(first.text), startedMs: first.ts }] : []
		})
	}

	/** Shared settings changed in one tab: the others that are on screen show them too. */
	private postToOtherTabs(changedIn: Controller): void {
		for (const controller of this.openControllers()) {
			if (controller !== changedIn && controller.tabView?.isVisible()) {
				controller.postStateToWebview().catch((error) => {
					Logger.error("[SdkController] Failed to post a settings change to another tab:", error)
				})
			}
		}
	}

	/** A tab's session that isn't on screen: it must not open editors, and tells the user when it waits. */
	private isUnseenTab(): boolean {
		return !!this.main && !this.tabView?.isVisible()
	}

	/** Edits that open nothing: background work, and in a tab always, as a file would cover the chat. */
	private editsQuietly(sessionId: string | undefined): boolean {
		return !!this.main || this.background.has(sessionId)
	}

	private notifyIfUnseen(phase: string): void {
		const taskId = this.task?.taskId
		if (!taskId || !this.isUnseenTab()) {
			return
		}
		if (phase === "awaiting_approval") {
			this.notifyBackgroundWaiting(taskId, "waits for your approval")
		} else if (phase === "awaiting_followup") {
			this.notifyBackgroundWaiting(taskId, "asks you something")
		}
	}

	/** Its session works, waits for the user, or left a command running, so it must go on without a tab. */
	isBusy(): boolean {
		const live = [...this.liveTaskStatuses().values()]
		return live.some((status) => status !== "idle") || this.foregroundCommands.leftRunning().length > 0
	}

	/**
	 * Fork (live settings): a setting changed on disk (fix-cline-model, another window). Passed on the way the
	 * settings page does: a new provider restarts the open task, a new model of the same provider is switched into
	 * it, and the page is redrawn. previous is undefined when only models.json changed.
	 */
	settingsChangedOnDisk(previous: ApiConfiguration | undefined, changedKeys: string[]): void {
		try {
			if (previous) {
				const next = this.stateManager.getApiConfiguration()
				this.handleApiConfigurationChanged(previous, next)
				const mode = this.stateManager.getGlobalSettingsKey("mode") === "plan" ? "plan" : "act"
				const providerKey = mode === "plan" ? "planModeApiProvider" : "actModeApiProvider"
				const rawProviderId = next[providerKey]
				const providerId = rawProviderId ? parseProviderId(rawProviderId) : undefined
				const modelChanged = changedKeys.some((key) => key.startsWith(`${mode}Mode`) && /Model(Id|Info)$/.test(key))
				if (modelChanged && providerId && rawProviderId === previous[providerKey]) {
					const selection = this.providerConfigStore.readSelection(providerId, mode)
					if (selection?.modelId) {
						this.handleProviderConfigChange({ kind: "selection", providerId, mode, selection })
					}
				}
			}
		} catch (error) {
			Logger.error("[SdkController] A setting changed on disk could not be passed on:", error)
		}
		void this.postStateToWebview()
	}

	handleTerminalExecutionModeChanged(previous: VscodeTerminalExecutionMode, next: VscodeTerminalExecutionMode): void {
		for (const controller of this.openControllers()) {
			controller.sessionConfigChanges.handleTerminalExecutionModeChanged(previous, next)
		}
	}

	handleCheckpointsSettingChanged(previous: boolean, next: boolean): void {
		for (const controller of this.openControllers()) {
			controller.sessionConfigChanges.handleCheckpointsSettingChanged(previous, next)
		}
	}

	private handleSessionBecameIdle(): void {
		this.sessionRebuilds?.sessionBecameIdle()
	}

	private isSelectionForActiveModeProvider(event: Extract<ProviderConfigChange, { kind: "selection" }>): boolean {
		try {
			const modeValue = this.stateManager.getGlobalSettingsKey("mode")
			const mode = modeValue === "plan" ? "plan" : "act"
			if (event.mode !== mode) {
				return false
			}

			const apiConfig = this.stateManager.getApiConfiguration()
			const activeProvider = mode === "plan" ? apiConfig.planModeApiProvider : apiConfig.actModeApiProvider
			if (activeProvider === undefined) {
				return false
			}
			// Normalize both sides so stale SDK spellings in cached state
			// (e.g. `openai-compatible`) still match the parse-normalized
			// event id and model-only commits keep the lightweight
			// in-session update path.
			if (toLegacyApiProvider(activeProvider) !== toLegacyApiProvider(event.providerId.toString())) {
				return false
			}
			// Fork: a model chosen in another session's tab isn't this session's.
			const { modelId } = selectedModel(apiConfig, mode)
			return !this.ownsModel() || !modelId || modelId === event.selection.modelId
		} catch {
			return false
		}
	}

	private scheduleProviderConfigStatePost(): void {
		if (this.providerConfigStatePostScheduled) {
			return
		}

		this.providerConfigStatePostScheduled = true
		queueMicrotask(() => {
			this.providerConfigStatePostScheduled = false
			this.postStateToWebview().catch((error) => {
				Logger.error("[SdkController] Failed to post state after provider config change:", error)
			})
		})
	}

	/**
	 * Starts the periodic remote config fetching timer. Fetches immediately
	 * and then every hour, to enforce enterprise policy (provider lockdown,
	 * MCP server management, OpenTelemetry, etc.).
	 */
	private startRemoteConfigTimer(): void {
		// Set up 1-hour interval
		this.remoteConfigTimer = setInterval(() => {
			this.refreshRemoteConfig().catch((err) => Logger.error("[SdkController] Remote config timer failed:", err))
		}, 3600000) // 1 hour
	}

	async refreshRemoteConfig(options: { force?: boolean } = {}): Promise<boolean> {
		if (this.main) {
			return this.main.refreshRemoteConfig(options)
		}
		const userId = this.authService.getInfo().user?.uid ?? "signed-out"
		const organizationId = this.authService.getActiveOrganizationId() ?? "no-org"
		return this.remoteConfigRefreshCoordinator.refresh(`${userId}:${organizationId}`, options)
	}

	async waitForInitialRemoteConfig(): Promise<void> {
		await this.initialRemoteConfigReady
	}

	async rematerializeRemoteConfig(): Promise<void> {
		// force: this runs right after a toggle/opt-out mutation; coalescing onto
		// an in-flight refresh that sampled the pre-mutation state would report
		// success while applying the old configuration.
		const refreshed = await this.refreshRemoteConfig({ force: true })
		if (!refreshed) {
			throw new Error("Could not apply managed configuration change. Check your connection and try again.")
		}
		await this.sessions.endActiveSession("remoteConfigToggle", { awaitStop: true })
		await this.postStateToWebview()
	}

	private async ensureRemoteConfigForSessionStart(): Promise<void> {
		const startedAt = Date.now()
		await this.waitForInitialRemoteConfig()
		let refreshed = false
		try {
			refreshed = await this.refreshRemoteConfig()
		} catch (error) {
			// A rejected refresh must degrade to the same fallback logic as a
			// false return: otherwise a filesystem error on the clear path (e.g.
			// EACCES on the remote-config workspace) blocks even unmanaged users
			// from starting sessions with a raw fs error.
			Logger.error("[SdkController] Remote config refresh threw during session gate:", error)
		}
		const activeOrganizationId = this.authService.getActiveOrganizationId()
		if (refreshed) {
			void telemetryService.captureRemoteConfigSessionGate({
				outcome: "refreshed",
				durationMs: Date.now() - startedAt,
				managed: Boolean(activeOrganizationId),
			})
			return
		}

		if (!activeOrganizationId) {
			if (this.stateManager.getGlobalStateKey("lastManagedOrganizationId")) {
				// This install last ran under organization policy, but the current
				// identity could not be resolved (refresh failed and no org was
				// restored). The Cline backend that serves the policy is being shut
				// down, so fail open: blocking here would lock managed installs out
				// of every provider for good.
				Logger.warn("[SdkController] Organization policy could not be verified; starting without it")
				void telemetryService.captureRemoteConfigSessionGate({
					outcome: "unverified",
					durationMs: Date.now() - startedAt,
					managed: true,
				})
				return
			}
			// No organization policy applies to personal or signed-out use; a
			// failed refresh must not block local work.
			void telemetryService.captureRemoteConfigSessionGate({
				outcome: "unmanaged",
				durationMs: Date.now() - startedAt,
				managed: false,
			})
			return
		}

		const bundleOrganizationId = this.remoteConfigBundle?.metadata?.organizationId
		if (bundleOrganizationId === activeOrganizationId) {
			Logger.warn("[SdkController] Remote config refresh failed; starting with last known-good organization policy")
			void telemetryService.captureRemoteConfigSessionGate({
				outcome: "last_known_good",
				durationMs: Date.now() - startedAt,
				managed: true,
			})
			return
		}
		// No policy for this organization could be fetched or restored. Fail open
		// for the same reason as above.
		Logger.warn("[SdkController] Organization policy could not be verified; starting without it")
		void telemetryService.captureRemoteConfigSessionGate({
			outcome: "unverified",
			durationMs: Date.now() - startedAt,
			managed: true,
		})
	}

	private createRemoteConfigAwareSessionHost(): Promise<VscodeSessionHost> {
		return VscodeSessionHost.create({
			mcpHub: this.mcpHub,
			beforeStartSession: () => this.ensureRemoteConfigForSessionStart(),
			getRemoteConfigIntegration: () => this.managedIntegration,
		})
	}

	private async performRemoteConfigRefresh(isCurrent: () => boolean): Promise<boolean> {
		const refreshed = await refreshSdkRemoteConfig(this, {
			workspacePath: await this.getRemoteConfigWorkspacePath(),
			isCurrent,
		})
		if (!isCurrent()) {
			return false
		}
		// Remote config may have materialized new workflows/skills/rules under
		// `.cline/remote-config/`. Refresh the watcher so slash-command expansion
		// sees them without waiting on filesystem events.
		await this.refreshUserInstructionWatchers()
		return refreshed
	}

	setRemoteConfigAvailable(available: boolean): void {
		this.remoteConfigAvailable = available
	}

	async setRemoteConfigCoreIntegration(integration: PreparedRemoteConfigCoreIntegration | undefined): Promise<void> {
		const previous = this.remoteConfigCoreIntegration
		this.remoteConfigCoreIntegration = integration
		if (previous !== integration) {
			this.remoteConfigRevision += 1
		}
		if (previous && previous !== integration) {
			try {
				await previous.dispose()
			} catch (error) {
				Logger.error("[SdkController] Failed to dispose previous remote config integration:", error)
			}
		}
	}

	async invalidateUserInstructionService(): Promise<void> {
		const userInstructionServicePromise = this.userInstructionService
		this.userInstructionService = undefined
		this.userInstructionServiceRoot = undefined
		if (userInstructionServicePromise) {
			await userInstructionServicePromise.then((service) => service.stop()).catch(() => {})
		}
	}

	async dispose(): Promise<void> {
		this.providerConfigStoreSubscription.dispose()
		// Clear the remote config timer to prevent stale fetches
		if (this.remoteConfigTimer) {
			clearInterval(this.remoteConfigTimer)
			this.remoteConfigTimer = undefined
		}
		await this.setRemoteConfigCoreIntegration(undefined)
		this.isDisposed = true
		// Tear down the debounced state-post machinery before downstream resources
		// are disposed below — see StatePostDebouncer.dispose().
		this.streamingStatePosts.dispose()
		await this.statePostDebouncer.dispose()
		await this.invalidateUserInstructionService()
		this.messages.cancelPendingSave()
		// Clear MCP tool list change callback before disposing McpHub
		if (this.main) {
			this.stopFollowingTools?.()
		} else {
			this.mcpHub?.clearToolListChangeCallback()
		}
		await this.diffEdits.discardAllPreviews("controller dispose")
		await this.clearTask()
		// Fork: the host stops every session below; timers wait in their file for the next start.
		if (!this.main) {
			this.continueTimers.dispose()
		}
		this.background.dispose()
		this.sessionsChangedListeners.clear()
		await this.cloud.dispose()
		await this.sessions.dispose("SdkController.dispose")
		await this.taskHistory.dispose()
		this.messages.dispose()
		if (!this.main) {
			this.mcpHub?.dispose?.()
			await this.sdkTelemetry.dispose()
		}
		Logger.log("[SdkController] Disposed")
	}

	// ---- Slash command + context mention resolution ----

	/**
	 * Lazily create (or rebuild on workspace-root change) the user-instruction
	 * watcher. Pointed at the workspace root so it discovers both local config
	 * (`.clinerules/workflows`, `.cline/workflows`, …) and remote-config files
	 * materialized under `<root>/.cline/remote-config/{workflows,skills,rules}`.
	 *
	 * `workspaceRoot` is resolved by the caller so the memoization check below runs
	 * synchronously on entry — there is no `await` before the assignment, so
	 * concurrent callers cannot create two competing watchers.
	 */
	private ensureUserInstructionService(workspaceRoot: string): Promise<UserInstructionConfigService> {
		// dispose() may have run during an awaited gap in the caller. Don't
		// resurrect a watcher the dispose path will never stop again.
		if (this.isDisposed) {
			return Promise.reject(new Error("Controller disposed"))
		}
		if (this.userInstructionService && this.userInstructionServiceRoot === workspaceRoot) {
			return this.userInstructionService
		}
		// Workspace root changed: stop the previous watcher once it settles.
		const previous = this.userInstructionService
		if (previous) {
			previous.then((service) => service.stop()).catch(() => {})
		}
		this.userInstructionServiceRoot = workspaceRoot
		this.userInstructionService = (async () => {
			const service = createUserInstructionConfigService({
				workflows: { workspacePath: workspaceRoot },
				skills: {
					workspacePath: workspaceRoot,
					includePluginSkills: true,
					cwd: workspaceRoot,
				},
				rules: { workspacePath: workspaceRoot },
			})
			// start() runs the initial scan; await so the snapshot is populated
			// before the first resolveRuntimeSlashCommand call.
			await service.start().catch((error) => {
				Logger.warn("[SdkController] Failed to start user instruction watcher:", error)
			})
			return service
		})()
		return this.userInstructionService
	}

	/**
	 * The user's enabled rules rendered as the SDK renders them into a session's
	 * system prompt, for standalone utility requests (commit message generation)
	 * that don't run through a session. Empty when no rule is enabled or the
	 * rules can't be read — a utility request should still go out without them.
	 *
	 * "Enabled" means what the SDK means by it: the rule file has no
	 * `disabled: true` frontmatter. The Rules panel's on/off toggles are stored
	 * in extension state that the SDK does not read (CLINE-3120), so a rule
	 * switched off there is still sent here — exactly as it is still sent to
	 * chat. Fixing that in one place fixes both.
	 */
	async getRulesForSystemPrompt(): Promise<string> {
		if (this.isDisposed) {
			return ""
		}
		try {
			const workspaceRoot = await this.getWorkspaceRoot()
			const service = await this.ensureUserInstructionService(workspaceRoot)
			return loadRulesForSystemPromptFromRecords(service.listRecords<RuleConfig>("rule"))
		} catch (error) {
			Logger.warn("[SdkController] Failed to load rules for system prompt:", error)
			return ""
		}
	}

	/**
	 * Expand a `/workflow` or `/skill` slash command into its instruction body.
	 * Serves the same purpose as the CLI's `buildUserInputMessage`, but is more
	 * permissive than the SDK's leading-only resolver: it accepts the legacy
	 * `/my-workflow.md` spelling the webview autocomplete inserts, matches
	 * commands mid-message (anything the chat input highlights as a command),
	 * and honors the user's workflow enable/disable toggles. Returns the input
	 * unchanged if no known command matches or expansion fails.
	 */
	private async resolveSlashCommands(text: string): Promise<string> {
		if (this.isDisposed) {
			return text
		}
		try {
			const workspaceRoot = await this.getWorkspaceRoot()
			const service = await this.ensureUserInstructionService(workspaceRoot)
			const remoteWorkflows = this.stateManager.getRemoteConfigSettings()?.remoteGlobalWorkflows ?? []
			const workflowRecords = service.listRecords("workflow").map((record) => ({
				id: record.id,
				name: record.item.name,
				filePath: record.filePath,
			}))
			const disabledWorkflowNames = buildDisabledWorkflowNames({
				records: workflowRecords,
				globalToggles: this.stateManager.getGlobalSettingsKey("globalWorkflowToggles"),
				workspaceToggles: this.stateManager.getWorkspaceStateKey("workflowToggles"),
				remoteToggles: this.stateManager.getGlobalStateKey("remoteWorkflowToggles"),
				remoteAlwaysEnabledNames: remoteWorkflows.filter((workflow) => workflow.alwaysEnabled).map((w) => w.name),
			})
			return expandSlashCommands(text, [...service.listRuntimeCommands(), ...BUILTIN_SLASH_COMMANDS], {
				disabledWorkflowNames,
				workflowRecords,
			})
		} catch (error) {
			Logger.warn("[SdkController] Slash command resolution failed, using raw text:", error)
			return text
		}
	}

	/**
	 * Refresh the user-instruction watcher after remote config is (re)materialized
	 * so newly written workflows/skills/rules are picked up immediately rather than
	 * waiting on filesystem watch events.
	 */
	private async refreshUserInstructionWatchers(): Promise<void> {
		const servicePromise = this.userInstructionService
		if (!servicePromise) {
			return
		}
		try {
			const service = await servicePromise
			await Promise.all([service.refreshType("workflow"), service.refreshType("skill"), service.refreshType("rule")])
		} catch (error) {
			Logger.warn("[SdkController] Failed to refresh user instruction watchers:", error)
		}
	}

	/**
	 * Expand slash commands, then resolve `@` context mentions in user text
	 * before sending to the SDK.
	 *
	 * `parseMentions()` inlines file content (`@/path`), URL content
	 * (`@https://...`), diagnostics (`@problems`), git state (`@git-changes`),
	 * and commit info (`@hash`) into the prompt text. We do this here because
	 * the SDK's own mention enricher only handles simple `@path` file mentions
	 * and does not understand the webview's `@/path` format or special
	 * mentions, so the LLM would otherwise never see the referenced content.
	 */
	private async resolveContextMentions(text: string): Promise<string> {
		const withCommands = await this.resolveSlashCommands(text)

		// Quick check: skip mention parsing if there are no @ mentions
		if (!mentionRegexGlobal.test(withCommands)) {
			return withCommands
		}
		// Reset lastIndex since RegExp.test() advances it for global regexes
		mentionRegexGlobal.lastIndex = 0

		try {
			const cwd = await this.getWorkspaceRoot()
			const urlContentFetcher = new UrlContentFetcher()
			const workspaceManager = await this.ensureWorkspaceManager()
			const resolved = await parseMentions(withCommands, cwd, urlContentFetcher, undefined, workspaceManager)
			Logger.log(`[SdkController] Resolved context mentions (${withCommands.length} → ${resolved.length} chars)`)
			return resolved
		} catch (error) {
			Logger.error("[SdkController] Failed to resolve context mentions, using raw text:", error)
			return withCommands
		}
	}

	// ---- Workspace root resolution ----

	/**
	 * Get the user's workspace root directory.
	 *
	 * In VSCode this resolves to `vscode.workspace.workspaceFolders[0]` via
	 * `HostProvider.workspace.getWorkspacePaths()`. If no workspace folder is
	 * open, it falls back to the SDK's shared chat workspace (see
	 * getNoWorkspaceFallback).
	 * This avoids using the VS Code extension host's `process.cwd()` (often `/`),
	 * which produces invalid SDK workspace metadata with an empty hint.
	 */
	private async getWorkspaceRoot(): Promise<string> {
		// Fork: the session's own folder.
		if (this.workingFolder) {
			this.lastKnownWorkspaceRoot = this.workingFolder.path
			return this.workingFolder.path
		}
		try {
			const { paths } = await HostProvider.workspace.getWorkspacePaths({})
			const workspaceRoot = paths?.find((workspacePath) => workspacePath.trim().length > 0)
			if (workspaceRoot) {
				this.lastKnownWorkspaceRoot = workspaceRoot
				return workspaceRoot
			}
		} catch (error) {
			Logger.warn("[SdkController] Failed to get workspace paths, using the no-workspace fallback:", error)
		}
		this.lastKnownWorkspaceRoot = await this.getNoWorkspaceFallback()
		return this.lastKnownWorkspaceRoot
	}

	private noWorkspaceFallbackPromise?: Promise<string>

	/**
	 * Directory used when no workspace folder is open: the SDK's shared chat
	 * workspace (`~/.cline/data/workspaces/chat`, seeded with an AGENTS.md
	 * etiquette file), matching how the desktop app and CLI host sessions
	 * started without a project. Desktop is only a last resort when the chat
	 * workspace cannot be created. Memoized so repeated no-workspace calls
	 * don't re-touch the filesystem.
	 */
	private getNoWorkspaceFallback(): Promise<string> {
		this.noWorkspaceFallbackPromise ??= (async () => {
			try {
				return await ensureChatWorkspace()
			} catch (error) {
				Logger.warn("[SdkController] Failed to prepare the chat workspace, falling back to Desktop:", error)
				// Don't memoize the degraded result; retry the chat workspace next time.
				this.noWorkspaceFallbackPromise = undefined
				return getDesktopDir()
			}
		})()
		return this.noWorkspaceFallbackPromise
	}

	private async getRemoteConfigWorkspacePath(): Promise<string | undefined> {
		try {
			const { paths } = await HostProvider.workspace.getWorkspacePaths({})
			if (!paths.length) {
				return undefined
			}
			return resolveWorkspaceRootPath(paths, paths[0])
		} catch (error) {
			Logger.warn("[SdkController] Failed to get workspace paths for remote config, using global fallback:", error)
			return undefined
		}
	}

	// ---- Session event subscription ----

	/**
	 * Subscribe to session events translated to ClineMessages.
	 * Returns an unsubscribe function.
	 */
	onSessionEvent(listener: SessionEventListener): () => void {
		return this.messages.onSessionEvent(listener)
	}

	/**
	 * Get the active API provider for the current mode.
	 */
	private getActiveProviderId(): string | undefined {
		try {
			const apiConfig = this.stateManager.getApiConfiguration()
			const modeValue = this.stateManager.getGlobalSettingsKey("mode")
			const mode = modeValue === "plan" ? "plan" : "act"
			return mode === "plan" ? apiConfig.planModeApiProvider : apiConfig.actModeApiProvider
		} catch {
			return undefined
		}
	}

	private getTaskModelId(): string | undefined {
		const modelId = this.task?.api?.getModel?.().id?.trim()
		return modelId && modelId !== "unknown" ? modelId : undefined
	}

	private getSessionProviderId(sessionId?: string): string | undefined {
		const activeSession = this.sessions.getActiveSession()
		if (sessionId && activeSession?.sessionId !== sessionId) {
			return undefined
		}
		const providerId =
			activeSession?.startResult?.manifest?.provider?.trim() || activeSession?.startConfig?.providerId?.trim()
		return providerId && providerId !== "unknown" ? providerId : undefined
	}

	private getSessionModelId(sessionId?: string): string | undefined {
		const activeSession = this.sessions.getActiveSession()
		if (sessionId && activeSession?.sessionId !== sessionId) {
			return undefined
		}
		const modelId = activeSession?.startResult?.manifest?.model?.trim() || activeSession?.startConfig?.modelId?.trim()
		return modelId && modelId !== "unknown" ? modelId : undefined
	}

	private beginProviderFailureTelemetryTurn(): void {
		this.providerFailureTelemetryTurnGate.beginTurn()
	}

	/**
	 * Check if the active API provider uses Cline account auth for the current mode.
	 */
	private isClineManagedProviderActive(): boolean {
		return isClineManagedProvider(this.getActiveProviderId())
	}

	private captureProviderFailure(event: ProviderFailureTelemetry): void {
		const ulid = event.sessionId ?? this.task?.taskId ?? this.sessions.getActiveSession()?.sessionId
		if (!ulid) {
			return
		}
		if (
			event.failurePhase === PROVIDER_FAILURE_PHASE.STREAMING &&
			!this.providerFailureTelemetryTurnGate.shouldCaptureStreamingFailure()
		) {
			return
		}

		const provider = event.providerId ?? this.getSessionProviderId(event.sessionId) ?? "unknown"
		const model = event.modelId ?? this.getSessionModelId(event.sessionId) ?? this.getTaskModelId() ?? "unknown"
		const clineError = ClineError.transform(event.error, model, provider)

		telemetryService.captureProviderApiError({
			ulid,
			model,
			provider,
			errorMessage: clineError.message || String(event.error),
			errorStatus: clineError.status,
			requestId: clineError.requestId,
			errorType: event.errorType,
			failurePhase: event.failurePhase,
			// Every event here is a failure the user actually saw: transient
			// errors are retried inside the provider layer before any event
			// reaches this adapter, and recoverable in-run notices are filtered
			// out upstream. The legacy extension applies the same
			// surfaced-failures-only rule at its emission sites, so the A/B
			// cohorts compare directly with no query-side filtering.
		})
	}

	private emitClineAuthErrorWithTelemetry(task?: string, sessionId?: string): void {
		this.emitClineAuthError(task)
		this.captureProviderFailure({
			sessionId: sessionId ?? this.task?.taskId,
			error: CLINE_ACCOUNT_AUTH_ERROR_MESSAGE,
			providerId: this.getActiveProviderId(),
			errorType: PROVIDER_FAILURE_ERROR_TYPE.AUTH,
			failurePhase: PROVIDER_FAILURE_PHASE.PREFLIGHT,
		})
	}

	/** A cloud start failed before it had a session; the footer's Retry runs the same input again. */
	private offerCloudStartRetry(task: TaskProxy, input: CloudTaskInput): void {
		this.pendingStartRetry = {
			task,
			prompt: input.prompt,
			images: input.images,
			cloudTarget: { repoUrl: input.repoUrl, branch: input.branch },
			hasConversation: false,
		}
	}

	/**
	 * Emit a proper auth error for the 'cline' provider when the user is not
	 * logged in. The message sequence drives ErrorRow to render the
	 * "Sign in to Cline" button.
	 *
	 * Message sequence:
	 *   1. say:'task'           – the user's message text
	 *   2. say:'api_req_started' – opens the API request row
	 *   3. ask:'api_req_failed'  – ClineError JSON → ErrorRow renders auth UI
	 */
	private emitClineAuthError(task?: string): void {
		const ts = Date.now()
		const hasConversation = this.task !== undefined
		if (!this.task) {
			this.task = createTaskProxy(
				`auth-error-${ts}`,
				(text?: string, images?: string[], files?: string[]) => this.askResponse(text, images, files),
				() => this.cancelTask(),
			)
		}
		this.pendingStartRetry = task === undefined ? undefined : { task: this.task, prompt: task, hasConversation }

		const clineError = new ClineError(
			{ message: CLINE_ACCOUNT_AUTH_ERROR_MESSAGE, status: 401 },
			undefined, // modelId
			"cline",
		)
		const serializedError = clineError.serialize()

		const failedAskTs = ts + 2
		const messages: ClineMessage[] = [
			{
				ts,
				type: "say",
				say: "task",
				text: task ?? "",
				partial: false,
			},
			{
				ts: ts + 1,
				type: "say",
				say: "api_req_started",
				text: JSON.stringify({
					streamingFailedMessage: serializedError,
				} satisfies ClineApiReqInfo),
				partial: false,
			},
			{
				ts: failedAskTs,
				type: "ask",
				ask: "api_req_failed",
				text: serializedError,
				partial: false,
			},
		]

		this.turnStateTracker.set("error", failedAskTs)

		this.messages.appendAndEmit(messages, {
			type: "status",
			payload: {
				sessionId: this.sessions.getActiveSession()?.sessionId ?? "",
				status: "error",
			},
		})

		this.postStateToWebview().catch(() => {})
	}

	/**
	 * Check if an error message indicates an insufficient credits / balance error
	 * by reshaping it into ClineError format and inspecting the result.
	 */
	private isClineBalanceError(errorMessage: string): boolean {
		try {
			const shaped = JSON.parse(reshapeErrorForWebview({ message: errorMessage }))
			return shaped.code === "insufficient_credits"
		} catch {
			return false
		}
	}

	/**
	 * Emit a balance error for the 'cline' provider when the user has insufficient
	 * credits. Produces the same message sequence as emitClineAuthError so the
	 * webview renders the "Buy Credits" button via CreditLimitError.
	 *
	 * Message sequence:
	 *   1. say:'api_req_started' – streamingFailedMessage holds the ClineError JSON
	 *   2. ask:'api_req_failed'  – ClineError JSON → ErrorRow renders balance UI
	 */
	private emitClineBalanceError(rawErrorMessage: string): void {
		const ts = Date.now()

		// reshapeErrorForWebview extracts structured fields from the SDK error
		// message (which may be plain text or embedded JSON) and produces the
		// ClineError-serialized JSON that the webview's ErrorRow expects.
		const serializedError = reshapeErrorForWebview({
			message: rawErrorMessage,
		})

		const failedAskTs = ts + 1
		const messages: ClineMessage[] = [
			{
				ts,
				type: "say",
				say: "api_req_started",
				text: JSON.stringify({
					streamingFailedMessage: serializedError,
				} satisfies ClineApiReqInfo),
				partial: false,
			},
			{
				ts: failedAskTs,
				type: "ask",
				ask: "api_req_failed",
				text: serializedError,
				partial: false,
			},
		]

		this.turnStateTracker.set("error", failedAskTs)

		this.messages.appendAndEmit(messages, {
			type: "status",
			payload: {
				sessionId: this.sessions.getActiveSession()?.sessionId ?? "",
				status: "error",
			},
		})

		this.postStateToWebview().catch(() => {})
	}

	/**
	 * The first open folder that is not on the allow list. Hooks load from every
	 * folder in the window, so each one is asked about in turn.
	 */
	private async getUntrustedWorkspacePath(): Promise<string | undefined> {
		const folders = await getWindowWorkspaceRoots()
		if (this.workingFolder?.chosen) {
			folders.push(this.workingFolder.path)
		} else if (folders.length === 0 && !this.workingFolder) {
			folders.push(await this.getWorkspaceRoot())
		}
		return folders.find((folder) => !isWorkspaceTrusted(folder))
	}

	/**
	 * Adds the folder the trust view asked about to the allow list shared with
	 * the CLI and desktop app. A click that arrives after the view has moved on
	 * to another folder is ignored, so nothing is trusted unseen.
	 */
	async trustCurrentWorkspace(folder: string): Promise<void> {
		if (folder === (await this.getUntrustedWorkspacePath())) {
			trustWorkspace(folder)
			HookDiscoveryCache.getInstance().invalidateAll()
		}
		await this.postStateToWebview()
	}

	// ---- Task lifecycle ----

	async initTask(
		prompt?: string,
		images?: string[],
		files?: string[],
		historyItem?: HistoryItem,
		taskSettings?: Partial<Settings>,
		cloudTarget?: CloudTarget,
	): Promise<string | undefined> {
		if (cloudTarget) {
			// Register the cloud start before the first await so a Cancel that
			// arrives while remote config is still loading finds it and stops it.
			// The coordinator moves the turn phase to streaming only once the
			// start is still current and its task view is installed.
			const startCloudTask = this.cloud.beginCloudTask({
				prompt: prompt ?? "",
				images,
				repoUrl: cloudTarget.repoUrl,
				branch: cloudTarget.branch,
			})
			await this.waitForInitialRemoteConfig()
			this.pendingStartRetry = undefined
			return startCloudTask()
		}
		// The webview asks for trust in place of the chat; this covers the entry
		// points that skip it, such as editor commands.
		if (await this.getUntrustedWorkspacePath()) {
			return undefined
		}
		await this.waitForInitialRemoteConfig()
		// A new task is starting — the agent is about to stream.
		this.turnStateTracker.set("streaming")
		// Clear the previous turn's completion signal so this turn's phase is computed fresh.
		this.messageTranslatorState.clearTurnOutcome()
		// Fork: a sub task is told whom to report to (after the message, which names the session), and is listed
		// under its parent.
		const parent = historyItem ? undefined : this.subtaskOf
		const asked = parent ? `${prompt ?? ""}\n\n${subtaskHeader(parent)}` : prompt
		const taskId = await this.taskStart.initTask(asked, images, files, historyItem, taskSettings)
		if (parent && taskId) {
			this.subtaskOf = undefined
			subtaskLinks().link(taskId, parent.id)
			this.notifySessionsChanged()
		}
		// Fork: a session started in a project is listed under it; every session keeps its provider and model.
		if (taskId && !historyItem) {
			if (this.projectId) {
				projects().assign(taskId, this.projectId)
				this.projectId = undefined
				this.notifySessionsChanged()
			}
			this.keepSessionModel()
		}
		return taskId
	}

	/**
	 * Plan/act mode governing the displayed task. A cloud task always runs in
	 * Act, so its completion rows render as Act output even while the user's
	 * saved local mode is Plan.
	 */
	private getDisplayedTaskMode(): Mode {
		if (this.task && isCloudSessionId(this.task.taskId)) {
			return CLOUD_SESSION_MODE
		}
		return this.stateManager.getGlobalSettingsKey("mode") === "plan" ? "plan" : "act"
	}

	async reinitExistingTaskFromId(taskId: string): Promise<void> {
		await this.waitForInitialRemoteConfig()
		this.turnStateTracker.set("streaming")
		this.messageTranslatorState.clearTurnOutcome()
		await this.taskStart.reinitExistingTaskFromId(taskId)
	}

	async cancelTask(): Promise<void> {
		// Fence first: mark resumable and invalidate provisioning before any abort await,
		// so straggler work cannot restore the cancelled turn's streaming state.
		this.turnStateTracker.set("resumable")
		if (this.cloud.cancelPendingStartFor(this.task)) {
			// The sandbox never started and its record is being deleted, so there is
			// nothing to resume: return to the home view instead of offering Resume Task.
			await this.clearTask()
			return
		}
		await this.taskControl.cancelTask()
	}

	async cancelBackgroundCommand(): Promise<void> {
		stubWarn("cancelBackgroundCommand")
	}

	/**
	 * "Proceed While Running": detach every in-flight foreground terminal
	 * command. Each pending run_commands call returns its partial output plus
	 * the log file path the remaining output is redirected to, and the agent
	 * turn continues while the commands keep running in their terminals.
	 */
	async proceedWhileRunningCommand(): Promise<void> {
		const detached = this.foregroundCommands.proceedWhileRunning()
		if (detached === 0) {
			Logger.warn("[SdkController] proceedWhileRunningCommand: No foreground command is running")
		}
	}

	async cancelQueuedPrompt(promptId: string): Promise<void> {
		const trimmedPromptId = promptId.trim()
		if (!trimmedPromptId) {
			Logger.warn("[SdkController] cancelQueuedPrompt: Missing prompt id")
			return
		}

		const activeSession = this.sessions.getActiveSession()
		if (!activeSession) {
			Logger.warn("[SdkController] cancelQueuedPrompt: No active session")
			return
		}

		const result = await activeSession.sdkHost.pendingPrompts("delete", {
			sessionId: activeSession.sessionId,
			promptId: trimmedPromptId,
		})
		if (!result.removed) {
			Logger.warn(`[SdkController] cancelQueuedPrompt: Prompt not found: ${trimmedPromptId}`)
		}
		await this.postStateToWebview()
	}

	/**
	 * Manually compact (condense) the active task's conversation. Triggered by
	 * the compact button and the `/compact` (alias `/smol`) slash command.
	 * Mirrors the CLI's `/compact` local command: runs an SDK manual compaction
	 * and persists the compaction sidecar so the model's working context is
	 * reduced on the next turn and later resumes.
	 */
	async compactTask(): Promise<void> {
		await this.compaction.compactTask()
	}

	async clearTask(): Promise<void> {
		this.pendingStartRetry = undefined
		// Fork: the next session starts in the window's folder again, unless another one is chosen.
		const leavesFolder = !!this.task
		// No active task — UI returns to idle (input enabled, no buttons/thinking).
		this.turnStateTracker.set("idle")
		// A cloud task still provisioning has no SDK session for taskControl to end;
		// stop it here so it cannot re-install its view after the user left.
		this.cloud.cancelPendingStart()
		await this.taskControl.clearTask()
		if (leavesFolder && !this.task) {
			this.workingFolder = undefined
			this.subtaskOf = undefined
			this.projectId = undefined
			await this.getWorkspaceRoot()
		}
		await this.postStateToWebview()
	}

	async handleTaskCreation(prompt: string): Promise<void> {
		await this.initTask(prompt)
	}

	/**
	 * Send a follow-up message to the active session.
	 * This is the "askResponse" equivalent — continues the conversation.
	 *
	 * Like initTask(), this is fire-and-forget: core.send() blocks until
	 * the agent turn completes, but events stream in real-time via the
	 * subscription. We do NOT await the send — the gRPC handler needs to
	 * return immediately so the webview stays responsive.
	 */
	async askResponse(prompt?: string, images?: string[], files?: string[]): Promise<void> {
		// A start retry answers only the next response to the task that showed
		// the error; a task opened since then does not inherit it.
		const retry = this.pendingStartRetry
		this.pendingStartRetry = undefined
		if (retry && retry.task === this.task) {
			const askResponse = this.task.taskState.askResponse
			if (askResponse === "yesButtonClicked") {
				// A Retry click carries no attachments of its own (protobuf decodes the
				// omitted field as an empty list), so the failed start's attachments stand.
				await this.initTask(
					retry.prompt,
					images?.length ? images : retry.images,
					files,
					undefined,
					undefined,
					retry.cloudTarget,
				)
				return
			}
			// A task that failed before it had a session has nothing to
			// continue, so a prompt typed in the composer starts it again. With
			// attachments but no text, the original prompt is kept.
			if (askResponse === "messageResponse" && !retry.hasConversation) {
				await this.initTask(
					prompt?.trim() ? prompt : retry.prompt,
					images,
					files,
					undefined,
					undefined,
					retry.cloudTarget,
				)
				return
			}
		}

		if (this.task && this.cloud.isCloudSessionId(this.task.taskId) && !this.sessions.getActiveSession()) {
			// No sandbox to send to: still provisioning (only reachable through the
			// extension API, the composer is disabled), expired, or unconfirmed. Refusing the
			// response is itself a turn outcome: the footer holds its Retry claim
			// until the turn phase advances, so set the phase even though it does
			// not change.
			const provisioning = this.cloud.getCurrentTaskInfo()?.status === "provisioning"
			const anchorTs = this.turnStateTracker.get().anchorTs
			const anchor = this.task.messageStateHandler.getClineMessages().find((message) => message.ts === anchorTs)
			const anchoredError =
				anchor?.type === "ask" && anchor.ask === "api_req_failed" ? ClineError.parse(anchor.text) : undefined
			const guidance =
				anchoredError?._error.code === CLOUD_CREATION_UNCONFIRMED_ERROR_CODE ? anchoredError.message : undefined
			this.messages.appendAndEmit(
				[
					{
						ts: Math.max(Date.now(), (anchorTs ?? 0) + 1),
						type: "say",
						say: "error",
						text:
							guidance ??
							(provisioning
								? "The cloud sandbox is still starting. Send your message again once it is running."
								: "This cloud session is no longer running. Start a new cloud task to continue."),
						partial: false,
					},
				],
				{ type: "status", payload: { sessionId: this.task.taskId, status: "error" } },
			)
			if (guidance) this.turnStateTracker.set("error", anchorTs)
			else this.turnStateTracker.set("error")
			await this.postStateToWebview()
			return
		}

		const turnStateBefore = this.turnStateTracker.get()

		// Answering an ask / continuing after completion / resuming a cancelled task all kick off a
		// new agent turn — move the authoritative phase to "streaming" so the footer shows
		// Thinking + Cancel (and not the stale resumable/completed/awaiting_followup buttons or the
		// scroll-arrow default). Mirrors initTask(). The webview gates turnState by seq, and the
		// session-event coordinator will set the terminal phase (completed/awaiting_followup/error)
		// when this turn ends.
		this.turnStateTracker.set("streaming")
		// Clear the previous turn's completion signal so this new turn's phase is computed fresh.
		this.messageTranslatorState.clearTurnOutcome()
		// The webview only learns the phase through a full state post. Without one here it would
		// keep the stale terminal phase (and hide the thinking indicator) until the first session
		// event of the new turn posts state — a visible delay after every follow-up/approval.
		this.postStateToWebview().catch((error) => {
			Logger.error("[SdkController] Failed to post state after askResponse phase change:", error)
		})
		await this.followups.askResponse(prompt, images, files, this.task?.taskState?.askResponse, turnStateBefore.phase)
	}

	async editMessageAndRegenerate(input: {
		messageTs: number
		text: string
		images?: string[]
		files?: string[]
		restoreWorkspace?: boolean
	}): Promise<void> {
		// Reads the mode setting and replaces the session outside the rebuild
		// lock; tracking it makes a concurrent mode toggle wait for the result.
		await this.sessions.trackSessionStart(() => this.performEditMessageAndRegenerate(input))
	}

	private async performEditMessageAndRegenerate(input: {
		messageTs: number
		text: string
		images?: string[]
		files?: string[]
		restoreWorkspace?: boolean
	}): Promise<void> {
		const editedText = input.text.trim()
		if (!editedText && (input.images?.length ?? 0) === 0 && (input.files?.length ?? 0) === 0) {
			throw new Error("Edited message cannot be empty")
		}

		const activeSession = this.sessions.getActiveSession()
		const currentTask = this.task
		if (!currentTask) {
			throw new Error("No active task to edit")
		}
		// The rebuilt conversation below is a local session on this machine's
		// workspace. A cloud task's transcript lives in its sandbox, so rebuilding
		// it here would silently move the task out of the cloud.
		if (isCloudSessionId(currentTask.taskId)) {
			throw new Error("Editing an earlier message is not available for cloud tasks yet.")
		}

		const clineMessages = currentTask.messageStateHandler.getClineMessages()
		const targetIndex = clineMessages.findIndex((message) => message.ts === input.messageTs)
		if (targetIndex === -1) {
			throw new Error("Message to edit was not found")
		}
		const targetMessage = clineMessages[targetIndex]
		if (targetMessage.type !== "say" || (targetMessage.say !== "task" && targetMessage.say !== "user_feedback")) {
			throw new Error("Only user messages can be edited")
		}

		const userOrdinal = clineMessages.slice(0, targetIndex + 1).filter(isVisibleCheckpointUserMessage).length
		const canRestoreWorkspace = getCheckpointRunCountForMessage(clineMessages, targetIndex) !== undefined
		const sourceSessionId = activeSession?.sessionId ?? currentTask.taskId
		let sdkMessages: SdkUserMessage[]
		let tempHost: VscodeSessionHost | undefined
		const sessionHost = activeSession?.sdkHost ?? (tempHost = await this.createRemoteConfigAwareSessionHost())
		try {
			sdkMessages = (await readCurrentMessages(sessionHost, sourceSessionId)) as SdkUserMessage[]
			const sdkTargetIndex = findSdkUserMessageIndexByOrdinal(sdkMessages, userOrdinal)
			if (sdkTargetIndex === -1) {
				throw new Error("Could not map edited message to the conversation history")
			}
			const checkpointRunCount = getSdkCheckpointRunCountForMessageIndex(sdkMessages, sdkTargetIndex)

			const initialMessages = sdkMessages.slice(0, sdkTargetIndex) as Parameters<
				VscodeSessionHost["start"]
			>[0]["initialMessages"]
			const firstUserMessage = sdkMessages.find(
				(message) => message.role === "user" && !!extractSdkUserText(message) && !isSyntheticSdkUserMessage(message),
			)
			const historyTitle =
				userOrdinal === 1
					? editedText
					: extractSdkUserText(firstUserMessage ?? {}) || clineMessages[0]?.text || editedText
			const fallbackCwd = await this.getWorkspaceRoot()
			const [sessionRecord, historyItem] = await Promise.all([
				sessionHost.get(sourceSessionId).catch(() => undefined),
				this.taskHistory.findHistoryItem(currentTask.taskId).catch(() => undefined),
			])
			const workspaceCheckpoint =
				checkpointRunCount === undefined
					? undefined
					: findCheckpointForRun(readSessionCheckpointHistory(sessionRecord), checkpointRunCount)
			if (input.restoreWorkspace && !workspaceCheckpoint) {
				throw new Error("No workspace checkpoint is available for this message")
			}
			const cwd =
				sessionRecord?.cwd?.trim() ||
				sessionRecord?.workspaceRoot?.trim() ||
				historyItem?.cwdOnTaskInitialization?.trim() ||
				fallbackCwd
			const mode = this.stateManager.getGlobalSettingsKey("mode") === "plan" ? "plan" : "act"
			const config = await this.sessionConfigBuilder.build({ cwd, mode, prompt: historyTitle })
			assertClineProviderAvailable(config.providerId)
			if (usesClineAccountAuth(config.providerId) && !config.apiKey) {
				this.emitClineAuthErrorWithTelemetry(editedText)
				return
			}

			const resolvedPrompt = await this.resolveContextMentions(editedText)
			const startInput = {
				...buildStartSessionInput(config, { prompt: historyTitle, cwd, mode }),
				initialMessages,
				sessionMetadata: {
					title: historyTitle,
					modelId: config.modelId,
					...(checkpointRunCount
						? { checkpoint: createRestoredCheckpointMetadata(sessionRecord, checkpointRunCount) }
						: {}),
				},
			}

			if (input.restoreWorkspace) {
				if (activeSession?.isRunning) {
					throw new Error("Wait for the current run to finish before restoring workspace changes")
				}
				if (!canRestoreWorkspace || checkpointRunCount === undefined) {
					throw new Error("Workspace restore is only available for messages that started an agent run")
				}
				await sessionHost.restore({
					sessionId: sourceSessionId,
					checkpointRunCount,
					cwd,
					restore: {
						messages: false,
						workspace: true,
						omitCheckpointMessageFromSession: true,
					},
				})
			}

			// The edit supersedes the old session — settle any pending tool
			// approval / ask_question exactly like cancelTask does. Without this,
			// the old run stays suspended forever on a promise nothing can
			// resolve, and the stale parked resolver intercepts later responses.
			this.interactions.clearPending("Superseded by an edited message")

			// Fork (keepCompacted): the compacted chat, read before the old session ends.
			const keptCompaction = await readKeptCompaction(sessionHost, sourceSessionId)
			const { startResult, sdkHost } = await this.sessions.startNewSession(startInput)
			await carryKeptCompaction(keptCompaction, sdkHost, startResult.sessionId)

			this.turnStateTracker.set("streaming")
			this.messageTranslatorState.clearTurnOutcome()
			this.resetMessageTranslatorAndFence()

			const task = createTaskProxy(
				startResult.sessionId,
				(text?: string, images?: string[], files?: string[]) => this.askResponse(text, images, files),
				() => this.cancelTask(),
			)
			this.task = task

			const newHistoryItem = createHistoryItemFromSession(startResult.sessionId, historyTitle, config.modelId, cwd)
			await this.taskHistory.updateTaskHistoryItem(newHistoryItem)

			const visibleMessages = clineMessages.slice(0, targetIndex)
			if (visibleMessages.length > 0) {
				task.messageStateHandler.addMessages(visibleMessages)
			}
			task.messageStateHandler.addMessages([
				{
					ts: Date.now(),
					type: "say",
					say: userOrdinal === 1 ? "task" : "user_feedback",
					text: editedText,
					images: input.images,
					files: input.files,
					partial: false,
				},
			])
			await this.postStateToWebview()

			this.sessions.fireAndForgetSend(sdkHost, startResult.sessionId, resolvedPrompt, input.images, input.files)
		} finally {
			await tempHost?.dispose("editMessageAndRegenerate")
		}
	}

	async restoreCheckpoint(input: { checkpointRunCount: number; restoreType: ClineCheckpointRestore }): Promise<void> {
		// Reads the mode setting and swaps the session outside the rebuild lock;
		// tracking it makes a concurrent mode toggle wait for the result.
		await this.sessions.trackSessionStart(() => this.performRestoreCheckpoint(input))
	}

	private async performRestoreCheckpoint(input: {
		checkpointRunCount: number
		restoreType: ClineCheckpointRestore
	}): Promise<void> {
		const restoreMessages = input.restoreType === "task" || input.restoreType === "taskAndWorkspace"
		const restoreWorkspace = input.restoreType === "workspace" || input.restoreType === "taskAndWorkspace"
		const checkpointRunCount = Number(input.checkpointRunCount)
		if (!Number.isInteger(checkpointRunCount) || checkpointRunCount < 1) {
			throw new Error("checkpointRunCount must be a positive integer")
		}

		const activeSession = this.sessions.getActiveSession()
		const currentTask = this.task
		if (!activeSession || !currentTask) {
			throw new Error("No active task to restore")
		}
		// Check before cancelling, so a blocked restore leaves the running task alone.
		if (restoreMessages) {
			assertClineProviderAvailable(this.getActiveProviderId())
		}
		if (activeSession.isRunning) {
			await this.cancelTask()
		}

		const currentMessages = currentTask.messageStateHandler.getClineMessages()
		const target = restoreMessages ? findVisibleCheckpointUserMessageByRun(currentMessages, checkpointRunCount) : undefined
		if (restoreMessages && !target) {
			throw new Error(`Could not find user message for checkpoint run ${checkpointRunCount}`)
		}

		const cwd = await this.getWorkspaceRoot()
		const mode = this.stateManager.getGlobalSettingsKey("mode") === "plan" ? "plan" : "act"
		const firstUserMessage = currentMessages.find(isVisibleCheckpointUserMessage)
		const restoredText = target?.message.text ?? ""
		const historyTitle = checkpointRunCount === 1 ? restoredText : firstUserMessage?.text || restoredText
		const config = restoreMessages ? await this.sessionConfigBuilder.build({ cwd, mode, prompt: historyTitle }) : undefined
		if (config && usesClineAccountAuth(config.providerId) && !config.apiKey) {
			this.emitClineAuthErrorWithTelemetry(restoredText)
			return
		}

		const startInput = config
			? {
					...buildStartSessionInput(config, { prompt: historyTitle, cwd, mode }),
					sessionMetadata: {
						title: historyTitle,
						modelId: config.modelId,
					},
				}
			: undefined

		// Fork (keepCompacted): the compacted chat, read before the old session ends.
		const keptCompaction = restoreMessages
			? await readKeptCompaction(activeSession.sdkHost, activeSession.sessionId)
			: undefined
		const restored = await this.sessions.restoreActiveSession({
			sessionId: activeSession.sessionId,
			checkpointRunCount,
			cwd,
			restore: {
				messages: restoreMessages,
				workspace: restoreWorkspace,
				omitCheckpointMessageFromSession: true,
			},
			...(startInput ? { start: startInput } : {}),
		})

		if (!restoreMessages) {
			await this.postStateToWebview()
			return
		}

		if (!restored.sessionId || !restored.startResult || !target) {
			throw new Error("Checkpoint restore did not return a new session")
		}
		await carryKeptCompaction(keptCompaction, this.sessions.getActiveSession()?.sdkHost, restored.sessionId)

		this.turnStateTracker.set("idle")
		this.messageTranslatorState.clearTurnOutcome()
		this.resetMessageTranslatorAndFence()

		const task = createTaskProxy(
			restored.sessionId,
			(text?: string, images?: string[], files?: string[]) => this.askResponse(text, images, files),
			() => this.cancelTask(),
		)
		this.task = task

		const newHistoryItem = createHistoryItemFromSession(restored.sessionId, historyTitle, config?.modelId ?? "", cwd)
		await this.taskHistory.updateTaskHistoryItem(newHistoryItem)

		const visibleMessages = currentMessages.slice(0, target.index)
		if (visibleMessages.length > 0) {
			this.messages.replaceMessages(visibleMessages)
		}

		this.checkpointRestoreInput = {
			text: restoredText,
			images: target.message.images ?? [],
			files: target.message.files ?? [],
			sessionId: restored.sessionId,
		}
		await this.postStateToWebview()
	}

	/**
	 * Diffs the latest checkpoint — snapshotted when the user's last message
	 * started a run — against the current working tree. Returns undefined when
	 * no checkpoint exists (e.g. the workspace is not a git repository).
	 * Throws when there is no task at all.
	 */
	private async computeLatestCheckpointChanges(): Promise<CompareCheckpointResult["diffs"] | undefined> {
		const activeSession = this.sessions.getActiveSession()
		const sessionId = activeSession?.sessionId ?? this.task?.taskId
		if (!sessionId) {
			throw new Error("No active task to show changes for")
		}
		// After a window reload the latest task is shown from history without a
		// live session, so fall back to a temporary host for the comparison.
		let tempHost: VscodeSessionHost | undefined
		const sessionHost = activeSession?.sdkHost ?? (tempHost = await this.createRemoteConfigAwareSessionHost())
		try {
			if (!sessionHost.compareCheckpoint) {
				throw new Error("This session host does not support checkpoint comparison")
			}

			const sessionRecord = await sessionHost.get(sessionId)
			const latestCheckpoint = readSessionCheckpointHistory(sessionRecord).reduce(
				(latest, entry) => (!latest || entry.runCount > latest.runCount ? entry : latest),
				undefined as ReturnType<typeof readSessionCheckpointHistory>[number] | undefined,
			)
			// Fork: `failed`: no checkpoint could be made for that message.
			if (!latestCheckpoint || latestCheckpoint.failed) {
				return undefined
			}

			const cwd = sessionRecord?.cwd?.trim() || sessionRecord?.workspaceRoot?.trim() || (await this.getWorkspaceRoot())
			const { diffs } = await sessionHost.compareCheckpoint({
				sessionId,
				checkpointRunCount: latestCheckpoint.runCount,
				cwd,
			})
			return diffs
		} finally {
			await tempHost?.dispose("viewLatestCheckpointChanges")
		}
	}

	/**
	 * Whether Reset Code can restore the workspace from the user message with
	 * the given ts. Answered when the user opens the message for editing, so
	 * the checkpoint written for the latest turn is visible. The message is
	 * mapped to its run the same way editMessageAndRegenerate maps it, so a
	 * positive answer means that edit will find the checkpoint too.
	 *
	 * After a window reload the latest task is shown from history without a
	 * live session; then, as in editMessageAndRegenerate, a temporary host is
	 * created for the read and disposed afterwards.
	 */
	async hasWorkspaceCheckpointForMessage(messageTs: number): Promise<boolean> {
		const activeSession = this.sessions.getActiveSession()
		const currentTask = this.task
		if (!currentTask) {
			return false
		}
		const clineMessages = currentTask.messageStateHandler.getClineMessages()
		const targetIndex = clineMessages.findIndex((message) => message.ts === messageTs)
		if (targetIndex === -1 || getCheckpointRunCountForMessage(clineMessages, targetIndex) === undefined) {
			return false
		}
		const userOrdinal = clineMessages.slice(0, targetIndex + 1).filter(isVisibleCheckpointUserMessage).length
		const sessionId = activeSession?.sessionId ?? currentTask.taskId
		let tempHost: VscodeSessionHost | undefined
		try {
			const sessionHost = activeSession?.sdkHost ?? (tempHost = await this.createRemoteConfigAwareSessionHost())
			const [sessionRecord, sdkMessages] = await Promise.all([
				sessionHost.get(sessionId),
				readCurrentMessages(sessionHost, sessionId) as Promise<SdkUserMessage[]>,
			])
			const sdkIndex = findSdkUserMessageIndexByOrdinal(sdkMessages, userOrdinal)
			if (sdkIndex === -1) {
				return false
			}
			const runCount = getSdkCheckpointRunCountForMessageIndex(sdkMessages, sdkIndex)
			return (
				runCount !== undefined &&
				findCheckpointForRun(readSessionCheckpointHistory(sessionRecord), runCount) !== undefined
			)
		} catch (error) {
			Logger.debug(`[SdkController] Failed to resolve workspace checkpoint for message ${messageTs}: ${error}`)
			return false
		} finally {
			try {
				await tempHost?.dispose("workspaceCheckpointForMessage")
			} catch (error) {
				Logger.debug(`[SdkController] Failed to dispose workspace checkpoint host: ${error}`)
			}
		}
	}

	/**
	 * Gates the "View Changes" button on the completion row: the number of
	 * files changed since the latest checkpoint, or 0 when nothing can be
	 * compared (no task, no checkpoint, comparison failure).
	 */
	async getLatestCheckpointChangesCount(): Promise<number> {
		try {
			return (await this.computeLatestCheckpointChanges())?.length ?? 0
		} catch (error) {
			Logger.debug(`[SdkController] Failed to count latest checkpoint changes: ${error}`)
			return 0
		}
	}

	/**
	 * "View Changes" on the completion row: opens a multi-file diff of
	 * everything that changed between the latest checkpoint — snapshotted when
	 * the user's last message started this run — and the current working tree.
	 */
	async viewLatestCheckpointChanges(): Promise<void> {
		const diffs = await this.computeLatestCheckpointChanges()
		if (diffs === undefined) {
			HostProvider.window.showMessage({
				type: ShowMessageType.INFORMATION,
				message: "No checkpoint was taken for this task. Checkpoints require the workspace to be a git repository.",
			})
			return
		}
		if (diffs.length === 0) {
			HostProvider.window.showMessage({
				type: ShowMessageType.INFORMATION,
				message: "No file changes found since your last message.",
			})
			return
		}

		await HostProvider.diff.openMultiFileDiff({
			title: "Changes since your last message",
			diffs: diffs.map((diff) => ({
				filePath: diff.filePath,
				leftContent: diff.leftContent,
				rightContent: diff.rightContent,
			})),
		})
	}

	/**
	 * Show a task from history by loading its messages.
	 * This does NOT start inference — it just loads the task for viewing.
	 *
	 * IMPORTANT: We do NOT call clearTask() here because clearTask() sets
	 * this.task = undefined and may trigger async operations (session stop/dispose)
	 * that race with the new task proxy creation. If any of those async operations
	 * trigger postStateToWebview() while this.task is undefined, the webview
	 * receives a state with no currentTaskItem/clineMessages and flashes back
	 * to the welcome screen (S6-6/S6-23 fix).
	 *
	 * Instead, we:
	 * 1. Silently tear down the active session (unsubscribe + stop in background)
	 * 2. Create the new task proxy with loaded messages BEFORE any state push
	 * 3. Only then push state to the webview
	 *
	 * Delegates straight to the coordinator (including the history lookup) so
	 * the "latest selection wins" generation is allocated synchronously at the
	 * moment of the request — awaiting the lookup here first would let a
	 * stalled older request grab a NEWER generation than a later selection and
	 * replace it.
	 */
	async showTaskWithId(taskId: string): Promise<TaskResponse> {
		// Fork: a session opened again runs on the provider and model it had.
		const saved = this.ownsModel() ? sessionModels().get(taskId) : undefined
		if (saved) {
			this.stateManager.setModelSelection(saved as Partial<Settings>)
		}
		const historyItem = this.cloud.isCloudSessionId(taskId)
			? await this.cloud.openCloudTask(taskId)
			: await this.taskControl.showTaskWithId(taskId)
		if (!historyItem) {
			throw new Error(`Task not found in history: ${taskId}`)
		}
		await this.keepFolderOf(taskId, historyItem.cwdOnTaskInitialization)
		// Fork: continue triggers. Messages that waited for this task go in now.
		void this.continueTriggers?.taskShown(taskId)
		return historyItemToTaskResponse(historyItem)
	}

	/** Fork: a session that is opened again works on in its own folder, if that is still there. */
	private async keepFolderOf(taskId: string, folder: string | undefined): Promise<void> {
		if (this.cloud.isCloudSessionId(taskId)) {
			return
		}
		const own = folder?.trim() && (await isDirectory(folder)) ? folder : undefined
		if (this.task?.taskId !== taskId || own === this.workingFolder?.path) {
			return
		}
		this.workingFolder = own ? { path: own, chosen: false } : undefined
		await this.getWorkspaceRoot()
		await this.postStateToWebview()
	}

	/**
	 * Fork: continue triggers. Gives the displayed task a message the host wrote (not the user): queued
	 * while a turn runs, a new turn when idle. False, delivering nothing, when the task isn't displayed.
	 */
	private async deliverHostMessage(taskId: string, text: string): Promise<boolean> {
		if (this.task?.taskId !== taskId) {
			return false
		}
		const session = this.sessions.getActiveSession()
		const startsTurn = !(session?.sessionId === taskId && (session.isRunning || this.interactions.hasPendingInteraction()))
		if (startsTurn) {
			// As askResponse: a new turn shows Thinking + Cancel at once.
			this.turnStateTracker.set("streaming")
			this.messageTranslatorState.clearTurnOutcome()
			this.postStateToWebview().catch((error) => {
				Logger.error("[SdkController] Failed to post state for a continue trigger:", error)
			})
		}
		const delivered = await this.followups.deliverToTask(taskId, text)
		if (!delivered && startsTurn && !this.sessions.getActiveSession()?.isRunning) {
			// The task changed meanwhile: don't leave the new one showing Thinking.
			this.turnStateTracker.set("idle")
		}
		return delivered
	}

	// ---- Fork: background sessions, session messaging, the Sessions view ----

	/** Fork: the Sessions view listens here; called when a task, child session, command or timer changes. */
	onSessionsChanged(listener: () => void): () => void {
		this.sessionsChangedListeners.add(listener)
		return () => {
			this.sessionsChangedListeners.delete(listener)
		}
	}

	/** Fork: the media models the server of this tab's provider has for the settings left empty; the agent chooses there.
	 *  For an Omni Server's page, every media model of its list too (`listed`). */
	async serverMediaModels() {
		const config = this.stateManager.getApiConfiguration()
		const mode = this.stateManager.getGlobalSettingsKey("mode") === "plan" ? "plan" : "act"
		const { provider } = selectedModel(config, mode)
		const session = provider
			? { providerId: provider, baseUrl: resolveBaseUrl(provider, config), apiKey: resolveApiKey(provider, config) }
			: {}
		const own = withStoredProviderSettings(
			session,
			provider ? getProviderSettingsManager().getProviderSettings(provider) : undefined,
		)
		const settings = readMediaGenerationSettings()
		if (provider !== "omni") {
			return { server: await serverMediaModels(own, settings), listed: [] }
		}
		forgetMediaCapabilities() // its page asks again when the list is loaded again
		const none = { imageModel: "", imageEditModel: "", speechModel: "", transcriptionModel: "", videoModel: "" }
		const all = await serverMediaModels(own, { ...settings, ...none, autoModels: true })
		return {
			server: await serverMediaModels(own, settings),
			listed: [...new Set(Object.values(all).flatMap((ids) => ids.split(", ")))],
		}
	}

	/** Fork: the media models changed in the settings: every open session gets its tools again, once it is idle. */
	mediaModelsChanged(): void {
		for (const controller of new Set([this.main ?? this, ...this.openControllers()])) {
			controller.sessionConfigChanges.handleMediaModelsChanged()
			// One in the background follows when it is shown again (adoptParkedSession).
			for (const entry of controller.background.list()) {
				controller.staleMediaTools.add(entry.session.sessionId)
			}
		}
	}

	/** Fork: tasks were saved without a session running them (the example's recorded tasks): list them now. */
	reloadSavedTasks(): void {
		this.taskHistory.invalidateCache()
		this.notifySessionsChanged()
	}

	private notifySessionsChanged(): void {
		// Fork: a tab per session. The Sessions view listens to the main controller.
		this.main?.notifySessionsChanged()
		for (const listener of this.sessionsChangedListeners ?? []) {
			try {
				listener()
			} catch (error) {
				Logger.error("[SdkController] A Sessions view listener failed:", error)
			}
		}
	}

	private observeForSessionsView(event: CoreSessionEvent): void {
		this.background.observe(event)
		if (event.type === "team_progress") {
			const { summary } = event.payload
			this.teams.set(event.payload.sessionId, {
				name: event.payload.teamName,
				members: summary.members.teammateCount,
				activeRuns: summary.runs.activeRunIds.length,
			})
			this.notifySessionsChanged()
		} else if (event.type === "status" || event.type === "ended" || event.type === "hook") {
			this.notifySessionsChanged()
		}
	}

	/**
	 * Fork: background sessions. Parks the active session when it still works (a turn, a queued message, an
	 * approval or question, a command) and isn't the task about to be shown. True when parked.
	 */
	private parkActiveSession(nextTaskId: string | undefined): boolean {
		const session = this.sessions.getActiveSession()
		if (!session || session.sessionId === nextTaskId || !this.sessions.isOnSharedHost(session)) {
			return false
		}
		const remaining = this.adoptedWaiting?.session === session ? this.adoptedWaiting.queue : []
		const working =
			session.isRunning ||
			session.queuedPromptCount > 0 ||
			this.interactions.hasPendingInteraction() ||
			remaining.length > 0 ||
			this.foregroundCommands.isRunningFor(session.sessionId)
		if (!working) {
			return false
		}
		const pending = this.interactions.detachPending()
		if (pending?.kind === "approval") {
			void this.diffEdits.discardPreview(pending.request.toolCallId)
		}
		this.adoptedWaiting = undefined
		this.sessions.detachActiveSession()
		this.background.park(session, [...(pending ? [pending] : []), ...remaining])
		return true
	}

	/** Fork: background sessions. Takes a task's parked session back when it still works; an idle one is stopped. */
	private async takeParkedSession(taskId: string): Promise<BackgroundSession | undefined> {
		const entry = this.background.take(taskId)
		if (!entry) {
			return undefined
		}
		if (entry.status === "idle" && entry.waiting.length === 0 && entry.session.queuedPromptCount === 0) {
			// Done: shown from its saved conversation, like any finished task.
			await this.sessions.stopSession(entry.session.sdkHost, entry.session.sessionId, "showTaskWithId")
			return undefined
		}
		return entry
	}

	/** Fork: background sessions. Makes a parked session the displayed one and shows what waits on it. */
	private async adoptParkedSession(entry: BackgroundSession): Promise<void> {
		await this.sessions.adoptSession(entry.session)
		if (this.staleMediaTools.delete(entry.session.sessionId)) {
			this.sessionConfigChanges.handleMediaModelsChanged()
		}
		this.notifySessionsChanged()
		if (entry.waiting.length === 0) {
			return
		}
		const session = entry.session
		this.adoptedWaiting = { session, queue: [...entry.waiting] }
		const next = (): void => {
			const adopted = this.adoptedWaiting
			if (adopted?.session !== session || this.sessions.getActiveSession() !== session) {
				return
			}
			const item = adopted.queue.shift()
			if (!item) {
				this.adoptedWaiting = undefined
				return
			}
			const answered =
				item.kind === "approval"
					? this.interactions.handleRequestToolApproval(item.request).then((result) => item.resolve(result))
					: this.interactions
							.handleAskQuestion(item.question, item.options, {
								agentId: "",
								iteration: 0,
								sessionId: session.sessionId,
							} as AgentToolContext)
							.then((answer) => item.resolve(answer))
			answered
				.catch((error) => Logger.error("[SdkController] Failed to show a waiting approval or question:", error))
				.finally(next)
		}
		next()
	}

	private notifyBackgroundWaiting(sessionId: string, what: string): void {
		void (async () => {
			const title = (await this.taskHistory.findHistoryItem(sessionId).catch(() => undefined))?.task
			const name = title ? `"${title.replace(/\s+/g, " ").trim().slice(0, 60)}"` : "A task in the background"
			const answer = await HostProvider.window.showMessage({
				type: ShowMessageType.WARNING,
				message: `Arbor: ${name} ${what}. Open it to answer.`,
				options: { items: ["Open task"] },
			})
			if (answer.selectedOption === "Open task") {
				await this.openTask(sessionId)
			}
		})().catch((error) => Logger.error("[SdkController] Failed to notify about a waiting task:", error))
	}

	/**
	 * Fork: session messaging. Gives any task a message: the displayed one as a host message, a parked one
	 * queued or as a new turn, and one that isn't live is resumed in the background first. Says how.
	 */
	async deliverToTask(taskId: string, text: string): Promise<string> {
		if (this.task?.taskId === taskId && (await this.deliverHostMessage(taskId, text))) {
			return this.tabView || !this.main
				? "given to the task shown in the chat"
				: "given to the task working in the background"
		}
		// Fork: a tab per session. Another session has its own controller.
		const router = (this.main ?? this).sessionRouter
		if (router) {
			if (this.task?.taskId === taskId) {
				throw new Error(`Task ${taskId} can't take a message now.`)
			}
			if (this.cloud.isCloudSessionId(taskId)) {
				throw new Error("That is a cloud task; messages can't be sent to it.")
			}
			return router.deliver(taskId, text)
		}
		if (this.background.deliver(taskId, text)) {
			return "given to the task working in the background"
		}
		if (this.cloud.isCloudSessionId(taskId)) {
			throw new Error("That is a cloud task; messages can't be sent to it.")
		}
		const historyItem = await this.taskHistory.findHistoryItem(taskId)
		if (!historyItem) {
			throw new Error(`There is no task ${taskId}.`)
		}
		let resume = this.backgroundResumes.get(taskId)
		if (!resume) {
			resume = this.resumeInBackground(taskId).finally(() => this.backgroundResumes.delete(taskId))
			this.backgroundResumes.set(taskId, resume)
		}
		await resume
		if (this.task?.taskId === taskId && (await this.deliverHostMessage(taskId, text))) {
			return "given to the task shown in the chat"
		}
		if (this.background.deliver(taskId, text)) {
			return "the task was resumed in the background"
		}
		throw new Error(`Task ${taskId} could not be resumed.`)
	}

	/** Fork: session messaging. Starts a saved task's session in the background, without displaying it. */
	private async resumeInBackground(taskId: string): Promise<void> {
		const resumeStart = await prepareTaskResumeStartInput(
			{
				stateManager: this.stateManager,
				taskHistory: this.taskHistory,
				sessionConfigBuilder: this.sessionConfigBuilder,
				getWorkspaceRoot: () => this.getWorkspaceRoot(),
				createTempSessionHost: () => this.createRemoteConfigAwareSessionHost(),
				loadInitialMessages: (sessionHost, id) => this.sessionHistory.loadInitialMessages(sessionHost, id),
			},
			taskId,
		)
		if (this.sessions.getActiveSession()?.sessionId === taskId || this.background.has(taskId)) {
			return
		}
		Logger.log(`[SdkController] Resuming task ${taskId} in the background`)
		const session = await this.sessions.startBackgroundSession({ ...resumeStart, interactive: true })
		this.background.park(session)
		const historyItem = await this.taskHistory.findHistoryItem(taskId)
		if (historyItem) {
			historyItem.ts = Date.now()
			historyItem.modelId = resumeStart.config.modelId
			await this.taskHistory.updateTaskHistoryItem(historyItem).catch((error) => {
				Logger.warn("[SdkController] Failed to update the resumed task's history:", error)
			})
		}
	}

	/** Fork: the providers the user has set up (a key, a sign-in or an address, or one on this computer). */
	private providersSetUp(): ProviderSetUp[] {
		let saved: Record<string, { settings?: Record<string, unknown> }> = {}
		try {
			saved = getProviderSettingsManager().read().providers ?? {}
		} catch (error) {
			Logger.warn("[SdkController] Could not read the providers:", error)
		}
		return Object.entries(saved).flatMap(([id, entry]) => {
			const settings = entry?.settings ?? {}
			const look = providerLook(id, { openAiBaseUrl: settings.baseUrl as string | undefined })
			const local =
				look.family === "local" ||
				id === "ollama" ||
				id === "lmstudio" ||
				(id === "omni" && isLocalAddress((settings.baseUrl as string | undefined) || "http://localhost"))
			if (!settings.apiKey && !settings.auth && !settings.baseUrl && !local) {
				return []
			}
			return [{ id, name: look.label, model: typeof settings.model === "string" ? settings.model : undefined, local }]
		})
	}

	/** Fork: the provider and model a session runs on (its tab's; else this one's). */
	private modelOf(sessionId: string): { provider?: string; model?: string } {
		const controller = this.openControllers().find((c) => c.task?.taskId === sessionId) ?? this
		const mode = controller.stateManager.getGlobalSettingsKey("mode") === "plan" ? "plan" : "act"
		const { provider, modelId } = selectedModel(controller.stateManager.getApiConfiguration(), mode)
		return { provider, model: modelId }
	}

	/** Fork: a provider's models: an OpenAI Compatible server's own list, else the catalog's. */
	private async modelsOf(provider: string): Promise<Array<{ id: string; contextWindow?: number }>> {
		if (toLegacyApiProvider(provider) === "openai") {
			const served = await refreshOpenAiModels(this, OpenAiModelsRequest.create({ providerId: provider }))
			if (served.values.length > 0) {
				return served.values.map((id) => ({ id }))
			}
		}
		const result = await this.providerCatalog.resolveModels(parseProviderId(provider))
		if (!result.ok) {
			throw new Error(`The models of ${provider} could not be listed: ${JSON.stringify(result.error).slice(0, 300)}`)
		}
		return [...result.models.entries()].map(([id, info]) => ({ id, contextWindow: info.contextWindow }))
	}

	/** Fork: start_session. A new session in a tab, a sub task of the caller, in its folder and project. */
	private async startSessionFor(request: StartSessionRequest & { selection?: Partial<Settings> }): Promise<string> {
		const router = (this.main ?? this).sessionRouter
		if (!router?.startSession) {
			throw new Error("Sessions can't be started from here.")
		}
		const caller = (await this.listSessionSummaries()).find((s) => s.id === request.callerId)
		const callerTab = this.openControllers().find((c) => c.task?.taskId === request.callerId)
		const id = await router.startSession({
			parent: { id: request.callerId, title: caller?.title ?? request.callerId },
			prompt: request.message,
			folder: request.folder ?? callerTab?.chosenFolder ?? caller?.cwd,
			projectId: projects().projectOf(request.callerId)?.id,
			selection: request.selection,
			title: request.title,
			show: request.show,
		})
		this.notifySessionsChanged()
		return id
	}

	/** Fork: the live tasks (displayed and background) and how they are. */
	private liveTaskStatuses(): Map<string, "running" | "waiting" | "idle"> {
		const live = new Map<string, "running" | "waiting" | "idle">()
		const active = this.sessions.getActiveSession()
		if (active && this.task?.taskId === active.sessionId) {
			live.set(
				active.sessionId,
				this.interactions.hasPendingInteraction()
					? "waiting"
					: active.isRunning || active.queuedPromptCount > 0
						? "running"
						: "idle",
			)
		}
		for (const entry of this.background.list()) {
			live.set(entry.session.sessionId, entry.status)
		}
		return live
	}

	/** Fork: a tab per session. The live tasks of every open session. */
	private allLiveTaskStatuses(): Map<string, "running" | "waiting" | "idle"> {
		return new Map(this.openControllers().flatMap((controller) => [...controller.liveTaskStatuses()]))
	}

	/** Fork: a tab per session. The tasks that have a tab (or are in the one chat, without tabs). */
	private shownTaskIds(): Set<string> {
		const shown = this.openControllers().filter((controller) => controller.tabView || !controller.main)
		return new Set(shown.map((controller) => controller.task?.taskId).filter((id): id is string => !!id))
	}

	/** Fork: session messaging. Recent and live tasks, for the list_sessions tool. */
	private async listSessionSummaries(): Promise<SessionSummary[]> {
		const records = await this.taskHistory.listHistory({ limit: 30, hydrate: false })
		const live = this.allLiveTaskStatuses()
		const shown = this.shownTaskIds()
		const prompts = new Map(this.openTasks().map((task) => [task.id, task.prompt]))
		const summaries: SessionSummary[] = records
			.filter((record) => !this.cloud.isCloudSessionId(record.sessionId))
			.map((record) => {
				const item = sessionHistoryRecordToHistoryItem(record)
				return {
					id: item.id,
					title: (item.task || prompts.get(item.id) || "").replace(/\s+/g, " ").trim().slice(0, 200),
					status: live.get(item.id) ?? "saved",
					displayed: shown.has(item.id),
					cwd: item.cwdOnTaskInitialization,
					updatedMs: item.ts,
				}
			})
		for (const [id, status] of live) {
			if (!summaries.some((summary) => summary.id === id)) {
				summaries.unshift({ id, title: prompts.get(id) ?? id, status, displayed: shown.has(id) })
			}
		}
		return summaries
	}

	/** Fork: the Sessions view's rows. Reloaded often, so it must never read whole conversations (hydrate: false). */
	async getSessionTree(): Promise<SessionTreeNode[]> {
		const [records, children] = await Promise.all([
			this.taskHistory.listHistory({ limit: 100, hydrate: false }).catch((error) => {
				Logger.warn("[SdkController] Sessions view: failed to list tasks:", error)
				return []
			}),
			this.taskHistory.listChildSessions().catch((error) => {
				Logger.warn("[SdkController] Sessions view: failed to list child sessions:", error)
				return []
			}),
		])
		// Fork: each session's provider and model: what an open one runs on now, else what it was saved with.
		const shared = this.stateManager.getApiConfiguration()
		const mode = this.stateManager.getGlobalSettingsKey("mode") === "plan" ? "plan" : "act"
		const liveModels = new Map(
			this.openControllers().flatMap((controller) => {
				const taskId = controller.task?.taskId
				const model = taskId && controller.ownsModel() ? controller.sessionModel() : undefined
				return taskId && model ? [[taskId, model] as const] : []
			}),
		)
		const modelOf = (taskId: string, provider?: string, modelId?: string): SessionModel | undefined => {
			const live = liveModels.get(taskId)
			if (live) {
				return live
			}
			const saved = sessionModels().get(taskId)
			const chosen = saved ? selectedModel({ ...shared, ...saved }, mode) : { provider, modelId }
			return chosen.provider ? { ...providerLook(chosen.provider, shared), modelId: chosen.modelId } : undefined
		}
		const rows = buildSessionTree({
			tasks: nameOpenTasks(
				records
					.filter((record) => !this.cloud.isCloudSessionId(record.sessionId))
					.map((record) => {
						const item = sessionHistoryRecordToHistoryItem(record)
						return {
							id: item.id,
							title: item.task,
							updatedMs: item.ts,
							cwd: item.cwdOnTaskInitialization,
							model: modelOf(item.id, item.apiProvider, item.modelId),
						}
					}),
				this.openTasks(),
			).map((task) => ("model" in task && task.model ? task : { ...task, model: modelOf(task.id) })),
			displayedTaskIds: this.shownTaskIds(),
			live: this.allLiveTaskStatuses(),
			children,
			commands: this.openControllers().flatMap((controller) => controller.foregroundCommands.leftRunning()),
			timers: this.continueTimers.list(),
			teams: new Map(this.openControllers().flatMap((controller) => [...controller.teams])),
		})
		// Fork: sub tasks under the task they were started from; projects first, each with its sessions.
		const { projects: projectRows, rest } = placeInProjects(
			nestSubtasks(rows, subtaskLinks().parentOf()),
			projects().list(),
			projects().members(),
		)
		return [...projectRows, ...groupSessionTree(rest)]
	}

	/** Fork: the Sessions view's search. Every saved task, newest first. */
	async listTasks(): Promise<{ id: string; title: string; updatedMs: number; cwd?: string }[]> {
		const records = await this.taskHistory.listHistory({ limit: 1_000, hydrate: false })
		return records
			.map(sessionHistoryRecordToHistoryItem)
			.filter((item) => item.task)
			.map((item) => ({ id: item.id, title: item.task, updatedMs: item.ts, cwd: item.cwdOnTaskInitialization }))
	}

	/** Fork: the Sessions view. Shows a task in the chat. */
	async openTask(taskId: string): Promise<void> {
		const router = (this.main ?? this).sessionRouter
		if (router) {
			await router.open(taskId, this.tabView ? this : undefined)
			return
		}
		if (this.task?.taskId !== taskId) {
			await this.showTaskWithId(taskId)
		}
		const { sendChatButtonClickedEvent } = await import("@core/controller/ui/subscribeToChatButtonClicked")
		await sendChatButtonClickedEvent()
		this.notifySessionsChanged()
	}

	/** Fork: the Sessions view. The user's message for any task, displayed or not. */
	async sendUserMessageToTask(taskId: string, text: string): Promise<string> {
		const how = await this.deliverToTask(taskId, text)
		this.notifySessionsChanged()
		return how
	}

	/** Fork: the Sessions view. Stops a task's work: the displayed one is cancelled, a background one stopped. */
	async stopTask(taskId: string): Promise<void> {
		const owner = this.openControllers().find((controller) => controller !== this && controller.task?.taskId === taskId)
		if (owner) {
			await owner.stopTask(taskId)
			return
		}
		if (this.task?.taskId === taskId && this.sessions.getActiveSession()?.sessionId === taskId) {
			await this.cancelTask()
		} else {
			await this.background.stop(taskId)
		}
		this.notifySessionsChanged()
	}

	/** Fork: the Sessions view. Cancels a continue timer. */
	cancelContinueTimer(timerId: string): boolean {
		return this.continueTimers.cancel(timerId)
	}

	/** Fork: the Sessions view. Gives a task another name. */
	async renameTask(taskId: string, title: string): Promise<void> {
		const item = await this.taskHistory.findHistoryItem(taskId)
		if (!item) {
			throw new Error(`There is no task ${taskId}.`)
		}
		await this.taskHistory.updateTaskHistoryItem({ ...item, task: title })
		this.notifySessionsChanged()
		await Promise.all(this.openControllers().map((controller) => controller.postStateToWebview()))
	}

	// ---- Mode switching ----

	async togglePlanActMode(modeToSwitchTo: Mode, chatContent?: ChatContent): Promise<boolean> {
		return this.mode.togglePlanActMode(modeToSwitchTo, chatContent)
	}

	// ---- Telemetry ----

	async updateTelemetrySetting(telemetrySetting: TelemetrySetting): Promise<void> {
		setTelemetryOptOutGlobally(telemetrySetting === "disabled")
		// Mirror to StateManager for existing VS Code services during the transition.
		this.stateManager.setGlobalState("telemetrySetting", telemetrySetting)
		await this.postStateToWebview()
	}

	// ---- Auth callbacks ----

	async handleSignOut(): Promise<void> {
		const sessionProviderId = this.getSessionProviderId() ?? this.getActiveProviderId()
		// Capture before deauth nulls the auth info, so the per-org config cache
		// (which can hold enterprise secrets) is actually deleted on sign-out.
		const organizationId = this.authService.getActiveOrganizationId() ?? undefined
		await this.taskControl.cancelClineTaskOnSignOut(isClineManagedProvider(sessionProviderId))
		if (this.task && this.cloud.isCloudSessionId(this.task.taskId)) {
			await this.clearTask()
		}
		await this.cloud.reset(() => this.authService.handleDeauth(LogoutReason.USER_INITIATED))
		// Invalidate BEFORE clearing: a refresh that already fetched under the
		// signed-in identity must not republish the policy (and re-create the
		// secret-bearing caches) after the clear. The clear itself runs under the
		// same publication lock refreshes use, so it cannot interleave either.
		this.remoteConfigRefreshCoordinator.invalidate()
		await clearSdkRemoteConfig(this, {
			workspacePath: await this.getRemoteConfigWorkspacePath(),
			organizationId,
		})
		await this.postStateToWebview()
	}

	async handleOcaSignOut(): Promise<void> {
		await this.ocaAuthService.handleDeauth(LogoutReason.USER_INITIATED)
		await this.postStateToWebview()
	}

	async handleAuthCallback(customToken: string, provider: string | null = null): Promise<void> {
		await this.authService.handleAuthCallback(customToken, provider ?? "cline")
		// Fetch remote config immediately after login so enterprise policies
		// (provider lockdown, MCP servers, OTel, etc.) are applied right away.
		await this.refreshRemoteConfig()
		await this.postStateToWebview()
	}

	async handleOcaAuthCallback(code: string, state: string): Promise<void> {
		await this.ocaAuthService.handleAuthCallback(code, state)
		await this.postStateToWebview()
	}

	// ---- Provider auth callbacks ----

	private persistProviderApiKeyFromState(provider: string): void {
		const providerId = parseProviderId(provider)
		const apiKey = this.providerConfigStore.read(providerId).apiKey

		if (!apiKey) {
			Logger.warn(`[SdkController] No API key found after ${provider} auth callback`)
			return
		}

		this.providerConfigStore.write(providerId, { apiKey })
	}

	async handleOpenRouterCallback(code: string): Promise<void> {
		await this.authService.handleOpenRouterCallback(code)
		this.persistProviderApiKeyFromState("openrouter")
		await this.postStateToWebview()
	}

	async handleRequestyCallback(code: string): Promise<void> {
		await this.authService.handleRequestyCallback(code)
		this.persistProviderApiKeyFromState("requesty")
		await this.postStateToWebview()
	}

	async handleHicapCallback(code: string): Promise<void> {
		await this.authService.handleHicapCallback(code)
		this.persistProviderApiKeyFromState("hicap")
		await this.postStateToWebview()
	}

	async getTaskHistory(request: GetTaskHistoryRequest): Promise<TaskHistoryArray> {
		const { favoritesOnly, currentWorkspaceOnly, searchQuery, sortBy, cloudOnly } = request
		const limit = request.limit > 0 ? Math.min(request.limit, 100) : 50
		const offset = request.offset > 0 ? request.offset : 0
		const workspacePath = currentWorkspaceOnly ? await this.getWorkspaceRoot() : undefined
		// Cloud tasks are a small minority of the merged list, so page them after
		// filtering: a page cut from the merged list first can hold none of them
		// while cloud tasks exist further down. Other filters keep the cheaper
		// pre-filter pagination the local-only history has always used.
		const paginateAfterFilter = !!cloudOnly
		const sessionHistory = await this.taskHistory.listHistory(
			paginateAfterFilter ? { hydrate: false } : { hydrate: false, limit: limit + 1, offset },
		)

		let filteredTasks = sessionHistory.filter((item) => {
			const ts = dateStringToTimestamp(item.updatedAt ?? item.endedAt ?? item.startedAt)
			const task = metadataString(item.metadata, "title") ?? item.prompt ?? ""

			if (!ts || !task) {
				return false
			}

			const isFavorited =
				metadataBoolean(item.metadata, "isFavorited") ?? metadataBoolean(item.metadata, "is_favorited") ?? false
			if (favoritesOnly && !isFavorited) {
				return false
			}

			if (cloudOnly && metadataString(item.metadata, "executionTarget") !== "cloud") {
				return false
			}

			if (currentWorkspaceOnly && workspacePath) {
				const sessionWorkspacePath = item.cwd ?? item.workspaceRoot
				if (!sessionWorkspacePath || !arePathsEqual(sessionWorkspacePath, workspacePath)) {
					return false
				}
			}

			return true
		})

		if (searchQuery) {
			const query = searchQuery.toLowerCase()
			filteredTasks = filteredTasks.filter((item) => {
				const task = metadataString(item.metadata, "title") ?? item.prompt ?? ""
				return task.toLowerCase().includes(query)
			})
		}

		filteredTasks.sort((a, b) => {
			switch (sortBy) {
				case "oldest":
					return (
						dateStringToTimestamp(a.updatedAt ?? a.endedAt ?? a.startedAt) -
						dateStringToTimestamp(b.updatedAt ?? b.endedAt ?? b.startedAt)
					)
				case "mostExpensive":
					return (metadataNumber(b.metadata, "totalCost") ?? 0) - (metadataNumber(a.metadata, "totalCost") ?? 0)
				case "mostTokens":
					return (
						(metadataNumber(b.metadata, "tokensIn") ?? 0) +
						(metadataNumber(b.metadata, "tokensOut") ?? 0) +
						(metadataNumber(b.metadata, "cacheWrites") ?? 0) +
						(metadataNumber(b.metadata, "cacheReads") ?? 0) -
						((metadataNumber(a.metadata, "tokensIn") ?? 0) +
							(metadataNumber(a.metadata, "tokensOut") ?? 0) +
							(metadataNumber(a.metadata, "cacheWrites") ?? 0) +
							(metadataNumber(a.metadata, "cacheReads") ?? 0))
					)
				default:
					return (
						dateStringToTimestamp(b.updatedAt ?? b.endedAt ?? b.startedAt) -
						dateStringToTimestamp(a.updatedAt ?? a.endedAt ?? a.startedAt)
					)
			}
		})

		if (paginateAfterFilter) {
			filteredTasks = filteredTasks.slice(offset)
		}
		const hasMore = paginateAfterFilter ? filteredTasks.length > limit : sessionHistory.length > limit
		const tasks = filteredTasks.slice(0, limit).map((item) => {
			const metadata = item.metadata
			return {
				id: item.sessionId,
				task: formatDisplayUserInput(metadataString(metadata, "title") ?? item.prompt ?? ""),
				ts: dateStringToTimestamp(item.updatedAt ?? item.endedAt ?? item.startedAt),
				isFavorited: metadataBoolean(metadata, "isFavorited") ?? metadataBoolean(metadata, "is_favorited") ?? false,
				size: metadataNumber(metadata, "size") ?? 0,
				totalCost: metadataNumber(metadata, "totalCost") ?? 0,
				tokensIn: metadataNumber(metadata, "tokensIn") ?? 0,
				tokensOut: metadataNumber(metadata, "tokensOut") ?? 0,
				cacheWrites: metadataNumber(metadata, "cacheWrites") ?? 0,
				cacheReads: metadataNumber(metadata, "cacheReads") ?? 0,
				modelId: item.model || metadataString(metadata, "modelId") || "",
				apiProvider: item.provider ?? "",
				isLegacy:
					metadataBoolean(metadata, "legacyTask") === true ||
					metadataBoolean(metadata, "migratedFromLegacyTask") === true,
				executionTarget: metadataString(metadata, "executionTarget") ?? "",
				cloudStatus: metadataString(metadata, "cloudStatus") ?? "",
				cloudRepoUrl: metadataString(metadata, "repoUrl") ?? "",
				cloudBranch: metadataString(metadata, "branch") ?? "",
				cloudUsageAvailable: metadataBoolean(metadata, "usageAvailable") ?? false,
			}
		})

		if (offset === 0 && !favoritesOnly && this.task?.taskId && !tasks.some((task) => task.id === this.task?.taskId)) {
			const taskMessage = this.task.messageStateHandler
				.getClineMessages()
				.find((message) => message.type === "say" && message.say === "task" && message.text)
			const matchesSearch = !searchQuery || taskMessage?.text?.toLowerCase().includes(searchQuery.toLowerCase())
			const currentCloudTask = this.cloud.getCurrentTaskInfo()
			if (taskMessage?.text && matchesSearch && (!cloudOnly || currentCloudTask)) {
				tasks.unshift({
					id: this.task.taskId,
					task: formatDisplayUserInput(taskMessage.text),
					ts: taskMessage.ts || Date.now(),
					isFavorited: false,
					size: 0,
					totalCost: 0,
					tokensIn: 0,
					tokensOut: 0,
					cacheWrites: 0,
					cacheReads: 0,
					modelId: this.task.api?.getModel?.().id ?? "",
					apiProvider: "",
					isLegacy: false,
					executionTarget: currentCloudTask ? "cloud" : "",
					cloudStatus: currentCloudTask?.status ?? "",
					cloudRepoUrl: currentCloudTask?.repoUrl ?? "",
					cloudBranch: currentCloudTask?.branch ?? "",
					cloudUsageAvailable: false,
				})
			}
		}

		return TaskHistoryArray.create({ tasks: tasks.slice(0, limit), hasMore })
	}

	resolveCloudSessionStatuses(sessionIds: Iterable<string>) {
		return this.cloud.resolveStatuses(sessionIds)
	}

	refreshClinePassSubscription(): Promise<void> {
		return this.cloud.refreshClinePassSubscription()
	}

	invalidateTaskHistoryCache(): void {
		this.taskHistory.invalidateCache()
	}

	async exportTaskWithId(id: string): Promise<void> {
		const taskDirPath = await this.taskHistory.getTaskDirPath(id)
		if (!taskDirPath) {
			throw new Error(`Task not found in history: ${id}`)
		}

		await fs.access(taskDirPath)
		Logger.log(`[EXPORT] Opening task directory: ${taskDirPath}`)
		const open = (await import("open")).default
		await open(taskDirPath)
	}

	/**
	 * Fork: stops a task that is deleted, wherever it works: in a tab, or parked in the background, where this chat's
	 * own task goes when it is cleared. Else it works on with nothing to open and nowhere to save.
	 */
	private async stopDeletedTask(id: string): Promise<void> {
		await (this.main ?? this).sessionRouter?.release(id, this)
		for (const controller of new Set([this.main ?? this, ...this.openControllers()])) {
			await controller.background.stop(id)
		}
	}

	/** Fork: every tab keeps its own copy of the task list, and the Sessions view reads the main one: read them again. */
	private forgetTaskLists(): void {
		for (const controller of new Set([this.main ?? this, ...this.openControllers()])) {
			controller.taskHistory.invalidateCache()
		}
	}

	/**
	 * Fork: "delete all". Stops each task that goes before its record does, as deleting one task does, so none writes
	 * its files again; also one that a tab only shows. Cloud tasks, and favorites when they are kept, stay.
	 */
	private async deleteTasks(options: { preserveFavorites?: boolean } = {}): Promise<number> {
		const main = this.main ?? this
		const open = new Set([
			...main.liveTaskStatuses().keys(),
			...this.allLiveTaskStatuses().keys(),
			...this.openControllers().flatMap((controller) => controller.task?.taskId ?? []),
		])
		const going = new Set(await this.taskHistory.idsToDelete(options))
		for (const id of open) {
			if (!going.has(id)) {
				continue
			}
			try {
				await this.stopDeletedTask(id)
			} catch (error) {
				Logger.error(`[SdkController] Failed to stop the deleted task ${id}:`, error)
			}
		}
		try {
			return await this.taskHistory.deleteAllTaskHistory(options)
		} finally {
			this.forgetTaskLists()
			this.notifySessionsChanged()
		}
	}

	async deleteTaskFromState(id: string): Promise<HistoryItem[]> {
		await this.stopDeletedTask(id)
		try {
			return await this.taskHistory.deleteTaskFromState(id)
		} finally {
			this.forgetTaskLists()
			this.notifySessionsChanged()
		}
	}

	async deleteAllTaskHistory(): Promise<DeleteAllTaskHistoryCount> {
		await this.clearTask()

		const taskHistory = await this.taskHistory.listHistory({ hydrate: false })

		const userChoice = (
			await HostProvider.window.showMessage(
				ShowMessageRequest.create({
					type: ShowMessageType.WARNING,
					message: "What would you like to delete?",
					options: {
						modal: true,
						items: ["Delete All Except Favorites", "Delete Everything"],
					},
				}),
			)
		).selectedOption

		if (userChoice === undefined) {
			return DeleteAllTaskHistoryCount.create({ tasksDeleted: 0 })
		}

		if (userChoice === "Delete All Except Favorites") {
			const hasFavoritedTasks = taskHistory.some(
				(task) =>
					metadataBoolean(task.metadata, "isFavorited") ?? metadataBoolean(task.metadata, "is_favorited") ?? false,
			)

			if (hasFavoritedTasks) {
				const tasksDeleted = await this.deleteTasks({ preserveFavorites: true })
				await this.postStateToWebview()
				return DeleteAllTaskHistoryCount.create({ tasksDeleted })
			}

			const answer = (
				await HostProvider.window.showMessage({
					type: ShowMessageType.WARNING,
					message: "No favorited tasks found. Would you like to delete all tasks anyway?",
					options: {
						modal: true,
						items: ["Delete All Tasks"],
					},
				})
			).selectedOption

			if (answer === undefined) {
				return DeleteAllTaskHistoryCount.create({ tasksDeleted: 0 })
			}
		}

		const tasksDeleted = await this.deleteTasks()
		await this.postStateToWebview()
		return DeleteAllTaskHistoryCount.create({ tasksDeleted })
	}

	async updateTaskHistory(item: HistoryItem): Promise<HistoryItem[]> {
		return this.taskHistory.updateTaskHistory(item)
	}

	async toggleTaskFavorite(taskId: string, isFavorited: boolean): Promise<void> {
		const historyItem = await this.taskHistory.findHistoryItem(taskId)
		if (!historyItem) {
			Logger.log(`[toggleTaskFavorite] Task not found in history: ${taskId}`)
			return
		}

		await this.taskHistory.updateTaskHistory({
			...historyItem,
			isFavorited,
		})
		await this.postStateToWebview()
	}

	// ---- Background command state ----

	updateBackgroundCommandState(running: boolean, taskId?: string): void {
		this.backgroundCommandRunning = running
		this.backgroundCommandTaskId = taskId
	}

	// ---- State management ----

	/**
	 * Request a webview state update.
	 *
	 * Callers fire this very frequently (notably the session event coordinator,
	 * once per streamed message/turn boundary), and each rebuild walks the full
	 * task history. StatePostDebouncer coalesces bursts into a single trailing
	 * rebuild to avoid hammering the extension host. The returned promise
	 * resolves once a snapshot reflecting this request has been shipped, or
	 * rejects if that rebuild failed.
	 */
	postStateToWebview(): Promise<void> {
		if (this.isDisposed) {
			return Promise.resolve()
		}
		// Fork: a tab per session. The main controller has no page; what it posts concerns the tabs on screen.
		if (this.sessionRouter) {
			this.postToOtherTabs(this)
		}
		return this.statePostDebouncer.post()
	}

	/** Build the current ExtensionState and push it to the webview immediately. */
	private async flushStateToWebview(): Promise<void> {
		// Import dynamically to avoid circular deps
		const { hasStateSubscribers, sendStateUpdate } = await import("@core/controller/state/subscribeToState")
		// Fork: a session that works without a tab builds no state; a new tab asks for it when it opens.
		if ((this.main || this.sessionRouter) && !hasStateSubscribers(this)) {
			return
		}
		const state = await this.getStateToPostToWebview()
		await sendStateUpdate(state, this)
	}

	/**
	 * Reset the message translator's streaming state AND bump the conversation/replica fence
	 * (epoch). Called at every conversation boundary (task start/clear, history open, reinit,
	 * mode rebuild, new-session follow-up). Bumping the epoch BEFORE the new state is pushed
	 * means any straggler message/state from the previous task or render carries an older epoch
	 * and is dropped by the webview. Order matters: bump synchronously here, before any await.
	 */
	resetMessageTranslatorAndFence(): void {
		this.messageTranslatorState.reset()
		this.messageTranslatorState.getMinter().bumpEpoch()
	}

	async getStateToPostToWebview(snapshotAttempt = 0): Promise<ExtensionState> {
		// Build the base ExtensionState from StateManager, then layer the SDK's
		// task history on top.
		try {
			const snapshotTask = this.task
			const snapshotSession = this.sessions.getActiveSession()
			const snapshotEpoch = this.messageTranslatorState.getMinter().epoch
			syncTelemetrySettingFromSharedGlobalSettings(this.stateManager)
			const { getStateToPostToWebview: buildBaseState } = await import("@core/controller/state/getStateToPostToWebview")
			const state = await buildBaseState({
				task: snapshotTask,
				stateManager: this.stateManager,
				mcpHub: this.mcpHub,
				backgroundCommandRunning: this.backgroundCommandRunning,
				backgroundCommandTaskId: this.backgroundCommandTaskId,
				foregroundCommandRunning: this.foregroundCommands.isRunning,
				isRemoteConfigAvailable: this.isRemoteConfigAvailable,
				currentRemoteConfigRevision: this.currentRemoteConfigRevision,
				// Without this the webview always receives workspaceRoots: [] on the
				// SDK path (classic Controller exposes a public workspaceManager;
				// SdkController builds one lazily). The task-header working-directory
				// badge and anything else keyed on workspaceRoots depend on it.
				workspaceManager: await this.ensureWorkspaceManager(),
			})
			const sdkTaskHistory = (await this.taskHistory.listHistory({ limit: 100, hydrate: false }))
				.map(sessionHistoryRecordToHistoryItem)
				.filter((item) => item.ts && item.task)
				.sort((a, b) => b.ts - a.ts)
			const legacyTaskHistory = state.taskHistory ?? []
			const mergedTaskHistoryById = new Map<string, HistoryItem>()

			// Keep the SDK records authoritative for migrated/new tasks, but append
			// legacy persisted history so pre-migration tasks still appear in the UI.
			for (const item of legacyTaskHistory) {
				mergedTaskHistoryById.set(item.id, item)
			}
			for (const item of sdkTaskHistory) {
				mergedTaskHistoryById.set(item.id, item)
			}

			// A just-started task may not be visible in SDK persisted history yet (the
			// history adapter can lag behind the active in-memory TaskProxy). Classic
			// state included the current task immediately, and the testing platform
			// asserts that taskHistory reflects newTask before the model turn completes.
			if (snapshotTask?.taskId && !mergedTaskHistoryById.has(snapshotTask.taskId)) {
				const taskMessage = snapshotTask.messageStateHandler
					.getClineMessages()
					.find((message) => message.type === "say" && message.say === "task" && message.text)
				if (taskMessage?.text) {
					const currentCloudTask = this.cloud.getCurrentTaskInfo()
					mergedTaskHistoryById.set(snapshotTask.taskId, {
						id: snapshotTask.taskId,
						ts: taskMessage.ts || Date.now(),
						task: taskMessage.text,
						tokensIn: 0,
						tokensOut: 0,
						cacheWrites: 0,
						cacheReads: 0,
						totalCost: 0,
						modelId: snapshotTask.api?.getModel?.().id,
						cwdOnTaskInitialization: await this.getWorkspaceRoot(),
						...(currentCloudTask
							? {
									executionTarget: "cloud" as const,
									cloudStatus: currentCloudTask.status,
									cloudRepoUrl: currentCloudTask.repoUrl,
									cloudBranch: currentCloudTask.branch,
								}
							: {}),
					})
				}
			}

			const processedTaskHistory = Array.from(mergedTaskHistoryById.values())
				.filter((item) => item.ts && item.task)
				.sort((a, b) => b.ts - a.ts)
				.slice(0, 100)

			let queuedPrompts: ExtensionState["queuedPrompts"] = []
			if (snapshotSession) {
				try {
					queuedPrompts = await snapshotSession.sdkHost.pendingPrompts("list", { sessionId: snapshotSession.sessionId })
				} catch (error) {
					Logger.error("[SdkController] Failed to list pending prompts for webview state:", error)
				}
			}

			const untrustedWorkspacePath = await this.getUntrustedWorkspacePath()
			const workingFolder = this.workingFolder?.path ?? (await getWindowWorkspaceRoots())[0]

			// Stamp the snapshot with the current epoch and a fresh monotonic version, sampled
			// from the SAME counter that stamps messages. This lets the webview ignore stale
			// out-of-order state pushes and fence traffic from a previous task/render. Sampled
			// synchronously here (no await between sampling and return).
			const minter = this.messageTranslatorState.getMinter()
			// The transcript was copied before the awaits above. A snapshot stamped with a
			// newer epoch than its messages replaces the webview's transcript wholesale, and
			// messages appended at the old epoch after the copy would never arrive: the
			// webview drops their partial-stream copies as stale and a later snapshot only
			// merges. Rebuild once so the transcript and the stamp come from the same epoch.
			if (
				this.task !== snapshotTask ||
				this.sessions.getActiveSession() !== snapshotSession ||
				minter.epoch !== snapshotEpoch
			) {
				if (snapshotAttempt === 0) {
					return this.getStateToPostToWebview(1)
				}
				throw new Error("Task changed while building webview state")
			}
			const currentCloudTask = this.cloud.getCurrentTaskInfo()
			return {
				...state,
				untrustedWorkspacePath,
				workingFolder,
				settingsTab: this.tabView?.kind === "settings" || undefined,
				settingsInTabs: this.tabView?.kind === "chat" || undefined,
				settingsNavigation: this.settingsNavigation,
				subtaskOf: this.subtaskOf?.title,
				projectName: projects().get(
					this.projectId ?? (snapshotTask ? projects().members().get(snapshotTask.taskId) : undefined),
				)?.name,
				sessionModel: this.tabView?.kind === "chat" ? this.sessionModel() : undefined,
				currentTaskItem: snapshotTask?.taskId
					? processedTaskHistory.find((item) => item.id === snapshotTask.taskId)
					: undefined,
				taskHistory: processedTaskHistory,
				turnState: this.turnStateTracker.get(),
				queuedPrompts,
				cloudSessionsAvailable: isCloudSessionsFeatureAvailable(),
				cloudSessionsEnabled: isCloudSessionsFeatureEnabled(),
				cloudTaskTarget: isCloudSessionsFeatureEnabled() ? this.cloudTaskTarget.view() : undefined,
				currentCloudTask,
				cloudModelId: isCloudSessionsFeatureEnabled() || currentCloudTask ? this.cloud.getCloudModelId() : undefined,
				nextCloudModelId: isCloudSessionsFeatureEnabled() || currentCloudTask ? this.cloud.nextCloudModelId() : undefined,
				clinePassSubscribed: isCloudSessionsFeatureEnabled() ? this.cloud.clinePassSubscribed() : undefined,
				stateVersion: minter.nextSeq(),
				epoch: minter.epoch,
			}
		} catch (error) {
			Logger.error("[SdkController] Failed to get state for webview:", error)
			throw error
		}
	}

	// ---- Terminal settings ----

	/**
	 * Apply the user's terminal settings from StateManager to a terminal manager.
	 * Called once when the lazy terminal manager is first created, and can be
	 * called again when settings change at runtime.
	 */
	applyTerminalSettings(terminalManager: VscodeTerminalManager): void {
		const shellIntegrationTimeout = this.stateManager.getGlobalSettingsKey("shellIntegrationTimeout")
		if (shellIntegrationTimeout !== undefined) {
			terminalManager.setShellIntegrationTimeout(Number(shellIntegrationTimeout))
		}

		const terminalReuseEnabled = this.stateManager.getGlobalStateKey("terminalReuseEnabled")
		if (terminalReuseEnabled !== undefined) {
			terminalManager.setTerminalReuseEnabled(!!terminalReuseEnabled)
		}

		const defaultTerminalProfile = this.stateManager.getGlobalSettingsKey("defaultTerminalProfile")
		if (defaultTerminalProfile !== undefined && defaultTerminalProfile !== "") {
			terminalManager.setDefaultTerminalProfile(String(defaultTerminalProfile))
		}

		Logger.log(
			`[SdkController] Applied terminal settings: profile=${defaultTerminalProfile ?? "default"}, ` +
				`timeout=${shellIntegrationTimeout ?? 4000}, reuse=${terminalReuseEnabled ?? true}`,
		)
	}

	/**
	 * Get the terminal manager instance (if created).
	 * Used by updateSettings handlers to apply runtime changes.
	 */
	get terminalManager(): VscodeTerminalManager | undefined {
		return this._terminalManager
	}

	// ---- Workspace (kept from classic) ----

	private _workspaceManager?: WorkspaceRootManager
	private _workspaceManagerPathsKey?: string

	async ensureWorkspaceManager(): Promise<WorkspaceRootManager | undefined> {
		try {
			const { paths } = await HostProvider.workspace.getWorkspacePaths({})
			// When no workspace folder is open, fall back to the active session's
			// working directory (if known) or the shared chat workspace, the same
			// root getWorkspaceRoot() gives sessions. The legacy Controller always
			// seeded its manager with a fallback root (setupWorkspaceManager →
			// getCwd(getDesktopDir())), so @-mention file search kept working in
			// an empty window; returning undefined here instead made searchFiles
			// emit task.mention_failed (workspace_unavailable) with zero results.
			const validPaths = resolveWorkspaceManagerPaths(
				searchFolders(this.workingFolder?.path, paths),
				this.lastKnownWorkspaceRoot ?? (await this.getNoWorkspaceFallback()),
			)
			if (validPaths.length === 0) {
				return undefined
			}
			// Rebuild only when the set of workspace folders changes
			const pathsKey = JSON.stringify(validPaths)
			if (!this._workspaceManager || this._workspaceManagerPathsKey !== pathsKey) {
				this._workspaceManager = await WorkspaceRootManager.fromPaths(validPaths)
				this._workspaceManagerPathsKey = pathsKey
			}
			return this._workspaceManager
		} catch (error) {
			Logger.warn("[SdkController] Failed to build workspace manager:", error)
			return undefined
		}
	}
}
