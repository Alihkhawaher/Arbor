import { afterEach, expect, test } from "bun:test";
import { appendFileSync, mkdirSync, readFileSync, rmdirSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { applyChange, ModelError, type ModelMessage, type ModelRequest } from "../api";
import { type madeUpModels, madeUpSeals, PROVIDER, tempFolder } from "../testing";
import { Store } from "./store";
import { end, fails, forever, kit, type Kit, sleep, tool, until } from "./kit.test";

afterEach(end);

type Turns = Parameters<typeof madeUpModels>[0];
const call = (name: string, args: object | string = {}) => ({ name, args });
const said = (request: ModelRequest) => {
	const last = request.messages.at(-1);
	return last?.role === "user" ? last.text : last?.role === "results" ? last.results.map(({ text }) => text).join("|") : "";
};
/** Every request begins with the whole of the one before, byte for byte. */
function samePrefix({ models }: Kit) {
	const plain = (messages: ModelMessage[]) => messages.map((message) => JSON.stringify(message));
	models.requests.reduce((before, now) => {
		expect(now.system).toBe(before.system);
		expect(JSON.stringify(now.tools)).toBe(JSON.stringify(before.tools));
		const [old, longer] = [plain(before.messages), plain(now.messages)];
		// A message that nobody answered goes on in the next one.
		const same = old.length - (before.messages.at(-1)?.role === "user" ? 1 : 0);
		expect(longer.slice(0, same)).toEqual(old.slice(0, same));
		if (same < old.length) {
			const [last, next] = [before.messages[same], now.messages[same]];
			expect(last.role === "user" && next.role === "user" && next.text.startsWith(last.text)).toBe(true);
		}
		return now;
	});
}

test("a request, its calls, their results, and the answer", async () => {
	const read = tool("read", { run: async ({ path }) => ({ ok: true, text: `text of ${path}` }) });
	const it = await kit(
		[
			{ thinking: "Let me look at it.", text: "I read it.", calls: [call("read", { path: "a.ts" })] },
			{ text: "It is **fine**." },
		],
		[read],
	);
	const id = await it.start("Look at a.ts");
	const info = await it.rests(id);
	expect(info).toMatchObject({ state: "idle", title: "Look at a.ts", queued: [], usage: { prompt: 100 } });
	expect(await it.rows(id)).toEqual([
		"message: Look at a.ts",
		"thinking: Let me look at it.",
		"text: I read it.",
		"read done: text of a.ts",
		"text: It is **fine**.",
	]);
	expect(said(it.models.requests[1])).toBe("text of a.ts");
	expect(it.copies).toEqual(["make 1"]);
	expect(it.ended).toHaveLength(1);
	expect(it.ended[0].items.map(({ type }) => type)).toEqual(["message", "thinking", "text", "tool", "text"]);
	expect(await it.backend.stats(id)).toHaveLength(2);
	expect(await it.backend.totals(0)).toMatchObject([{ requests: 2, prompt: 200, written: 20 }]);
	expect(it.events.filter(({ type }) => type === "live").at(-1)).toMatchObject({ live: null });
	samePrefix(it);
});

test("the same bytes go out over turns, a stop, a switch of the mode and a restart", async () => {
	const read = tool("read");
	const turns = [
		{ text: "One.", calls: [call("read", { path: "a" })] }, { text: "Two." }, { text: "Thr", wait: new Promise(() => {}) },
		{ calls: [call("read"), call("nothing"), call("read", '{"path": "b')] }, { text: "Four." }, { text: "Five." },
	];
	const it = await kit(turns, [read]);
	const id = await it.start("First");
	await it.rests(id);
	await it.backend.send(id, { text: "Second", files: [] });
	await until(async () => (await it.rows(id)).at(-1) === "text: Thr");
	await it.backend.stop(id);
	await it.rests(id);
	await it.backend.change(id, { mode: "plan" });
	await it.backend.send(id, { text: "Third", files: [] });
	await it.rests(id);
	await it.engine.close();
	const again = await kit([], [read, tool("newer")], { data: it.data, models: it.models });
	await again.backend.send(id, { text: "Fourth", files: [] });
	await again.rests(id);
	expect(it.models.requests).toHaveLength(6);
	samePrefix(it);
	expect(said(it.models.requests[3])).toMatch(/^\[The user switched to the mode "plan"\.\]\n\nThird$/);
	expect(said(it.models.requests[5])).toBe("Fourth");
	const notes = (await again.rows(id)).filter((row) => row.startsWith("note"));
	expect(notes[0]).toBe("note: Stopped.");
	expect(notes[1]).toContain("New since this chat began: newer");
});

test("what a tool shows is for the user: it stands in the row, also after a restart, and the model gets the text alone", async () => {
	const folder = tempFolder();
	const file = join(folder, "a.png");
	writeFileSync(file, "made up");
	const show = { caption: "The tides", url: "https://example.com/" };
	const run = (name: string, more = {}) => tool(name, { run: async () => ({ ok: true, text: `${name} is done`, files: [file], ...more }) });
	const it = await kit([{ calls: [call("shows"), call("reads")] }, { text: "There." }], [run("shows", { show }), run("reads")]);
	const id = await it.start("Go");
	await it.rests(id);
	const last = it.models.requests.at(-1)!.messages.at(-1)!;
	expect(last.role === "results" && last.results.map(({ text, files }) => [text, files.length])).toEqual([["shows is done", 0], ["reads is done", 1]]);
	const rows = async (from: Kit) => (await from.tools(id)).map((item) => [item.files.length, item.show]);
	expect(await rows(it)).toEqual([[1, show], [1, undefined]]);
	await it.engine.close();
	expect(await rows(await kit([], [], { data: it.data }))).toEqual([[1, show], [1, undefined]]);
});

test("what the tools name is told at the chat's end when it is another, once, and its beginning stays", async () => {
	let now = "one";
	const told: (string | null)[] = [];
	const news = (_session: unknown, before: string | null) => (told.push(before), before === now ? null : { now, says: `It is ${now}.` });
	const it = await kit([{ text: "A." }, { text: "B." }, { text: "C." }, { text: "D." }], [tool("read")], { source: { news } });
	const id = await it.start("First");
	await it.rests(id);
	const say = async (text: string) => {
		await it.backend.send(id, { text, files: [] });
		await it.rests(id);
		return said(it.models.requests.at(-1)!);
	};
	expect(await say("Second")).toBe("Second");
	now = "two";
	expect(await say("Third")).toBe("Third\n\n[It is two.]");
	expect(await say("Fourth")).toBe("Fourth");
	expect(told).toEqual([null, "one", "one", "two"]);
	samePrefix(it);
	expect((await it.rows(id)).join()).not.toContain("It is two");
});

test("calls that share no file run side by side, all others in order", async () => {
	const log: string[] = [];
	const slow = (name: string, changes: (path: string) => string[] | undefined) =>
		tool(name, {
			check: ({ path }) => ({ title: `${name} ${path}`, inPlan: true, changes: changes(String(path)) }),
			run: async ({ path }) => {
				log.push(`+${path}`);
				await sleep(5);
				log.push(`-${path}`);
				return { ok: true, text: String(path) };
			},
		});
	const tools = [slow("read", () => []), slow("edit", (path) => [path[0]]), slow("run", () => undefined)];
	const calls = [
		call("read", { path: "r1" }),
		call("read", { path: "r2" }),
		call("edit", { path: "a1" }),
		call("edit", { path: "b1" }),
		call("edit", { path: "a2" }),
		call("run", { path: "c" }),
		call("read", { path: "r3" }),
	];
	const it = await kit([{ calls }, { text: "Done." }], tools);
	await it.rests(await it.start("Go"));
	expect(log.join(" ")).toBe("+r1 +r2 -r1 -r2 +a1 +b1 -a1 +a2 -b1 -a2 +c -c +r3 -r3");
	expect(said(it.models.requests[1])).toBe("r1|r2|a1|b1|a2|c|r3");
});

test("a broken call has one clear error, a nearly right one runs", async () => {
	const read = tool("read", {
		schema: { type: "object", properties: { path: { type: "string" }, lines: { type: "array" } } },
		also: ["cat"],
	});
	const calls = [
		call("read", '{"path": "C:\\Users", "lines": "[1, 2]",}'),
		call("read", '{"path": "a'),
		call("cat", { path: "b" }),
		call("fly", {}),
	];
	const it = await kit([{ calls }, { text: "Done." }], [read]);
	const id = await it.start("Go");
	await it.rests(id);
	expect(read.ran).toEqual([{ path: "C:\\Users", lines: [1, 2] }, { path: "b" }]);
	const results = said(it.models.requests[1]).split("|");
	expect(results[1]).toContain("Nothing was done: read got arguments, but they end in the middle.");
	expect(results[3]).toContain("There is no tool fly. There are: list_sessions");
	const answer = it.models.requests[1].messages.find(({ role }) => role === "model");
	for (const { args } of answer?.role === "model" ? answer.answer.calls : []) expect(() => JSON.parse(args)).not.toThrow();
	expect((await it.tools(id)).map(({ state }) => state)).toEqual(["done", "failed", "done", "failed"]);
});

test("a tool that breaks, in its check or its run, is a failed call", async () => {
	const tools = [
		tool("check", { check: () => { throw new Error("There is no file x."); } }),
		tool("run", { run: async () => { throw new Error("It broke."); } }),
		tool("no", { run: async () => ({ ok: false, text: "Not found." }) }),
	];
	const it = await kit([{ calls: [call("check"), call("run"), call("no")] }, { text: "Done." }], tools);
	const id = await it.start("Go");
	await it.rests(id);
	expect(await it.rows(id)).toEqual([
		"message: Go",
		"check failed: There is no file x.",
		"run failed: It broke.",
		"no failed: Not found.",
		"text: Done.",
	]);
});

test("a message sent meanwhile goes in at the next step, or is taken back", async () => {
	let go = () => {};
	const wait = tool("wait", { run: () => new Promise((done) => (go = () => done({ ok: true, text: "waited" }))) });
	const it = await kit([{ calls: [call("wait")] }, { text: "Both." }], [wait]);
	const id = await it.start("One");
	await until(() => wait.ran.length);
	await it.backend.send(id, { text: "Two", files: [] });
	await it.backend.send(id, { text: "Three", files: [] });
	const { queued } = await it.info(id);
	expect(queued.map(({ text, by }) => [text, by])).toEqual([["Two", undefined], ["Three", undefined]]);
	expect(await it.backend.unqueue(id, queued[1].id)).toEqual({ text: "Three", files: [] });
	await it.host.send(id, { text: "Four", files: [] }, { by: "session", session: "other" });
	const other = (await it.info(id)).queued[1];
	expect(other.by).toBe("session");
	await it.backend.unqueue(id, other.id);
	expect(await it.backend.unqueue(id, queued[1].id)).toBeNull();
	go();
	await it.rests(id);
	expect(it.models.requests[1].messages.slice(-2).map(({ role }) => role)).toEqual(["results", "user"]);
	expect(said(it.models.requests[1])).toBe("Two");
	samePrefix(it);
});

test("one that comes while the last answer is written gets its answer too", async () => {
	let go = (_?: unknown) => {};
	const it = await kit([{ text: "First.", wait: new Promise((done) => (go = done)) }, { text: "Second." }]);
	const id = await it.start("One");
	await until(async () => (await it.rows(id)).length === 2);
	await it.backend.send(id, { text: "Two", files: [] });
	go();
	await it.rests(id);
	expect(await it.rows(id)).toEqual(["message: One", "text: First.", "message: Two", "text: Second."]);
});

test("a stop is immediate at every point, and the chat goes on after it", async () => {
	const never = new Promise(() => {});
	const points: { name: string; turn: Turns[number]; state: string; rows: string[] }[] = [
		{ name: "before the first piece", turn: { wait: never }, state: "working", rows: [] },
		{ name: "while it thinks", turn: { thinking: "Hm", wait: never }, state: "working", rows: ["thinking: Hm"] },
		{ name: "while it writes", turn: { text: "Well", wait: never }, state: "working", rows: ["text: Well"] },
		{
			name: "while it writes a call",
			turn: { text: "Well", calls: [call("deaf")], wait: never },
			state: "working",
			rows: ["text: Well"],
		},
		{
			name: "while a tool runs",
			turn: { calls: [call("run"), call("deaf")] },
			state: "working",
			rows: ["run stopped:", "deaf stopped:"],
		},
		{ name: "while a tool runs that doesn't hear", turn: { calls: [call("deaf")] }, state: "working", rows: ["deaf stopped:"] },
		{ name: "while it asks", turn: { calls: [call("ask")] }, state: "waitsForYou", rows: ["ask stopped:"] },
		{ name: "while a tool asks", turn: { calls: [call("question")] }, state: "waitsForYou", rows: ["question stopped:"] },
	];
	const tools = [
		tool("run", { run: async (_, context) => forever(context), check: { changes: undefined } }),
		tool("deaf", { run: () => new Promise(() => {}) }),
		tool("ask", { check: { needs: [{ why: "It must" }] } }),
		tool("question", { run: async (_, { ask }) => ({ ok: true, text: String(await ask("Which?", [])) }) }),
	];
	await Promise.all(points.map(async ({ turn, state, rows }) => {
		const it = await kit([turn, { text: "On we go." }], tools);
		const id = await it.start("Go");
		await until(async () => (await it.info(id)).state === state && it.models.requests.length === 1);
		await sleep(20);
		const before = performance.now();
		await it.backend.stop(id);
		expect((await it.rests(id)).state).toBe("idle");
		expect(performance.now() - before).toBeLessThan(2_500); // A busy computer takes one; without the stop it never ends.
		const now = await it.rows(id);
		expect(now).toHaveLength(rows.length + 2);
		rows.forEach((row, n) => expect(now[n + 1].startsWith(row)).toBe(true));
		expect(now.at(-1)).toBe("note: Stopped.");
		await it.backend.send(id, { text: "Again", files: [] });
		await it.rests(id);
		expect((await it.rows(id)).at(-1)).toBe("text: On we go.");
		samePrefix(it);
	}));
});

test("what waited when it was stopped is in the chat, for the next turn", async () => {
	const it = await kit([{ text: "a", wait: new Promise(() => {}) }, { text: "b" }]);
	const id = await it.start("One");
	await until(() => it.models.requests.length);
	await it.backend.send(id, { text: "Two", files: [] });
	await it.backend.stop(id);
	expect((await it.rests(id)).queued).toEqual([]);
	expect(it.models.requests).toHaveLength(1);
	expect((await it.rows(id)).slice(-2)).toEqual(["message: Two", "note: Stopped."]);
	// The files are kept for it as well, before anything else is done.
	const two = (await it.backend.open(id)).items.findLast(({ type }) => type === "message")?.id;
	await it.backend.send(id, { text: "Three", files: [] });
	await it.rests(id);
	expect(it.copies).toEqual(["make 1", `make ${two}`, `make ${Number(two) + 2}`]);
});

test("a turn whose chat can't be opened says why", async () => {
	const it = await kit([{ text: "a" }, { text: "b" }]);
	const { id } = await it.backend.create({ folder: it.folder });
	await it.backend.send(id, { text: "One", files: [] });
	await it.rests(id);
	const path = join(it.data, "sessions", id, "log.jsonl");
	const before = readFileSync(path);
	const { items, ...chat } = await it.backend.open(id);
	const seen = { ...chat, items: [...items] };
	it.engine.listen((event) => void (event.type === "chat" && applyChange(seen, event.rev, structuredClone(event.change))));
	rmSync(path);
	mkdirSync(path); // Stands for a file that can't be read.
	await it.backend.send(id, { text: "Two", files: [] });
	await until(async () => (await it.info(id)).state === "failed");
	const told = seen.items.at(-1);
	expect(told).toMatchObject({ type: "note", level: "error" });
	expect(told?.type === "note" && told.text).toMatch(/EISDIR|EPERM|EACCES|directory/i);
	rmdirSync(path);
	writeFileSync(path, before);
	await it.backend.send(id, { text: "Three", files: [] });
	await it.rests(id);
	expect((await it.rows(id)).slice(-3)).toEqual(["message: Two", "message: Three", "text: b"]);
	expect(seen.items.map(({ id }) => id)).toEqual(seen.items.map(({ id }) => id).toSorted((a, b) => a - b));
});

test("errors that the chat's file can't take never get the number of a real item, however often they come", async () => {
	const it = await kit([{ text: "a" }]);
	const { id } = await it.backend.create({ folder: it.folder });
	const path = join(it.data, "sessions", id, "log.jsonl");
	const send = (text: string) => it.backend.send(id, { text, files: [] });
	const broken = async (work: () => Promise<void>) => {
		const kept = readFileSync(path);
		rmSync(path);
		mkdirSync(path);
		await work();
		rmdirSync(path);
		writeFileSync(path, kept);
	};
	await send("One");
	await it.rests(id);
	const { items, ...chat } = await it.backend.open(id);
	const seen = { ...chat, items: [...items] };
	it.engine.listen((event) => void (event.type === "chat" && applyChange(seen, event.rev, structuredClone(event.change))));
	await broken(async () => {
		for (const text of ["Two", "Three"]) {
			await send(text);
			await until(async () => (await it.info(id)).state === "failed" && seen.items.at(-1)?.type === "note");
			await sleep(20);
		}
	});
	const notes = seen.items.filter(({ type }) => type === "note");
	expect(notes).toHaveLength(2);
	expect(notes.some(({ id }) => Number.isInteger(id))).toBe(false);
	// The next real item has a whole number, and stands behind them as what it is.
	it.host.note(id, "Saved");
	expect(seen.items.at(-1)).toMatchObject({ type: "note", text: "Saved" });
	expect(Number.isInteger(seen.items.at(-1)?.id)).toBe(true);
	expect(seen.items.map(({ id }) => id)).toEqual(seen.items.map(({ id }) => id).toSorted((a, b) => a - b));
	expect(new Set(seen.items.map(({ id }) => id)).size).toBe(seen.items.length);
});

test("after a turn that couldn't be saved, a chat opened at any step is in order, keeps each number, and a yes counts", async () => {
	const act = tool("do", { check: { needs: [{ why: "It must" }] }, kind: "edit" });
	const read = tool("read", { run: async () => ({ ok: true, text: "read" }) });
	const calls = [{ name: "do", args: {} }, { name: "read", args: {} }];
	const it = await kit([{ text: "a" }, { text: "Now.", calls }, { text: "End." }], [act, read]);
	const { id } = await it.backend.create({ folder: it.folder });
	await it.backend.send(id, { text: "One", files: [] });
	await it.rests(id);
	const known = new Map<number, string>();
	const opened: Promise<void>[] = [];
	const look = async () => {
		const { items } = await it.backend.open(id);
		const ids = items.map((item) => item.id);
		expect(ids).toEqual([...new Set(ids)].sort((a, b) => a - b));
		for (const item of items) {
			const what = `${item.type} ${item.at}`;
			expect(known.get(item.id) ?? what).toBe(what);
			known.set(item.id, what);
		}
		return items;
	};
	it.engine.listen((event) => void (event.type === "chat" && opened.push(look().then(() => {}))));
	const path = join(it.data, "sessions", id, "log.jsonl");
	const kept = readFileSync(path);
	rmSync(path);
	mkdirSync(path);
	await it.backend.send(id, { text: "Two", files: [] });
	await until(async () => (await it.info(id)).state === "failed");
	// Those looks read a file that can't be read.
	await Promise.allSettled(opened.splice(0));
	rmdirSync(path);
	writeFileSync(path, kept);
	const note = (await look()).at(-1);
	expect(note).toMatchObject({ type: "note", level: "error" });
	expect((await look()).at(-1)?.id).toBe(note!.id);
	await it.backend.send(id, { text: "Three", files: [] });
	const asks = await it.waits(id);
	for (let n = 0; n < 3; n++) await look();
	await it.backend.answer(id, asks.id, { type: "approval", yes: true, again: false, words: "" });
	await fails(it.backend.answer(id, asks.id, { type: "approval", yes: true, again: false, words: "" }), "Nothing waits");
	expect((await it.rests(id)).state).toBe("idle");
	expect(act.ran).toHaveLength(1);
	expect(opened.length).toBeGreaterThan(5);
	await Promise.all(opened);
	expect((await look()).filter(({ type }) => type === "tool")).toHaveLength(2);
});

test("an error that the chat's file couldn't take stands at the end of a chat that is opened only then", async () => {
	const one = await kit([{ text: "a" }]);
	const id = await one.start("One");
	await one.rests(id);
	await one.engine.close();
	const it = await kit([{ text: "b" }], [], { data: one.data });
	const path = join(it.data, "sessions", id, "log.jsonl");
	const kept = readFileSync(path);
	rmSync(path);
	mkdirSync(path);
	await it.backend.send(id, { text: "Two", files: [] });
	await until(async () => (await it.info(id)).state === "failed");
	rmdirSync(path);
	writeFileSync(path, kept);
	expect((await it.backend.open(id)).items.map(({ type }) => type)).toEqual(["message", "text", "note"]);
	await it.backend.send(id, { text: "Three", files: [] });
	await it.rests(id);
	expect((await it.rows(id)).slice(-3)).toEqual(["message: Two", "message: Three", "text: b"]);
});

test("what is sent right after a stop gets a turn of its own, while the stopped one still ends", async () => {
	const slow = tool("slow", { run: () => new Promise(() => {}), check: { changes: undefined } });
	const it = await kit([{ calls: [call("slow")] }, { text: "Here I am." }], [slow]);
	const id = await it.start("One");
	await until(() => slow.ran.length);
	await it.backend.send(id, { text: "Two", files: [] });
	await it.backend.stop(id);
	const sent = it.backend.send(id, { text: "Three", files: [] });
	await Promise.all([sent, it.backend.stop(id)]);
	await until(async () => (await it.rows(id)).at(-1) === "text: Here I am.");
	expect((await it.rests(id)).state).toBe("idle");
	const rows = await it.rows(id);
	expect(rows.filter((row) => !row.startsWith("slow"))).toEqual([
		"message: One", "message: Two", "note: Stopped.", "message: Three", "text: Here I am.",
	]);
});

test("a lost or busy server is tried again, also in the middle of an answer", async () => {
	const lost = new ModelError("lost", "The connection broke.", 0, true);
	const it = await kit([
		{ fail: new ModelError("busy", "It loads the model.") },
		{ text: "It is half", fail: lost },
		{ text: "It is whole." },
	]);
	const id = await it.start("Go");
	expect((await it.rests(id)).state).toBe("idle");
	expect(await it.rows(id)).toEqual(["message: Go", "note: The model's server is back.", "text: It is whole."]);
	expect(
		it.events.some(
			(event) => event.type === "chat" && event.change.type === "set" && JSON.stringify(event).includes("Trying again in"),
		),
	).toBe(true);
	expect(it.models.requests[2]).toEqual(it.models.requests[0]);
});

test("every other end: the turn fails in plain words, and the next one goes on", async () => {
	const fail = (kind: ModelError["kind"], message: string) => ({ fail: new ModelError(kind, message) });
	const ends: [Turns, string][] = [
		[[fail("key", "The key is wrong.")], "The key is wrong."],
		[[fail("credit", "No credit is left.")], "No credit is left."],
		[[fail("refused", "No such model.")], "No such model."],
		[Array(6).fill(fail("lost", "Nobody answers.")), "Nobody answers."],
		[[{ text: "I", end: "refused" }], "The model, or its provider's filter, declined to answer."],
		[[{}, {}], "The model gave no answer."],
		[Array(6).fill({ text: "a", end: "length" }), "The answer reached the longest that is allowed again and again."],
	];
	await Promise.all(ends.map(async ([turns, words]) => {
		const it = await kit([...turns, { text: "Fine now." }]);
		const id = await it.start("Go");
		expect((await it.rests(id)).state).toBe("failed");
		expect((await it.backend.open(id)).items.at(-1)).toMatchObject({ type: "note", level: "error", text: words });
		await it.backend.send(id, { text: "Again", files: [] });
		expect((await it.rests(id)).state).toBe("idle");
		expect((await it.rows(id)).at(-1)).toBe("text: Fine now.");
	}));
});

test("an answer that was cut goes on, an empty one is asked for once more", async () => {
	const it = await kit([{ text: "The first ha", end: "length" }, { text: "lf." }, {}, { text: "Here." }]);
	const id = await it.start("Go");
	await it.rests(id);
	expect(said(it.models.requests[1])).toContain("Go on right after its last word");
	await it.backend.send(id, { text: "And?", files: [] });
	await it.rests(id);
	expect(await it.rows(id)).toEqual(["message: Go", "text: The first ha", "text: lf.", "message: And?", "text: Here."]);
	samePrefix(it);
});

test("the same call with the same result again and again ends the turn; a changing result doesn't", async () => {
	const same = await kit(Array(8).fill({ calls: [call("read", { path: "a" })] }), [tool("read")]);
	const id = await same.start("Go");
	expect((await same.rests(id)).state).toBe("failed");
	expect(same.models.requests).toHaveLength(6);
	expect(said(same.models.requests[2])).toBe("read is done");
	expect(said(same.models.requests[3])).toContain("The last 3 calls were the same");
	let n = 0;
	const look = tool("look", { run: async () => ({ ok: true, text: String(++n) }) });
	const changing = await kit([...Array(8).fill({ calls: [call("look")] }), { text: "Done." }], [look]);
	expect((await changing.rests(await changing.start("Go"))).state).toBe("idle");
});

test("ids that a server uses twice still find their results", async () => {
	const read = tool("read", { run: async ({ path }) => ({ ok: true, text: `text of ${path}` }) });
	const it = await kit(
		[{ calls: [call("read", { path: "a" })] }, { calls: [call("read", { path: "b" })] }, { text: "Done." }],
		[read],
	);
	const send = it.models.send.bind(it.models);
	it.models.send = async (server, request, signal, piece) => {
		const answer = await send(server, request, signal, (one) => piece("id" in one ? { ...one, id: "0" } : one));
		for (const one of answer.calls) one.id = "0";
		answer.sealed = { format: "made-up", data: "the id 0" };
		return answer;
	};
	const id = await it.start("Go");
	await it.rests(id);
	const sealed = it.models.requests[2].messages.flatMap((message) => (message.role === "model" ? [message.answer.sealed] : []));
	expect(sealed).toEqual([{ format: "made-up", data: "the id 0" }, null]);
	expect((await it.tools(id)).map(({ output }) => output)).toEqual(["text of a", "text of b"]);
	const results = it.models.requests[2].messages.flatMap((message) => (message.role === "results" ? message.results : []));
	expect(results.map(({ text }) => text)).toEqual(["text of a", "text of b"]);
	expect(new Set(results.map(({ id }) => id)).size).toBe(2);
});

test("files: media are kept as they were, others stand as a line, what was pasted moves in", async () => {
	const it = await kit([{ text: "Seen." }]);
	const picture = join(it.folder, "a.png");
	const notes = join(it.folder, "notes.txt");
	writeFileSync(picture, "one");
	writeFileSync(notes, "text");
	const pasted = await it.backend.keepFile("../../bad:name.png", Buffer.from("pasted").toString("base64"));
	expect(pasted.startsWith(join(it.data, "pasted"))).toBe(true);
	const id = (await it.backend.create({ folder: it.folder })).id;
	await it.backend.send(id, { text: "Look", files: [picture, notes, pasted] });
	await it.rests(id);
	writeFileSync(picture, "two");
	const [message] = it.models.requests[0].messages;
	if (message.role !== "user") throw new Error();
	expect(message.files.map((file) => readFileSync(file, "utf8"))).toEqual(["one", "pasted"]);
	expect(message.text).toContain(`- ${notes}`);
	const [item] = (await it.backend.open(id)).items;
	expect(item.type === "message" && item.files.slice(0, 2)).toEqual([picture, notes]);
});

test("a long result has its start and end, and a file with all of it", async () => {
	const long = Array.from({ length: 3_000 }, (_, n) => `line ${n}`).join("\n");
	const detail = "d".repeat(50_000);
	const it = await kit(
		[{ calls: [call("read")] }, { text: "Done." }],
		[tool("read", { check: { detail }, run: async () => ({ ok: true, text: long }) })],
	);
	const id = await it.start("Go");
	await it.rests(id);
	const [item] = await it.tools(id);
	expect(item.cut).toBe(true);
	expect(item.output.length).toBeLessThan(8_500);
	expect(item.detail).toHaveLength(20_000);
	expect(item.output).toMatch(/^line 0\n[\s\S]*line 2999$/);
	const path = /All of it: (.*)\]/.exec(item.output)?.[1] ?? "";
	expect(readFileSync(path, "utf8")).toBe(long);
	expect(await it.backend.item(id, item.id)).toMatchObject({ output: long, detail, cut: false });
});

