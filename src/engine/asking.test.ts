import { afterEach, expect, test } from "bun:test";
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { Check, Need, SessionChange } from "../api";
import { always, end, fails, forever, kit, type Kit, sleep, tool, until, yes } from "./kit.test";

afterEach(end);

const again = (key: string, until: "ever" | "project" | "session" = "session") => ({ keys: [key], label: `for ${key}`, until });
const ask: Need = { why: "It changes a file", again: again("edit") };
const one = (name = "do") => ({ calls: [{ name, args: {} }] });
const done = { text: "Done." };

/** One call with these needs in a session like this; whether it asked. */
async function asks(needs: Need[], session: SessionChange = {}, prepare: (it: Kit) => unknown = () => {}) {
	const act = tool("do", { check: { needs }, kind: "edit" });
	const it = await kit([one(), done], [act], {
		source: {
			settings: [{ key: "do.freely", page: "Tools", label: "Freely", help: "", kind: { type: "switch" }, default: false }],
		},
	});
	await prepare(it);
	const id = await it.start(undefined, { mode: session.mode });
	if (session.asking) await it.backend.change(id, { asking: session.asking });
	await it.backend.send(id, { text: "Go", files: [] });
	await until(async () => ["waitsForYou", "idle", "failed"].includes((await it.info(id)).state));
	const { state } = await it.info(id);
	const [item] = await it.tools(id);
	return { it, id, act, asked: state === "waitsForYou", item, ran: act.ran.length };
}

test("Auto asks, Bypass doesn't, but for what is final; a switch in the settings settles a need in both", async () => {
	expect(await asks([])).toMatchObject({ asked: false, ran: 1 });
	expect(await asks([ask])).toMatchObject({
		asked: true,
		ran: 0,
		item: { ask: { type: "approval", why: ["It changes a file"], again: "for edit" } },
	});
	expect(await asks([ask], { asking: "bypass" })).toMatchObject({ asked: false, ran: 1 });
	expect(await asks([{ ...ask, always: true }], { asking: "bypass" })).toMatchObject({ asked: false, ran: 1 });
	expect(await asks([ask, { why: "It is gone for good", final: true }], { asking: "bypass" })).toMatchObject({
		asked: true, ran: 0, item: { ask: { type: "approval", why: ["It is gone for good"], again: null, warns: true } },
	});
	const freely = (it: Kit) => it.backend.set("do.freely", true);
	expect(await asks([{ ...ask, allowedBy: "do.freely", always: true }], {}, freely)).toMatchObject({ asked: false, ran: 1 });
	expect(await asks([{ ...ask, allowedBy: "do.freely" }])).toMatchObject({ asked: true, ran: 0 });
});

test("Auto and Secure ask for each of these needs, and show all of them, whatever Bypass makes of it", async () => {
	for (const asking of ["auto", "secure"] as const) {
		expect((await asks([ask], { asking })).item.ask).toEqual({ type: "approval", why: [ask.why], again: "for edit" });
		expect((await asks([{ ...ask, always: true }], { asking })).item.ask).toEqual({ type: "approval", why: [ask.why], again: "for edit", warns: true });
		const all = (await asks([ask, { why: "It goes out", always: true }, { why: "It is gone for good", always: true, final: true }], { asking })).item.ask;
		expect(all).toEqual({ type: "approval", why: [ask.why, "It goes out", "It is gone for good"], again: null, warns: true });
	}
});

test("in Bypass the model is told what to do instead, and nobody is asked", async () => {
	const { asked, ran, item } = await asks([{ why: "It deletes", instead: "Move it to the trash.", final: true }], {
		asking: "bypass",
	});
	expect([asked, ran, item.state, item.output]).toEqual([false, 0, "refused", "Move it to the trash."]);
});

test("plan mode refuses what isn't for it, without asking, also in Bypass", async () => {
	const act = tool("do", { check: { inPlan: "Changes files.", needs: [ask] } });
	const it = await kit([one(), { text: "The plan: do it." }, one(), done], [act]);
	const id = await it.start("Plan it", { mode: "plan", asking: "bypass" });
	await it.rests(id);
	expect((await it.tools(id))[0]).toMatchObject({
		state: "refused",
		output: "Refused, as the session is in plan mode. Changes files.",
	});
	expect(await it.backend.carryOut(id, { text: "", files: [] })).toBe(true);
	expect((await it.rests(id)).mode).toBe("act");
	expect(act.ran).toHaveLength(1);
	expect((await it.rows(id)).includes("message: Carry out the plan.")).toBe(true);
	expect(JSON.stringify(it.models.requests[2].messages.at(-1))).toContain("agrees to it: carry it out now");
	expect(await it.backend.carryOut(id, { text: "", files: [] })).toBe(false);
});

