import { defaultMcpToolNameTransform, findRunCommandsLoss } from "@cline/core"
import type { AutoApprovalSettings } from "@shared/AutoApprovalSettings"
import type { McpHub } from "@/services/mcp/McpHub"

/**
 * Build SDK `toolPolicies` for tools governed by Cline's auto-approval UI.
 *
 * The SDK defaults unlisted tools to auto-approved. For tools controlled by
 * the AutoApproveBar toggles (including all MCP tools), force the SDK to call
 * `requestToolApproval`; the approval callback then evaluates the latest
 * settings and either silently approves or shows the approval UI. This keeps
 * active sessions in sync when the user toggles auto-approval mid-task.
 */
export function buildToolPolicies(
	_settings: AutoApprovalSettings,
	mcpHub?: McpHub,
): Record<string, { enabled?: boolean; autoApprove?: boolean }> {
	const policies: Record<string, { enabled?: boolean; autoApprove?: boolean }> = {}

	const set = (tools: string[]) => {
		for (const tool of tools) {
			policies[tool] = { autoApprove: false }
		}
	}

	set(["read_files", "read_file", "list_files", "list_code_definition_names", "search_codebase", "search_files", "read_media"])
	// Arbor: memory_search and memory_read read the session memory, so they are approved like reads.
	set(["memory_search", "memory_read"])
	// Arbor: the media tools make files on the media server, which may cost; they ask like edits (transcripts like reads).
	set(["generate_image", "edit_image", "generate_speech", "generate_video", "transcribe_audio"])
	set(["editor", "replace_in_file", "write_to_file", "apply_patch", "delete_file"])
	set(["run_commands", "execute_command"])
	set(["fetch_web_content", "web_fetch", "web_search"])
	// Arbor: its browser (browser-tools.ts), under the same "Use the browser" switch.
	set(["browser_open", "browser_act", "browser_read", "browser_run", "browser_storage"])
	// Arbor: connectors. Reads go with read files, acts and tests with commands (a destructive act also asks in the tool).
	set(["connectors_find", "connectors_guide", "connectors_describe", "connectors_status", "connectors_read"])
	set(["connectors_act", "connectors_test"])
	// Arbor: the vault. vault_list shows names only; vault_ask waits on the user's own password box.
	set(["vault_list", "vault_ask"])

	if (mcpHub) {
		for (const server of mcpHub.getServers()) {
			for (const tool of server.tools ?? []) {
				policies[mcpToolName(server.name, tool.name)] = { autoApprove: false }
			}
		}
	}

	return policies
}

/**
 * Evaluate the current UI auto-approval settings for a single SDK tool name.
 * Used both when building initial SDK policies and as a live guard in the
 * approval callback, so changes from the AutoApproveBar are respected even if
 * an SDK session was created before the toggle changed.
 */
export function isToolAutoApproved(toolName: string, settings: AutoApprovalSettings): boolean {
	if (isReadTool(toolName)) {
		return !!settings.actions.readFiles
	}
	if (isEditTool(toolName) || isMediaMakingTool(toolName)) {
		return !!settings.actions.editFiles
	}
	if (isCommandTool(toolName)) {
		return !!settings.actions.executeSafeCommands
	}
	if (isBrowserTool(toolName)) {
		return !!settings.actions.useBrowser
	}

	if (isMcpToolName(toolName)) {
		return !!settings.actions.useMcp
	}

	return false
}

/** The name the SDK gives an MCP tool: a server's name may have characters a model's tool name can't. */
function mcpToolName(serverName: string, toolName: string): string {
	return defaultMcpToolNameTransform({ serverName, toolName })
}

/**
 * Whether a call runs without a question. Beyond the switches: a command that may lose files always asks, and an MCP
 * tool the user ticked runs also when the others ask.
 */
export function isCallAutoApproved(
	call: { toolName: string; input: unknown },
	settings: AutoApprovalSettings,
	context: { folder: string; mcpHub?: Pick<McpHub, "getServers"> },
): boolean {
	if (isMcpToolName(call.toolName) && !settings.actions.useMcp) {
		return (context.mcpHub?.getServers() ?? []).some((server) =>
			server.tools?.some((tool) => tool.autoApprove && mcpToolName(server.name, tool.name) === call.toolName),
		)
	}
	return (
		isToolAutoApproved(call.toolName, settings) &&
		!(call.toolName === "run_commands" && findRunCommandsLoss(call.input, context.folder))
	)
}

function isReadTool(toolName: string): boolean {
	return [
		"read_files",
		"read_file",
		"list_files",
		"list_code_definition_names",
		"search_codebase",
		"search_files",
		"read_media",
		"transcribe_audio", // Arbor
		"memory_search", // Arbor
		"memory_read", // Arbor
		// Arbor: connectors that only look
		"connectors_find",
		"connectors_guide",
		"connectors_describe",
		"connectors_status",
		"connectors_read",
		"vault_list", // Arbor
		"vault_ask", // Arbor
	].includes(toolName)
}

/** Arbor: tools that save a new file made on the media server. */
function isMediaMakingTool(toolName: string): boolean {
	return ["generate_image", "edit_image", "generate_speech", "generate_video"].includes(toolName)
}

export function isEditTool(toolName: string): boolean {
	return ["editor", "replace_in_file", "write_to_file", "apply_patch", "delete_file"].includes(toolName)
}

function isCommandTool(toolName: string): boolean {
	return (
		toolName === "run_commands" ||
		toolName === "execute_command" ||
		toolName === "connectors_act" || // Arbor: connector actions that change something
		toolName === "connectors_test" // Arbor: runs a connector's tests
	)
}

function isBrowserTool(toolName: string): boolean {
	return (
		toolName === "fetch_web_content" ||
		toolName === "web_fetch" ||
		toolName === "web_search" ||
		// Arbor: its browser.
		toolName.startsWith("browser_")
	)
}

/** MCP tools are registered by `createMcpTools` under `serverName__toolName`. */
function isMcpToolName(toolName: string): boolean {
	const separatorIndex = toolName.indexOf("__")
	return separatorIndex > 0 && separatorIndex + 2 < toolName.length
}