test("output is shown while a tool runs, gathered", async () => {
	let go = () => {};
	const run = tool("run", {
		run: (_, { output }) => new Promise((done) => {
			for (let n = 0; n < 500; n++) output(`${n}\n`);
			go = () => done({ ok: true, text: "over" });
		}),
	});
	const it = await kit([{ calls: [call("run")] }, { text: "Done." }], [run]);
	const id = await it.start("Go");
	await until(async () => (await it.tools(id))[0]?.output.endsWith("499\n"));
	expect(it.events.filter((event) => event.type === "chat" && event.change.type === "more").length).toBeLessThan(5);
	go();
	await it.rests(id);
	expect((await it.tools(id))[0].output).toBe("over");
});

test("a crash in the middle of a line, or of a call, costs that line, and the chat goes on", async () => {
	const it = await kit(
		[{ text: "I run it.", calls: [call("run"), call("run")] }, { text: "Back." }],
		[tool("run", { run: async (_, context) => forever(context) })],
	);
	const id = await it.start("Go");
	await until(async () => (await it.tools(id)).some(({ state }) => state === "running"));
	// Another program sees the folder as a crash would have left it.
	const log = join(it.data, "sessions", id, "log.jsonl");
	const left = await kit([], []);
	await left.engine.close();
	const data = left.data;
	const { cpSync, rmSync } = await import("node:fs");
	rmSync(data, { recursive: true });
	cpSync(it.data, data, { recursive: true });
	for (const gone of ["running", join("sessions", id, "lock")]) rmSync(join(data, gone), { recursive: true, force: true });
	appendFileSync(join(data, "sessions", id, "log.jsonl"), '{"next":9,"t":"result","id":4,"te');
	await it.backend.stop(id);
	await it.rests(id);
	const after = await kit([{ text: "Back." }], [tool("run")], { data });
	const page = await after.page(id);
	expect(page.items.map((item) => (item.type === "tool" ? item.state : item.type))).toEqual([
		"message",
		"text",
		"stopped",
		"stopped",
	]);
	await after.backend.send(id, { text: "Go on", files: [] });
	await after.rests(id);
	expect(after.models.requests[0].messages.map(({ role }) => role)).toEqual(["user", "model", "results", "user"]);
	expect((await after.rows(id)).at(-1)).toBe("text: Back.");
	expect(readFileSync(log, "utf8").endsWith("\n")).toBe(true);
});

