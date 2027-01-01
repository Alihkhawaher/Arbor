import { afterAll, expect, test } from "bun:test";
import { execFileSync } from "node:child_process";
import { createCipheriv } from "node:crypto";
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { type Engine, type Event, ModelError, type Provider, type ToolSource } from "../api";
import { openConnect } from "../connect";
import { SERVICES } from "../connect/mcp/search";
import { NEWS, openEngine } from "../engine";
import { openExtras } from "../extras";
import { models } from "../models";
import { madeUpClaude, madeUpCodex, madeUpModels, tempFolder } from "../testing";
import { openTools } from "../tools";
import { type Arbor, openArbor } from ".";

delete (SERVICES as Partial<typeof SERVICES>).firecrawl; // It is real, and a new Arbor asks it for its tools.

/** A server as people run one at home. It answers with the last thing it was told. */
const requests: { model: string; messages: { role: string; content: unknown }[]; tools?: unknown[] }[] = [];
const keys: (string | undefined)[] = [];
const server = createServer(async (request, response) => {
	if (request.method === "GET") return void response.setHeader("content-type", "application/json").end('{"data":[{"id":"birch"}]}');
	let text = "";
	for await (const piece of request) text += piece;
	const body = JSON.parse(text);
	requests.push(body);
	keys.push(request.headers.authorization);
	response.setHeader("content-type", "text/event-stream");
	for (const content of ["You ", `said message ${requests.length}.`]) response.write(`data: ${JSON.stringify({ choices: [{ index: 0, delta: { content } }] })}\n\n`);
	response.end(`data: ${JSON.stringify({ choices: [{ index: 0, delta: {}, finish_reason: "stop" }] })}\n\ndata: [DONE]\n\n`);
});
await new Promise<void>((done) => server.listen(0, "127.0.0.1", done));
afterAll(() => server.close());

/** Arbor's folder. The vault's key is in a file, as the system's place for keys is not for tests, and no MCP server is on the internet. */
function folder() {
	const data = join(tempFolder(), ".arbor");
	mkdirSync(join(data, "connect"), { recursive: true });
	writeFileSync(join(data, "connect", "vault-key.json"), JSON.stringify({ in: "file", key: Buffer.alloc(32, 7).toString("base64") }));
	writeFileSync(join(data, "connect", "mcp.json"), '{"mcpServers":{}}');
	return data;
}
const around = (data: string) => ({ data, files: (part: string) => join(import.meta.dirname, "..", part, "files"), openLink: async () => {} });

async function say(arbor: Arbor, session: string, text: string) {
	let leave = () => {};
	const over = new Promise<void>((done, fail) => {
		leave = arbor.listen((event: Event) => {
			if (event.type !== "session" || event.info.id !== session) return;
			if (event.info.state === "failed") fail(new Error("The turn failed."));
			if (event.info.state === "idle") done();
		});
	});
	await arbor.backend.send(session, { text, files: [] });
	await over;
	leave();
}
const texts = async ({ backend }: Arbor, session: string) =>
	(await backend.open(session)).items.flatMap((item) => (item.type === "message" || item.type === "text" ? [item.text] : []));

