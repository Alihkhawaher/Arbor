import { expect, test } from "bun:test";
import {
	applyChange, type Asking, type Backend, type Change, type Chat, commandIn, connect, covers, offered, type Event, findItem, fits, groupsOf, type History, honest, inOrder, isOutside, type Item, ModelError, modelsNamed, OUTPUT_KEPT, type Port,
	type Program, type Schedules, serve, type SessionInfo, type Setting, type ToPage, type ToProgram,
} from "./index";
import { madeUpSession } from "../testing/host";
import { madeUpFiles, madeUpHistory } from "../testing/shelves";

const text = (id: number, words = ""): Item => ({ type: "text", id, at: 0, text: words });
const tool = (id: number): Item => ({
	type: "tool", id, at: 0, tool: "run", kind: "command", state: "running", title: "", detail: "", detailKind: "command",
	written: 0, ask: null, output: "", files: [], session: null, took: null, cut: false,
});
const chatOf = (...items: Item[]): Chat => ({ session: "s", rev: 0, items, more: false });

test("a chat follows its changes, and only the changed item is a new object", () => {
	const chat = chatOf(text(1, "one"), text(4, "tw"));
	const [first, second] = chat.items;
	const changes: Change[] = [
		{ type: "more", id: 4, text: "o" },
		{ type: "add", item: tool(5) },
		{ type: "set", id: 5, fields: { state: "done", output: "fine" } },
	];
	changes.forEach((change, at) => expect(applyChange(chat, at + 1, change)).toBe(true));
	expect(chat.items[0]).toBe(first);
	expect(chat.items[1]).not.toBe(second);
	expect(chat.items.map((item) => (item.type === "tool" ? `${item.state} ${item.output}` : "text" in item && item.text))).toEqual([
		"one", "two", "done fine",
	]);
	applyChange(chat, 4, { type: "cut", from: 3 });
	expect(chat.items).toEqual([first]);
});

test("a missing change is noticed, one that is there already or about an item not fetched is passed over", () => {
	const chat = { ...chatOf(text(7, "a")), rev: 10 };
	expect(applyChange(chat, 10, { type: "more", id: 7, text: "x" })).toBe(true);
	expect(applyChange(chat, 11, { type: "more", id: 2, text: "x" })).toBe(true);
	expect(applyChange(chat, 13, { type: "more", id: 7, text: "x" })).toBe(false);
	expect(chat).toEqual({ ...chatOf(text(7, "a")), rev: 11 });
});

test("a running tool's output keeps its end only", () => {
	const chat = chatOf(tool(1));
	for (let rev = 1; rev <= 100; rev++) applyChange(chat, rev, { type: "more", id: 1, text: `${rev}`.padStart(1000) });
	const [item] = chat.items;
	if (item.type !== "tool") throw new Error();
	expect(item.cut).toBe(true);
	expect(item.output.length).toBeLessThan(2 * OUTPUT_KEPT + 1);
	expect(item.output.length).toBeGreaterThan(OUTPUT_KEPT - 1);
	expect(item.output.endsWith(" 100")).toBe(true);
});

test("a session may start and write to those that do as much or less", () => {
	const all: Asking[] = ["secure", "auto", "bypass"];
	expect(all.map((own) => all.filter((other) => covers(own, other)))).toEqual([["secure"], ["secure", "auto"], all]);
});

test("a command is found by its name or another spelling of it, and while it is typed; within a sentence only what the agent can give", () => {
	const named = (text: string) => { const found = commandIn(text); return found && [found.command.name, found.words]; };
	expect(["/help", " /Advisor how\nso? ", "/adviser x", "/models", "/release now", "see /help", "/", "/etc/hosts"].map(named)).toEqual(
		[["help", ""], ["advisor", "how\nso?"], ["advisor", "x"], ["models", ""], null, null, null, null],
	);
	const names = (begun: string, within: boolean) => offered(begun, within).map(({ name }) => name);
	expect([names("mo", false), names("mo", true), names("", true), names("Re", false), names("x", false)]).toEqual([["models", "model"], ["models"], ["help", "models", "advisor"], ["rewind"], []]);
});

test("items are found by their numbers, with gaps between them", () => {
	const items = [1, 3, 4, 9, 20].map((id) => text(id));
	for (let id = 0; id < 22; id++) expect(findItem(items, id)).toBe(items.findIndex((item) => item.id === id));
	expect(findItem([], 1)).toBe(-1);
});