test("a yes, a no, and a no with words", async () => {
	const replies = [{ ...yes }, { ...yes, yes: false }, { ...yes, yes: false, words: "Use the other file" }];
	const act = tool("do", { check: { needs: [ask] } });
	const it = await kit([{ calls: [...one().calls, ...one().calls, ...one().calls] }, done], [act]);
	const id = await it.start("Go");
	for (const reply of replies) await it.backend.answer(id, (await it.waits(id)).id, reply);
	await it.rests(id);
	const [first, second, third] = await it.tools(id);
	expect([first.state, second.state, third.state]).toEqual(["done", "refused", "refused"]);
	expect(third.output).toContain("In their words: Use the other file");
	expect(act.ran).toHaveLength(1);
});

test("a turn's time is kept without the waits for the user, however many wait at once, also when it is stopped", async () => {
	const slow = tool("slow", { run: async () => (await sleep(150), { ok: true, text: "" }) });
	const act = tool("do", { check: { needs: [ask], changes: [] } });
	const it = await kit([{ calls: [{ name: "slow", args: {} }] }, { calls: [...one().calls, ...one().calls] }, done, one()], [slow, act]);
	const id = await it.start("Go");
	await until(async () => (await it.tools(id)).filter(({ state }) => state === "waits").length === 2);
	expect((await it.info(id)).turn).toBeUndefined();
	await sleep(700);
	const [, first, second] = await it.tools(id);
	await it.backend.answer(id, first.id, yes);
	await sleep(700);
	await it.backend.answer(id, second.id, yes);
	const { turn, ended, updated } = await it.rests(id);
	expect(ended! - updated).toBeGreaterThan(1_400); // With the waits, unlike `turn`.
	expect(ended).toBeLessThan(Date.now() + 1);
	expect(turn).toBeGreaterThan(139);
	expect(turn).toBeLessThan(1100);
	await it.backend.send(id, { text: "More", files: [] });
	await it.waits(id);
	expect(await it.info(id)).toMatchObject({ turn: turn!, ended: ended! });
	await sleep(700);
	await it.backend.stop(id);
	const { turn: stopped, ended: last } = await it.rests(id);
	expect(last).toBeGreaterThan(ended!);
	expect(stopped).toBeLessThan(650);
	expect(stopped).not.toBe(turn);
	await it.engine.close();
	const later = await kit([], [], { data: it.data });
	expect(await later.info(id)).toMatchObject({ turn: stopped!, ended: last! });
});

test("lasting answers: for the session, the project's folder, or ever, until the user takes them back", async () => {
	const act = tool("do", {
		check: (args) => ({
			title: "do",
			inPlan: true,
			changes: [],
			needs: [{ why: "It must", again: again(`do:${args.until}`, args.until as "ever") }],
		}),
	});
	const calls = (until: string) => ({ calls: [{ name: "do", args: { until } }] });
	const it = await kit(
		[
			calls("session"),
			calls("session"),
			calls("project"),
			calls("ever"),
			done,
			...["session", "project", "ever"].flatMap((until) => [calls(until), done]),
		],
		[act],
	);
	const id = await it.start("Go");
	for (const n of [0, 1, 2]) {
		void n;
		await it.backend.answer(id, (await it.waits(id)).id, always);
	}
	await it.rests(id);
	expect(act.ran).toHaveLength(4);
	expect(await it.backend.allowed()).toEqual([
		{ key: "do:project", label: "for do:project", folder: it.folder }, { key: "do:ever", label: "for do:ever", folder: null },
	]);
	// Another session in the same folder has all but what was for that session.
	const other = await it.start("Go");
	await it.backend.answer(other, (await it.waits(other)).id, yes);
	await it.rests(other);
	await it.backend.send(other, { text: "Next", files: [] });
	await it.rests(other);
	expect(act.ran).toHaveLength(6);
	await it.backend.forbid("do:ever", null);
	await it.backend.send(other, { text: "Next", files: [] });
	await it.waits(other);
	expect(act.ran).toHaveLength(6);
	await it.backend.stop(other);
});

