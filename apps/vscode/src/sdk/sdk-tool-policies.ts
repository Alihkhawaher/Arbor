import { existsSync } from "node:fs"
import { homedir } from "node:os"
import path from "node:path"
import { defaultMcpToolNameTransform, findRunCommandsLoss } from "@cline/core"
import type { AutoApprovalSettings } from "@shared/AutoApprovalSettings"
import type { McpHub } from "@/services/mcp/McpHub"
import type { Asking } from "@/shared/task-asking"
import { DELETE_TOOL_NAME } from "./delete-files"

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
	// Arbor: delete_files goes with the edits, as it only moves to the recycle bin; it asks itself when the bin can't.
	set([DELETE_TOOL_NAME])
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
	if (isEditTool(toolName) || isMediaMakingTool(toolName) || toolName === DELETE_TOOL_NAME) {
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
 * Whether a call runs without a question. What may delete or overwrite files, or changes Arbor's own settings, always
 * asks. Beyond that, a task in Bypass runs everything; one in Auto goes by the switches. An MCP tool goes by what its
 * server says of it: one that only reads runs, one that destroys asks also in Bypass, and the others ask in Auto. One
 * the user said "don't ask again" for always runs.
 */
export function isCallAutoApproved(
	call: { toolName: string; input: unknown },
	settings: AutoApprovalSettings,
	context: {
		folder: string
		mcpHub?: Pick<McpHub, "getServers">
		asking?: Asking
		/** Files and folders that decide what Arbor asks. */
		settings?: readonly string[]
	},
): boolean {
	if (losesFiles(call, context.folder) || changesSettings(call, context.folder, context.settings ?? [])) {
		return false
	}
	const bypass = context.asking === "bypass"
	if (isMcpToolName(call.toolName)) {
		const tool = (context.mcpHub?.getServers() ?? [])
			.flatMap((server) => (server.tools ?? []).map((one) => ({ ...one, called: mcpToolName(server.name, one.name) })))
			.find(({ called }) => called === call.toolName)
		if (tool?.autoApprove || tool?.annotations?.readOnlyHint === true) {
			return true
		}
		return tool?.annotations?.destructiveHint !== true && (bypass || !!settings.actions.useMcp)
	}
	if (bypass) {
		return true
	}
	return isToolAutoApproved(call.toolName, settings)
}

/** The files a patch names after one of its words, e.g. "Delete File". */
function patched(input: unknown, words: string): string[] {
	const text = typeof input === "string" ? input : (input as { input?: unknown } | undefined)?.input
	return typeof text === "string"
		? [...text.matchAll(new RegExp(`^\\s*\\*\\*\\* (?:${words}): (.+)$`, "gm"))].map((match) => match[1].trim())
		: []
}

/** An ordinary edit loses nothing: the editor doesn't create a file over one that is there. */
function losesFiles({ toolName, input }: { toolName: string; input: unknown }, folder: string): boolean {
	switch (toolName) {
		case "run_commands":
		case "execute_command":
			return !!findRunCommandsLoss(input, folder)
		case "delete_file":
			return true
		case "apply_patch":
			return (
				patched(input, "Delete File").length > 0 ||
				patched(input, "Move to").some((file) => existsSync(path.resolve(folder, file)))
			)
		default:
			return false
	}
}

/** As one spelling: Windows takes either slash and any case. */
const spelled = (file: string) => file.replace(/[\\/]+/g, "/").toLowerCase()

function changesSettings(
	{ toolName, input }: { toolName: string; input: unknown },
	folder: string,
	settings: readonly string[],
): boolean {
	if (toolName === "run_commands" || toolName === "execute_command") {
		const command = spelled(JSON.stringify(input) ?? "")
		return settings.some((file) => {
			const full = spelled(file)
			// Also as ~/.arbor/data or $HOME/.arbor/data.
			const home = spelled(homedir())
			return command.includes(full) || (full.startsWith(`${home}/`) && command.includes(full.slice(home.length)))
		})
	}
	if (!isEditTool(toolName)) {
		return false
	}
	const named = (input as { path?: unknown } | undefined)?.path
	const files = typeof named === "string" ? [named] : patched(input, "(?:Add|Update|Delete) File|Move to")
	return files.some((file) => {
		const full = spelled(path.resolve(folder, file))
		return settings.some((own) => full === spelled(own) || full.startsWith(`${spelled(own)}/`))
	})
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
