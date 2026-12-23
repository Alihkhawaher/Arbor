import { FoldVerticalIcon, LoaderCircleIcon } from "@arbor/view/icons"
import type { ClineCompactionInfo, ClineMessage } from "@shared/ExtensionMessage"
import { cn } from "@/lib/utils"

/** Mirrors the CLI's formatTokenCount (apps/cli/src/tui/utils/compaction-status.ts). */
function formatTokenCount(count: number): string {
	if (count < 1_000) {
		return `${count}`
	}
	if (count < 1_000_000) {
		return `${(count / 1_000).toFixed(1).replace(/\.0$/, "")}k`
	}
	return `${(count / 1_000_000).toFixed(1).replace(/\.0$/, "")}M`
}

function parseCompactionInfo(text: string | undefined): ClineCompactionInfo | undefined {
	if (!text) {
		return undefined
	}
	try {
		const parsed = JSON.parse(text)
		if (parsed && typeof parsed === "object" && typeof parsed.status === "string") {
			return parsed as ClineCompactionInfo
		}
	} catch {
		// Fall through to undefined for malformed payloads.
	}
	return undefined
}

/** Mirrors the CLI's formatCompactionDividerLabel wording for product consistency. */
function formatCompactionLabel(info: ClineCompactionInfo): string {
	// Arbor: overflow recovery, the reason for a skip, and a basic fallback are shown.
	if (info.status === "started") {
		return info.recovery
			? "Context window exceeded: compacting"
			: info.mode === "manual"
				? "Compacting context"
				: "Auto compacting context"
	}
	if (info.status === "failed") {
		return "Compaction failed"
	}
	if (info.status === "cancelled") {
		return "Compaction cancelled"
	}
	if (info.status === "skipped") {
		return info.reason ? `Compaction skipped: ${info.reason}` : "Compaction skipped"
	}
	const parts: string[] = [
		info.recovery
			? "Context compacted after a context window overflow"
			: info.mode === "manual"
				? "Context compacted (manual)"
				: "Context compacted",
	]
	if (info.fallback) {
		parts.push("summary failed, older messages dropped instead")
	}
	if (typeof info.tokensBefore === "number" && typeof info.tokensAfter === "number") {
		parts.push(`${formatTokenCount(info.tokensBefore)} → ${formatTokenCount(info.tokensAfter)} tokens`)
	}
	if (typeof info.messagesBefore === "number" && typeof info.messagesAfter === "number") {
		parts.push(`${info.messagesBefore} → ${info.messagesAfter} messages`)
	}
	return parts.join(" · ")
}

/**
 * Divider row for context compaction progress and results — the webview
 * counterpart of the CLI's CompactionDividerRow. Shows a spinner while a
 * compaction is running; the same message (same ts) is updated in place to
 * its terminal state when it finishes.
 */
export const CompactionRow = ({ message }: { message: ClineMessage }) => {
	const info = parseCompactionInfo(message.text)
	if (!info) {
		// Virtuoso cannot handle zero-height items; render a spacer instead of null.
		return <div aria-hidden className="h-px" />
	}

	const inProgress = info.status === "started"
	const isFailed = info.status === "failed"
	const isMuted = info.status === "skipped" || info.status === "cancelled"

	return (
		<div
			className={cn("flex items-center gap-2 py-1.5 text-description", {
				"text-error": isFailed,
				"opacity-70": isMuted,
			})}>
			{inProgress ? (
				<LoaderCircleIcon className="size-2 shrink-0 animate-spin" />
			) : (
				<FoldVerticalIcon className="size-2 shrink-0" />
			)}
			<span className="min-w-0">
				{formatCompactionLabel(info)}
				{inProgress ? "…" : ""}
			</span>
			<div className="flex-1 min-w-4 border-t border-description/30" />
		</div>
	)
}

export default CompactionRow