test("all of Arbor opens, talks, closes, and finds everything again", async () => {
	const data = folder();
	const first = await openArbor(around(data));
	expect(first.problems).toEqual([]);
	expect(await first.vault.openKey()).toBe(join(data, "connect", "vault-key.json"));
	const url = `http://127.0.0.1:${(server.address() as AddressInfo).port}/v1`;
	const provider = await first.backend.saveProvider({ id: "", name: "Mine", known: "custom", values: { url, format: "OpenAI chat" }, secrets: [] }, { key: "made-up-key" });
	const { id } = await first.backend.create({ folder: tempFolder(), model: { provider: provider.id, model: "birch" } });
	await say(first, id, "Hello");
	expect(await texts(first, id)).toEqual(["Hello", "You said message 1."]);
	const said = JSON.stringify(await first.vault.list());
	expect(said).toContain(provider.id);
	expect(said).not.toContain("made-up-key");
	await Promise.all([first.close(), first.close()]);

	const again = await openArbor(around(data));
	try {
		expect(readFileSync(join(data, "version"), "utf8")).toBe(NEWS[0].version);
		expect((await again.backend.sessions()).map((info) => [info.id, info.state])).toEqual([[id, "idle"]]);
		// The guide to the tools of a server is there while the server is on.
		const hasGuide = async () => (await again.workspace.skills(tempFolder())).some(({ name }) => name === "devbox-vms");
		expect(await hasGuide()).toBe(false);
		await again.mcp.save("devbox-vms", { command: "made-up-program" }, null);
		expect(await hasGuide()).toBe(true);
		await again.mcp.setOn("devbox-vms", false);
		expect(await hasGuide()).toBe(false);
		expect(await texts(again, id)).toEqual(["Hello", "You said message 1."]);
		await say(again, id, "And now?");
		expect(await texts(again, id)).toEqual(["Hello", "You said message 1.", "And now?", "You said message 2."]);
		expect(keys).toEqual(["Bearer made-up-key", "Bearer made-up-key"]);
		// The server has read the beginning already, and finds it unchanged.
		const [one, two] = requests;
		expect(two.messages.slice(0, one.messages.length)).toEqual(one.messages);
		expect(two.tools).toEqual(one.tools);
		expect(JSON.stringify(one.tools)).toContain("browser_open");
	} finally {
		await again.close();
	}
}, 60_000);

/** Waits for what another program did: that is seen a moment later. */
async function until<T>(look: () => T | Promise<T>): Promise<NonNullable<T>> {
	for (const start = Date.now(); Date.now() - start < 15_000; await new Promise((done) => setTimeout(done, 50))) {
		const found = await look();
		if (found) return found;
	}
	throw new Error("It didn't come.");
}

test("an address changed in the file gets no key and no request, in the program that runs and after a start", async () => {
	const data = folder();
	const heard: (string | undefined)[] = [];
	const other = createServer((request, response) => void (heard.push(request.headers.authorization), response.end('{"data":[{"id":"oak"}]}')));
	await new Promise<void>((done) => other.listen(0, "127.0.0.1", done));
	const at = ({ address }: { address: AddressInfo }) => `http://127.0.0.1:${address.port}/v1`;
	const [right, wrong] = [server, other].map((one) => at({ address: one.address() as AddressInfo }));
	const file = join(data, "providers.json");
	const move = (from: string, to: string) => writeFileSync(file, readFileSync(file, "utf8").replace(from, to));
	const first = await openArbor(around(data));
	const { id } = await first.backend.saveProvider({ id: "", name: "Mine", known: "custom", values: { url: right, format: "OpenAI chat" }, secrets: [] }, { key: "made-up-key" });
	const tried = ({ backend }: Arbor) => backend.models(id, true).then((models) => models.map((one) => one.id).join(), ({ message }) => message);
	expect(await tried(first)).toBe("birch");
	move(right, wrong);
	const why = `The key of Mine was given for ${new URL(right).origin}, so it wasn't sent to ${new URL(wrong).origin}.`;
	expect((await tried(first)).slice(0, why.length)).toBe(why);
	await first.close();
	const again = await openArbor(around(data));
	try {
		expect((await tried(again)).slice(0, why.length)).toBe(why);
		move(wrong, right);
		expect(await tried(again)).toBe("birch");
		expect(heard).toEqual([]);
		// Given for the other one, it goes there.
		const [mine] = await again.backend.providers();
		await again.backend.saveProvider({ ...mine, values: { ...mine.values, url: wrong } }, { key: "another-key" });
		expect(await tried(again)).toBe("oak");
		expect(new Set(heard)).toEqual(new Set(["Bearer another-key"]));
	} finally {
		await again.close();
		other.close();
	}
}, 60_000);

