import { afterEach, expect, test } from "bun:test";
import { execFileSync } from "node:child_process";
import { existsSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { applyChange, type Item, type Job, type ModelInfo, type ModelRequest, type NewSession, type PastSession, type Provider, type Server, type SessionInfo, type Stayed } from "../api";
import { madeUpModels, madeUpSeals, MODEL, PROVIDER, tempFolder } from "../testing";
import { always, end, fails, type Kit, kit, sleep, tool, until } from "./kit.test";
import { WORK } from "./prompt";
import { tellNews } from "./news";
import { GUIDE, NEWS } from "./texts";

afterEach(end);

const words = ({ messages }: ModelRequest) => JSON.stringify(messages);
const begin = (args: object) => ({ calls: [{ name: "start_session", args }] });

test("a sub session has its parent's model and folder, works beside it, and reports", async () => {
	let go = (_?: unknown) => {};
	const slow = new Promise((done) => (go = done));
	const child = { text: "I looked: it is right.", wait: slow };
	let main = "";
	const turn = ({ session, messages }: ModelRequest) =>
		session !== main ? child : { text: messages.length > 3 ? "It says it is right." : "I wait for it." };
	const it = await kit([begin({ message: "Review it", title: "Review" }), turn, turn, turn]);
	const id = (main = await it.start("Begin one", { thinking: "high" }));
	await until(async () => (await it.info(id)).state === "waitsForOthers");
	const sub = (await it.backend.sessions()).find(({ parent }) => parent === id);
	if (!sub) throw new Error("No sub session");
	expect(sub).toMatchObject({
		title: "Review",
		folder: it.folder,
		model: { provider: PROVIDER.id, model: MODEL.id },
		thinking: "high",
		state: "working",
		origin: { by: "session", session: id },
	});
	expect((await it.tools(id))[0]).toMatchObject({ state: "done", session: sub.id });
	go();
	await it.rests(id);
	await it.rests(sub.id);
	const rows = await it.rows(id);
	expect(rows.slice(-3)).toEqual(["text: I wait for it.", "message: I looked: it is right.", "text: It says it is right."]);
	expect(words(it.models.requests.at(-1) as ModelRequest)).toContain('is at its end, and this is its report');
	expect((await it.info(sub.id)).state).toBe("idle");
	expect(it.models.requests).toHaveLength(4);
});

test("a sub session may do no more than the one that starts it", async () => {
	const act = tool("do", {
		check: { needs: [{ why: "It must", again: { keys: ["do"], label: "for this", until: "session" } }] },
	});
	let main = "";
	const turn = ({ session, messages }: ModelRequest) =>
		session !== main && messages.length < 2 ? { calls: [{ name: "do", args: {} }] } : { text: "Fine." };
	for (const asking of ["auto", "bypass"] as const) {
		const it = await kit([begin({ message: "Sub task" }), turn, turn, turn, turn, turn], [act]);
		const id = (main = await it.start("Main task", { asking }));
		await until(async () => (await it.backend.sessions()).length === 2);
		const sub = (await it.backend.sessions()).find(({ parent }) => parent === id);
		expect(sub?.asking).toBe(asking);
		if (asking === "auto") {
			await it.waits(sub?.id ?? "");
			await it.backend.stop(sub?.id ?? "");
		}
		await until(async () => (await it.backend.sessions()).every(({ state }) => state === "idle"));
	}
	// In plan mode a sub session plans, too.
	const it = await kit([begin({ message: "Sub task" }), { text: "a" }, { text: "b" }, { text: "c" }], [act]);
	const id = await it.start("Main task", { mode: "plan" });
	await until(async () => (await it.backend.sessions()).length === 2);
	expect((await it.backend.sessions()).find(({ parent }) => parent === id)?.mode).toBe("plan");
	await until(async () => (await it.backend.sessions()).every(({ state }) => state === "idle"));
});

test("a session that is started on a page's words may do the same as the one that starts it", async () => {
	const turn = (request: ModelRequest) => ({ text: words(request).includes("Sub task") ? "Sub." : "Main." });
	const it = await kit([{ text: "Hello." }, begin({ message: "Sub task" }), turn, turn, turn]);
	const id = await it.start("Hello", { asking: "bypass" });
	await it.rests(id);
	await it.host.send(id, { text: "Start one", files: [] }, { by: "elsewhere", name: "a page" });
	await until(async () => (await it.backend.sessions()).length === 2);
	const sub = (await it.backend.sessions()).find(({ parent }) => parent === id);
	expect(sub?.asking).toBe("bypass");
	await until(async () => (await it.backend.sessions()).every(({ state }) => state === "idle"));
	const made = await it.host.start({ parent: id }, { text: "Sub task", files: [] }, { by: "elsewhere", name: "a page" });
	expect(made.asking).toBe("auto");
	await it.rests(made.id);
});

test("a session starts and tells only what may do no more than itself, but always the one that started it", async () => {
	const start = (permission?: string) => ({ name: "start_session", args: { message: "Sub task", ...(permission && { permission }) } });
	const send = (session: string) => ({ name: "send_to_session", args: { session, message: "Hi" } });
	const ORDER = ["secure", "auto", "bypass"] as const;
	for (const asking of ORDER) {
		let calls: { name: string; args: object }[] = [];
		const turn = (request: ModelRequest) => (words(request).includes("USER TASK") && calls.length ? { calls: calls.splice(0) } : { text: "Fine." });
		const it = await kit(Array(30).fill(turn));
		const others = await Promise.all(ORDER.map((one) => it.start(undefined, { asking: one })));
		const boss = await it.start(undefined, { asking: "bypass" });
		const id = await it.start(undefined, { asking, parent: boss });
		calls = [...ORDER.map(start), start(), start("root"), ...others.map(send), send(boss), { name: "list_sessions", args: {} }];
		await it.backend.send(id, { text: "USER TASK", files: [] });
		await it.rests(id);
		const all = await it.tools(id);
		const may = ORDER.indexOf(asking);
		const states = (from: number) => all.slice(from, from + 3).map(({ state }) => state);
		const wanted = ORDER.map((_, n) => (n <= may ? "done" : "failed"));
		expect(states(0)).toEqual(wanted);
		expect(all[3].state).toBe("done");
		expect(all[4].output).toContain('"root" is no permission. There are: secure, auto, bypass.');
		expect(states(5)).toEqual(wanted);
		expect(all[8].state).toBe("done");
		const made = (await it.backend.sessions()).filter(({ parent }) => parent === id).sort((a, b) => a.created - b.created);
		expect(made.map((one) => one.asking).toSorted()).toEqual([...ORDER.slice(0, may + 1), asking].toSorted());
		expect(all[9].output.split("may do more than you").length - 1).toBe(2 - may);
		if (may < 2) {
			expect(all[2].output).toContain("may do no more than itself");
			expect(all[7].output).toContain("is in Bypass and may do more than this one");
			expect(await it.rows(others[2])).toEqual([]);
		}
	}
});

test("the session tools find, read and write, and say what is wrong", async () => {
	const calls = (id: string) => [
		{ name: "list_sessions", args: {} },
		{ name: "read_session", args: { session: id } },
		{ name: "send_to_session", args: { session: id, message: "Hi" } },
		{ name: "send_to_session", args: { session: "nobody", message: "Hi" } },
		{ name: "list_models", args: {} },
		{ name: "list_models", args: { provider: PROVIDER.id } },
		{ name: "start_session", args: { message: "x", model: "made-up/big" } },
		{ name: "list_models", args: { words: "Small" } },
		{ name: "list_models", args: { words: "big" } },
	];
	let other = "";
	const it = await kit([{ text: "I am the other." }, () => ({ calls: calls(other) }), { text: "One." }, { text: "Two." }]);
	other = await it.start("Who are you?");
	await it.rests(other);
	const id = await it.start("Go");
	await it.rests(id);
	await it.rests(other);
	const out = (await it.tools(id)).map(({ state, output }) => `${state}: ${output}`);
	expect(out[0]).toContain(`${other}: "Who are you?", rests`);
	expect(out[1]).toContain("I am the other.");
	expect(out[2]).toContain("Sent.");
	expect(out[3]).toContain('failed: There is no session "nobody"');
	expect(out[4]).toContain("- made-up: Made up");
	expect(out[5]).toContain("made-up/small (32k context; takes image)");
	expect(out[6]).toContain('No model fits "made-up/big".\n- made-up/small');
	expect(out[7]).toBe("done: - made-up/small");
	expect(out[8]).toContain("No provider has a model of that name.");
	expect((await it.rows(other)).includes("message: Hi")).toBe(true);
});

test("a session is started on a model by its name alone, and where several fit they are named", async () => {
	const all = ["claude-opus-5-5", "claude-opus-5-6", "gpt-6-sol"].map((id) => ({ ...MODEL, id, name: id }));
	const starts = (model: string) => ({ calls: [{ name: "start_session", args: { message: "Sub task", model } }] });
	const done = { text: "Done." };
	const made = madeUpModels([starts("opus"), starts("Opus 5.5"), ...Array(6).fill(done)]);
	const it = await kit([], [], { models: { ...made, requests: made.requests, list: async () => all } });
	const id = await it.start("Go", { model: { provider: PROVIDER.id, model: "gpt-6-sol" } });
	await until(async () => (await it.backend.sessions()).length === 2 && (await it.backend.sessions()).every(({ state }) => state === "idle"));
	expect((await it.tools(id))[0].output).toBe('Several models fit "opus". Write one of them:\n- made-up/claude-opus-5-5\n- made-up/claude-opus-5-6');
	expect((await it.backend.sessions()).find(({ parent }) => parent === id)?.model).toEqual({ provider: PROVIDER.id, model: "claude-opus-5-5" });
});

test("a job keeps a session waiting, wakes it, and is stopped with it", async () => {
	let stopped = 0;
	const it = await kit([{ text: "It runs." }, { text: "It is done." }]);
	const id = await it.start("Run it in the background");
	await it.rests(id);
	const job: Job = { id: "one", kind: "command", title: "npm test", since: Date.now(), until: null, log: null };
	const end = it.host.addJob(id, job, () => void stopped++);
	expect(await it.info(id)).toMatchObject({ state: "waitsForOthers", jobs: [{ id: "one" }] });
	end();
	await it.host.send(id, { text: "npm test ended with 0", files: [] }, { by: "itself" });
	await it.rests(id);
	expect((await it.rows(id)).at(-1)).toBe("text: It is done.");
	it.host.addJob(id, job, () => void stopped++);
	await it.backend.stopJob(id, "one");
	expect(stopped).toBe(1);
	await it.backend.remove(id);
	expect(stopped).toBe(2);
});

test("the user's yes to a job that waits counts only for what they saw", async () => {
	const it = await kit([{ text: "Hello" }]);
	const id = await it.start("Hi");
	await it.rests(id);
	const allowed: string[] = [];
	const add = (whole: string) => {
		const job: Job = { id: "one", kind: "timer", title: "At night", since: Date.now(), until: null, log: null, waits: { why: "Arbor didn't write its file.", whole } };
		it.host.addJob(id, job, () => {}, async () => void allowed.push(whole));
	};
	add("npm test");
	expect((await it.info(id)).jobs[0].waits?.whole).toBe("npm test");
	add("npm publish");
	await expect(it.backend.allowJob(id, "one", "npm test")).rejects.toThrow("It isn't as you saw it any more");
	await expect(it.backend.allowJob(id, "two", "npm publish")).rejects.toThrow("It isn't as you saw it any more");
	expect(allowed).toEqual([]);
	await it.backend.allowJob(id, "one", "npm publish");
	expect(allowed).toEqual(["npm publish"]);
	it.host.addJob(id, { id: "own", kind: "timer", title: "Mine", since: 0, until: null, log: null }, () => {}, async () => void allowed.push("own"));
	await expect(it.backend.allowJob(id, "own", "")).rejects.toThrow("It isn't as you saw it any more");
});

test("back to a message and forth again, with the files and without", async () => {
	const it = await kit([{ text: "a" }, { text: "b" }, { text: "c" }, { text: "d" }]);
	const id = await it.start("One");
	await it.rests(id);
	await it.backend.send(id, { text: "Two", files: [] });
	await it.rests(id);
	const second = (await it.backend.open(id)).items[2].id;
	await it.backend.restore(id, second, { files: true, chat: true });
	const both = 'The chat and the files are as they were before the message "Two"';
	expect(await it.rows(id)).toEqual(["message: One", "text: a", `note: ${both}`]);
	await it.backend.undoRestore(id);
	expect(await it.rows(id)).toEqual(["message: One", "text: a", "message: Two", "text: b", `note: Undone: ${both}`]);
	await it.backend.restore(id, second, { files: false, chat: true });
	await it.backend.send(id, { text: "Three", files: [] });
	await it.rests(id);
	expect(await it.rows(id)).toEqual(["message: One", "text: a", 'note: The chat is as it was before the message "Two"', "message: Three", "text: c"]);
	expect(words(it.models.requests[2])).not.toContain("Two");
	expect(it.copies.filter((what) => !what.startsWith("make"))).toEqual([`restore ${second}`, "undo"]);
});

test("the chat names the files that a restore left as they are, and the restore can still be undone", async () => {
	const stayed: Stayed[] = [{ path: "a.ts", why: "changed" }, { path: "b.ts", why: "changed" }, { path: "c.ts", why: "unclear" }];
	const it = await kit([{ text: "a" }, { text: "b" }], [], {
		checkpoints: { make: async () => null, restore: async () => ({ stayed, changed: [], mark: "" }), undo: async () => ({ stayed: stayed.slice(0, 1), changed: [], mark: "" }), forget: async () => {} },
	});
	const id = await it.start("One");
	await it.rests(id);
	await it.backend.send(id, { text: "Two", files: [] });
	await it.rests(id);
	const second = (await it.backend.open(id)).items[2].id;
	const said = 'The chat and the files are as they were before the message "Two". Left as they are, since something else changed them: a.ts, b.ts. Left as it is, since something else may have changed it: c.ts';
	expect(await it.backend.restore(id, second, { files: true, chat: true })).toEqual(["a.ts", "b.ts", "c.ts"]);
	expect(await it.rows(id)).toEqual(["message: One", "text: a", `note: ${said}`]);
	expect(await it.backend.undoRestore(id)).toEqual(["a.ts"]);
	expect(await it.rows(id)).toEqual(["message: One", "text: a", "message: Two", "text: b", 'note: Undone: The chat and the files are as they were before the message "Two". Left as it is, since something else changed it: a.ts']);
	expect(await it.backend.restore(id, second, { files: false, chat: true })).toEqual([]);
});

test("after very many messages of other sessions without a word of the user, a session asks them, and rests until then", async () => {
	const it = await kit(Array(6).fill({ text: "a" }));
	const other = (await it.backend.create({ folder: it.folder })).id;
	const send = (id: string, count: number) => {
		for (let n = 0; n < count; n++) void it.host.send(id, { text: `n${n}`, files: [] }, { by: "session", session: other });
	};
	const queued = async (id: string) => (await it.info(id)).queued.length;
	const id = await it.start("Go");
	await it.rests(id);
	send(id, 200);
	await it.rests(id);
	expect(await queued(id)).toBe(0);
	const count = it.models.requests.length;
	send(id, 1);
	const { id: item, ask, tool: row } = await it.waits(id);
	expect([row, ask?.type === "question" && ask.options]).toEqual(["messages", ["Go on", "Not now"]]);
	expect(ask?.type === "question" && ask.question).toContain("200 messages came from other sessions");
	await it.backend.answer(id, item, { type: "question", text: "Not now" });
	expect((await it.rests(id)).state).toBe("idle");
	// More of them begin nothing and ask nothing.
	send(id, 2);
	await sleep(50);
	expect([await queued(id), (await it.info(id)).state, it.models.requests.length]).toEqual([3, "idle", count]);
	await it.backend.send(id, { text: "Go on, then", files: [] });
	await it.rests(id);
	expect([await queued(id), it.models.requests.length]).toEqual([0, count + 1]);
	// What the user writes while it asks is a yes.
	send(id, 200);
	await it.waits(id);
	await it.backend.send(id, { text: "I am here", files: [] });
	await it.rests(id);
	expect(await queued(id)).toBe(0);
	expect((await it.tools(id)).at(-1)).toMatchObject({ tool: "messages", state: "done" });
}, 30_000);

/** The notes of restores in a chat, as they say now whether they can be undone. */
const restores = (items: Item[]) => items.flatMap((item) => (item.type === "note" && item.undo !== undefined ? [item.undo] : []));

test("a restore's note says whether it can be undone: on an open page, in a chat opened anew, after a restart, and to another program", async () => {
	const gate = { open: () => {} };
	const wait = new Promise<void>((done) => (gate.open = done));
	const it = await kit([{ text: "a" }, { text: "b" }, { text: "c", wait }, { text: "d" }]);
	const id = await it.start("One");
	await it.rests(id);
	await it.backend.send(id, { text: "Two", files: [] });
	await it.rests(id);
	const second = (await it.backend.open(id)).items[2].id;
	const other = await kit([], [], { data: it.data });
	/** As the pages do it: with a change missing, the chat is opened again. */
	const shown = async ({ backend, engine }: Kit) => {
		let chat = await backend.open(id);
		engine.listen((event) => {
			if (event.type === "chat" && event.session === id && !applyChange(chat, event.rev, event.change)) void backend.open(id).then((now) => (chat = now));
		});
		return () => restores(chat.items);
	};
	const [page, far] = [await shown(it), await shown(other)];
	/** What each page that is open, and each program, has at the end. */
	const all = async (...expected: boolean[]) => {
		const now = async () => [
			page(), far(), restores((await it.backend.open(id)).items), restores((await other.backend.open(id)).items),
			restores((await it.backend.older(id, 1_000)).items),
		];
		const same = Array(5).fill(expected);
		await until(async () => JSON.stringify(await now()) === JSON.stringify(same), 5_000).catch(() => {});
		expect(await now()).toEqual(same);
	};
	await it.backend.restore(id, second, { files: true, chat: false });
	await all(true);
	// Another restore: only the last one can be undone.
	await it.backend.restore(id, second, { files: true, chat: false });
	await all(false, true);
	// Nothing came of this turn.
	await it.backend.compact(id);
	await it.rests(id);
	await all(false, true);
	await (await kit([], [], { data: it.data })).backend.undoRestore(id);
	// The first one still is as it was, and that the second was undone can be taken back.
	await all(false, true);
	await it.backend.restore(id, second, { files: false, chat: true });
	await all(true);
	// The chat goes on: it can be undone all the same, but not while it works.
	await it.backend.send(id, { text: "Three", files: [] });
	await fails(it.backend.undoRestore(id), "working");
	gate.open();
	await it.rests(id);
	await all(true);
}, 30_000);

test("a session that is taken away lies in the trash with its sub sessions", async () => {
	const it = await kit([{ text: "a", wait: new Promise(() => {}) }]);
	const id = await it.start("Hello");
	const sub = (await it.backend.create({ parent: id })).id;
	await until(() => it.models.requests.length);
	await it.backend.remove(id);
	expect(await it.backend.sessions()).toEqual([]);
	expect(readdirSync(join(it.data, "trash")).sort()).toEqual([id, sub].sort());
	expect(it.events.filter(({ type }) => type === "sessionGone")).toHaveLength(2);
	expect(it.copies.slice(-2)).toEqual([`forget ${sub}`, `forget ${id}`]);
	expect(readFileSync(join(it.data, "trash", id, "log.jsonl"), "utf8")).toContain("Hello");
});

test("a provider's key goes to the vault, and to no other address than the one it was typed for", async () => {
	const field = { help: "", default: "", choices: [] };
	const known = [
		{
			id: "shop",
			name: "Shop",
			about: "",
			local: false,
			keyPage: "",
			fields: [
				{ ...field, key: "url", label: "Address", secret: false, required: false },
				{ ...field, key: "key", label: "Key", secret: true, required: true },
			],
		},
	];
	const got: Record<string, string>[] = [];
	const made = madeUpModels([]);
	const it = await kit([], [], {
		models: { ...made, known: [...made.known, ...known], list: async ({ secrets }) => (got.push(secrets), [MODEL]) },
	});
	const { backend } = it;
	const shop = { id: "", name: "My shop", known: "shop", values: { url: "https://one.example/v1" }, secrets: [] };
	await fails(backend.saveProvider(shop, {}), '"Key" is missing.');
	const saved = await backend.saveProvider(shop, { key: "k-1" });
	expect(saved).toEqual({ ...shop, id: "my-shop", secrets: ["key"] });
	await backend.models("my-shop", true);
	expect(got.at(-1)).toEqual({ key: "k-1" });
	expect([...it.vault.values()]).toEqual(["k-1"]);
	// The same server at another path keeps it, another server doesn't get it.
	await backend.saveProvider({ ...saved, values: { url: "https://one.example/v2" } }, {});
	await fails(backend.saveProvider({ ...saved, values: { url: "https://two.example/v1" } }, {}), '"Key" is missing.');
	expect((await backend.saveProvider(shop, { key: "k-2" })).id).toBe("my-shop-2");
	expect(readFileSync(join(it.data, "providers.json"), "utf8")).not.toContain("k-1");
	await backend.removeProvider("my-shop");
	expect([...it.vault.values()]).toEqual(["k-2"]);
	expect(JSON.stringify(it.events)).not.toContain("k-2");
});

test("an answer of the server that a provider had before counts for nothing", async () => {
	const asked: { url: string; answer: () => void }[] = [];
	const list = ({ provider: { values: { url } } }: Server) =>
		url === PROVIDER.values.url
			? Promise.resolve([MODEL])
			: new Promise<ModelInfo[]>((done) => asked.push({ url, answer: () => done([{ ...MODEL, id: url }]) }));
	const it = await kit([], [], { models: { ...madeUpModels([]), list } });
	const saveAs = (url: string, { backend } = it) => backend.saveProvider({ ...PROVIDER, id: "mine", values: { url } }, {});
	const ask = async () => (await it.backend.models("mine", true)).map(({ id }) => id);
	const kept = () => it.backend.models("mine", false).then((models) => models.map(({ id }) => id));
	await saveAs("old");
	const before = ask();
	await until(() => asked.length === 1);
	await saveAs("new");
	const after = ask();
	await until(() => asked.length === 2);
	asked[0].answer();
	await before;
	// The newer question is still out, and whoever asks now waits for it too.
	const together = ask();
	await sleep(20);
	expect(asked.map(({ url }) => url)).toEqual(["old", "new"]);
	asked[1].answer();
	expect([await after, await together, await kept()]).toEqual([["new"], ["new"], ["new"]]);

	// Another window saves it while this one asks.
	const other = await kit([], [], { data: it.data });
	const old = ask();
	await until(() => asked.length === 3);
	await saveAs("newest", other);
	await until(async () => (await it.backend.providers()).some(({ values }) => values.url === "newest"));
	asked[2].answer();
	await old;
	expect(readFileSync(join(it.data, "models.json"), "utf8")).not.toContain('"new"');
	// It looks for what other windows wrote every half second.
	await until(() => (void kept(), asked.length === 4));
	asked[3].answer();
	expect(await kept()).toEqual(["newest"]);
});

test("a chat of another program comes in as it was, and goes on", async () => {
	const it = await kit([{ text: "On." }]);
	const usage = {
		model: { provider: PROVIDER.id, model: MODEL.id },
		at: 5,
		prompt: 1,
		cached: 0,
		written: 1,
		readSpeed: 0,
		writeSpeed: 0,
		measured: false,
		firstPiece: 0,
		time: 0,
		drafted: 0,
		draftsKept: 0,
		cost: null,
	};
	const past: PastSession = {
		info: {
			id: "old-1",
			title: "",
			folder: it.folder,
			project: null,
			parent: null,
			model: usage.model,
			created: 1,
			updated: 9,
			recorded: false,
		},
		messages: [
			{ at: 1, from: { by: "user" }, message: { role: "user", text: "Read a", files: [] } },
			{
				at: 2,
				message: {
					role: "model",
					answer: {
						text: "I read.",
						thinking: "Hm",
						calls: [{ id: "x", name: "read", args: '{"path":"a.ts"}' }],
						sealed: null,
						end: "calls",
						usage,
					},
				},
			},
			{ at: 3, message: { role: "results", results: [{ id: "x", name: "read", ok: true, text: "text of a", files: [] }] } },
		],
	};
	await it.engine.adopt(past);
	await it.engine.adopt(past);
	const info = await it.info("old-1");
	expect(info).toMatchObject({ title: "Read a", state: "idle", created: 1, updated: 9 });
	expect(await it.rows("old-1")).toEqual(["message: Read a", "thinking: Hm", "text: I read.", "read done: text of a"]);
	// Null would be a thought that still goes on.
	expect((await it.backend.open("old-1")).items[1]).toMatchObject({ type: "thinking", took: 0 });
	await it.backend.send("old-1", { text: "Go on", files: [] });
	await it.rests("old-1");
	expect(it.models.requests[0].messages.map(({ role }) => role)).toEqual(["user", "model", "results", "user"]);

	// Some servers count the calls of each answer from 0 again.
	const [first, answered] = past.messages.slice(1);
	if (answered.message.role !== "results" || first.message.role !== "model") throw new Error();
	const { answer } = first.message;
	const call = { ...answer.calls[0], id: "0" };
	const step = (sealed: string, ...texts: string[]): PastSession["messages"] => [
		{
			at: 2,
			message: { role: "model", answer: { ...answer, calls: texts.map(() => call), sealed: { format: "made-up", data: sealed } } },
		},
		{ at: 3, message: { role: "results", results: texts.map((text) => ({ id: "0", name: "read", ok: true, text, files: [] })) } },
	];
	const messages = [past.messages[0], ...step("one", "a"), ...step("two", "b"), ...step("three", "c", "d")];
	await it.engine.adopt({ info: { ...past.info, id: "old-2" }, messages });
	expect((await it.tools("old-2")).map(({ output }) => output)).toEqual(["a", "b", "c", "d"]);
	await it.backend.send("old-2", { text: "Go on", files: [] });
	await it.rests("old-2");
	const sent = it.models.requests[1].messages;
	const asked = sent.flatMap((message) => (message.role === "model" ? message.answer.calls.map(({ id }) => id) : []));
	const got = sent.flatMap((message) => (message.role === "results" ? message.results : []));
	expect(new Set(asked).size).toBe(4);
	expect(got.map(({ id }) => id)).toEqual(asked);
	expect(got.map(({ text }) => text)).toEqual(["a", "b", "c", "d"]);
	expect(sent.flatMap((message) => (message.role === "model" ? [message.answer.sealed?.data] : []))).toEqual(["one", undefined, undefined]);
});

test("the tasks that come with Arbor: the recorded example without a model, the others in a folder of their own", async () => {
	const it = await kit([{ text: "I look." }, { text: "Again." }]);
	const all = await it.backend.templates();
	expect(all.map(({ id }) => id).filter((id) => id !== "check-my-pc")).toEqual(["first-lesson", "website-to-connector", "ask-a-stronger-model", "example", "check-my-linux"]);
	const seen = await it.backend.useTemplate("example", true);
	expect(seen).toMatchObject({ recorded: true, state: "idle" });
	const { items } = await it.backend.open(seen.id);
	expect(items.length).toBeGreaterThan(15);
	expect(await it.backend.sessions()).toHaveLength(2);
	await fails(it.backend.send(seen.id, { text: "x", files: [] }), "recording");
	await it.backend.remove(seen.id);
	await it.backend.useTemplate("example", true);
	expect(await it.backend.sessions()).toHaveLength(2);

	const run = await it.backend.useTemplate("check-my-linux", false);
	await it.rests(run.id);
	expect(run).toMatchObject({ title: "Check my Linux", asking: "auto", mode: "act", recorded: false });
	expect(readdirSync(run.folder).sort()).toEqual(["GUIDE.md", "look.sh"]);
	expect(readFileSync(join(run.folder, "look.sh")).includes(13)).toBe(false);
	expect((await it.backend.projects()).map(({ name }) => name)).toEqual(["Arbor's example", "Health Check"]);
	// Another run begins with the files as they came, and what the last one left is kept.
	writeFileSync(join(run.folder, "notes.md"), "mine");
	const next = await it.backend.useTemplate("check-my-linux", false);
	await it.rests(next.id);
	expect(readdirSync(next.folder)).toHaveLength(2);
	expect(readFileSync(join(it.data, "tasks-earlier", "check-my-linux", "notes.md"), "utf8")).toBe("mine");
	expect(await it.backend.projects()).toHaveLength(2);
});

test("the lesson has the guide beside it, and every heading and task that a text names is there", async () => {
	const it = await kit([{ text: "Let's begin." }]);
	const lesson = await it.backend.useTemplate("first-lesson", false);
	await it.rests(lesson.id);
	expect(lesson).toMatchObject({ title: "Start here: learn Arbor", asking: "auto" });
	expect(readFileSync(join(lesson.folder, "GUIDE.md"), "utf8")).toBe(GUIDE);
	const titles = (await it.backend.templates()).map(({ title }) => title);
	const steps = readFileSync(join(lesson.folder, "STEPS.md"), "utf8");
	for (const text of [GUIDE, steps]) for (const title of ["Turn a website into a connector", "Ask a stronger model"]) expect([text.includes(`*${title}*`), titles.includes(title)]).toEqual([true, true]);
	expect(GUIDE).toContain(`*${titles[0]}*`);
	expect(GUIDE).toContain("\n## The first time\n");
});

test("the news begin with the version that is built, and no line of them gets lost", () => {
	const { version } = JSON.parse(readFileSync(join(import.meta.dirname, "../package.json"), "utf8"));
	expect(NEWS[0].version).toBe(version);
	expect(NEWS.length).toBeGreaterThan(3);
	const lines = NEWS.flatMap(({ fresh, better, fixed }) => [...fresh, ...better, ...fixed]);
	expect(lines).toEqual(readFileSync(join(import.meta.dirname, "texts/news.md"), "utf8").split("\n").filter((line) => line.startsWith("- ")).map((line) => line.slice(2)));
	for (const line of lines) expect(line).toMatch(/^\*\*.+\*\*.+\.$/);
	for (const { version, day, fresh, better, fixed } of NEWS) expect([/^\d+\.\d+\.\d+$/.test(version), /^20\d\d-\d\d-\d\d$/.test(day), fresh.length + better.length + fixed.length > 0]).toEqual([true, true, true]);
});

test("an update is told once, to who had an Arbor before; going back tells nothing", async () => {
	const told: string[] = [];
	const notices = { settle: async (key: string) => void told.push(`settle ${key}`), put: async (key: string, { title }: { title: string }) => void told.push(`${key}: ${title}`) };
	const start = async (data: string, used: boolean, version: string) => (await tellNews(data, used, notices, version), told.splice(0));
	const fresh = tempFolder();
	expect(await start(fresh, false, "5.0.9")).toEqual([]);
	expect(await start(fresh, true, "5.0.9")).toEqual([]);
	expect(await start(fresh, true, "5.0.10")).toEqual(["settle news", "news: Arbor is now 5.0.10"]);
	expect(await start(fresh, true, "5.0.9")).toEqual([]);
	expect(await start(fresh, true, "5.0.10")).toEqual([]);
	// The first that keeps its version finds work of an earlier one.
	const used = tempFolder();
	expect(await start(used, true, "5.0.13")).toEqual(["settle news", "news: Arbor is now 5.0.13"]);
	writeFileSync(join(used, "version"), "?");
	expect((await start(used, true, "5.0.13")).length).toBe(2);
});

test("a script for Windows' own PowerShell is plain ASCII, as that reads it in the PC's old encoding", () => {
	expect(readFileSync(join(import.meta.dirname, "templates/check-my-pc/look.ps1")).every((byte) => byte < 128 && byte !== 13)).toBe(true);
});

test("the look at a PC tells a real `python3` from the Store's placeholder, and its guide knows every row", () => {
	const [look, guide] = ["look.ps1", "GUIDE.md"].map((name) => readFileSync(join(import.meta.dirname, "templates/check-my-pc", name), "utf8"));
	const rows = [...look.matchAll(/\bRow '([A-Z]\d+)'/g)].map(([, code]) => code);
	expect(rows).toContain("C11");
	expect(rows.filter((code) => !new RegExp(`\\b${code}\\b`).test(guide))).toEqual([]);
	if (process.platform !== "win32") return;
	// Only that part of it, with made-up programs.
	const part = look.slice(look.indexOf("$python, $python3 ="), look.indexOf("$node ="));
	const real = "C:\\Python\\python.exe";
	const placeholder = "C:\\made-up\\WindowsApps\\python3.exe";
	const seen = (python: string, python3: string, store = "") => execFileSync("powershell", ["-NoProfile", "-Command", `
		function Row($code, $what, $fine, $now) { "$code $fine $now" }
		function App($name) { if ($name -eq 'python.exe') { '${python}' } else { '${python3}' } }
		function Said { 'Python 3' }
		function Get-ChildItem { ${store} }
		${part}`], { encoding: "utf8", windowsHide: true }).split(/\r?\n/).filter((row) => /^C(?:6|11) /.test(row));
	expect(seen(real, placeholder)).toEqual(["C6 True Python 3", "C11 False only the Store's placeholder"]);
	expect(seen(real, "")).toEqual(["C6 True Python 3", "C11 False missing"]);
	expect(seen(real, "C:\\Python\\python3.exe")).toEqual(["C6 True Python 3", "C11 True Python 3"]);
	expect(seen(placeholder, placeholder, "'a package'")).toEqual(["C6 True Python 3", "C11 True Python 3"]);
	expect(seen(placeholder, placeholder)).toEqual(["C6 False only the Store's placeholder"]);
}, 60_000);

test("a new session has the model the user chose last, else the first that can use tools", async () => {
	const all = [{ ...MODEL, id: "plain", tools: false }, MODEL, { ...MODEL, id: "large" }];
	const made = madeUpModels([begin({ message: "Look", model: "made-up/large" }), ...Array(5).fill({ text: "a" })]);
	const it = await kit([], [], { models: { ...made, requests: made.requests, list: async () => all } });
	const usual = async () => (await it.backend.create({ folder: it.folder })).model?.model;
	expect(await usual()).toBe("small");
	const id = await it.start("Go");
	await until(async () => (await it.backend.sessions()).every(({ state }) => state === "idle"));
	// That a session chose one for another doesn't count.
	expect((await it.backend.sessions()).some(({ model }) => model?.model === "large")).toBe(true);
	expect(await usual()).toBe("small");
	await it.backend.change(id, { model: { provider: PROVIDER.id, model: "large" } });
	expect(await usual()).toBe("large");
	await it.backend.set("models.default", "made-up/plain");
	expect(await usual()).toBe("plain");
	expect(Object.keys((await it.backend.settings()).values)).not.toContain("models.chosen");
});

/** Two windows, and a vault that takes its time: it looks at once and answers late (`early`), or looks only then. */
async function slowVault(early: boolean, secretFields = ["key", "more"]) {
	const field = { help: "", default: "", choices: [], required: false };
	const fields = [{ ...field, key: "url", label: "Address", secret: false }, ...secretFields.map((key) => ({ ...field, key, label: key, secret: true }))];
	const made = madeUpModels([]);
	const models = { ...made, known: [...made.known, { id: "shop", name: "Shop", about: "", local: false, keyPage: "", fields }] };
	const vault = new Map<string, string>();
	const it = { slow: 0, breaks: "", held: new Map<string | null, Promise<void>>() };
	const secrets = {
		...madeUpSeals(),
		names: async () => [...vault.keys()],
		hide: async (text: string) => text,
		get: async (name: string) => {
			const then = vault.get(name) ?? null;
			await sleep(it.slow * 3);
			return early ? then : (vault.get(name) ?? null);
		},
		set: async (name: string, value: string | null) => {
			await sleep(it.slow);
			await it.held.get(value);
			if (value !== null && value === it.breaks) throw new Error("The vault broke.");
			if (value === null) vault.delete(name);
			else vault.set(name, value);
		},
	};
	const here = await kit([], [], { models, secrets });
	const there = await kit([], [], { models, secrets, data: here.data });
	const save = ({ backend }: Kit, host: string, key?: string, more?: string) =>
		backend.saveProvider({ id: "mine", name: "", known: "shop", values: { url: `https://${host}.example/v1` }, secrets: [] }, { ...(key && { key }), ...(more && { more }) });
	/** What a request would take now, such as "one key-of-one". */
	const pair = async ({ host }: Kit) => {
		const server = await host.server("mine");
		return `${new URL(server!.provider.values.url).host.split(".")[0]} ${Object.values(server!.secrets).join(" ") || "-"}`;
	};
	await save(here, "one", "key-of-one");
	await until(async () => (await there.host.server("mine")) !== null);
	return Object.assign(it, { here, there, vault, save, pair, secrets, models });
}

for (const early of [true, false])
	test(`no address ever gets the key of another, whenever a request begins and whichever window saves; the vault looks ${early ? "early" : "late"}`, async () => {
		const it = await slowVault(early);
		const { here, there, save, pair } = it;
		it.slow = 10;
		let [from, to] = ["one", "two"];
		for (const window of [here, there, here]) {
			let isSaved = false;
			const pairs = [pair(here), pair(there)];
			await sleep(2);
			const saving = save(window, to, `key-of-${to}`).finally(() => (isSaved = true));
			while (!isSaved) {
				pairs.push(pair(here), pair(there));
				await sleep(3);
			}
			await saving;
			const right = [`${from} key-of-${from}`, `${from} -`, `${to} -`, `${to} key-of-${to}`];
			expect((await Promise.all(pairs)).filter((one) => !right.includes(one))).toEqual([]);
			expect([await pair(here), await pair(there)]).toEqual([right[3], right[3]]);
			[from, to] = [to, from];
		}
	}, 20_000);

/** Changes the provider "mine" in the file, as an editor or another program does. */
function byHand({ data }: Kit, change: (row: Record<string, unknown>) => object) {
	const path = join(data, "providers.json");
	const rows = JSON.parse(readFileSync(path, "utf8")) as Record<string, unknown>[];
	writeFileSync(path, JSON.stringify(rows.map((row) => (row.id === "mine" ? change(row) : row))));
}
const at = (host: string) => ({ values: { url: `https://${host}.example/v1` } });

test("an address that was changed in the file doesn't get the key, and the pages say why and ask for one", async () => {
	const { here, there, vault, save, pair } = await slowVault(false);
	const secretsOf = async ({ backend }: Kit) => (await backend.providers()).find(({ id }) => id === "mine")!.secrets;
	const NO = "The key of Shop was given for https://one.example, so it wasn't sent to https://two.example. Type it in again";
	expect(await pair(here)).toBe("one key-of-one");
	const events = here.events.length;
	byHand(here, (row) => ({ ...row, ...at("two") }));
	for (const it of [here, there]) {
		await fails(pair(it), NO);
		await fails(it.backend.models("mine", false), NO);
		expect(await secretsOf(it)).toEqual([]);
	}
	await until(() => here.events.slice(events).some((event) => event.type === "changed" && event.what === "providers"));
	expect(vault.size).toBe(1);
	// Another path is the same host.
	byHand(here, (row) => ({ ...row, values: { url: "https://one.example/v2" } }));
	expect(await pair(here)).toBe("one key-of-one");
	expect(await secretsOf(here)).toEqual(["key"]);
	// Of another kind it could be asked at a host of that kind.
	byHand(here, (row) => ({ ...row, known: "custom" }));
	await fails(pair(here), "was given for https://one.example");
	// Without an address it would be the usual one of that kind, such as a port of this computer.
	for (const values of [{}, { url: "" }]) {
		byHand(here, (row) => ({ ...row, known: "custom", values }));
		await fails(pair(here), "so it wasn't sent to its usual address");
	}
	byHand(here, (row) => ({ ...row, known: "shop", ...at("two") }));
	// Saved without a key it has none, and the old one is gone.
	await save(here, "two");
	expect([await pair(here), await pair(there), vault.size]).toEqual(["two -", "two -", 0]);
	await save(here, "two", "key-of-two");
	byHand(here, (row) => ({ ...row, ...at("three") }));
	await save(there, "three", "key-of-three");
	expect([await pair(here), await pair(there), [...vault.values()]]).toEqual(["three key-of-three", "three key-of-three", ["key-of-three"]]);
});

test("a key has a host only by Arbor's own seal, and those from before got the one they had at the first start", async () => {
	const { here, vault, save, pair, secrets, models } = await slowVault(false);
	await here.backend.saveProvider({ id: "other", name: "", known: "shop", ...at("two"), secrets: [] }, { key: "key-of-other" });
	const [mine, other] = ["mine", "other"].map((id) => JSON.parse(readFileSync(join(here.data, "providers.json"), "utf8")).find((row: Provider) => row.id === id));
	expect(typeof mine.keyFor).toBe("string");
	for (const keyFor of [undefined, "", "made up", other.keyFor]) {
		byHand(here, () => ({ ...mine, ...at("two"), keyFor }));
		await fails(pair(here), "was given for another address, so it wasn't sent to https://two.example");
	}
	byHand(here, () => mine);
	expect(await pair(here)).toBe("one key-of-one");

	// The Arbor before this one wrote no seal.
	const before = await kit([], [], { models, secrets: { ...secrets, ...madeUpSeals() } });
	writeFileSync(join(before.data, "providers.json"), JSON.stringify([{ ...mine, keyFor: undefined }]));
	await before.engine.close();
	const sealed = { ...secrets, ...madeUpSeals() };
	const first = await kit([], [], { models, data: before.data, secrets: sealed });
	await until(() => readFileSync(join(before.data, "providers.json"), "utf8").includes("keyFor"));
	expect(await pair(first)).toBe("one key-of-one");
	byHand(first, (row) => ({ ...row, ...at("two") }));
	await fails(pair(first), "was given for https://one.example");
	await first.engine.close();
	byHand(first, ({ keyFor, ...row }) => row);
	const second = await kit([], [], { models, data: before.data, secrets: sealed });
	await fails(pair(second), "was given for another address");
	expect(vault.get("provider/mine/key")).toBe("key-of-one");
	await save(second, "two", "key-of-two");
	expect(await pair(second)).toBe("two key-of-two");
});

test("an id that was written into the file leads to no other secret, not even at the first start", async () => {
	const { models } = await slowVault(false);
	const data = (await kit()).data;
	const vault = new Map([["provider/mine/key", "k-1"], ["mcp/x/sign-in", "k-2"], ["media/key", "k-3"], ["key", "k-4"]]);
	const read: string[] = [];
	const secrets = {
		...madeUpSeals(), names: async () => [...vault.keys()], set: async () => {},
		get: async (name: string) => (read.push(name), vault.get(name) ?? null),
	};
	const ids = ["mine/key", "../mcp/x", "../../media", "", "/", "mine/../mine", "a b"];
	const row = { name: "Shop", known: "shop", ...at("one") };
	writeFileSync(join(data, "providers.json"), JSON.stringify(ids.map((id) => ({ ...row, id, secrets: ["key", "", "sign-in", "../key"] }))));
	const it = await kit([], [], { models, data, secrets });
	for (const id of ids) await fails(it.host.server(id), "was given for another address");
	expect(read).toEqual([]);
	await fails(it.backend.saveProvider({ ...row, id: "../mcp/x", secrets: [] }, { key: "k" }), "The id of a provider");
});

test("a save that breaks off leaves a provider without a key, never one with the key of another address", async () => {
	const it = await slowVault(false);
	const { here, there, vault, save, pair } = it;
	it.breaks = "key-of-two";
	await fails(save(here, "two", "key-of-two"), "The vault broke");
	expect([await pair(here), await pair(there), vault.size]).toEqual(["two -", "two -", 0]);
	expect((await here.backend.providers()).find(({ id }) => id === "mine")!.secrets).toEqual([]);
	it.breaks = "";
	await save(here, "two", "key-of-two");
	expect(await pair(there)).toBe("two key-of-two");
	// Nothing goes when the change can't be saved.
	writeFileSync(join(here.data, "providers.json"), "[ {");
	await fails(save(here, "three", "key-of-three"), "can't read");
	expect([...vault.values()]).toEqual(["key-of-two"]);
});

test("a window that hasn't heard yet of another address doesn't take its key back to the old one", async () => {
	const { here, there, vault, save, pair } = await slowVault(false);
	await sleep(600);
	await here.backend.providers(); // It looked just now, so for half a second it doesn't by itself.
	await save(there, "two", "key-of-two");
	await save(here, "one");
	expect([await pair(here), await pair(there), vault.size]).toEqual(["one -", "one -", 0]);
});

test("two windows that give a provider another address at once don't mix their keys", async () => {
	const it = await slowVault(false);
	const { here, there, save, pair } = it;
	for (const wait of [0, 5, 15, 25]) {
		it.slow = 0;
		await save(here, "one", "key-of-one");
		it.slow = 10;
		const first = save(here, "two", "key-of-two").catch(({ message }) => message);
		await sleep(wait);
		const second = save(there, "three", "key-of-three").catch(({ message }) => message);
		for (const end of await Promise.all([first, second])) if (typeof end === "string") expect(end).toContain("at the same time");
		expect(["two key-of-two", "two -", "three key-of-three", "three -"]).toContain(await pair(here));
	}
}, 20_000);

test("an address without its protocol is read as the models read it: another computer doesn't get the key, another path keeps it", async () => {
	const { here, vault } = await slowVault(false);
	const move = async (url: string, key?: string) => {
		await here.backend.saveProvider({ id: "mine", name: "", known: "shop", values: { url }, secrets: [] }, key ? { key } : {});
		return (await here.host.server("mine"))!.secrets.key ?? "-";
	};
	for (const [from, ...others] of [
		["localhost:1234", "other:1234", "localhost:1235", "http://other:1234", "https://localhost:1234"],
		["one.example:8443/v1", "two.example:8443/v1", "one.example/v1", "http://one.example:8443/v1"],
		["one.example/v1", "two.example/v1"],
		["odd://one.example/v1", "odd://two.example/v1"],
	])
		for (const to of others) {
			expect([from, await move(from, "k-1")]).toEqual([from, "k-1"]);
			expect([from, to, await move(to), vault.size]).toEqual([from, to, "-", 0]);
		}
	for (const [from, ...others] of [
		["localhost:1234", "localhost:1234/v2", " LocalHost:1234/V2/ ", "http://localhost:1234/v1"],
		["one.example:8443/v1", "ONE.example:8443", "https://one.example:8443/v2"],
		["one.example/v1", "One.Example/v2", "https://one.example:443"],
	]) {
		await move(from, "k-1");
		for (const to of others) expect([to, await move(to)]).toEqual([to, "k-1"]);
	}
});

test("a sync writes a server's key for the address it was listed with, in one step, and takes it away without the server", async () => {
	const { here, there, vault, save, pair } = await slowVault(false, ["key"]);
	const NO = "Its server was changed meanwhile. Sync again.";
	const row = async ({ host }: Kit = here) => (await host.keyed()).find(({ id }) => id === "mine");
	const put = (value: string | null, address = "https://one.example", { host }: Kit = here) =>
		host.setKey("mine", address, value !== null, () => void (value === null ? vault.delete("provider/mine/key") : vault.set("provider/mine/key", value)));
	expect(await row()).toEqual({ id: "mine", address: "https://one.example", has: true, strange: false });
	await put("synced");
	expect([await pair(here), await pair(there)]).toEqual(["one synced", "one synced"]); // At once, in both windows.
	await put(null);
	expect([await pair(here), (await row())?.has, vault.size]).toEqual(["one -", false, 0]);
	await put("synced");
	expect([await pair(here), (await row())?.strange]).toEqual(["one synced", false]);
	// Another address by now, whoever changed it: nothing is written.
	await fails(put("other", "https://two.example"), NO);
	await save(there, "two", "key-of-two");
	await fails(put("other"), NO);
	expect([await pair(here), [...vault.values()]]).toEqual(["two key-of-two", ["key-of-two"]]);
	byHand(here, (one) => ({ ...one, ...at("three") }));
	expect(await row()).toEqual({ id: "mine", address: "https://three.example", has: true, strange: true });
	await fails(put("other", "https://three.example"), NO);
	await fails(pair(here), "so it wasn't sent to https://three.example");
	// What fails while it writes leaves the server as it was.
	await save(here, "three", "key-of-three");
	await fails(here.host.setKey("mine", "https://three.example", false, () => { throw new Error("It broke."); }), "It broke.");
	expect(await pair(here)).toBe("three key-of-three");
	await here.backend.removeProvider("mine");
	await fails(put("other", "https://three.example"), NO);
	expect(vault.size).toBe(0);
});

test("a sync has no server whose key may be one half of two, or that has none, and writes no key to it", async () => {
	for (const fields of [["key", "more"], ["more"], []]) {
		const { here, vault } = await slowVault(false, fields);
		if (!fields.includes("key")) byHand(here, (row) => ({ ...row, secrets: [] }));
		const before = [...vault];
		expect([fields, await here.host.keyed()]).toEqual([fields, []]);
		for (const has of [true, false]) await fails(here.host.setKey("mine", "https://one.example", has, () => vault.clear()), "Sync again.");
		expect([...vault]).toEqual(before);
	}
	// A second secret that its kind doesn't know, from the file.
	const { here } = await slowVault(false, ["key"]);
	expect((await here.host.keyed()).length).toBe(1);
	byHand(here, (row) => ({ ...row, secrets: ["key", "secretKey"] }));
	expect(await here.host.keyed()).toEqual([]);
});

test("where a field makes the address, another region or resource doesn't get the key, and another project keeps it", async () => {
	const { here, vault } = await slowVault(false);
	const move = async (values: Record<string, string>, key?: string) => {
		await here.backend.saveProvider({ id: "mine", name: "", known: "shop", values, secrets: [] }, key ? { key } : {});
		return (await here.host.server("mine"))!.secrets.key ?? "-";
	};
	for (const field of ["resource", "region"])
		for (const url of [undefined, `https://{${field}}.example/v1`]) {
			const at = (value: string, project: string) => ({ ...(url && { url }), [field]: value, project });
			expect(await move(at("first", "a"), "k-1")).toBe("k-1");
			expect([field, url, await move(at("first", "b"))]).toEqual([field, url, "k-1"]);
			expect([field, url, await move(at("second", "b")), vault.size]).toEqual([field, url, "-", 0]);
		}
});

test("a save that another window overtakes with another address leaves nothing of its own there, and brings nothing back from it", async () => {
	const { here, there, held, save, pair } = await slowVault(false);
	await save(here, "one", "key-of-one", "more-of-one");
	let go = () => {};
	held.set("new-of-one", new Promise((done) => (go = done)));
	const late = save(here, "one", "new-of-one").catch(({ message }) => message);
	await save(there, "two", "key-of-two", "more-of-two");
	go();
	expect(await late).toContain("at the same time");
	expect([await pair(here), await pair(there)]).toEqual(["two more-of-two", "two more-of-two"]);
});

test("a model that its server names twice is there once, as it was named first", async () => {
	const list = async () => [MODEL, { ...MODEL, id: "large" }, { ...MODEL, name: "Again" }];
	const it = await kit([], [], { models: { ...madeUpModels([]), list } });
	const models = await it.backend.models(PROVIDER.id, true);
	expect(models.map(({ id, name }) => [id, name])).toEqual([[MODEL.id, MODEL.name], ["large", MODEL.name]]);
	expect(await it.backend.models(PROVIDER.id, false)).toEqual(models);
});

/** Two windows on one folder. Each server lists one model, with its address and the key it got as its name; `held` keeps an answer back. */
async function twoWindows() {
	const held = new Map<string, Promise<void>>();
	const field = { help: "", default: "", choices: [], required: false };
	const fields = [{ ...field, key: "url", label: "Address", secret: false }, { ...field, key: "key", label: "Key", secret: true }];
	const made = madeUpModels([]);
	const vault = new Map<string, string>();
	const secrets = {
		...madeUpSeals(), get: async (name: string) => vault.get(name) ?? null, names: async () => [...vault.keys()], hide: async (text: string) => text,
		set: async (name: string, value: string | null) => void (value === null ? vault.delete(name) : vault.set(name, value)),
	};
	const list = async ({ provider: { values }, secrets }: Server) => {
		await held.get(values.url);
		return [{ ...MODEL, id: `${values.url} ${secrets.key ?? "-"}` }];
	};
	const models = { ...made, known: [...made.known, { id: "shop", name: "Shop", about: "", local: false, keyPage: "", fields }], list };
	const here = await kit([], [], { models, secrets });
	const there = await kit([], [], { models, secrets, data: here.data });
	const save = (url: string, key?: string) => there.backend.saveProvider({ id: "mine", name: "", known: "shop", values: { url }, secrets: [] }, key ? { key } : {});
	const names = async () => (await here.backend.models("mine", false)).map(({ id }) => id);
	/** What a page here gets that asks as soon as it hears of the change. */
	const heard = () => new Promise<string[]>((done, fail) => {
		const leave = here.engine.listen((event) => {
			if (event.type !== "changed" || event.what !== "providers") return;
			leave();
			names().then(done, fail);
		});
	});
	return { here, there, held, save, names, heard };
}

test("the models of a provider that another window changed are asked for anew, whatever was known, also when only its key is new", async () => {
	const { here, save, names, heard } = await twoWindows();
	const file = join(here.data, "models.json");
	let next = heard();
	await save("one", "k-1");
	expect(await next).toEqual(["one k-1"]);
	for (const [url, key, name] of [["two", "k-1", "two k-1"], ["two", "k-2", "two k-2"]]) {
		const before = readFileSync(file);
		next = heard();
		await save(url, key);
		// As long as the other window hasn't taken the old list away, or when a third one just wrote it.
		writeFileSync(file, before);
		expect(await next).toEqual([name]);
	}
	// What is known is of this provider now: nobody asks again.
	const { mine } = JSON.parse(readFileSync(file, "utf8"));
	await names();
	expect(JSON.parse(readFileSync(file, "utf8")).mine).toEqual(mine);
	expect(Object.keys((await here.backend.providers())[0]).sort()).toEqual(["id", "known", "name", "secrets", "values"]);
}, 20_000);

test("a page that asks after a change in another window doesn't wait for the server of before", async () => {
	const { held, save, names, heard } = await twoWindows();
	let answer = () => {};
	held.set("one", new Promise((done) => (answer = done)));
	let next = heard();
	await save("one");
	await Promise.race([next, sleep(3_000)]);
	next = heard();
	await save("two");
	expect(await Promise.race([next, sleep(4_000)])).toEqual(["two -"]);
	answer();
	await sleep(50);
	expect(await names()).toEqual(["two -"]);
}, 20_000);

test("a new session never fails for a model whose provider is gone: it has the one chosen last, or none", async () => {
	const it = await kit();
	const { backend } = it;
	await backend.saveProvider({ ...PROVIDER, id: "other" }, {});
	const gone = { provider: "gone", model: "x" };
	const chosen = { provider: "other", model: "large" };
	const parent = await backend.create({ folder: it.folder, model: { provider: PROVIDER.id, model: "small" } });
	await backend.change(parent.id, { model: gone });
	await backend.set("models.default", "gone/x");
	await backend.create({ folder: it.folder, model: chosen });
	expect((await backend.create({ folder: it.folder })).model).toEqual(chosen);
	const other = await backend.create({ folder: it.folder, model: gone });
	expect(other.model).toEqual(chosen);
	expect(await it.rows(other.id)).toEqual(['note: The provider "gone" is not set up any more. So this session has the model large of "other".']);
	expect(await it.rows((await backend.create({ folder: it.folder, model: chosen })).id)).toEqual([]);
	expect((await backend.create({ folder: it.folder, parent: parent.id })).model).toEqual(chosen);
	// That somebody tried the one that is gone changes nothing of what was chosen last.
	expect((await backend.create({ folder: it.folder })).model).toEqual(chosen);
	for (const { id } of await backend.providers()) await backend.removeProvider(id);
	expect((await backend.create({ folder: it.folder, model: chosen })).model).toBeNull();
});

test("a session made before there was a provider begins when there is one", async () => {
	const it = await kit([{ text: "a" }]);
	await it.backend.removeProvider(PROVIDER.id);
	const id = await it.start();
	expect((await it.info(id)).model).toBeNull();
	await it.backend.saveProvider({ ...PROVIDER, id: "mine" }, {});
	await it.backend.send(id, { text: "Go", files: [] });
	await it.rests(id);
	expect((await it.info(id)).model).toEqual({ provider: "mine", model: MODEL.id });
	expect((await it.rows(id)).at(-1)).toBe("text: a");
});

test("a part gets all items of a chat, whole, and those of a turn with its message first", async () => {
	const long = "x".repeat(20_000);
	const it = await kit([{ calls: [{ name: "do", args: {} }] }, { text: "b" }], [tool("do", { run: async () => ({ ok: true, text: long }) })]);
	const id = await it.start("Go");
	await it.rests(id);
	const items = await it.host.items(id);
	expect(items.map(({ type }) => type)).toEqual(["message", "tool", "text"]);
	expect(items[1]).toMatchObject({ output: long, cut: false });
	expect((await it.tools(id))[0].cut).toBe(true);
	expect(it.ended[0].items[0].type).toBe("message");
});

test("settings, projects and what the window holds", async () => {
	const it = await kit([{ text: "A longer answer than that. ".repeat(20) }]);
	await fails(it.backend.set("chat.compactAt", 200), "can't have this value");
	await it.backend.set("rules.own", "Say please.");
	writeFileSync(join(it.folder, "AGENTS.md"), "Use tabs.");
	const project = await it.backend.saveProject({ id: "", name: "", folder: it.folder });
	const id = await it.start("Hello", { project: project.id });
	await it.rests(id);
	expect(it.models.requests[0].system).toMatch(/Say please\.[\s\S]*Use tabs\./);
	const { window, compactAt, parts } = await it.backend.context(id);
	expect([window, compactAt]).toEqual([32_000, 27_200]);
	expect(
		Object.entries(parts)
			.filter(([, size]) => size > 0)
			.map(([name]) => name)
			.sort(),
	).toEqual(["answers", "rules", "system", "tools", "user"]);
	await it.backend.removeProject(project.id);
	expect((await it.info(id)).project).toBeNull();
	expect(existsSync(it.folder)).toBe(true);
});

test("without a model the turn says what to do", async () => {
	const it = await kit([]);
	await it.backend.removeProvider(PROVIDER.id);
	const id = await it.start("Hello");
	expect((await it.rests(id)).state).toBe("failed");
	expect((await it.rows(id)).at(-1)).toContain("No model is set up yet");
});

test("a part gets ready before its tools are gathered; one that can't, or a stop, holds nothing up", async () => {
	const late = tool("late");
	const all = [tool("early")];
	let wait: Promise<void> | null = null;
	const source = {
		tools: () => all,
		ready: async ({ title }: SessionInfo) => {
			if (title === "Fail") throw new Error("No network");
			if (wait) return wait;
			await sleep(20);
			if (!all.includes(late)) all.push(late);
		},
	};
	const it = await kit([{ text: "a" }, { text: "b" }], [], { source });
	const names = (n: number) => it.models.requests[n].tools.map(({ name }) => name).filter((name) => ["early", "late"].includes(name));
	await it.rests(await it.start("Fail"));
	expect(names(0)).toEqual(["early"]);
	await it.rests(await it.start("Go"));
	expect(names(1)).toEqual(["early", "late"]);
	wait = new Promise(() => {});
	const id = await it.start("Never");
	await until(async () => (await it.rows(id)).length === 1);
	await it.backend.stop(id);
	expect((await it.rests(id)).state).toBe("idle");
	expect(await it.rows(id)).toEqual(["message: Never", "note: Stopped."]);
});

test("the user's own system prompt takes the place of Arbor's, and no more; what is Arbor's own again isn't kept", async () => {
	const it = await kit(Array(4).fill({ text: "a" }), [], { source: { prompt: async () => "Words of a part." } });
	const { backend, models } = it;
	const system = async () => {
		await it.rests(await it.start("Go"));
		return models.requests.at(-1)?.system ?? "";
	};
	const kept = () => JSON.parse(readFileSync(join(it.data, "settings.json"), "utf8"));
	await backend.set("rules.own", "Say please.");
	expect((await backend.settings()).values["rules.prompt"]).toBe(WORK);
	const points = WORK.slice(0, WORK.indexOf("# Tools")).split("\n");
	expect(points.find((point) => point.startsWith("- Keep the user's decisions."))).toContain("into the project's `AGENTS.md` at once, in one line with the date and the reason; into its `CLAUDE.md` if it has only that one, and never into both.");
	expect(points.find((point) => point.startsWith("- Keep track of changes."))).toContain("only your own files. If the project has a list of changes, add a line there. Never push unless the user asked.");
	const usual = await system();
	const [start, rest] = usual.split(WORK);
	expect(start).toMatch(/^You are Arbor, .*\n\n$/);
	expect(rest).toMatch(/^\n\n# Notes in brackets\n\n[^]+\n\nWords of a part\.\n\n# Rules\n\n[^]+Say please\.$/);
	await backend.set("rules.prompt", "# Mine\n\nBe quick.\n");
	expect(await system()).toBe(`${start}# Mine\n\nBe quick.${rest}`);
	await backend.set("rules.prompt", "");
	expect(await system()).toBe(start.trimEnd() + rest);
	expect(kept()["rules.prompt"]).toBe("");
	// Typed or pasted back to what it was.
	await backend.set("rules.prompt", `${WORK.replaceAll("\n", "\r\n")}\r\n`);
	expect(kept()).toEqual({ "look.shows": [], "rules.own": "Say please." });
	expect(await system()).toBe(usual);
});

test("a session of a schedule: the model knows who wrote, a lasting yes counts, it is in Auto and has no parent", async () => {
	const act = tool("do", { check: { needs: [{ why: "It must", again: { keys: ["do"], label: "for this", until: "ever" } }] } });
	const doing = { calls: [{ name: "do", args: {} }] };
	const it = await kit([doing, { text: "a" }, doing, { text: "b" }, doing, { text: "c" }], [act]);
	const first = await it.start("Go", { asking: "bypass" });
	await it.rests(first);
	const from = { by: "schedule", id: "s1", name: "Every\nmorning" } as const;
	const file = join(it.folder, "list.txt");
	writeFileSync(file, "a");
	const made = await it.host.start({ folder: it.folder, title: "Every morning", parent: first, asking: "bypass" }, { text: "Look at it", files: [file] }, from);
	expect(made).toMatchObject({ origin: from, parent: null, asking: "auto", title: "Every morning" });
	const { id } = await it.waits(made.id);
	expect(it.host.attached(made.id)).toEqual([file]);
	await it.backend.answer(made.id, id, always);
	await it.rests(made.id);
	expect(words(it.models.requests[2])).toContain('for the schedule \\"Every morning\\" that began this session');
	expect((await it.backend.open(made.id)).items[0]).toMatchObject({ type: "message", from, text: "Look at it" });
	await it.rests((await it.host.start({ folder: it.folder }, { text: "Again", files: [] }, from)).id);
	expect(act.ran).toHaveLength(3);
});

test("a session that can't begin isn't made: without a model, its provider, its folder or its project", async () => {
	const it = await kit([begin({ message: "Sub task", folder: "gone" }), { text: "a" }]);
	const from = { by: "schedule", id: "s1", name: "Morning" } as const;
	const start = (session: NewSession) => it.host.start({ folder: it.folder, ...session }, { text: "Go", files: [] }, from);
	await fails(start({ folder: join(it.folder, "gone") }), "There is no folder");
	await fails(start({ folder: undefined, project: "gone" }), "This project is not there any more.");
	await fails(start({ model: { provider: "gone", model: "x" } }), 'The provider "gone" is not set up any more');
	expect(await it.backend.sessions()).toEqual([]);
	// A model that starts one hears why, too.
	const id = await it.start("Go", { asking: "bypass" });
	await it.rests(id);
	const [{ state, output }] = await it.tools(id);
	expect(state).toBe("failed");
	expect(output).toContain("There is no folder");
	await it.backend.removeProvider(PROVIDER.id);
	await fails(start({}), "No model is set up yet.");
	expect(await it.backend.sessions()).toHaveLength(1);
	expect(readdirSync(join(it.data, "sessions")).filter((name) => name !== "list.jsonl")).toEqual([id]);
});
