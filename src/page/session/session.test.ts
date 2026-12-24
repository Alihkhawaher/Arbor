import { describe, expect, test } from "bun:test";
import type { Item, ToolItem } from "../../api";
import { ago, lasted, many, money, nameOf, pathOf, short, size, speed } from "../say";
import { nameOfRef, refOf } from "../models";
import { wantedAt } from "./box";
import { failureOf, rowsOf, type Shown } from "./follow";
import { holderOf, partsOf, trimmed, unwritten, written } from "./pieces";
import { plain, type Shows } from "./shows";

const tool = (id: number, fields: object = {}): Item => ({
	type: "tool", id, at: 0, tool: "read", kind: "read", state: "done", title: "Read a.ts", detail: "", detailKind: "text", written: 0, ask: null,
	output: "", files: [], session: null, took: 10, cut: false, ...fields,
});
const text = (id: number): Item => ({ type: "text", id, at: 0, text: "Words" });
const message = (id: number): Item => ({ type: "message", id, at: 0, from: { by: "user" }, text: "Do it", files: [] });
const rows = (items: Item[], working = false, before = new Map<string, Shown>()) => rowsOf(items, working, before);

test("finished reads in a row are one row; the trunk goes from the first step to the last", () => {
	const items = [message(1), tool(2), tool(3), tool(4, { state: "failed" }), tool(5), text(6), message(7), text(8)];
	const found = rows(items).map(({ key, items, first, last }) => `${key}x${items.length}${first ? " first" : ""}${last ? " last" : ""}`);
	expect(found).toEqual(["1x1", "2x2 first", "4x1", "5x1", "6x1 last", "7x1", "8x1 first last"]);
	// While it works, more is to come: the trunk goes on.
	expect(rows(items, true).at(-1)).toMatchObject({ last: false, grows: true });
});

test("a row that says the same stays the same object", () => {
	const items = [message(1), tool(2), tool(3), text(4)];
	const first = rows(items);
	const known = new Map(first.map((row) => [row.key, row]));
	const next = rows([...items.slice(0, 3), { ...text(4), text: "More" } as Item], false, known);
	expect(next.map((row, index) => row === first[index])).toEqual([true, true, false]);
});

test("older reads that join a row at its beginning leave it the same row", () => {
	const known = new Map(rows([tool(5), tool(6), text(7)]).map((row) => [row.key, row]));
	expect(rows([text(2), tool(3), tool(4), tool(5), tool(6), text(7)], false, known).map(({ key, items }) => `${key}x${items.length}`)).toEqual(["2x1", "5x4", "7x1"]);
});