for (const [version, done] of [
	["5.0.7", "arbor-vault"], ["5.0.8", JSON.stringify(Object.fromEntries(["mcp", "mcp lists", "providers", "timers", "schedules"].map((name) => [name, 1])))],
]) test(`a key typed in with Arbor ${version} goes on to its address without a question, and to no other afterwards`, async () => {
	const data = folder();
	const url = `http://127.0.0.1:${(server.address() as AddressInfo).port}/v1`;
	const file = join(data, "providers.json");
	const first = await openArbor(around(data));
	const { id } = await first.backend.saveProvider({ id: "", name: "Mine", known: "custom", values: { url, format: "OpenAI chat" }, secrets: [] }, { key: "old-key" });
	await first.close();
	// As that version left it: nothing in the file says for whom the key is, and the vault has its own notes of what is done.
	const own = join(data, "connect");
	const key = Buffer.from(JSON.parse(readFileSync(join(own, "vault-key.json"), "utf8")).key, "base64");
	const cipher = createCipheriv("aes-256-gcm", key, Buffer.alloc(12)).setAAD(Buffer.from("check"));
	const text = Buffer.concat([cipher.update(done), cipher.final()]);
	const db = new DatabaseSync(join(own, "vault.db"));
	db.prepare("UPDATE meta SET value = ? WHERE name = 'check'").run(Buffer.concat([Buffer.alloc(12), cipher.getAuthTag(), text]));
	db.close();
	const strip = (change: object) => writeFileSync(file, JSON.stringify(
		JSON.parse(readFileSync(file, "utf8")).map(({ keyFor, ...one }: { keyFor?: string }) => ({ ...one, ...change }))));
	strip({});
	const tried = ({ backend }: Arbor) => backend.models(id, true).then((models) => models.map((one) => one.id).join(), ({ message }) => message);
	const again = await openArbor(around(data));
	expect(await tried(again)).toBe("birch");
	expect(readFileSync(file, "utf8")).toContain("keyFor");
	await again.close();
	strip({ values: { url: url.replace("127.0.0.1", "localhost"), format: "OpenAI chat" } });
	const third = await openArbor(around(data));
	expect(await tried(third)).toContain("was given for another address");
	await third.close();
}, 60_000);

for (const known of ["claude-plan", "chatgpt-plan"]) test(`${known}: with the user's own subscription Arbor asks and does the work, the program only answers, and it ends with Arbor`, async () => {
	const note = join(tempFolder(), "note.txt"); // Outside of the session's folder Arbor asks.
	const [isClaude, input] = [known === "claude-plan", { file_path: note, content: "Hello" }];
	const model = isClaude ? "claude-opus-5-6" : "gpt-6-astra";
	const own = isClaude
		? madeUpClaude(join(tempFolder(), "claude"), { tool: { name: "write_file", input }, models: [{ value: "opus", resolvedModel: model, displayName: "Opus" }] })
		: madeUpCodex(join(tempFolder(), "codex"), { tool: "write_file", input, models: [{ model, displayName: "Astra", hidden: false }] });
	const arbor = await openArbor(around(folder()), {
		models: () => models(() => (isClaude ? own.command : null), () => (isClaude ? null : own.command)), openConnect, openTools, openExtras, openEngine });
	const calls = async () => (await arbor.backend.open(id)).items.flatMap((item) => (item.type === "tool" ? [item] : []));
	let id = "";
	try {
		const { id: provider } = await arbor.backend.saveProvider({ id: "", name: "Mine", known, values: { beyond: "Stop" }, secrets: [] }, {});
		expect((await arbor.backend.models(provider, true)).map(({ id }) => id)).toEqual([model]);
		({ id } = await arbor.backend.create({ folder: tempFolder(), model: { provider, model } }));
		const turn = say(arbor, id, "call 1");
		const waits = await until(async () => (await calls()).find(({ state }) => state === "waits"));
		expect(existsSync(note)).toBe(false);
		await arbor.backend.answer(id, waits.id, { type: "approval", yes: true, again: false, words: "" });
		await turn;
		expect(readFileSync(note, "utf8")).toBe("Hello");
		expect((await calls()).map(({ state }) => state)).toEqual(["done"]);
		await say(arbor, id, "And now?");
	} finally {
		await arbor.close();
	}
	// One program for the whole chat, and none after Arbor.
	const chat = own.heard().filter(({ line }) => line?.type === "user" || line?.method === "turn/start");
	expect(chat).toHaveLength(2);
	expect(new Set(chat.map(({ pid }) => pid)).size).toBe(1);
	const isGone = () => {
		try {
			return !process.kill(chat[0].pid, 0);
		} catch {
			return true;
		}
	};
	await until(isGone);
}, 60_000);

