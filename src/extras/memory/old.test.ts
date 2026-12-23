import { afterEach, expect, test } from "bun:test";
import { mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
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
function older(more = 0) {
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
	db.close();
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
	const { data, file } = older();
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
	const { data } = older(300);
	const first = start(data);
	void first.calls.takeOld();
	await until(async () => (await first.find("line")).length);
	await first.memory.source.stop?.();
	const second = start(data);
	expect((await second.calls.old())?.sessions).toBeGreaterThan(0);
	await second.calls.takeOld();
	expect((await second.calls.counts()).entries).toBe(306);

	const other = older(300);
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
	const { data, file } = older();
	const { calls, host } = start(data);
	host.settings["memory.on"] = false;
	expect(await calls.old()).toBeNull();
	host.settings["memory.on"] = true;
	expect(await calls.old()).not.toBeNull();
	const db = new DatabaseSync(file);
	db.exec("PRAGMA user_version = 9");
	db.close();
	expect(await calls.old()).toBeNull();
	await letGo();
	for (const end of ["-wal", "-shm"]) rmSync(file + end, { force: true });
	writeFileSync(file, "no database".repeat(1_000));
	expect(await calls.old()).toBeNull();
	await expect(calls.takeOld()).rejects.toThrow("The older memory can't be read");
	expect((await calls.counts()).entries).toBe(0);
});
