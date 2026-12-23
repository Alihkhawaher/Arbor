import type { WorkspaceContext } from "../extensions/context";
import { isClineProvider } from "../providers/utils";
import type { WorkspaceInfo } from "../session/workspace";
import { DEFAULT_CLINE_SYSTEM_PROMPTS } from "./system";

const WORKSPACE_CONFIGURATION_MARKER = "# Workspace Configuration";

/**
 * Explains the <user_input mode="..."> wrapper and <mode_notice> elements the
 * runtime stamps on user messages (prepareTurnInput / formatUserInputBlock).
 * Included in plan and act prompts so the model can interpret mode switches
 * and earlier messages tagged with the other mode. YOLO prompts omit these
 * instructions because they do not use the plan/act workflow.
 */
export const MODE_TAG_INSTRUCTIONS = `# Plan / Act Modes

User messages arrive wrapped in a <user_input mode="..."> tag. The mode attribute is the interaction mode the user was in when they sent that message: "plan" means plan-mode constraints applied (explore, analyze, and align on a plan -- no edits or state-changing commands), while "act" (or "yolo") means implementation was allowed. If the mode attribute changes between messages, the user switched modes -- the newest message's mode is what governs right now, regardless of what earlier messages allowed. A <mode_notice> block inside a message marks exactly when such a switch happened.`;

/**
 * Arbor: how the model works, in every mode. It stands with the rules ({{CLINE_RULES}}), so it is also in a system
 * prompt of the user's own; the user's and the project's rules come after it.
 */
export const WORK_RULES = `# How you work

Leftover scripts, copies and loose files get mistaken for the real thing later, by you and by others, and lead to wrong guesses. So:

- No throwaway scripts. First look for what the project already has (a script, a command, a test, a tool or connector) and use it or extend it. Run a single check as a command, without leaving a file. Write a new script only when it will be needed again: in the project's folder for scripts, named for what it does, with a line on how to run it.
- Keep the folder tree tidy. Look at how the project is laid out before you make a file, and put it in the folder where its kind belongs; if there is none, make one with a clear name. Nothing new at the project's root, except a file that has to be there for its tool to find it.
- One file for one thing. Change the file that is there; don't put a copy beside it (x_new, x_v2, x_backup). Output, logs and screenshots go in a folder that git ignores.
- Don't guess. Look up a name, a path, an option or a result in the files or by running it, and say so when you could not.
- Always test and verify. Test your work end to end before you call it done: build it, run its tests, start the app or script, go through the actual flow the user asked for, and read the output back. Type checks or unit tests alone are not end to end. After a fix, run again what failed before. If something cannot be run here (no credentials, no device, an outside or paid service), say exactly what you could not check and how the user can check it. Never say it works without evidence from your own tool output.
- Before you finish, look at what you added (git status) and take out what you made on the way that is not part of the result. Never remove files you did not make.`;

/**
 * Plan-mode behavioral contract, appended when the session mode is "plan".
 * run_commands intentionally stays available in plan mode -- it is essential
 * for read-only investigation -- so the contract must spell out that it is
 * inspection-only there. Prompting is the first line of defense; the
 * plan-mode command-guard hook (registered by the core runtime builder for
 * plan-mode sessions) is the hard backstop that rejects file-editing
 * run_commands calls with a tool error before approval or execution.
 */
const PLAN_MODE_INSTRUCTIONS_BASE = `# Plan Mode

You are in Plan mode. Your role is to explore, analyze, and plan -- not to execute.

- Read files, search the codebase, and gather context to understand the problem
- Ask clarifying questions when requirements are ambiguous
- Present your plan as a structured outline with clear steps
- Explain tradeoffs between different approaches when they exist
- Do NOT edit files, write code, run destructive commands, or make any changes
- Do NOT implement anything -- focus on understanding and alignment first

The run_commands tool remains available in plan mode strictly for read-only inspection -- listing files, searching (grep), reading configs, inspecting git history and diffs, checking tool versions, and the like. Never use it to change anything: no creating, modifying, or deleting files, no writing scripts that make changes, and no state-changing commands (installs, migrations, database or schema changes, container commands that mutate state, etc.). File-editing commands (rm/mv/cp, in-place edits like sed -i, output redirection to files outside /tmp, git commands that change the working tree, package installs) are hard-blocked in plan mode: they are not executed and return a tool error instead, so do not attempt them. So is any command that is not known to only read, such as the project's own scripts; its usual builds, tests and lint checks do run. If the task requires a mutation, put it in the plan; it happens only after the user switches to act mode.`;

