/** What the history has of calls, turns and the user's own changes, and how it is listed. */

import { afterEach, describe, expect, test } from "bun:test";
import { existsSync, mkdirSync, readFileSync, rmSync, utimesSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { execFileSync } from "node:child_process";
import type { Changed, HistoryRow, ToolContext } from "../api";
import { tempFolder } from "../testing";
import { openTools } from "../tools";
import { always, end, fails, forever, kit as begin, tool, until, yes } from "./kit.test";

afterEach(end);

const DONE = { text: "Done." };
/** Without the row of the provider that the kit saves. */
const kit: typeof begin = async (...given) => {
	const made = await begin(...given);
	if (!given[2]?.data) await made.engine.history.forget(null);
	return made;
};
const call = (name: string, args: object = {}) => ({ calls: [{ name, args }] });
const file = (name: string): Changed => ({ kind: "file", name, path: name, state: "changed", added: 1, removed: 0, kept: true });
const all = async ({ engine }: Pick<Awaited<ReturnType<typeof begin>>, "engine">, about = {}) => (await engine.history.list(about, null)).rows;
const words = (rows: HistoryRow[]) => rows.map(({ what, state, by }) => `${what}: ${state}, ${by}`);
const line = (id: string, more: object = {}) => `${JSON.stringify({ row: { id, at: 1, session: null, item: 0, title: "Old", project: null, kind: "edit", what: `Edit ${id}`, state: "done", changed: [], more: 0, to: [], secrets: [], by: "itself", ...more } })}\n`;
/** A command that does something, and asks when `needs` says so. */
const command = (more: Parameters<typeof tool>[1] = {}) => tool("run", { kind: "command", check: { title: "npm test", changes: undefined }, ...more });

describe("What is in it", () => {
	test("what a call did, not what only read or was refused", async () => {
		const reads = tool("look"), runs = command({ run: async () => ({ ok: false, text: "No." }) });
		const asks = tool("gone", { kind: "edit", check: { title: "Delete a.txt", changes: ["a.txt"], needs: [{ why: "It goes" }] } });
		const k = await kit([call("look"), call("run"), call("gone"), DONE], [reads, runs, asks]);
		const id = await k.start("Go");
		await k.backend.answer(id, (await k.waits(id)).id, { ...yes, yes: false });
		await k.rests(id);
		const [row, ...others] = await all(k);
		expect(others).toEqual([]);
		const item = (await k.tools(id))[1].id;
		expect({ ...row, id: "", at: 0 }).toEqual({
			id: "", at: 0, session: id, item, title: "Go", project: null, kind: "command", what: "npm test", state: "failed", changed: [], more: 0, to: [], secrets: [], by: "itself",
		});
	});

	test("the files a call named are looked at, with their lines and what they are to the user", async () => {
		const writes = (path: string, detail = "@@ -1 +1,2 @@\n-a\n+b\n+c") => tool(path, {
			kind: "edit", check: { title: `Edit ${path}`, detail, detailKind: "diff", changes: [path] },
			run: async (_, { session }) => (path === "same.txt" || writeFileSync(join(session.folder, path), "new"), { ok: true, text: "" }),
		});
		const paths = ["a.txt", "same.txt", "AGENTS.md"];
		const k = await kit([...paths.map((path) => call(path)), DONE], paths.map((path) => writes(path)));
		await k.rests(await k.start("Go"));
		expect((await all(k)).map(({ changed }) => changed)).toEqual([
			[{ kind: "rules", name: "AGENTS.md", path: "AGENTS.md", state: "new", added: 2, removed: 1, kept: true }],
			[],
			[{ kind: "file", name: "a.txt", path: "a.txt", state: "new", added: 2, removed: 1, kept: true }],
		]);
		expect((await all(k, { kind: "rules" })).map(({ what }) => what)).toEqual(["Edit AGENTS.md"]);
	});

	test("what the tool told of a file it named counts alone, also when it fails then", async () => {
		const run = async (_: object, { session, did }: ToolContext) => {
			writeFileSync(join(session.folder, "a.txt"), "new");
			did({ changed: [file("a.txt")] });
			throw new Error("The disk is full.");
		};
		const k = await kit([call("edit"), DONE], [tool("edit", { kind: "edit", check: { title: "Edit a.txt", changes: ["a.txt"] }, run })]);
		await k.rests(await k.start("Go"));
		expect((await all(k)).map(({ state, changed }) => [state, changed])).toEqual([["failed", [file("a.txt")]]]);
	});

	test("what a tool tells counts, also from one that only reads, a hundred at most and plain files last", async () => {
		const many = Array.from({ length: 120 }, (_, at) => file(`${at}.txt`));
		const skill = { ...file("deploy"), kind: "skill" };
		const tells = tool("tells", { run: async (_, { did }) => (did({ changed: many }), did({ changed: [skill], to: "example.org", secret: "Shop" }), did({ to: "example.org" }), { ok: true, text: "" }) });
		const k = await kit([call("tells"), DONE], [tells]);
		await k.rests(await k.start("Go"));
		const [{ changed, more, to, secrets, state }] = await all(k);
		expect([changed.length, more, changed[0], to, secrets, state]).toEqual([100, 21, skill, ["example.org"], ["Shop"], "done"]);
	});

	test("the two texts of a change are in no list", async () => {
		const told = { ...file("Note"), kind: "memory", path: null, before: "a", after: "b", edit: null };
		const k = await kit([call("run"), DONE], [command({ run: async (_, { did }) => (did({ changed: [told] }), { ok: true, text: "" }) })]);
		await k.rests(await k.start("Go"));
		const [{ changed }] = await all(k);
		expect(changed).toEqual([{ ...file("Note"), kind: "memory", path: null }]);
	});

	test("who let it: the user, an earlier yes, a setting, Bypass", async () => {
		const need = { why: "It runs", again: { keys: ["run"], label: "to run", until: "session" as const } };
		const runs = command({ check: { title: "npm test", changes: undefined, needs: [need] } });
		const free = command({ check: { title: "free", changes: undefined, needs: [{ why: "It asks", allowedBy: "free.all" }] } });
		const other = tool("other", { check: { title: "other", changes: undefined, needs: [{ why: "It asks" }] } });
		const k = await kit([call("run"), call("run"), call("free"), DONE, call("other"), DONE], [runs, { ...free, name: "free" }, other], {
			source: { settings: [{ key: "free.all", page: "Approvals", label: "Free", help: "", kind: { type: "switch" }, default: true }] },
		});
		const id = await k.start("Go");
		await k.backend.answer(id, (await k.waits(id)).id, always);
		await k.rests(id);
		await k.backend.change(id, { asking: "bypass" });
		await k.backend.send(id, { text: "On", files: [] });
		await until(async () => (await all(k)).length === 4);
		await k.rests(id);
		expect(words(await all(k))).toEqual(["other: done, bypass", "free: done, setting", "npm test: done, earlier", "npm test: done, user"]);
	});

	test("a part changes its own settings and no others; the history leaves it to the part to say who did it", async () => {
		const settings = [{ key: "free.all", page: "Approvals", label: "Free", help: "", kind: { type: "switch" as const }, default: true }];
		const k = await kit([], [], { source: { settings } });
		k.host.set("free.all", false);
		expect(k.host.setting("free.all")).toBe(false);
		expect((await k.backend.settings()).values["free.all"]).toBe(false);
		expect(k.events.at(-1)).toEqual({ type: "changed", what: "settings" });
		expect(() => k.host.set("free.all", "no")).toThrow("can't have this value");
		expect(() => k.host.set("chat.compactAt", 50)).toThrow("no setting of this part's");
		expect(await all(k)).toEqual([]);
	});

	test("a call that is stopped has a row, and none while it runs; what it tells late counts", async () => {
		let context: ToolContext | undefined;
		const k = await kit([call("run")], [command({ run: (_, given) => ((context = given), forever(given)) })]);
		const id = await k.start("Go");
		await until(() => context);
		expect(await all(k)).toEqual([]);
		await k.backend.stop(id);
		await k.rests(id);
		expect(words(await all(k))).toEqual(["npm test: stopped, itself"]);
		context?.did({ to: "example.org" });
		expect((await all(k)).map(({ state, to }) => [state, to])).toEqual([["stopped", ["example.org"]]]);
	});

	test("what a turn's commands changed is a row at its end, by its message", async () => {
		const asked: number[] = [];
		const k = await kit([call("run"), DONE, DONE], [command()], { checkpoints: { changedIn: async (_, item) => (asked.push(item), [file("lock.json")]) } });
		const id = await k.start("Go");
		await k.rests(id);
		await until(async () => (await all(k)).length === 2);
		const [message] = (await k.backend.open(id)).items;
		const [row] = await all(k);
		expect([row.item, row.kind, row.changed]).toEqual([message.id, "command", [file("lock.json")]]);
		await k.backend.send(id, { text: "And?", files: [] });
		await k.rests(id);
		expect(asked).toEqual([message.id]); // A turn without a call changed nothing.
	});
});

describe("The user's own changes", () => {
	test("settings, but not how things look; a provider without what is in it", async () => {
		const k = await kit();
		const { backend } = k;
		await backend.set("rules.own", "Be brief.\nAsk first.");
		await backend.set("rules.own", "Be brief.\nAsk first.");
		await backend.set("chat.compactAt", 70);
		await backend.set("look.thinking", true);
		const [provider] = await backend.providers();
		await backend.saveProvider(provider, { key: "three-blue-horses" });
		k.host.userDid("Changed the server tides", [{ ...file("tides"), kind: "server", path: null, before: null, after: null, edit: null }]);
		const rows = await all(k, { who: "user" });
		expect(rows.map(({ what }) => what)).toEqual(["Changed the server tides", `Changed the provider ${provider.name}`, 'Changed "Make a long chat shorter at"', 'Changed "Your rules"']);
		expect(rows[3]).toMatchObject({ session: null, item: 0, title: "", project: null, kind: "own", by: "user", changed: [{ kind: "rules", name: "Your rules", added: 2, removed: 0 }] });
		expect((await all(k, { who: "sessions" }))).toEqual([]);
		expect((await all(k, { kind: "server" })).length).toBe(1);
		expect(readFileSync(join(k.data, "history.jsonl"), "utf8")).not.toContain("horses");
	});

	test("without a copy nothing is restored, neither the files nor the chat, and there is no row", async () => {
		const k = await kit([DONE], [], { checkpoints: { restore: async () => null } });
		const id = await k.start("Go");
		await k.rests(id);
		const { items } = await k.backend.open(id);
		for (const chat of [true, false]) await fails(k.backend.restore(id, items[0].id, { files: true, chat }), "There is no copy of the files");
		expect((await k.backend.open(id)).items).toEqual(items);
		expect(await all(k)).toEqual([]);
	});

	test("a restore of the files, and taking it back", async () => {
		const back = { stayed: [], changed: [file("a.txt")], mark: "m1" };
		const k = await kit([DONE], [], { checkpoints: { restore: async () => back, undo: async () => back } });
		const id = await k.start("Go");
		await k.rests(id);
		const [{ id: item }] = (await k.backend.open(id)).items;
		await k.backend.restore(id, item, { files: true, chat: false });
		await k.backend.undoRestore(id);
		await k.backend.restore(id, item, { files: false, chat: true }); // No file of it.
		const rows = await all(k, { who: "user", session: id });
		expect(rows.map(({ kind, what, changed }) => [kind, what, changed.length])).toEqual([["back", "Took back the last restore of the files", 1], ["back", 'Brought back the files from before "Go"', 1]]);
	});
});

describe("The way back", () => {
	const diff = "@@ -1 +1 @@\n-a\n+b";
	const edits = tool("edit", { kind: "edit", check: { title: "Edit a.txt", detail: diff, detailKind: "diff", changes: ["a.txt"] }, run: async (_, { did }) => (did({ changed: [file("a.txt")] }), { ok: true, text: "" }) });
	const newest = async (k: Awaited<ReturnType<typeof begin>>) => (await all(k))[0];

	test("a setting, there and back again", async () => {
		const k = await kit();
		const { backend, engine: { history } } = k;
		const value = async (key: string) => (await backend.settings()).values[key];
		await backend.set("rules.own", "Be brief.\nAsk first.");
		await backend.set("rules.own", "Be brief.\nAsk always.");
		const { id } = await newest(k);
		expect(await history.look(id, 0)).toEqual({ can: true, says: "Back to how it was before this change.", change: "@@ -2,1 +2,1 @@\n-Ask first.\n+Ask always." });
		expect(await value("rules.own")).toContain("always"); // Looking changes nothing.
		await history.bringBack(id, 0);
		expect(await value("rules.own")).toBe("Be brief.\nAsk first.");
		const back = await newest(k);
		expect(back).toMatchObject({ kind: "back", by: "user", what: "Brought back Your rules", changed: [{ kind: "rules", added: 1, removed: 1 }] });
		await history.bringBack(back.id, 0);
		expect(await value("rules.own")).toBe("Be brief.\nAsk always.");
		await backend.set("chat.compactAt", 70);
		const { id: last } = await newest(k);
		k.events.length = 0;
		await history.bringBack(last, 0);
		expect(await value("chat.compactAt")).toBe(85);
		expect(readFileSync(join(k.data, "settings.json"), "utf8")).not.toContain("compactAt"); // The default isn't kept.
		expect(k.events.some((event) => event.type === "changed" && event.what === "settings")).toBe(true);
	});

	test("not where it was changed again since, nor what nobody kept", async () => {
		const k = await kit();
		const { backend, engine: { history } } = k;
		await backend.set("rules.own", "One");
		const { id } = await newest(k);
		await backend.set("rules.own", "Two");
		expect((await history.look(id, 0)).can).toBe(false);
		await fails(history.bringBack(id, 0), "changed again since");
		expect((await backend.settings()).values["rules.own"]).toBe("Two");
		expect((await all(k)).length).toBe(2);
		await backend.removeProvider((await backend.providers())[0].id);
		expect(await history.look((await newest(k)).id, 0)).toMatchObject({ can: false, change: "" });
		await fails(history.bringBack("none", 0), "isn't in the history any more");
		await fails(history.bringBack(id, 1), "isn't in the history any more");
	});

	test("not what has no setting, was cut, or doesn't fit any more", async () => {
		const k = await kit();
		const { history } = k.engine;
		const told = (before: string, more: object = {}) => ({ changed: [{ ...file("It"), kind: "setting", path: null, before, after: "85", edit: null, ...more }] });
		writeFileSync(join(k.data, "history.jsonl"), line("a", told("70")) + line("b", { key: "chat.compactAt", ...told("70", { kept: false }) })
			+ line("c", { key: "chat.compactAt", ...told("7000") }) + line("d", { key: "chat.compactAt", ...told("70") }));
		const said = await Promise.all(["a", "b", "c", "d"].map(async (id) => (await history.look(id, 0)).says));
		["on its own page", "didn't keep", "doesn't take", "Back to"].forEach((words, n) => expect(said[n]).toContain(words));
	});

	test("a file: the checkpoints say what it means and do it, by the message and then by the mark", async () => {
		const asked: unknown[] = [];
		const k = await kit([call("edit"), DONE], [edits], { checkpoints: { bringBack: async (_, from, path, does) => (asked.push([from, path, does]), { can: true, says: "Back.", change: "the turn", ...(does && { mark: "m1" }) }) } });
		const { history } = k.engine;
		const session = await k.start("Go");
		await k.rests(session);
		const [message] = (await k.backend.open(session)).items;
		const { id } = await newest(k);
		expect(await history.look(id, 0)).toMatchObject({ can: true, says: "Back.", change: diff });
		await history.bringBack(id, 0);
		const back = await newest(k);
		expect(back).toMatchObject({ kind: "back", session, what: "Brought back a.txt", changed: [{ ...file("a.txt"), added: 0, removed: 1 }] });
		expect((await history.look(back.id, 0)).change).toBe("the turn");
		expect(asked).toEqual([[message.id, "a.txt", false], [message.id, "a.txt", true], ["m1", "a.txt", false]]);
	});

	test("no file while its session works, none of a deleted one, and none that the checkpoints refuse", async () => {
		const asked: boolean[] = [];
		const k = await kit([call("edit"), DONE, call("run")], [edits, command({ run: (_, context) => forever(context) })], { checkpoints: { bringBack: async (_, __, ___, does) => (asked.push(does), { can: false, says: "Something else changed it.", change: "" }) } });
		const { history } = k.engine;
		const session = await k.start("Go");
		await k.rests(session);
		const { id } = await newest(k);
		await fails(history.bringBack(id, 0), "Something else changed it.");
		expect((await all(k)).length).toBe(1);
		await k.backend.send(session, { text: "On", files: [] });
		await until(async () => (await k.info(session)).state === "working");
		expect(await history.look(id, 0)).toMatchObject({ can: false, change: diff });
		await fails(history.bringBack(id, 0), "The session is working");
		expect(asked).toEqual([true]);
		await k.backend.remove(session);
		expect((await history.look(id, 0)).says).toContain("deleted");
		await fails(history.bringBack(id, 0), "deleted");
	});
});

describe("With the real tools", () => {
	test("each file of a turn goes back by itself, and there again; what a command changed is in the list, too", async () => {
		const folder = tempFolder();
		const git = (...args: string[]) => execFileSync("git", ["-c", "user.name=A", "-c", "user.email=a@example.org", "-c", "core.autocrlf=false", ...args], { cwd: folder });
		const at = (name: string) => join(folder, name);
		for (const name of ["a.txt", "b.txt"]) writeFileSync(at(name), "old\n");
		git("init", "-q"), git("add", "."), git("commit", "-qm", "First");
		const data = join(tempFolder(), "data");
		const { source, checkpoints } = openTools({ data, files: join(import.meta.dirname, "..", "tools", "files") });
		const { make, restore, undo, forget, changedIn, bringBack } = checkpoints;
		const real = Object.fromEntries(Object.entries({ make, restore, undo, forget, changedIn, bringBack }).map(([name, does]) => [name, (does as () => unknown).bind(checkpoints)]));
		const k = await begin([call("edit", { file_path: "a.txt", old_string: "old", new_string: "new" }), call("run_shell_command", { command: "echo new > b.txt" }), DONE], [], { data, source, checkpoints: real });
		await k.engine.history.forget(null);
		const { history } = k.engine;
		const id = await k.start(undefined, { folder });
		await k.backend.change(id, { asking: "bypass" });
		await k.backend.send(id, { text: "Go", files: [] });
		await until(async () => (await all(k)).length === 3, 20_000);
		await k.rests(id);
		const [turn, command, edit] = await all(k);
		expect([edit, command, turn].map(({ kind, changed }) => [kind, ...changed.map(({ name, state }) => `${name} ${state}`)])).toEqual([["edit", "a.txt changed"], ["command"], ["command", "b.txt changed"]]);
		const is = () => ["a.txt", "b.txt"].map((name) => readFileSync(at(name), "utf8").trim());
		for (const [row, one, both] of [[edit, "a.txt", ["old", "new"]], [turn, "b.txt", ["old", "old"]]] as const) {
			const way = await history.look(row.id, 0);
			expect(way.can).toBe(true);
			expect(way.change).toContain("+new");
			await history.bringBack(row.id, 0);
			expect(is()).toEqual([...both]);
			expect((await all(k))[0]).toMatchObject({ kind: "back", what: `Brought back ${one}` });
		}
		await history.bringBack((await all(k))[0].id, 0);
		expect(is()).toEqual(["old", "new"]);
		// What the user wrote since stays, and the reason is told.
		writeFileSync(at("b.txt"), "mine");
		expect((await history.look(turn.id, 0)).can).toBe(false);
		await fails(history.bringBack(turn.id, 0), "Something else changed it since");
		expect(is()).toEqual(["old", "mine"]);
	}, 60_000);
});

describe("The list", () => {
	test("comes in pages, and by words, project, and what it did", async () => {
		const k = await kit();
		writeFileSync(join(k.data, "history.jsonl"), Array.from({ length: 450 }, (_, at) => line(`r${at}`)).join("")
			+ line("c", { kind: "command", what: "npm test", project: "p" }) + line("l", { to: ["Harbour.example"] }) + line("e", { changed: [file("src/due.ts")] }));
		const { history } = k.engine;
		const pages: number[] = [], seen = new Set<string>();
		for (let before: string | null = null; pages.length < 9; ) {
			const { rows, more } = await history.list({}, before);
			pages.push(rows.length);
			for (const { id } of rows) seen.add(id);
			before = rows.at(-1)!.id;
			if (!more) break;
		}
		expect([pages, seen.size]).toEqual([[200, 200, 53], 453]);
		const ids = async (about: object) => (await all(k, about)).map(({ id }) => id);
		expect(await Promise.all([{ words: "harbour" }, { words: " DUE.ts" }, { project: "p" }, { only: "commands" }, { only: "left" }, { only: "changes" }].map(ids)))
			.toEqual([["l"], ["e"], ["c"], ["c"], ["l"], ["e"]]);
	});

	test("holds up after a crash: half a line, a line of a later Arbor, and a call that never ended", async () => {
		const k = await kit();
		const path = join(k.data, "history.jsonl");
		writeFileSync(path, line("a") + line("b", { state: "stopped" }) + '{"later":1}\n{"row":{"id":"d","what":"No more"}}\n{"row":{"id":"c"');
		await k.backend.set("rules.own", "Be brief.");
		expect((await all(k)).map(({ what, state }) => [what, state])).toEqual([['Changed "Your rules"', "done"], ["Edit b", "stopped"], ["Edit a", "done"]]);
	});

	test("it is written under the lock of its file, which a program that crashed doesn't hold for ever", async () => {
		const k = await kit();
		const lock = join(k.data, "history.jsonl.lock");
		writeFileSync(lock, "");
		utimesSync(lock, 1, 1);
		await k.backend.set("rules.own", "Be brief.");
		expect((await all(k)).length).toBe(1);
		expect(existsSync(lock)).toBe(false);
	});

	test("two windows write one list, and each has the rows of both", async () => {
		const one = await kit([...Array.from({ length: 8 }, (_, path) => call("run", { path: `${path}` })), DONE], [command()]);
		const two = await kit([...Array.from({ length: 8 }, (_, path) => call("run", { path: `${path}` })), DONE], [command()], { data: one.data });
		await Promise.all([one, two].map(async (k) => k.rests(await k.start("Go"))));
		await until(async () => (await all(one)).length === 16 && (await all(two)).length === 16);
		expect((await all(one)).every(({ state }) => state === "done")).toBe(true);
	});

	test("a call that runs in another window isn't in it yet", async () => {
		let runs = false;
		const one = await kit([call("run")], [command({ run: (_, context) => ((runs = true), forever(context)) })]);
		const two = await kit([], [], { data: one.data });
		const id = await one.start("Go");
		await until(() => runs);
		await one.engine.history.list({}, null);
		await until(async () => (await two.backend.sessions()).some((one) => one.id === id && one.state === "working"));
		expect(await all(two)).toEqual([]);
		await one.backend.stop(id);
		await until(async () => (await all(two)).length === 1);
	});

	test("a row stays when its session goes, with its name; forgetting takes those of one session, or all", async () => {
		const k = await kit([call("run"), DONE, call("run"), DONE], [command()]);
		const id = await k.start("Go");
		await k.rests(id);
		const other = await k.start("Other");
		await k.rests(other);
		await k.backend.change(id, { title: "New name" });
		expect((await all(k, { session: id }))[0].title).toBe("New name");
		await k.backend.remove(id);
		expect((await all(k)).map(({ title }) => title)).toEqual(["Other", "Go"]);
		await k.engine.history.forget(id);
		expect((await all(k)).map(({ title }) => title)).toEqual(["Other"]);
		expect(readFileSync(join(k.data, "history.jsonl"), "utf8")).not.toContain(id);
		await k.engine.history.forget(null);
		expect(await all(k)).toEqual([]);
	});

	test("a stopped call is still one after the list was written anew", async () => {
		const k = await kit([call("run"), call("run")], [command({ run: (_, context) => forever(context) })]);
		const id = await k.start("Go");
		await until(async () => (await k.tools(id))[0]?.state === "running");
		await k.backend.stop(id);
		await k.rests(id);
		const before = await all(k);
		await k.engine.history.forget("none");
		expect(await all(k)).toEqual(before);
	});

	test("the pages hear of a new row", async () => {
		const k = await kit([call("run"), DONE], [command()]);
		await k.rests(await k.start("Go"));
		await until(() => k.events.some((event) => event.type === "changed" && event.what === "history"));
	});

	test("a disk that can't write it stops no call", async () => {
		const k = await kit([call("run"), DONE], [command()]);
		rmSync(join(k.data, "history.jsonl"), { force: true });
		const said = console.error;
		const heard: string[] = [];
		console.error = (text: string) => void heard.push(text);
		try {
			mkdirSync(join(k.data, "history.jsonl"));
			const id = await k.start("Go");
			expect((await k.rests(id)).state).toBe("idle");
			await until(() => heard.some((text) => text.includes("The history couldn't be written")));
		} finally {
			console.error = said;
		}
	});
});