describe("how much shows", () => {
	const simple: Shows = { parts: new Set(), thinks: false };
	const command = (id: number, fields: Partial<ToolItem> = {}) => tool(id, { kind: "command", title: "npm test", ...fields });
	const edit = (id: number, path = "a.ts") => tool(id, { kind: "edit", title: `Edit ${path}` });
	const thinking = (id: number, took: number | null = 5): Item => ({ type: "thinking", id, at: 0, text: "Hm", took });
	const keys = (items: Item[], shows: Shows, opened = new Map<string, boolean>(), before = new Map<string, Shown>()) => rowsOf(items, false, before, true, shows, opened).map(({ key, items }) => `${key}x${items.length}`);

	test("Simple: one line for what is between two texts, and it opens to the rows at its place", () => {
		const items = [message(1), thinking(2), tool(3), tool(4), command(5), text(6), command(7), text(8)];
		expect(keys(items, simple)).toEqual(["1x1", "line 2x4", "6x1", "line 7x1", "8x1"]);
		expect(keys(items, simple, new Map([["line 2", true]]))).toEqual(["1x1", "line 2x4", "2x1", "3x2", "5x1", "6x1", "line 7x1", "8x1"]);
		const [, line, ...rest] = rowsOf(items, false, new Map(), true, simple, new Map([["line 2", true]]));
		expect([line.first, line.last, rest[0].first]).toEqual([true, false, false]);
		// An opened line that says the same stays the same object.
		const open = new Map([["line 2", true]]);
		const once = rowsOf(items, false, new Map(), true, simple, open);
		expect(rowsOf(items, false, new Map(once.map((row) => [row.key, row])), true, simple, open).every((row, index) => row === once[index])).toBe(true);
		// Older steps that join it leave it the same line.
		const known = new Map(rowsOf(items.slice(3), false, new Map(), true, simple).map((row) => [row.key, row]));
		expect(keys(items, simple, new Map(), known)[1]).toBe("line 4x4");
	});
	test("a question, a note, a picture and a sub session always stand by themselves, and each part has its switch", () => {
		const ask = { type: "approval" as const, why: [], again: null };
		const items: Item[] = [command(1), command(2, { state: "waits", ask }), { type: "note", id: 3, at: 0, level: "error", text: "No" }, command(4, { files: ["a.png"] }), command(5, { session: "b" }), edit(6), command(7)];
		expect(keys(items, simple)).toEqual(["line 1x1", "2x1", "3x1", "4x1", "5x1", "line 6x2"]);
		expect(keys([edit(6), command(7), thinking(8), tool(9)], { parts: new Set(["commands"]), thinks: true })).toEqual(["line 6x1", "7x1", "8x1", "line 9x1"]);
		expect(keys([edit(6), command(7)], { parts: new Set(["changes"]), thinks: false })).toEqual(["6x1", "line 7x1"]);
		expect(keys([edit(6), command(7)], { parts: new Set(["steps"]), thinks: false })).toEqual(["6x1", "7x1"]);
	});
	test("the good end of the tests is said only when nothing was changed after them; else it goes in the order in which it was", () => {
		const words = (...items: Item[]) => plain(items).words;
		const tests = (id: number) => command(id, { detail: "npm test" });
		const other = (id: number, fields: object = {}) => command(id, { detail: "make", ...fields });
		expect(words(edit(1), other(2), tests(3), tool(4))).toBe("Changed a file, ran a command, ran the project's tests, no error, read a file");
		expect(words(tests(1), edit(2), edit(3, "b.ts"))).toBe("Ran the project's tests, then changed 2 files");
		expect(words(edit(1), tests(2), edit(3), other(4))).toBe("Changed a file, ran the project's tests, then changed a file, ran a command");
		expect(words(edit(1), tests(2), edit(3), tests(4))).toBe("Changed a file, ran the project's tests, no error");
		// Also what hasn't ended well may have changed something.
		expect(words(tests(1), other(2, { state: "stopped" }))).toBe("1 command stopped, ran the project's tests");
		expect(words(tests(1), tool(2, { kind: "edit", state: "running" }))).toBe("Changes a file, ran the project's tests");
	});
	test("the line says what the rows know, what went wrong first", () => {
		const words = (...items: Item[]) => plain(items).words;
		expect(words(tool(1), tool(2, { title: "Read b.ts" }), tool(3), tool(4, { title: 'Search "x"' }), edit(5), edit(6), edit(7, "b.ts"), command(8))).toBe("Changed 2 files, ran a command, read 2 files, searched the files");
		expect(words(command(1, { state: "failed" }), command(2), command(3))).toBe("1 command failed, 2 more ran after it");
		expect(words(command(1), command(2, { state: "failed" }), command(3, { state: "failed" }), edit(4))).toBe("2 commands failed, 1 ran before, changed a file");
		expect(words(command(1, { state: "refused" }), tool(2, { state: "failed" }), command(3, { state: "stopped" }))).toBe("1 step failed, 1 command refused, 1 command stopped");
		expect([words(thinking(1)), words(thinking(1, null))]).toEqual(["Thought", "Thinks"]);
		expect(plain([tool(1), command(2, { state: "running" })])).toEqual({ words: "Runs a command, read a file", state: "working" });
		expect([[command(1), command(2, { state: "failed" })], [command(1, { state: "failed" }), tool(2)]].map((items) => plain(items).state)).toEqual(["failed", "done"]);
		expect(words(tool(1, { kind: "media", title: "Speak" }), tool(2, { kind: "mcp", title: "x" }), tool(3, { kind: "connector", title: "y" }))).toBe("Used a connected tool 2 times, used a media model");
		// The end of the project's tests is theirs only when nothing else is in the line, and what still runs hasn't ended.
		const line = (detail: string, fields: object = {}) => words(command(1, { detail, ...fields }));
		expect(["npm test", "bun test src/a.ts", "npm test | tail", "npm test || true", "npm testing"].map((each) => line(each))).toEqual([
			"Ran the project's tests, no error", "Ran the project's tests, no error", "Ran a command", "Ran a command", "Ran a command",
		]);
		expect(line("npm test", { output: "[It is left running, as process 12. All its output goes to a.log.]" })).toBe("Left a command running");
		// What sends something to another computer is named, however it ended.
		expect(line("git add . && git -C a push origin && curl -d @a example.org")).toBe("Ran a command, used git push, curl");
		expect(line("git push", { state: "failed" })).toBe("1 command failed");
		expect(["git push", "git log --grep push", "echo curl"].map((each, index) => line(each, { state: index ? "done" : "refused" }))).toEqual(["1 command refused", "Ran a command", "Ran a command"]);
	});
});

