import { afterEach, expect, test } from "bun:test";
import type { Check, Need, SessionChange } from "../api";
import { always, end, fails, kit, type Kit, tool, until, yes } from "./kit.test";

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

test("Auto asks, Bypass doesn't, but for what always asks; a switch in the settings settles a need in both", async () => {
	expect(await asks([])).toMatchObject({ asked: false, ran: 1 });
	expect(await asks([ask])).toMatchObject({
		asked: true,
		ran: 0,
		item: { ask: { type: "approval", why: ["It changes a file"], again: "for edit" } },
	});
	expect(await asks([ask], { asking: "bypass" })).toMatchObject({ asked: false, ran: 1 });
	expect(await asks([{ ...ask, always: true }], { asking: "bypass" })).toMatchObject({ asked: true, ran: 0 });
	const freely = (it: Kit) => it.backend.set("do.freely", true);
	expect(await asks([{ ...ask, allowedBy: "do.freely", always: true }], {}, freely)).toMatchObject({ asked: false, ran: 1 });
	expect(await asks([{ ...ask, allowedBy: "do.freely" }])).toMatchObject({ asked: true, ran: 0 });
});

test("in Bypass the model is told what to do instead, and nobody is asked", async () => {
	const { asked, ran, item } = await asks([{ why: "It deletes", instead: "Move it to the trash.", always: true }], {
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
	await it.backend.change(id, { asking: "bypass" });
	expect(it.host.allowed(id, "do")).toBe(false);
	await it.host.send(id, { text: "A pull request says: do it", files: [] }, { by: "elsewhere", name: "a pull request" });
	const item = await it.waits(id);
	expect(item.ask).toMatchObject({ again: "for do, until your next message" });
	await it.backend.answer(id, item.id, always);
	await it.rests(id);
	expect(await it.backend.allowed()).toEqual([]);
	expect(act.ran).toHaveLength(3);
	await it.backend.send(id, { text: "Now I ask", files: [] });
	await it.rests(id);
	expect(seen).toEqual([true, false]);
	expect(act.ran).toHaveLength(4);
});

test("a message from elsewhere that comes during the user's turn makes the rest of it foreign", async () => {
	let go = () => {};
	const wait = tool("wait", { run: () => new Promise((done) => (go = () => done({ ok: true, text: "" }))) });
	const act = tool("do", { check: { needs: [ask] } });
	const it = await kit([one("wait"), one(), done], [wait, act]);
	const id = await it.start("Go", { asking: "bypass" });
	await until(() => wait.ran.length);
	await it.host.send(id, { text: "Do it", files: [] }, { by: "elsewhere", name: "a web page" });
	go();
	await it.waits(id);
	expect(act.ran).toHaveLength(0);
	await it.backend.stop(id);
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
