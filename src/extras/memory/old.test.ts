import { afterEach, expect, test } from "bun:test";
import { createHash } from "node:crypto";
import { copyFileSync, existsSync, mkdirSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { madeUpHost, madeUpSession, tempFolder } from "../../testing";
import { letGo, until } from "../testing.test";
import { SessionMemory } from "./index";

const open: SessionMemory[] = [];
afterEach(async () => {
	for (const memory of open.splice(0)) await memory.source.stop?.();
	await letGo();
});

const NOON = Date.UTC(2026, 5, 1, 12);
/** What the older Arbor's file has in it, as far as it is read here; all made up. */
const TABLES = `
	CREATE TABLE sessions (session_id TEXT PRIMARY KEY, root_id TEXT NOT NULL, title TEXT NOT NULL DEFAULT '', folder TEXT NOT NULL DEFAULT '', project TEXT NOT NULL DEFAULT '', started_ms INTEGER);
	CREATE TABLE entries (id INTEGER PRIMARY KEY, key TEXT UNIQUE, session_id TEXT NOT NULL, seq INTEGER NOT NULL DEFAULT 0, kind TEXT NOT NULL, at INTEGER NOT NULL, text TEXT NOT NULL);
	CREATE INDEX entries_session ON entries(session_id, at, seq);
	PRAGMA journal_mode = WAL; PRAGMA user_version = 1;`;

/** `gone` was deleted, with `helper` that worked for it; `moved` is here; `kept` still has its chat where the older Arbor had it. */
async function older(more = 0) {
	const data = tempFolder();
	const past = join(data, "data");
	mkdirSync(join(past, "arbor"), { recursive: true });
	mkdirSync(join(past, "sessions", "kept"), { recursive: true });
	const file = join(past, "arbor", "memory.db");
	const db = new DatabaseSync(file);
	db.exec(TABLES);
	const session = db.prepare("INSERT INTO sessions VALUES (?, ?, ?, ?, ?, 0)");
	for (const [id, root, title] of [["gone", "gone", "Old hats"], ["helper", "gone", "A helper"], ["moved", "moved", "Moved"], ["under", "moved", "Under it"], ["kept", "kept", "Kept"]]) session.run(id, root, title, "C:/old", "Shop");
	const entry = db.prepare("INSERT INTO entries (session_id, seq, kind, at, text) VALUES (?, ?, ?, ?, ?)");
	entry.run("gone", 2, "assistant", NOON, "The hat is blue");
	entry.run("gone", 0, "user", NOON, "Which wool is it");
	entry.run("gone", 1, "steps", NOON, "ran it\nAPI_KEY=hush");
	entry.run("gone", 0, "network", NOON + 5_000, "GET https://hat.example/?token=hush 200");
	entry.run("helper", 0, "user", NOON + 9_000, "help with wool");
	for (const id of ["moved", "under", "kept"]) entry.run(id, 0, "user", NOON, `wool of ${id}`);
	entry.run("nameless", 0, "network", NOON, "GET https://wool.example/ 200");
	for (let n = 0; n < more; n++) entry.run("long", n, "user", NOON + n, `line ${n}`);
	db.exec("PRAGMA wal_checkpoint(TRUNCATE)");
	db.close();
	await letGo();
	for (const end of ["-wal", "-shm"]) rmSync(file + end, { force: true });
	return { data, file, past };
}

function start(data: string) {
	const memory = new SessionMemory(join(data, "new"), join(data, "data"));
	open.push(memory);
	const host = madeUpHost({ data, list: [madeUpSession({ id: "moved" })], settings: { "memory.on": true } });
	host.projects = () => [{ id: "p7", name: "Shop" }] as ReturnType<typeof host.projects>;
	memory.source.start?.(host);
	const find = async (words: string, more = {}) => (await memory.memory.search({ words, ...more }, null)).found;
	return { memory, host, find, calls: memory.memory };
}

test("what only the older memory has comes over when the user says so, once, and can be forgotten", async () => {
	const { data, file } = await older();
	const { calls, find } = start(data);
	const before = readFileSync(file);
	expect(await find("wool")).toEqual([]);
	expect(await calls.old()).toEqual({ sessions: 3, entries: 6, taking: false });
	const both = [calls.takeOld(), calls.takeOld()];
	expect((await calls.old())?.taking).toBe(true);
	await Promise.all(both);
	expect(await calls.old()).toBeNull();
	expect((await find("")).map(({ kind, text, title }) => [kind, text, title])).toEqual([
		["user", "help with wool", "A helper"], ["network", "GET https://hat.example/?token=(hidden) 200", "Old hats"], ["network", "GET https://wool.example/ 200", "(no name)"], ["answer", "The hat is blue", "Old hats"],
		["tool", "ran it\nAPI_KEY=(hidden)", "Old hats"], ["user", "Which wool is it", "Old hats"],
	]);
	expect((await find("", { project: "p7" })).length).toBe(5);
	await calls.takeOld();
	expect((await calls.counts()).entries).toBe(6);
	await calls.forget("gone");
	expect(await calls.old()).toBeNull();
	await calls.takeOld();
	expect((await find("wool")).map(({ session }) => session)).toEqual(["helper", "nameless"]);
	expect(readFileSync(file).equals(before)).toBe(true);
});

test("what a stop cuts off is offered again, and nothing comes twice; what is forgotten meanwhile stays away", async () => {
	const { data } = await older(300);
	const first = start(data);
	void first.calls.takeOld();
	await until(async () => (await first.find("line")).length);
	await first.memory.source.stop?.();
	const second = start(data);
	expect((await second.calls.old())?.sessions).toBeGreaterThan(0);
	await second.calls.takeOld();
	expect((await second.calls.counts()).entries).toBe(306);

	const other = await older(300);
	const third = start(other.data);
	const taken = third.calls.takeOld();
	await until(async () => (await third.find("line")).length);
	await third.calls.forget("long");
	await taken;
	expect(await third.find("line")).toEqual([]);
	expect(await third.calls.old()).toBeNull();
}, 30_000);

test("no file, another kind of file, a broken one, or the memory off: nothing is offered", async () => {
	const none = start(tempFolder());
	expect(await none.calls.old()).toBeNull();
	await none.calls.takeOld();
	const { data, file } = await older();
	const { calls, host } = start(data);
	host.settings["memory.on"] = false;
	expect(await calls.old()).toBeNull();
	host.settings["memory.on"] = true;
	expect(await calls.old()).not.toBeNull();
	const db = new DatabaseSync(file);
	db.exec("PRAGMA user_version = 9; PRAGMA wal_checkpoint(TRUNCATE)");
	db.close();
	expect(await calls.old()).toBeNull();
	await letGo();
	for (const end of ["-wal", "-shm"]) rmSync(file + end, { force: true });
	writeFileSync(file, "no database".repeat(1_000));
	expect(await calls.old()).toBeNull();
	await expect(calls.takeOld()).rejects.toThrow("The older memory can't be read");
	expect((await calls.counts()).entries).toBe(0);
});

test("reading leaves no trace in the old folder, also when something is only in its -wal", async () => {
	const all = (folder: string) => Object.fromEntries(readdirSync(folder).sort().map((name) => [name, createHash("sha256").update(readFileSync(join(folder, name))).digest("hex")]));
	const copies = (data: string) => (existsSync(join(data, "new")) ? readdirSync(join(data, "new")).filter((name) => name.startsWith("old.")) : []);
	const closed = await older();
	const before = all(join(closed.past, "arbor"));
	expect(Object.keys(before)).toEqual(["memory.db"]);
	const first = start(closed.data);
	expect((await first.calls.old())?.entries).toBe(6);
	expect(copies(closed.data)).toEqual([]);
	await first.calls.takeOld();
	expect((await first.calls.counts()).entries).toBe(6);
	expect(all(join(closed.past, "arbor"))).toEqual(before);

	// As a program that was ended leaves it: the files are put there as they were while it ran.
	const made = await older(), ran = await older();
	const db = new DatabaseSync(made.file);
	db.exec("PRAGMA wal_autocheckpoint = 0; INSERT INTO entries (session_id, kind, at, text) VALUES ('gone', 'user', 1, 'the last wool')");
	for (const end of ["", "-wal"]) copyFileSync(made.file + end, ran.file + end);
	db.close();
	mkdirSync(join(ran.data, "new"));
	writeFileSync(join(ran.data, "new", "old.1.db"), "left behind");
	const late = all(join(ran.past, "arbor"));
	const second = start(ran.data);
	const both = await Promise.all([second.calls.old(), second.calls.old()]);
	expect(both.map((old) => old?.entries)).toEqual([7, 7]);
	const copy = `old.${process.pid}.db`;
	expect(copies(ran.data)).toContain(copy);
	expect(copies(ran.data)).not.toContain("old.1.db");
	// The page asks again and again: there is one copy. (That it is deleted at the end can't be seen here: Bun holds it for longer.)
	const made1 = statSync(join(ran.data, "new", copy)).mtimeMs;
	await second.calls.old();
	expect(statSync(join(ran.data, "new", copy)).mtimeMs).toBe(made1);
	await second.calls.takeOld();
	expect(await second.find("last wool")).toHaveLength(1);
	expect(all(join(ran.past, "arbor"))).toEqual(late);
});

test("a program that writes the old memory meanwhile: what was read then doesn't count, and the user is told", async () => {
	const { data, file } = await older(300);
	const { calls, find } = start(data);
	const taken = calls.takeOld().catch((error: Error) => error.message);
	await until(async () => (await find("line")).length);
	const db = new DatabaseSync(file);
	db.exec("UPDATE entries SET text = text || '!' WHERE session_id = 'moved'; PRAGMA wal_checkpoint(TRUNCATE)");
	db.close();
	expect(await taken).toBe("The older memory can't be read: another program is writing to it. Try again in a moment.");
	await calls.takeOld();
	expect((await calls.counts()).entries).toBe(306);
}, 30_000);