test("a model that changes is said, and gets nothing another provider sealed when that is refused", async () => {
	const it = await kit([
		{ text: "One." },
		{ fail: new ModelError("refused", "Invalid signature in thinking block") },
		{ text: "Two." },
	]);
	const send = it.models.send.bind(it.models);
	it.models.send = async (...given) => ({ ...(await send(...given)), sealed: { format: "a", data: "secret" } });
	const id = await it.start("Go");
	await it.rests(id);
	await it.backend.change(id, { model: { provider: "made-up", model: "other/one" } });
	await it.backend.send(id, { text: "More", files: [] });
	await it.rests(id);
	expect(await it.rows(id)).toEqual([
		"message: Go",
		"text: One.",
		"message: More",
		"note: From here on the model is other/one.",
		"text: Two.",
	]);
	const sealed = it.models.requests.map(({ messages }) =>
		messages.some((message) => message.role === "model" && message.answer.sealed),
	);
	expect(sealed).toEqual([false, true, false]);
});

test("a part that breaks at a turn's end holds nothing up", async () => {
	const said: unknown[] = [];
	const { error } = console;
	console.error = (words) => void said.push(words);
	try {
		const it = await kit([{ text: "a" }, { text: "b" }], [], { source: { turnEnded: () => { throw new Error("Oh."); } } });
		const id = await it.start("One");
		await it.rests(id);
		await it.backend.send(id, { text: "Two", files: [] });
		await it.rests(id);
		expect(await it.rows(id)).toEqual(["message: One", "text: a", "message: Two", "text: b"]);
	} finally {
		console.error = error;
	}
	expect(said).toEqual(Array(2).fill("A part of Arbor failed at a turn's end: Oh."));
});

