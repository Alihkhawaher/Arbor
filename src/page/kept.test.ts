import { afterAll, beforeAll, expect, test } from "bun:test";
import type { Program } from "../api";
import { draftOf, isKept, keepDraft, ROOM } from "./kept";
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

test("each key is given at once: a window that is closed doesn't wait", async () => {
	for (const text of ["N", "No", "Not"]) {
		type(text);
		expect(given.at(-1)).toBe(`From before + ${text}`);
	}
	expect(given).toHaveLength(3);
	await pause(500);
	expect(given).toHaveLength(3);
	expect(draftOf("b").text).toBe("From before");
});

/** More than is given at every key. */
const long = "x".repeat(20_000);

test("of a long text what follows soon goes together", async () => {
	given.length = 0;
	for (const end of ["1", "2", "3"]) type(long + end);
	expect(given).toEqual([`From before + ${long}1`]);
	await pause(500);
	expect(given).toEqual([`From before + ${long}1`, `From before + ${long}3`]);
});

test("the last of it is given when the page goes before its time, and only once", async () => {
	for (const what of ["visibilitychange", "pagehide"]) {
		await pause(450);
		type(`${long} ${what} 1`);
		type(`${long} ${what} 2`);
		const times = given.length;
		expect(given.at(-1)!.endsWith(`${what} 1`)).toBe(true);
		leaves.get(what)!();
		expect(given.at(-1)!.endsWith(`${what} 2`)).toBe(true);
		await pause(450);
		leaves.get(what)!();
		expect(given).toHaveLength(times + 1);
	}
});

test("a message that is too long isn't kept, and takes no other with it", async () => {
	keepDraft("c", { text: "Of another session", files: [] });
	await pause(450);
	type("x".repeat(ROOM + 1));
	expect(given.at(-1)).toBe("From before + Of another session");
	expect(["a", "b", "c"].map(isKept)).toEqual([false, true, true]);
	expect(draftOf("a").text.length).toBe(ROOM + 1);
	// Nor does one that would fit by itself push out the shorter ones.
	await pause(450);
	type("x".repeat(ROOM - 20));
	expect(given.at(-1)).toBe("From before + Of another session");
	expect(isKept("a")).toBe(false);
	type("Short");
	expect(given.at(-1)).toBe("From before + Of another session + Short");
	expect(isKept("a")).toBe(true);
});