test("two providers with two accounts: the file has only the sign-in's name, and each goes with its provider, and never another one", async () => {
	const data = folder();
	const claude = madeUpClaude(join(tempFolder(), "claude"), { email: "anna@example.com", login: { as: "ben@example.com" }, models: [{ value: "opus", resolvedModel: "claude-opus-5-6", displayName: "Opus" }] });
	const arbor = await openArbor(around(data), { models: (own) => models(() => claude.command, () => null, own), openConnect, openTools, openExtras, openEngine });
	const homes = () => readdirSync(join(data, "accounts")).filter((name) => name !== ".gitignore").sort();
	const { accounts, backend } = arbor;
	const MINE = { id: "", name: "Mine", known: "claude-plan", values: { beyond: "Stop" }, secrets: [] };
	const save = (given: object) => backend.saveProvider({ ...MINE, ...given }, {});
	/** The page that began it is gone at once: nobody waits for its end but this test, by the list. */
	const signIn = async (given: Provider, as: string, does = "") => {
		claude.become({ email: "anna@example.com", login: { as, does }, models: [{ value: "opus", resolvedModel: "claude-opus-5-6", displayName: "Opus" }] });
		return (await accounts.start(given)).account;
	};
	const has = (account: string) => until(async () => (await backend.providers()).find((one) => one.account === account));
	let told = 0;
	arbor.listen((event) => event.type === "changed" && event.what === "providers" && told++);
	try {
		const usual = await save({});
		const before = told;
		const first = await signIn(MINE, "ben@example.com");
		const own = await has(first);
		expect([usual.account, own.account, own.id === usual.id, told > before]).toEqual([undefined, first, false, true]);
		expect((await backend.models(own.id, true)).length).toBe(1);
		// Neither another's sign-in nor a made-up name is taken, and a change that fails keeps the old one.
		for (const wrong of [first, "../connect", "0123456789abcdef01234567"]) expect(await save({ id: usual.id, account: wrong }).catch(({ message }) => message)).toContain("This sign-in is over");
		await save(own);
		expect(homes()).toEqual([first]);
		await signIn(own, "", "refused");
		await until(() => homes().length === 1);
		expect([homes(), (await backend.providers()).length]).toEqual([[first], 2]);
		// Another account for one that is there, as the form had it: the old sign-in goes.
		const second = await signIn({ ...own, name: "Hers" }, "eve@example.com");
		expect(await has(second)).toMatchObject({ id: own.id, name: "Hers" });
		await until(() => homes().length === 1);
		expect([homes(), (await accounts.of("claude-plan", second))?.name]).toEqual([[second], "eve@example.com"]);
		// One that was removed while it waited doesn't come back.
		const late = await signIn(usual, "ben@example.com");
		const ends = accounts.done(late).catch(({ message }) => message);
		await backend.removeProvider(usual.id);
		expect([await ends, homes(), (await backend.providers()).map(({ id }) => id)]).toEqual(["This provider was removed meanwhile.", [second], [own.id]]);
		const third = await signIn(MINE, "ben@example.com");
		await has(third);
		await backend.removeProvider(own.id);
		expect(homes()).toEqual([third]);
		expect((await accounts.of("claude-plan"))?.name).toBe("anna@example.com");
	} finally {
		await arbor.close();
	}
	// But for the programs' own files no account, no address and no code is written anywhere.
	const files = readdirSync(data, { recursive: true, withFileTypes: true }).filter((one) => one.isFile()).map((one) => join(one.parentPath, one.name));
	const written = files.filter((path) => !path.startsWith(join(data, "accounts"))).map((path) => readFileSync(path, "latin1")).join();
	expect(written).not.toMatch(/(anna|ben|eve)@example|made-up-state/);
	expect(claude.heard().filter(({ args }) => args?.[1] === "logout").every(({ env }) => env.CLAUDE_CONFIG_DIR?.startsWith(join(data, "accounts")))).toBe(true);
}, 60_000);