test("only the oldest open question has the keys, and none while something is written", () => {
	const ask = { state: "waits", ask: { type: "approval", why: [], again: null } };
	expect(rows([tool(1, ask), tool(2, ask)]).map(({ asks }) => asks)).toEqual([true, false]);
	expect(rowsOf([tool(1, ask)], false, new Map(), false)[0].asks).toBe(false);
});

test("what is written before the caret asks for a file or a skill", () => {
	expect(wantedAt("look at @src/du", 15)).toEqual({ sign: "@", words: "src/du", from: 8 });
	expect(wantedAt("@", 1)).toEqual({ sign: "@", words: "", from: 0 });
	expect(wantedAt("/rel", 4)).toEqual({ sign: "/", words: "rel", from: 0 });
	for (const [words, caret] of [["me@example.org", 14], ["a /rel", 6], ["/src/a", 6], ["@a b", 4], ["look @src", 4]] as const) expect(wantedAt(words, caret)).toBeNull();
});

test("a dropped file's address is its path", () => {
	expect(pathOf("file:///C:/made%20up/a.png")).toBe("C:/made up/a.png");
	expect(pathOf("file:///home/made-up/a.png")).toBe("/home/made-up/a.png");
	expect(pathOf("file://server/share/a%20b.png")).toBe("//server/share/a b.png");
});

test("a model's name keeps the slashes that are its own", () => {
	const ref = { provider: "harbour", model: "lighthouse/large" };
	expect(refOf(nameOfRef(ref))).toEqual(ref);
	expect([refOf(""), refOf("large"), nameOfRef(null)]).toEqual([null, null, ""]);
});

test("numbers and times are short", () => {
	expect([850, 1200, 9960, 66_000, 999_600, 1.25e6, 2e8].map(short)).toEqual(["850", "1.2k", "10k", "66k", "1M", "1.3M", "200M"]);
	expect([20, 900, 9960, 14_000, 59_600, 70_000, 7_380_000].map(lasted)).toEqual(["0.1 s", "0.9 s", "10 s", "14 s", "1:00", "1:10", "2:03:00"]);
	expect([1260.4, 31.94].map(speed)).toEqual(["1,260 t/s", "31.9 t/s"]);
	expect([size(300), size(1.3e6), size(5e8), money(0.0123), money(12.5), many(1, "file"), many(1200, "file")]).toEqual(["1 KB", "1.2 MB", "477 MB", "$0.012", "$12.50", "1 file", "1,200 files"]);
	const now = new Date(2026, 5, 17, 12).getTime();
	const back = (hours: number) => ago(now - hours * 3_600_000, now);
	expect([back(0), back(0.1), back(5), back(48), back(400), back(9000)]).toEqual(["now", "6 min", "5 h", "Mon", "31 May", "7 Jun 2025"]);
	expect([nameOf("C:\\a\\b\\"), nameOf("/a/b.ts"), nameOf("b")]).toEqual(["b", "b.ts", "b"]);
});