test("`once` is for the rest of the session with a plain yes; all needs have to be settled", async () => {
	const act = tool("do", {
		check: {
			needs: [
				{ why: "One", again: again("one"), once: true },
				{ why: "Two", again: again("two") },
			],
		},
	});
	const it = await kit([one(), one(), done], [act]);
	const id = await it.start("Go");
	const first = await it.waits(id);
	expect(first.ask).toMatchObject({ why: ["One", "Two"], again: "for one and for two" });
	await it.backend.answer(id, first.id, yes);
	await until(() => act.ran.length === 1);
	const second = await it.waits(id);
	expect(second.ask).toMatchObject({ why: ["Two"] });
	await it.backend.answer(id, second.id, yes);
	await it.rests(id);
});

test("while it asks, a switch to Bypass lets it go on, a switch to plan refuses it, a switch in the settings settles it", async () => {
	const switches: [(it: Kit, id: string) => Promise<void>, string][] = [
		[(it, id) => it.backend.change(id, { asking: "bypass" }), "done"],
		[(it, id) => it.backend.change(id, { mode: "plan" }), "refused"],
		[(it) => it.backend.set("do.freely", true), "done"],
	];
	await Promise.all(
		switches.map(async ([change, state]) => {
			const act = tool("do", { check: { inPlan: "Changes files.", needs: [{ ...ask, allowedBy: "do.freely" }] } });
			const settings = [
				{ key: "do.freely", page: "Tools", label: "Freely", help: "", kind: { type: "switch" as const }, default: false },
			];
			const it = await kit([one(), done], [act], { source: { settings } });
			const id = await it.start("Go");
			await it.waits(id);
			await change(it, id);
			await it.rests(id);
			expect((await it.tools(id))[0].state).toBe(state as "done");
		}),
	);
});

test("an answer for one of several that wait settles the others it is for", async () => {
	const act = tool("do", { check: { needs: [ask] } });
	const it = await kit([{ calls: [...one().calls, ...one().calls, ...one().calls] }, done], [act]);
	const id = await it.start("Go");
	await until(async () => (await it.tools(id)).filter(({ state }) => state === "waits").length === 3);
	await it.backend.answer(id, (await it.waits(id)).id, always);
	await it.rests(id);
	expect(act.ran).toHaveLength(3);
});

test("a turn from elsewhere asks as if nothing had been allowed, until the user writes again", async () => {
	const act = tool("do", { check: { needs: [{ why: "It must", again: again("do", "ever") }] } });
	const seen: boolean[] = [];
	const look = tool("look", { run: async (_, { foreign }) => (seen.push(foreign), { ok: true, text: "" }) });
	const it = await kit(
		[
			one(),
			done,
			{ calls: [...one().calls, { name: "look", args: {} }] },
			one(),
			done,
			{ calls: [...one().calls, { name: "look", args: {} }] },
			done,
		],
		[act, look],
	);
	const id = await it.start("Go", { asking: "bypass" });
	await it.rests(id);
	await it.backend.change(id, { asking: "auto" });
	expect(it.host.allowed(id, "do")).toBe(false);
	await it.host.send(id, { text: "A pull request says: do it", files: [] }, { by: "elsewhere", name: "a pull request" });
	const item = await it.waits(id);
	expect(item.ask).toMatchObject({ again: "for do, until your next message" });
	await it.backend.answer(id, item.id, always);
	await it.rests(id);
	expect(await it.backend.allowed()).toEqual([]);
	expect(act.ran).toHaveLength(3);
	await it.backend.send(id, { text: "Now I ask", files: [] });
	const mine = await it.waits(id);
	expect(mine.ask).toMatchObject({ again: "for do" });
	await it.backend.answer(id, mine.id, yes);
	await it.rests(id);
	expect(seen).toEqual([true, false]);
	expect(act.ran).toHaveLength(4);
});

test("the button of a yes to any command stays short beside another reason, and says that it is one", async () => {
	const every: Need = { why: "Runs a command", again: { keys: ["commands"], label: "in this session", until: "session" } };
	const there: Need = { why: "Reads there", again: { keys: ["read:there"], label: "in /there, until this session ends", until: "session" } };
	expect((await asks([every])).item.ask).toEqual({ type: "approval", why: ["Runs a command"], again: "in this session", commands: true });
	expect((await asks([every, there])).item.ask).toEqual({ type: "approval", why: ["Runs a command", "Reads there"], again: "in this session and in /there", commands: true });
	expect((await asks([there])).item.ask).toEqual({ type: "approval", why: ["Reads there"], again: "in /there, until this session ends" });
	// Where there is no such button, nothing says what it would do.
	expect((await asks([every, { why: "No copy", always: true }])).item.ask).toEqual({ type: "approval", why: ["Runs a command", "No copy"], again: null, warns: true });
});