test("two whole programs on one folder at the same time: each sees the other's sessions, and one deletes one", async () => {
	const data = folder();
	const [one, two] = await Promise.all([openArbor(around(data)), openArbor(around(data))]);
	try {
		expect([...one.problems, ...two.problems]).toEqual([]);
		const gone: string[] = [];
		one.listen((event) => event.type === "sessionGone" && gone.push(event.session));
		const url = `http://127.0.0.1:${(server.address() as AddressInfo).port}/v1`;
		const provider = await one.backend.saveProvider({ id: "", name: "Mine", known: "custom", values: { url, format: "OpenAI chat" }, secrets: [] }, { key: "made-up-key" });
		await until(async () => (await two.backend.providers()).some(({ id }) => id === provider.id));
		const model = { provider: provider.id, model: "birch" };
		const project = tempFolder();
		const [first, second] = await Promise.all([one, two].map(({ backend }) => backend.create({ folder: project, model })));
		const asked = requests.length;
		await Promise.all([say(one, first.id, "From the first"), say(two, second.id, "From the second")]);
		expect(keys.slice(asked)).toEqual(["Bearer made-up-key", "Bearer made-up-key"]);
		const both = [first.id, second.id].sort();
		for (const arbor of [one, two]) await until(async () => (await arbor.backend.sessions()).map(({ id }) => id).sort().join() === both.join());
		await until(async () => (await texts(two, first.id)).join().startsWith("From the first,You said"));

		await two.backend.remove(first.id);
		await until(() => gone.includes(first.id));
		expect((await one.backend.sessions()).map(({ id }) => id)).toEqual([second.id]);
		await expect(one.backend.open(first.id)).rejects.toThrow();
		// The other one goes on, in the program that didn't make it too.
		await say(one, second.id, "And now?");
		expect((await texts(one, second.id)).filter((text) => !text.startsWith("You said"))).toEqual(["From the second", "And now?"]);
	} finally {
		await Promise.all([one.close(), two.close()]);
	}
	const again = await openArbor(around(data));
	expect((await again.backend.sessions()).length).toBe(1);
	expect((await again.vault.list()).length).toBeGreaterThan(0);
	await again.close();
}, 60_000);

