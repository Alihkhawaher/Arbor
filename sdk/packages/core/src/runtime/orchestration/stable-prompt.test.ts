// StablePrompt in the engine. The same tools in plan mode as in act mode (the plan-mode guard refuses an
// edit instead), the date on each user message, and the <user_input> tag kept in what goes to the model.
import type {
	AgentBeforeToolContext,
	AgentRuntimeStateSnapshot,
	AgentTool,
	Message,
} from "@cline/shared";
import { describe, expect, it } from "vitest";
import {
	createPlanModeCommandGuardExtension,
	EDIT_IN_PLAN_MODE,
} from "../../extensions/tools/command-guard-extension";
import { MessageBuilder } from "../../session/services/message-builder";
import { formatModePrompt } from "../../session/team/team-session-coordinator";
import { ARBOR_ALL_OFF, useArborSettings } from "../../test-settings";
import type { CoreSessionConfig } from "../../types/config";
import { DefaultRuntimeBuilder } from "./runtime-builder";

function config(mode: CoreSessionConfig["mode"]): CoreSessionConfig {
	return {
		providerId: "anthropic",
		modelId: "claude-sonnet-4-6",
		apiKey: "key",
		systemPrompt: "test",
		cwd: process.cwd(),
		enableTools: true,
		enableSpawnAgent: false,
		enableAgentTeams: false,
		mode,
	};
}

async function toolNames(mode: CoreSessionConfig["mode"]) {
	const runtime = await new DefaultRuntimeBuilder().build({
		config: config(mode),
	});
	return runtime.tools.map((tool) => tool.name);
}

function editCall(toolName: string): AgentBeforeToolContext {
	const input = { path: "/a.ts", old_text: "a", new_text: "b" };
	return {
		snapshot: {} as AgentRuntimeStateSnapshot,
		tool: { name: toolName } as AgentTool,
		toolCall: { type: "tool-call", toolCallId: "c1", toolName, input },
		input,
	};
}

const tagged: Message[] = [
	{
		role: "user",
		content: '<user_input mode="plan" date="2026-12-20">hi</user_input>',
	},
	{
		role: "user",
		content: [{ type: "text", text: '<user_input mode="act">go</user_input>' }],
	},
];

describe("stablePrompt on (Arbor's default)", () => {
	useArborSettings({});

	it("gives plan mode the same tools as act mode", async () => {
		const plan = await toolNames("plan");
		expect(plan).toContain("editor");
		expect(plan).toEqual(await toolNames("act"));
	});

	it("refuses an edit in plan mode through the plan-mode guard", async () => {
		const guard = createPlanModeCommandGuardExtension();
		for (const tool of [
			"editor",
			"apply_patch",
			"delete_files",
			"generate_image",
			"generate_video",
			"connectors_act",
		]) {
			expect(await guard.hooks?.beforeTool?.(editCall(tool))).toEqual({
				skip: true,
				reason: EDIT_IN_PLAN_MODE,
			});
		}
		expect(
			await guard.hooks?.beforeTool?.(editCall("read_files")),
		).toBeUndefined();
		expect(
			await guard.hooks?.beforeTool?.(editCall("transcribe_audio")),
		).toBeUndefined();
		expect(
			await guard.hooks?.beforeTool?.(editCall("connectors_read")),
		).toBeUndefined();
	});

	it("puts the date on each user message", () => {
		const today = new Date().toLocaleDateString("en-CA");
		expect(formatModePrompt("hi", "plan")).toBe(
			`<user_input mode="plan" date="${today}">hi</user_input>`,
		);
	});

	it("keeps the <user_input> tag in what goes to the model", () => {
		const built = new MessageBuilder().buildForApi(tagged);
		expect(built).toEqual(tagged);
	});
});

describe("stablePrompt off: Cline's behaviour", () => {
	useArborSettings(ARBOR_ALL_OFF);

	it("leaves the editor out of plan mode, and the guard refuses it all the same", async () => {
		expect(await toolNames("plan")).not.toContain("editor");
		const guard = createPlanModeCommandGuardExtension();
		expect(await guard.hooks?.beforeTool?.(editCall("editor"))).toEqual({
			skip: true,
			reason: EDIT_IN_PLAN_MODE,
		});
	});

	it("has no date on the message, and strips the tag before sending", () => {
		expect(formatModePrompt("hi", "plan")).toBe(
			'<user_input mode="plan">hi</user_input>',
		);
		const built = new MessageBuilder().buildForApi(tagged);
		expect(built[0]?.content).toBe("hi");
	});
});
