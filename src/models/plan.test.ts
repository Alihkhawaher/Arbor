import { afterAll, expect, test } from "bun:test";
import { chmodSync, mkdirSync, mkdtempSync, rmSync, utimesSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import { type ModelAnswer, ModelError, type ModelInfo, type ModelMessage, type ModelRequest, type Piece, type Models, type Server } from "../api";
import { madeUpClaude } from "../testing";
import { models } from ".";
import type { Json } from "./common";
import { findClaude, findCodex, isThere, ofApp, typed } from "./program";

const folder = mkdtempSync(join(tmpdir(), "arbor-plan-"));
const open: Models[] = [];
afterAll(async () => {
	for (const one of open) one.close?.();
	await sleep(500); // Windows keeps a folder where a program runs.
	rmSync(folder, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
});

const BIRCH: ModelInfo = { id: "claude-birch-9", name: "Birch", context: 1_000_000, maxOutput: 64_000, takes: ["image", "pdf"], tools: true,
	thinking: ["low", "high"], price: null };
let count = 0;
/** The provider with a program of its own, and what that one heard. */
function begin(how: Json = {}, values: Record<string, string> = {}) {
	const { command, heard, become } = madeUpClaude(join(folder, `claude${++count}`), how);
	const all = models(() => command);
	open.push(all);
	const server: Server = { provider: { id: "mine", name: "Mine", known: "claude-plan", values, secrets: [] }, secrets: {} };
	const pieces: Piece[] = [];
	return {
		pieces, server, heard, become, account: () => all.accounts!.of("claude-plan"),
		list: () => all.list(server, new AbortController().signal),
		send: (messages: ModelMessage[], more: Partial<ModelRequest> = {}, signal = new AbortController().signal) => all.send(server, {
			model: BIRCH, system: "Be brief.", thinking: "default", maxOutput: null, session: "s1", messages, folder,
			tools: [{ name: "look", about: "Looks", schema: { type: "object", properties: { path: { type: "string" } } } }], ...more,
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
	const chat = [user("call 2")];
	const first = await it.send(chat);
	expect(first).toMatchObject({ text: "I look.", thinking: "Hm.", end: "calls", sealed: null, usage: { prompt: 95, cached: 90, written: 7, cost: null } });
	expect(first.calls.map(({ name, args }) => [name, args])).toEqual([["look", '{"path":"p0"}'], ["look", '{"path":"p1"}']]);
	expect(it.pieces.some((piece) => piece.type === "call" && piece.name === "look")).toBe(true);
	chat.push(back(first), results(first, [picture]));
	const second = await it.send(chat);
	expect(second).toMatchObject({ end: "done", calls: [] });
	chat.push(back(second), user("And now?"));
	const third = await it.send(chat);
	expect(third.text).toMatch(/^Turn 5 of /);
	const heard = it.heard();
	expect(pids(heard)).toHaveLength(1);
	expect(heard.filter(({ line }) => line?.type === "user").map(({ line }) => line.message.content.at(-1).text)).toEqual(["call 2", "And now?"]);
	const [one, two] = heard.filter(({ result }) => result).map(({ result }) => result);
	expect(one).toMatchObject({ isError: false, content: [{ type: "text", text: "result 0" }, { type: "image", mimeType: "image/png" }] });
	expect(two).toEqual({ isError: true, content: [{ type: "text", text: "result 1" }] });
});

test("a chat that changed, or that it doesn't know, goes whole to a new program", async () => {
	const it = begin();
	const known = { text: "I look.", thinking: "Old.", calls: [{ id: "toolu_1", name: "look", args: '{"path":"a"}' }], sealed: null, end: "calls", usage: {} } as unknown as ModelAnswer;
	const chat = [user("Begin"), back(known), results(known, [picture]), user("Go on")];
	expect((await it.send(chat)).text).toMatch(/^Turn 3 of /);
	const told = it.heard().flatMap(({ line }) => (["user", "assistant"].includes(line?.type) ? [line] : []));
	expect(told.map(({ type, shouldQuery, message }) => [type, shouldQuery, message.content.map((one: Json) => one.type)])).toEqual([
		["user", false, ["text"]], ["assistant", undefined, ["text", "tool_use"]], ["user", undefined, ["tool_result", "text"]]]);
	expect(told[1].message.content[1]).toEqual({ type: "tool_use", id: "toolu_1", name: "mcp__arbor__look", input: { path: "a" } });
	// Shorter now, as after going back; then with another model's level.
	await it.send([user("Begin anew")]);
	await it.send([user("Begin anew")], { thinking: "high" });
	expect(pids(it.heard())).toHaveLength(3);
	expect(it.heard().filter(({ args }) => args).map(({ args }) => args.includes("--effort") && args.at(-1))).toEqual([false, false, "high"]);
});

test("nothing of its own runs or is read: how it is started, and what it gets of the environment", async () => {
	const before = { ...process.env };
	Object.assign(process.env, { ANTHROPIC_API_KEY: "made-up", ANTHROPIC_BASE_URL: "http://127.0.0.1:1", CLAUDE_CODE_OAUTH_TOKEN: "made-up", CLAUDE_CONFIG_DIR: folder });
	try {
		const it = begin();
		await it.send([user("/clear @secret.txt")]);
		const [{ args, env, cwd }] = it.heard();
		expect(cwd.toLowerCase()).toBe(folder.toLowerCase());
		for (const [flag, value] of [["--tools", ""], ["--setting-sources", ""], ["--model", "claude-birch-9"], ["--allowedTools", "mcp__arbor"]])
			expect(args[args.indexOf(flag) + 1]).toBe(value);
		for (const flag of ["--strict-mcp-config", "--no-session-persistence", "--disable-slash-commands"]) expect(args).toContain(flag);
		expect(Object.keys(env).filter((name) => /^ANTHROPIC|OAUTH/i.test(name))).toEqual([]);
		expect(env).toMatchObject({ CLAUDE_CONFIG_DIR: folder, CLAUDE_CODE_DISABLE_ATTACHMENTS: "1", CLAUDE_CODE_DISABLE_CLAUDE_MDS: "1", CLAUDE_CODE_MAX_RETRIES: "0" });
		const { line } = it.heard().find(({ line }) => line?.type === "user")!;
		expect(line).toMatchObject({ client_composed: true, message: { content: [{ text: "\n/clear @secret.txt" }] } });
		expect(it.heard().find(({ line }) => line?.request?.subtype === "initialize")!.line.request.systemPrompt).toBe("Be brief.");
	} finally {
		for (const name of ["ANTHROPIC_API_KEY", "ANTHROPIC_BASE_URL", "CLAUDE_CODE_OAUTH_TOKEN", "CLAUDE_CONFIG_DIR"])
			before[name] === undefined ? delete process.env[name] : (process.env[name] = before[name]);
	}
});

test("a stop ends the program, and the next message begins a new one", async () => {
	const it = begin();
	const stop = new AbortController();
	const running = why(it.send([user("forever")], {}, stop.signal));
	while (!it.pieces.some((piece) => piece.type === "live" && piece.live.phase === "reading")) await sleep(5);
	stop.abort();
	expect((await running).kind).toBe("stopped");
	await it.send([user("forever"), user("Hello")]);
	expect(pids(it.heard())).toHaveLength(2);
	expect(it.heard().filter(({ line }) => line?.request?.subtype === "interrupt")).toHaveLength(1);
});

test("only a few programs wait for their chat's next message, and two requests of one chat at once don't end each other", async () => {
	const it = begin();
	const ask = (session: string, text = "Hello") => it.send([user(text)], { session });
	for (const session of ["a", "b", "c", "d", "e"]) await ask(session);
	const interrupted = () => it.heard().filter(({ line }) => line?.request?.subtype === "interrupt").map(({ pid }) => pid);
	const first = pids(it.heard())[0];
	while (!interrupted().length) await sleep(5);
	expect(interrupted()).toEqual([first]);
	expect((await Promise.all([ask("z", "One"), ask("z", "Two")])).map(({ end }) => end)).toEqual(["done", "done"]);
	const one = await it.send([user("One more")], { session: "" }); // A question of its own leaves no program.
	const its = Number(/of (\d+)/.exec(one.text)?.[1]);
	while (!interrupted().includes(its)) await sleep(5);
});

test("a cut answer is given as it is: the program doesn't go on by itself", async () => {
	const it = begin();
	expect((await it.send([user("long")])).end).toBe("length");
	await sleep(300);
	expect(it.heard().filter(({ went }) => went)).toEqual([]);
});

test("what goes wrong, in plain words", async () => {
	const at = Math.round(Date.now() / 1000) + 3600;
	const it = begin({ fails: {
		out: { error: "authentication_failed", text: "Not logged in" },
		full: { error: "rate_limit", status: 429, text: "Limit reached.", limit: { status: "rejected", resetsAt: at } },
		busy: { error: "server_error", status: 529, text: "Overloaded" },
		much: { error: "invalid_request", status: 400, reason: "prompt_too_long", text: "Too much." },
		gone: { error: "model_not_found", status: 404, text: "No such model" },
	} });
	const said = async (word: string) => (({ kind, message }) => [kind, message])(await why(it.send([user(word)])));
	expect((await said("out")).join()).toContain("key,Mine: Claude Code isn't signed in. Type claude auth login in a terminal and sign in with your Claude account");
	expect((await said("full")).join()).toMatch(/^credit,Mine: your plan's limit is reached until .+\. Choose another model until then, or wait\. Limit reached\.$/);
	expect((await said("busy"))[0]).toBe("busy");
	expect((await said("much"))[0]).toBe("tooLong");
	expect((await said("gone"))[0]).toBe("refused");
	expect(await said("die")).toEqual(["lost", "Claude Code ended by itself (3): it burns."]);
});

test("beyond the plan it stops, unless the user wants it to go on", async () => {
	const { kind, message } = await why(begin().send([user("beyond")]));
	expect(kind).toBe("credit");
	expect(message).toContain('choose "Go on" under Providers');
	expect((await begin({}, { beyond: "Go on" }).send([user("beyond")])).end).toBe("done");
});

test("one that has tools of its own, is too old, or would be paid by use isn't used", async () => {
	expect((await why(begin({ own: ["Bash"] }).send([user("Hello")]))).message).toContain("tools of its own");
	expect((await why(begin({ version: "2.1.99" }).send([user("Hello")]))).message).toContain("too old");
	const keyed = begin({ account: { apiKeySource: "/login managed key" } });
	expect((await why(keyed.send([user("Hello")]))).message).toContain("signed in with a key");
	expect(keyed.heard().some(({ line }) => line?.type === "user")).toBe(false);
});

test("the list: the plan's models, or what to do first", async () => {
	const level = ["low", "medium", "high", "xhigh", "max"];
	const it = begin({ models: [
		{ value: "default", resolvedModel: "claude-opus-5-6", displayName: "Default (recommended)", description: "", supportedEffortLevels: level },
		{ value: "opus", resolvedModel: "claude-opus-5-6", displayName: "Opus", description: "Opus 5.6 · For complex work", supportedEffortLevels: level },
		{ value: "sonnet[1m]", resolvedModel: "claude-sonnet-4-6", displayName: "Sonnet 4.6 (1M)", description: "Requires usage credits" },
		{ value: "claude-sonnet-4-6", displayName: "Sonnet 4.6", description: "" },
	] });
	expect((await it.list()).map(({ id, name, context, thinking, price }) => [id, name, context, thinking.length, price])).toEqual([
		["claude-opus-5-6", "Opus 5.6", 1_000_000, 4, null], ["claude-sonnet-4-6[1m]", "Sonnet 4.6 (1M) (billed beside your plan)", 1_000_000, 0, null],
		["claude-sonnet-4-6", "Sonnet 4.6", 200_000, 0, null]]);
	expect((await why(begin({ auth: "none" }).list())).message).toContain("isn't signed in");
	expect((await why(begin({ auth: "api_key" }).list())).message).toContain("signed in with a key");
	const none = models(() => null);
	expect((await why(none.list(it.server, new AbortController().signal))).message).toContain("Claude Code isn't on this computer, or Arbor doesn't find it. It looks in the PATH, where the installers put it, and on Windows in the folder of the Claude app. Install it as");
	expect(none.known.at(-2)).toMatchObject({ id: "claude-plan", local: false, fields: [{ key: "beyond", secret: false }] });
});

test("whose plan it is: read anew each time, and a program that waits with another account doesn't go on", async () => {
	const it = begin({ email: "anna@example.com" });
	const chat = [user("Hello")];
	const next = async () => {
		const answer = await it.send(chat);
		chat.push(back(answer), user("And now?"));
		return answer.text.split(" of ")[1];
	};
	const first = await next();
	expect(it.heard().some(({ args }) => args?.[0] === "auth")).toBe(false); // A message asks nobody for it.
	expect(await it.account()).toEqual({ name: "anna@example.com", program: "Claude Code", about: "Uses Claude Code, signed in as anna@example.com" });
	expect(await next()).toBe(first);
	it.become({ email: "ben@example.com" });
	expect((await it.account())?.name).toBe("ben@example.com");
	const second = await next();
	expect(second).not.toBe(first);
	await it.account();
	expect(await next()).toBe(second);
	// Nobody is signed in with a plan, or it doesn't say who.
	for (const how of [{ auth: "none" }, { auth: "api_key", email: "anna@example.com" }]) {
		it.become(how);
		expect(await it.account()).toBeNull();
	}
	it.become({});
	expect(await it.account()).toMatchObject({ name: "" });
	expect(await models(() => null).accounts!.of("claude-plan").catch(({ message }) => message)).toContain("Claude Code isn't on this computer");
	expect(await models(() => null).accounts!.of("anthropic")).toBeNull();
	expect(JSON.stringify([chat, it.pieces, it.server, it.heard().map(({ line }) => line)])).not.toContain("@example.com");
});

test("the program is found where installers put it, and the Claude app of the same name isn't it", async () => {
	const isWindows = process.platform === "win32";
	const put = (kind: number, ...path: string[]) => {
		const file = join(folder, ...path, isWindows ? "claude.exe" : "claude");
		mkdirSync(join(file, ".."), { recursive: true });
		const head = Buffer.alloc(512);
		head.writeUInt32LE(128, 60);
		head.writeUInt16LE(kind, 128 + 92);
		writeFileSync(file, head);
		chmodSync(file, 0o755);
		return file;
	};
	const home = join(folder, "home");
	const own = put(3, "home", ".local", "bin");
	const npm = put(3, "npm", "node_modules", "@anthropic-ai", "claude-code", "bin");
	if (isWindows) {
		put(2, "app");
		expect(await findClaude({ Path: join(folder, "app") }, join(folder, "nobody"))).toBeNull();
	}
	expect(await findClaude({ PATH: join(folder, "app") }, home)).toEqual(isWindows ? [own] : await findClaude({}, home));
	expect(await findClaude({ PATH: join(folder, "npm") }, home)).toEqual([npm]);
	expect(await findClaude({ PATH: "npm" }, home)).toEqual([own]);
});

test("on Windows the newest Claude Code that the Claude app brought along is taken, when there is no other", async () => {
	if (process.platform !== "win32") return;
	const put = (kind: number, minute: number, ...path: string[]) => {
		const file = join(folder, ...path, "claude.exe");
		mkdirSync(join(file, ".."), { recursive: true });
		const head = Buffer.alloc(512);
		head.writeUInt32LE(128, 60);
		head.writeUInt16LE(kind, 128 + 92);
		writeFileSync(file, head);
		utimesSync(file, minute * 60, minute * 60);
		return file;
	};
	const [APPDATA, nobody] = [join(folder, "roaming"), join(folder, "nobody")];
	const app = ["roaming", "Claude", "claude-code"];
	const look = (home = nobody) => findClaude({ PATH: "", APPDATA }, home);
	mkdirSync(join(folder, ...app, "3.0.0", "empty"), { recursive: true });
	expect(await look()).toBeNull();
	put(2, 50, ...app, "2.9.0", "a"); // One with a window.
	put(3, 60, ...app, "2.9.1", "a", "deeper");
	expect(await look()).toBeNull();
	// The file's time says which is newer, not the name; and a new one counts at once.
	const first = put(3, 20, ...app, "2.1.99", "b");
	expect(await look()).toEqual([first]);
	put(3, 10, ...app, "2.1.358", "c");
	expect(await look()).toEqual([first]);
	const next = put(3, 30, ...app, "2.1.400", "d");
	expect(await look()).toEqual([next]);
	const own = put(3, 1, "someone", ".local", "bin");
	expect(await look(join(folder, "someone"))).toEqual([own]);
	const inPath = put(3, 1, "in-path");
	expect(await findClaude({ PATH: join(folder, "in-path"), APPDATA }, join(folder, "someone"))).toEqual([inPath]);

	expect([next, own, inPath].map((file) => ofApp([file]))).toEqual([true, false, false]);
	expect(ofApp(null)).toBe(false);
	// It isn't in the PATH, so its name alone would do nothing in a terminal.
	expect(typed([next], "claude auth login")).toBe(`Paste “& "${next}" auth login” into PowerShell`);
	expect(typed([own], "claude auth login")).toBe("Type claude auth login in a terminal");
	expect(typed([next], "claude update", "Update the Claude app")).toBe("Update the Claude app");
	const known = async (found: string[] | null) => (await models(() => found, () => null).knownHere!()).find(({ id }) => id === "claude-plan")?.about;
	expect(await known([next])).toBe("Uses the Claude Code of the Claude app");
	expect(await known([own])).toBe(await known(null));
});

test("the disk is looked through once for a request and for a form, and never for the plain list", async () => {
	const claude = madeUpClaude(join(folder, "counted"), { models: [] });
	let looks = 0;
	const api = models(() => (looks++, claude.command), () => null);
	expect(api.known.at(-2)?.id).toBe("claude-plan");
	expect(looks).toBe(0);
	await api.knownHere!();
	expect(looks).toBe(1);
	const server: Server = { provider: { id: "mine", name: "Mine", known: "claude-plan", values: {}, secrets: [] }, secrets: {} };
	const request: ModelRequest = { model: BIRCH, system: "", tools: [], messages: [user("Hello")], thinking: "default", maxOutput: null, session: "s", folder };
	await api.send(server, request, new AbortController().signal, () => {});
	expect(looks).toBe(2);
	api.close!();
});

test("the tests find no program of this computer's apps", async () => {
	const env = Object.fromEntries(Object.entries(process.env).filter(([name]) => name.toLowerCase() !== "path"));
	expect([await findClaude(env), await findCodex(env)]).toEqual([null, null]);
});

test("a folder of the PATH that says nothing, as on a network that is away, is left out after a second", async () => {
	const away = "//away.example/tools";
	let [looks, comes] = [0, (_: boolean) => {}];
	const look = () => (looks++, new Promise<boolean>((done) => (comes = done)));
	const begun = Date.now();
	expect(await isThere(away, look)).toBe(false);
	expect(Date.now() - begun).toBeLessThan(3_000);
	expect(await isThere(away, look)).toBe(false); // At once, and without a second look.
	expect(looks).toBe(1);
	comes(true); // It is back.
	await sleep(5);
	expect(await isThere(away, async () => true)).toBe(true);
	expect(await isThere(away, () => Promise.reject(new Error("gone")))).toBe(false);
});

test("folders that are there stay so when Arbor itself is held up for longer than that second", async () => {
	const held = Array.from({ length: 20 }, (_, n) => join(folder, "held", String(n)));
	for (const one of held) mkdirSync(one, { recursive: true });
	const answers = Promise.all([...held, join(folder, "held", "none")].map((one) => isThere(one)));
	for (const until = performance.now() + 1_200; performance.now() < until; ); // As when VS Code starts on a busy computer.
	expect(await answers).toEqual([...held.map(() => true), false]);
	// Node, where Arbor runs, hears its timers before the disk. Here the answer comes in the same round, and after them.
	const answer = isThere(join(folder, "held", "after"), () => new Promise<boolean>((done) => setTimeout(() => setImmediate(done, true), 900)));
	for (const until = performance.now() + 1_200; performance.now() < until; );
	expect(await answer).toBe(true);
	expect(await isThere(join(folder, "held", "after"), async () => true)).toBe(true); // And it isn't left out from then on.
}, 20_000);
