import { expect, test } from "bun:test";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { tempFolder } from "../testing";
import { oldFolder } from "./old";

/** A made-up home with these files. */
function homeWith(...files: string[]) {
	const home = tempFolder();
	for (const file of files) {
		mkdirSync(join(home, file, ".."), { recursive: true });
		writeFileSync(join(home, file), "{}");
	}
	return home;
}
const oldIn = (home: string, hadArbor?: boolean) => oldFolder(home, hadArbor)?.slice(home.length + 1);
const CLINE = [".cline/data/sessions/a/a.json", ".cline/data/settings/providers.json", ".cline/data/globalState.json"];
const OLDEST = [...CLINE, ".cline/data/arbor/projects.json"];

test("the older Arbor's folder is its own only with real data in it", () => {
	for (const file of ["sessions/a/a.json", "settings/providers.json", "arbor/projects.json"]) {
		expect(oldIn(homeWith(`.arbor/data/${file}`, ...OLDEST))).toBe(".arbor");
	}
	// What a first start leaves that was called off, and what this Arbor has there itself.
	const called = homeWith(".arbor/data/logs/x.log", ".arbor/data/cache/x", ".arbor/connect/mcp.json", ".arbor/skills/x/SKILL.md");
	mkdirSync(join(called, ".arbor/data/sessions"));
	expect(oldIn(called)).toBeUndefined();
	expect(oldIn(homeWith(".arbor/data/logs/x.log", ...OLDEST))).toBe(".cline");
});

test("Cline's folder is the older Arbor's only by a sign that Cline never makes", () => {
	expect(oldIn(homeWith())).toBeUndefined();
	expect(oldIn(homeWith(...OLDEST))).toBe(".cline");
	expect(oldIn(homeWith(...CLINE))).toBeUndefined();
	expect(oldIn(homeWith(...CLINE), true)).toBe(".cline");
	expect(oldIn(homeWith(), true)).toBeUndefined();
});

test("the older Arbor's folder is the one that was found first, whatever comes into being", () => {
	const home = homeWith(".arbor/data/sessions/a/a.json", ...OLDEST);
	const file = join(home, ".arbor", "moved.json");
	writeFileSync(file, JSON.stringify({ from: join(home, ".cline"), finished: true }));
	expect(oldIn(home)).toBe(".cline");
	for (const other of ["{", "null", '{"finished":true}', '{"from":7}']) {
		writeFileSync(file, other);
		expect(oldIn(home)).toBe(".arbor");
	}
});
