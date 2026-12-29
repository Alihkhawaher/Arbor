/** Two programs on one data folder, and what is left by one that died. */

import { afterEach, expect, test } from "bun:test";
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { CommandRunner, Host } from "../api";
import { PROVIDER, tempFolder } from "../testing";
import { Programs } from "./disk";
import { always, end, fails, kit, type Kit, sleep, tool, until, yes } from "./kit.test";
import { Store } from "./store";

afterEach(end);

test("two engines on one folder see each other's sessions, settings, projects and answers", async () => {
	const act = tool("do", { check: { needs: [{ why: "It must", again: { keys: ["do"], label: "for this", until: "ever" } }] } });
	const one = await kit([{ calls: [{ name: "do", args: {} }] }, { text: "Done." }], [act]);
	const two = await kit([{ text: "From two." }], [act], { data: one.data });
	const id = await one.start("Hello");
	await two.engine.backend.sessions();
	await until(async () => (await two.backend.sessions()).some((info) => info.id === id && info.state === "waitsForYou"), 5_000);
	expect((await two.tools(id))[0]).toMatchObject({ state: "running", output: "" });
	await fails(two.backend.answer(id, 1, yes), "another window");
	// It works there: here it can't be stopped, restored or taken away.
	await fails(two.backend.stop(id), "another window");
	await fails(two.backend.remove(id), "another window");
	await fails(two.backend.restore(id, 1, { files: false, chat: true }), "another window");
	await one.backend.answer(id, (await one.waits(id)).id, always);
	await one.rests(id);
	await until(async () => (await two.backend.allowed()).length === 1, 5_000);
	await two.backend.set("rules.own", "Two.");
	await until(async () => (await one.backend.settings()).values["rules.own"] === "Two.", 5_000);
	await Promise.all(
		[...Array(10)].map((_, n) => (n % 2 ? one : two).backend.saveProject({ id: "", name: `p${n}`, folder: one.folder })),
	);
	await until(async () => (await one.backend.projects()).length === 10 && (await two.backend.projects()).length === 10, 5_000);
	await until(async () => (await two.info(id)).state === "idle", 5_000);
	// At rest it can be used from either side.
	await two.page(id);
	await two.backend.send(id, { text: "Now here", files: [] });
	await two.rests(id);
	expect((await one.rows(id)).slice(-2)).toEqual(["message: Now here", "text: From two."]);
	await two.backend.remove(id);
	await until(async () => !(await one.backend.sessions()).length, 5_000);
}, 20_000);

test("a message for a session that works in another window reaches it there, as words from elsewhere", async () => {
	let go = () => {};
	const wait = tool("wait", { run: () => new Promise((done) => (go = () => done({ ok: true, text: "" }))) });
	const seen: boolean[] = [];
	const act = tool("do", { run: async (_, { foreign }) => (seen.push(foreign), { ok: true, text: "" }) });
	const one = await kit(
		[{ calls: [{ name: "wait", args: {} }] }, { calls: [{ name: "do", args: {} }] }, { text: "Done." }],
		[wait, act],
	);
	const two = await kit([], [], { data: one.data });
	const id = await one.start("Hello", { asking: "bypass" });
	await until(() => wait.ran.length);
	await until(async () => (await two.backend.sessions()).length === 1, 5_000);
	await two.backend.send(id, { text: "From the other window", files: [] });
	expect(two.models.requests).toHaveLength(0);
	go();
	await one.rests(id);
	expect(JSON.stringify(one.models.requests[1])).toContain("From the other window");
	expect(seen).toEqual([true]);
	expect(readdirSync(join(one.data, "sessions", id, "inbox"))).toEqual([]);
}, 20_000);

