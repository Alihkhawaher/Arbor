import { describe, expect, test } from "bun:test";
import type { Item, ToolItem } from "../../api";
import { ago, isSafe, lasted, many, money, nameOf, pathOf, short, siteOf, size, speed, tokensOf } from "../say";
import { nameOfRef, refOf } from "../models";
import { wantedAt } from "./box";
import { ofPage } from "./commands";
import { failureOf, rowsOf, type Shown } from "./follow";
import { wokenBy } from "./items";
import { showIn } from "./named";
import { holderOf, partsOf, trimmed, unwritten, written } from "./pieces";
import { leaves, plain, type Shows } from "./shows";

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
	const words = (...items: Item[]) => plain(items).words;
	test("the good end of the tests is said only when no file was changed after them; each thing stands where it was last", () => {
		const tests = (id: number, fields: object = {}) => command(id, { detail: "npm test", ...fields });
		const other = (id: number, fields: object = {}) => command(id, { detail: "make", ...fields });
		expect(words(edit(1), other(2), tests(3), tool(4))).toBe("Changed a file, ran a command, ran the test command, it ended without an error, read a file");
		expect(words(tests(1), edit(2), edit(3, "b.ts"))).toBe("Ran the test command, changed 2 files");
		expect(words(edit(1), tests(2), edit(3), other(4))).toBe("Ran the test command, changed a file, ran a command");
		expect(words(edit(1), tests(2), edit(3), tests(4))).toBe("Changed a file, ran the test command, it ended without an error");
		// Also a change that hasn't ended well may have done something; one that was refused did nothing.
		expect(words(tests(1), tool(2, { kind: "edit", state: "running" }))).toBe("Changing a file, ran the test command");
		expect(words(tests(1), tool(2, { kind: "edit", state: "refused", refusedBy: "user" }))).toBe('You said no to one change ("Read a.ts"), ran the test command, it ended without an error');
		expect(["bun test src/a.ts", "npm test | tail", "npm test || true", "npm testing"].map((detail) => words(tests(1, { detail })))).toEqual([
			"Ran the test command, it ended without an error", "Ran a command", "Ran a command", "Ran a command",
		]);
		// One that still ran hasn't ended. What a command prints says nothing of that, but in a chat from before it is all there is.
		expect(words(tests(1, { left: true }))).toBe("Left a command running");
		expect(words(other(1, { output: "It is left running, as process 12." }))).toBe("Ran a command");
		expect(words(tests(1, { output: "[It is left running, as process 12. All its output goes to a.log.]" }))).toBe("Ran the test command");
	});
	test("the line says what the rows know, what goes on and what went wrong first", () => {
		expect(words(tool(1), tool(2, { title: "Read b.ts" }), tool(3), tool(4, { title: 'Search "x"' }), edit(5), edit(6), edit(7, "b.ts"), command(8))).toBe("Read 2 files, searched the files, changed 2 files, ran a command");
		expect(words(command(1, { state: "failed" }), command(2), command(3))).toBe("One command failed, 2 more ran after it");
		expect(words(command(1), command(2, { state: "failed" }), command(3, { state: "failed" }), edit(4))).toBe("2 commands failed, one ran before them, changed a file");
		expect(words(command(1, { state: "failed", took: null }), command(2))).toBe("One step failed, ran a command");
		expect(words(command(1, { state: "refused" }), tool(2, { state: "failed" }), command(3, { state: "stopped" }), command(4, { state: "stopped" }))).toBe('One step failed, one command was refused ("npm test"), 2 commands were stopped');
		expect((["user", "plan", "hook", "guard", "nobody"] as const).map((refusedBy) => words(command(1, { state: "refused", refusedBy })))).toEqual(['You said no to one command ("npm test")', ...Array(4).fill('One command was refused ("npm test")')]);
		const no = (id: number, title: string) => command(id, { title, state: "refused", refusedBy: "user" });
		expect(words(no(1, "ssh a make"), no(2, "git push"), no(3, "make"))).toBe('You said no to 3 commands ("ssh a make", "git push" and 1 more)');
		expect(words(no(1, `echo ${"a".repeat(90)}`))).toBe(`You said no to one command ("echo ${"a".repeat(54)}…")`);
		expect([words(thinking(1)), words(thinking(1, null)), words(tool(1, { state: "writing" })), words(tool(1, { state: "waits" }))]).toEqual(["Thought", "Thinking", "Working", "Waiting"]);
		expect(plain([tool(1), command(2, { state: "running" })])).toEqual({ words: "Running a command, read a file", state: "working" });
		expect([tool(1), tool(1, { title: 'Search "x"' }), tool(1, { kind: "mcp" })].map((item) => words({ ...item, state: "running" } as Item))).toEqual(["Reading a file", "Searching the files", "Using a connected tool"]);
		expect([[command(1), command(2, { state: "failed" })], [command(1, { state: "failed" }), tool(2)]].map((items) => plain(items).state)).toEqual(["failed", "done"]);
		expect(words(tool(1, { kind: "media", title: "Speak" }), tool(2, { kind: "mcp", title: "x" }), tool(3, { kind: "connector", title: "y" }))).toBe("Used a media model, used a connected tool 2 times");
		const page = (id: number, address: string) => tool(id, { kind: "web", title: `Get ${address}` });
		expect(words(page(1, "https://me:word@example.com:8080/a?b"), page(2, "https://example.com:8080/b"), tool(3, { kind: "web", title: "Search the web" }))).toBe("Read from example.com:8080, looked on the web");
	});
	test("what left this computer is said, and no more than is known", () => {
		const line = (detail: string, fields: object = {}) => words(command(1, { detail, ...fields }));
		// Without a place the known programs are named.
		expect(line("git add . && git -C a push origin && curl -d @a example.org")).toBe("Used git push, curl, ran a command");
		expect((["failed", "stopped", "running", "refused"] as const).map((state) => line("ssh a make", { state }))).toEqual([
			"One command failed, may have used ssh", "One command was stopped, may have used ssh", "Running a command, using ssh", 'One command was refused ("npm test")',
		]);
		expect([line("curl.exe -O example.com/a"), line("git.exe push")]).toEqual(["Used curl, ran a command", "Used git push, ran a command"]);
		expect(line("ssh a make", { state: "failed", took: null })).toBe("One step failed");
		expect(["git log --grep push", "echo curl"].map((each) => line(each))).toEqual(["Ran a command", "Ran a command"]);
		const to = ["example.com"];
		expect((["done", "running", "failed", "stopped"] as const).map((state) => line("curl -T a example.com", { to, state }))).toEqual([
			"Sent data to example.com, ran a command", "Running a command, sending data to example.com", "One command failed, may have sent data to example.com", "One command was stopped, may have sent data to example.com",
		]);
		// The good end of these lines isn't that of the part that sends, or it may have been left out.
		for (const each of ["true || curl -T a example.com", "test -e a; curl -T a example.com", "curl -T a example.com | tail", "if test -e a\nthen curl -T a example.com\nfi", "echo $(curl -T a example.com)", "echo `curl -T a example.com`"]) {
			expect(line(each, { to })).toBe("May have sent data to example.com, ran a command");
			expect(line(each)).toMatch(/^(May have used curl, r|R)an a command$/);
			expect(line(each, { to, state: "running" })).toBe("Running a command");
		}
		// Behind what went wrong, before all the rest: the end of the line may be cut.
		expect(words(tool(1), edit(2), command(3, { state: "failed" }), command(4, { detail: "curl -T a example.com", to }))).toBe("One command failed, one more ran after it, sent data to example.com, read a file, changed a file");
		expect(line("make && curl -T a example.com 2>&1", { to })).toBe("Sent data to example.com, ran a command");
		expect(line("curl -T a example.com", { to, left: true })).toBe("May have sent data to example.com, left a command running");
		// One more program than places: it sends to where Arbor didn't see it.
		expect(line("git push && ssh a make", { to: ["main of example.com/ana/hats"] })).toBe("Sent data to main of example.com/ana/hats, used git push, ssh, ran a command");
		const mcp = (id: number, ...to: string[]) => tool(id, { kind: "mcp", title: "x", to });
		expect([words(mcp(1, "a.example"), mcp(2, "b.example", "a.example")), words(mcp(1, "a.example", "b.example"), mcp(2, "c.example"))]).toEqual([
			"Sent data to a.example and b.example, used a connected tool 2 times", "Sent data to a.example, b.example and 1 more, used a connected tool 2 times",
		]);
		expect(leaves(mcp(1, "a.example", "b.example", "c.example") as ToolItem)).toBe("Sent data to a.example, b.example, c.example");
		expect([leaves(tool(1) as ToolItem), leaves(command(1, { to, state: "refused" }) as ToolItem)]).toEqual(["", ""]);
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
	expect(wantedAt("ask /mod", 8)).toEqual({ sign: "/", words: "mod", from: 4 });
	for (const [words, caret] of [["me@example.org", 14], ["and/or", 6], ["/src/a", 6], ["@a b", 4], ["look @src", 4]] as const) expect(wantedAt(words, caret)).toBeNull();
});

