import { displayName, name, publisher, version } from "../package.json"
import { HostProvider } from "./hosts/host-provider"

const prefix = name === "claude-dev" ? "cline" : name

/**
 * List of commands with the name of the extension they are registered under.
 * These should match the command IDs defined in package.json.
 * For Nightly build, the publish script has updated all the commands to use the extension name as prefix.
 * In production, all commands are registered under "cline" for consistency.
 */
const ClineCommands = {
	PlusButton: prefix + ".plusButtonClicked",
	McpButton: prefix + ".mcpButtonClicked",
	MarketplaceButton: prefix + ".marketplaceButtonClicked",
	SettingsButton: prefix + ".settingsButtonClicked",
	HistoryButton: prefix + ".historyButtonClicked",
	AccountButton: prefix + ".accountButtonClicked",
	WorktreesButton: prefix + ".worktreesButtonClicked",
	TerminalOutput: prefix + ".addTerminalOutputToChat",
	AddToChat: prefix + ".addToChat",
	FixWithCline: prefix + ".fixWithCline",
	ExplainCode: prefix + ".explainCode",
	ImproveCode: prefix + ".improveCode",
	FocusChatInput: prefix + ".focusChatInput",
	Walkthrough: prefix + ".openWalkthrough",
	GenerateCommit: prefix + ".generateGitCommitMessage",
	AbortCommit: prefix + ".abortGitCommitMessage",
	// Jupyter Notebook commands
	JupyterGenerateCell: prefix + ".jupyterGenerateCell",
	JupyterExplainCell: prefix + ".jupyterExplainCell",
	JupyterImproveCell: prefix + ".jupyterImproveCell",
	// Fork: the Sessions view.
	SessionsRefresh: prefix + ".sessions.refresh",
	SessionsSearch: prefix + ".sessions.search",
	SessionsNext: prefix + ".sessions.next",
	SessionsPrevious: prefix + ".sessions.previous",
	SessionsRename: prefix + ".sessions.rename",
	SessionsNewSubtask: prefix + ".sessions.newSubtask",
	SessionsNewProject: prefix + ".sessions.newProject",
	SessionsNewSessionInProject: prefix + ".sessions.newSessionInProject",
	SessionsRenameProject: prefix + ".sessions.renameProject",
	SessionsProjectFolder: prefix + ".sessions.projectFolder",
	SessionsDeleteProject: prefix + ".sessions.deleteProject",
	SessionsMoveToProject: prefix + ".sessions.moveToProject",
	SessionsDelete: prefix + ".sessions.delete",
	SessionsOpen: prefix + ".sessions.open",
	SessionsSend: prefix + ".sessions.send",
	SessionsStop: prefix + ".sessions.stop",
	SessionsCancelTimer: prefix + ".sessions.cancelTimer",
	SessionsOpenLog: prefix + ".sessions.openLog",
	// Fork: the browser pane (hosts/vscode/fork-browser-panel.ts).
	OpenBrowser: prefix + ".openBrowser",
}

/**
 * IDs for the views registered by the extension.
 * These should match the name + view IDs defined in package.json.
 */
const ClineViewIds = {
	Sidebar: name + ".SidebarProvider",
	// Fork: the Sessions view, the whole side bar.
	SessionTree: prefix + ".sessionTree",
}

/**
 * Context keys the extension sets, used by when clauses in package.json (fork: under the extension's own prefix).
 */
const ClineContextKeys = {
	IsDevMode: prefix + ".isDevMode",
	IsGeneratingCommit: prefix + ".isGeneratingCommit",
}

/**
 * The registry info for the extension, including its ID, name, version, commands, and views
 * registered for the current host.
 */
export const ExtensionRegistryInfo = {
	id: publisher + "." + name,
	name,
	displayName,
	prefix,
	contextKeys: ClineContextKeys,
	version,
	publisher,
	commands: ClineCommands,
	views: ClineViewIds,
}

export interface HostInfo {
	/**
	 * The name of the host platform, e.g VSCode, IntelliJ Ultimate Edition, etc.
	 */
	platform: string
	/**
	 * The operating system platform, e.g. linux, darwin, win32
	 */
	os: string
	/**
	 * The type of the cline host environment, e.g. 'VSCode Extension', 'Cline for JetBrains', 'CLI'
	 * This is different from the platform because there are many JetBrains IDEs, but they all use the same
	 * plugin.
	 */
	ide: string
	/**
	 * A distinct ID for this installation of the host client
	 */
	distinctId: string
	/**
	 * The version of the host platform, e.g. 1.103.0 for VSCode, or 2025.1.1.1 for JetBrains IDEs.
	 */
	hostVersion?: string
	/**
	 * The version of Cline that the host client is running
	 */
	extensionVersion: string
}

let hostInfo = null as HostInfo | null

export const HostRegistryInfo = {
	init: async (distinctId: string) => {
		const host = await HostProvider.env.getHostVersion({})
		const hostVersion = host.version
		const extensionVersion = host.clineVersion || ExtensionRegistryInfo.version
		const platform = host.platform || "unknown"
		const os = process.platform || "unknown"
		const ide = host.clineType || "unknown"
		hostInfo = { hostVersion, extensionVersion, platform, os, ide, distinctId }
	},
	get: () => hostInfo,
}
