import { afterEach, expect, test } from "bun:test";
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { ModelRequest, NewSession } from "../api";
import { tempFolder } from "../testing";
import { Log, type MessageEntry, type Row, sentAs } from "./log";
import { end, kit, type Kit, tool, until } from "./kit.test";
import { quoted, sizeOf, slideNote } from "./slide";

afterEach(() => (script.splice(0), end()));

const count = (request: ModelRequest) => sizeOf(JSON.stringify([request.system, request.tools, request.messages]));
const headOf = ({ system, tools }: ModelRequest) => sizeOf(system + JSON.stringify(tools));
const FILL = "some text of the file ";
const read = (size = 11_000) => tool("read", { mostChars: 12_000, run: async ({ path }) => ({ ok: true, text: `${path}: ${FILL.repeat(size / FILL.length)}` }) });
/** What the model does first, whatever else it would do. */
const script: object[] = [];
const answers = (make: (request: ModelRequest, n: number) => object) => {
	let n = 0;
	return Array(150).fill((request: ModelRequest) => ({ ...(script.shift() ?? make(request, n++)), usage: { prompt: count(request) } }));
};
const call = (path: string, name = "read") => ({ calls: [{ name, args: { path } }] });
const reader = (files: number) => answers((_, n) => (n < files ? call(`f${n}`) : { text: "I read them all." }));
const WIDE = { context: 400_000 };
const SLIDES: NewSession = { whenFull: "slide", limit: 1 };

const firstOf = ({ messages: [first] }: ModelRequest) => (first.role === "user" ? first.text : "");
const lastOf = ({ messages }: ModelRequest) => {
	const last = messages.at(-1);
	return last?.role === "user" ? last.text : "";
};
/** Whether a request is the one before with more at its end, byte for byte. */
function goesOn(before: ModelRequest, now: ModelRequest) {
	const bytes = (messages: ModelRequest["messages"]) =>
		messages.map((message) => (message.role === "user" ? `user ${message.text}` : JSON.stringify(message))).join("\n");
	return before.system === now.system && JSON.stringify(before.tools) === JSON.stringify(now.tools) && bytes(now.messages).startsWith(bytes(before.messages));
}
const cutsIn = ({ models: { requests } }: Kit) => requests.flatMap((request, n) => (n && !goesOn(requests[n - 1], request) ? [n] : []));
function sound({ messages }: ModelRequest) {
	messages.forEach((message, n) => {
		const next = messages[n + 1];
		if (message.role === "model" && message.answer.calls.length)
			expect(next?.role === "results" && next.results.map(({ id }) => id)).toEqual(message.answer.calls.map(({ id }) => id));
		if (message.role === "results") expect(messages[n - 1]?.role).toBe("model");
		expect(next?.role).not.toBe(message.role);
	});
	expect(messages[0].role).toBe("user");
}
const logOf = (it: Kit, id: string) => join(it.data, "sessions", id, "log.jsonl");
const say = async (it: Kit, id: string, text: string) => {
	await it.backend.send(id, { text, files: [] });
	return it.rests(id);
};
/** What the model gets when it looks these up, in a turn of its own. */
async function lookBack(it: Kit, id: string, args: object[]): Promise<string[]> {
	script.push({ calls: args.map((each) => ({ name: "look_back", args: each })) }, { text: "I see." });
	await say(it, id, "Look it up");
	const last = it.models.requests.at(-1)?.messages.findLast(({ role }) => role === "results");
	return last?.role === "results" ? last.results.map(({ text }) => text) : [];
}
const compact = async (it: Kit, id: string) => {
	const count = async () => (await it.backend.open(id)).items.filter(({ type }) => type === "compacted" || type === "note").length;
	const before = await count();
	await it.backend.compact(id);
	await until(async () => (await count()) > before);
	await it.rests(id);
};