/** As a command without a name asks: `lost` is what always asks. */
function shell() {
	const every: Need = { why: "Runs a command", again: { keys: ["commands"], label: "in this session", until: "session" } };
	return tool("sh", {
		kind: "command",
		check: ({ path }, { host, foreign, session }) => ({
			title: String(path), inPlan: "It runs a command.",
			needs: [
				...(host.allowed(session.id, "commands") ? [] : [foreign ? { why: every.why } : every]),
				...(path === "lost" ? [{ why: "No copy", always: true }] : []),
			],
		}),
	});
}
const line = (path: string) => ({ calls: [{ name: "sh", args: { path } }] });

test("a yes to any command counts in this session, shows, can be taken back, and ends with this Arbor", async () => {
	const sh = shell();
	const it = await kit([line("one"), line("two"), line("lost"), done, line("three"), done], [sh]);
	const id = await it.start("Go");
	const first = await it.waits(id);
	expect((await it.info(id)).commands).toBe(false);
	await it.backend.answer(id, first.id, always);
	await until(async () => (await it.tools(id)).at(-1)?.title === "lost" && (await it.info(id)).state === "waitsForYou");
	expect(sh.ran.map(({ path }) => path)).toEqual(["one", "two"]);
	expect((await it.waits(id)).ask).toMatchObject({ why: ["No copy"], again: null });
	const told = () => it.events.findLast((event) => event.type === "session" && event.info.id === id);
	expect(told()).toMatchObject({ info: { commands: true } });
	await it.backend.answer(id, (await it.waits(id)).id, yes);
	await it.rests(id);
	expect(await it.backend.allowed()).toEqual([]);

	await it.backend.change(id, { mode: "plan" });
	expect((await it.info(id)).commands).toBe(true);
	await it.backend.change(id, { mode: "act", commands: false });
	expect(told()).toMatchObject({ info: { commands: false } });
	for (const wrong of [true, "false", 0]) await fails(it.backend.change(id, { commands: wrong } as unknown as SessionChange), "Only your answer");
	expect((await it.info(id)).commands).toBe(false);
	await it.backend.send(id, { text: "More", files: [] });
	await it.backend.answer(id, (await it.waits(id)).id, always);
	await it.rests(id);
	expect((await it.info(id)).commands).toBe(true);

	expect(readFileSync(join(it.data, "sessions", "list.jsonl"), "utf8")).not.toContain('"commands"');
	const other = await kit([], [], { data: it.data });
	expect((await other.info(id)).commands).toBe(false);
	await it.engine.close();
	const later = await kit([line("four"), done], [shell()], { data: it.data });
	expect((await later.info(id)).commands).toBe(false);
	await later.backend.send(id, { text: "Again", files: [] });
	expect((await later.waits(id)).title).toBe("four");
});

test("a yes to any command that stands in the file of lasting answers is none, and none gets there", async () => {
	const kept = [{ key: "commands", label: "for any command", folder: null }, { key: "do", label: "for do", folder: null }];
	const it = await kit();
	writeFileSync(join(it.data, "allowed.json"), JSON.stringify(kept));
	const late = tool("late", { check: { needs: [{ why: "It must", again: again("commands", "ever") }] } });
	const later = await kit([line("one"), done, { calls: [{ name: "late", args: {} }] }, done], [shell(), late], { data: it.data });
	const id = await later.start("Go");
	expect((await later.waits(id)).title).toBe("one");
	expect([later.host.allowed(id, "commands"), later.host.allowed(id, "do"), (await later.info(id)).commands]).toEqual([false, true, false]);
	await later.backend.answer(id, (await later.waits(id)).id, yes);
	await later.rests(id);
	// Not even when a tool asks for a yes that lasts.
	writeFileSync(join(it.data, "allowed.json"), "[]");
	await sleep(600);
	await later.backend.send(id, { text: "More", files: [] });
	await later.backend.answer(id, (await later.waits(id)).id, always);
	await later.rests(id);
	expect(await later.backend.allowed()).toEqual([]);
});