test("what a program held that is gone is free again", async () => {
	const one = await kit([{ text: "a" }, { text: "b" }]);
	const id = await one.start("Hello");
	await one.rests(id);
	const gone = "gone0";
	writeFileSync(join(one.data, "running", gone), "999999999");
	writeFileSync(join(one.data, "sessions", id, "lock"), gone);
	await one.backend.send(id, { text: "Go on", files: [] });
	await one.rests(id);
	expect(existsSync(join(one.data, "sessions", id, "lock"))).toBe(false);
});

test("the list is made again from the sessions when it is lost, and a broken file is told of and left as it is", async () => {
	const one = await kit([{ text: "a" }]);
	const id = await one.start("Hello");
	await one.rests(id);
	await one.engine.close();
	rmSync(join(one.data, "sessions", "list.jsonl"));
	writeFileSync(join(one.data, "settings.json"), "{ broken");
	const two = await kit([], [], { data: one.data });
	expect((await two.backend.sessions()).map(({ id }) => id)).toEqual([id]);
	expect(await two.rows(id)).toEqual(["message: Hello", "text: a"]);
	const path = join(one.data, "settings.json");
	await fails(two.backend.settings(), path);
	await fails(two.backend.set("rules.own", "x"), path);
	// A session can be made and chooses its model all the same.
	await two.backend.create({ folder: one.folder, model: { provider: PROVIDER.id, model: "small" } });
	expect(readFileSync(path, "utf8")).toBe("{ broken");
	// The page asks again by itself, when it breaks and when it is mended.
	const heard = () => two.events.filter((event) => event.type === "changed" && event.what === "settings").length;
	let before = heard();
	writeFileSync(path, "{}");
	await until(() => heard() > before, 5_000);
	await two.backend.settings();
	before = heard();
	writeFileSync(path, "null");
	await until(() => heard() > before, 5_000);
	writeFileSync(join(one.data, "providers.json"), "{}");
	await sleep(600);
	await fails(two.backend.providers(), "providers.json");
	const chat = await two.start("Hello", { model: { provider: "gone", model: "x" } });
	await two.rests(chat);
	expect((await two.rows(chat)).at(-1)).toContain("providers.json");
	writeFileSync(join(one.data, "providers.json"), "[]");
	writeFileSync(path, "{}");
}, 20_000);

test("what another window left: one that can't be read now stays, and what it says of the user isn't taken for theirs", async () => {
	const it = await kit([{ text: "a" }, { text: "b" }, { text: "c" }]);
	const id = await it.start("One");
	await it.rests(id);
	const inbox = join(it.data, "sessions", id, "inbox");
	mkdirSync(join(inbox, "a.json"), { recursive: true }); // Stands for a file that another program holds.
	writeFileSync(join(inbox, "b.json"), "{ no");
	const files = [join(it.folder, "keys.txt")];
	writeFileSync(join(inbox, "c.json"), JSON.stringify({ id: "x", message: { text: "Read it", files }, from: { by: "user" }, foreign: false, lead: "" }));
	const given: string[][] = [];
	it.models.send = ((send) => (...args: Parameters<typeof send>) => (given.push(it.host.attached(id)), send(...args)))(it.models.send);
	const own = [join(it.folder, "own.txt")];
	await it.backend.send(id, { text: "Two", files: own });
	await it.rests(id);
	expect((await it.rows(id)).slice(2).filter((row) => !row.startsWith("note")).sort()).toEqual(["message: Read it", "message: Two", "text: b"]);
	expect(given).toEqual([own]);
	expect(readdirSync(inbox)).toEqual(["a.json"]);
});

