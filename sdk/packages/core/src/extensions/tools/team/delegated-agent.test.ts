import { describe, expect, it } from "vitest";
import {
	buildDelegatedAgentConfig,
	createDelegatedAgentConfigProvider,
} from "./delegated-agent";

describe("buildDelegatedAgentConfig", () => {
	it("inherits the parent sessionId", () => {
		const configProvider = createDelegatedAgentConfigProvider({
			providerId: "anthropic",
			modelId: "claude-sonnet-4-5",
			sessionId: "sess-parent",
		});

		const config = buildDelegatedAgentConfig({
			kind: "subagent",
			prompt: "review the diff",
			tools: [],
			configProvider,
			parentAgentId: "agent-lead",
		});

		expect(config.sessionId).toBe("sess-parent");
		expect(config.parentAgentId).toBe("agent-lead");
	});

	it("leaves the sessionId undefined when the parent has none", () => {
		const configProvider = createDelegatedAgentConfigProvider({
			providerId: "anthropic",
			modelId: "claude-sonnet-4-5",
		});

		const config = buildDelegatedAgentConfig({
			kind: "subagent",
			prompt: "review the diff",
			tools: [],
			configProvider,
		});

		expect(config.sessionId).toBeUndefined();
	});

	// Arbor: review 2026-12-21 item 2, subagents and teammates compact as the lead does.
	it("gives a subagent the session's compaction, and none when it is off", () => {
		const build = (enabled: boolean) =>
			buildDelegatedAgentConfig({
				kind: "subagent",
				prompt: "review the diff",
				tools: [],
				configProvider: createDelegatedAgentConfigProvider({
					providerId: "anthropic",
					modelId: "claude-sonnet-4-5",
					compaction: { enabled, strategy: "basic" },
				}),
			});
		expect(build(true).prepareTurn).toBeTypeOf("function");
		expect(build(false).prepareTurn).toBeUndefined();
	});
});