test("taken back while a call waits for another answer, the call asks for both", async () => {
	for (const how of ["yes", "no", "plan"]) {
		const sh = shell();
		const it = await kit([line("one"), line("lost"), done], [sh]);
		const id = await it.start("Go");
		await it.backend.answer(id, (await it.waits(id)).id, always);
		await until(async () => (await it.tools(id)).at(-1)?.ask?.type === "approval" && (await it.tools(id)).length === 2);
		expect((await it.waits(id)).ask).toMatchObject({ why: ["No copy"] });
		await it.backend.change(id, { commands: false });
		await until(async () => JSON.stringify((await it.tools(id)).at(-1)?.ask).includes("Runs a command"));
		expect((await it.waits(id)).ask).toMatchObject({ why: ["Runs a command", "No copy"], again: null, warns: true });
		expect(sh.ran).toHaveLength(1);
		if (how === "plan") await it.backend.change(id, { mode: "plan" });
		else await it.backend.answer(id, (await it.waits(id)).id, { ...yes, yes: how === "yes" });
		await it.rests(id);
		expect([how, sh.ran.length, (await it.tools(id)).at(-1)!.state]).toEqual([how, how === "yes" ? 2 : 1, how === "yes" ? "done" : "refused"]);
	}
});

test("taken back while a turn runs, the next command asks again; one that waits already is answered by no yes to another", async () => {
	let go = () => {};
	const sh = shell();
	const { run } = sh;
	sh.run = (args, context) => (args.path === "slow" ? (sh.ran.push(args), new Promise((end) => (go = () => end({ ok: true, text: "" })))) : run(args, context));
	const it = await kit([line("one"), line("slow"), line("two"), done], [sh]);
	const id = await it.start("Go");
	await it.backend.answer(id, (await it.waits(id)).id, always);
	await until(() => sh.ran.length === 2);
	await it.backend.change(id, { commands: false });
	go();
	expect((await it.waits(id)).title).toBe("two");
	expect(sh.ran).toHaveLength(2);
	await it.backend.answer(id, (await it.waits(id)).id, yes);
	await it.rests(id);

	const beside = shell();
	const { check } = beside;
	beside.check = async (args, context) => ({ ...(await check(args, context)), changes: [] }); // So that both ask at once.
	const both = await kit([{ calls: [...line("one").calls, ...line("two").calls] }, done], [beside]);
	const other = await both.start("Go");
	await until(async () => (await both.tools(other)).filter(({ state }) => state === "waits").length === 2);
	await both.backend.answer(other, (await both.tools(other))[0].id, always);
	await until(() => beside.ran.length === 1);
	await sleep(50);
	expect((await both.tools(other)).map(({ title, state }) => [title, state])).toEqual([["one", "done"], ["two", "waits"]]);
	await both.backend.answer(other, (await both.tools(other))[1].id, yes);
	await both.rests(other);
});

test("the event that follows a yes to any command says it at once", async () => {
	let go = () => {};
	const sh = shell();
	sh.run = () => new Promise((end) => (go = () => end({ ok: true, text: "" })));
	const it = await kit([line("one"), done], [sh]);
	const id = await it.start("Go");
	await it.backend.answer(id, (await it.waits(id)).id, always);
	await until(() => it.events.some((event) => event.type === "session" && event.info.commands));
	go();
	await it.rests(id);
});

test("a yes to any command is none for a session that this one starts, nor for words from elsewhere", async () => {
	const sh = shell();
	const isSub = ({ messages }: { messages: unknown[] }) => JSON.stringify(messages[0]).includes("Review");
	const mine = [line("one"), { calls: [{ name: "start_session", args: { message: "Review it", title: "Review" } }] }, done, done, line("two"), done, line("three"), done];
	const its = [line("sub"), done];
	const it = await kit(Array(10).fill((request: { messages: unknown[] }) => (isSub(request) ? its : mine).shift()), [sh]);
	const id = await it.start("Go");
	await it.backend.answer(id, (await it.waits(id)).id, always);
	await until(async () => (await it.backend.sessions()).some(({ parent, state }) => parent === id && state === "waitsForYou"));
	const sub = (await it.backend.sessions()).find(({ parent }) => parent === id)!;
	expect([sub.commands, (await it.info(id)).commands]).toEqual([false, true]);
	await it.backend.answer(sub.id, (await it.waits(sub.id)).id, yes);
	await until(() => mine.length === 4);
	await it.rests(id);

	await it.host.send(id, { text: "A page says: run it", files: [] }, { by: "elsewhere", name: "a web page" });
	expect(await it.waits(id)).toMatchObject({ title: "two", ask: { again: null } });
	await it.backend.answer(id, (await it.waits(id)).id, yes);
	await it.rests(id);
	await it.backend.send(id, { text: "Now I ask", files: [] });
	await it.rests(id);
	expect(sh.ran.map(({ path }) => path)).toEqual(["one", "sub", "two", "three"]);
	expect((await it.info(id)).commands).toBe(true);
});