test("a streamed piece looks at as many items in a long chat as in a short one", () => {
	for (const length of [10, 10_000]) {
		let looked = 0;
		const items = new Proxy(Array.from({ length }, (_, id) => text(id)), {
			get: (list, name) => {
				if (typeof name === "string" && /^\d+$/.test(name)) looked++;
				return Reflect.get(list, name);
			},
		});
		applyChange({ ...chatOf(), items }, 1, { type: "more", id: length - 1, text: "x" });
		expect(looked).toBeLessThan(4);
	}
});

test("a setting takes only its own values", () => {
	const setting = (kind: Setting["kind"]): Setting => ({ key: "", page: "", label: "", help: "", kind, default: "" });
	expect(fits(setting({ type: "number", min: 1, max: 5, step: 1, unit: "" }), 6)).toBe(false);
	expect(fits(setting({ type: "number", min: 1, max: 5, step: 1, unit: "" }), Number.NaN)).toBe(false);
	expect(fits(setting({ type: "choice", choices: [{ value: "a", label: "A" }] }), "b")).toBe(false);
	expect(fits(setting({ type: "list" }), ["a", 1])).toBe(false);
	expect(fits(setting({ type: "switch" }), true)).toBe(true);
	expect(fits(setting({ type: "folder" }), "")).toBe(true);
});

/** A page and a program with JSON between them, as over a WebSocket. */
function pair(backend: Partial<Backend>, others: { schedules?: Partial<Schedules>; history?: History } = {}) {
	const hearing = new Set<(event: Event) => void>();
	const listen = (hear: (event: Event) => void) => {
		hearing.add(hear);
		return () => void hearing.delete(hear);
	};
	const page: Port<ToProgram, ToPage> = {
		send: (message) => queueMicrotask(() => host.receive(JSON.parse(JSON.stringify(message)))),
		receive() {},
	};
	const host: Port<ToPage, ToProgram> = {
		send: (message) => queueMicrotask(() => page.receive(JSON.parse(JSON.stringify(message)))),
		receive() {},
	};
	const leave = serve({ listen, backend, ...others } as unknown as Program, host);
	const tell = (event: Event) => {
		for (const hear of hearing) hear(event);
	};
	return { ...connect(page), page, leave, tell, hearing };
}
const piece = (session: string, rev: number): Event => ({ type: "chat", session, rev, change: { type: "more", id: 1, text: "x" } });
const settle = () => new Promise((done) => setTimeout(done, 1));

test("questions get their own answers, and a failure its words", async () => {
	const { program } = pair({
		stats: async (session: string) => {
			await settle();
			throw new Error(`No session ${session}.`);
		},
		totals: async () => [],
		stop: async () => undefined,
	});
	const failed = program.backend.stats("a");
	expect(await program.backend.totals(0)).toEqual([]);
	expect(await program.backend.stop("a")).toBeNull();
	await expect(failed).rejects.toThrow("No session a.");
});

test("a page reaches the schedules, and what is wrong with a time comes back in words", async () => {
	const { program } = pair({}, { schedules: { read: async (when) => {
		if (when === "x") throw new Error("Five fields are needed.");
		return { words: "Each day at 08:00", next: [1] };
	} } });
	expect(await program.schedules.read("0 8 * * *")).toEqual({ words: "Each day at 08:00", next: [1] });
	await expect(program.schedules.read("x")).rejects.toThrow("Five fields are needed.");
});

test("the history comes in pages, the newest first, and what can't be brought back says why", async () => {
	const { program } = pair({}, { history: madeUpHistory(() => {}) });
	const first = await program.history.list({}, null);
	const second = await program.history.list({}, first.rows[199].id);
	expect([first.rows.length, first.more, second.rows.length > 0]).toEqual([200, true, true]);
	expect(first.rows.every(({ at }, index) => !index || at <= first.rows[index - 1].at)).toBe(true);
	const { rows } = await program.history.list({ only: "changes", session: "late", words: "due.ts" }, null);
	const [{ id }] = rows;
	const { can, change } = await program.history.look(id, 0);
	expect([can, change.includes("@@")]).toEqual([true, true]);
	await program.history.bringBack(id, 0);
	expect((await program.history.list({}, null)).rows[0]).toMatchObject({ kind: "back", by: "user" });
	const skills = (await program.history.list({ kind: "skill" }, null)).rows;
	expect(skills.map(({ changed }) => changed.map(({ name }) => name))).toEqual([["release", "release"]]);
	expect((await program.history.list({ who: "user" }, null)).rows.map(({ kind, session }) => [kind, session])).toEqual([["back", "late"], ["back", "slow"], ["own", null]]);
	const [busy] = (await program.history.list({ session: "spring", kind: "file" }, null)).rows;
	await expect(program.history.bringBack(busy.id, 0)).rejects.toThrow("works just now");
});