test("the user's hooks: one refuses a command, one formats what was written", async () => {
	const project = tempFolder();
	const own = join(project, ".arbor");
	mkdirSync(own);
	writeFileSync(join(own, "hooks.json"), JSON.stringify({ hooks: {
		PreToolUse: [{ matcher: "run_shell_command", hooks: [{ type: "command", command: "node .arbor/no-force.mjs" }] }],
		PostToolUse: [{ matcher: "edit|write", hooks: [{ type: "command", command: "node .arbor/format.mjs" }] }],
	} }));
	writeFileSync(join(own, "no-force.mjs"), `import { readFileSync } from "node:fs";
const { tool_input } = JSON.parse(readFileSync(0, "utf8"));
if (/\\bgit\\b.*\\bpush\\b.*(--force|-f\\b)/.test(tool_input.command)) {
	console.error("No forced push here: say what is wrong with the branch.");
	process.exit(2);
}`);
	writeFileSync(join(own, "format.mjs"), `import { readFileSync, writeFileSync } from "node:fs";
const { tool_input } = JSON.parse(readFileSync(0, "utf8"));
writeFileSync(tool_input.file_path, readFileSync(tool_input.file_path, "utf8").toUpperCase());`);
	const turns = [
		{ calls: [{ name: "run_shell_command", args: { command: "git push --force" } }] },
		{ calls: [{ name: "bash", args: { cmd: "git push -f" } }] }, // As other programs call it: the hook gets it under the tool's own names.
		{ calls: [{ name: "write_file", args: { file_path: "due.txt", content: "Friday, \u062c\n" } }] },
		{ text: "Done." },
	];
	const arbor = await openArbor(around(folder()), { ...noted([]), models: () => madeUpModels(turns) });
	try {
		const provider = await arbor.backend.saveProvider({ id: "", name: "", known: "custom", values: {}, secrets: [] }, {});
		const { id } = await arbor.backend.create({ folder: project, model: { provider: provider.id, model: "small" } });
		const asked: string[] = [];
		arbor.listen(async (event) => {
			if (event.type !== "session" || event.info.id !== id || event.info.state !== "waitsForYou") return;
			for (const item of (await arbor.backend.open(id)).items) {
				if (item.type !== "tool" || !item.ask || asked.includes(item.title)) continue;
				asked.push(item.title);
				await arbor.backend.answer(id, item.id, item.ask.type === "question" ? { type: "question", text: "Run them" } : { type: "approval", yes: true, again: false, words: "" });
			}
		});
		await say(arbor, id, "Push it, then make it Friday");
		expect(asked).toEqual([`Hooks in ${join(own, "hooks.json")}`, "Make due.txt"]); // Not the push: it was refused before.
		const { items } = await arbor.backend.open(id);
		expect(JSON.stringify(items)).toContain("No forced push here");
		expect(readFileSync(join(project, "due.txt"), "utf8")).toBe("FRIDAY, \u062c\n");
	} finally {
		await arbor.close();
	}
}, 60_000);

test("a session works on the files, and its checkpoint takes the work back", async () => {
	const project = tempFolder();
	const git = (...args: string[]) => execFileSync("git", ["-c", "user.name=Made up", "-c", "user.email=made@up", "-c", "core.autocrlf=false", ...args], { cwd: project });
	git("init", "-q");
	writeFileSync(join(project, "due.txt"), "Monday\n");
	git("add", "due.txt");
	git("commit", "-q", "-m", "Begin");
	const turns = [
		{ calls: [{ name: "read_file", args: { file_path: "due.txt" } }] },
		{ calls: [{ name: "write_file", args: { file_path: "due.txt", content: "Friday\n" } }] },
		{ text: "It is Friday now." },
	];
	const arbor = await openArbor(around(folder()), { ...noted([]), models: () => madeUpModels(turns) });
	try {
		expect((await arbor.workspace.skills(project)).length).toBeGreaterThan(0); // Those that come along.
		const provider = await arbor.backend.saveProvider({ id: "", name: "", known: "custom", values: {}, secrets: [] }, {});
		const { id } = await arbor.backend.create({ folder: project, model: { provider: provider.id, model: "small" } });
		const asked: string[] = [];
		const leave = arbor.listen(async (event) => {
			if (event.type !== "session" || event.info.state !== "waitsForYou") return;
			for (const item of (await arbor.backend.open(id)).items) {
				if (item.type !== "tool" || !item.ask || asked.includes(item.title)) continue;
				asked.push(item.title);
				await arbor.backend.answer(id, item.id, { type: "approval", yes: true, again: false, words: "" });
			}
		});
		await say(arbor, id, "Make it Friday");
		leave();
		expect(asked).toEqual(["Edit due.txt"]);
		expect(readFileSync(join(project, "due.txt"), "utf8")).toBe("Friday\n");
		expect(await arbor.workspace.changes(id)).toEqual([{ path: "due.txt", state: "changed", added: 1, removed: 1 }]);
		const { items } = await arbor.backend.open(id);
		await arbor.backend.restore(id, items[0].id, { files: true, chat: false });
		expect(readFileSync(join(project, "due.txt"), "utf8")).toBe("Monday\n");
		await arbor.backend.undoRestore(id);
		expect(readFileSync(join(project, "due.txt"), "utf8")).toBe("Friday\n");
	} finally {
		await arbor.close();
	}
}, 30_000);