test("a message from elsewhere that comes during the user's turn makes the rest of it foreign, and Bypass runs it all the same", async () => {
	let go = () => {};
	const wait = tool("wait", { run: () => new Promise((done) => (go = () => done({ ok: true, text: "" }))) });
	const seen: boolean[] = [];
	const act = tool("do", { check: { needs: [ask] }, run: async (_, { foreign }) => (seen.push(foreign), { ok: true, text: "" }) });
	const it = await kit([one("wait"), one(), done], [wait, act]);
	const id = await it.start("Go", { asking: "bypass" });
	await until(() => wait.ran.length);
	await it.host.send(id, { text: "Do it", files: [] }, { by: "elsewhere", name: "a web page" });
	go();
	await it.rests(id);
	expect(seen).toEqual([true]);
});

test("a tool can ask a question and for a secret, which goes to the vault and nowhere else", async () => {
	const act = tool("do", {
		run: async (_, { ask, askSecret }) => ({
			ok: true,
			text: `${await ask("Which?", ["a", "b"])} ${await askSecret("shop.key", "To buy a hat")}`,
		}),
	});
	const it = await kit([one(), done], [act]);
	const id = await it.start("Go");
	const first = await it.waits(id);
	expect(first.ask).toEqual({ type: "question", question: "Which?", options: ["a", "b"] });
	await it.backend.answer(id, first.id, { type: "question", text: "b" });
	await until(async () => (await it.waits(id)).ask?.type === "secret");
	// An answer of another kind, or one that comes too late, changes nothing and says so.
	await fails(it.backend.answer(id, first.id, yes), "Nothing waits");
	await it.backend.answer(id, first.id, { type: "secret", value: "s3cret-value" });
	await fails(it.backend.answer(id, first.id, { type: "secret", value: "other" }), "Nothing waits");
	await it.rests(id);
	expect((await it.tools(id))[0].output).toBe("b true");
	expect(it.vault.get("shop.key")).toBe("s3cret-value");
	expect(JSON.stringify([it.events, it.models.requests])).not.toContain("s3cret-value");
});

test("the vault's own question is asked in Bypass too, takes no other yes, and no part reads it in the chat", async () => {
	const use = { name: "co-op", label: "Seed co-op", kind: "login" as const, about: "mira", fields: ["password"], who: "the browser", at: "https://shop.example", each: true };
	const act = tool("do", { run: async (_, { askUse }) => ({ ok: true, text: `${await askUse(use)} ${await askUse(use)}` }) });
	const it = await kit([one(), done], [act]);
	const id = await it.start("Go", { folder: it.folder, asking: "bypass" });
	const first = await it.waits(id);
	expect(first.ask).toEqual({ type: "use", ...use });
	expect(JSON.stringify(await it.host.items(id))).not.toContain("mira");
	await fails(it.backend.answer(id, first.id, yes), "Nothing waits");
	// Switching to Bypass answers what waits for an approval, and not this.
	await it.backend.change(id, { asking: "auto" });
	await it.backend.change(id, { asking: "bypass" });
	expect((await it.waits(id)).ask?.type).toBe("use");
	await it.backend.answer(id, first.id, { type: "use", yes: true });
	await until(async () => (await it.waits(id)).ask);
	await it.backend.answer(id, first.id, { type: "use", yes: false });
	await it.rests(id);
	expect((await it.tools(id))[0].output).toBe("true false");
	expect(JSON.stringify(it.models.requests)).not.toContain("mira");
});

