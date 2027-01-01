import { afterAll, expect, test } from "bun:test";
import { mkdirSync, mkdtempSync, rmSync, utimesSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import { type ModelAnswer, ModelError, type ModelInfo, type ModelMessage, type ModelRequest, type Models, type Piece, type Server } from "../api";
import { madeUpCodex } from "../testing";
import { models } from ".";
import type { Json } from "./common";
import { isOlder } from "./chats";
import { findCodex, ofApp, typed } from "./program";

const folder = mkdtempSync(join(tmpdir(), "arbor-chatgpt-"));
const open: Models[] = [];
afterAll(async () => {
	for (const one of open) one.close?.();
	await sleep(500); // Windows keeps a folder where a program runs.
	rmSync(folder, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
});

const ASH: ModelInfo = { id: "gpt-6-astra", name: "Ash", context: 272_000, maxOutput: 0, takes: ["image"], tools: true, thinking: ["low", "high", "max"], price: null };
const LOOK = { name: "look", about: "Looks", schema: { type: "object", properties: { path: { type: "string" } } } };
let count = 0;
function begin(how: Json = {}, values: Record<string, string> = {}) {
	const { command, heard, become } = madeUpCodex(join(folder, `codex${++count}`), how);
	const all = models(() => null, () => command);
	open.push(all);
	const server: Server = { provider: { id: "mine", name: "Mine", known: "chatgpt-plan", values, secrets: [] }, secrets: {} };
	const pieces: Piece[] = [];
	return {
		pieces, server, heard, become, account: () => all.accounts!.of("chatgpt-plan"),
		asked: (method: string) => heard().filter(({ line }) => line?.method === method).map(({ line }) => line.params),
		list: () => all.list(server, new AbortController().signal),
		send: (messages: ModelMessage[], more: Partial<ModelRequest> = {}, signal = new AbortController().signal) => all.send(server, {
			model: ASH, system: "Be brief.", thinking: "default", maxOutput: null, session: "s1", messages, folder, tools: [LOOK], ...more,
		}, signal, (piece) => void pieces.push(piece)),
	};
}
const user = (text: string, files: string[] = []): ModelMessage => ({ role: "user", text, files });
const back = (answer: ModelAnswer): ModelMessage => ({ role: "model", answer });
const results = ({ calls }: ModelAnswer, files: string[] = []): ModelMessage =>
	({ role: "results", results: calls.map(({ id, name }, at) => ({ id, name, ok: at === 0, text: `result ${at}`, files: at ? [] : files })) });
const why = (work: Promise<unknown>): Promise<ModelError> => work.then(() => { throw new Error("It passed."); }, (error) => {
	expect(error).toBeInstanceOf(ModelError);
	return error;
});
const pids = (heard: Json[]) => [...new Set(heard.map(({ pid }) => pid))];
const picture = join(folder, "dot.png");
writeFileSync(picture, Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==", "base64"));

test("one program for a chat that goes on: its calls wait for Arbor, and only the results go to it", async () => {
	const it = begin();
	const chat = [user("call 2", [picture])];
	const first = await it.send(chat);
	expect(first).toMatchObject({ text: "I look.", thinking: "Hm.", end: "calls", sealed: null, usage: { prompt: 95, cached: 90, written: 7, cost: null } });
	expect(first.calls.map(({ name, args }) => [name, args])).toEqual([["look", '{"path":"p0"}'], ["look", '{"path":"p1"}']]);
	chat.push(back(first), results(first, [picture]));
	const second = await it.send(chat);
	expect(second).toMatchObject({ end: "done", calls: [] });
	chat.push(back(second), user("And now?"));
	expect((await it.send(chat)).text).toMatch(/^Turn 2 of \d+\.$/);
	expect(pids(it.heard())).toHaveLength(1);
	expect(it.asked("turn/start").map(({ input }) => input.map(({ type }: Json) => type))).toEqual([["text", "image"], ["text"]]);
	expect(it.asked("thread/inject_items")).toEqual([]);
	const [one, two] = it.heard().filter(({ line }) => line?.result).map(({ line }) => line.result);
	expect(one).toMatchObject({ success: true, contentItems: [{ type: "inputText", text: "result 0" }, { type: "inputImage" }] });
	expect(one.contentItems[1].imageUrl.slice(0, 22)).toBe("data:image/png;base64,");
	expect(two).toEqual({ success: false, contentItems: [{ type: "inputText", text: "result 1" }] });
});

test("a chat that it doesn't know goes whole to a new program, and calls it is told of aren't calls of the answer", async () => {
	const it = begin();
	const known = { text: "I look.", thinking: "Old.", calls: [{ id: "call_1", name: "look", args: '{"path":"a"}' }], sealed: null, end: "calls", usage: {} } as unknown as ModelAnswer;
	const chat = [user("Begin"), back(known), results(known, [picture])];
	expect(await it.send([...chat, back({ ...known, text: "Seen.", calls: [] }), user("Go on")])).toMatchObject({ end: "done", calls: [] });
	const items = [
		{ type: "message", role: "user", content: [{ type: "input_text", text: "Begin" }] },
		{ type: "message", role: "assistant", content: [{ type: "output_text", text: "I look." }] },
		{ type: "function_call", call_id: "call_1", name: "look", arguments: '{"path":"a"}' },
	];
	const [{ items: told }] = it.asked("thread/inject_items");
	expect(told.slice(0, 3)).toEqual(items);
	expect(told[3]).toMatchObject({ type: "function_call_output", call_id: "call_1", output: [{ type: "input_text", text: "result 0" }, { type: "input_image" }] });
	expect(told).toHaveLength(5);
	// It ends with results: they are told, too, and the turn begins without words. Another level is another program.
	await it.send(chat, { thinking: "max" });
	expect(it.asked("thread/inject_items")[1].items).toHaveLength(4);
	expect(it.asked("turn/start").map(({ input, effort }) => [input.length, effort])).toEqual([[1, undefined], [0, "max"]]);
	expect(pids(it.heard())).toHaveLength(2);
});

test("nothing of its own runs or is read: how it is started, and what it gets of the environment", async () => {
	const before = { ...process.env };
	const made = { OPENAI_API_KEY: "made-up", OPENAI_BASE_URL: "http://127.0.0.1:1", CODEX_API_KEY: "made-up", CODEX_ACCESS_TOKEN: "made-up", CODEX_HOME: folder };
	Object.assign(process.env, made);
	try {
		const it = begin();
		await it.send([user("Hello")]);
		const [{ args, env, cwd }] = it.heard();
		expect(cwd.toLowerCase()).toBe(folder.toLowerCase());
		expect(args[0]).toBe("app-server");
		expect(args).toContain('model_provider="openai"');
		expect(Object.keys(env).filter((name) => /^(OPENAI|CODEX)_/i.test(name))).toEqual(["CODEX_HOME"]);
		expect(it.asked("thread/start")[0]).toMatchObject({ isolatedDynamicTools: true, ephemeral: true, environments: [], approvalPolicy: "never",
			sandbox: "read-only", modelProvider: "openai", baseInstructions: "Be brief.", developerInstructions: "",
			dynamicTools: [{ type: "function", name: "look", description: "Looks", inputSchema: LOOK.schema }] });
	} finally {
		for (const name of Object.keys(made)) before[name] === undefined ? delete process.env[name] : (process.env[name] = before[name]);
	}
});

test("a stop interrupts the turn and ends the program, and the next message begins a new one", async () => {
	const it = begin();
	const stop = new AbortController();
	const running = why(it.send([user("forever")], {}, stop.signal));
	while (!it.pieces.some((piece) => piece.type === "live" && piece.live.phase === "thinking")) await sleep(5);
	stop.abort();
	expect((await running).kind).toBe("stopped");
	await it.send([user("forever"), user("Hello")]);
	expect(pids(it.heard())).toHaveLength(2);
	expect(it.asked("turn/interrupt")).toEqual([{ threadId: "t1", turnId: "turn1" }]);
});

test("what goes wrong, in plain words", async () => {
	const at = Math.round(Date.now() / 1000) + 3600;
	const it = begin({ fails: {
		out: { message: "Sign in again", codexErrorInfo: "unauthorized" },
		full: { message: "You've hit your usage limit.", codexErrorInfo: "usageLimitExceeded", limits: { primary: { usedPercent: 100, resetsAt: at }, secondary: null } },
		busy: { message: "Overloaded", codexErrorInfo: "serverOverloaded" },
		away: { message: "No way", codexErrorInfo: { httpConnectionFailed: { httpStatusCode: 502 } } },
		much: { message: "Too much", codexErrorInfo: "contextWindowExceeded" },
		gone: { message: "No such model", codexErrorInfo: "modelNotFound" },
		never: { message: "Not this", codexErrorInfo: "cyberPolicy" },
	} });
	const said = async (word: string) => (({ kind, message }) => `${kind},${message}`)(await why(it.send([user(word)])));
	expect(await said("out")).toContain("key,Mine: Codex isn't signed in. Type codex login in a terminal and sign in with ChatGPT.");
	expect(await said("full")).toMatch(/^credit,Mine: your plan's limit is reached until .+\. Choose another model until then, or wait\. You've hit your usage limit\.$/);
	expect(await said("busy")).toBe("busy,Mine can't answer right now: Overloaded");
	expect(await said("away")).toBe("busy,Mine can't answer right now (502): No way");
	expect(await said("much")).toBe("tooLong,Mine: the conversation is too long for this model.");
	expect(await said("shorten")).toBe("tooLong,Mine: the conversation is too long for this model.");
	expect(await said("gone")).toBe("refused,Mine refused the request: No such model");
	expect(await said("never")).toBe("refused,Mine refused the request: Not this");
	expect(await said("die")).toBe("lost,Codex ended by itself (3): it burns.");
	expect((await it.send([user("again")])).end).toBe("done"); // It tried again by itself.
});

test("beyond the plan it stops, unless the user wants it to go on", async () => {
	const { kind, message } = await why(begin().send([user("beyond")]));
	expect([kind, message.includes('choose "Go on" under Providers')]).toEqual(["credit", true]);
	expect((await begin({}, { beyond: "Go on" }).send([user("beyond")])).end).toBe("done");
});

test("one that keeps tools of its own, is too old, isn't signed in or would be paid by use isn't used", async () => {
	for (const [how, words] of [[{ own: true }, "its own tools are off"], [{ version: "0.179.0" }, "too old"], [{ account: null }, "isn't signed in"],
		[{ account: { type: "apiKey" } }, "signed in with a key"]] as const) {
		const it = begin(how);
		expect((await why(it.send([user("Hello")]))).message).toContain(words);
		expect(it.asked("turn/start")).toEqual([]);
	}
});

test("the list: the plan's models, or what to do first", async () => {
	const levels = (...names: string[]) => names.map((reasoningEffort) => ({ reasoningEffort, description: "" }));
	const it = begin({ models: [
		{ model: "gpt-6-astra", displayName: "GPT-6-Astra", hidden: false, supportedReasoningEfforts: levels("low", "medium", "high", "xhigh", "max", "ultra"), inputModalities: ["text", "image"] },
		{ model: "gpt-5.5", displayName: "GPT-5.5", hidden: false, supportedReasoningEfforts: levels("low", "medium", "high", "xhigh"), inputModalities: ["text"] },
		{ model: "review", displayName: "Review", hidden: true, supportedReasoningEfforts: [], inputModalities: ["text"] },
	] });
	expect((await it.list()).map(({ id, name, context, thinking, takes, price }) => [id, name, context, thinking.join(), takes.join(), price])).toEqual([
		["gpt-6-astra", "GPT-6-Astra", 272_000, "low,medium,high,max", "image", null], ["gpt-5.5", "GPT-5.5", 272_000, "low,medium,high,max", "", null]]);
	const none = models(() => null, () => null);
	expect((await why(none.list(it.server, new AbortController().signal))).message).toContain("Codex isn't on this computer, or Arbor doesn't find it. It looks in the PATH, where the installers put it, and on Windows in the folder of the Codex app. Install it as");
	expect(none.known.at(-1)).toMatchObject({ id: "chatgpt-plan", name: "ChatGPT, with your subscription", fields: [{ key: "beyond", secret: false }] });
});

test("whose plan it is: read anew each time, and a program that waits with another account doesn't go on", async () => {
	const by = (email: string | null) => ({ account: { type: "chatgpt", planType: "plus", email } });
	const it = begin(by("anna@example.com"));
	const chat = [user("Hello")];
	const next = async () => {
		const answer = await it.send(chat);
		chat.push(back(answer), user("And now?"));
		return answer.text.split(" of ")[1];
	};
	const first = await next();
	expect(await it.account()).toEqual({ name: "anna@example.com", program: "Codex", about: "Uses Codex, signed in as anna@example.com" });
	expect(await next()).toBe(first);
	it.become(by("ben@example.com"));
	expect((await it.account())?.name).toBe("ben@example.com");
	expect(await next()).not.toBe(first);
	for (const how of [{ account: null }, { account: { type: "apiKey" } }]) {
		it.become(how);
		expect(await it.account()).toBeNull();
	}
	it.become(by(null));
	expect(await it.account()).toMatchObject({ name: "" });
	it.become({ ...by("anna@example.com"), version: "0.1.0" });
	expect(await it.account().catch(({ message }) => message)).toContain("too old");
	expect(JSON.stringify([chat, it.pieces, it.server, it.heard().map(({ line }) => line)])).not.toContain("@example.com");
});

test("on Windows the program is found where npm and its own installer put it", async () => {
	if (process.platform !== "win32") return;
	const put = (...path: string[]) => {
		const file = join(folder, ...path, "codex.exe");
		mkdirSync(join(file, ".."), { recursive: true });
		const head = Buffer.alloc(512);
		head.writeUInt32LE(128, 60);
		head.writeUInt16LE(3, 128 + 92);
		writeFileSync(file, head);
		return file;
	};
	const [arch, triple] = process.arch === "arm64" ? ["arm64", "aarch64"] : ["x64", "x86_64"];
	const npm = put("npm", "node_modules", "@openai", "codex", "node_modules", "@openai", `codex-win32-${arch}`, "vendor", `${triple}-pc-windows-msvc`, "bin");
	const own = put("local", "Programs", "OpenAI", "Codex", "bin");
	const nobody = join(folder, "nobody");
	expect(await findCodex({ PATH: join(folder, "npm"), LOCALAPPDATA: nobody }, nobody)).toEqual([npm]);
	expect(await findCodex({ PATH: "", LOCALAPPDATA: join(folder, "local") }, nobody)).toEqual([own]);
	expect(await findCodex({ PATH: "", LOCALAPPDATA: nobody }, nobody)).toBeNull();

	// The Codex app's, where some folders have no program in them: only when there is no other.
	const look = (local: string) => findCodex({ PATH: "", LOCALAPPDATA: join(folder, local) }, nobody);
	mkdirSync(join(folder, "app", "OpenAI", "Codex", "bin", "empty"), { recursive: true });
	expect(await look("app")).toBeNull();
	const [old, newer] = ["b", "a"].map((name) => put("app", "OpenAI", "Codex", "bin", name));
	utimesSync(old, 60, 60);
	expect(await look("app")).toEqual([newer]);
	utimesSync(newer, 30, 30);
	expect(await look("app")).toEqual([old]);
	put("local", "OpenAI", "Codex", "bin", "c");
	expect(await look("local")).toEqual([own]);
	expect([old, own, npm].map((file) => ofApp([file]))).toEqual([true, false, false]);
	expect(typed([old], "codex login")).toBe(`Paste “& "${old}" login” into PowerShell`);
	expect((await models(() => null, () => [old]).knownHere!()).at(-1)?.about).toBe("Uses the Codex of the Codex app");
});

test("a Codex of an app may be a version before the one it is named after", () => {
	expect(["0.180.0-alpha.5.1", "0.180.0", "0.181.0", "1.0.0"].map((version) => isOlder(version, "0.180.0"))).toEqual([false, false, false, false]);
	expect(["0.179.0", "0.179.0-alpha.9", "0.99.0"].map((version) => isOlder(version, "0.180.0"))).toEqual([true, true, true]);
});
