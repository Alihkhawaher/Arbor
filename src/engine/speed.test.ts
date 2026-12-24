/** The times the plan asks for, on made-up chats. The limits leave room for a busy computer; the times are printed. */

import { afterEach, expect, test } from "bun:test";
import { mkdirSync, statSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { MODEL, PROVIDER } from "../testing";
import { end, kit } from "./kit.test";

afterEach(end);

const { gc } = (globalThis as unknown as { Bun: { gc(now: boolean): void } }).Bun;
const middle = (times: number[]) => times.toSorted((a, b) => a - b)[times.length >> 1];
const usage = {
	model: { provider: PROVIDER.id, model: MODEL.id },
	at: 0,
	prompt: 1000,
	cached: 0,
	written: 100,
	readSpeed: 0,
	writeSpeed: 0,
	measured: false,
	firstPiece: 0,
	time: 0,
	drafted: 0,
	draftsKept: 0,
	cost: null,
};

/** 10,000 items: a message, then text, a call and its result of 3,000 characters, 3 items a step. */
function longChat(folder: string, id: string) {
	const info = {
		id,
		title: "Long",
		folder,
		project: null,
		origin: { by: "user" },
		parent: null,
		model: usage.model,
		thinking: "default",
		mode: "act",
		created: 1,
		updated: 1,
		usage: null,
		recorded: false,
	};
	const lines: object[] = [{ t: "session", next: 1, info }];
	let next = 1;
	const add = (entry: object) => lines.push({ next, ...entry });
	add({
		t: "message",
		id: next++,
		at: 1,
		from: { by: "user" },
		text: "Go",
		files: [],
		sent: "Go",
		media: [],
		mode: "act",
		day: "2026-01-01",
	});
	add({ t: "head", id: next, system: "You are Arbor.", rules: "", tools: [] });
	while (next < 10_000) {
		const [thinking, text, call] = [next++, next++, next++];
		const answer = {
			text: "I read the next one. ".repeat(10),
			thinking: "Hm. ".repeat(50),
			calls: [{ id: `c${call}`, name: "read", args: '{"path":"a.ts"}' }],
			sealed: null,
			end: "calls",
			usage,
		};
		add({ t: "answer", at: 1, answer, ids: { thinking, text, calls: [call] }, took: 5 });
		add({
			t: "result",
			id: call,
			at: 1,
			call: `c${call}`,
			tool: "read",
			kind: "read",
			state: "done",
			title: "Read a.ts",
			detail: "",
			detailKind: "text",
			text: "const a = 1;\n".repeat(230),
			media: [],
			files: [],
			session: null,
			took: 3,
		});
	}
	return lines.map((line) => `${JSON.stringify(line)}\n`).join("");
}

test("a chat of 10,000 items opens, a list of 1,000 sessions loads, and a closed chat takes no memory", async () => {
	const seed = await kit([]);
	await seed.engine.close();
	const folder = join(seed.data, "sessions", "long");
	mkdirSync(folder);
	writeFileSync(join(folder, "log.jsonl"), longChat(seed.folder, "long"));
	for (let n = 0; n < 1_000; n++) {
		const one = join(seed.data, "sessions", `s${n}`);
		mkdirSync(one);
		writeFileSync(
			join(one, "log.jsonl"),
			`${JSON.stringify({ t: "session", next: 1, info: { id: `s${n}`, title: `S ${n}`, folder: seed.folder, updated: n, created: n } })}\n`,
		);
	}
	await (await kit([], [], { data: seed.data })).engine.close();
	let began = performance.now();
	const it = await kit([{ text: "Done." }], [], { data: seed.data });
	expect(await it.backend.sessions()).toHaveLength(1_001);
	const start = performance.now() - began;
	const times = [];
	for (let n = 0; n < 20; n++) {
		began = performance.now();
		const chat = await it.backend.open("long");
		times.push(performance.now() - began);
		expect(chat.items).toHaveLength(200);
		expect(chat.more).toBe(true);
	}
	began = performance.now();
	const { items } = await it.backend.older("long", 5_000);
	const older = performance.now() - began;
	expect(items.at(-1)?.id).toBe(4_999);
	gc(true);
	const before = process.memoryUsage().heapUsed;
	for (let n = 0; n < 50; n++) await it.backend.open("long");
	gc(true);
	const grown = (process.memoryUsage().heapUsed - before) / 1e6;
	began = performance.now();
	await it.backend.stats("long");
	const { parts } = await it.backend.context("long");
	const whole = performance.now() - began;
	expect(parts.results).toBeGreaterThan(1_000);
	began = performance.now();
	const { text } = await it.backend.chatFile("long", "markdown");
	const saved = performance.now() - began;
	expect(text.match(/^<details>$/gm)).toHaveLength(3_333);
	expect(text).not.toContain("Hm. ");
	began = performance.now();
	expect((await it.backend.chatFile("long", "html")).text.match(/^<details>$/gm)).toHaveLength(3_333);
	const page = performance.now() - began;
	const size = statSync(join(folder, "log.jsonl")).size / 1e6;
	console.log(
		`A chat of 10,000 items (${size.toFixed(1)} MB) opens in ${middle(times).toFixed(1)} ms (first ${times[0].toFixed(1)}), a page from its middle in ${older.toFixed(1)} ms, all of it is read in ${whole.toFixed(0)} ms and saved in ${saved.toFixed(0)} ms, as HTML in ${page.toFixed(0)}; an engine with 1,001 sessions starts in ${start.toFixed(0)} ms; 50 times opened: ${grown.toFixed(2)} MB more`,
	);
	expect(middle(times)).toBeLessThan(50);
	expect(saved).toBeLessThan(2_000);
	expect(page).toBeLessThan(4_000);
	expect(grown).toBeLessThan(3);
}, 30_000);

test("a streamed piece costs little, in a long answer too", async () => {
	const pieces = 20_000;
	const it = await kit([{ text: "x" }]);
	let spent = 0;
	it.models.send = async (_, request, _signal, piece) => {
		const text = "word ".repeat(2);
		// All that the processor does meanwhile, the events and the pages that follow them too.
		const before = process.cpuUsage();
		for (let n = 0; n < pieces; n++) {
			piece({ type: "text", text });
			// As from a server: the program does other things in between, and what was gathered goes out.
			if (n % 20 === 0) await new Promise((done) => setTimeout(done, 1));
		}
		const { user, system } = process.cpuUsage(before);
		spent = (user + system) / 1000;
		return {
			text: text.repeat(pieces),
			thinking: "",
			calls: [],
			sealed: null,
			end: "done",
			usage: { ...usage, model: { provider: PROVIDER.id, model: request.model.id } },
		};
	};
	const id = await it.start("Go");
	await it.rests(id);
	console.log(`A streamed piece costs ${(spent / pieces).toFixed(4)} ms`);
	expect(spent / pieces).toBeLessThan(0.2);
}, 30_000);