test("the failure at the end of a chat is the last one, with nothing but notes after it", () => {
	const note = (id: number, level: "info" | "error"): Item => ({ type: "note", id, at: id, level, text: String(id) });
	const said = (id: number): Item => ({ type: "text", id, at: id, text: "a" });
	const fails = (...items: Item[]) => [failureOf(items)?.id, rows(items).filter((row) => row.fails).map(({ key }) => key)];
	expect(fails(note(1, "error"), said(2), note(3, "error"), note(4, "info"))).toEqual([3, ["3"]]);
	expect(fails(note(1, "error"), note(2, "error"))).toEqual([2, ["2"]]);
	expect(fails(note(1, "error"), said(2))).toEqual([undefined, []]);
	expect(fails(note(1, "info"))).toEqual([undefined, []]);
	expect(fails()).toEqual([undefined, []]);
	// The row of the failure before is drawn anew when another one is the last.
	const [first, second] = [note(1, "error"), note(2, "error")];
	const before = rows([first]);
	expect(rows([first, second], false, new Map(before.map((row) => [row.key, row])))[0]).not.toBe(before[0]);
});

describe("replies to pieces of the chat", () => {
	const code = "First this:\n\nconst a = 1;\n\tif (a) go();";
	test("one message: each piece as a quotation with its reply, then the rest; lines, empty ones and code stay", () => {
		const text = written([{ quote: code, says: "Why so? " }, { quote: "مرحبا", says: "" }], " And go on. ");
		expect(text).toBe("> First this:\n>\n> const a = 1;\n> \tif (a) go();\n\nWhy so?\n\n> مرحبا\n\nAnd go on.");
		expect([written([], "Only this"), written([{ quote: "a", says: "" }], "")]).toEqual(["Only this", "> a"]);
		expect(trimmed("\r\n\n  a  \r\n\n  b\n\n")).toBe("  a\n\n  b");
	});
	test("a message that is changed comes back in its pieces, and written again it is the same", () => {
		const pieces = [{ quote: code, says: "One.\n\nTwo." }, { quote: "b", says: "Three." }];
		expect(unwritten(written(pieces, "Rest.\n\nMore."))).toEqual({ pieces, text: "Rest.\n\nMore." });
		for (const text of [written(pieces, "Rest"), written(pieces, ""), written([{ quote: "a", says: "" }, { quote: "b", says: "" }], ""), "No quotation\n> but this"]) {
			const back = unwritten(text);
			expect(written(back.pieces, back.text)).toBe(text);
		}
		expect(partsOf("Look:\n> a\n> b\nSo?")).toEqual([{ quote: false, text: "Look:" }, { quote: true, text: "a\nb" }, { quote: false, text: "So?" }]);
	});
	test("a piece is found by its letters, whatever Markdown stands between them; the last one counts", () => {
		const text = (id: number, words: string): Item => ({ id, at: 0, type: "text", text: words }) as Item;
		const items = [text(1, "Take `setMonth` here"), text(2, "1. Take **the** [fix](src/a.ts)\n2. Then\n\n```ts\nconst a = 1;\n```"), text(3, "Something else")];
		const of = (quote: string) => holderOf(items, quote)?.id;
		expect([of("Take the fix\nThen\n\nconst a = 1;"), of("Take setMonth"), of("Take"), of("nowhere"), of("...")]).toEqual([2, 1, 2, undefined, undefined]);
		const long = "Every packet that is late gets a letter, and the letter names the day on which it was due.";
		expect(holderOf([text(1, long), text(2, "x")], `${long}\nAnd what stands in the next row`)?.id).toBe(1);
	});
});
