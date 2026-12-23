import type { ChatEntry, InteractiveCompactionResult } from "../types";

export type CompactionDividerEntry = Extract<ChatEntry, { kind: "compaction" }>;

function formatMessageCount(count: number): string {
	return `${count} ${count === 1 ? "message" : "messages"}`;
}

function asFiniteNumber(value: unknown): number | undefined {
	return typeof value === "number" && Number.isFinite(value)
		? value
		: undefined;
}

/**
 * Extracts a compaction divider entry from a status notice's metadata.
 * "started" notices produce a streaming (in-progress) divider; "completed"
 * notices produce the final divider with counters. Returns undefined for
 * non-compaction notices.
 */
export function parseCompactionNoticeMetadata(
	metadata: Record<string, unknown> | undefined,
): Omit<CompactionDividerEntry, "kind"> | undefined {
	if (
		!metadata ||
		(metadata.phase !== "started" &&
			metadata.phase !== "completed" &&
			metadata.phase !== "skipped")
	) {
		return undefined;
	}
	const kind = metadata.kind ?? metadata.reason;
	// Arbor: overflow recovery gets the divider too; a skip says why; a basic fallback is marked.
	const recovery = kind === "overflow_recovery_compaction";
	if (kind !== "auto_compaction" && kind !== "manual_compaction" && !recovery) {
		return undefined;
	}
	const compactionMode = kind === "manual_compaction" ? "manual" : "auto";
	const extra = {
		...(recovery ? { recovery } : {}),
		...(metadata.phase === "skipped" && typeof metadata.skipReason === "string"
			? { reason: metadata.skipReason }
			: {}),
		...(metadata.fallback === true ? { fallback: true } : {}),
	};
	if (metadata.phase === "started") {
		return { compactionMode, status: "started", ...extra };
	}
	if (metadata.phase === "skipped") {
		return { compactionMode, status: "skipped", ...extra };
	}
	return {
		...extra,
		compactionMode,
		status: "completed",
		tokensBefore: asFiniteNumber(metadata.tokensBefore),
		tokensAfter: asFiniteNumber(metadata.tokensAfter),
		messagesBefore: asFiniteNumber(metadata.messagesBefore),
		messagesAfter: asFiniteNumber(metadata.messagesAfter),
	};
}

export function formatTokenCount(count: number): string {
	if (count < 1_000) {
		return `${count}`;
	}
	if (count < 1_000_000) {
		return `${(count / 1_000).toFixed(1).replace(/\.0$/, "")}k`;
	}
	return `${(count / 1_000_000).toFixed(1).replace(/\.0$/, "")}M`;
}

export function formatCompactionDividerLabel(
	entry: CompactionDividerEntry,
): string {
	// Arbor: overflow recovery, the reason for a skip, and a basic fallback are shown (as in VS Code's CompactionRow).
	if (entry.status === "started") {
		return entry.recovery
			? "Context window exceeded: compacting"
			: entry.compactionMode === "manual"
				? "Compacting messages"
				: "Auto compacting messages";
	}
	if (entry.status === "failed") {
		return "Compaction failed";
	}
	if (entry.status === "cancelled") {
		return "Compaction cancelled";
	}
	if (entry.status === "skipped") {
		return entry.reason
			? `Compaction skipped: ${entry.reason}`
			: "Compaction skipped";
	}
	const parts: string[] = [
		entry.recovery
			? "Context compacted after a context window overflow"
			: entry.compactionMode === "manual"
				? "Context compacted (manual)"
				: entry.compactionMode === "inherited"
					? "Compacted working context carried over"
					: "Context compacted",
	];
	if (entry.fallback) {
		parts.push("summary failed, older messages dropped instead");
	}
	if (
		typeof entry.tokensBefore === "number" &&
		typeof entry.tokensAfter === "number"
	) {
		parts.push(
			`${formatTokenCount(entry.tokensBefore)} → ${formatTokenCount(entry.tokensAfter)} tokens`,
		);
	}
	if (
		typeof entry.messagesBefore === "number" &&
		typeof entry.messagesAfter === "number"
	) {
		parts.push(`${entry.messagesBefore} → ${entry.messagesAfter} messages`);
	}
	return parts.join(" · ");
}

export function formatCompactionStatus(
	result: InteractiveCompactionResult,
): string {
	if (result.messagesBefore === 0) {
		return "No messages to compact.";
	}
	if (!result.compacted) {
		return "No compaction needed.";
	}
	if (typeof result.workingContextMessagesAfter === "number") {
		return `Compacted working context to ${formatMessageCount(result.workingContextMessagesAfter)}; saved history remains ${formatMessageCount(result.messagesAfter)}.`;
	}
	if (result.messagesBefore === result.messagesAfter) {
		return `Compacted context; message count stayed at ${formatMessageCount(result.messagesAfter)}.`;
	}
	return `Compacted ${formatMessageCount(result.messagesBefore)} to ${formatMessageCount(result.messagesAfter)}.`;
}
