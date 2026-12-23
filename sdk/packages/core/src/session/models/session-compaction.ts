import { createHash } from "node:crypto";
import {
	formatDisplayUserInput,
	type MessageWithMetadata,
} from "@cline/shared";
import { z } from "zod";

function isMessageWithMetadata(value: unknown): value is MessageWithMetadata {
	if (!value || typeof value !== "object" || Array.isArray(value)) {
		return false;
	}
	const candidate = value as Partial<MessageWithMetadata>;
	if (candidate.role !== "user" && candidate.role !== "assistant") {
		return false;
	}
	return (
		typeof candidate.content === "string" || Array.isArray(candidate.content)
	);
}

const MessageWithMetadataSchema = z.custom<MessageWithMetadata>(
	isMessageWithMetadata,
);

export const SessionCompactionStateSchema = z.object({
	version: z.literal(1),
	updated_at: z.string().datetime(),
	conversation_id: z.string().min(1).optional(),
	source_message_count: z.number().int().nonnegative(),
	source_prefix_hash: z.string().min(1).optional(),
	source_last_message_key: z.string().min(1).optional(),
	messages: z.array(MessageWithMetadataSchema),
	system_prompt: z.string().optional(),
});

export type SessionCompactionState = z.infer<
	typeof SessionCompactionStateSchema
>;

function canonicalSourceMessages(
	messages: readonly MessageWithMetadata[],
): MessageWithMetadata[] {
	return messages.filter((message) => message.metadata?.displayOnly !== true);
}

function cloneMessages(
	messages: readonly MessageWithMetadata[],
): MessageWithMetadata[] {
	return JSON.parse(JSON.stringify(messages)) as MessageWithMetadata[];
}

function normalizeMessageForSourceHash(
	message: MessageWithMetadata,
): MessageWithMetadata {
	if (message.role !== "user") {
		return message;
	}
	if (typeof message.content === "string") {
		return {
			...message,
			content: formatDisplayUserInput(message.content),
		};
	}
	return {
		...message,
		content: message.content.map((part) =>
			part.type === "text"
				? { ...part, text: formatDisplayUserInput(part.text) }
				: part,
		),
	};
}

function assertBoundaryRole(role: MessageWithMetadata["role"]): void {
	if (role.includes(":")) {
		throw new TypeError(
			"Message role cannot contain ':' in compaction boundary keys",
		);
	}
}

// Hash the persisted message shape in a fixed top-level field order. Nested
// objects keep their persisted JSON order because transcript writes are append-only.
//
// `id` and `ts` are deliberately NOT hashed: they are transport identity that
// the message codec regenerates on every wire/storage round-trip (a store's
// just-appended user turn has no id/ts yet, and consolidated parallel tool
// results are re-split with freshly minted ids on resume). Hashing them made
// projection fail for semantically identical prefixes, so persistence was
// silently rejected every turn. The fingerprint covers what was said — role,
// content, and durable metadata — not the envelope.
function sourceMessageHashInput(message: MessageWithMetadata): unknown[] {
	const normalized = normalizeMessageForSourceHash(message);
	assertBoundaryRole(normalized.role);
	return [
		["role", normalized.role],
		["content", normalized.content],
		["agent", normalized.agent ?? null],
		["sessionId", normalized.sessionId ?? null],
		["metadata", normalized.metadata ?? null],
		["modelInfo", normalized.modelInfo ?? null],
		["metrics", normalized.metrics ?? null],
	];
}

function messageBoundaryKey(message: MessageWithMetadata | undefined): string {
	if (!message) {
		return "";
	}
	const normalized = normalizeMessageForSourceHash(message);
	if (typeof normalized.id === "string" && normalized.id.trim()) {
		return `id:${normalized.id.trim()}`;
	}
	assertBoundaryRole(normalized.role);
	if (typeof normalized.ts === "number" && Number.isFinite(normalized.ts)) {
		return `ts:${normalized.role}:${normalized.ts}`;
	}
	return `content:${normalized.role}:${JSON.stringify(normalized.content)}`;
}

// These anchors are persisted in session sidecars. Changing the format is safe
// for saved transcripts, but invalidates existing compaction sidecars.
function sourcePrefixHash(
	messages: readonly MessageWithMetadata[],
	count = messages.length,
): string {
	const hash = createHash("sha256");
	// v2: dropped volatile id/ts from the per-message hash input. Sidecars
	// written with v1 fail projection once and are replaced by the next
	// compaction (the stale-write guard permits replacing unprojectable state).
	hash.update("cline-session-compaction-source-v2\n");
	hash.update(`${count}\n`);
	for (const message of messages.slice(0, count)) {
		hash.update(JSON.stringify(sourceMessageHashInput(message)));
		hash.update("\n");
	}
	return `sha256:${hash.digest("hex")}`;
}