test("the sessions' order: what waits, what works, the newest; a parent counts as its most urgent, projects go by name", () => {
	const session = (id: string, updated: number, more: Partial<SessionInfo> = {}) => madeUpSession({ id, updated, state: "idle", ...more });
	const all = [
		session("old", 1), session("new", 9), session("works", 2, { state: "working" }), session("parent", 1), session("child", 3, { parent: "parent", state: "waitsForYou" }),
		session("b", 5, { project: "b" }), session("a", 1, { project: "a" }), session("lost", 4, { project: "gone", parent: "gone" }),
		session("one", 0, { parent: "two" }), session("two", 0, { parent: "one" }),
	];
	const projects = [{ id: "b", name: "Bees", folder: "" }, { id: "a", name: "Ants", folder: "" }, { id: "c", name: "Cats", folder: "" }];
	expect(inOrder(all, projects).map(({ id }) => id)).toEqual(["a", "b", "parent", "child", "works", "new", "lost", "old", "one", "two"]);
	expect(groupsOf(all, projects).map(({ project, families }) => [project?.id, families.length])).toEqual([["a", 1], ["b", 1], ["c", 0], [undefined, 7]]);
});

test("files: what is done and what couldn't be, with the new paths and git's marks", async () => {
	const files = madeUpFiles("/made-up/library");
	expect(await files.marks("/made-up/library")).toMatchObject({ dist: "I", src: "M", test: "M" });
	const { done, not } = await files.put(["/made-up/library/README.md", "/made-up/none"], "/made-up/library", "copy", "w");
	expect([done, not.map(({ path }) => path)]).toEqual([["/made-up/library/README (2).md"], ["/made-up/none"]]);
	await expect(files.rename(done[0], "LICENSE")).rejects.toThrow("already");
	expect((await files.bin([done[0]], "w")).done).toEqual(done);
	expect((await files.search("/made-up/library", "readme", "w")).found.map(({ name }) => name)).toEqual(["README.md"]);
});

test("a page is told of a server that still loads its model, and of no other failure's kind", async () => {
	const { program } = pair({
		models: async (id: string) => {
			throw new ModelError("busy", `${id} can't answer right now.`, 0, false, id === "loads");
		},
	});
	const failed = (id: string) => program.backend.models(id, true).catch((error) => error);
	expect(await failed("loads")).toMatchObject({ name: "ModelError", kind: "busy", loads: true, message: "loads can't answer right now." });
	expect(await failed("full")).not.toBeInstanceOf(ModelError);
});

test("a page reaches the services' methods and nothing else", async () => {
	const { program, page } = pair({ sessions: async () => [] });
	const reach = (of: string, call: string) => (program as unknown as Record<string, Record<string, () => Promise<unknown>>>)[of][call]();
	await expect(reach("backend", "constructor")).rejects.toThrow("Arbor has no");
	await expect(reach("backend", "nothing")).rejects.toThrow("Arbor has no");
	const got: ToPage[] = [];
	page.receive = (message) => got.push(message);
	page.send({ ask: 1, of: "listen" as "backend", call: "call", args: [] });
	await settle();
	expect(got).toEqual([{ answer: 1, error: 'Arbor has no "listen.call".' }]);
});

test("a chat's changes come only while it is open, from the moment it is asked for", async () => {
	const { program, tell, leave, hearing } = pair({
		open: async (session: string) => {
			// Between the copy and its answer.
			tell(piece(session, 1));
			return { session, rev: 0, items: [text(1)], more: false };
		},
		close: async () => undefined,
	});
	const heard: string[] = [];
	program.listen((event) => heard.push(event.type === "chat" ? `${event.session}${event.rev}` : event.type));
	tell(piece("a", 1));
	await program.backend.open("a");
	tell(piece("a", 2));
	tell(piece("b", 1));
	tell({ type: "sessionGone", session: "b" });
	await program.backend.close("a");
	tell(piece("a", 3));
	await settle();
	expect(heard).toEqual(["a1", "a2", "sessionGone"]);
	leave();
	expect(hearing.size).toBe(0);
});