test("a call that was cut at the longest answer never runs, one before it does", async () => {
	const edit = tool("edit", { kind: "edit" });
	const cuts = ['{"path":"a","old":"x","new":"y"', "", "{", '{"path":"a","old":"x"', '```json\n{"path":"a"}'];
	for (const args of cuts) {
		const calls = [call("edit", { path: "first" }), call("edit", args)];
		const it = await kit([{ text: "I edit.", calls, end: "length" }, { text: "Done." }], [edit]);
		const id = await it.start("Go");
		expect((await it.rests(id)).state).toBe("idle");
		expect(edit.ran.splice(0)).toEqual([{ path: "first" }]);
		expect((await it.tools(id)).map(({ state }) => state)).toEqual(["done", "failed"]);
		expect(said(it.models.requests[1])).toContain("Nothing was done: edit got arguments, but they end in the middle.");
	}
	// Whole as it is, it can run; and without "length" a bracket that is missing is still put there.
	const turns: Turns = [{ calls: [call("edit", '{"path":"a"}')], end: "length" }, { calls: [call("edit", '{"path":"b"')] }, { text: "Done." }];
	const it = await kit(turns, [edit]);
	await it.rests(await it.start("Go"));
	expect(edit.ran).toEqual([{ path: "a" }, { path: "b" }]);
});

