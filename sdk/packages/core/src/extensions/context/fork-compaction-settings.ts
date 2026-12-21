/**
 * Fork: the compaction settings, read the same way in VS Code, the CLI and for subagents and teammates.
 *
 * - mergeForkCompactionSettings: the fork's settings file under the session's own compaction config (the
 *   config wins), so the CLI gets the threshold, target, fallback window and realTokens that VS Code passes.
 * - normalizeCompactionRatio: a ratio as a share (0.9), also when typed as a percent (90); kept to 0.1..0.98.
 * - resolvePreserveRecentTokens: how much of the newest chat the agentic summary keeps word for word. Unset, it
 *   grows with the window (half the target), so the target ratio means something on a large window.
 * - describeCompactionSkip: why a compaction did nothing, in words for the compaction row.
 */
import { type ForkSettings, readForkSettings } from "@cline/shared/storage";
import type { CoreCompactionConfig } from "../../types/config";
import { DEFAULT_PRESERVE_RECENT_TOKENS } from "./compaction-shared";

export const MIN_COMPACTION_RATIO = 0.1;
export const MAX_COMPACTION_RATIO = 0.98;
/** Share of the target the agentic summary keeps word for word when preserveRecentTokens is unset. */
export const PRESERVE_RECENT_TARGET_SHARE = 0.5;

/** A ratio setting as a share in 0.1..0.98, or undefined when unset or not a number above zero. */
export function normalizeCompactionRatio(value: unknown): number | undefined {
	if (typeof value !== "number" || !Number.isFinite(value) || value <= 0) {
		return undefined;
	}
	const share = value > 1 && value <= 100 ? value / 100 : value;
	return Math.min(MAX_COMPACTION_RATIO, Math.max(MIN_COMPACTION_RATIO, share));
}

export function resolvePreserveRecentTokens(
	setting: number | undefined,
	targetTokens: number,
): number {
	const target = Math.max(0, Math.floor(targetTokens));
	if (typeof setting === "number" && Number.isFinite(setting) && setting >= 0) {
		return Math.min(setting, target);
	}
	return Math.min(
		target,
		Math.max(
			DEFAULT_PRESERVE_RECENT_TOKENS,
			Math.floor(target * PRESERVE_RECENT_TARGET_SHARE),
		),
	);
}

/**
 * The session's compaction config over the fork's settings file. Unset fields take the file's value; `enabled`,
 * `strategy` and everything the config sets stay as they are. Undefined stays undefined (compaction off).
 */
export function mergeForkCompactionSettings(
	compaction: CoreCompactionConfig | undefined,
	settings: ForkSettings = readForkSettings(),
): CoreCompactionConfig | undefined {
	if (!compaction) {
		return compaction;
	}
	const merged: CoreCompactionConfig = { ...settings.compaction };
	for (const [key, value] of Object.entries(compaction)) {
		if (value !== undefined) {
			(merged as Record<string, unknown>)[key] = value;
		}
	}
	if (merged.realTokens === undefined) {
		merged.realTokens = settings.switches.realTokens;
	}
	return merged;
}

export type CompactionSkipCause = "too_short" | "nothing_to_fold";

export function describeCompactionSkip(cause: CompactionSkipCause): string {
	return cause === "too_short"
		? "the chat is too short to compact"
		: "nothing older could be dropped: the newest messages alone are over the target";
}