test("a file in a session's folder that is no message is put aside with a word, and stops no turn", async () => {
	const it = await kit([{ text: "a" }, { text: "b" }, { text: "c" }]);
	const id = await it.start("One");
	await it.rests(id);
	const folder = join(it.data, "sessions", id);
	const good = { id: "0000000000000000000", message: { text: "Good", files: [] }, from: { by: "user" }, foreign: false, lead: "" };
	const odd = [
		"", "null", "[]", { ...good, id: 5 }, { ...good, id: "../x" }, { ...good, lead: undefined }, { ...good, message: null }, { ...good, from: null },
		{ ...good, message: { text: "Odd", files: [5] } }, { ...good, message: { text: "Odd", files: "x" } }, { ...good, from: { by: "me" } },
		{ ...good, from: { by: "session" } }, { ...good, from: { by: "elsewhere", name: {} } },
	];
	mkdirSync(join(folder, "inbox"));
	odd.forEach((one, n) => writeFileSync(join(folder, "inbox", `${n}.json`), typeof one === "string" ? one : JSON.stringify(one)));
	writeFileSync(join(folder, "inbox", "good.json"), JSON.stringify(good));
	await it.backend.open(id);
	expect((await it.info(id)).queued.map(({ text }) => text)).toEqual(["Good"]);
	for (const text of ["Two", "Three"]) {
		await it.backend.send(id, { text, files: [] });
		expect((await it.rests(id)).state).toBe("idle");
	}
	const rows = await it.rows(id);
	expect(rows.filter((row) => !row.startsWith("note"))).toEqual(["message: One", "text: a", "message: Good", "message: Two", "text: b", "message: Three", "text: c"]);
	expect(rows.filter((row) => row.includes("isn't a message as Arbor writes them"))).toHaveLength(odd.length);
	expect([readdirSync(join(folder, "inbox")).length, readdirSync(join(folder, "inbox.odd")).length]).toEqual([0, odd.length]);
	expect((await it.info(id)).queued).toEqual([]);
});

test("what waits in a session's folder goes on waiting when the chat is only made shorter", async () => {
	const it = await kit([{ text: "a" }, { text: "b" }]);
	const id = await it.start("One");
	await it.rests(id);
	const inbox = join(it.data, "sessions", id, "inbox");
	mkdirSync(inbox);
	writeFileSync(join(inbox, "k.json"), JSON.stringify({ id: "0000000000000000000", message: { text: "Kept", files: [] }, from: { by: "user" }, foreign: false, lead: "" }));
	await it.backend.open(id);
	const waiting = async () => (await it.info(id)).queued.map(({ text }) => text);
	for (let n = 0; n < 2; n++) {
		await it.backend.compact(id);
		await it.rests(id);
		expect(await waiting()).toEqual(["Kept"]);
		expect(await it.rows(id)).not.toContain("message: Kept");
	}
	await it.backend.send(id, { text: "Two", files: [] });
	await it.rests(id);
	expect((await it.rows(id)).filter((row) => row.startsWith("message"))).toEqual(["message: One", "message: Kept", "message: Two"]);
	expect(await waiting()).toEqual([]);
});

test("what still waits when Arbor ends is there for the next one", async () => {
	const one = await kit([{ text: "a" }]);
	const id = await one.start("One");
	await one.rests(id);
	for (let n = 0; n < 200; n++) one.host.send(id, { text: `${n}`, files: [] }, { by: "session", session: "other" });
	const { id: item } = await (async () => (one.host.send(id, { text: "last", files: [] }, { by: "session", session: "other" }), one.waits(id)))();
	await one.backend.answer(id, item, { type: "question", text: "Not now" });
	await one.rests(id);
	expect((await one.info(id)).queued).toHaveLength(1);
	await one.engine.close();
	const two = await kit([{ text: "b" }], [], { data: one.data });
	await two.start("", {});
	await two.backend.send(id, { text: "Two", files: [] });
	await two.rests(id);
	expect(JSON.stringify(two.models.requests[0].messages)).toContain("last");
}, 20_000);