test("no call of an answer runs that was refused, and the chat goes on", async () => {
	const edit = tool("edit");
	const calls = [call("edit", { path: "a" }), call("edit", { path: "b" })];
	const it = await kit([{ text: "I", calls, end: "refused" }, { text: "Fine." }], [edit]);
	const id = await it.start("Go");
	expect((await it.rests(id)).state).toBe("failed");
	expect(edit.ran).toEqual([]);
	const ends = (await it.tools(id)).map(({ state, output }) => `${state}: ${output}`);
	expect(ends).toEqual(Array(2).fill("stopped: Nothing was done: the answer was refused before its end."));
	await it.backend.send(id, { text: "Again", files: [] });
	await it.rests(id);
	const [, , results] = it.models.requests[1].messages;
	expect(results.role === "results" && results.results.length).toBe(2);
	expect((await it.rows(id)).at(-1)).toBe("text: Fine.");
});

const filesOf = ({ messages }: ModelRequest) => messages.flatMap((message) => (message.role === "user" ? message.files : []));

test("a picture that the provider refuses is left out from then on, and stays on the page", async () => {
	const refuse = (request: ModelRequest) => ({ fail: new ModelError("refused", "It is too large.", 0, false, false, filesOf(request).slice(-1)) });
	const it = await kit([{ text: "A hat." }, refuse, { text: "I can't see the second." }, { text: "On." }, { text: "After a restart." }]);
	const pictures = ["a.png", "b.png"].map((name) => join(it.folder, name));
	for (const picture of pictures) writeFileSync(picture, picture);
	const id = (await it.backend.create({ folder: it.folder })).id;
	await it.backend.send(id, { text: "What is it?", files: [pictures[0]] });
	await it.rests(id);
	await it.backend.send(id, { text: "And this?", files: [pictures[1]] });
	expect((await it.rests(id)).state).toBe("idle");
	const { requests } = it.models;
	const sent = (n: number) => filesOf(requests[n]).length;
	expect([sent(0), sent(1), sent(2)]).toEqual([1, 2, 1]);
	expect(said(requests[2])).toContain("[Left out, as the provider refused it: ");
	expect((await it.rows(id)).some((row) => row.startsWith("note: The provider refused a picture or file"))).toBe(true);
	const { items } = await it.backend.open(id);
	expect(items.flatMap((item) => (item.type === "message" ? item.files : []))).toEqual(pictures);
	await it.backend.send(id, { text: "Go on", files: [] });
	await it.rests(id);
	await it.engine.close();
	const again = await kit([], [], { data: it.data, models: it.models });
	await again.backend.send(id, { text: "Go on", files: [] });
	await again.rests(id);
	expect([sent(3), sent(4)]).toEqual([1, 1]);
	const plain = (n: number) => requests[n].messages.map((message) => JSON.stringify(message));
	expect(plain(4).slice(0, plain(3).length)).toEqual(plain(3));
});