test("a page that is gone leaves no chat open, whatever it was doing", async () => {
	const closed: string[] = [];
	let slow = () => {};
	const { program, leave } = pair({
		open: async (session: string) => {
			if (session === "slow") await new Promise<void>((done) => (slow = done));
			if (session === "bad") throw new Error("No such session.");
			return { session, rev: 0, items: [], more: false };
		},
		close: async (session: string) => void closed.push(session),
	});
	for (const session of ["a", "twice", "twice", "again", "again"]) await program.backend.open(session);
	await expect(program.backend.open("bad")).rejects.toThrow("No such session.");
	await program.backend.close("a");
	await program.backend.close("again");
	void program.backend.open("slow");
	await settle();
	leave();
	leave();
	void program.backend.open("late");
	await settle();
	expect(closed).toEqual(["a", "again", "twice", "twice", "again"]);
	slow();
	await settle();
	expect(closed.slice(5)).toEqual(["slow"]);
});

test("a lost connection fails what waits, and what is asked later", async () => {
	const { program, lost } = pair({ sessions: () => new Promise(() => {}) });
	const waits = program.backend.sessions();
	lost();
	await expect(waits).rejects.toThrow("lost");
	await expect(program.backend.sessions()).rejects.toThrow("lost");
});

test("letters that nobody sees, or that turn others around, are shown by number; the tab and the line's end stay", () => {
	expect(honest("rm x\u202etxt.\u200b\x1b[2K\u{e0041}\ta\r\nb\rc \u0628")).toBe("rm x<U+202E>txt.<U+200B><U+001B>[2K<U+E0041>\ta\r\nb<U+000D>c \u0628");
	// A variation selector, a Hangul filler, a joiner that joins nothing; and an emoji, whose selector belongs to it.
	expect(honest("a\ufe0fb\u3164c\u034fd \u2764\ufe0f")).toBe("a<U+FE0F>b<U+3164>c<U+034F>d \u2764\ufe0f");
});

test("a service can go through a promise", async () => {
	const { program } = pair({ sessions: async () => [] });
	const backend = await Promise.resolve(program.backend);
	expect(await backend.sessions()).toEqual([]);
});

test("what comes from outside is known by a tool's kind, unless the tool says it itself", () => {
	expect((["web", "browser", "mcp", "connector"] as const).every((kind) => isOutside({ kind }))).toBe(true);
	expect((["read", "edit", "command", "media", "memory", "session", "question"] as const).some((kind) => isOutside({ kind }))).toBe(false);
	expect([isOutside({ kind: "connector", outside: false }), isOutside({ kind: "media", outside: true })]).toEqual([false, true]);
});

test("a model by its name alone is found on every provider, and all that fit equally well are named", () => {
	const of = (provider: string, ...ids: string[]) => ({ provider, models: ids.map((id) => ({ id, name: id })) });
	const offered = [
		of("anthropic", "claude-opus-5", "claude-opus-5-5", "claude-opus-5-6", "claude-opus-4-5-20251101", "claude-haiku-5-5"),
		of("openai", "gpt-6-sol", "gpt-6.1-sol", "gpt-5.4", "gpt-5.4-mini"),
		of("gateway", "openai/gpt-6-sol", "google/gemini-4-neon", "qwen/qwen3.5-35b-a3b:free"),
		{ provider: "plan", models: [{ id: "claude-fable-5-2", name: "Fable 5.2 (billed beside your plan)" }] },
	];
	const cases: [string, string[]][] = [
		["Opus 5.5", ["anthropic/claude-opus-5-5"]], ["opus5.5", ["anthropic/claude-opus-5-5"]], ["Claude Haiku", ["anthropic/claude-haiku-5-5"]],
		["Opus 5", ["anthropic/claude-opus-5"]], ["opus 4.5", ["anthropic/claude-opus-4-5-20251101"]], ["fable", ["plan/claude-fable-5-2"]],
		["gpt 5.4", ["openai/gpt-5.4"]], ["Gemini 4 Neon", ["gateway/google/gemini-4-neon"]], ["qwen 3.5", ["gateway/qwen/qwen3.5-35b-a3b:free"]],
		// As it is written it means only that one, and by its name both.
		["gpt-6-sol", ["openai/gpt-6-sol"]], ["GPT 6 Sol", ["openai/gpt-6-sol", "gateway/openai/gpt-6-sol"]],
		["anthropic/claude-opus-5-6", ["anthropic/claude-opus-5-6"]], ["gateway/gpt 6 sol", ["gateway/openai/gpt-6-sol"]],
		["google/gemini-4-neon", ["gateway/google/gemini-4-neon"]],
		// A provider's own name doesn't lead to another one, and a version that isn't there to none.
		["openai/gemini-4-neon", []], ["opus 6", []], ["Opus 5.7", []], ["", []], ["-", []],
	];
	for (const [words, want] of cases) expect(modelsNamed(words, offered).map(({ provider, model }) => `${provider}/${model}`), words).toEqual(want);
	expect(modelsNamed("opus", offered)).toHaveLength(4);
});