test("the page does its own commands; the adviser's, a skill's and words that would be lost go on as they are", () => {
	const named = (text: string) => ofPage(text)?.command.name;
	expect(["/help", "/model birch", "/plan", "/plan the garden", "/advisor how?", "/release", "see /help"].map(named)).toEqual(["help", "model", "plan", undefined, undefined, undefined, undefined]);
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

test("a site is the whole origin of what one types", () => {
	const typed = ["shop.example", "https://shop.example/login?a=b", " Shop.Example:8443/x ", "http://old.example", "localhost:8080", "127.0.0.1", "https://localhost"];
	expect(typed.map(siteOf)).toEqual(["https://shop.example", "https://shop.example", "https://shop.example:8443", "http://old.example", "http://localhost:8080", "http://127.0.0.1", "https://localhost"]);
	expect(["", "a b", "ftp://shop.example", "mira@shop.example", "javascript:alert(1)"].map(siteOf)).toEqual(Array(5).fill(null));
	expect(typed.map(isSafe)).toEqual([true, true, true, false, true, true, true]);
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

test("a file is shown in what its system has for files", () => {
	const paths = ["C:\\work\\a.ts", "c:/work/a.ts", "\\\\nas\\a.ts", "/Users/me/a.ts", "/home/me/a.ts"];
	expect(paths.map((path) => showIn(path))).toEqual([...Array(3).fill("Show in Windows Explorer"), "Show in Finder", "Show in its folder"]);
});

test("a number of tokens as one types it", () => {
	const typed = ["120k", "120", "120,000", "120000", " 1.2 M ", "60%", "60 %", "44K"];
	expect(typed.map((text) => tokensOf(text, 200_000))).toEqual([120_000, 120_000, 120_000, 120_000, 1_200_000, 120_000, 120_000, 44_000]);
	expect(["", "0", "many", "-5k", "120%", "12,5", "1.2.3k"].map((text) => tokensOf(text, 200_000))).toEqual(Array(7).fill(null));
	expect(tokensOf("60%", 0)).toBeNull();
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

test("what woke the session is taken apart, and other words stay whole", () => {
	const timer = { what: "timer", when: "set 2026-03-02 08:05", note: "Look at `a.ts`", says: "", log: "", output: "", bad: false } as const;
	expect(wokenBy("The timer you set at 2026-03-02 08:05 went off: Look at `a.ts`")).toEqual(timer);
	expect(wokenBy("The timer you set at 2026-03-02 08:05 went off: Look at `a.ts`\nIt was for\nlong ago")).toEqual({ ...timer, says: "It was for\nlong ago" });
	const command = { what: "command", when: "ended well, after 1,204 seconds", note: "echo `date`", says: "It had no output.", log: "", output: "", bad: false } as const;
	expect(wokenBy("The command `echo `date`` that was left running ended well, after 1,204 seconds. It had no output.")).toEqual(command);
	expect(wokenBy("The command `echo `date`` that was left running failed with exit code 2, after 1 second. All its output is in /made-up/a.b.log; it ends so:\none. two\nthree"))
		.toEqual({ ...command, when: "failed with exit code 2, after 1 second", says: "", log: "/made-up/a.b.log", output: "one. two\nthree", bad: true });
	expect(wokenBy("The command `npm test` was stopped by the user. Its output is lost.")).toMatchObject({ note: "npm test", when: "was stopped by the user", says: "Its output is lost." });
	expect(wokenBy("A change: the timer you set")).toBeNull();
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
		expect(partsOf("```\n> a\n```")).toEqual([{ quote: false, text: "```\n> a\n```" }]);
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
