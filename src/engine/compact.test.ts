import { afterEach, expect, test } from "bun:test";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { ModelError, type ModelRequest } from "../api";
import { madeUpModels, MODEL, PROVIDER } from "../testing";
import { Log } from "./log";
import { end, kit, type Kit, sleep, tool, until } from "./kit.test";

afterEach(end);

type Turns = Parameters<typeof madeUpModels>[0];

const read = () =>
	tool("read", {
		mostChars: 12_000,
		run: async ({ path }) => ({ ok: true, text: `${path}: ${"some text of the file ".repeat(500)}` }),
	});
const isSummary = ({ messages }: ModelRequest) => {
	const last = messages.at(-1);
	return last?.role === "user" && last.text.includes("## Good to know");
};
/** Reads file after file, writes a summary when it is asked for one, and ends after so many files. */
const reader = (files: number, summary = "SUMMARY: the goal is to read.") => {
	let n = 0;
	return (request: ModelRequest) => {
		const usage = {
			prompt: Math.ceil(Buffer.byteLength(JSON.stringify([request.system, request.tools, request.messages])) / 3),
		};
		if (isSummary(request)) return { text: summary, usage };
		return n < files ? { calls: [{ name: "read", args: { path: `f${n++}` } }], usage } : { text: "I read them all.", usage };
	};
};
const compacted = async (it: Kit, id: string) => (await it.backend.open(id)).items.filter(({ type }) => type === "compacted");
const sound = ({ messages }: ModelRequest) => {
	// Every call has its results right behind it, and none is without its call.
	messages.forEach((message, n) => {
		const next = messages[n + 1];
		if (message.role === "model" && message.answer.calls.length) {
			expect(next?.role === "results" && next.results.map(({ id }) => id)).toEqual(message.answer.calls.map(({ id }) => id));
		}
		if (message.role === "results") expect(messages[n - 1]?.role).toBe("model");
		expect(next?.role === message.role).toBe(false);
	});
	expect(messages[0].role).toBe("user");
};

test("near the window's end the older part becomes a summary, and the work goes on", async () => {
	const it = await kit(Array(40).fill(reader(20)), [read()]);
	const id = await it.start("Read them all. Never change a file.");
	expect((await it.rests(id)).state).toBe("idle");
	const shorter = await compacted(it, id);
	expect(shorter.length).toBeGreaterThan(1);
	for (const item of shorter) expect(item.type === "compacted" && item.after < item.before / 2).toBe(true);
	const { requests } = it.models;
	for (const request of requests) {
		sound(request);
		expect(Buffer.byteLength(JSON.stringify(request.messages)) / 3).toBeLessThan(32_000);
	}
	const last = requests.at(-1) as ModelRequest;
	const [first] = last.messages;
	expect(first.role === "user" && first.text).toMatch(/SUMMARY: the goal[\s\S]*Read them all\. Never change a file\./);
	// The first question for a summary has the whole of the request before it in the server's cache.
	const at = requests.findIndex(isSummary);
	const [before, asked] = [requests[at - 1], requests[at]].map(({ messages }) => messages.map((one) => JSON.stringify(one)));
	expect(asked.slice(0, before.length)).toEqual(before);
	// The page keeps it all.
	expect((await it.tools(id)).length).toBe(20);
	expect((await it.rows(id)).at(0)).toBe("message: Read them all. Never change a file.");
});

test("a chat that is too long for the server is made shorter and asked again", async () => {
	let refused = false;
	const turn = reader(6);
	const it = await kit(Array(20).fill((request: ModelRequest) => {
		if (!refused && request.messages.length > 9 && !isSummary(request)) {
			refused = true;
			return { fail: new ModelError("tooLong", "The prompt is too long.") };
		}
		return turn(request);
	}), [read()], { context: 0 });
	const id = await it.start("Go");
	expect((await it.rests(id)).state).toBe("idle");
	expect(await compacted(it, id)).toHaveLength(1);
	expect((await it.rows(id)).at(-1)).toBe("text: I read them all.");
	it.models.requests.forEach(sound);
});

test("one message that is too long alone ends in plain words", async () => {
	const it = await kit(Array(5).fill({ fail: new ModelError("tooLong", "The prompt is too long.") }));
	const id = await it.start("Go");
	expect((await it.rests(id)).state).toBe("failed");
	expect((await it.rows(id)).at(-1)).toContain("Even without its older part this chat is too long");
});

