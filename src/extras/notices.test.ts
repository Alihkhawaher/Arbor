import { expect, test } from "bun:test";
import { appendFileSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import type { Item, SessionInfo } from "../api";
import { madeUpHost, madeUpSession, tempFolder } from "../testing";
import { Bell } from "./notices";

/** A program with a bell; two on one folder are two windows. */
async function program(list: SessionInfo[] = [], file = join(tempFolder(), "extras", "notices.jsonl")) {
	const host = madeUpHost({ list });
	const bell = new Bell(file);
	bell.start(host);
	await sleep(5);
	const rows = async (about: Parameters<typeof bell.notices.list>[0] = { open: true }) => (await bell.notices.list(about, null)).rows;
	return {
		host, bell, file, rows,
		hears: async (info: Partial<SessionInfo>) => {
			const at = host.list.findIndex(({ id }) => id === info.id);
			const next = { ...(host.list[at] ?? madeUpSession({ state: "idle" })), ...info };
			if (at < 0) host.list.push(next);
			else host.list[at] = next;
			bell.heard({ type: "session", info: next });
			await sleep(2);
		},
		short: async () => (await rows()).map(({ kind, title, text, count, seen }) => [kind, title, text, count, seen]),
		fresh: async () => (await bell.notices.list({}, null)).fresh,
	};
}
const asks = (title: string, since: number) => ({ state: "waitsForYou", now: { asks: "approval", title, since } }) as const;

test("a session that finishes, waits or fails, once for each time; and when that is over", async () => {
	const { bell, host, hears, short, fresh } = await program();
	await hears({ id: "a", title: "Tests", project: "p", state: "idle" });
	await hears({ id: "a", state: "working" });
	expect(await short()).toEqual([]);
	await hears({ id: "a", ...asks("npm test", 100) });
	await hears({ id: "a", ...asks("npm test", 100) });
	expect(await short()).toEqual([["waits", "Tests", "Asks whether it may: npm test", 1, false]]);
	// Answered: it is no news any more.
	await hears({ id: "a", state: "working", now: null });
	expect(await short()).toEqual([]);
	await hears({ id: "a", state: "idle", ended: 200, turn: 45_000 });
	await hears({ id: "a", title: "All tests" });
	expect(await short()).toEqual([["done", "Tests", "Finished after 45 s", 1, false]]);
	expect(await fresh()).toBe(1);
	// The user looks at it.
	await bell.notices.seen({ session: "a" });
	expect([await short(), await fresh()]).toEqual([[], 0]);

	const note = (text: string): Item => ({ id: 1, at: 1, type: "note", level: "error", text });
	host.chats.a = [note("An old one"), note("The server doesn't answer.\nTry again.")];
	await hears({ id: "a", state: "working" });
	await hears({ id: "a", state: "failed", ended: 300 });
	expect(await short()).toEqual([["failed", "All tests", "The server doesn't answer. Try again.", 1, false]]);
	await hears({ id: "a", state: "working" });
	expect(await short()).toEqual([]);
	// It rests, but a command of its own will wake it: that is no end.
	await hears({ id: "a", state: "waitsForOthers", ended: 400 });
	expect(await short()).toEqual([]);
	expect(host.told.some((event) => event.type === "changed" && event.what === "notices")).toBe(true);
});

test("of a sub session only that it waits; what was seen stays open until it is answered", async () => {
	const { bell, hears, short, fresh } = await program();
	await hears({ id: "b", title: "Helper", parent: "a", state: "working" });
	await hears({ id: "b", ...asks("rm x", 5) });
	await bell.notices.seen({ session: "b" });
	expect([await short(), await fresh()]).toEqual([[["waits", "Helper", "Asks whether it may: rm x", 1, true]], 0]);
	await hears({ id: "b", state: "idle", ended: 6, now: null });
	expect(await short()).toEqual([]);
});

test("a schedule's sessions: their good ends are one row, and those that break off another, until one is good", async () => {
	const { hears, short } = await program();
	const origin = { by: "schedule", id: "s", name: "Mail" } as const;
	const run = async (id: string, state: "idle" | "failed", ended: number) => {
		await hears({ id, origin, title: `Mail, ${id}`, state: "working" });
		await hears({ id, state, ended, turn: 7_200_000 });
	};
	await run("one", "idle", 1);
	await run("two", "idle", 2);
	expect(await short()).toEqual([["done", "Mail", "Finished after 2.0 h", 2, false]]);
	await run("three", "failed", 3);
	await run("four", "failed", 4);
	expect((await short())[0]).toEqual(["schedule", "Mail", "It broke off", 2, false]);
	await run("five", "idle", 5);
	expect((await short()).map(([kind, , , count]) => [kind, count])).toEqual([["done", 3]]);
});

test("a new version is news once, also when it was looked at", async () => {
	const { bell, rows } = await program();
	const news = { kind: "news", title: "Arbor is now 5.0.13", text: "What is new" } as const;
	await bell.notices.put("news", news);
	const [{ id }] = await rows();
	await bell.notices.seen({ ids: [id] });
	expect(await rows()).toMatchObject([{ seen: true, settled: false }]);
	await bell.notices.settle("news");
	await bell.notices.put("news", news);
	expect(await rows()).toEqual([]);
	await bell.notices.put("news", { ...news, title: "Arbor is now 5.0.14" });
	expect(await rows()).toMatchObject([{ title: "Arbor is now 5.0.14", seen: false, count: 1 }]);
});

test("it is kept over a restart; what a program that ended left open is put right", async () => {
	const one = await program();
	for (const id of ["a", "gone", "asked"]) await one.hears({ id, title: id, state: "working" });
	for (const id of ["a", "gone"]) await one.hears({ id, state: "idle", ended: 9 });
	await one.hears({ id: "asked", ...asks("x", 1) });
	// A line that broke off, and one that isn't ours.
	appendFileSync(one.file, `{"id":"half`);
	const two = await program([madeUpSession({ id: "a", state: "idle" }), madeUpSession({ id: "asked", state: "idle" })], one.file);
	expect((await two.short()).map(([kind, title]) => [kind, title])).toEqual([["done", "a"]]);
	expect(await two.fresh()).toBe(1);
	expect((await two.rows({})).map(({ title }) => title)).toEqual(["asked", "a"]);
	// Nothing of a deleted session stays on the disk.
	two.bell.heard({ type: "sessionGone", session: "asked" });
	expect(readFileSync(one.file, "utf8")).not.toContain("asked");
	await two.bell.notices.put("news:1", { kind: "news", title: "New", text: "" });
	expect((await two.short()).length).toBe(2);
	expect((await one.short()).length).toBe(2);
});

test("two windows hear of the same end: one row, seen in both", async () => {
	const one = await program();
	const two = await program([], one.file);
	for (const { hears } of [one, two]) await hears({ id: "a", title: "Tests", state: "working" });
	for (const { hears } of [one, two]) await hears({ id: "a", state: "idle", ended: 50 });
	for (const { short } of [one, two]) expect((await short()).map(([kind, , , count]) => [kind, count])).toEqual([["done", 1]]);
	await two.bell.notices.seen("all");
	expect(await one.fresh()).toBe(0);
	// Both wrote it at the same moment, before either read.
	const row = { key: "x", mark: 7, kind: "failed", at: 7, since: 7, count: 1, session: null, schedule: null, project: null, title: "Twice", text: "", seen: false, settled: false };
	for (const id of ["b2", "b1"]) appendFileSync(one.file, `${JSON.stringify({ id, ...row })}\n`);
	for (const { rows } of [one, two]) expect((await rows({ kind: "failed" })).map(({ id }) => id)).toEqual(["b1"]);
});

test("the page: filters, and 200 at a time", async () => {
	const { bell, rows, file } = await program();
	const put = (n: number, more: object = {}) => JSON.stringify({ id: `r${n}`, key: `k${n}`, mark: n, kind: "done", at: n * 1_000, since: 0, count: 1, session: null, schedule: null, project: null, title: `Session ${n}`, text: "Finished", seen: false, settled: false, ...more });
	await bell.notices.put("first", { kind: "waits", title: "Café tests", text: "Asks you", project: "p" });
	appendFileSync(file, `${Array.from({ length: 450 }, (_, n) => put(n, n % 2 ? { seen: true, settled: true } : {})).join("\n")}\n`);
	const sizes: number[] = [];
	const seen = new Set<string>();
	for (let before: string | null = null, more = true; more; ) {
		const page = await bell.notices.list({}, before);
		sizes.push(page.rows.length);
		for (const { id } of page.rows) seen.add(id);
		more = page.more;
		before = page.rows.at(-1)?.id ?? null;
	}
	expect([sizes, seen.size]).toEqual([[200, 200, 51], 451]);
	expect((await rows({}))[1].title).toBe("Session 449");
	expect(Object.keys((await rows({}))[0])).not.toContain("mark");
	const count = async (about: Parameters<typeof rows>[0]) => (await rows(about)).length;
	expect([await count({ words: "cafe asks" }), await count({ kind: "waits" }), await count({ project: "p" }), await count({ since: 445_000 }), await count({ since: 440_000, unseen: true }), await count({ since: 440_000, open: true })]).toEqual([1, 1, 1, 6, 6, 6]);
});
