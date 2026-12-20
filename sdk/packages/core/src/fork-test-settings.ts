// Fork: for tests only. Runs a test file with the fork's settings file (settings/fix-cline-patches.json in a
// temporary Cline data folder) saying what the tests need. Cline's own tests of behaviour the fork changes use
// FORK_ALL_OFF, so they still test Cline's behaviour.
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll } from "vitest";

export const FORK_ALL_OFF = {
	cache: {
		keepOldReads: false,
		stablePrompt: false,
		keepCompacted: false,
		realTokens: false,
		sendSoon: false,
	},
	agentTeams: false,
};

export function useForkSettings(settings: unknown = FORK_ALL_OFF): void {
	let dir = "";
	let previous: string | undefined;
	beforeAll(() => {
		previous = process.env.CLINE_DATA_DIR;
		dir = mkdtempSync(join(tmpdir(), "fork-settings-"));
		mkdirSync(join(dir, "settings"));
		writeFileSync(
			join(dir, "settings", "fix-cline-patches.json"),
			JSON.stringify(settings),
		);
		process.env.CLINE_DATA_DIR = dir;
	});
	afterAll(() => {
		if (previous === undefined) delete process.env.CLINE_DATA_DIR;
		else process.env.CLINE_DATA_DIR = previous;
		rmSync(dir, { recursive: true, force: true });
	});
}