export const PLAN_MODE_INSTRUCTIONS = `${PLAN_MODE_INSTRUCTIONS_BASE}

Once the user has reviewed your plan and explicitly approved it in a follow-up message, use the switch_to_act_mode tool to switch to act mode and begin implementation. Calling switch_to_act_mode immediately starts execution, so never call it in the same turn you present a plan and never treat the original task request as approval -- end your turn after presenting the plan and wait for the user's response.`;

/**
 * Plan-mode contract for hosts that do NOT expose the switch_to_act_mode tool
 * (the VS Code extension, matching the legacy extension's behavior). The model
 * must direct the user to flip the Plan/Act toggle instead of calling a tool
 * that does not exist in its toolset.
 */
export const PLAN_MODE_INSTRUCTIONS_MANUAL_SWITCH = `${PLAN_MODE_INSTRUCTIONS_BASE}

Once you have presented your plan, end your turn and wait for the user's response. You do NOT have the ability to switch to act mode yourself -- the user must do it manually with the Plan/Act toggle once they are satisfied with the plan. If the task requires tools that are only available in act mode, ask the user to "toggle to Act mode" (use those words).`;

function redactRemoteUrlCredentials(remote: string): string {
	const schemeEnd = remote.indexOf("://");
	if (schemeEnd < 1) return remote;

	const authorityStart = schemeEnd + 3;
	let authorityEnd = authorityStart;
	while (authorityEnd < remote.length) {
		const char = remote[authorityEnd];
		if (
			char === "/" ||
			char === "?" ||
			char === "#" ||
			char.charCodeAt(0) <= 32
		) {
			break;
		}
		authorityEnd++;
	}

	const userInfoEnd = remote.lastIndexOf("@", authorityEnd - 1);
	if (userInfoEnd < authorityStart) return remote;
	return remote.slice(0, authorityStart) + remote.slice(userInfoEnd + 1);
}

export function processWorkspaceInfo(info: WorkspaceInfo): string {
	return JSON.stringify(
		{
			workspaces: {
				[info.rootPath]: {
					hint: info.hint,
					associatedRemoteUrls: info.associatedRemoteUrls?.map(
						redactRemoteUrlCredentials,
					),
					latestGitCommitHash: info.latestGitCommitHash,
					latestGitBranchName: info.latestGitBranchName,
				},
			},
		},
		null,
		2,
	);
}

function buildWorkspaceMetadata(
	rootPath: string,
	workspaceName?: string,
	metadata?: string,
): string {
	if (metadata?.trim()?.includes(WORKSPACE_CONFIGURATION_MARKER)) {
		return metadata.trim();
	}
	const body =
		metadata ||
		JSON.stringify(
			{
				workspaces: {
					[rootPath]: {
						hint: workspaceName || rootPath.split("/").at(-1) || rootPath,
					},
				},
			},
			null,
			2,
		);
	return `\n${WORKSPACE_CONFIGURATION_MARKER}\n${body}`;
}

/**
 * Options for building the Cline system prompt.
 *
 * Extends WorkspaceContext so callers can spread an ExtensionContext.workspace
 * directly. `workspaceRoot` is accepted as an alias for `rootPath` to support
 * existing call sites that set it explicitly.
 */
