/**
 * Plan-Mode Command Guard Extension
 *
 * Runtime extension that enforces the plan-mode command blacklist
 * (./command-guard.ts) as a `beforeTool` hook, and after it the list of what
 * is known to only read (./command-reads.ts): any other command is refused
 * too. The runtime builder registers it for plan-mode sessions, making command
 * blocking session policy in one shared place: the hook fires for every `run_commands` tool in the runtime —
 * the SDK built-in and host-provided replacements like the VS Code
 * extension's terminal-backed tool — without threading a flag through each
 * layer.
 *
 * Every other tool is refused unless it is known to change nothing: by its
 * name here, or by its own mark (`onlyReads`; for an MCP tool, its server's
 * `readOnlyHint`). So a tool nobody thought of is refused, not let through.
 *
 * Because `beforeTool` hooks run before tool policies and user approval,
 * a blocked call is rejected up front: the user is never asked to approve a
 * command that would only fail, and the model receives the plan-mode error
 * as the tool result (`skip`, not `stop`, so the run continues).
 */

import type {
	AgentBeforeToolContext,
	AgentBeforeToolResult,
	AgentExtension,
	AgentTool,
	ITelemetryService,
} from "@cline/shared";
import { getDefaultShell } from "@cline/shared";
import { capturePlanModeCommandBlocked } from "../../services/telemetry/core-events";
import {
	findFileEditingCommand,
	formatPlanModeBlockedCommandError,
} from "./command-guard";
import { findUnknownCommand } from "./command-reads";
import { DefaultToolNames } from "./constants";
import { normalizeRunCommandsInput } from "./helpers";

/** The tool result of an edit in plan mode. */
export const EDIT_IN_PLAN_MODE =
	"Not done: file edits are blocked in plan mode. You are in PLAN MODE: explore, analyze and present a plan; the change happens after the user switches to act mode.";

/** Edits, tools that make a file on a media server, and connector actions that change something. */
const EDITS = new Set<string>([
	DefaultToolNames.EDITOR,
	DefaultToolNames.APPLY_PATCH,
	"delete_files",
	"generate_image",
	"edit_image",
	"generate_speech",
	"generate_video",
	"connectors_act",
]);

/** The tools that change nothing, or only work through tools that are checked themselves. */
const PLAN_MODE_TOOLS = new Set<string>([
	DefaultToolNames.READ_FILES,
	DefaultToolNames.SEARCH_CODEBASE,
	DefaultToolNames.FETCH_WEB_CONTENT,
	DefaultToolNames.SKILLS,
	DefaultToolNames.ASK,
	DefaultToolNames.SUBMIT_AND_EXIT,
	"web_search",
	"switch_to_act_mode",
	// Sub agents: their tools go through this guard too.
	"spawn_agent",
	"ux_verifier",
	"report_ux_verification",
	// The VS Code extension's.
	"read_media",
	"transcribe_audio",
	"list_media_models",
	"memory_search",
	"memory_read",
	"connectors_find",
	"connectors_guide",
	"connectors_describe",
	"connectors_status",
	"connectors_read",
	"vault_list",
	"vault_ask",
	"browser_open",
	"browser_read",
	"list_models",
	"list_sessions",
	"start_session",
	"send_to_session",
	"continue_later",
]);

function isAllowedInPlanMode(tool: AgentTool): boolean {
	return (
		tool.onlyReads === true ||
		PLAN_MODE_TOOLS.has(tool.name) ||
		tool.name.startsWith("team_")
	);
}

export const PLAN_MODE_COMMAND_GUARD_EXTENSION_NAME =
	"core.plan-mode-command-guard";

export interface PlanModeCommandGuardOptions {
	telemetry?: ITelemetryService;
}

export function createPlanModeCommandGuardExtension(
	options: PlanModeCommandGuardOptions = {},
): AgentExtension {
	const beforeTool = (
		context: AgentBeforeToolContext,
	): AgentBeforeToolResult | undefined => {
		// Plan mode may have the same tools as act mode (stablePrompt), so an edit is refused here.
		if (EDITS.has(context.tool.name)) {
			return { skip: true, reason: EDIT_IN_PLAN_MODE };
		}
		if (context.tool.name !== DefaultToolNames.RUN_COMMANDS) {
			return isAllowedInPlanMode(context.tool)
				? undefined
				: {
						skip: true,
						reason: `Not done: ${context.tool.name} may change things, so it can't run in plan mode. Put it in your plan instead; it can run after the user switches to act mode.`,
					};
		}

		let commands: ReturnType<typeof normalizeRunCommandsInput>;
		try {
			commands = normalizeRunCommandsInput(context.input);
		} catch {
			// Unparseable input: let the tool produce its own validation error.
			return undefined;
		}

		const shell =
			context.tool.commandShell ?? getDefaultShell(process.platform);
		for (const command of commands) {
			const changes = findFileEditingCommand(command);
			const blocked = changes ?? findUnknownCommand(command, shell);
			if (blocked) {
				capturePlanModeCommandBlocked(options.telemetry, {
					tool_name: "run_commands",
					// An unknown command is the user's own words.
					blocked_construct: changes ?? "unknown command",
					command_count: commands.length,
					agent_id: context.snapshot.agentId,
					conversation_id: context.snapshot.conversationId,
					run_id: context.snapshot.runId,
					iteration: context.snapshot.iteration,
					tool_call_id: context.toolCall.toolCallId,
				});
				return {
					skip: true,
					reason: formatPlanModeBlockedCommandError(blocked, !changes),
				};
			}
		}

		return undefined;
	};

	return {
		name: PLAN_MODE_COMMAND_GUARD_EXTENSION_NAME,
		manifest: {
			capabilities: ["hooks"],
		},
		hooks: {
			beforeTool,
		},
	};
}