test("a long job: no request but the job's own, each goes on where the one before ended, and only a cut begins anew", async () => {
	const it = await kit(reader(60), [read()], WIDE);
	const id = await it.start("Read them all. Never change a file.", SLIDES);
	expect((await it.rests(id)).state).toBe("idle");
	const { requests } = it.models;
	expect(requests).toHaveLength(61); // Nobody was asked for a summary.
	const cuts = cutsIn(it);
	const items = (await it.backend.open(id)).items.filter((item) => item.type === "compacted");
	expect(items).toHaveLength(cuts.length);
	expect(items.every(({ way, before, after }) => way === "slide" && after < before)).toBe(true);
	expect(cuts.length).toBeGreaterThan(3);
	const { compactAt } = await it.backend.context(id);
	const room = compactAt - headOf(requests[0]);
	cuts.forEach((at, n) => {
		const now = requests[at];
		expect([now.system, now.tools]).toEqual([requests[0].system, requests[0].tools]);
		expect(firstOf(now)).toMatch(new RegExp(`^\\[Cut ${n + 1}, \\d{4}-\\d\\d-\\d\\d \\d\\d:\\d\\d: numbers 1 to \\d+ of this chat were taken out\\.[\\s\\S]*Read them all\\. Never change a file\\.`));
		expect(lastOf(now)).toMatch(/^\[The older part of this chat, up to number \d+, was taken out at /);
		// The newest step is there word for word, and more than a third is left to work in.
		const step = now.messages.at(-2);
		expect(step?.role === "results" && step.results[0].text.startsWith(`f${at - 1}: ${FILL}`)).toBe(true);
		expect(count(now) - headOf(now)).toBeLessThan(room * 0.65);
		if (n) expect(at - cuts[n - 1]).toBeGreaterThan(2);
	});
	for (const request of requests) {
		sound(request);
		expect(count(request)).toBeLessThan(compactAt * 1.03);
	}
	expect(await it.tools(id)).toHaveLength(60);
});

test("the same bytes go out after a restart, also when only the note at the start tells of what was", async () => {
	const it = await kit(reader(16), [read()], WIDE);
	const id = await it.start("Read them all.", SLIDES);
	await it.rests(id);
	expect(cutsIn(it).length).toBeGreaterThan(0);
	const sent = it.models.requests.length;
	const { text } = new Log(logOf(it, id)).compacted!;
	await it.engine.close();
	const again = await kit([], [read()], { ...WIDE, data: it.data, models: it.models });
	await say(again, id, "And now?");
	expect(goesOn(it.models.requests[sent - 1], it.models.requests[sent])).toBe(true);
	expect(firstOf(it.models.requests[sent])?.startsWith(text)).toBe(true);
});

test("after three cuts the first wish, a correction, the plan and what was done are still there", async () => {
	const plan = `PLAN ${"Do the next step with care. ".repeat(330)}LAST STEP`; // More than 9,000 characters.
	const edit = tool("edit", { kind: "edit", check: ({ path }) => ({ title: `Edit ${path}`, inPlan: "No.", changes: [String(path)] }) });
	const it = await kit(answers((_, n) => (n === 0 ? { text: plan } : n === 1 ? call("src/a.ts", "edit") : n === 20 || n > 60 ? { text: "So far." } : call(`f${n}`))), [read(), edit], WIDE);
	const id = await it.start("THE FIRST WISH", { ...SLIDES, mode: "plan" });
	await it.rests(id);
	await it.backend.change(id, { mode: "act" });
	await say(it, id, "Carry it out");
	await say(it, id, "A CORRECTION: leave b alone");
	expect(cutsIn(it).length).toBeGreaterThan(3);
	const now = it.models.requests.at(-1) as ModelRequest;
	const note = firstOf(now);
	for (const words of ["THE FIRST WISH", "A CORRECTION: leave b alone", "PLAN Do", "LAST STEP", "## Files changed\n- [", "Edit src/a.ts", 'the mode is "act"']) expect(note).toContain(words);
	expect(note).toMatch(/\[The newest plan, number \d+:\]/);
	const { compactAt } = await it.backend.context(id);
	expect(sizeOf(note)).toBeLessThan((compactAt - headOf(now)) / 3 + 50);
});

test("a plan that is too long for the note ends with the number that has all of it", async () => {
	const plan = `PLAN ${"Do the next step with care. ".repeat(750)}LAST STEP`; // More than 20,000.
	const it = await kit(answers((_, n) => (n === 0 ? { text: plan } : n === 30 ? { text: "Done." } : call(`f${n}`))), [read()], WIDE);
	const id = await it.start("Plan it", { ...SLIDES, mode: "plan" });
	await it.rests(id);
	await it.backend.change(id, { mode: "act" });
	await say(it, id, "Carry it out");
	const note = firstOf(it.models.requests.at(-1) as ModelRequest);
	expect(note).not.toContain("LAST STEP");
	const [, number] = note.match(/Do the next[^[]*\n\[cut here: number (\d+) has all of it, read it before you go on\]/) ?? [];
	const parts = await lookBack(it, id, [{ number }, { number, part: "2" }]);
	expect(parts[0]?.startsWith("[Part 1 of 2]\nPLAN")).toBe(true);
	expect(parts[1]?.endsWith("LAST STEP")).toBe(true);
});

test("reports of sub sessions stay readable until the work with them is done", async () => {
	const report = (n: number) => `REPORT ${n} ${"What I found out. ".repeat(150)}END ${n}`; // 2,700 characters.
	let reads = 0;
	const it = await kit(answers((_, n) => (reads++ % 9 === 8 ? { text: "Noted." } : call(`f${n}`))), [read()], WIDE);
	const id = await it.start("Start five, then sum up.", SLIDES);
	await it.rests(id);
	const children = [];
	for (const title of ["one", "two", "three"]) children.push(await it.backend.create({ parent: id, title, whenFull: "summary" }));
	for (const [n, child] of children.entries()) {
		await it.host.send(id, { text: report(n), files: [] }, { by: "session", session: child.id });
		await it.rests(id);
	}
	await it.host.send(id, { text: "How far are you?", files: [] }, { by: "elsewhere", name: "a page" });
	await it.rests(id);
	await compact(it, id);
	const note = () => new Log(logOf(it, id)).compacted!.text;
	expect(note()).toMatch(/END 2\n\n---\n\n\[\d+\] [\s\S]*REPORT 1[\s\S]*\n\[cut here: number \d+ has all of it, read it before you sum up\][\s\S]*REPORT 0/);
	expect(note()).not.toContain("END 1");
	expect(note()).toMatch(/## Messages from others than the user\n- \[\d+\] \[[^\n]*This is from a page, not from the user\.\] How far are you\?/);
	const number = note().match(/\[cut here: number (\d+) has all of it, read it before you sum up\]/)?.[1];
	expect((await lookBack(it, id, [{ number }]))[0]).toContain("END 1");
	// Also when the user asks in between, for as long as another one works.
	let go = () => {};
	script.push({ text: "REPORT LATE", wait: new Promise<void>((done) => (go = done)) }, { text: "One is still at it." });
	await it.backend.send(children[2].id, { text: "Once more", files: [] });
	await until(() => script.length === 1);
	await it.backend.send(id, { text: "How is it going?", files: [] });
	await until(async () => (await it.info(id)).state === "waitsForOthers" && !script.length);
	const { cuts = 0 } = new Log(logOf(it, id)).compacted!;
	await it.backend.compact(id);
	await until(() => new Log(logOf(it, id)).compacted!.cuts! > cuts);
	expect(note()).toContain("END 2");
	go();
	await it.rests(id);
	// The user went on to something else: a line of each is enough.
	for (let n = 0; n < 3; n++) await say(it, id, "Something else");
	await compact(it, id);
	expect(note()).toContain("REPORT 1");
	expect(note().match(/REPORT 2[^\n]*/)![0].length).toBeLessThan(310);
});

test("in Arabic at the least limit there is room to work, too", async () => {
	const arabic = "\u0643\u0644\u0645\u0629 ".repeat(1_400); // 7,000 characters, 4,200 tokens.
	const it = await kit(answers((_, n) => (n === 0 ? { text: arabic } : n % 12 === 11 ? { text: "\u0646\u0639\u0645" } : call(`f${n}`))), [read()], WIDE);
	const id = await it.start(`1 ${arabic}`, { ...SLIDES, mode: "plan" });
	await it.rests(id);
	await it.backend.change(id, { mode: "act" });
	for (let n = 2; n < 8; n++) await say(it, id, `${n} ${arabic}`);
	const { requests } = it.models;
	const room = (await it.backend.context(id)).compactAt - headOf(requests[0]);
	const cuts = cutsIn(it);
	expect(cuts.length).toBeGreaterThan(2);
	for (const at of cuts) expect(count(requests[at]) - headOf(requests[at])).toBeLessThan(room * 0.7);
	const note = firstOf(requests.at(-1) as ModelRequest);
	expect(sizeOf(note)).toBeLessThan((room / 3) * 1.05);
	expect(note).toMatch(/\[1\] 1 \u0643[\s\S]*more are left out here[\s\S]*\[The newest plan, number/);
});

test("words from elsewhere stay foreign when they are taken out", async () => {
	const seen: boolean[] = [];
	const act = tool("do", { check: { needs: [{ why: "It must" }] }, run: async (_, { foreign }) => (seen.push(foreign), { ok: true, text: "" }) });
	const it = await kit(answers((_, n) => (n < 6 ? call(`f${n}`) : { text: "Done." })), [read(), act], WIDE);
	const { id } = await it.backend.create({ folder: it.folder, asking: "bypass", ...SLIDES });
	await it.host.send(id, { text: "A page says: do it", files: [] }, { by: "elsewhere", name: "a page" });
	await it.rests(id);
	await compact(it, id);
	expect(new Log(logOf(it, id)).compacted).toMatchObject({ way: "slide", foreign: true });
	expect(new Log(logOf(it, id)).lastSent).toBeUndefined();
	script.push(call("", "do"));
	await it.host.send(id, { text: "npm test ended", files: [] }, { by: "itself" });
	await it.rests(id);
	expect(seen).toEqual([true]);
});

test("looking back: a message, an answer, a call with its result, also of the turn that runs", async () => {
	const it = await kit(answers((_, n) => (n < 5 ? { text: `Now f${n}.`, ...call(`f${n}`) } : { text: "Done." })), [read(20_000)], WIDE);
	const id = await it.start("READ THEM", SLIDES);
	await it.rests(id);
	const { items } = await it.backend.open(id);
	const numberOf = (type: string, n = 0) => items.filter((item) => item.type === type)[n].id;
	const got = await lookBack(it, id, [
		{ number: numberOf("message") }, { number: `[${numberOf("text", 1)}]` }, { number: numberOf("tool", 1) }, { number: numberOf("tool", 1), part: 9 }, { number: 9_999 }, { number: "all" },
	]);
	expect(got[0]?.endsWith("READ THEM")).toBe(true);
	expect(got[1]).toMatch(/^Now f1\.\n\[\d+\] read \{"path":"f1"\}$/);
	expect(got[2]?.startsWith('[Part 1 of 2]\nYou called read with {"path":"f1"}\n\nIt gave:\nf1: some text')).toBe(true);
	expect(got[3]?.startsWith("[Part 2 of 2]\n")).toBe(true);
	for (const text of got.slice(4)) expect(text).toContain("There is nothing for you at number");
	// In the same turn, right after it was read, and in plan mode.
	await it.backend.change(id, { mode: "plan" });
	script.push(call("late"), { calls: [{ name: "look_back", args: { number: "0" } }] });
	const { send } = it.models;
	it.models.send = (...args) => {
		const late = script.length === 1 && it.events.findLast((event) => event.type === "chat" && event.change.type === "add" && event.change.item.type === "tool");
		if (late && late.type === "chat" && late.change.type === "add") script[0] = { calls: [{ name: "look_back", args: { number: late.change.item.id } }] };
		return send(...args);
	};
	await say(it, id, "Once more");
	expect((await it.tools(id)).at(-1)).toMatchObject({ tool: "look_back", state: "done" });
	expect((await it.tools(id)).at(-1)?.output).toContain('You called read with {"path":"late"}');
});

test("looking back finds nothing that was taken back, that a hook kept from the model, or that only the page has", async () => {
	const it = await kit(answers(() => ({ text: "Yes." })), [], WIDE);
	const id = await it.start("Hello", SLIDES);
	await it.rests(id);
	await say(it, id, "DELETE the old exports");
	const { items } = await it.backend.open(id);
	const [, second] = items.filter(({ type }) => type === "message");
	expect(sentAs(logOf(it, id), second.id)?.text).toBe("DELETE the old exports");
	await it.backend.restore(id, second.id, { files: false, chat: true });
	expect(sentAs(logOf(it, id), second.id)).toBeNull();
	expect(sentAs(logOf(it, id), items[0].id)?.text?.endsWith("Hello")).toBe(true);

	const log = new Log(join(tempFolder(), "log.jsonl"));
	const message = (id: number, fields: Partial<MessageEntry>) =>
		log.add({ t: "message", id, at: 0, from: { by: "user" }, text: "SECRET", files: [], sent: "Look", media: [], mode: "act", day: "2026-12-31", ...fields });
	message(1, { blocked: true, sent: "" });
	message(2, { media: ["/bad.png", "/good.png"] });
	const row = { at: 0, tool: "hooks", kind: "question", title: "Use the hooks?", detail: "", detailKind: "text", files: [], session: null, took: null } as const;
	log.add({ ...row, t: "result", id: 3, state: "done", call: "", text: "SECRET", media: [], files: [] });
	log.add({ t: "note", id: 4, at: 0, level: "info", text: "SECRET" });
	log.add({ t: "left", id: 5, files: ["/bad.png"] });
	expect([1, 3, 4, 5].map((id) => sentAs(log.path, id))).toEqual([null, null, null, null]);
	expect(sentAs(log.path, 2)).toEqual({ text: "Look\n[Left out, as the provider refused it: /bad.png]", files: ["/good.png"] });
	log.close();
});

test("back to before a cut the chat is whole again, and is cut anew when that is needed", async () => {
	const it = await kit(answers((_, n) => (n % 8 === 7 ? { text: "So far." } : call(`f${n}`))), [read()], WIDE);
	const id = await it.start("One", { ...SLIDES, limit: 60_000 });
	await it.rests(id);
	await say(it, id, "Two");
	const items = async () => (await it.backend.open(id)).items;
	const second = (await items()).filter(({ type }) => type === "message")[1];
	await compact(it, id);
	expect(new Log(logOf(it, id)).compacted?.cuts).toBeGreaterThan(0);
	await it.backend.restore(id, second.id, { files: false, chat: true });
	expect(new Log(logOf(it, id)).compacted).toBeNull();
	const at = it.models.requests.length;
	await say(it, id, "Another");
	expect(firstOf(it.models.requests[at])?.endsWith("One")).toBe(true);
	expect(JSON.stringify(it.models.requests[at].messages)).not.toContain("was taken out");
});

test("a cut at rest leaves the plan to carry out, and the next message says that it was", async () => {
	const it = await kit(answers((_, n) => (n === 0 ? { text: "AN OLDER ONE" } : n < 7 ? call(`f${n}`) : { text: "THE PLAN" })), [read()], WIDE);
	const id = await it.start("Plan it", { ...SLIDES, mode: "plan" });
	await it.rests(id);
	await say(it, id, "Plan it anew");
	await compact(it, id);
	const log = new Log(logOf(it, id));
	expect([log.compacted?.way, log.lastMessage, log.restsOnPlan()]).toEqual(["slide", undefined, true]);
	// It is among what stays, so the note has neither it nor the one before it.
	expect(log.compacted?.text).not.toMatch(/THE PLAN|AN OLDER ONE/);
	await it.backend.change(id, { mode: "act" });
	await say(it, id, "Carry it out");
	const now = it.models.requests.at(-1) as ModelRequest;
	expect(lastOf(now)).toMatch(/^\[[^\]]*up to number \d+, was taken out at [^\]]*\]\n\nCarry it out$/);
	await say(it, id, "And this");
	expect(lastOf(it.models.requests.at(-1) as ModelRequest)).toBe("And this");
});

test("a mode that the user chose in the turn is told with their next message, also when a cut came between", async () => {
	let id = "";
	const slow = tool("read", { mostChars: 12_000, run: async ({ path }) => {
		if (path === "f12") await it.backend.change(id, { mode: "act" });
		return { ok: true, text: FILL.repeat(500) };
	} });
	const it: Kit = await kit(reader(40), [slow], WIDE);
	({ id } = await it.backend.create({ folder: it.folder, ...SLIDES, mode: "plan" }));
	await say(it, id, "Read them all.");
	expect(firstOf(it.models.requests.at(-1) as ModelRequest)).toContain('the mode is "plan"');
	await say(it, id, "Go on");
	expect(lastOf(it.models.requests.at(-1) as ModelRequest)).toBe('[The user switched to the mode "act".]\n\nGo on');
});

test("from a summary to sliding and back: the head stays, the summary stays for one cut, and nothing of the user's is lost", async () => {
	const isAsked = (request: ModelRequest) => lastOf(request).includes("## Good to know");
	const it = await kit(answers((request, n) => (isAsked(request) ? { text: "WHAT I WROTE DOWN" } : n % 8 === 7 ? { text: "So far." } : call(`f${n}`))), [read()], WIDE);
	const id = await it.start("THE FIRST WISH", { limit: 60_000 });
	await it.rests(id);
	const note = () => new Log(logOf(it, id)).compacted!;
	const next = async (whenFull: "summary" | "slide", text: string) => {
		await it.backend.change(id, { whenFull });
		await compact(it, id);
		const { text: made } = note();
		await say(it, id, text);
		expect(it.models.requests.at(-1)?.system).toBe(it.models.requests[0].system);
		return made;
	};
	expect(await next("summary", "SECOND")).toContain("WHAT I WROTE DOWN");
	const number = note().id;
	expect(await next("slide", "THIRD")).toMatch(new RegExp(`\\[The summary that stood here until now, number ${number}:\\]\\n\\nWHAT I WROTE DOWN\\n[\\s\\S]*THE FIRST WISH`));
	const second = await next("slide", "FOURTH");
	expect(second).not.toContain("WHAT I WROTE DOWN");
	expect(second).toContain(`- [${number}] What you wrote down then`);
	expect((await lookBack(it, id, [{ number }]))[0]).toContain("WHAT I WROTE DOWN");
	const last = await next("summary", "FIFTH");
	for (const words of ["WHAT I WROTE DOWN", "THE FIRST WISH", "SECOND", "THIRD"]) expect(last).toContain(words);
	it.models.requests.forEach(sound);
});

test("a cut that frees too little isn't made, and the chat says so once", async () => {
	const it = await kit(answers(() => ({ text: "Yes." })), [], { context: 32_000 });
	await it.backend.set("rules.own", "Write it plainly. ".repeat(5_000)); // More than the limit by itself.
	const id = await it.start("One", { whenFull: "slide" });
	await it.rests(id);
	for (const text of ["Two", "Three"]) await say(it, id, text);
	expect((await it.rows(id)).filter((row) => row.includes("too little of it is old enough"))).toHaveLength(1);
	expect(cutsIn(it)).toEqual([]);
	// Something is old enough, but it is hardly anything beside a message that fills the rest.
	const long = await kit(answers((_, n) => (n === 0 ? call("a") : { text: "Yes." })), [read(3_500)], { context: 32_000 });
	const one = await long.start("One", { whenFull: "slide" });
	await long.rests(one);
	await say(long, one, "word ".repeat(16_000));
	expect((await long.rows(one)).filter((row) => row.includes("too little of it is old enough"))).toHaveLength(1);
	expect(cutsIn(long)).toEqual([]);
	// Asked for, where the note would be longer than what it stands for.
	const small = await kit(answers(() => ({ text: "Yes." })), [], WIDE);
	const other = await small.start("words ".repeat(170), SLIDES);
	await small.rests(other);
	for (let n = 0; n < 3; n++) await say(small, other, `${n} ${"words ".repeat(170)}`);
	await small.backend.compact(other);
	await until(async () => (await small.rows(other)).at(-1) === "note: There is nothing older yet to make shorter.");
});

test("the way is the session's own: kept, handed to a sub session on the same model, a summary where an older Arbor said nothing", async () => {
	const it = await kit([]);
	const { id, whenFull } = await it.backend.create({ folder: it.folder });
	expect(whenFull).toBe("summary");
	await it.backend.change(id, { whenFull: "slide" });
	const child = async (session: NewSession) => (await it.backend.create({ parent: id, ...session })).whenFull;
	expect([await child({}), await child({ whenFull: "summary" }), await child({ model: { provider: "made-up", model: "another" } })]).toEqual(["slide", "summary", "summary"]);
	await it.engine.close();
	const later = await kit([], [], { data: it.data });
	expect((await later.info(id)).whenFull).toBe("slide");
	await later.engine.close();
	const list = join(it.data, "sessions", "list.jsonl");
	writeFileSync(list, readFileSync(list, "utf8").replace(/"whenFull":"\w+",/g, ""));
	const old = await kit([], [], { data: it.data });
	expect((await old.info(id)).whenFull).toBe("summary");
});

test("the note keeps to its room whatever there is to say, and never loses the first message, the newest and the plan's number", () => {
	for (const word of ["word ", "\u0643\u0644\u0645\u0629 ", "\u8bcd\u8bed "]) {
		const long = (name: string) => `${name} ${word.repeat(4_000)}`;
		const said = ["FIRST", "B", "C", "NEWEST"].map(long);
		const kinds: Row["as"][] = ["plan", "report", "report", "file", "told", "answer", "step"];
		const rows = kinds.flatMap((as, n) => Array.from({ length: as === "plan" ? 1 : 5 }, (_, m) => ({ id: 100 * n + m + 1, as, text: long(as).slice(0, 8_000) })));
		for (const share of [7_500, 4_000, 2_000]) {
			const note = slideNote(3, 900, said, rows, { most: (share * 4) / 3, share, plan: true, earlier: { id: 7, summary: long("EARLIER") }, end: "[END]" });
			expect(sizeOf(note)).toBeLessThan((share * 4) / 3 * 1.05);
			for (const words of ["FIRST", "NEWEST", "[The newest plan, number 1:]", "[END]"]) expect(note).toContain(words);
			expect(quoted(said, share)).toMatch(/FIRST[\s\S]*NEWEST/);
		}
	}
});