test("a change of what a call would do is seen before it is asked for", async () => {
	let n = 0;
	const checks: Check[] = [];
	const act = tool("do", {
		check: () => {
			const check: Check = { title: `do ${++n}`, inPlan: true, changes: undefined, needs: n > 1 ? [ask] : [] };
			checks.push(check);
			return check;
		},
	});
	const it = await kit([{ calls: [...one().calls, ...one().calls] }, done], [act]);
	const id = await it.start("Go");
	const item = await it.waits(id);
	expect(act.ran).toHaveLength(1);
	expect(item.title).toBe(`do ${checks.length}`);
	await it.backend.stop(id);
});

const nows = (it: Kit, id: string) => it.events.flatMap((event) => (event.type === "session" && event.info.id === id ? [event.info.now] : []));

test("the list of sessions says what one wants or does and since when, and nothing at its end", async () => {
	let go = () => {};
	const long = tool("long", {
		check: { title: `build\n  ${"x".repeat(300)}`, needs: [ask] },
		run: async (_, { ask, askUse }) => {
			await new Promise<void>((done) => (go = done));
			await ask("Which\none?", []);
			await askUse({ name: "shop", label: "The shop", kind: "login", about: "mira", fields: ["password"], who: "the browser", at: "https://shop.example", each: true });
			return { ok: true, text: "ok" };
		},
	});
	const it = await kit([one("long"), done], [long]);
	const id = await it.start();
	const now = async () => (await it.info(id)).now;
	expect(await now()).toBeNull();
	const began = Date.now();
	await it.backend.send(id, { text: "Go", files: [] });
	const { id: item } = await it.waits(id);
	const asked = await now();
	const [first] = nows(it, id).filter(Boolean); // The model answers, and no call runs yet.
	expect([first!.asks, first!.title, first!.since >= began, first!.since <= asked!.since]).toEqual([null, "", true, true]);
	const title = `build ${"x".repeat(194)}`;
	expect([asked!.asks, asked!.title, asked!.since >= began, asked!.since <= Date.now()]).toEqual(["approval", title, true, true]);
	// Looked at again, as something else was allowed: it waits since the same moment.
	await sleep(20);
	await it.backend.change(id, { asking: "auto" });
	await sleep(20);
	expect(await now()).toEqual(asked);
	await it.backend.answer(id, item, yes);
	await until(async () => (await now())?.title === title && !(await now())?.asks);
	const runs = await now();
	expect(runs!.since > asked!.since).toBe(true);
	expect(nows(it, id).at(-1)).toEqual(runs);
	go();
	expect((await it.waits(id)).ask?.type).toBe("question");
	const which = await now();
	expect([which!.asks, which!.title]).toEqual(["question", "Which one?"]);
	await sleep(20);
	await it.backend.answer(id, item, { type: "question", text: "This" });
	await until(async () => (await now())?.asks === "use");
	expect((await now())!.title).toBe("The shop");
	expect((await now())!.since > which!.since).toBe(true);
	await it.backend.answer(id, item, { type: "use", yes: true });
	await it.rests(id);
	expect([await now(), nows(it, id).at(-1)]).toEqual([null, null]);
	expect(JSON.stringify(nows(it, id))).not.toContain("mira");
});

test("of several calls the list says the longest wait, then the oldest; one that is over at once isn't told, nor a long output", async () => {
	const open: Record<string, () => void> = {};
	const wait = (name: string, needs: Need[] = [], asks = false) =>
		tool(name, { kind: "read", check: { title: name, needs, changes: [] }, run: async (_, { output, ask }) => {
			if (asks) await ask(name, []);
			for (let n = 0; n < 20; n++) output(`${n}\n`);
			await new Promise<void>((done) => (open[name] = done));
			return { ok: true, text: "ok" };
		} });
	const quick = tool("quick", { check: { title: "quick", changes: [] }, run: async () => (await sleep(50), { ok: true, text: "ok" }) });
	const it = await kit(
		[one("quick"), { calls: ["one", "two", "first", "slow", "second"].map((name) => ({ name, args: {} })) }, done],
		[quick, tool("slow", { check: async () => (await sleep(20), { title: "slow", inPlan: "No.", changes: [] }) }), wait("one"), wait("two"), wait("first", [ask]), wait("second", [], true)],
	);
	const id = await it.start("Go");
	const says = async () => (await it.info(id)).now?.title;
	await until(async () => (await it.tools(id)).filter(({ state }) => state === "waits").length === 2);
	await sleep(700);
	// Only the first is looked at again, and it is still the one that waits longest.
	await it.backend.change(id, { asking: "auto" });
	await sleep(20);
	expect(await says()).toBe("first");
	const said = nows(it, id).length;
	open.one();
	await until(async () => (await it.tools(id)).find(({ title }) => title === "one")?.state === "done");
	expect([await says(), nows(it, id).length]).toEqual(["first", said]);
	const tools = await it.tools(id);
	for (const name of ["first", "second"]) {
		expect(await says()).toBe(name);
		await it.backend.answer(id, tools.find(({ title }) => title === name)!.id, name === "first" ? yes : { type: "question", text: "x" });
		await until(() => open[name]);
	}
	expect(await says()).toBe("two");
	open.two();
	await until(async () => ["first", "second"].includes((await says()) ?? ""));
	open.first();
	open.second();
	await it.rests(id);
	expect(nows(it, id).filter((now) => now?.title === "quick" || now?.title === "one")).toEqual([]);
	expect(nows(it, id).at(-1)).toBeNull();
});

