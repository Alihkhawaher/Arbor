/** Two programs on one data folder, and what is left by one that died. */

import { afterEach, expect, test } from "bun:test";
import { existsSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { Host } from "../api";
import { PROVIDER } from "../testing";
import { always, end, fails, kit, type Kit, tool, until, yes } from "./kit.test";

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

test("a message for a session that works in another window reaches it there, and can allow nothing", async () => {
	let go = () => {};
	const wait = tool("wait", { run: () => new Promise((done) => (go = () => done({ ok: true, text: "" }))) });
	const act = tool("do", { check: { needs: [{ why: "It must" }] } });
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
	const item = await one.waits(id);
	expect(JSON.stringify(one.models.requests[1])).toContain("From the other window");
	await one.backend.answer(id, item.id, yes);
	await one.rests(id);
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

test("the list is made again from the sessions when it is lost, and a broken file is kept", async () => {
	const one = await kit([{ text: "a" }]);
	const id = await one.start("Hello");
	await one.rests(id);
	await one.engine.close();
	rmSync(join(one.data, "sessions", "list.jsonl"));
	writeFileSync(join(one.data, "settings.json"), "{ broken");
	const two = await kit([], [], { data: one.data });
	expect((await two.backend.sessions()).map(({ id }) => id)).toEqual([id]);
	expect(await two.rows(id)).toEqual(["message: Hello", "text: a"]);
	await two.backend.set("rules.own", "x");
	expect(readdirSync(join(one.data, "settings.json.broken"))).toHaveLength(1);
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
				return [];
			},
			undo: async () => [],
			forget: async () => {},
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