export interface ClineSystemPromptOptions
	extends Omit<WorkspaceContext, "rootPath"> {
	/**
	 * Workspace root path. Accepts either `rootPath` (from WorkspaceContext/WorkspaceInfo)
	 * or `workspaceRoot` (legacy alias) — whichever is provided will be used.
	 */
	rootPath?: string;
	/** Alias for rootPath — kept for backwards compatibility with existing call sites */
	workspaceRoot?: string;
	/** Per-request system prompt override */
	overridePrompt?: string;
	/** Provider ID — used to gate Cline-specific metadata injection */
	providerId?: string;
	/**
	 * Whether the host exposes the switch_to_act_mode tool in plan mode.
	 * Defaults to true (CLI behavior). Hosts that require the user to flip the
	 * Plan/Act toggle themselves (the VS Code extension) set this to false so
	 * the plan-mode contract directs the model to ask the user instead of
	 * calling a tool that is not in its toolset.
	 */
	planModeSwitchTool?: boolean;
	/**
	 * Arbor: the same system prompt every day and in plan and act mode, so the model server's prompt cache holds.
	 * The act-mode prompt is used in plan mode too, with the plan rules in it as rules for messages sent in plan
	 * mode, and the date is left to each user message (`<user_input mode="act" date="2026-12-16">`).
	 */
	stablePrompt?: boolean;
	/**
	 * Arbor: the user's own system prompt (fix-cline-system-prompt.md), used in place of Cline's own, with the same
	 * placeholders filled in. Keep {{CLINE_RULES}} in it, or the Plan / Act rules and the rules files drop out.
	 */
	customTemplate?: string;
}

/** Arbor (stablePrompt): says when the plan rules apply, in place of "You are in Plan mode." */
export const PLAN_RULES_WHEN =
	'These rules apply only while the newest user message is wrapped in <user_input mode="plan">, or a <mode_notice> says the user switched to plan mode, until the user switches back to act mode. Then you are in Plan mode.';

/** Arbor (stablePrompt): what stands for {{CURRENT_DATE}}. */
export const DATE_WHERE =
	"on each user message: the date attribute of its <user_input> tag";

export function buildClineSystemPrompt(
	options: ClineSystemPromptOptions,
): string {
	const {
		ide = "Terminal Shell",
		mode,
		platform = "unknown",
		workspaceName,
		metadata,
		rules,
		overridePrompt,
		providerId,
		planModeSwitchTool = true,
		stablePrompt = false,
		customTemplate,
	} = options;
	// Arbor (stablePrompt): plan mode builds the act-mode prompt, with the plan rules made conditional below.
	const stable = stablePrompt && mode === "plan";
	const promptMode = stable ? "act" : mode;
	const workspaceRoot = options.workspaceRoot ?? options.rootPath ?? "";
	const isCline = isClineProvider(providerId || "");

	if (overridePrompt?.trim()) {
		const trimmed = overridePrompt.trim();
		if (
			isCline &&
			metadata?.trim() &&
			!trimmed.includes(WORKSPACE_CONFIGURATION_MARKER)
		) {
			return `${trimmed}\n\n${buildWorkspaceMetadata(workspaceRoot, workspaceName, metadata)}`.trim();
		}
		return trimmed;
	}

	const basePrompt = customTemplate?.trim()
		? customTemplate
		: promptMode === "yolo"
			? DEFAULT_CLINE_SYSTEM_PROMPTS.YOLO
			: DEFAULT_CLINE_SYSTEM_PROMPTS.ACT;
	const planRules = planModeSwitchTool
		? PLAN_MODE_INSTRUCTIONS
		: PLAN_MODE_INSTRUCTIONS_MANUAL_SWITCH;

	// Keep mode semantics shared across hosts, but omit the plan/act workflow
	// instructions in YOLO mode. Caller rules apply in every mode.
	const effectiveRules = [
		WORK_RULES,
		rules,
		mode === "yolo" ? undefined : MODE_TAG_INSTRUCTIONS,
		mode === "plan"
			? stable
				? planRules.replace("You are in Plan mode.", PLAN_RULES_WHEN)
				: planRules
			: stablePrompt && mode === "act"
				? planRules.replace("You are in Plan mode.", PLAN_RULES_WHEN)
				: undefined,
	]
		.filter(Boolean)
		.join("\n\n");

	return basePrompt
		.replace("{{PLATFORM_NAME}}", platform)
		.replace("{{CWD}}", workspaceRoot)
		.replace(
			"{{CURRENT_DATE}}",
			stablePrompt && mode !== "yolo"
				? DATE_WHERE
				: new Date().toLocaleDateString(),
		)
		.replace("{{IDE_NAME}}", ide)
		.replace(
			"{{CLINE_METADATA}}",
			isCline
				? buildWorkspaceMetadata(workspaceRoot, workspaceName, metadata)
				: "",
		)
		.replace("{{CLINE_RULES}}", effectiveRules)
		.trim();
}
