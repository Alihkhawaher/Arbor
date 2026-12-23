/**
 * Fork: the fork's own settings, in `~/.arbor/data/settings/fix-cline-patches.json`.
 *
 * It has the name and form of the file fix-cline-model (the tool that patches the official Cline) writes in Cline's
 * folder; the first start copies that one. Every fix is on unless the file says false. The file is read again whenever it changes, so a switch
 * takes effect from the next request.
 *
 * {
 *   "cache": { "keepOldReads": true, "stablePrompt": true, "keepCompacted": true, "realTokens": true, "sendSoon": true },
 *   "compaction": { "thresholdRatio": 0.9, "targetRatio": 0.7, "preserveRecentTokens": 20000,
 *                   "manualTargetRatio": 0.5, "fallbackWindow": 131072 },
 *   "agentTeams": true
 * }
 * Agent teams are off unless "agentTeams" is true.
 */

import { readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { resolveClineDataDir } from "./paths";

export const FORK_SETTINGS_FILE_NAME = "fix-cline-patches.json";
/** The user's own system prompt (fix-cline-model's System prompt tab writes it), in the same settings folder. */
export const FORK_SYSTEM_PROMPT_FILE_NAME = "fix-cline-system-prompt.md";

/**
 * The fixes that keep the model server's prompt cache, and the others with a switch:
 * - keepOldReads: old file reads stay as they were (Cline rewrites them to "[outdated ...]" far back in the chat).
 * - stablePrompt: the same system prompt and tools every day and in plan and act; the date and mode go on each
 *   user message.
 * - keepCompacted: the compacted chat goes on when a message is edited or a checkpoint is restored.
 * - realTokens: compact by the server's real token count.
 * - sendSoon: a message typed while Cline works goes in at its next step, not when the whole turn is done.
 */
export type ForkSwitch =
	| "keepOldReads"
	| "stablePrompt"
	| "keepCompacted"
	| "realTokens"
	| "sendSoon";

export const FORK_SWITCHES: readonly ForkSwitch[] = [
	"keepOldReads",
	"stablePrompt",
	"keepCompacted",
	"realTokens",
	"sendSoon",
];

/** The compaction settings; unset is Cline's own (see CoreCompactionConfig). */
export interface ForkCompactionSettings {
	thresholdRatio?: number;
	targetRatio?: number;
	preserveRecentTokens?: number;
	manualTargetRatio?: number;
	fallbackWindow?: number;
}

const COMPACTION_KEYS: readonly (keyof ForkCompactionSettings)[] = [
	"thresholdRatio",
	"targetRatio",
	"preserveRecentTokens",
	"manualTargetRatio",
	"fallbackWindow",
];

export interface ForkSettings {
	switches: Record<ForkSwitch, boolean>;
	compaction: ForkCompactionSettings;
	agentTeams: boolean;
}

export function resolveForkSettingsPath(): string {
	return join(resolveClineDataDir(), "settings", FORK_SETTINGS_FILE_NAME);
}

/**
 * The settings as the file gives them: every switch on unless it says false. Agent teams (Cline's team_* tools) are off
 * unless it says "agentTeams": true: Arbor's start_session and send_to_session do that work, and the tools cost
 * context on every request.
 */
export function parseForkSettings(data: unknown): ForkSettings {
	const root =
		data && typeof data === "object" && !Array.isArray(data)
			? (data as Record<string, unknown>)
			: {};
	const cache =
		root.cache && typeof root.cache === "object"
			? (root.cache as Record<string, unknown>)
			: {};
	const switches = Object.fromEntries(
		FORK_SWITCHES.map((key) => [key, cache[key] !== false]),
	) as Record<ForkSwitch, boolean>;
	const compaction: ForkCompactionSettings = {};
	const raw =
		root.compaction && typeof root.compaction === "object"
			? (root.compaction as Record<string, unknown>)
			: {};
	for (const key of COMPACTION_KEYS) {
		const value = raw[key];
		if (typeof value === "number" && Number.isFinite(value) && value > 0) {
			compaction[key] = value;
		}
	}
	return { switches, compaction, agentTeams: root.agentTeams === true };
}

let cached:
	| { path: string; mtimeMs: number; settings: ForkSettings }
	| undefined;

/** The settings now. The file is read again only when it has changed. */
export function readForkSettings(): ForkSettings {
	const path = resolveForkSettingsPath();
	let mtimeMs = 0;
	try {
		mtimeMs = statSync(path).mtimeMs;
	} catch {
		// no file: everything on
	}
	if (cached && cached.path === path && cached.mtimeMs === mtimeMs) {
		return cached.settings;
	}
	let data: unknown = {};
	if (mtimeMs) {
		try {
			data = JSON.parse(
				readFileSync(path, "utf8").replace(/^\uFEFF/, ""),
			) as unknown;
		} catch {
			data = {};
		}
	}
	const settings = parseForkSettings(data);
	cached = { path, mtimeMs, settings };
	return settings;
}

let cachedPrompt:
	| { path: string; mtimeMs: number; text: string | undefined }
	| undefined;

/** The user's own system prompt, or undefined when its file is missing or empty. Read again when it changes. */
export function readForkSystemPrompt(): string | undefined {
	const path = join(
		resolveClineDataDir(),
		"settings",
		FORK_SYSTEM_PROMPT_FILE_NAME,
	);
	let mtimeMs = 0;
	try {
		mtimeMs = statSync(path).mtimeMs;
	} catch {
		// no file
	}
	if (
		cachedPrompt &&
		cachedPrompt.path === path &&
		cachedPrompt.mtimeMs === mtimeMs
	) {
		return cachedPrompt.text;
	}
	let text: string | undefined;
	if (mtimeMs) {
		try {
			const raw = readFileSync(path, "utf8")
				.replace(/^\uFEFF/, "")
				.replace(/\r\n/g, "\n");
			text = raw.trim() ? raw : undefined;
		} catch {
			text = undefined;
		}
	}
	cachedPrompt = { path, mtimeMs, text };
	return text;
}

/** Whether a fix is on (it is unless the settings file says false). */
export function isForkSwitchOn(key: ForkSwitch): boolean {
	return readForkSettings().switches[key];
}