test("a refusal that no picture is left to blame for ends the turn", async () => {
	const it = await kit([
		(request) => ({ fail: new ModelError("refused", "Invalid image", 0, false, false, filesOf(request)) }),
		{ fail: new ModelError("refused", "Invalid image") },
	]);
	const picture = join(it.folder, "a.png");
	writeFileSync(picture, "a");
	const id = (await it.backend.create({ folder: it.folder })).id;
	await it.backend.send(id, { text: "Look", files: [picture] });
	expect((await it.rests(id)).state).toBe("failed");
	expect((await it.rows(id)).at(-1)).toBe("note: Invalid image");
});

/** A chat whose first message has so many pictures; a request with one of the bad ones fails, and says which only when it is alone. */
async function refusing(count: number, bad: number[], turns: Turns, before: (request: ModelRequest, n: number) => ModelError | null = () => null) {
	const it = await kit(turns);
	const asked: string[][] = [];
	const send = it.models.send.bind(it.models);
	it.models.send = async (server, request, signal, piece) => {
		const files = filesOf(request);
		const names = files.map((file) => readFileSync(file, "utf8"));
		asked.push(names);
		piece({ type: "text", text: "Half" });
		const other = before(request, asked.length);
		if (other) throw other;
		if (names.some((name) => bad.includes(Number(name)))) throw new ModelError("refused", "Can't read it.", 0, true, false, files);
		return send(server, request, signal, piece);
	};
	const files = Array.from({ length: count }, (_, n) => join(it.folder, `${n}.png`));
	files.forEach((file, n) => writeFileSync(file, `${n}`));
	const { id } = await it.backend.create({ folder: it.folder });
	await it.backend.send(id, { text: "Look", files });
	await it.rests(id);
	const log = () => readFileSync(join(it.data, "sessions", id, "log.jsonl"), "utf8").trim().split("\n").map((line) => JSON.parse(line));
	const left = () => log().filter(({ t }) => t === "left").map(({ files }) => files.length);
	return { it, id, asked: asked.map((names) => names.join("")), log, left };
}

