// Fork (keepCompacted): fitSessionCompactionState makes a chat's compacted copy fit a new session that starts
// from the first part of that chat.
import type { MessageWithMetadata } from "@cline/shared";
import { describe, expect, it } from "vitest";
import {
	createSessionCompactionState,
	fitSessionCompactionState,
	projectSessionCompactionState,
} from "./session-compaction";

const chat: MessageWithMetadata[] = [
	{ role: "user", content: "task" },
	{ role: "assistant", content: "one" },
	{ role: "user", content: "more" },
	{ role: "assistant", content: "two" },
	{ role: "user", content: "the message that is edited" },
	{ role: "assistant", content: "three" },
];
const summary: MessageWithMetadata = {
	role: "user",
	content: "Summary of the chat so far",
};
// Cline compacted after message 4: a summary, then the two newest messages word for word.
const compacted = createSessionCompactionState({
	sourceMessages: chat,
	compactedMessages: [summary, chat[4], chat[5]] as MessageWithMetadata[],
	conversationId: "old",
	systemPrompt: "system",
});

describe("fitSessionCompactionState", () => {
	it("cuts the copy just before the edited message", () => {
		const now = chat.slice(0, 4);
		const fitted = fitSessionCompactionState({
			state: compacted,
			previousMessages: chat,
			newMessages: now,
			conversationId: "new",
		});
		expect(fitted?.messages).toEqual([summary]);
		expect(fitted?.source_message_count).toBe(4);
		expect(fitted?.conversation_id).toBe("new");
		expect(fitted?.system_prompt).toBe("system");
		// Cline's own check takes it, and the edited message goes after the summary
		const next = [...now, { role: "user" as const, content: "edited" }];
		expect(projectSessionCompactionState(fitted!, next)).toEqual([
			summary,
			next[4],
		]);
	});

	it("gives nothing when the edited message is inside the summary", () => {
		expect(
			fitSessionCompactionState({
				state: compacted,
				previousMessages: chat,
				newMessages: chat.slice(0, 2),
			}),
		).toBeUndefined();
	});

	it("gives nothing when the copy is not the old chat's", () => {
		const other = chat.map((m, i) =>
			i === 1 ? { ...m, content: "something else" } : m,
		);
		expect(
			fitSessionCompactionState({
				state: compacted,
				previousMessages: other,
				newMessages: other.slice(0, 4),
			}),
		).toBeUndefined();
	});

	it("gives nothing when the new session is not the start of the old chat", () => {
		expect(
			fitSessionCompactionState({
				state: compacted,
				previousMessages: chat,
				newMessages: [...chat.slice(0, 3), { role: "assistant", content: "x" }],
			}),
		).toBeUndefined();
	});

	it("keeps the copy as it is when the new session has every message it covers", () => {
		expect(
			fitSessionCompactionState({
				state: compacted,
				previousMessages: chat,
				newMessages: chat,
			}),
		).toBe(compacted);
	});
});