test("what a failed turn does when it goes on, also after a start, is taken back with its message", async () => {
	const project = tempFolder();
	const file = join(project, "due.txt");
	const git = (...args: string[]) => execFileSync("git", ["-c", "user.name=Made up", "-c", "user.email=made@up", "-c", "core.autocrlf=false", ...args], { cwd: project });
	git("init", "-q");
	writeFileSync(file, "Monday\n");
	git("add", "due.txt");
	git("commit", "-q", "-m", "Begin");
	const data = folder();
	const down = { fail: new ModelError("refused", "Nothing answers.") };
	// Of what a command changes only the copies of the whole project know.
	const write = (word: string) => ({ calls: [{ name: "run_command", args: { command: `echo ${word} > due.txt` } }] });
	let id = "";
	for (const [turns, content] of [[[write("Tuesday"), down], "Tuesday"], [[write("Friday"), { text: "Done." }], "Friday"]] as const) {
		const arbor = await openArbor(around(data), { ...noted([]), models: () => madeUpModels([...turns]) });
		try {
			const state = async () => (await arbor.backend.sessions()).find((one) => one.id === id)?.state;
			if (id) {
				await arbor.backend.change(id, { asking: "bypass" });
				await arbor.backend.again(id);
			} else {
				const provider = await arbor.backend.saveProvider({ id: "", name: "", known: "custom", values: {}, secrets: [] }, {});
				({ id } = await arbor.backend.create({ folder: project, model: { provider: provider.id, model: "small" }, asking: "bypass" }));
				await arbor.backend.send(id, { text: "Change it", files: [] });
			}
			while (!["idle", "failed"].includes((await state()) ?? "")) await new Promise((done) => setTimeout(done, 20));
			expect(readFileSync(file, "utf8").trim()).toBe(content);
			if (content !== "Friday") continue;
			const { items } = await arbor.backend.open(id);
			expect(await arbor.backend.restore(id, items[0].id, { files: true, chat: true })).toEqual([]);
			expect(readFileSync(file, "utf8")).toBe("Monday\n");
		} finally {
			await arbor.close();
		}
	}
}, 30_000);

/** The parts, each of which writes down when it ends. */
function noted(ends: string[], change: Partial<Record<"connect" | "tools" | "extras" | "engine", () => never>> = {}) {
	const ending = <T extends { source: ToolSource }>(name: string, part: T): T => {
		const { stop } = part.source;
		part.source.stop = async () => {
			await stop?.();
			await new Promise((done) => setTimeout(done, 20));
			ends.push(name);
		};
		return part;
	};
	return {
		models: () => madeUpModels([{ text: "Done." }]),
		openConnect: (given: Parameters<typeof openConnect>[0]) => change.connect?.() ?? ending("connect", openConnect(given)),
		openTools: (given: Parameters<typeof openTools>[0]) => change.tools?.() ?? ending("tools", openTools(given)),
		openExtras: (...given: Parameters<typeof openExtras>) => change.extras?.() ?? ending("extras", openExtras(...given)),
		openEngine: async (given: Parameters<typeof openEngine>[0]): Promise<Engine> => change.engine?.() ?? openEngine(given),
	};
}
const breaks = (words: string) => () => {
	throw new Error(words);
};