test("one of several pictures is refused and the server doesn't say which: it is found, and only that one goes", async () => {
	const { it, id, asked, log, left } = await refusing(4, [2], [{ text: "I see." }, { text: "On." }]);
	expect(asked).toEqual(["0123", "123", "023", "013"]);
	expect(left()).toEqual([1]);
	// It is on the disk before the answer, and the note says it once.
	const kinds = log().map(({ t }) => t);
	expect(kinds.indexOf("left")).toBeLessThan(kinds.indexOf("answer"));
	expect(await it.rows(id)).toEqual(["message: Look", "text: I see.", "note: The provider refused a picture or file of this chat, so the model doesn't get it: Can't read it."]);
	await it.backend.send(id, { text: "Go on", files: [] });
	await it.rests(id);
	const [first, second] = it.models.requests.map(({ messages }) => JSON.stringify(messages[0]));
	expect(second).toBe(first);
	expect(first).toContain("[Left out, as the provider refused it: ");
});

test("two of two pictures are bad: the one alone is named, then the other", async () => {
	const { it, id, asked, left } = await refusing(2, [0, 1], [{ text: "I see none." }]);
	expect(asked).toEqual(["01", "1", "0", ""]);
	expect(left()).toEqual([1, 1]);
	expect((await it.info(id)).state).toBe("idle");
});