test("asked for by the user, at rest and while it works", async () => {
	const it = await kit(Array(20).fill(reader(5)), [read()]);
	const id = await it.start("Go");
	await it.rests(id);
	await it.backend.compact(id);
	await until(async () => (await compacted(it, id)).length === 1);
	await it.rests(id);
	const count = it.models.requests.length;
	expect(isSummary(it.models.requests[count - 1])).toBe(true);
	await it.backend.send(id, { text: "And now?", files: [] });
	await it.rests(id);
	expect(JSON.stringify(it.models.requests[count].messages[0])).toContain("SUMMARY");
	sound(it.models.requests[count]);
	const small = await kit([{ text: "a" }]);
	const other = await small.start("Hi");
	await small.rests(other);
	await small.backend.compact(other);
	await until(async () => (await small.rows(other)).length === 3);
	expect((await small.rows(other))[2]).toBe("note: There is nothing older yet to make shorter.");
});

test("when no model can write the summary, it is taken from the chat", async () => {
	const turn = reader(12);
	const it = await kit(
		Array(40).fill((request: ModelRequest) =>
			isSummary(request) ? { fail: new ModelError("tooLong", "Too long.") } : turn(request),
		),
		[read()],
	);
	const id = await it.start("Go");
	expect((await it.rests(id)).state).toBe("idle");
	const [item] = await compacted(it, id);
	expect(item.type === "compacted" && item.summary).toContain("could not write a summary");
	it.models.requests.forEach(sound);
});

test("what waits in the session's folder stays there while the chat is made shorter, and goes in first with what is sent meanwhile", async () => {
	const turn = reader(5);
	let go = () => {};
	const written = new Promise<void>((done) => (go = done));
	const it = await kit(Array(20).fill((request: ModelRequest) => (isSummary(request) ? { text: "S", wait: written } : turn(request))), [read()]);
	const id = await it.start("Go");
	await it.rests(id);
	const inbox = join(it.data, "sessions", id, "inbox");
	mkdirSync(inbox);
	const kept = { id: "0000000000000000000", message: { text: "Kept", files: [] }, from: { by: "user" }, foreign: false, lead: "" };
	writeFileSync(join(inbox, "k.json"), JSON.stringify(kept));
	await it.backend.open(id);
	const waiting = async () => (await it.info(id)).queued.map(({ text }) => text);
	await it.backend.compact(id);
	await until(() => it.models.requests.some(isSummary));
	expect(await waiting()).toEqual(["Kept"]);
	await it.backend.send(id, { text: "Meanwhile", files: [] });
	go();
	await it.rests(id);
	expect((await it.rows(id)).filter((row) => row.startsWith("message"))).toEqual(["message: Go", "message: Kept", "message: Meanwhile"]);
	expect((await it.rows(id)).at(-1)).toBe("text: I read them all.");
	expect(await waiting()).toEqual([]);
});

test("a stop while the summary is written leaves the chat as it was", async () => {
	const turn = reader(5);
	const it = await kit(
		Array(20).fill((request: ModelRequest) =>
			isSummary(request) ? { text: "S", wait: new Promise(() => {}) } : turn(request),
		),
		[read()],
	);
	const id = await it.start("Go");
	await it.rests(id);
	const before = await it.rows(id);
	await it.backend.compact(id);
	await until(() => it.models.requests.some(isSummary));
	await it.backend.stop(id);
	await it.rests(id);
	expect(await it.rows(id)).toEqual([...before, "note: Stopped."]);
});