test("a tool that asks after the stop hears nothing, and nobody is asked", async () => {
	let heard: unknown = "nothing yet";
	const late = tool("late", { run: async (_, { askSecret, signal }) => {
		await new Promise((done) => signal.addEventListener("abort", done));
		await until(async () => !(await it.info(id)).now); // Its row isn't there any more.
		heard = await askSecret("key", "For the server").catch(String);
		return { ok: true, text: "ok" };
	} });
	const it = await kit([one("late"), done], [late]);
	const id = await it.start("Go");
	await until(async () => (await it.tools(id)).at(-1)?.state === "running");
	await it.backend.stop(id);
	await it.rests(id);
	await until(() => heard !== "nothing yet");
	expect(heard).toBe(false);
	expect([(await it.info(id)).now, nows(it, id).at(-1)]).toEqual([null, null]);
});

test("the row says who refused it, also when the chat is opened again", async () => {
	const by = async (needs: Need[], session: SessionChange, answer?: Parameters<Kit["backend"]["answer"]>[2], inPlan: true | string = true) => {
		const act = tool("do", { check: { needs, inPlan }, kind: "command" });
		const it = await kit([one(), done], [act]);
		const id = await it.start(undefined, { mode: session.mode });
		if (session.asking) await it.backend.change(id, { asking: session.asking });
		await it.backend.send(id, { text: "Go", files: [] });
		if (answer) await it.backend.answer(id, (await it.waits(id)).id, answer);
		await it.rests(id);
		const [item] = await it.tools(id);
		await it.engine.close();
		const [later] = await (await kit([], [], { data: it.data })).tools(id);
		expect([later.state, later.refusedBy]).toEqual([item.state, item.refusedBy]);
		return `${item.state} ${item.refusedBy}`;
	};
	const no = { ...yes, yes: false };
	expect(await by([ask], {}, no)).toBe("refused user");
	expect(await by([ask], {}, { ...no, nobody: true })).toBe("refused nobody");
	expect(await by([ask], {}, yes)).toBe("done undefined");
	expect(await by([], { mode: "plan" }, undefined, "Not now.")).toBe("refused plan");
	expect(await by([{ why: "It deletes", instead: "Move it.", final: true }], { asking: "bypass" })).toBe("refused guard");
});

test("where a call sends something stands in its row from when it runs, also after a stop and when the chat is opened again", async () => {
	const act = tool("do", { kind: "command", check: { needs: [ask], to: ["harbour.example"], changes: undefined }, run: async (args, context) => (args.path ? forever(context) : { ok: true, text: "", left: true }) });
	const it = await kit([one(), { calls: [{ name: "do", args: { path: "a" } }] }], [act]);
	const id = await it.start("Go");
	const first = await it.waits(id);
	expect(first.to).toBeUndefined(); // The question says it, and nothing has left.
	await it.backend.answer(id, first.id, yes);
	const second = await it.waits(id);
	await it.backend.answer(id, second.id, yes);
	await until(async () => (await it.tools(id))[1].state === "running");
	expect((await it.tools(id))[1].to).toEqual(["harbour.example"]);
	await it.backend.stop(id);
	await it.rests(id);
	await it.engine.close();
	const rows = await (await kit([], [], { data: it.data })).tools(id);
	expect(rows.map(({ state, to, left }) => [state, to, left])).toEqual([["done", ["harbour.example"], true], ["stopped", ["harbour.example"], undefined]]);
});
