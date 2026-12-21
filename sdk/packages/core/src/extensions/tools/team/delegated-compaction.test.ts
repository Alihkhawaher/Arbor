// Fork: subagents and teammates get the session's compaction, with its state in memory (review 2026-12-21, item 2).
import type { MessageWithMetadata } from "@cline/shared";
import { describe, expect, it, vi } from "vitest";
import type { CoreCompactionConfig } from "../../../types/config";
import {
	buildDelegatedAgentConfig,
	createDelegatedAgentConfigProvider,
} from "./delegated-agent";
import { bindDelegatedCompactionAgent } from "./delegated-compaction";

function delegatedConfig(compaction?: CoreCompactionConfig) {
	return buildDelegatedAgentConfig({
		kind: "subagent",
		prompt: "Do the delegated task.",
		tools: [],
		configProvider: createDelegatedAgentConfigProvider({
			providerId: "openai-compatible",
			modelId: "local-model",
			apiKey: "",
			compaction,
		}),
	});
}

const turn = (messages: MessageWithMetadata[]) => ({
	agentId: "sub-1",
	conversationId: "sub-conv-1",
	parentAgentId: "lead",
	iteration: 1,
	abortSignal: new AbortController().signal,
	systemPrompt: "",
	tools: [],
	messages,
	apiMessages: messages,
	model: {
		id: "local-model",
		provider: "openai-compatible",
		info: { id: "local-model", maxInputTokens: 1_000 },
	},
});

describe("delegated agent compaction", () => {
	it("has none when the session has none", () => {
		expect(delegatedConfig().prepareTurn).toBeUndefined();
		expect(delegatedConfig({ enabled: false }).prepareTurn).toBeUndefined();
	});

	it("compacts, and the next turn starts from the compacted chat", async () => {
		const compact = vi.fn((_context: { messages: MessageWithMetadata[] }) => ({
			messages: [{ role: "user" as const, content: "Compacted" }],
		}));
		const config = delegatedConfig({ enabled: true, compact });
		expect(config.prepareTurn).toBeDefined();
		const prepareApiMessages = vi.fn(
			async (messages: MessageWithMetadata[]) => messages,
		);
		bindDelegatedCompactionAgent(config.prepareTurn, {
			prepareProviderMessagesForApi: prepareApiMessages,
		});
		const first: MessageWithMetadata[] = [
			{ role: "user", content: "a".repeat(3_000) },
			{ role: "assistant", content: "b".repeat(3_000) },
		];
		const firstResult = await config.prepareTurn?.(turn(first));
		expect(firstResult?.messages).toEqual([
			{ role: "user", content: "Compacted" },
		]);
		const second: MessageWithMetadata[] = [
			...first,
			{ role: "user", content: "c".repeat(3_000) },
		];
		await config.prepareTurn?.(turn(second));
		// the second compaction got the compacted chat plus the new message, not the whole chat again
		const seen = compact.mock.calls[1]?.[0].messages;
		expect(seen?.[0]).toMatchObject({ content: "Compacted" });
		expect(seen).toHaveLength(2);
		// and it estimated that chat through the agent it serves
		expect(prepareApiMessages).toHaveBeenCalled();
	});
});