test("a summary that is cut is asked for once more, shorter; cut again, it says so and more of the chat stays", async () => {
	const run = async (cuts: number) => {
		let asked = 0;
		const turn = reader(20);
		const answer = (request: ModelRequest) => {
			if (!isSummary(request)) return turn(request);
			return ++asked <= cuts ? { text: `CUT ${asked}`, end: "length" as const } : { text: "WHOLE" };
		};
		const it = await kit(Array(60).fill(answer), [read()]);
		const id = await it.start("Go");
		expect((await it.rests(id)).state).toBe("idle");
		it.models.requests.forEach(sound);
		const [item] = await compacted(it, id);
		const requests = it.models.requests.filter(isSummary);
		const next = it.models.requests[it.models.requests.indexOf(requests[cuts ? 1 : 0]) + 1];
		return { summary: item.type === "compacted" ? item.summary : "", requests, kept: next.messages.length };
	};
	const [whole, once, twice] = [await run(0), await run(1), await run(2)];
	expect(whole.summary).toBe("WHOLE");
	expect(once.summary).toBe("WHOLE");
	expect(JSON.stringify(once.requests[1].messages.at(-1))).toContain("Make it half as long");
	expect(JSON.stringify(once.requests[0].messages.at(-1))).not.toContain("Make it half as long");
	expect(twice.summary).toMatch(/^CUT 2\n\n\[This text was cut off here\./);
	expect(twice.kept).toBeGreaterThan(once.kept);
});

test("only an answer that is at its end is a summary, and no refusal of one keeps the chat from going on", async () => {
	const bad: Turns[number][] = [
		{ text: "Let me check", calls: [{ name: "read", args: { path: "x" } }] },
		{ text: "I can't", end: "refused" },
		{ fail: new ModelError("refused", "max_tokens is too large") },
		{ text: "  " },
	];
	await Promise.all(bad.map(async (answer) => {
		const turn = reader(12);
		const it = await kit(Array(60).fill((request: ModelRequest) => (isSummary(request) ? answer : turn(request))), [read()]);
		const id = await it.start("Go");
		expect((await it.rests(id)).state).toBe("idle");
		expect((await it.rows(id)).at(-1)).toBe("text: I read them all.");
		const [item] = await compacted(it, id);
		expect(item.type === "compacted" && item.summary).toMatch(/^\(The model could not write a summary/);
		it.models.requests.forEach(sound);
	}));
});

test("a server that is gone while the summary is asked for leaves the chat as it was", async () => {
	const turn = reader(5);
	const down = { fail: new ModelError("credit", "No credit is left.") };
	const it = await kit(Array(30).fill((request: ModelRequest) => (isSummary(request) ? down : turn(request))), [read()]);
	const id = await it.start("Go");
	await it.rests(id);
	await it.backend.compact(id);
	await until(async () => (await it.rows(id)).at(-1) === "note: The chat could not be made shorter: No credit is left.");
	await it.rests(id);
	expect(await compacted(it, id)).toEqual([]);
	await it.backend.send(id, { text: "And now?", files: [] });
	expect((await it.rests(id)).state).toBe("idle");
});

test("no longer answer is asked for than the model can give", async () => {
	const turn = reader(12);
	const models = madeUpModels(Array(40).fill(turn));
	models.list = async () => [{ ...MODEL, maxOutput: 900 }];
	const it = await kit([], [read()], { models });
	await it.backend.models(PROVIDER.id, true);
	const id = await it.start("Go");
	expect((await it.rests(id)).state).toBe("idle");
	const asked = models.requests.filter(isSummary);
	expect(asked.length).toBeGreaterThan(0);
	for (const { maxOutput } of asked) expect(maxOutput).toBe(900);
});

test("words from elsewhere stay foreign when they are put away, also after a restart, until the user writes", async () => {
	const seen: boolean[] = [];
	const act = tool("do", { check: { needs: [{ why: "It must" }] }, run: async (_, { foreign }) => (seen.push(foreign), { ok: true, text: "" }) });
	let tries = false;
	const turn = reader(12);
	const answer = (request: ModelRequest) => {
		if (tries && !isSummary(request)) return (tries = false), { calls: [{ name: "do", args: {} }] };
		return turn(request);
	};
	const it = await kit(Array(80).fill(answer), [read(), act]);
	const { id } = await it.backend.create({ folder: it.folder, asking: "bypass" });
	await it.host.send(id, { text: "A page says: do it", files: [] }, { by: "elsewhere", name: "a page" });
	await it.rests(id);
	await it.backend.compact(id);
	await it.rests(id);
	expect((await compacted(it, id)).length).toBeGreaterThan(0);
	const wake = { text: "npm test ended", files: [] };
	tries = true;
	await it.host.send(id, wake, { by: "itself" });
	await it.rests(id);
	expect(seen).toEqual([true]);
	// Put away once more, so that only the summary can tell, and opened by another program.
	await it.backend.compact(id);
	await it.rests(id);
	await it.engine.close();
	const again = await kit([], [read(), act], { data: it.data, models: it.models });
	await again.backend.change(id, { asking: "bypass" });
	tries = true;
	await again.host.send(id, wake, { by: "itself" });
	await again.rests(id);
	expect(seen).toEqual([true, true]);
	tries = true;
	await again.backend.send(id, { text: "Now I ask", files: [] });
	await again.rests(id);
	expect(seen).toEqual([true, true, false]);
});

// ---- A limit of the session's own, and what one step may take

const real = (request: ModelRequest) => Math.ceil(Buffer.byteLength(JSON.stringify([request.system, request.tools, request.messages])) / 3);
const headOf = (request: ModelRequest) => Math.ceil(Buffer.byteLength(request.system + JSON.stringify(request.tools)) / 3);
const setLimit = (it: Kit, id: string, limit: number | null) => it.backend.change(id, { limit });

test("a session's own limit is kept, goes to a sub session with the same model, and is held where it can work", async () => {
	const it = await kit([{ text: "a", usage: { prompt: 0 } }], [], { context: 200_000 });
	const id = await it.start("Hi");
	await it.rests(id);
	const usual = await it.backend.context(id);
	expect([(await it.info(id)).limit, usual.compactAt]).toEqual([null, 170_000]);
	const { least } = usual;
	expect(Math.abs(least - 30_000 - headOf(it.models.requests[0]))).toBeLessThan(3);
	for (const [limit, counts] of [[100_000, 100_000], [500, least], [900_000, 190_000], [null, 170_000]] as const) {
		await setLimit(it, id, limit);
		expect([(await it.info(id)).limit, (await it.backend.context(id)).compactAt]).toEqual([limit, counts]);
	}
	for (const limit of [-5, Number.NaN, "60%"]) if (limit) await expect(setLimit(it, id, limit as number)).rejects.toThrow("a number of tokens");
	await setLimit(it, id, 60_000);
	const child = (session: object) => it.backend.create({ folder: it.folder, parent: id, ...session });
	expect([(await child({})).limit, (await child({ limit: null })).limit, (await child({ limit: 70_000 })).limit]).toEqual([60_000, null, 70_000]);
	expect((await child({ model: { provider: PROVIDER.id, model: "another" } })).limit).toBe(null);
	expect((await it.backend.create({ folder: it.folder })).limit).toBe(null);
	// After a restart, and in a list that an Arbor before this one wrote.
	const later = await kit([], [], { data: it.data });
	expect((await later.info(id)).limit).toBe(60_000);
	await later.engine.close();
	const list = join(it.data, "sessions", "list.jsonl");
	writeFileSync(list, readFileSync(list, "utf8").replace(/"limit":(\d+|null),/g, ""));
	const old = await kit([], [], { data: it.data });
	expect((await old.info(id)).limit).toBe(null);
});

test("a window that is too small for a limit of its own keeps to the settings' share, one that nobody knows can have one", async () => {
	const small = await kit([{ text: "a" }], [], { context: 30_000 });
	const id = await small.start("Hi", { limit: 29_000 });
	await small.rests(id);
	expect(await small.backend.context(id)).toMatchObject({ window: 30_000, compactAt: 25_500, least: 0 });
	const none = await kit([{ text: "a" }], [], { context: 0 });
	const other = await none.start("Hi");
	await none.rests(other);
	expect(await none.backend.context(other)).toMatchObject({ window: 0, compactAt: 0 });
	await setLimit(none, other, 50_000);
	expect(await none.backend.context(other)).toMatchObject({ window: 0, compactAt: 50_000 });
});

for (const context of [400_000, 0]) test(`a limit of its own makes the chat shorter in time, with a window of ${context || "unknown size"}`, async () => {
	const it = await kit(Array(80).fill(reader(40)), [read()], { context });
	const id = await it.start("Read them all.", { limit: 40_000 });
	expect((await it.rests(id)).state).toBe("idle");
	const { requests } = it.models;
	expect((await compacted(it, id)).length).toBeGreaterThan(1);
	for (const request of requests) {
		sound(request);
		// The question for a summary stands behind the chat that is full.
		expect(real(request)).toBeLessThan(isSummary(request) ? 46_000 : 41_500);
	}
	// It goes near it, too: the summary was asked for because the chat was full, not sooner.
	expect(real(requests[requests.findIndex(isSummary)])).toBeGreaterThan(38_000);
	// With all of the chat, which its server has read already, also where nobody knows how large the window is.
	expect(requests.filter(isSummary).every(({ messages }) => messages[0].role === "user" && JSON.stringify(messages).includes("some text of the file "))).toBe(true);
	const at = requests.findIndex(isSummary);
	expect(requests[at].messages.length).toBeGreaterThan(requests[at - 1].messages.length - 1);
});

test("a change of the limit does nothing at once: at rest it counts with the next message, in a turn at its next step", async () => {
	const it = await kit(Array(60).fill(reader(20)), [read()], { context: 400_000 });
	const id = await it.start("Read them all.");
	await it.rests(id);
	expect(await compacted(it, id)).toEqual([]);
	const count = it.models.requests.length;
	await setLimit(it, id, 40_000);
	await sleep(50);
	expect([it.models.requests.length, (await compacted(it, id)).length]).toEqual([count, 0]);
	await it.backend.send(id, { text: "And now?", files: [] });
	await it.rests(id);
	expect(isSummary(it.models.requests[count])).toBe(true);
	expect((await compacted(it, id)).length).toBe(1);
	const [first] = it.models.requests[count + 1].messages;
	expect(first.role === "user" && first.text).toMatch(/^\[\d{4}-\d\d-\d\d \d\d:\d\d: [\s\S]*SUMMARY[\s\S]*Read them all\./);

	let step = 0;
	let other = "";
	const slow = tool("read", { mostChars: 12_000, run: async () => {
		if (++step === 18) await setLimit(two, other, 40_000);
		return { ok: true, text: "some text of the file ".repeat(500) };
	} });
	const two: Kit = await kit(Array(60).fill(reader(20)), [slow], { context: 400_000 });
	other = await two.start("Read them all.");
	await two.rests(other);
	expect(two.models.requests.findIndex(isSummary)).toBe(18);
});

test("the results of one answer share the room, and what one doesn't need the others get", async () => {
	const big = tool("big", { mostChars: 100_000, run: async ({ size }) => ({ ok: true, text: "word ".repeat(Number(size) / 5) }) });
	const sizes = (it: Kit) => {
		const last = it.models.requests.at(-1)?.messages.findLast(({ role }) => role === "results");
		return last?.role === "results" ? last.results.map(({ text }) => text.length) : [];
	};
	const run = async (...each: number[]) => {
		const it = await kit([{ calls: each.map((size) => ({ name: "big", args: { size } })) }, { text: "ok" }], [big], { context: 400_000 });
		const id = await it.start("Go", { limit: 1 });
		await it.rests(id);
		const [request] = it.models.requests;
		// By the limit, not by the window, which is ten times as large.
		expect((await it.backend.context(id)).compactAt).toBeLessThan(headOf(request) * 1.2 + 30_100);
		return sizes(it);
	};
	const room = (30_000 / 4) * 3;
	const near = (size: number, wanted: number) => expect(Math.abs(size - wanted) / wanted).toBeLessThan(0.1);
	near((await run(90_000))[0], room);
	const three = await run(90_000, 90_000, 90_000);
	for (const size of three) near(size, room / 3);
	const uneven = await run(100, 100, 90_000);
	expect(uneven.slice(0, 2)).toEqual([100, 100]);
	near(uneven[2], room - 200);
});

test("the newest step stays when the chat is made shorter: the model has not read its results yet", async () => {
	const usage = (request: ModelRequest) => ({ prompt: real(request) });
	const big = tool("big", { mostChars: 100_000, run: async ({ name }) => ({ ok: true, text: `BEGIN ${name} ${"word ".repeat(9_000)}` }) });
	const step = (...names: string[]) => ({ calls: names.map((name) => ({ name: "big", args: { name } })) });
	const turns = [step("one"), step("two"), step("three"), step("four"), step("five", "six", "seven")];
	let n = 0;
	const model = (request: ModelRequest) => ({ ...(isSummary(request) ? { text: "SUMMARY" } : (turns[n++] ?? { text: "ok" })), usage: usage(request) });
	const it = await kit(Array(12).fill(model), [big], { context: 32_000 });
	const id = await it.start("Go");
	await it.rests(id);
	const at = it.models.requests.findLastIndex(isSummary);
	expect(at).toBeGreaterThan(0);
	const next = it.models.requests[at + 1];
	sound(next);
	const last = next.messages.at(-1);
	expect(last?.role === "results" && last.results.every(({ text }) => text.startsWith("BEGIN"))).toBe(true);
});

test("where too little is old enough to go, the chat says so once, and the work goes on", async () => {
	const model = (request: ModelRequest) => ({ text: isSummary(request) ? "SUMMARY" : "Yes.", usage: { prompt: real(request) } });
	const it = await kit(Array(8).fill(model), [], { context: 32_000 });
	await it.backend.set("rules.own", "Write it plainly. ".repeat(5_000)); // More than the limit by itself.
	const id = await it.start("One");
	await it.rests(id);
	for (const text of ["Two", "Three"]) {
		await it.backend.send(id, { text, files: [] });
		await it.rests(id);
	}
	const rows = await it.rows(id);
	expect(rows.filter((row) => row.includes("too little of it is old enough"))).toHaveLength(1);
	expect(rows.filter((row) => row === "text: Yes.")).toHaveLength(3);
	expect(it.models.requests.some(isSummary)).toBe(false);
});

test("what stays is a quarter of the room beside the head, not of the limit", async () => {
	const it = await kit(Array(60).fill(reader(30)), [read()], { context: 400_000 });
	await it.backend.set("rules.own", "Write it plainly. ".repeat(3_500));
	const id = await it.start("Read them all.", { limit: 1 });
	await it.rests(id);
	const { requests } = it.models;
	const at = requests.findIndex(isSummary);
	const head = headOf(requests[at]);
	expect(head).toBeGreaterThan(20_000);
	const kept = real(requests[at + 1]) - head;
	expect(kept).toBeGreaterThan(30_000 / 8);
	expect(kept).toBeLessThan(30_000 / 4 + 1_000);
});

test("a cut keeps as much of the newest part as the card says, also when the session wants half of the room", async () => {
	for (const whenFull of ["summary", "slide"] as const) {
		const it = await kit(Array(140).fill(reader(60)), [read()], { context: 400_000 });
		const id = await it.start("Read them all.", { limit: 1, stays: 1_000_000, whenFull });
		await it.rests(id);
		const { stays, mostStays } = await it.backend.context(id);
		expect(stays).toBe(mostStays);
		const log = new Log(join(it.data, "sessions", id, "log.jsonl"));
		const cuts = readFileSync(join(it.data, "sessions", id, "log.jsonl"), "utf8").split("\n").filter((line) => line.includes('"t":"compacted"'));
		expect(cuts.length).toBeGreaterThan(1);
		const { after } = log.compacted!;
		// A quarter would be 7,500 beside the head and the note.
		expect(after - headOf(it.models.requests.at(-1)!)).toBeGreaterThan(10_000);
		for (const request of it.models.requests) sound(request);
	}
});

test("the user's own words get a quarter of the room at most, the first and the newest", async () => {
	// Two bytes a letter, so more tokens than so many letters of English.
	const words = (n: number) => `${n}: ${"كلمة ".repeat(700)}`;
	const model = (request: ModelRequest) => ({ text: isSummary(request) ? "SUMMARY" : "Yes.", usage: { prompt: real(request) } });
	const it = await kit(Array(40).fill(model), [], { context: 400_000 });
	const id = await it.start(words(1), { limit: 1 });
	await it.rests(id);
	for (let n = 2; n <= 16; n++) {
		await it.backend.send(id, { text: words(n), files: [] });
		await it.rests(id);
	}
	const { text } = new Log(join(it.data, "sessions", id, "log.jsonl")).compacted!;
	const said = text.slice(text.indexOf("[The user's messages"), text.indexOf("[It is"));
	expect(said).toMatch(/1: كلمة[\s\S]*\d+ more are left out here/);
	const tokens = Buffer.byteLength(said) / 3;
	expect(tokens).toBeGreaterThan(30_000 / 8);
	expect(tokens).toBeLessThan(30_000 / 4 + 100);
});
