// Fork: stablePrompt and the user's own system prompt in buildClineSystemPrompt, and the date on <user_input>.
import { describe, expect, it } from "vitest";
import {
	buildClineSystemPrompt,
	DATE_WHERE,
	PLAN_MODE_INSTRUCTIONS_MANUAL_SWITCH,
	PLAN_RULES_WHEN,
} from "./cline";
import {
	formatUserInputBlock,
	normalizeUserInput,
	parseUserInputMode,
} from "./format";

const VS_CODE = {
	ide: "VS Code",
	workspaceRoot: "/workspace/project",
	workspaceName: "project",
	platform: "linux",
	planModeSwitchTool: false,
};

describe("buildClineSystemPrompt, fork stablePrompt", () => {
	it("builds the same prompt in plan and act mode", () => {
		const act = buildClineSystemPrompt({
			...VS_CODE,
			mode: "act",
			stablePrompt: true,
		});
		const plan = buildClineSystemPrompt({
			...VS_CODE,
			mode: "plan",
			stablePrompt: true,
		});
		expect(plan).toBe(act);
	});

	it("has the plan rules as rules for plan messages, and no date", () => {
		const prompt = buildClineSystemPrompt({
			...VS_CODE,
			mode: "act",
			stablePrompt: true,
		});
		expect(prompt).toContain(PLAN_RULES_WHEN);
		expect(prompt).not.toContain("You are in Plan mode.");
		expect(prompt).toContain(DATE_WHERE);
		expect(prompt).not.toContain(new Date().toLocaleDateString());
	});

	it("is Cline's prompt when off", () => {
		const plan = buildClineSystemPrompt({ ...VS_CODE, mode: "plan" });
		expect(plan).toContain(PLAN_MODE_INSTRUCTIONS_MANUAL_SWITCH);
		expect(plan).not.toContain(PLAN_RULES_WHEN);
		expect(buildClineSystemPrompt({ ...VS_CODE, mode: "act" })).not.toContain(
			"# Plan Mode",
		);
	});
});

describe("buildClineSystemPrompt, fork customTemplate", () => {
	it("uses the user's prompt with the placeholders filled in", () => {
		const prompt = buildClineSystemPrompt({
			...VS_CODE,
			mode: "act",
			stablePrompt: true,
			rules: "# Rules\nmy rule",
			customTemplate:
				"Mine.\nOn {{PLATFORM_NAME}} in {{CWD}} with {{IDE_NAME}}, {{CURRENT_DATE}}.\n\n{{CLINE_RULES}}\n",
		});
		expect(
			prompt.startsWith("Mine.\nOn linux in /workspace/project with VS Code, "),
		).toBe(true);
		expect(prompt).toContain(DATE_WHERE);
		expect(prompt).toContain("my rule");
		expect(prompt).toContain(PLAN_RULES_WHEN);
		expect(prompt).not.toContain("{{");
	});

	it("ignores an empty one", () => {
		expect(
			buildClineSystemPrompt({
				...VS_CODE,
				mode: "act",
				customTemplate: "  \n",
			}),
		).toBe(buildClineSystemPrompt({ ...VS_CODE, mode: "act" }));
	});
});

describe("formatUserInputBlock, fork date", () => {
	it("adds the date, and the mode is still read back", () => {
		const block = formatUserInputBlock("hi", "plan", "2026-12-20");
		expect(block).toBe(
			'<user_input mode="plan" date="2026-12-20">hi</user_input>',
		);
		expect(parseUserInputMode(block)).toBe("plan");
		expect(normalizeUserInput(block)).toBe("hi");
		expect(formatUserInputBlock("hi", "act")).toBe(
			'<user_input mode="act">hi</user_input>',
		);
	});
});