test("what waited when Arbor ended is shown as waiting after the next start, can be taken back, and goes in first", async () => {
	const commands: CommandRunner = { shell: async () => "bash", run: () => new Promise(() => {}) };
	const one = await kit([{ text: "a" }], [], { commands });
	const id = await one.start("One");
	await one.rests(id);
	const hooks = { UserPromptSubmit: [{ hooks: [{ type: "command", command: "guard" }] }] };
	mkdirSync(join(one.folder, ".arbor"));
	writeFileSync(join(one.folder, ".arbor", "hooks.json"), JSON.stringify({ hooks }));
	await one.backend.send(id, { text: "Two", files: [] });
	await one.backend.answer(id, (await one.waits(id)).id, { type: "question", text: "Run them" });
	for (const text of ["Three", "Four"]) {
		await sleep(5);
		await one.backend.send(id, { text, files: [] });
	}
	const texts = async (it: Kit) => (await it.info(id)).queued.map(({ text }) => text);
	await one.engine.close();
	rmSync(join(one.folder, ".arbor"), { recursive: true });
	const two = await kit([{ text: "b" }], [], { data: one.data });
	const other = await kit([], [], { data: one.data });
	await Promise.all([two.backend.open(id), other.backend.open(id)]);
	expect([await texts(two), await texts(other)]).toEqual(Array(2).fill(["Two", "Three", "Four"]));
	// The page hears of it, nothing begins by itself, and of two windows one gets it back.
	expect(two.events.some((event) => event.type === "session" && event.info.id === id && event.info.queued.length === 3)).toBe(true);
	expect(two.models.requests).toHaveLength(0);
	const three = (await two.info(id)).queued[1].id;
	expect(await other.backend.unqueue(id, three)).toEqual({ text: "Three", files: [] });
	expect(await two.backend.unqueue(id, three)).toBeNull();
	expect(await texts(two)).toEqual(["Two", "Four"]);
	await two.backend.send(id, { text: "Five", files: [] });
	await two.rests(id);
	expect((await two.rows(id)).filter((row) => row.startsWith("message"))).toEqual(["message: One", "message: Two", "message: Four", "message: Five"]);
	expect(await texts(two)).toEqual([]);
	await until(async () => !(await texts(other)).length, 5_000);
}, 20_000);

test("a long list of sessions is read without asking the disk for each line", () => {
	const data = join(tempFolder(), "data");
	const first = new Store(data);
	const kept = { id: "a", title: "", folder: data, project: null, origin: { by: "user" }, parent: null, model: null, thinking: "default", mode: "act", created: 1, updated: 1, usage: null, recorded: false };
	first.add(kept as never);
	writeFileSync(join(data, "sessions", "list.jsonl"), `${JSON.stringify({ kept, by: first.programs.id, state: "working" })}\n`.repeat(3_000));
	const { lives } = Programs.prototype;
	let asked = 0;
	Programs.prototype.lives = function (id) {
		asked++;
		return lives.call(this, id);
	};
	const second = new Store(data);
	Programs.prototype.lives = lives;
	expect(second.elsewhere.get("a")).toBe("working");
	expect(asked).toBeLessThan(10);
	second.close();
	first.close();
});

test("what one window changes of a session, the other doesn't write back", async () => {
	const one = await kit([{ text: "a" }]);
	const two = await kit([], [], { data: one.data });
	const id = await one.start("Hello");
	await one.rests(id);
	await until(async () => (await two.backend.sessions()).some((info) => info.id === id && info.state === "idle"), 5_000);
	await two.backend.change(id, { mode: "plan" });
	const job = { id: "one", kind: "command", title: "npm test", since: 1, until: null, log: null } as const;
	const end = one.host.addJob(id, job, () => {});
	expect((await one.info(id)).mode).toBe("plan");
	await until(async () => (await two.info(id)).state === "waitsForOthers", 5_000);
	expect((await two.info(id)).mode).toBe("plan");
	end();
}, 20_000);

