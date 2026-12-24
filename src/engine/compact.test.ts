import { afterEach, expect, test } from "bun:test";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { ModelError, type ModelRequest } from "../api";
import { madeUpModels, MODEL, PROVIDER } from "../testing";
import { end, kit, type Kit, tool, until } from "./kit.test";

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
	const act = tool("do", { check: { needs: [{ why: "It must" }] } });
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
	await it.waits(id);
	await it.backend.stop(id);
	await it.rests(id);
	expect(act.ran).toHaveLength(0);
	// Put away once more, so that only the summary can tell, and opened by another program.
	await it.backend.compact(id);
	await it.rests(id);
	await it.engine.close();
	const again = await kit([], [read(), act], { data: it.data, models: it.models });
	await again.backend.change(id, { asking: "bypass" });
	tries = true;
	await again.host.send(id, wake, { by: "itself" });
	await again.waits(id);
	await again.backend.stop(id);
	await again.rests(id);
	expect(act.ran).toHaveLength(0);
	tries = true;
	await again.backend.send(id, { text: "Now I ask", files: [] });
	await again.rests(id);
	expect(act.ran).toHaveLength(1);
});