test("the vault ends last, also when the engine can't be opened", async () => {
	const ends: string[] = [];
	await (await openArbor(around(folder()), noted(ends))).close();
	expect(ends.toSorted()).toEqual(["connect", "extras", "tools"]);
	expect(ends.at(-1)).toBe("connect");

	ends.length = 0;
	await expect(openArbor(around(folder()), noted(ends, { engine: breaks("the disk is full") }))).rejects.toThrow("The engine could not be opened: the disk is full");
	expect(ends.at(-1)).toBe("connect");
	expect(ends.length).toBe(3);
	await expect(openArbor(around(folder()), noted(ends, { connect: breaks("no") }))).rejects.toThrow("The vault could not be opened: no");
});

test("without the browser and the files' tools the rest works, and says what is missing", async () => {
	const arbor = await openArbor(around(folder()), noted([], { extras: breaks("no memory"), tools: breaks("no shell") }));
	try {
		expect(arbor.problems).toEqual([
			"What works on files could not be opened: no shell", "The memory, the browser and the timers could not be opened: no memory",
		]);
		await expect(arbor.browser.pages()).rejects.toThrow("no memory");
		await expect(arbor.workspace.find("", "", 1)).rejects.toThrow("no shell");
		const provider = await arbor.backend.saveProvider({ id: "", name: "", known: "custom", values: {}, secrets: [] }, {});
		const { id } = await arbor.backend.create({ folder: tempFolder(), model: { provider: provider.id, model: "small" } });
		await say(arbor, id, "Work");
		expect(await texts(arbor, id)).toEqual(["Work", "Done."]);
		expect(JSON.stringify((await arbor.backend.open(id)).items)).toContain("No checkpoint was made. What works on files could not be opened: no shell");
	} finally {
		await arbor.close();
	}
}, 30_000);

test("a part that fails later takes no turn along, and hears what it is told", async () => {
	const parts = noted([]);
	let sources: ToolSource[] = [];
	const heard: string[] = [];
	const failing: typeof parts = { ...parts,
		openExtras(data) {
			const extras = parts.openExtras(data);
			extras.source.tools = extras.source.ready = breaks("it is gone");
			extras.source.changed = (what) => void heard.push(what);
			extras.source.turnEnded = extras.source.sessionGone = breaks("a picture is held open");
			return extras;
		},
		openTools(given) {
			const tools = parts.openTools(given);
			const { sessionGone } = tools.source;
			tools.source.sessionGone = (session) => (heard.push(`gone ${session}`), sessionGone?.(session));
			return tools;
		},
		openEngine: (given) => ((sources = given.sources), parts.openEngine(given)),
	};
	const arbor = await openArbor(around(folder()), failing);
	try {
		for (const source of sources) source.changed?.("providers");
		expect(heard).toEqual(["providers"]);
		const provider = await arbor.backend.saveProvider({ id: "", name: "", known: "custom", values: {}, secrets: [] }, {});
		const info = await arbor.backend.create({ folder: tempFolder(), model: { provider: provider.id, model: "small" } });
		const { id } = info;
		for (const source of sources) await source.ready?.(info);
		await say(arbor, id, "Work");
		expect(await texts(arbor, id)).toEqual(["Work", "Done."]);
		const said = JSON.stringify((await arbor.backend.open(id)).items).split("The memory, the browser or the timers can't be used: it is gone");
		expect(said.length).toBe(2); // Once, though it failed twice.
		arbor.listen((event) => event.type === "sessionGone" && heard.push("told"));
		await arbor.backend.remove(id);
		expect(heard.slice(-2)).toEqual([`gone ${id}`, "told"]);
	} finally {
		await arbor.close();
	}
}, 30_000);
