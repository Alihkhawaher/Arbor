import { mkdtempSync, rmSync, utimesSync, writeFileSync } from "node:fs";
import { mkdir } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
	isForkSwitchOn,
	parseForkSettings,
	readForkSettings,
	resolveForkSettingsPath,
} from "./fork-settings";

describe("parseForkSettings", () => {
	it("has every fix on, and agent teams off, when the file says nothing", () => {
		for (const data of [undefined, null, [], "x", {}]) {
			const settings = parseForkSettings(data);
			expect(Object.values(settings.switches).every(Boolean)).toBe(true);
			expect(settings.agentTeams).toBe(false);
			expect(settings.compaction).toEqual({});
		}
	});

	it("turns off only what the file says false", () => {
		const settings = parseForkSettings({
			cache: { keepOldReads: false, sendSoon: 0, stablePrompt: true },
			agentTeams: false,
		});
		expect(settings.switches).toEqual({
			keepOldReads: false,
			stablePrompt: true,
			keepCompacted: true,
			realTokens: true,
			sendSoon: true,
		});
		expect(settings.agentTeams).toBe(false);
		expect(parseForkSettings({ agentTeams: true }).agentTeams).toBe(true);
	});

	it("keeps the compaction numbers that are finite and above zero", () => {
		expect(
			parseForkSettings({
				compaction: {
					thresholdRatio: 0.8,
					targetRatio: 0,
					fallbackWindow: 131072,
					manualTargetRatio: "0.5",
					preserveRecentTokens: Number.NaN,
					other: 1,
				},
			}).compaction,
		).toEqual({ thresholdRatio: 0.8, fallbackWindow: 131072 });
	});
});

describe("readForkSettings", () => {
	let dir: string;
	let previous: string | undefined;
	beforeEach(() => {
		dir = mkdtempSync(join(tmpdir(), "fork-settings-"));
		previous = process.env.CLINE_DATA_DIR;
		process.env.CLINE_DATA_DIR = dir;
	});
	afterEach(() => {
		if (previous === undefined) delete process.env.CLINE_DATA_DIR;
		else process.env.CLINE_DATA_DIR = previous;
		rmSync(dir, { recursive: true, force: true });
	});

	it("reads the file again when it changes", async () => {
		const file = resolveForkSettingsPath();
		expect(file).toBe(join(dir, "settings", "fix-cline-patches.json"));
		expect(isForkSwitchOn("keepOldReads")).toBe(true);
		await mkdir(dirname(file), { recursive: true });
		writeFileSync(file, '\uFEFF{"cache":{"keepOldReads":false}}');
		utimesSync(file, 1_000, 1_000);
		expect(isForkSwitchOn("keepOldReads")).toBe(false);
		writeFileSync(file, "{not json");
		utimesSync(file, 2_000, 2_000);
		expect(readForkSettings().switches.keepOldReads).toBe(true);
	});
});