test("no picture alone is to blame: after eight tries all new ones go, and the chat says that nobody knows which", async () => {
	const { it, id, asked, left } = await refusing(10, [8, 9], [{ text: "I see none." }]);
	expect(asked).toHaveLength(10);
	expect(asked.at(-1)).toBe("");
	expect(left()).toEqual([10]);
	expect((await it.rows(id)).at(-1)).toMatch(/refused 10 pictures or files .*\nIt didn't say which one it means\.$/);
});

test("a server that is lost or stopped in the middle of the search says nothing about a picture", async () => {
	const lost = new ModelError("lost", "It broke.");
	const some = await refusing(3, [1], [{ text: "I see." }], (_, n) => (n === 2 || n === 4 ? lost : null));
	expect(some.asked).toEqual(["012", "12", "12", "02", "02"]);
	expect(some.left()).toEqual([1]);
	const key = await refusing(3, [1], [{ text: "I see." }], (_, n) => (n === 2 ? new ModelError("key", "No key.") : null));
	expect([(await key.it.info(key.id)).state, key.left()]).toEqual(["failed", []]);
	// Tries for a picture don't use up those for a lost server.
	const long = await refusing(8, [7], [{ text: "I see." }], (_, n) => (n > 8 && n < 13 ? lost : null));
	expect([(await long.it.info(long.id)).state, long.left()]).toEqual(["idle", [1]]);
});

test("a request that is refused without its pictures, too: they weren't to blame, and are back in the next one", async () => {
	const proxy = (request: ModelRequest) => ({ fail: new ModelError("refused", "Not through here.", 0, false, false, filesOf(request)) });
	for (const count of [1, 3]) {
		const it = await kit([...Array(count === 1 ? 2 : 5).fill(proxy), { text: "I see." }]);
		const files = Array.from({ length: count }, (_, n) => join(it.folder, `${n}.png`));
		files.forEach((file, n) => writeFileSync(file, `${n}`));
		const { id } = await it.backend.create({ folder: it.folder });
		await it.backend.send(id, { text: "Look", files });
		expect((await it.rests(id)).state).toBe("failed");
		expect(filesOf(it.models.requests.at(-1)!)).toEqual([]);
		expect(await it.rows(id)).toEqual(["message: Look", "note: Not through here."]);
		await it.backend.send(id, { text: "And now?", files: [] });
		expect((await it.rests(id)).state).toBe("idle");
		expect(filesOf(it.models.requests.at(-1)!)).toHaveLength(count);
	}
	// A server that names what it never got is not asked for ever.
	const odd = await kit(Array(30).fill({ fail: new ModelError("refused", "No.", 0, false, false, ["x", "y"]) }));
	expect((await odd.rests(await odd.start("Go"))).state).toBe("failed");
});

test("late numbers of an older request are added up, and don't take the place of a newer one's", async () => {
	const it = await kit([{ text: "a" }, { text: "b", usage: { prompt: 500 } }]);
	const id = await it.start("One");
	await it.rests(id);
	const send = it.models.send.bind(it.models);
	const [{ ...usage }] = await it.backend.stats(id);
	let late = () => {};
	it.models.send = () => new Promise((_, fail) => (late = () => fail(new ModelError("stopped", "Stopped.", 0, false, false, [], { ...usage, prompt: 30 }))));
	await it.backend.send(id, { text: "Two", files: [] });
	await sleep(50);
	await it.backend.stop(id);
	it.models.send = send;
	await it.backend.send(id, { text: "Three", files: [] });
	await it.rests(id);
	late();
	await until(async () => (await it.backend.stats(id)).length === 3);
	expect((await it.backend.stats(id)).map(({ prompt }) => prompt)).toEqual([100, 500, 30]);
	expect((await it.info(id)).usage?.prompt).toBe(500);
});

test("what a stopped or broken request used is counted, once for each", async () => {
	const usage = (prompt: number) => ({
		model: { provider: "made-up", model: "small" }, at: Date.now(), prompt, cached: 0, written: 5, readSpeed: 0, writeSpeed: 0,
		measured: false, firstPiece: 0, time: 1, drafted: 0, draftsKept: 0, cost: null,
	});
	const lost = new ModelError("lost", "It broke.", 0, true, false, [], usage(10));
	const it = await kit([{ fail: lost }, { fail: new ModelError("lost", "It broke.") }, { text: "Done." }]);
	const id = await it.start("Go");
	await it.rests(id);
	const prompts = async (id: string) => (await it.backend.stats(id)).map(({ prompt }) => prompt);
	expect(await prompts(id)).toEqual([10, 100]);
	// After a stop the numbers come later than the turn's end, also when Arbor closes.
	it.models.send = (_, __, signal) => new Promise((_, fail) => signal.addEventListener("abort", () =>
		setTimeout(() => fail(new ModelError("stopped", "Stopped.", 0, false, false, [], usage(30))), 30)));
	const work = async () => {
		await it.backend.send(id, { text: "More", files: [] });
		await until(async () => (await it.info(id)).state === "working");
		await sleep(20);
	};
	await work();
	await it.backend.stop(id);
	expect(await prompts(id)).toEqual([10, 100]);
	await until(async () => (await prompts(id)).length === 3);
	expect((await it.info(id)).usage?.prompt).toBe(30);
	expect((await it.backend.totals(0)).reduce((sum, { requests }) => sum + requests, 0)).toBe(3);
	await work();
	await it.engine.close();
	const again = await kit([], [], { data: it.data });
	expect((await again.backend.stats(id)).map(({ prompt }) => prompt)).toEqual([10, 100, 30, 30]);
});

test("a server that loads its model is waited for as long as it takes, and other tries aren't used up by it", async () => {
	const loads = { fail: new ModelError("busy", "Loading model", 0, false, true) };
	const lost = { fail: new ModelError("lost", "Nobody answers.") };
	const it = await kit([...Array(15).fill(loads), ...Array(5).fill(lost), ...Array(15).fill(loads), { text: "Here." }]);
	const id = await it.start("Go");
	expect((await it.rests(id)).state).toBe("idle");
	expect(it.models.requests).toHaveLength(36);
	expect(JSON.stringify(it.events)).toContain("Loading model\\nThe server still loads its model. Arbor waits for it, and Stop ends the waiting.");
	const stopped = await kit(Array(5_000).fill(loads));
	const other = await stopped.start("Go");
	await until(() => stopped.models.requests.length > 25);
	await stopped.backend.stop(other);
	expect((await stopped.rests(other)).state).toBe("idle");
	expect(await stopped.rows(other)).toEqual(["message: Go", "note: Loading model", "note: Stopped."]);
	// The same for a question outside of a chat, which counts what broke as well.
	const asks = await kit([...Array(10).fill(loads), { text: "A hat." }]);
	const ref = { provider: PROVIDER.id, model: "small" };
	expect(await asks.host.complete(ref, { text: "What?", files: [] }, new AbortController().signal)).toBe("A hat.");
});

test("a picture that can't be read right now goes as its path, and doesn't stand in the way of the next message", async () => {
	const it = await kit([{ text: "One." }, { text: "Two." }]);
	// A folder of this name can't be copied, as little as a file that another program has locked.
	const picture = join(it.folder, "a.png");
	mkdirSync(picture);
	const id = (await it.backend.create({ folder: it.folder })).id;
	await it.backend.send(id, { text: "Look", files: [picture] });
	expect((await it.rests(id)).state).toBe("idle");
	const [message] = it.models.requests[0].messages;
	expect(message.role === "user" && message.files).toEqual([]);
	expect(message.role === "user" && message.text).toContain(`- ${picture}`);
	expect((await it.rows(id))[1]).toBe(`note: The model gets only the path of what can't be read right now: ${picture}`);
	await it.backend.send(id, { text: "Go on", files: [] });
	await it.rests(id);
	expect((await it.rows(id)).at(-1)).toBe("text: Two.");
});

test("a stop is heard while a part gives its words for the prompt, and while a key is read", async () => {
	const never = new Promise<never>(() => {});
	const slow = await kit([], [], { source: { prompt: () => never } });
	let locked = false;
	const secrets = { ...madeUpSeals(), get: async () => (locked ? never : "key"), set: async () => {}, names: async () => [], hide: async (text: string) => text };
	const data = tempFolder();
	writeFileSync(join(data, "providers.json"), JSON.stringify([{ ...PROVIDER, secrets: ["key"] }]));
	const vault = await kit([], [], { secrets, data });
	await vault.backend.models(PROVIDER.id, true);
	locked = true;
	for (const it of [slow, vault]) {
		const id = await it.start("Go");
		await sleep(30);
		expect((await it.info(id)).state).toBe("working");
		await it.backend.stop(id);
		expect((await it.rests(id)).state).toBe("idle");
		expect(await it.rows(id)).toEqual(["message: Go", "note: Stopped."]);
	}
});

test("a level of thinking that the server refuses: a note, and the session and the list have what is left", async () => {
	const it = await kit([{ text: "One." }, { text: "Two." }]);
	const { send } = it.models;
	it.models.send = async (server, request, signal, piece) => {
		if (request.thinking === "high") piece({ type: "level", now: "off", left: ["off"], text: "It doesn't know that level." });
		return send(server, request, signal, piece);
	};
	const id = await it.start("Go", { thinking: "high" });
	expect((await it.rests(id)).thinking).toBe("off");
	expect(await it.rows(id)).toEqual(["message: Go", "text: One.", "note: It doesn't know that level."]);
	expect((await it.backend.models(PROVIDER.id, false))[0].thinking).toEqual(["off"]);
	await it.backend.send(id, { text: "Go on", files: [] });
	await it.rests(id);
	expect(it.models.requests.map(({ thinking }) => thinking)).toEqual(["high", "off"]);
});

test("how fast a server reads: the newest requests of the chat, then other chats, each by its length", async () => {
	const read = (prompt: number, readSpeed: number, cached = 0) => ({ text: "Yes.", usage: { prompt, cached, readSpeed } });
	const it = await kit([read(900, 100), read(1_000, 500, 100), read(1_000, 0), read(500, 500, 500)]);
	const ref = { provider: PROVIDER.id, model: "small" };
	const store = new Store(it.data); // As another window has it.
	const speed = (of = ref, id?: string) => (store.follow(), store.readSpeed(of, id));
	expect(speed()).toBe(0);
	const other = await it.start("One");
	await it.rests(other);
	expect(speed()).toBe(100);
	const id = await it.start("Two");
	await it.rests(id);
	// 900 tokens in 9 s and 900 in 1.8.
	expect(speed(ref, id)).toBeCloseTo(1_800 / 10.8, 6);
	// One without a speed, and one that all came from the cache, say nothing.
	for (const text of ["Three", "Four"]) {
		await it.backend.send(id, { text, files: [] });
		await it.rests(id);
	}
	expect(speed(ref, id)).toBeCloseTo(1_800 / 10.8, 6);
	expect(speed({ ...ref, model: "large" }, id)).toBe(0);
	// Ten are enough: what was before them, here and elsewhere, says nothing any more.
	const [last] = store.stats(id);
	for (let n = 0; n < 10; n++) store.count(id, { ...last, prompt: 3_000, cached: 0, readSpeed: 700 });
	expect(speed(ref, id)).toBeCloseTo(700, 6);
	store.close();
});