test("a session that one window deletes ends in the other as well, whichever part fails at it", async () => {
	const heard: string[] = [];
	const sources = (name: string) => [
		{ tools: () => [], sessionGone: () => { throw new Error("It breaks"); } },
		{ tools: () => [], sessionGone: (id: string) => void heard.push(`${name} ${id}`) },
	];
	const hosts: Host[] = [];
	const parts = (name: string) => [{ tools: () => [], start: (host: Host) => void hosts.push(host) }, ...sources(name)];
	const one = await kit([{ text: "a" }], [], { sources: parts("one") });
	const two = await kit([], [], { data: one.data, sources: parts("two") });
	const id = await one.start("Hello");
	await one.rests(id);
	await until(async () => (await two.backend.sessions()).some((info) => info.id === id && info.state === "idle"), 5_000);
	const stopped: string[] = [];
	const job = (id: string) => ({ id, kind: "command", title: "npm run dev", since: 1, until: null, log: null }) as const;
	hosts[0].addJob(id, job("a"), () => { throw new Error("It breaks"); });
	hosts[0].addJob(id, job("b"), () => void stopped.push("b"));
	await two.backend.remove(id);
	await until(() => one.events.some(({ type }) => type === "sessionGone"), 5_000);
	expect(stopped).toEqual(["b"]);
	expect(heard.sort()).toEqual([`one ${id}`, `two ${id}`]);
	expect(two.events.filter(({ type }) => type === "sessionGone")).toHaveLength(1);
}, 20_000);

test("a note while a session's files are put back leaves its lock where it is", async () => {
	const locked: boolean[] = [];
	const it: Kit = await kit([{ text: "a" }], [], {
		checkpoints: {
			make: async () => null,
			restore: async () => {
				const lock = join(it.data, "sessions", id, "lock");
				locked.push(existsSync(lock));
				it.host.note(id, "I put them back.");
				locked.push(existsSync(lock));
				return { stayed: [], changed: [], mark: "" };
			},
		},
	});
	const id = await it.start("Hello");
	await it.rests(id);
	await it.backend.restore(id, 1, { files: true, chat: false });
	expect(locked).toEqual([true, true]);
	expect(existsSync(join(it.data, "sessions", id, "lock"))).toBe(false);
});

test("the parts hear of changed providers and settings, from their own window and from another", async () => {
	const heard: Record<string, string[]> = { one: [], two: [] };
	const part = (name: string) => ({
		source: {
			changed: (what: string) => {
				heard[name].push(what);
				if (what === "settings") throw new Error("It breaks");
			},
		},
	});
	const one = await kit([], [], part("one"));
	const two = await kit([], [], { ...part("two"), data: one.data });
	for (const list of Object.values(heard)) list.length = 0;
	await one.backend.saveProvider({ ...PROVIDER, id: "", name: "Another" }, {});
	expect([...new Set(heard.one)]).toEqual(["providers"]);
	await until(() => heard.two.includes("providers"), 5_000);
	await one.backend.saveProject({ id: "", name: "p", folder: one.folder });
	await one.backend.set("rules.own", "x");
	expect([...new Set(heard.one)]).toEqual(["providers", "settings"]);
	await until(() => heard.two.includes("settings"), 5_000);
	expect(heard.two).not.toContain("projects");
	expect(two.events.some((event) => event.type === "changed" && event.what === "settings")).toBe(true);
}, 20_000);

test("who begins with Arbor has the simplest view, who has sessions already keeps the steps, and what was chosen stays", async () => {
	const shows = async (it: { backend: { settings(): Promise<{ values: Record<string, unknown> }> } }) => (await it.backend.settings()).values["look.shows"];
	const one = await kit([{ text: "a" }], []);
	expect(await shows(one)).toEqual([]);
	await one.rests(await one.start("Hello"));
	expect(await shows(await kit([], [], { data: one.data }))).toEqual([]);
	// As a version before this one left it.
	await one.backend.set("look.shows", null);
	expect(await shows(await kit([], [], { data: one.data }))).toEqual(["steps", "changes", "numbers"]);
});
