import { afterAll, beforeAll, expect, test } from "bun:test";
import type { Program } from "../api";
import { draftOf, keepDraft } from "./kept";
import { begin } from "./program";

/** What VS Code was given of the message, one after the other. */
const given: string[] = [];
const leaves = new Map<string, () => void>();
const before = globalThis.addEventListener;
const pause = (ms: number) => new Promise((done) => setTimeout(done, ms));
const type = (text: string) => keepDraft("a", { text, files: [] });

beforeAll(async () => {
	globalThis.addEventListener = ((what: string, hear: () => void) => void leaves.set(what, hear)) as typeof before;
	await begin({
		listen: () => () => {},
		backend: { sessions: async () => [] },
		shell: {
			begin: async () => ({ where: "vscode", version: "", place: { page: "chat", session: "a" }, kept: { drafts: { b: { text: "From before", files: [] } } }, folders: [] }),
			keep: async (state: { drafts: Record<string, { text: string }> }) => void given.push(Object.values(state.drafts).map(({ text }) => text).join(" + ")),
		},
	} as unknown as Program);
});
afterAll(() => void (globalThis.addEventListener = before));

test("what is typed is given at once, and what follows soon after goes together", async () => {
	type("N");
	expect(given).toEqual(["From before + N"]);
	type("No");
	type("Not");
	expect(given).toHaveLength(1);
	await pause(500);
	expect(given).toEqual(["From before + N", "From before + Not"]);
	expect(draftOf("b").text).toBe("From before");
	// After a rest the next one doesn't wait either.
	await pause(400);
	type("Not s");
	expect(given.at(-1)).toBe("From before + Not s");
});

test("the last of it is given when the page goes before its time, and only once", async () => {
	for (const what of ["visibilitychange", "pagehide"]) {
		await pause(450);
		type(`${what} 1`);
		type(`${what} 2`);
		const times = given.length;
		expect(given.at(-1)).toBe(`From before + ${what} 1`);
		leaves.get(what)!();
		expect(given.at(-1)).toBe(`From before + ${what} 2`);
		await pause(450);
		leaves.get(what)!();
		expect(given).toHaveLength(times + 1);
	}
});