export function createSessionCompactionState(input: {
	sourceMessages: readonly MessageWithMetadata[];
	compactedMessages: readonly MessageWithMetadata[];
	conversationId?: string;
	systemPrompt?: string;
	updatedAt?: string;
}): SessionCompactionState {
	const sourceMessages = canonicalSourceMessages(input.sourceMessages);
	const lastSourceMessage = sourceMessages.at(-1);
	const sourceLastMessageKey = messageBoundaryKey(lastSourceMessage);
	return SessionCompactionStateSchema.parse({
		version: 1,
		updated_at: input.updatedAt ?? new Date().toISOString(),
		...(input.conversationId?.trim()
			? { conversation_id: input.conversationId.trim() }
			: {}),
		source_message_count: sourceMessages.length,
		source_prefix_hash: sourcePrefixHash(sourceMessages),
		...(sourceLastMessageKey
			? { source_last_message_key: sourceLastMessageKey }
			: {}),
		messages: cloneMessages(input.compactedMessages),
		...(input.systemPrompt !== undefined
			? { system_prompt: input.systemPrompt }
			: {}),
	});
}

export function projectSessionCompactionState(
	state: SessionCompactionState,
	sourceMessages: readonly MessageWithMetadata[],
): MessageWithMetadata[] | undefined {
	sourceMessages = canonicalSourceMessages(sourceMessages);
	const hasEnoughSourceMessages =
		state.source_message_count <= sourceMessages.length;
	if (!hasEnoughSourceMessages) {
		return undefined;
	}

	const hasMatchingSourcePrefix =
		!!state.source_prefix_hash &&
		sourcePrefixHash(sourceMessages, state.source_message_count) ===
			state.source_prefix_hash;
	const boundary = sourceMessages[state.source_message_count - 1];
	const hasMatchingLegacyBoundary =
		!state.source_prefix_hash &&
		state.source_message_count > 0 &&
		!!state.source_last_message_key &&
		messageBoundaryKey(boundary) === state.source_last_message_key;
	const canProjectState = hasMatchingSourcePrefix || hasMatchingLegacyBoundary;
	if (!canProjectState) {
		return undefined;
	}

	return [
		...cloneMessages(state.messages),
		...cloneMessages(sourceMessages.slice(state.source_message_count)),
	];
}

/**
 * Arbor (keepCompacted): the compacted copy of a chat, made to fit a new session that starts from the first part of
 * that chat. Editing a message and sending it again, or restoring a checkpoint, starts a new session from the full
 * history without the copy, so everything ever sent went to the model again.
 *
 * A copy is a summary followed by the newest messages word for word, and Cline often compacts right after a message
 * is sent, so the edited message is usually among those newest messages. The copy is then cut just before it, but
 * only when its tail is, message by message, the old chat's. Undefined when it can't be made to fit (the edited
 * message is inside the summary, or the copy doesn't belong to the old chat): the full history goes, as before.
 */
export function fitSessionCompactionState(input: {
	state: SessionCompactionState;
	/** The old session's messages, which the copy was made from. */
	previousMessages: readonly MessageWithMetadata[];
	/** The new session's messages: the first part of the old ones. */
	newMessages: readonly MessageWithMetadata[];
	conversationId?: string;
}): SessionCompactionState | undefined {
	const { state } = input;
	const was = canonicalSourceMessages(input.previousMessages);
	const now = canonicalSourceMessages(input.newMessages);
	const count = now.length;
	const over = state.source_message_count - count;
	if (over <= 0) {
		return state;
	}
	const at = state.messages.length - over;
	const same = (
		a: MessageWithMetadata | undefined,
		b: MessageWithMetadata | undefined,
	): boolean =>
		!!a &&
		!!b &&
		a.role === b.role &&
		((typeof a.id === "string" && !!a.id && a.id === b.id) ||
			JSON.stringify(a.content) === JSON.stringify(b.content));
	if (
		at < 1 ||
		!projectSessionCompactionState(state, was) ||
		!same(now[count - 1], was[count - 1])
	) {
		return undefined;
	}
	for (let j = 0; j < over; j++) {
		if (!same(state.messages[at + j], was[count + j])) {
			return undefined;
		}
	}
	return createSessionCompactionState({
		sourceMessages: now,
		compactedMessages: state.messages.slice(0, at),
		conversationId: input.conversationId,
		systemPrompt: state.system_prompt,
	});
}

export function parseSessionCompactionState(
	value: unknown,
): SessionCompactionState | undefined {
	const parsed = SessionCompactionStateSchema.safeParse(value);
	return parsed.success ? parsed.data : undefined;
}
