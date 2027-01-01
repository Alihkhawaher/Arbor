import { afterEach, expect, test } from "bun:test";
import { existsSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { setTimeout as sleep } from "node:timers/promises";
import type { Item, SessionInfo, State, Told, ToolItem } from "../../api";
import { madeUpContext, madeUpHost, madeUpSession, tempFolder } from "../../testing";
import { keep, SessionMemory } from "./index";
import { letGo, until } from "../testing.test";
import { type Line, Store } from "./store";
import { clip, clipEnds, fold, snippet, wordsOf } from "./text";

const open: SessionMemory[] = [];
afterEach(async () => {
	for (const memory of open.splice(0)) await memory.source.stop?.();
	await letGo();
});

const DAY = 86_400_000;
const NOON = Date.UTC(2026, 5, 1, 12);
const said = (id: number, text: string, at = NOON + id * 1000): Item => ({ id, at, type: "message", from: { by: "user" }, text, files: [] });
const answer = (id: number, text: string, at = NOON + id * 1000): Item => ({ id, at, type: "text", text });
const step = (id: number, fields: Partial<ToolItem>): Item => ({
	id, at: NOON + id * 1000, type: "tool", tool: "x", kind: "command", state: "done", title: "npm test", detail: "", detailKind: "text", written: 0,
	ask: null, output: "", files: [], session: null, took: 1, cut: false, ...fields,
});

function start(folder = tempFolder(), list: SessionInfo[] = [madeUpSession(), madeUpSession({ id: "two", title: "Two", folder: "C:/work/shop", project: "p2" })]) {
	const memory = new SessionMemory(folder);
	open.push(memory);
	const host = madeUpHost({ data: folder, list, settings: { "memory.on": true } });
	memory.source.start?.(host);
	const tell = (session: string, ...items: Item[]) => memory.source.turnEnded?.([...host.list, ...list].find(({ id }) => id === session) as SessionInfo, items);
	const written = async () => {
		while ((await memory.memory.counts()).waiting) await sleep(5);
	};
	const find = async (words: string, more = {}) => (await memory.memory.search({ words, ...more }, null)).found.map((memo) => memo.text);
	const use = async (name: string, args: Record<string, unknown>, session = "one") => {
		const [tool] = memory.source.tools(list[0]).filter((tool) => tool.name === name);
		return (await tool.run(args, madeUpContext({ id: session }, host))).text;
	};
	return { memory, host, folder, tell, written, find, use };
}

test("spellings of one word are one", () => {
	expect(fold("École STRASSE")).toBe("ecole strasse");
	expect(fold("الفَاتُورَةُ")).toBe(fold("الفاتوره"));
	expect(fold("أحمد إلى آخر")).toBe(fold("احمد الي اخر"));
	expect(fold("مـــراجعة ٤٤ ۴۴")).toBe("مراجعه 44 44");
	// The forms some PDFs give: "السلام" with one sign for lam and alef.
	expect(fold("ﺍﻟﺴﻼﻡ")).toBe("السلام");
	expect(wordsOf("  Wool  wool HAT ")).toEqual(["wool", "hat"]);
});

test("a piece of a text shows the word", () => {
	const shown = snippet(`${"lead ".repeat(200)}the Frobnicator\n parser ${"tail ".repeat(200)}`, wordsOf("of frobn"), 100);
	expect(shown).toContain("the Frobnicator parser");
	expect(shown.startsWith("…") && shown.endsWith("…")).toBe(true);
	expect(snippet(`${"كلمة ".repeat(100)}الفَاتُورَةُ رقم ٤٤`, wordsOf("فاتوره"), 60)).toContain("الفَاتُورَةُ");
	expect(clip("ab😀cd", 4)).toBe("ab…");
	expect(clipEnds("a".repeat(50) + "the end", 20)).toContain("the end");
});

test("what is kept of a turn", () => {
	expect(keep(said(1, " Fix it "))).toMatchObject({ item: 1, kind: "user", text: "Fix it" });
	expect(keep(step(2, { kind: "read", title: "Read .env", output: "PASSWORD=hush" }))?.text).toBe("Read .env");
	expect(keep(step(2, { kind: "read", title: "Read .env", output: "There is no such file", state: "failed" }))?.text).toContain("no such file");
	expect(keep(step(3, { kind: "memory", output: "an older hit" }))).toBeNull();
	expect(keep(step(4, { detail: "npm test", output: `start${"x".repeat(9_000)}2 failed` }))?.text).toMatch(/^npm test\nstart[^]{500,1500}2 failed$/);
	expect(keep(step(4, { output: "API_KEY=hush\nport=80" }))?.text).toBe("npm test\nAPI_KEY=(hidden)\nport=80");
	// A key that stands where a long output is cut.
	const cut = keep(step(4, { output: `${"a".repeat(3_000)}\nAPI_KEY=${"hush".repeat(200)}` }))?.text;
	expect(cut).toContain("API_KEY=(hidden)");
	expect(cut).not.toContain("hush");
	expect(keep({ id: 5, at: 0, type: "thinking", text: "hidden", took: 1 })).toBeNull();
	const from = (from: { by: "itself" } | { by: "session"; session: string }): Item => ({ id: 6, at: 0, type: "message", from, text: "Ready", files: [] });
	expect(keep(from({ by: "session", session: "s-7" }))).toMatchObject({ kind: "message", text: "From session s-7:\nReady" });
	expect(keep(from({ by: "itself" }))?.kind).toBe("message");
});

for (const index of [true, false]) {
	test(`words, parts of words and Arabic are found ${index ? "by the index" : "without FTS5"}`, async () => {
		const store = Store.open(tempFolder(), index);
		const known = { id: "s", title: "Shop", folder: "C:/shop", project: "p", updated: 1 };
		const texts = ["The Frobnicator parser is slow", "راجع الفَاتُورَةُ رقم ٤٤ من أحمد", "版本更新 v2 done", "100% \"sure\" (AND) OR * NEAR", "wool hat, wool scarf"];
		store.add(known, texts.map((text, item): Line => ({ item, at: NOON + item * 1000, kind: "answer", text })));
		const find = async (words: string) => (await store.search({ words: wordsOf(words), most: 10 })).map(({ text }) => texts.indexOf(text));
		expect(await find("nicat")).toEqual([0]);
		expect(await find("slow FROB")).toEqual([0]);
		expect(await find("فاتوره")).toEqual([1]);
		expect(await find("احمد 44")).toEqual([1]);
		expect(await find("من")).toEqual([1]);
		expect(await find("更新")).toEqual([2]);
		expect(await find("v2")).toEqual([2]);
		expect(await find("ne")).toEqual([3, 2]);
		expect(await find("\"sure\" 100%")).toEqual([3]);
		expect(await find("(and) *")).toEqual([3]);
		expect(await find("scarf")).toEqual([4]);
		expect(await find("arf")).toEqual([4]);
		expect(await find("rf")).toEqual([4]);
		expect(await find("o")).toEqual([4, 2, 3, 0].sort((a, b) => b - a));
		expect(await find("zz")).toEqual([]);
		expect(await find("wool frob")).toEqual([]);
		expect(await find("")).toEqual([4, 3, 2, 1, 0]);
		store.close();
	});
}

test("a file written without FTS5 gets its index later", async () => {
	const file = tempFolder();
	const known = { id: "s", title: "", folder: "", project: "", updated: 1 };
	const lines = (from: number, text: string): Line[] => Array.from({ length: 900 }, (_, n) => ({ item: from + n, at: NOON, kind: "answer", text: `${text} ${n}` }));
	const count = async (store: Store, words: string) => (await store.search({ words: wordsOf(words), most: 5_000 })).length;
	const first = Store.open(file);
	first.add(known, lines(0, "early"));
	first.close();
	const without = Store.open(file, false);
	without.forget("s");
	without.add(known, lines(1_000, "later"));
	expect(await count(without, "later")).toBe(900);
	without.close();
	const again = Store.open(file);
	expect([await count(again, "early"), await count(again, "later"), await count(again, "later 899")]).toEqual([0, 900, 1]);
	again.close();
});

test("turns are written in the background, each once, and the page reads them", async () => {
	const { memory, tell, written, find, host } = start();
	expect(await memory.memory.counts()).toMatchObject({ sessions: 0, entries: 0, waiting: 0 });
	tell("one", said(1, "Where is the wool?"), step(2, { output: "wool.txt" }), answer(3, "In wool.txt"));
	tell("two", said(1, "A hat of wool", NOON + DAY), answer(2, "x".repeat(5_000) + " needle " + "y".repeat(5_000), NOON + DAY));
	expect((await memory.memory.counts()).waiting).toBeGreaterThan(0);
	await written();
	tell("one", said(1, "Where is the wool?"), answer(3, "In wool.txt"));
	await written();
	expect(await memory.memory.counts()).toMatchObject({ sessions: 2, entries: 5, waiting: 0 });
	expect(await find("wool")).toEqual(["A hat of wool", "In wool.txt", "npm test wool.txt", "Where is the wool?"].map((text) => text.replace("test wool", "test\nwool")));
	expect(await find("wool", { session: "two" })).toEqual(["A hat of wool"]);
	expect(await find("wool", { project: "p2" })).toEqual(["A hat of wool"]);
	expect(await find("wool", { project: "C:/work/shop" })).toEqual(["A hat of wool"]);
	const [long] = (await memory.memory.search({ words: "needle" }, null)).found;
	expect(long).toMatchObject({ session: "two", title: "Two", kind: "answer", cut: true, at: NOON + DAY });
	expect(long.text.includes("needle") && long.text.length < 1_500).toBe(true);
	expect(await memory.memory.read(long.id)).toMatchObject({ cut: false });
	expect((await memory.memory.read(long.id)).text).toHaveLength(10_008);
	await expect(memory.memory.read(7)).rejects.toThrow("no longer");
	host.list = [];
	expect((await memory.memory.search({ words: "needle" }, null)).found[0].title).toBe("Two");
	const did: Told[][] = [];
	host.userDid = (what, changed) => void (did.push(changed), expect(what).toBe('Took the session "Two" out of the memory'));
	await memory.memory.forget("two");
	expect(did).toMatchObject([[{ kind: "memory", name: "Two", state: "gone", before: null, after: null }]]);
	expect(await find("wool", { session: "two" })).toEqual([]);
	expect(await memory.memory.counts()).toMatchObject({ sessions: 1, entries: 3 });
	expect(host.told[0]).toEqual({ type: "changed", what: "memory" });
});

test("a list comes in pages, also within one second", async () => {
	const { memory, tell, written } = start();
	tell("one", ...Array.from({ length: 1_100 }, (_, n) => answer(n + 1, `entry ${n}`, NOON)));
	await written();
	const seen: string[] = [];
	for (let from: string | null = null, pages = 0; pages === 0 || from; pages++) {
		const page = await memory.memory.search({ words: "" }, from);
		seen.push(...page.found.map(({ text }) => text));
		from = page.next;
	}
	expect(seen).toEqual(Array.from({ length: 1_100 }, (_, n) => `entry ${1_099 - n}`));
});

test("the model searches and reads, its own session left out", async () => {
	const { tell, written, use, memory } = start();
	tell("one", said(1, "wool in my own session"));
	tell("two", said(1, "I decided: blue wool"), answer(2, "Noted"), answer(3, "Later"));
	await written();
	const found = await use("memory_search", { words: "WOOL" });
	expect(found).toMatch(/^#\d+ 2026-06-01 \d\d:00, the user wrote in "Two" \(two\)\n  I decided: blue wool$/);
	expect(await use("memory_search", { words: "wool", session: "one" })).toContain("my own");
	expect(await use("memory_search", { words: "wool", project: "SHOP", kind: "user" })).toContain("blue");
	for (const none of [{ kind: "answer" }, { days: 1 }, { project: "elsewhere" }]) expect(await use("memory_search", { words: "wool", ...none })).toContain("Nothing found");
	expect(await use("memory_search", { words: "e", most: 1 })).toContain("There are more");
	const id = /#(\d+)/.exec(found)?.[1];
	const read = await use("memory_read", { id, around: "1" });
	expect(read).toContain("Session two, folder C:/work/shop");
	expect(read.includes("Noted") && !read.includes("Later")).toBe(true);
	await expect(use("memory_read", { id: 3 })).rejects.toThrow("no entry #3");
	await expect(use("memory_search", { words: "a", days: "many" })).rejects.toThrow('"days" must be a number');
	await expect(use("memory_search", { words: " " })).rejects.toThrow("empty");
	expect(memory.source.tools(madeUpSession())).toHaveLength(2);
});

test("switched off, it keeps nothing and offers no tool", async () => {
	const { memory, host, tell } = start();
	host.settings["memory.on"] = false;
	tell("one", said(1, "secret"));
	expect(await memory.memory.counts()).toMatchObject({ entries: 0, waiting: 0 });
	expect(memory.source.tools(madeUpSession())).toEqual([]);
});

test("the end of the program waits for what is not written yet, and a new start has it", async () => {
	const { memory, tell, folder } = start();
	tell("one", ...Array.from({ length: 500 }, (_, n) => answer(n, `line ${n}`)));
	await memory.source.stop?.();
	expect((await start(folder).memory.memory.counts()).entries).toBe(500);
});

test("a turn that was missed is read from the chat; what was forgotten or said while it was off stays away", async () => {
	const { memory, host, folder, tell, written, find } = start();
	const session = (updated: number, state: State = "idle") => void (host.list = [madeUpSession({ id: "one", title: "One", folder: "C:/x", updated, state })]);
	const complete = async () => {
		await memory["complete"]();
		await written();
	};
	session(NOON);
	tell("one", said(1, "wool one"), answer(2, "wool two"));
	await written();
	host.chats.one = [said(1, "wool one"), answer(2, "wool two"), said(3, "wool three", NOON + 5_000), answer(4, "wool four", NOON + 6_000)];
	await complete();
	expect((await find("wool")).length).toBe(2);
	session(NOON + 5_000, "working");
	await complete();
	expect((await find("wool")).length).toBe(2);
	session(NOON + 5_000);
	await complete();
	expect(await find("wool")).toEqual(["wool four", "wool three", "wool two", "wool one"]);
	// A request of the browser says nothing of the turn it belongs to.
	const later = NOON + DAY;
	session(later);
	memory.add(host.list[0], [{ item: null, at: later, kind: "network", text: "GET 200" }]);
	host.chats.one.push(answer(5, "wool five", later));
	await complete();
	expect((await find("wool")).length).toBe(5);

	await memory.memory.forget("one");
	await complete();
	expect(await find("wool")).toEqual([]);
	// While it is off not even an id or a time is written.
	const rows = () => {
		const db = new DatabaseSync(Store.newest(folder), { readOnly: true });
		const found = db.prepare("SELECT id, updated FROM sessions ORDER BY id").all();
		db.close();
		return found;
	};
	const turn = (on: boolean) => {
		host.settings["memory.on"] = on;
		memory.source.changed?.("settings");
	};
	const before = rows();
	turn(false);
	const off = { ...madeUpSession({ id: "off", updated: Date.now(), state: "idle" }) };
	host.list.push(off);
	host.chats.off = [answer(1, "linen one", Date.now())];
	memory.source.turnEnded?.(off, host.chats.off);
	tell("one", answer(6, "wool six"));
	await written();
	await complete();
	expect(rows()).toEqual(before);
	await sleep(5);
	turn(true);
	await written();
	await complete();
	expect(await find("wool")).toEqual([]);
	expect(await find("linen")).toEqual([]);
	// The turn that ends now began while it was off.
	await sleep(5);
	host.chats.off.push(answer(2, "linen two", Date.now()));
	off.updated = Date.now();
	memory.source.turnEnded?.(off, host.chats.off);
	await written();
	expect(await find("linen")).toEqual(["linen two"]);
	expect((await memory.memory.counts()).sessions).toBe(1);
});

test("many chats from an older Arbor are read one by one, and nobody is held up meanwhile", async () => {
	const list = Array.from({ length: 5 }, (_, n) => madeUpSession({ id: `old${n}`, folder: "C:/x", state: "idle", updated: NOON + DAY }));
	const { memory, host, find } = start(undefined, list);
	for (const { id } of list) host.chats[id] = Array.from({ length: 130 }, (_, n) => answer(n, `${id} line ${n} ${"wool ".repeat(200)}`));
	let longest = 0;
	let last = performance.now();
	const beat = setInterval(() => {
		longest = Math.max(longest, performance.now() - last);
		last = performance.now();
	}, 5);
	await memory["complete"]();
	clearInterval(beat);
	console.log(`The longest hold while whole chats are read: ${Math.round(longest)} ms.`);
	expect((await memory.memory.counts()).entries).toBe(650);
	expect(await find("old3 129")).toHaveLength(1);
	// Again: they are all here.
	host.items = async () => Promise.reject(new Error("read twice"));
	const begun = performance.now();
	await memory["complete"]();
	expect(performance.now() - begun).toBeLessThan(90);
});

test("two programs write to one file at the same time", async () => {
	const one = start();
	const two = start(one.folder);
	for (let turn = 0; turn < 30; turn++) {
		one.tell("one", answer(turn, `from one ${turn}`, NOON));
		two.tell("two", answer(turn, `from two ${turn}`, NOON));
		if (turn % 7 === 0) await sleep(1);
	}
	await Promise.all([one.written(), two.written()]);
	expect((await one.memory.memory.counts()).entries).toBe(60);
	expect((await two.memory.memory.search({ words: "from" }, null)).found).toHaveLength(40);
});

test("while another program holds the file, what comes waits", async () => {
	const { memory, tell, written, folder } = start();
	await memory.memory.counts();
	const other = new DatabaseSync(join(folder, "memory.1.db"));
	other.exec("BEGIN IMMEDIATE");
	tell("one", answer(1, "patience"));
	await sleep(400);
	expect(await memory.memory.counts()).toMatchObject({ entries: 0, waiting: 1 });
	other.exec("COMMIT");
	other.close();
	await written();
	expect(await memory.memory.counts()).toMatchObject({ entries: 1, waiting: 0 });
});

test("a broken file is put aside, and what can be read of it stays", async () => {
	const first = start();
	first.tell("one", ...Array.from({ length: 3_000 }, (_, n) => answer(n, `line ${n} ${"wool ".repeat(100)}`)));
	first.tell("two", said(1, "blue"));
	await first.written(); // A stop waits two seconds at most.
	await first.memory.source.stop?.();
	await letGo();
	const file = join(first.folder, "memory.1.db");
	const bytes = readFileSync(file);
	const bad = Math.floor(bytes.length / 4096 / 3) * 4096;
	bytes.fill(0x5a, bad, bad + 40_960);
	writeFileSync(file, bytes);
	const again = start(first.folder);
	const old = new DatabaseSync(file);
	let broken = "";
	try {
		old.prepare("SELECT sum(length(text)) FROM entries").all();
	} catch (error) {
		broken = String(error);
	}
	old.close();
	expect(broken).toContain("malformed");
	again.tell("one", answer(9_999, "after the fault"));
	await again.written();
	const found = await again.find("wool", { session: "one" });
	expect(found.length).toBe(40);
	// Going through all of it meets the bad place, whatever the index says.
	let entries = 0;
	for (let from: string | null = null, first = true; first || from; first = false) {
		const page = await again.memory.memory.search({ words: "" }, from);
		entries += page.found.length;
		from = page.next;
	}
	expect(entries).toBeGreaterThan(2_500);
	expect(existsSync(file)).toBe(true);
	expect(await again.find("blue")).toEqual(["blue"]);
	expect(await again.find("after")).toEqual(["after the fault"]);
	// The chats have what the broken file had no more.
	again.host.list = [madeUpSession({ id: "one", folder: "C:/x", state: "idle", updated: NOON })];
	const before = (await again.memory.memory.counts()).entries;
	again.host.chats.one = [...Array.from({ length: 100 }, (_, n) => answer(20_000 + n, `lost ${n}`)), answer(5, "line 5")];
	await again.memory["complete"]();
	expect((await again.memory.memory.counts()).entries).toBe(before + 100);
});

test("a file that is no database is put aside too, and only one of them is kept", async () => {
	const folder = tempFolder();
	writeFileSync(join(folder, "memory.1.db"), "no database at all, but long enough to be read as one".repeat(100));
	const { tell, written, find, memory } = start(folder);
	tell("one", answer(1, "fresh"));
	await written();
	expect(await find("fresh")).toEqual(["fresh"]);
	await memory.source.stop?.();
	await letGo();
	expect(readdirSync(folder).sort()).toEqual(["memory.1.db", "memory.2.db"]);
});

test("a step that fails is taken back, also where Node can't tell whether it still runs", () => {
	const store = Store.open(tempFolder());
	// Node has `isTransaction` from 22.16 on, VS Code 1.101 has 22.15: only these are used.
	const { db } = store as unknown as { db: DatabaseSync };
	Object.assign(store, { db: { exec: (sql: string) => db.exec(sql), prepare: (sql: string) => db.prepare(sql) } });
	expect(() => store["write"](() => {
		throw new Error("no");
	})).toThrow("no");
	expect(store["write"](() => 5)).toBe(5);
	expect(() => store["write"](() => {
		db.exec("ROLLBACK");
		throw new Error("the first");
	})).toThrow("the first");
	db.close();
});

test("a newer Arbor's file: it is said once, nothing piles up, and nothing is tried again", async () => {
	const first = start();
	first.tell("one", said(1, "wool"));
	await first.written();
	await first.memory.source.stop?.();
	const db = new DatabaseSync(join(first.folder, "memory.1.db"));
	db.exec("PRAGMA user_version = 99");
	db.close();
	const { memory, host, tell } = start(first.folder);
	const { open: before } = Store;
	let opened = 0;
	Store.open = (folder) => (opened++, before.call(Store, folder));
	for (let n = 2; n < 5; n++) tell("one", said(n, "more wool"));
	await until(() => host.notes.length);
	tell("one", said(5, "still more"));
	await sleep(1_300);
	expect(host.notes).toEqual(["The session memory keeps nothing new until Arbor starts again. A newer Arbor made this session memory. Use that one, or move the file away."]);
	Store.open = before;
	expect(opened).toBe(1);
	expect((memory as unknown as { queue: unknown[] }).queue).toEqual([]);
	await expect(memory.memory.counts()).rejects.toThrow("A newer Arbor");
});
