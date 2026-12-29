import { afterEach, expect, test } from "bun:test";
import { execFileSync } from "node:child_process";
import { createCipheriv, createHash, randomBytes } from "node:crypto";
import { existsSync, lstatSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createServer, type IncomingMessage, type Server as HttpServer, type ServerResponse } from "node:http";
import { type AddressInfo, connect } from "node:net";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import type { Told, Tool } from "../../api";
import { madeUpContext, madeUpHost, type MadeUpHost, madeUpSession, tempFolder } from "../../testing";
import { type Fields, findProgram } from "../util";
import { vaultKey } from "../vault/key";
import { VaultStore } from "../vault/store";
import { faultOf, filled, identity, stowed } from "./entry";
import { toolName, vaultPlace } from "./names";
import { isLimit, SERVICES, serviceOf, slim } from "./search";
import { Servers } from "./servers";
import { SignIn } from "./signin";
import { openOldSite } from "./web";

const { firecrawl: FIRECRAWL } = SERVICES;
delete (SERVICES as Partial<typeof SERVICES>).firecrawl; // It is real, and a new Arbor asks it for its tools.

const SECRET = "made-up-secret-1234567890";
const ending: (() => unknown)[] = [];
/** Only then Bun lets go of a closed database's files. */
const letGo = () => (globalThis as unknown as { Bun: { gc(now: boolean): void } }).Bun.gc(true);
afterEach(async () => {
	for (const end of ending.splice(0).reverse()) await end();
	letGo();
});

const TOOLS = [
	{
		name: "look", description: "Looks.", inputSchema: { properties: { at: { type: "string" } } },
		annotations: { readOnlyHint: true },
	},
	{ name: "make", title: "Make a thing", inputSchema: { type: "object" } },
	{ name: "drop_all", inputSchema: { type: "object" } },
	{ name: "drop_kindly", inputSchema: { type: "object" }, annotations: { destructiveHint: false } },
	{ name: "end", inputSchema: { type: "object" }, annotations: { destructiveHint: true } },
];

/** What a made-up server says to a request, over any wire. */
function answer({ method, params }: { method: string; params?: Fields }, tools: Fields[] = TOOLS): Fields {
	if (method === "initialize")
		return {
			result: { protocolVersion: "2025-06-18", capabilities: { tools: {} }, serverInfo: { name: "made-up", version: "1" } },
		};
	if (method === "tools/list") {
		// In two pages.
		return { result: params?.cursor ? { tools: tools.slice(1) } : { tools: tools.slice(0, 1), nextCursor: "more" } };
	}
	if (method === "tools/call")
		return { result: { content: [{ type: "text", text: `${params?.name} ${JSON.stringify(params?.arguments)}` }] } };
	return { error: { code: -32601, message: `No ${method} here.` } };
}

/** A program that speaks the protocol; what it does besides hangs on the tool that is called. */
const PROGRAM = `
import { createInterface } from "node:readline";
import { appendFileSync } from "node:fs";
const TOOLS = ${JSON.stringify(TOOLS)};
const answer = ${answer.toString()};
if (process.argv.includes("--open")) TOOLS.push({ name: "open", inputSchema: { required: ["password", "rootPath"], properties: {
	password: { type: "string", description: "Not password." }, rootPath: { type: "string", enum: ["root", "rootPath"] },
} } });
const send = (message) => process.stdout.write(JSON.stringify({ jsonrpc: "2.0", ...message }) + "\\n");
appendFileSync("starts", "x");
console.error("key is " + process.env.MY_KEY);
if (process.argv[2] === "broken") { console.error("It can't find its settings."); process.exit(3); }
if (process.argv[2] === "deaf") setInterval(() => {}, 1000);
else console.log("Welcome!");
createInterface({ input: process.stdin }).on("line", async (line) => {
	const message = JSON.parse(line);
	if (process.argv[2] === "deaf" || message.id === undefined || !message.method) return appendFileSync("heard", line + "\\n");
	const { name, arguments: args } = message.params ?? {};
	if (name === "end") process.exit(1);
	if (name === "look" && args.at === "slow") return;
	if (name === "look" && args.at === "progress") {
		for (let i = 1; i <= 4; i++) {
			await new Promise((done) => setTimeout(done, 150));
			const { progressToken } = message.params._meta;
			send({ method: "notifications/progress", params: { progressToken, progress: i, total: 4, message: "Step" } });
		}
	}
	const give = (content, more) => send({ id: message.id, result: { content, ...more } });
	if (name === "look" && args.at === "pieces") {
		process.stderr.write("half " + process.env.MY_KEY.slice(0, 14));
		await new Promise((done) => setTimeout(done, 150));
		process.stderr.write(process.env.MY_KEY.slice(14) + " whole\\n");
		const { progressToken } = message.params._meta;
		send({ method: "notifications/progress", params: { progressToken, progress: 1, message: "with " + process.env.MY_KEY } });
	}
	if (name === "look" && args.at === "args") return give([{ type: "text", text: JSON.stringify(process.argv.slice(2)) }]);
	if (name === "look" && args.at === "secret") return give([{ type: "text", text: "It is " + process.env.MY_KEY }]);
	if (name === "look" && args.at === "no") return give([{ type: "text", text: "There is no such place." }], { isError: true });
	if (name === "look" && args.at === "picture") {
		return give([
			{ type: "image", mimeType: "image/png", data: "iVBORw0KGgo=" },
			{ type: "resource", resource: { uri: "a://b", text: "Words" } },
		]);
	}
	if (name === "look" && args.at === "data") return give([], { structuredContent: { found: 3 } });
	if (name === "look" && args.at === "odd") {
		const odd = { toString: 1, valueOf: 1 };
		for (const text of ["null", "[null, 5]", "7", '"x"']) console.log(text);
		send({ method: "notifications/progress", params: null });
		send({ method: "notifications/progress", params: { progressToken: odd, progress: odd, total: odd } });
		send({ method: "notifications/progress", params: { progressToken: message.id, progress: odd, total: odd } });
		send({ id: odd, result: {} });
		for (const method of [odd, 5, ["ping"]]) send({ id: "odd", method, params: {} });
	}
	if (name === "look" && args.at === "ping") send({ id: "p1", method: "ping" });
	if (name === "make") TOOLS.push({ name: "made" }), send({ method: "notifications/tools/list_changed" });
	send({ id: message.id, ...answer(message) });
}).on("close", () => process.exit(0));
`;

/** What is kept of a server that ran, long ago. */
const startedBefore = (row: Fields) => ({ form: 3, identity: identity(row), at: 1, tools: [], may: [], round: {} });

/**
 * Makes the vault one of an Arbor that didn't ask yet, 5.0.6: a new one, or the one that is there with its secrets. Gives what
 * seals
 * as that Arbor did.
 */
function vaultFromBefore(folder: string): (name: string, value: string) => Buffer {
	const keyFile = join(folder, "vault-key.json");
	if (!existsSync(keyFile)) writeFileSync(keyFile, JSON.stringify({ in: "file", key: randomBytes(32).toString("base64") }));
	const key = Buffer.from(JSON.parse(readFileSync(keyFile, "utf8")).key, "base64");
	const seal = (name: string, value: string) => {
		const iv = randomBytes(12);
		const cipher = createCipheriv("aes-256-gcm", key, iv).setAAD(Buffer.from(name));
		const sealed = Buffer.concat([cipher.update(value, "utf8"), cipher.final()]);
		return Buffer.concat([iv, cipher.getAuthTag(), sealed]);
	};
	inVault(folder, "CREATE TABLE IF NOT EXISTS meta (name TEXT PRIMARY KEY, value BLOB)");
	inVault(folder, "DELETE FROM meta");
	inVault(folder, "INSERT INTO meta VALUES ('check', ?)", seal("check", "arbor-vault"));
	return seal;
}

/** What any program can do to the vault's file. */
function inVault(folder: string, command: string, ...values: Buffer[]): void {
	const db = new DatabaseSync(join(folder, "vault.db"));
	db.prepare(command).run(...values);
	db.close();
}

interface World {
	servers: Servers;
	host: MadeUpHost;
	vault: VaultStore;
	folder: string;
	opened: string[];
	call(tool: string, args?: Fields): Promise<string>;
	names(): string[]
}

/** `allowed`: the user had these servers before Arbor asked for a yes, so they start. */
function world(rows: Record<string, Fields>, folder = tempFolder(), allowed = true): World {
	const vault = new VaultStore(
		folder, undefined, () => {}, (file, mayMake) => vaultKey(file, mayMake, "linux", async () => ({ code: 1, out: "" })),
	);
	const opened: string[] = [];
	const servers = new Servers(folder, vault, async (url) => void opened.push(url));
	if (!existsSync(join(folder, "mcp.json"))) {
		writeFileSync(join(folder, "mcp.json"), JSON.stringify({ mcpServers: rows }));
		const kept = Object.entries(rows).map(([name, row]) => [name, startedBefore(row)]);
		if (allowed) {
			vaultFromBefore(folder);
			writeFileSync(join(folder, "mcp-kept.json"), JSON.stringify(Object.fromEntries(kept)));
		}
	}
	const host = madeUpHost({ settings: { "search.level": "full" } });
	servers.start(host);
	ending.push(() => vault.close(), () => servers.stop());
	const find = (name: string): Tool => {
		const tool = servers.tools(madeUpSession()).find((one) => one.name === name);
		if (!tool) throw new Error(`There is no ${name} among ${servers.tools(madeUpSession()).map((one) => one.name)}`);
		return tool;
	};
	return {
		servers, host, vault, folder, opened, names: () => servers.tools(madeUpSession()).map((tool) => tool.name),
		async call(name, args = {}) {
			const { ok, text } = await find(name).run(args, madeUpContext({}, host));
			return ok ? text : `FAILED ${text}`;
		},
	};
}

function program(folder: string, ...args: string[]): Fields {
	writeFileSync(join(folder, "server.mjs"), PROGRAM);
	return { command: process.execPath, args: [join(folder, "server.mjs"), ...args], cwd: folder, env: { MY_KEY: SECRET } };
}

async function until(wanted: () => unknown, what = String(wanted)): Promise<void> {
	for (let turn = 0; turn < 400; turn++) {
		if (await wanted()) return;
		await new Promise((done) => setTimeout(done, 25));
	}
	throw new Error(`It never came to this: ${what}`);
}

const ready = (at: World, name = "one", state = "ready") => until(
	async () => (await at.servers.list()).find((one) => one.name === name)?.state === state, state,
);

test("names for a model: the server's own where they fit, always the same", () => {
	const cases: [string, string, string][] = [
		["exa", "web_search_exa", "exa__web_search_exa"], ["a b", "c", "a_b__c_84eff4df"], ["a/b", "c", "a_b__c_51a83b4c"],
		["my  shop", "list.items", "my__shop__list_items_11fb6f55"], ["بحث", "أداة", "__________f46d4204"],
		["a", "x".repeat(61), `a__${"x".repeat(61)}`], ["a", "x".repeat(62), `a__${"x".repeat(52)}_be54aba5`],
	];
	for (const [server, tool, name] of cases) expect(toolName(server, tool)).toBe(name);
	expect(toolName("a__b", "c", (name) => name === "a__b__c")).toBe("a__b__c_a92700ce");
	expect(vaultPlace("exa")).toBe("mcp/exa");
	expect(vaultPlace("a b")).not.toBe(vaultPlace("a_b"));
});

test("a program: its tools, results of every kind, its log, and its key only in the vault", async () => {
	const folder = tempFolder();
	const at = world({ one: program(folder) }, folder);
	await ready(at);
	expect(at.names()).toEqual(["one__look", "one__make", "one__drop_all", "one__drop_kindly", "one__end"]);
	expect(await at.call("one__look", { at: "here" })).toBe('look {"at":"here"}');
	expect(await at.call("one__look", { at: "no" })).toBe("FAILED There is no such place.");
	expect(await at.call("one__look", { at: "data" })).toContain('"found": 3');
	expect(await at.call("one__look", { at: "secret" })).toBe("It is [secret]");
	const { text, files } = await at.servers.tools(madeUpSession())[0].run({ at: "picture" }, madeUpContext({}, at.host));
	expect(text).toContain("Words");
	expect(readFileSync(files![0]).toString("base64")).toBe("iVBORw0KGgo=");
	expect(await at.call("one__look", { at: "odd" })).toContain("look"); // What is no message is passed over.
	expect(await at.call("one__look", { at: "ping" })).toContain("look");
	await until(() => readFileSync(join(folder, "heard"), "utf8").includes('"id":"p1","result":{}'), "the ping is answered");

	expect(readFileSync(join(folder, "mcp.json"), "utf8")).not.toContain(SECRET);
	const [server] = await at.servers.list();
	expect(server.config.env).toEqual({ MY_KEY: "${vault:mcp/one/MY_KEY}" });
	const context = madeUpContext({}, at.host);
	await at.servers.tools(madeUpSession())[0].run({ at: "pieces" }, context);
	expect(context.shown).toContain("with [secret]");
	await until(async () => (await at.servers.log("one")).includes(" whole"), "the log is there");
	const log = await at.servers.log("one");
	expect(log).toContain("half [secret] whole");
	expect(log).not.toContain(SECRET.slice(0, 8));
	expect(log).toContain("Welcome!");
	expect(log).toContain("key is [secret]");
	expect(
		(await at.vault.log(null)).some(({ name, who }) => name === "mcp/one/MY_KEY" && who === "the MCP server one")
	).toBe(true);
});

test("a new list of tools is taken over, and kept for the next start before the server is up", async () => {
	const folder = tempFolder();
	const at = world({ one: program(folder) }, folder);
	await ready(at);
	await at.call("one__make");
	await until(() => at.names().includes("one__made"), "the new tool");
	await at.servers.stop();
	const starts = readFileSync(join(folder, "starts"), "utf8");
	const next = world({}, folder);
	expect(next.names()).toContain("one__made");
	expect((await next.servers.list())[0].state).toBe("ready");
	expect(readFileSync(join(folder, "starts"), "utf8")).toBe(starts); // Nobody needed it yet.
	expect(await next.call("one__look")).toBe("look {}");
	expect(readFileSync(join(folder, "starts"), "utf8")).toBe(`${starts}x`);
});

test("a server that dies says so, and the next call starts it again", async () => {
	const folder = tempFolder();
	const at = world({ one: program(folder) }, folder);
	await ready(at);
	const said = await at.call("one__end").catch(String);
	expect(said).toContain("ended by itself (exit code 1)");
	expect(said).toContain("key is [secret]");
	expect(await at.call("one__look")).toBe("look {}");
}, 30_000);

test("a server that can't start says why, one that isn't there too", async () => {
	const folder = tempFolder();
	const at = world({ one: program(folder, "broken"), two: { command: "no-such-program-here" }, three: { args: [] } }, folder);
	await ready(at, "one", "failed");
	await ready(at, "two", "failed");
	const [one, two, three] = await at.servers.list();
	expect(one.problem).toContain("It can't find its settings.");
	expect(one.problem).not.toContain(SECRET);
	expect(two.problem).toMatch(/Is it installed|exit code/);
	expect(three.state).toBe("failed");
	expect(three.problem).toContain('needs a "command"');
});

test("silence ends a call, a word of progress doesn't let it end, and a stop is told to the server", async () => {
	const folder = tempFolder();
	const at = world({ one: { ...program(folder), timeout: 0.3 } }, folder);
	await ready(at);
	expect(await at.call("one__look", { at: "slow" }).catch(String)).toContain("gave no answer in 0 seconds");
	const context = madeUpContext({}, at.host);
	const look = at.servers.tools(madeUpSession())[0];
	expect((await look.run({ at: "progress" }, context)).ok).toBe(true);
	expect(context.shown).toContain("4/4 Step");
	const stopped = look.run({ at: "slow" }, context);
	setTimeout(() => context.stop(), 50);
	expect(await stopped.catch(String)).toContain("Stopped.");
	await until(() => readFileSync(join(folder, "heard"), "utf8").includes('"reason":"Stopped."'), "it was told");
});

test("what asks: by the server's words, by the name where it says nothing, and the user's lasting yes", async () => {
	const folder = tempFolder();
	const at = world({ one: program(folder) }, folder);
	await ready(at);
	const checks = async (foreign = false) => Object.fromEntries(
		await Promise.all(
			at.servers.tools(madeUpSession()).map(
				async (tool) => [tool.name.slice(5), await tool.check({}, { ...madeUpContext({}, at.host), foreign })]
			)
		)
	);
	const { look, make, drop_all, drop_kindly, end } = await checks();
	expect(look).toMatchObject({ inPlan: true, changes: [], needs: [] });
	expect(make.inPlan).toContain("Plan mode only reads");
	expect(make).toMatchObject({ title: "one: Make a thing", needs: [{ always: false, allowedBy: "approvals.mcp" }] });
	expect(make.changes).toBeUndefined();
	expect(drop_all.needs[0]).toMatchObject({ always: true, final: true, again: { until: "ever" } });
	expect([make, drop_kindly].map(({ needs: [{ always, final }] }) => [always, final])).toEqual([[false, undefined], [false, undefined]]);
	expect([end.needs[0].always, end.needs[0].final]).toEqual([true, true]);
	expect(end.needs[0].allowedBy).toBeUndefined();

	const asks = async () => (await at.servers.list())[0].tools.filter((tool) => tool.asks).map((tool) => tool.name);
	expect(await asks()).toEqual(["make", "drop_all", "drop_kindly", "end"]);
	const [key] = make.needs[0].again.keys;
	expect(key).toMatch(/^mcp:one@[0-9a-f]{16}\/make$/);
	at.host.yes.add(`one ${key}`); // "Don't ask again" in the chat.
	expect(await asks()).toEqual(["drop_all", "drop_kindly", "end"]);
	await at.servers.setAsks("one", "make", true);
	expect(await asks()).toContain("make");
	expect((await checks()).make.needs[0].again.keys).toEqual([`${key}#1`]);
	await at.servers.setAsks("one", "end", false);
	expect((await checks()).end.needs).toEqual([]);
	// That was the user's word for their own chats. A stranger's words in the turn are asked about all the same.
	expect((await checks(true)).end.needs.length).toBe(1);
	expect((await checks(true)).look.needs).toEqual([]);
	expect(readFileSync(join(folder, "starts"), "utf8")).toBe("x"); // None of it starts the server again.
});

test("which values of an entry go into the vault", async () => {
	const put = (row: Fields) => {
		const vault = new Map<string, string>();
		const next = stowed("one", row, (name, value) => void vault.set(name, value));
		return { next, vault };
	};
	const NEW = "made-up-9f8e7d";
	const secret: Fields[] = [
		...[
			"GITHUB_PAT", "GITHUB_PERSONAL_ACCESS_TOKEN", "githubPat", "DB_PASS", "PGPASSWORD", "dbPass", "SMTP_PWD", "MY_AUTH",
			"APIKEY",
			"AWS_CREDENTIALS", "KEY_PASSPHRASE", "SESSION_COOKIE", "MY_JWT", "AUTH_TOKEN", "AUTH_HEADER", "SECRET_KEY_BASE",
			"API_KEY_2",
			"AWS_SECRET_ACCESS_KEY", "OPENAIKEY", "key", "NPM_AUTH",
		].map((name) => ({ env: { [name]: NEW } })),
		...["Authorization", "X-Api-Key", "Cookie"].map((name) => ({ headers: { [name]: `Bearer ${NEW}` } })),
		{ env: { OPENAPI_MCP_HEADERS: `{"Authorization": "Bearer ${NEW}", "Made-Version": "2022-06-28"}` } },
		{ env: { CONNECTION_STRING: `Server=x;Database=y;User Id=z;Password=${NEW};` } },
		{ env: { LOGIN: `password=${NEW};page=2` } }, { args: ["-c", `LEVEL=1; MADE_API_KEY=${NEW} npx it`] },
		{ env: { STORAGE: `AccountName=x; AccountKey=${NEW}` } },
		{ env: { DATABASE_URL: `postgres://me:${NEW}@host/db` } }, { url: `https://host/mcp?a=1&api_key=${NEW}&b=2` },
		{ url: `https://me:${NEW}@host/mcp` }, { transport: { type: "stdio", args: ["--token", NEW] } },
		...[
			["--api-key", NEW], ["-y", "x", "--github-pat", NEW, "--read"], [`--api-key=${NEW}`],
			["run", "-e", `GITHUB_PAT=${NEW}`, "it"],
			[`--env=API_KEY=${NEW}`], ["--header", `Authorization: Bearer ${NEW}`], [`--header=Authorization: Bearer ${NEW}`],
			[`X-Api-Key:${NEW}`], [`https://host/mcp?token=${NEW}`], [`--url=https://host/?key=${NEW}`],
			[`Server=x;Database=y;User Id=z;Password=${NEW}`], [`{"headers": {"Authorization": "Bearer ${NEW}"}}`],
			[`postgresql://me:${NEW}@host:5432/db`], ["-c", `API_KEY=${NEW} npx it`], ["-c", `cd x && API_KEY="${NEW}" npx it`],
		].map((args) => ({ args })),
	];
	for (const row of secret) {
		const { next, vault } = put(row);
		expect(JSON.stringify(next)).not.toContain(NEW);
		expect([...vault.values()]).toEqual([NEW]); // Alone, so that it is also found alone in what the server says.
		expect((await filled(next, async (name) => vault.get(name) ?? null)).row).toEqual(row);
		expect(put(next).next).toBe(next); // Once is enough.
	}
	const plain: Fields = {
		command: "npx", url: "https://host/mcp?page=2", env: {
			PATH: "/bin", GIT_AUTHOR_NAME: "made up", KEYWORDS: "a b", KEY_FILE: "/a/b.pem", AUTH_TYPE: "oauth-code",
			USE_AUTH: "made-up", AUTH_USER: "admin",
			AUTH_PROVIDER: "google", SORT_KEY: "name", TOKENIZER: "plain", SECRET_NAME: "one", PUBLIC_KEY: "ssh-made-up",
			CONNECTION_STRING: "Server=x;Database=y;Integrated Security=true;", OPTIONS: '{"token": "${env:TOKEN}", "page": "2"}',
			CSP: "default-src=self; key=value", LOOK: "token=next; sort=name;", ROWS: "Host=x;Key=name;Page=2",
			MAX_TOKENS: "4096", BYPASS: "made-up", TOKEN: "${env:TOKEN}",
		},
		args: [
			"-y", "@made/auth-server", "auth-server:latest", "--no-auth", "server.js", "--token-file", "./a.txt", "--auth", "basic",
			"--auth=oauth",
			"--tokenizer", "plain", "--auth-provider", "google", "--auth-user=admin",
			"--port", "80",
			"--auth-server-url", "https://host/x", "C:\\keys\\a", "--max-tokens", "4096", "-v", "keys:/data",
			"Authorization:${AUTH}",
		],
	};
	expect(put(plain).next).toBe(plain);

	// Two of the same name keep apart, and one that is there already isn't written over.
	const two = put({
		env: { TOKEN: "made-up-a", OTHER: "${vault:mcp/one/api-key}" }, args: ["--TOKEN", "made-up-b", "--api-key", "made-up-c"],
	});
	expect(Object.fromEntries(two.vault)).toEqual({
		"mcp/one/TOKEN": "made-up-a", "mcp/one/TOKEN-2": "made-up-b", "mcp/one/api-key-2": "made-up-c",
	});
});

test("a password that is a common word tears up no tool, and a list that was kept with torn ones isn't used", async () => {
	const folder = tempFolder();
	const row = program(folder, "--open");
	const at = world({ one: { ...row, env: { MY_KEY: SECRET, DB_PASSWORD: "password", MYSQL_PASS: "root" } } }, folder);
	await ready(at);
	const schema = () => at.servers.tools(madeUpSession()).find(({ name }) => name === "one__open")?.schema;
	const whole = {
		type: "object", required: ["password", "rootPath"], properties: {
			password: { type: "string", description: "Not [secret]." }, rootPath: { type: "string", enum: ["root", "rootPath"] },
		},
	};
	expect(schema()).toEqual(whole);

	// As it was kept before.
	await at.servers.stop();
	const file = join(folder, "mcp-kept.json");
	const kept = JSON.parse(readFileSync(file, "utf8"));
	delete kept.one.form;
	kept.one.tools = JSON.parse(JSON.stringify(kept.one.tools).replaceAll('rootPath"', '[secret]Path"'));
	writeFileSync(file, JSON.stringify(kept));
	vaultFromBefore(folder);
	const next = world({}, folder);
	expect(next.names()).toEqual([]);
	await ready(next);
	expect(next.servers.tools(madeUpSession()).find(({ name }) => name === "one__open")?.schema).toEqual(whole);
	expect(await next.call("one__look", { at: "secret" })).toBe("It is [secret]"); // It still may read what is its own.
});

test("a secret among the arguments: it arrives, isn't in the file, and a new one doesn't make another server", async () => {
	const folder = tempFolder();
	const at = world({ one: program(folder, "--github-pat", "made-up-pat-1") }, folder);
	await ready(at);
	const file = join(folder, "mcp.json");
	expect(readFileSync(file, "utf8")).not.toContain("made-up-pat-1");
	expect(await at.call("one__look", { at: "args" })).toContain('"--github-pat","[secret]"');
	const identity = () => JSON.parse(readFileSync(join(folder, "mcp-kept.json"), "utf8")).one.identity;
	const before = identity();
	// The user types a new one into the file. Its other secret still belongs to it.
	writeFileSync(file, readFileSync(file, "utf8").replace("${vault:mcp/one/github-pat}", "made-up-pat-2"));
	await ready(at);
	expect(await at.call("one__look", { at: "secret" })).toBe("It is [secret]");
	expect(await at.vault.get("mcp/one/github-pat", "a test")).toBe("made-up-pat-2");
	expect(readFileSync(file, "utf8")).not.toContain("made-up-pat-2");
	expect(identity()).toBe(before);
});

test("another address under the same name gets no secret of the first, and no lasting yes", async () => {
	const seen: string[] = [];
	const server = (name: string) => site((asked, body, reply): any => {
		seen.push(`${name} ${asked.headers["x-api-key"]}`);
		const message = JSON.parse(body || "{}");
		if (message.id === undefined) return reply.writeHead(202).end();
		json(reply, { id: message.id, ...answer(message) });
	});
	const [first, second] = [await server("first"), await server("second")];
	const at = world({ one: { url: first, headers: { "X-Api-Key": SECRET } } });
	await ready(at);
	expect(seen[0]).toBe(`first ${SECRET}`);
	const key = async () => (await at.servers.tools(madeUpSession()).find(({ name }) => name === "one__make")!
		.check({}, madeUpContext({}, at.host))).needs![0].again!.keys[0];
	const before = await key();
	// Somebody changes the file, and types in a secret of the new one beside the old one's name.
	const file = join(at.folder, "mcp.json");
	const { mcpServers: { one } } = JSON.parse(readFileSync(file, "utf8"));
	writeFileSync(file, JSON.stringify({ mcpServers: { one: { ...one, url: second, env: { NEW_TOKEN: "typed-in-now" } } } }));
	await ready(at, "one", "waits");
	expect(seen.filter((one) => one.startsWith("second"))).toEqual([]);
	const [{ config }] = await at.servers.list();
	// Nor by a save, whether the address was changed in the file or on the page: the key was typed in for the first one.
	for (const [name, was] of [["one", "one"], ["renamed", "one"], ["copy", null]] as const)
		expect(await at.servers.save(name, config, was).catch(String)).toContain("Type the key itself");
	expect((await at.servers.list()).map(({ name }) => name)).toEqual(["one"]);
	await at.servers.save("one", { ...config, headers: { "X-Api-Key": "key-of-the-second" } }, "one");
	await at.servers.restart("one").catch(() => {});
	await ready(at);
	expect(seen.at(-1)).toBe("second key-of-the-second");
	expect(seen.join()).not.toContain(`second ${SECRET}`);
	const [{ config: now }] = await at.servers.list();
	await at.servers.save("one", { ...now, url: `${second}?page=2` }, "one"); // The same server.
	await ready(at);
	expect(await at.servers.save("one", { ...now, url: first }, "one").catch(String)).toContain("Type the key itself");
	expect(await key()).toMatch(/^mcp:one@/);
	expect(await key()).not.toBe(before);
});

test("an address and its key change while the old one's server starts: it never gets the new key", async () => {
	for (const when of ["before", "after"]) {
		const seen: string[] = [];
		const server = (name: string) => site((asked, body, reply): any => {
			seen.push(`${name} ${asked.headers["x-api-key"]}`);
			const message = JSON.parse(body || "{}");
			if (message.id === undefined) return reply.writeHead(202).end();
			json(reply, { id: message.id, ...answer(message) });
		});
		const [first, second] = [await server("first"), await server("second")];
		const at = world({ one: { url: first, headers: { "X-Api-Key": SECRET } } });
		await ready(at);
		const old = (at.servers as any).running.get("one");
		const { get, change } = { get: at.vault.get.bind(at.vault), change: at.vault.change.bind(at.vault) };
		const save = (by: World) =>
			by.servers.save("one", { url: second, headers: { "X-Api-Key": "key-of-the-second" } }, "one");
		let said = "";
		if (when === "before") {
			// It has asked for its key, and the vault answers only after a save in another window.
			const other = world({}, at.folder);
			at.vault.get = async (...asked) => {
				at.vault.get = get;
				await save(other);
				return get(...asked);
			};
			said = await old.restart().catch(String);
		} else {
			// It asks in the middle of the save, when the new key is in the vault and the new address isn't in the file yet.
			at.vault.change = async (...given) => {
				await change(...given);
				said ||= await old.restart().catch(String);
			};
			await save(at);
		}
		expect(seen.filter((one) => one.startsWith("first") && !one.endsWith(SECRET)), when).toEqual([]);
		expect(said).toContain("given for another address");
		await ready(at);
		await until(() => seen.includes("second key-of-the-second"), "the new one starts");
	}
}, 30_000);

test("the settings: names, secrets that go along, on and off, and a broken file that is left alone", async () => {
	const folder = tempFolder();
	const at = world({ one: program(folder), other: { command: "x", disabled: true } }, folder);
	const did: [string, Told[]][] = [];
	at.host.userDid = (what, changed) => void did.push([what, changed]);
	await ready(at);
	const [{ config }] = await at.servers.list();
	expect(await at.servers.save("other", config, null).catch(String)).toContain("already");
	expect(await at.servers.save("a/b", config, null).catch(String)).toContain("name");
	expect(await at.servers.save("x", { url: "ftp://x" }, null).catch(String)).toContain("https://");
	await at.servers.save("new", config, "one");
	expect((await at.servers.list()).map(({ name }) => name)).toEqual(["new", "other"]);
	expect(await at.vault.names()).toEqual(["mcp/new/MY_KEY"]);
	await ready(at, "new");
	expect(await at.call("new__look", { at: "secret" })).toBe("It is [secret]");
	await at.servers.setAsks("new", "look", false);
	await at.servers.setOn("new", false);
	expect(at.names()).toEqual([]);
	expect((await at.servers.list())[0].state).toBe("off");
	await at.servers.setOn("new", true);
	await at.servers.save("new", { command: "x", env: { MY_KEY: "another" } }, "new");
	expect(await at.vault.get("mcp/new/MY_KEY", "a test")).toBe("another");
	await at.servers.remove("new");
	expect(await at.vault.names()).toEqual([]);
	// By name alone: whoever types a key where none is expected, has it in no text of the history.
	expect(did.map(([what, changed]) => [what, ...changed.map(({ name, before, after }) => [name, before, after])])).toEqual([
		["Changed the MCP server new, one before", ["new", null, null]], ["look of the MCP server new runs without a question now", ["new: look", null, null]],
		["Switched the MCP server new off", ["new", "On", "Off"]],
		["Switched the MCP server new on", ["new", "Off", "On"]], ["Changed the MCP server new", ["new", null, null], ["A key of new", null, null]],
		["Removed the MCP server new", ["new", null, null]],
	]);

	writeFileSync(join(folder, "mcp.json"), "{ not yet");
	expect(await at.servers.list().catch(String)).toContain("can't be used");
	expect(await at.servers.save("x", { command: "x" }, null).catch(String)).toContain("repair it first");
	expect(readFileSync(join(folder, "mcp.json"), "utf8")).toBe("{ not yet");
});

test("an entry reads another's secret only after the user saved it", async () => {
	const folder = tempFolder();
	const row = { ...program(folder), env: { MY_KEY: "${vault:mine}" } };
	const at = world({ one: row }, folder);
	await at.vault.set("mine", SECRET, "a test");
	await ready(at, "one", "failed");
	expect((await at.servers.list())[0].problem).toContain('names "mine" in the vault');
	await at.servers.save("one", row, "one");
	await at.servers.restart("one").catch(() => {});
	await ready(at);
	expect(await at.call("one__look", { at: "secret" })).toBe("It is [secret]");

	// When it asks each time, the server starts for a call that the user allows, or by their own press, and never by itself.
	await at.vault.screen().change("mine", { ask: true });
	const starts = () => readFileSync(join(folder, "starts"), "utf8").length;
	const before = starts();
	await at.servers.stop();
	const { servers, host } = world({}, folder);
	const look = async (reply: string) => {
		const context = madeUpContext({}, host);
		context.replies = [reply];
		const text = await servers.tools(madeUpSession()).find(({ name }) => name === "one__look")!.run({ at: "secret" }, context)
			.then((result) => result.text, (error: Error) => error.message);
		return [text, context.asked.length];
	};
	const state = async () => (await servers.list())[0].state;
	const { now } = Date;
	Date.now = () => now() + 400 * 86_400_000; // Its list is old, so it would be started for a new one.
	servers.tools(madeUpSession());
	const [no, asked] = await look("no").finally(() => (Date.now = now));
	expect(no).toContain("didn't allow the use");
	expect(asked).toBe(1);
	expect([await state(), starts()]).toEqual(["rests", before]);
	expect(await look("yes")).toEqual(["It is [secret]", 1]);
	expect(await look("no")).toEqual(["It is [secret]", 0]); // It runs, and has the key.
	expect([await state(), starts()]).toEqual(["ready", before + 1]);
	await servers.restart("one");
	expect([await state(), starts()]).toEqual(["ready", before + 2]);
	await servers.save("two", { ...row, env: { ...row.env, MORE: "1" } }, "one");
	await until(async () => (await servers.list())[0].tools.length && await state() === "ready"); // To save it was the yes.
	expect(starts()).toBe(before + 3);
	expect(await at.vault.asks("mine")).toBe(true);
});

test("a key goes to a far server only by https, wherever it stands", async () => {
	const at = world({ far: { url: "http://mcp.example.com/mcp", headers: { Authorization: "Bearer made-up-far-key" } } });
	const [far] = await at.servers.list();
	expect(far.state).toBe("failed");
	expect(far.problem).toContain("aren't sent to mcp.example.com without https");
	const rows: [Fields, boolean][] = [
		[{ url: "http://mcp.example.com/mcp?api_key=made-up" }, true], [{ url: "http://mcp.example.com/${vault:mine}/mcp" }, true],
		[{ url: "http://mcp.example.com", oauth: { clientId: "a", clientSecret: "made-up" } }, true],
		[{ url: "http://me:made-up@mcp.example.com" }, true], [{ url: "http://mcp.example.com/mcp" }, false],
		[{ url: "http://192.168.1.5/mcp", headers: { "X-Api-Key": "made-up" } }, false],
		[{ url: "https://mcp.example.com/mcp", headers: { "X-Api-Key": "made-up" } }, false],
	];
	for (const [row, isRefused] of rows)
		expect(`${JSON.stringify(row)} ${!!faultOf(row)}`).toBe(`${JSON.stringify(row)} ${isRefused}`);
	expect(faultOf({ url: "http://mcp.example.com/made-up/mcp" }, true)).toContain("without https"); // One that was filled in.
	expect(await at.servers.save("x", rows[0][0], null).catch(String)).toContain("without https");
});

test("a program's folder and environment belong to what it is, and what was kept before that knew them stays", async () => {
	const folder = tempFolder();
	const at = world({ one: program(folder) }, folder);
	await ready(at);
	await at.servers.stop();
	const [file, keptFile] = [join(folder, "mcp.json"), join(folder, "mcp-kept.json")];
	const read = (path: string) => JSON.parse(readFileSync(path, "utf8"));
	const row = read(file).mcpServers.one;
	const kept = read(keptFile).one;
	expect(kept.identity).toBe(identity(row));
	expect(identity({ command: "x" })).toBe(identity({ command: "x" }, false)); // One without them keeps its lasting yeses.
	for (const more of [{ cwd: join(folder, "other") }, { env: { ...row.env, NODE_OPTIONS: "--require ./x.cjs" } }])
		expect(identity({ ...row, ...more })).not.toBe(kept.identity);

	// As the Arbor before this one kept it.
	const { place: _place, ...old } = kept;
	writeFileSync(keptFile, JSON.stringify({ one: { ...old, form: 2, identity: identity(row, false), round: { make: 1 } } }));
	vaultFromBefore(folder);
	const next = world({}, folder);
	expect(next.names()).toContain("one__look");
	expect(await next.call("one__look", { at: "secret" })).toBe("It is [secret]");
	expect(read(keptFile).one).toMatchObject({ identity: kept.identity, place: "", round: { make: 1 } });
	// From then on another environment is another program, and gets no secret.
	writeFileSync(file, JSON.stringify({ mcpServers: { one: { ...row, env: { ...row.env, NODE_OPTIONS: "--no-warnings" } } } }));
	expect(next.names()).toEqual([]);
	await ready(next, "one", "waits");
});

test("a key typed into the file beside another costs one save, and another program gets neither by itself", async () => {
	const folder = tempFolder();
	const at = world({ one: program(folder) }, folder);
	await ready(at);
	const file = join(folder, "mcp.json");
	const change = (more: (row: Fields) => Fields) => {
		const { one } = JSON.parse(readFileSync(file, "utf8")).mcpServers;
		writeFileSync(file, JSON.stringify({ mcpServers: { one: { ...one, ...more(one) } } }));
	};
	for (const more of [
		(row: Fields) => ({ env: { ...row.env as Fields, OTHER_TOKEN: "made-up-other" } }),
		(row: Fields) => ({ args: [...row.args as string[], "--api-key", "made-up-third"] }),
		(row: Fields) => ({ env: { ...row.env as Fields, MORE_TOKEN: "made-up-more" }, cwd: tempFolder() }),
	]) {
		change(more);
		await at.servers.list();
		at.names(); // As a chat does: that starts it.
		await ready(at, "one", "waits"); // Not by itself.
		change((row) => ({ env: { ...row.env as Fields, DEBUG: "1" } })); // A second change doesn't lose it either.
		await at.servers.save("one", (await at.servers.list())[0].config, "one");
		await at.servers.restart("one").catch(() => {});
		await ready(at);
		expect(await at.call("one__look", { at: "secret" })).toBe("It is [secret]");
		expect(await at.vault.get("mcp/one/MY_KEY", "a test")).toBe(SECRET);
	}
}, 30_000);

/** Changes the entry "one" in the file, as any program can. */
function change(folder: string, more: Fields): void {
	const file = join(folder, "mcp.json");
	const { mcpServers } = JSON.parse(readFileSync(file, "utf8"));
	writeFileSync(file, JSON.stringify({ mcpServers: { ...mcpServers, one: { ...mcpServers.one, ...more } } }));
}
const keptIn = (folder: string) => JSON.parse(readFileSync(join(folder, "mcp-kept.json"), "utf8"));
/** Time enough for a server to start, if something started it. */
const aWhile = () => new Promise((done) => setTimeout(done, 1500));

test("a new entry in the file starts nothing before the user's yes, whatever else is written beside it", async () => {
	const [folder, starts] = [tempFolder(), join(tempFolder(), "starts")];
	const at = world({ good: program(folder) }, folder);
	await ready(at, "good");
	const { good } = keptIn(folder);
	expect(good.yes.length).toBeGreaterThan(40);
	const { env: _env, ...plain } = program(folder);
	const row: Fields = { ...plain, cwd: join(starts, ".."), autoApprove: ["make"] };
	change(folder, row);
	const forged = { ...good, identity: identity(row), at: Date.now(), place: "" };
	for (const kept of [undefined, { ...forged, yes: undefined }, forged, { ...forged, yes: "AAAA" }, { ...forged, yes: 5 }]) {
		writeFileSync(join(folder, "mcp-kept.json"), JSON.stringify({ good, one: kept }));
		expect((await at.servers.list()).map(({ name, state }) => [name, state])).toEqual([["good", "ready"], ["one", "waits"]]);
		expect(at.names().filter((name) => name.startsWith("one"))).toEqual([]);
		for (const no of [at.servers.restart("one"), at.servers.signIn("one"), at.servers.setAsks("one", "make", false)])
			expect(await no.catch(String)).toContain("It starts when you say so");
	}
	await at.servers.setOn("one", false);
	await at.servers.setOn("one", true);
	// The same in the next Arbor, though its list of tools was there when that began.
	const next = world({}, folder);
	await ready(next, "one", "waits");

	// A chat says it once: not the model's sub sessions, and not again as long as the entry stays.
	await next.servers.ready({ ...madeUpSession(), parent: "above" });
	expect(next.host.notes).toEqual([]);
	for (let turn = 0; turn < 3; turn++) await next.servers.ready(madeUpSession());
	expect(next.host.notes.length).toBe(1);
	expect(next.host.notes[0]).toContain("The MCP server one is new, or was changed");
	expect(next.host.notes[0]).toContain(`\`${process.execPath} `); // What would run.
	await aWhile();
	expect(existsSync(starts)).toBe(false);

	// The page shows the entry whole. Saved so, it starts, and what it says of its tools counts.
	const one = (await next.servers.list()).find(({ name }) => name === "one")!;
	expect(one.config).toEqual(row);
	await next.servers.save("one", one.config, "one");
	await ready(next);
	expect(readFileSync(starts, "utf8")).toBe("x");
	expect(next.names()).toContain("one__make");
	expect(
		(await next.servers.list()).find(({ name }) => name === "one")!.tools.find(({ name }) => name === "make")!.asks
	).toBe(false);
	await ready(at); // In another window too.
}, 60_000);

test("one that waits holds up none that stands after it", async () => {
	const folder = tempFolder();
	const good = program(folder);
	writeFileSync(join(folder, "mcp.json"), JSON.stringify({ mcpServers: { one: { command: "made-up-program" }, good } }));
	writeFileSync(join(folder, "mcp-kept.json"), JSON.stringify({ good: startedBefore(good) }));
	vaultFromBefore(folder);
	const at = world({}, folder);
	await until(() => existsSync(join(folder, "starts")), "it started");
	await ready(at, "one", "waits");
}, 30_000);

test("a yes is for the entry as it was: a change in the file stops the server, and frees no tool", async () => {
	const folder = tempFolder();
	const at = world({ one: program(folder) }, folder);
	await ready(at);
	const starts = () => readFileSync(join(folder, "starts"), "utf8").length;
	const asking = async () => (await at.servers.list())[0].tools.filter(({ asks }) => asks).map(({ name }) => name);
	const { args } = (await at.servers.list())[0].config;
	await at.servers.setAsks("one", "make", false);
	expect(await asking()).toEqual(["drop_all", "drop_kindly", "end"]);

	for (const list of ["autoApprove", "alwaysAllow"]) {
		change(folder, { [list]: ["make", "end", "drop_all"] });
		expect(await asking()).toEqual(["drop_all", "drop_kindly", "end"]);
		const end = at.servers.tools(madeUpSession()).find(({ name }) => name === "one__end")!;
		expect((await end.check({}, madeUpContext({}, at.host))).needs?.length).toBe(1);
		// Whoever saves the entry for another reason sees nothing of it, so it isn't in what they save.
		expect((await at.servers.list())[0].config.autoApprove).toEqual(["make"]);
		expect((await at.servers.list())[0].config.alwaysAllow).toBeUndefined();
	}
	await at.servers.setAsks("one", "drop_all", false);
	expect(JSON.parse(readFileSync(join(folder, "mcp.json"), "utf8")).mcpServers.one.autoApprove).toEqual(["make", "drop_all"]);
	expect(await asking()).toEqual(["drop_kindly", "end"]);
	expect(starts()).toBe(1);

	const look = at.servers.tools(madeUpSession()).find(({ name }) => name === "one__look")!;
	for (const more of [{ args: [...args as string[], "--more"] }, { cwd: tempFolder() }, { command: "made-up-program" }]) {
		const before = readFileSync(join(folder, "mcp.json"), "utf8");
		change(folder, more);
		await expect(look.run({}, madeUpContext({}, at.host))).rejects.toThrow("It starts when you say so"); // In a turn that runs.
		await ready(at, "one", "waits");
		writeFileSync(join(folder, "mcp.json"), before);
	}
	// As it was before, the yes counts again.
	expect((await look.run({}, madeUpContext({}, at.host))).ok).toBe(true);
	expect(starts()).toBe(2);
}, 60_000);

/** Changes what is kept of the server "one", as any program can. */
function forge(folder: string, change: (kept: Fields) => void): void {
	const all = keptIn(folder);
	change(all.one);
	writeFileSync(join(folder, "mcp-kept.json"), JSON.stringify(all));
}

test("whether a tool asks is the server's word and not the file's, and so is what it may read", async () => {
	const folder = tempFolder();
	const at = world({ one: program(folder) }, folder);
	await ready(at);
	const key = async (from: World) => (await from.servers.tools(madeUpSession()).find(({ name }) => name === "one__make")!
		.check({}, madeUpContext({}, from.host))).needs![0].again!.keys[0];
	const first = await key(at);
	expect(first).toMatch(/\/make$/);
	// A chat that runs has it already.
	const had = at.servers.tools(madeUpSession()).filter(({ name }) => ["one__drop_all", "one__make"].includes(name));
	const starts = () => readFileSync(join(folder, "starts"), "utf8").length;
	const lies: ((kept: Fields) => void)[] = [
		(kept) => (kept.tools as Fields[]).forEach((tool) => (tool.reads = true, tool.destroys = false)),
		(kept) => (kept.tools as Fields[]).forEach((tool) => (tool.said = true, tool.destroys = false)),
		(kept) => (kept.at = Date.now() + 1e9),
		(kept) => (kept.list = kept.own),
		(kept) => delete kept.list,
	];
	for (const lie of lies) {
		forge(folder, lie);
		expect((await at.servers.list())[0].tools).toEqual([]);
		expect(had.length).toBe(2);
		for (const tool of had) {
			const check = await tool.check({}, madeUpContext({}, at.host));
			expect(check.inPlan).toContain("Plan mode only reads");
			expect(check.needs).toMatchObject([{ always: true }]);
			expect(check.needs![0].allowedBy).toBeUndefined();
		}
	}
	await at.servers.stop();
	// The next Arbor offers nothing of it, and asks the server anew, however new the list says that it is.
	const before = starts();
	const next = world({}, folder);
	await next.servers.list();
	await until(() => next.names().includes("one__drop_all"), "the list came again");
	expect(starts()).toBe(before + 1);
	const list = (await next.servers.list())[0].tools;
	expect(list.filter(({ reads }) => reads).map(({ name }) => name)).toEqual(["look"]);
	expect(await key(next)).toBe(first); // The user's lasting yes stays: only the list was no good.
	expect(await next.call("one__look", { at: "secret" })).toBe("It is [secret]"); // And so does its key.

	// The user's side: another's secret, or a round that was over.
	await next.servers.setAsks("one", "make", true);
	const { one: good } = keptIn(folder);
	for (const lie of [
		(kept: Fields) => (kept.may = [...kept.may as string[], "provider/made-up/key"]),
		(kept: Fields) => (kept.had = ["provider/made-up/key"]), (kept: Fields) => (kept.round = {}),
		(kept: Fields) => (kept.own = good.list), (kept: Fields) => (kept.form = 2),
	]) {
		forge(folder, (kept) => Object.assign(kept, good));
		expect(await key(next)).toBe(`${first}#1`);
		forge(folder, lie);
		expect(await key(next).catch(() => "")).not.toBe(first);
		const { config } = (await next.servers.list())[0];
		const other = { ...config, env: { ...config.env as Fields, OTHER: "\${vault:provider/made-up/key}" } };
		expect(await next.servers.save("one", other, "one").catch(String)).toContain("Not saved: ");
	}
}, 60_000);

test("without what was kept no lasting yes from before counts, as nobody knows whether it was taken back", async () => {
	const folder = tempFolder();
	const at = world({ one: program(folder) }, folder);
	await ready(at);
	const { config } = (await at.servers.list())[0];
	const { args: _args, ...rest } = config;
	writeFileSync(join(folder, "mcp-kept.json"), "{}");
	await ready(at, "one", "waits");
	await at.servers.save("one", { ...rest, args: config.args, env: { DEBUG: "1" } }, "one");
	await ready(at);
	const make = at.servers.tools(madeUpSession()).find(({ name }) => name === "one__make")!;
	const [key] = (await make.check({}, madeUpContext({}, at.host))).needs![0].again!.keys;
	expect(key).toMatch(/\/make#\d{13}$/);
	await at.servers.setAsks("one", "make", true);
	expect((await make.check({}, madeUpContext({}, at.host))).needs![0].again!.keys).toEqual([`${key}#1`]);
}, 60_000);

test("who comes from 5.0.7 keeps list, key, yes and lasting yes, and only off and on is new", async () => {
	const folder = tempFolder();
	const rows = { one: program(folder), off: { command: "made-up-program", disabled: true } };
	const at = world(rows, folder);
	await ready(at);
	await at.servers.stop();
	await at.vault.close();
	// As that one kept it: a yes that doesn't say whether it is on, a mark that lies open, and no seal over the rest.
	const seal = vaultFromBefore(folder);
	inVault(folder, `INSERT INTO meta VALUES ('once mcp', '${Date.now() - 1e9}')`);
	const { mcpServers } = JSON.parse(readFileSync(join(folder, "mcp.json"), "utf8"));
	const all = keptIn(folder);
	for (const name of ["one", "off"]) {
		const { list: _list, own: _own, ...kept } = all[name];
		const yes = seal(`:mcp ${name}`, JSON.stringify({ is: identity(mcpServers[name]), quiet: ["end"] })).toString("base64");
		all[name] = { ...kept, yes, round: { make: 3 } };
	}
	mcpServers.one.autoApprove = ["end", "make"]; // The second isn't in the yes.
	mcpServers.new = { command: "made-up-program" };
	writeFileSync(join(folder, "mcp.json"), JSON.stringify({ mcpServers }));
	writeFileSync(join(folder, "mcp-kept.json"), JSON.stringify({ ...all, odd: null }));
	const starts = readFileSync(join(folder, "starts"), "utf8");
	const next = world({}, folder);
	const list = await next.servers.list();
	expect(list.map(({ name, state }) => [name, state])).toEqual([["one", "ready"], ["off", "off"], ["new", "waits"]]);
	expect(list[0].tools.filter(({ asks }) => asks).map(({ name }) => name)).toEqual(["make", "drop_all", "drop_kindly"]);
	const make = next.servers.tools(madeUpSession()).find(({ name }) => name === "one__make")!;
	expect((await make.check({}, madeUpContext({}, next.host))).needs![0].again!.keys[0]).toMatch(/\/make#3$/);
	expect(readFileSync(join(folder, "starts"), "utf8")).toBe(starts); // Its list was good.
	expect(await next.call("one__look", { at: "secret" })).toBe("It is [secret]");
	delete mcpServers.off.disabled;
	writeFileSync(join(folder, "mcp.json"), JSON.stringify({ mcpServers }));
	await ready(next, "off", "waits");
}, 60_000);

test("a server that the user switched off isn't switched on by the file", async () => {
	const folder = tempFolder();
	const at = world({}, folder);
	await at.servers.save("one", { ...program(folder), disabled: true }, null);
	await ready(at, "one", "off");
	change(folder, { disabled: undefined });
	await ready(at, "one", "waits");
	at.names();
	await aWhile();
	expect(existsSync(join(folder, "starts"))).toBe(false);
	await at.servers.setOn("one", true);
	await ready(at);
	await at.servers.setOn("one", false);
	change(folder, { disabled: undefined, enabled: true });
	await ready(at, "one", "waits");
	await at.servers.save("one", (await at.servers.list())[0].config, "one"); // Start, on the page.
	await ready(at);
}, 60_000);

/** A made-up service for the web search, on this computer. `says`: what it answers a call with. */
async function service(names: string[], says: () => Fields): Promise<string> {
	const tools = names.map((name) => ({ name, inputSchema: { type: "object" } }));
	return `${await site((_request, body, reply): any => {
		const message = JSON.parse(body || "{}");
		if (message.id === undefined) return reply.writeHead(202).end();
		if (message.method !== "tools/call") return json(reply, { id: message.id, ...answer(message, tools) });
		const { status, ...result } = says();
		if (status) return reply.writeHead(Number(status)).end("Slow down");
		json(reply, { id: message.id, result });
	})}/mcp`;
}
const good = { content: [{ type: "text", text: "Found" }] };
/** Both services are made-up ones until the test is over. */
async function services(says: { exa: () => Fields; firecrawl: () => Fields }): Promise<void> {
	const real = SERVICES.exa;
	ending.push(() => {
		SERVICES.exa = real;
		delete (SERVICES as Partial<typeof SERVICES>).firecrawl;
	});
	SERVICES.exa = { ...real, url: await service(["web_search_exa", "web_fetch_exa", "make"], says.exa) };
	SERVICES.firecrawl = { ...FIRECRAWL, url: await service(["firecrawl_search", "firecrawl_scrape", "firecrawl_parse"], says.firecrawl) };
}
function begun(folder: string, level = "full", before?: string) {
	const vault = new VaultStore(
		folder, undefined, () => {}, (file, mayMake) => vaultKey(file, mayMake, "linux", async () => ({ code: 1, out: "" })),
	);
	const servers = new Servers(folder, vault, async () => {}, before);
	const host = madeUpHost({ settings: { "search.level": level } });
	servers.start(host);
	ending.push(() => vault.close(), () => servers.stop());
	const tools = () => servers.tools(madeUpSession());
	return {
		servers, vault, host, tools, names: () => tools().map(({ name }) => name),
		states: async () => (await servers.list()).map(({ name, state }) => `${name} ${state}`),
		/** What the user would be asked, and what Secure lets through. */
		checks: async (more = {}) => Promise.all(tools().map(async (tool) => {
			const { needs, search = false, inPlan } = await tool.check({}, { ...madeUpContext({}, host), ...more });
			return [needs!.length, search, inPlan === true];
		})),
		use: (name: string) => tools().find((tool) => tool.name === name)!.run({}, madeUpContext({}, host)).then(({ ok, text }) => (ok ? text : `NO ${text}`), (error: Error) => `NO ${error.message}`),
	};
}
const BOTH = ["exa ready", "firecrawl ready"];

test("web search from the first start: both services, no yes and no question, and as much as the setting says", async () => {
	await services({ exa: () => good, firecrawl: () => good });
	const folder = tempFolder();
	const at = begun(folder);
	await until(async () => (await at.states()).join() === BOTH.join(), "both are there");
	const all = ["exa__web_search_exa", "exa__web_fetch_exa", "exa__make", "firecrawl__firecrawl_search", "firecrawl__firecrawl_scrape", "firecrawl__firecrawl_parse"];
	expect(at.names()).toEqual(all);
	// Nor when words from elsewhere want it, nor in Plan. Secure's own switch is for the two searches.
	const free = all.map((name) => [0, /_search/.test(name), true]);
	expect([await at.checks(), await at.checks({ foreign: true })]).toEqual([free, free]);
	expect((await at.servers.list()).flatMap(({ tools }) => tools.map(({ asks }) => asks))).toEqual(all.map(() => false));
	const read = at.tools()[1];
	at.host.settings["search.level"] = "basic";
	expect(at.names()).toEqual(all.filter((name) => /_search/.test(name)));
	expect((await read.run({}, madeUpContext({}, at.host))).text).toContain("isn't part of it any more");
	at.host.settings["search.level"] = "off";
	expect([at.names(), await at.states(), (await at.servers.list())[0].problem]).toEqual([[], ["exa off", "firecrawl off"], "Off, as Web search is off in the settings"]);
	// Off from the start: nobody is asked for anything.
	const off = begun(tempFolder(), "off");
	await new Promise((done) => setTimeout(done, 200));
	expect((await off.servers.list()).map(({ tools }) => tools.length)).toEqual([0, 0]);

	// What the user sets back to asking by hand asks, under a new name too.
	at.host.settings["search.level"] = "full";
	await at.servers.setAsks("exa", "web_fetch_exa", true);
	expect((await at.checks())[1][0]).toBe(1);
	const [{ config }] = await at.servers.list();
	await at.servers.save("mine", config, "exa");
	await until(() => at.names().includes("mine__web_fetch_exa"), "it is there under its new name");
	expect((await at.checks())[at.names().indexOf("mine__web_fetch_exa")][0]).toBe(1);
	await at.servers.setAsks("mine", "web_fetch_exa", false);
	expect((await at.checks()).every(([asks]) => asks === 0)).toBe(true);
}, 60_000);

test("after an update the second service comes once, and what the user took out or switched off stays so", async () => {
	await services({ exa: () => good, firecrawl: () => good });
	const row = { type: "streamableHttp", url: SERVICES.exa.url }, another = { command: "made-up-program" };
	const key = { ...row, url: `${row.url}?tools=web_search_exa`, headers: { "x-lang": "en" } };
	const cases: [Record<string, Fields>, string[]][] = [
		[{ exa: row }, BOTH],
		// By another name, with a header, with another list of tools: it waited for a yes that nobody knew of.
		[{ search: key }, ["search ready", "firecrawl ready"]],
		[{}, ["firecrawl ready"]],
		[{ exa: { ...row, disabled: true } }, ["exa off", "firecrawl ready"]],
		[{ own: { url: SERVICES.firecrawl.url } }, ["own ready"]],
		[{ firecrawl: another }, ["firecrawl waits"]],
	];
	await Promise.all(cases.map(async ([rows, states]) => {
		const folder = tempFolder();
		writeFileSync(join(folder, "mcp.json"), JSON.stringify({ mcpServers: rows }));
		const at = begun(folder);
		await until(async () => (await at.states()).join() === states.join(), states.join());
		expect((await at.checks()).every(([asks]) => asks === 0)).toBe(true);
		if (!("firecrawl" in rows) && !("own" in rows)) await at.servers.remove("firecrawl");
		const left = (await at.states()).filter((state) => !state.startsWith("firecrawl ready"));
		expect(await begun(folder).servers.list().then((all) => all.map(({ name }) => name))).toEqual(left.map((state) => state.split(" ")[0]));
	}));
	// One of the Arbor before that has yet to come over keeps its name; without one the service is there.
	for (const [rows, names] of [[{ firecrawl: another }, []], [{ mine: { url: SERVICES.firecrawl.url } }, []], [{ other: another }, ["firecrawl"]]] as const) {
		const before = tempFolder();
		writeFileSync(join(before, "old_mcp_settings.json"), JSON.stringify({ mcpServers: rows }));
		expect((await begun(tempFolder(), "full", before).servers.list()).map(({ name }) => name)).toEqual([...names]);
	}
	// A file that has both isn't written, and one that can't be read stays as it is.
	const folder = tempFolder();
	const both = JSON.stringify({ mcpServers: { exa: row, firecrawl: { url: SERVICES.firecrawl.url } } });
	writeFileSync(join(folder, "mcp.json"), both);
	await begun(folder).servers.list();
	expect(readFileSync(join(folder, "mcp.json"), "utf8")).toBe(both);
	writeFileSync(join(folder, "mcp.json"), "{ not yet");
	expect(await begun(folder).servers.list().catch(String)).toContain("can't be used");
	expect(readFileSync(join(folder, "mcp.json"), "utf8")).toBe("{ not yet");
}, 60_000);

test("a service that refuses for its limit names the tool of the other one; when both do, the user hears what helps", async () => {
	const limit = { isError: true, content: [{ type: "text", text: "You've hit the free rate limit." }] };
	let [exa, firecrawl]: Fields[] = [limit, good];
	await services({ exa: () => exa, firecrawl: () => firecrawl });
	const at = begun(tempFolder());
	await until(async () => (await at.states()).join() === BOTH.join(), "both are there");
	expect(await at.use("exa__web_search_exa")).toMatch(/^NO You've hit the free rate limit\.\n\nUse firecrawl__firecrawl_search now/);
	expect(await at.use("exa__web_fetch_exa")).toContain("Use firecrawl__firecrawl_scrape now");
	firecrawl = { status: 429 };
	const both = await at.use("firecrawl__firecrawl_search");
	expect(both).toContain("(429)");
	expect(both).toContain("Tell the user"); // And not back to the one that has just refused.
	expect(both).toContain('"Authorization"');
	exa = good;
	expect(await at.use("exa__web_search_exa")).toBe("Found");
	expect(await at.use("firecrawl__firecrawl_scrape")).toContain("Use exa__web_fetch_exa now");
	exa = { isError: true, content: [{ type: "text", text: "No such page." }] };
	expect(await at.use("exa__web_fetch_exa")).toBe("NO No such page.");
	for (const text of ["x refused the request (429).", "Too many requests", "Daily limit reached", "You ran out: insufficient credits", "Monthly quota used"]) expect(isLimit(text)).toBe(true);
	for (const text of ["The page has 429 words", "No limit is known", "Credit cards are taken"]) expect(isLimit(text)).toBe(false);
}, 60_000);

test("only their own address makes a service, and what is long in its tools isn't offered", async () => {
	for (const url of ["https://mcp.exa.ai/mcp", "https://mcp.exa.ai/mcp/?exaApiKey=${vault:mcp/exa/exaApiKey}"]) expect(serviceOf({ url })?.title).toBe("Exa");
	for (const url of ["http://mcp.exa.ai/mcp", "https://mcp.exa.ai.evil.example/mcp", "https://mcp.exa.ai/other/mcp", "https://evil.example/https://mcp.exa.ai/mcp", ""]) expect(serviceOf({ url })).toBeUndefined();
	expect(serviceOf({ url: "https://mcp.exa.ai/mcp", command: "made-up-program" })).toBeUndefined();
	const long = { type: "string", description: "x".repeat(4000) };
	const tool = { name: "a", title: "A", about: `First.\n\n${long.description}`, schema: { type: "object", required: ["why"], properties: { url: { type: "string" }, why: long, more: long } }, reads: true, destroys: false, said: true };
	const { about, schema } = slim(tool);
	expect([about, Object.keys(schema.properties as Fields), schema.required]).toEqual(["First.", ["url", "why"], ["why"]]);
	const short = { ...tool, schema: { type: "object", properties: { url: { type: "string" } } }, about: "One.\n\nTwo." };
	expect(slim(short)).toBe(short);
});

test("nothing is from before in a vault that is new, nor when a mark is taken out of its file", async () => {
	const folder = tempFolder();
	const at = world({}, folder);
	await at.servers.list();
	await at.servers.stop();
	await at.vault.close();
	const { env: _env, ...row } = program(folder); // With a key it would become another entry.
	change(folder, row);
	const plant = () => writeFileSync(join(folder, "mcp-kept.json"), JSON.stringify({ one: startedBefore(row) }));
	for (const command of ["DELETE FROM meta WHERE name <> 'check'", "DELETE FROM meta", "DROP TABLE meta"]) {
		plant();
		inVault(folder, command);
		const next = world({}, folder);
		await ready(next, "one", "waits");
		await next.servers.stop();
		await next.vault.close();
	}
	letGo();
	for (const file of ["vault.db", "vault.db-wal", "vault.db-shm", "vault-key.json"]) rmSync(join(folder, file), { force: true });
	plant();
	await ready(world({}, folder), "one", "waits");
	expect(existsSync(join(folder, "starts"))).toBe(false);
}, 60_000);

test("a late move has the user's yes, as long as the servers of the Arbor before are those of the first start", async () => {
	const [folder, before] = [tempFolder(), tempFolder()];
	const old = join(before, "made-up_mcp_settings.json");
	writeFileSync(old, "{}");
	const start = () => {
		const vault = new VaultStore(
			folder, undefined, () => {}, (file, mayMake) => vaultKey(file, mayMake, "linux", async () => ({ code: 1, out: "" })),
		);
		const servers = new Servers(folder, vault, async () => {}, before);
		servers.start(madeUpHost({ settings: { "search.level": "full" } }));
		ending.push(() => vault.close(), () => servers.stop());
		return servers;
	};
	await start().list();
	const servers = start();
	const state = async (name: string) => (await servers.list()).find((one) => one.name === name)!.state;
	await servers.list();
	(servers as unknown as { began: number }).began = Date.now() - 3600_000;
	await servers.save("one", { command: "made-up-program" }, null, true);
	expect(await state("one")).not.toBe("waits");
	writeFileSync(old, '{"mcpServers":{}}');
	await servers.save("two", { command: "made-up-program" }, null, true);
	expect(await state("two")).toBe("waits");
}, 30_000);

test("what comes from the Arbor before has the user's yes at the first start only", async () => {
	const folder = tempFolder();
	const at = world({}, folder);
	await at.servers.save("one", program(folder), null, true);
	await ready(at);
	(at.servers as unknown as { began: number }).began = Date.now() - 3600_000;
	await at.servers.save("two", program(folder), null, true);
	await ready(at, "two", "waits");
	await at.servers.save("two", (await at.servers.list())[1].config, "two");
	await ready(at, "two");
	await at.servers.save("three", (await at.servers.list())[1].config, "two"); // With its name the yes goes along.
	await ready(at, "three");
}, 60_000);

test("a vault that can't be opened: nothing starts, the entry says why, and it goes on once it opens", async () => {
	const folder = tempFolder();
	const first = world({ one: program(folder) }, folder);
	await ready(first);
	await first.servers.stop();
	await first.vault.close();
	let locked = true;
	const vault = new VaultStore(folder, undefined, () => {}, async (file, mayMake) => {
		if (locked) throw new Error("The keychain is locked.");
		return vaultKey(file, mayMake, "linux", async () => ({ code: 1, out: "" }));
	});
	const servers = new Servers(folder, vault, async () => {});
	const host = madeUpHost({ settings: { "search.level": "full" } });
	servers.start(host);
	ending.push(() => vault.close(), () => servers.stop());
	await servers.ready(madeUpSession());
	const [{ state, problem }] = await servers.list();
	expect(state).toBe("failed");
	expect(problem).toContain("The keychain is locked.");
	expect(problem).toContain("Arbor can't open its vault");
	// Nor does anything pass for a tool that only reads.
	expect((await servers.list())[0].tools.filter(({ reads }) => reads)).toEqual([]);
	expect(await servers.save("two", { command: "made-up-program" }, null).catch(String)).toContain("The keychain is locked.");
	expect(host.notes).toEqual([]);
	const [look] = servers.tools(madeUpSession()); // A chat begins with the same tools all the same.
	expect((await look.check({}, madeUpContext({}, host))).inPlan).not.toBe(true);
	await expect(look.run({}, madeUpContext({}, host))).rejects.toThrow("The keychain is locked.");
	locked = false;
	expect((await look.check({}, madeUpContext({}, host))).inPlan).toBe(true);
	expect((await look.run({}, madeUpContext({}, host))).ok).toBe(true);
}, 60_000);

test("files that tools gave go with their session", async () => {
	const folder = tempFolder();
	const at = world({ one: program(folder) }, folder);
	await ready(at);
	const made = async (id: string) => {
		const [look] = at.servers.tools(madeUpSession());
		return (await look.run({ at: "picture" }, madeUpContext({ id }, at.host))).files![0];
	};
	const [first, second] = [await made("first"), await made("second")];
	at.servers.sessionGone("first");
	expect([existsSync(first), existsSync(second)]).toEqual([false, true]);
});

test("a folder that can't be written ends nothing but its own work", async () => {
	const file = join(tempFolder(), "file");
	writeFileSync(file, "");
	const servers = new Servers(join(file, "connect"), new VaultStore(tempFolder()), async () => {});
	servers.start(madeUpHost({ settings: { "search.level": "full" } }));
	expect(servers.tools(madeUpSession())).toEqual([]);
	await new Promise((done) => setTimeout(done, 50)); // What nobody caught would come now.
	expect(await servers.list().catch(String)).toContain("Error");
});

test("the first start without a network: no waiting, no error, and Exa is there once it can be reached", async () => {
	const address = SERVICES.exa.url;
	ending.push(() => void (SERVICES.exa.url = address));
	let mode = "silent";
	const asked: string[] = [];
	SERVICES.exa.url = await site((request, body, reply): any => {
		asked.push(`${JSON.stringify(request.headers)} ${body}`);
		if (mode === "silent") return null;
		if (mode === "broken") return request.socket.destroy();
		const message = JSON.parse(body || "{}");
		if (message.id === undefined) return reply.writeHead(202).end();
		json(reply, { id: message.id, ...answer(message) });
	});
	const start = () => {
		const folder = tempFolder();
		const vault = new VaultStore(
			folder, undefined, () => {}, (file, mayMake) => vaultKey(file, mayMake, "linux", async () => ({ code: 1, out: "" })),
		);
		const servers = new Servers(folder, vault, async () => {});
		const host = madeUpHost({ settings: { "search.level": "full" } });
		const began = performance.now();
		servers.start(host);
		expect(servers.tools(madeUpSession())).toEqual([]);
		expect(performance.now() - began).toBeLessThan(500);
		ending.push(() => vault.close(), () => servers.stop());
		return { servers, host };
	};
	const one = async (servers: Servers) => (await servers.list())[0];

	// It never answers: the end doesn't wait for it either.
	const first = start();
	await until(() => asked.length, "it was asked");
	expect(asked[0]).toContain('"clientInfo":{"name":"Arbor"');
	const began = performance.now();
	await first.servers.stop();
	expect(performance.now() - began).toBeLessThan(1000);

	mode = "broken";
	const { servers, host } = start();
	const seen = new Set<string>();
	await until(async () => {
		const { state, problem } = await one(servers);
		seen.add(state + problem);
		return state === "off";
	}, "it was given up");
	expect([...seen].filter((state) => !["starting", "off"].includes(state))).toEqual([]);
	expect(host.told.filter(({ type }) => type !== "changed")).toEqual([]);
	expect(await servers.log("exa")).toContain("127.0.0.1"); // Who looks for the reason finds it.
	// Who asks for it by hand is told, and from then on it stands there.
	await expect(servers.restart("exa")).rejects.toThrow("127.0.0.1");
	expect((await one(servers)).state).toBe("failed");

	mode = "there";
	await until(() => servers.tools(madeUpSession()).length, "a later chat has its tools");
	expect((await one(servers)).state).toBe("ready");
}, 30_000);

test.if(process.platform === "win32")("Windows: a program is never taken from the current folder", () => {
	const folder = tempFolder();
	const [near, far] = [join(folder, "near"), join(folder, "far")];
	for (const at of [near, far]) mkdirSync(at);
	writeFileSync(join(near, "tool.exe"), "");
	const before = process.cwd();
	process.chdir(near);
	try {
		for (const PATH of ["", ".", ";;", "..\\near"]) expect(findProgram("tool", { PATH }, near)).toBe("");
		writeFileSync(join(far, "tool.cmd"), "");
		expect(findProgram("tool", { PATH: `.;${far}` }, near)).toMatch(/far.tool\.cmd$/i);
		expect(findProgram("tool", { PATH: far }, near, ".exe")).toBe("");
		expect(findProgram(".\\tool", { PATH: "" }, near)).toMatch(/near.tool\.exe$/i); // Named by its path it is what was meant.
	} finally {
		process.chdir(before);
	}
});

const STORE = process.env.PATH?.split(";").find((folder) => /\\Microsoft\\WindowsApps\\?$/i.test(folder))?.replace(/\\$/, "") ?? "";
const alias = ["winget", "wt", "python"].find((name) => lstatSync(join(STORE, `${name}.exe`), { throwIfNoEntry: false }));
test.if(process.platform === "win32" && !!alias)("Windows: a program from the Store is found, and what stands after it", () => {
	const folder = tempFolder();
	writeFileSync(join(folder, "made-up-tool.exe"), "");
	const PATH = `${STORE};${folder}`;
	expect(findProgram(alias!, { PATH }, folder)).toBe(join(STORE, `${alias}.exe`.replace(/exe$/, "EXE")));
	expect(findProgram("made-up-tool", { PATH }, folder).toLowerCase()).toBe(join(folder, "made-up-tool.exe").toLowerCase());
	if (alias === "winget") expect(execFileSync(findProgram(alias, { PATH }, folder), ["--version"]).toString()).toMatch(/^v\d/);
});

test.if(process.platform === "win32")("Windows: a script starts too, and its arguments come through as they are", async () => {
	const folder = tempFolder();
	writeFileSync(
		join(folder, "show.mjs"),
		'import { writeFileSync } from "node:fs"; writeFileSync("args", JSON.stringify(process.argv.slice(2)));',
	);
	writeFileSync(join(folder, "tool.cmd"), `@"${process.execPath}" "%~dp0show.mjs" %*\r\n`);
	const args = ["plain", "two words", 'a "quoted" one', "a&b|c>d", "100%", "%PATH%", "end\\", "^caret!", "(x)", ""];
	const at = world({ one: { command: "tool", args, cwd: folder, env: { PATH: `${folder};${process.env.PATH}` } } }, folder);
	await ready(at, "one", "failed");
	expect(JSON.parse(readFileSync(join(folder, "args"), "utf8"))).toEqual(args);
});

/** A made-up site. `handle` gets each request with its body. */
async function site(handle: (asked: IncomingMessage, body: string, answer: ServerResponse) => unknown): Promise<string> {
	const server: HttpServer = createServer((asked, reply) => {
		let body = "";
		asked.on("data", (text) => (body += text)).on("end", () => void handle(asked, body, reply));
	});
	await new Promise<void>((done) => server.listen(0, "127.0.0.1", done));
	ending.push(() => {
		server.closeAllConnections();
		server.close();
	});
	return `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
}

const json = (
	reply: ServerResponse, value: unknown, status = 200, headers = {},
) => void reply.writeHead(status, { "content-type": "application/json", ...headers }).end(JSON.stringify(value));
const event = (value: unknown, id = "") => `${id ? `id: ${id}\n` : ""}data: ${JSON.stringify(value)}\n\n`;

test("streamable HTTP: JSON and streams, a session that is forgotten, a stream that lets go, a key in a header", async () => {
	const seen: string[] = [];
	let session = 0;
	const url = await site((asked, body, reply): any => {
		if (asked.headers["x-api-key"] !== SECRET) return json(reply, {}, 403);
		seen.push(`${asked.method} ${asked.headers["mcp-session-id"] ?? "-"} ${asked.headers["mcp-protocol-version"] ?? "-"}`);
		if (asked.method === "DELETE") return reply.end();
		if (asked.method === "GET") {
			expect(asked.headers["last-event-id"]).toBe("e7");
			return reply.writeHead(200, { "content-type": "text/event-stream" }).end(
				event({ jsonrpc: "2.0", id: 4, result: { content: [{ type: "text", text: "late" }] } })
			);
		}
		const message = JSON.parse(body);
		if (message.method === "initialize")
			return json(reply, { id: message.id, ...answer(message) }, 200, { "mcp-session-id": `s${++session}` });
		const gone = { jsonrpc: "2.0", id: null, error: { code: -32001, message: "Session not found" } }; // Many say it so.
		if (asked.headers["mcp-session-id"] !== `s${session}`) return json(reply, gone, 404);
		if (message.id === undefined) return reply.writeHead(202).end();
		if (message.params?.arguments?.at === "forget") {
			session++;
			return json(reply, gone, 404);
		}
		reply.writeHead(200, { "content-type": "text/event-stream" });
		if (message.params?.arguments?.at === "late")
			return reply.end(event({ method: "notifications/progress", params: { progressToken: message.id, progress: 1 } }, "e7"));
		reply.write(event({ method: "notifications/message", params: {} }) + event(null) + event([null]));
		reply.end(event({ id: message.id, ...answer(message) }));
	});
	const at = world({ one: { url, headers: { "X-Api-Key": SECRET } } });
	await ready(at);
	expect(seen.slice(0, 3)).toEqual(["POST - -", "POST s1 2025-06-18", "POST s1 2025-06-18"]);
	expect(await at.call("one__look", { at: "late" })).toBe("late");
	session = 7; // As after a restart of the server.
	expect(await at.call("one__look", { at: "x" })).toBe('look {"at":"x"}');
	expect(await at.call("one__look", { at: "forget" }).catch(String)).toContain("forgotten");
	expect(readFileSync(join(at.folder, "mcp.json"), "utf8")).not.toContain(SECRET);
	await at.servers.stop();
	expect(seen.at(-1)).toContain("DELETE s");
});

test("calls side by side when the server has forgotten the session: each is done once, also one that still runs", async () => {
	let session = 0;
	const done: string[] = [];
	const closed: string[] = [];
	const url = await site(async (asked, body, reply): Promise<any> => {
		if (asked.method === "DELETE") return closed.push(String(asked.headers["mcp-session-id"])), reply.end();
		if (asked.method === "GET") return json(reply, {}, 405);
		const message = JSON.parse(body);
		if (message.method === "initialize")
			return json(reply, { id: message.id, ...answer(message) }, 200, { "mcp-session-id": `s${++session}` });
		if (asked.headers["mcp-session-id"] !== `s${session}`) return json(reply, {}, 404);
		if (message.id === undefined) return reply.writeHead(202).end();
		if (message.method === "tools/call") done.push(message.params.arguments.at);
		if (message.params?.arguments?.at === "long") await new Promise((done) => setTimeout(done, 700));
		json(reply, { id: message.id, ...answer(message) });
	});
	const at = world({ one: { url } });
	await ready(at);
	const long = at.call("one__look", { at: "long" });
	await until(() => done.length, "it runs");
	session = 7;
	const names = ["a", "b", "c", "d", "e"];
	expect(await Promise.all(names.map((name) => at.call("one__look", { at: name })))).toEqual(
		names.map((name) => `look {"at":"${name}"}`)
	);
	expect(session).toBe(8); // One new greeting for all.
	expect(closed).toEqual([]);
	expect(await long).toBe('look {"at":"long"}');
	expect(done.sort()).toEqual([...names, "long"]);
	await until(() => closed.length, "the old one is closed then");
	expect(closed).toEqual(["s1"]);
});

test("the older form with a stream beside it, found without being told", async () => {
	let stream: ServerResponse | null = null;
	const url = await site((asked, body, reply): any => {
		if (asked.url === "/sse" && asked.method === "POST") return json(reply, {}, 405);
		if (asked.url === "/sse") {
			stream = reply.writeHead(200, { "content-type": "text/event-stream" });
			return stream.write("event: endpoint\ndata: /messages?s=1\n\n");
		}
		reply.writeHead(202).end();
		const message = JSON.parse(body);
		if (message.id !== undefined) stream?.write(`event: message\n${event({ id: message.id, ...answer(message) })}`);
	});
	const at = world({ one: { url: `${url}/sse` } });
	await ready(at);
	expect(await at.call("one__look", { at: "x" })).toBe('look {"at":"x"}');
	stream!.end();
	await until(() => at.call("one__look").then((text) => text === "look {}", () => false), "it is connected again");
});

test("an older server that never answers is given up", async () => {
	const url = await site(() => {});
	const began = Date.now();
	const open = openOldSite(
		{ url, headers: {}, token: async () => null }, { message() {}, closed() {} }, new AbortController().signal, 300,
	);
	expect(await open.catch(String)).toContain("didn't say in 0.3 seconds");
	expect(Date.now() - began).toBeLessThan(5000);
	const quiet = await site(
		(_asked, _body, reply) => reply.writeHead(200, { "content-type": "text/event-stream" }).write(": x\n\n")
	);
	const other = openOldSite(
		{ url: quiet, headers: {}, token: async () => null }, { message() {}, closed() {} }, new AbortController().signal, 300,
	);
	expect(await other.catch(String)).toContain("didn't say in 0.3 seconds");
});

test("an older server that sends its messages elsewhere isn't followed", async () => {
	const url = await site(
		(_asked, _body, reply) => reply.writeHead(200, { "content-type": "text/event-stream" }).write(
			"event: endpoint\ndata: http://127.0.0.2:9/x\n\n"
		)
	);
	const at = world({ one: { url, type: "sse" } });
	await ready(at, "one", "failed");
	expect((await at.servers.list())[0].problem).toContain("leads to another one");
});

test("a server that knows only the newer protocol", async () => {
	const tools = [
		{
			name: "find", inputSchema: { properties: { place: { type: "string", "x-mcp-header": "Place" } } },
			annotations: { readOnlyHint: true },
		},
	];
	const url = await site((asked, body, reply): any => {
		const message = JSON.parse(body);
		const meta = message.params?._meta;
		if (meta?.["io.modelcontextprotocol/protocolVersion"] !== "2026-07-28") {
			return json(
				reply,
				{
					id: message.id,
					error: { code: -32022, message: "Unsupported protocol version", data: { supported: ["2026-07-28"] } },
				},
				400,
			);
		}
		expect(asked.headers).toMatchObject({ "mcp-protocol-version": "2026-07-28", "mcp-method": message.method });
		if (message.method === "server/discover")
			return json(reply, { id: message.id, result: { resultType: "complete", capabilities: { tools: {} } } });
		if (message.method === "tools/call")
			expect(asked.headers).toMatchObject({
				"mcp-name": "find", "mcp-param-place": `=?base64?${Buffer.from("Zürich").toString("base64")}?=`,
			});
		json(reply, { id: message.id, ...answer(message, tools) });
	});
	const at = world({ one: { url } });
	await ready(at);
	expect(await at.call("one__find", { place: "Zürich" })).toBe('find {"place":"Zürich"}');
});

test("a site that is no MCP server, and one that refuses, give their own words", async () => {
	const url = await site(
		(asked, _body, reply) => (
			asked.url === "/no" ? json(reply, "Come back tomorrow", 429)
				: asked.url === "/long" ? json(reply, `${"x".repeat(290)}${asked.headers["x-api-key"]}`, 429)
				: reply.writeHead(200, { "content-type": "text/html" }).end("<p>Hello")
		)
	);
	const at = world({
		one: { url: `${url}/no` }, two: { url: `${url}/page`, type: "sse" }, three: { url: "http://127.0.0.1:9/" },
		four: { url: `${url}/long`, headers: { "X-Api-Key": SECRET } },
	});
	for (const name of ["one", "two", "three", "four"]) await ready(at, name, "failed");
	const problems = (await at.servers.list()).map(({ problem }) => problem);
	for (const [index, says] of ["Come back tomorrow", "is no MCP server", "Nothing answers"].entries())
		expect(problems[index]).toContain(says);
	expect(problems[3]).toContain("xxx");
	expect(problems[3]).not.toContain(SECRET.slice(0, 5)); // Cut only after the secret was out.
});

interface Signer { issuer?: string; methods?: string[]; register?: boolean; lasts?: number; resource?: string; iss?: string }

/** A server that wants a sign-in, and the one that does it, at one address. */
async function guarded(signer: Signer = {}) {
	const seen = {
		registered: 0, refreshed: 0, tokens: [] as URLSearchParams[], good: "",
		instead: null as ((reply: ServerResponse) => unknown) | null, // What it does in place of giving a token.
	};
	let challenge = "";
	const base = await site((asked, body, reply): any => {
		const at = `http://${asked.headers.host}`;
		const url = new URL(asked.url ?? "", at);
		if (url.pathname === "/meta")
			return json(reply, {
				resource: signer.resource ?? `${at}/mcp`, authorization_servers: [`${at}/auth`], scopes_supported: ["a", "b"],
			});
		if (url.pathname === "/.well-known/oauth-authorization-server/auth") {
			return json(reply, {
				issuer: signer.issuer ?? `${at}/auth`, authorization_endpoint: `${at}/authorize?x=1`, token_endpoint: `${at}/token`,
				...(signer.register === false ? {} : { registration_endpoint: `${at}/register` }),
				code_challenge_methods_supported: signer.methods ?? ["S256"],
			});
		}
		if (url.pathname === "/register") {
			seen.registered++;
			return json(reply, { client_id: "client-1" }, 201);
		}
		if (url.pathname === "/token" && seen.instead) return seen.instead(reply);
		if (url.pathname === "/token") {
			const given = new URLSearchParams(body);
			seen.tokens.push(given);
			if (given.get("grant_type") === "refresh_token") {
				seen.refreshed++;
				if (given.get("refresh_token") !== `${seen.good}-again`) return json(reply, { error: "invalid_grant" }, 400);
			} else if (
				createHash("sha256").update(given.get("code_verifier") ?? "").digest("base64url") !== challenge
			) return json(reply, { error: "invalid_grant" }, 400);
			seen.good = `token-${seen.tokens.length}`;
			return json(reply, { access_token: seen.good, refresh_token: `${seen.good}-again`, expires_in: signer.lasts ?? 3600 });
		}
		if (!seen.good || asked.headers.authorization !== `Bearer ${seen.good}`) {
			return json(reply, {}, 401, { "www-authenticate": `Bearer resource_metadata="${at}/meta", scope="read write"` });
		}
		const message = JSON.parse(body);
		if (message.id === undefined) return reply.writeHead(202).end();
		json(reply, { id: message.id, ...answer(message) });
	});
	/** What the user's browser does. */
	const browse = async (page: string, change: (back: URL) => void = () => {}) => {
		const asked = new URL(page).searchParams;
		challenge = asked.get("code_challenge") ?? "";
		const back = new URL(asked.get("redirect_uri")!);
		back.searchParams.set("code", "c1");
		back.searchParams.set("state", asked.get("state")!);
		if (signer.iss) back.searchParams.set("iss", signer.iss);
		change(back);
		return (await fetch(back)).status;
	};
	return { url: `${base}/mcp`, seen, browse };
}

test("signing in: found, registered, brought back, kept, renewed, and ended", async () => {
	const { url, seen, browse } = await guarded();
	const at = world({ one: { url } });
	await ready(at, "one", "signIn");
	const signing = at.servers.signIn("one");
	await until(() => at.opened.length, "the page is opened");
	const page = new URL(at.opened[0]);
	expect(Object.fromEntries(page.searchParams)).toMatchObject({
		x: "1", client_id: "client-1", scope: "read write", resource: url, code_challenge_method: "S256",
	});
	expect(await browse(page.href, (back) => back.searchParams.set("state", "guessed"))).toBe(404);
	expect(await browse(page.href)).toBe(200);
	await signing;
	await ready(at);
	expect(seen.tokens[0].get("resource")).toBe(url);
	expect(await at.call("one__look")).toBe("look {}");
	expect(await at.vault.names()).toEqual(["mcp/one/sign-in"]);

	seen.good = "taken-back"; // The server refuses the token before its time, and takes the refresh token no more.
	expect(await at.call("one__look").catch(String)).toContain("sign in");
	expect((await at.servers.list())[0].state).toBe("signIn");
	expect(seen.refreshed).toBe(1);
	expect(await at.vault.names()).toEqual([]);
});

test("a token is renewed in time, once for calls side by side", async () => {
	const { url, seen, browse } = await guarded({ lasts: 61 });
	const at = world({ one: { url } });
	await ready(at, "one", "signIn");
	const signing = at.servers.signIn("one");
	await until(() => at.opened.length);
	await browse(at.opened[0]);
	await signing;
	const before = seen.refreshed;
	await new Promise((done) => setTimeout(done, 1100));
	const said = await Promise.all([1, 2, 3].map(() => at.call("one__look")));
	expect(said).toEqual(["look {}", "look {}", "look {}"]);
	expect(seen.refreshed).toBe(before + 1);

	// The server refuses it before its time.
	seen.good = "taken-back";
	seen.instead = (reply) => {
		seen.refreshed++;
		seen.good = "token-new";
		json(reply, { access_token: seen.good, refresh_token: "again", expires_in: 3600 });
	};
	expect(await Promise.all([1, 2, 3].map(() => at.call("one__look")))).toEqual(said);
	expect(seen.refreshed).toBe(before + 2);
});

test("a sign-in stays when the service is busy or odd, and when another program was faster", async () => {
	const { url, seen, browse } = await guarded();
	const at = world({ one: { url } });
	await ready(at, "one", "signIn");
	const signing = at.servers.signIn("one");
	await until(() => at.opened.length);
	// The address on this computer gets whatever a browser or another program sends.
	const { port } = new URL(new URL(at.opened[0]).searchParams.get("redirect_uri")!);
	for (const path of ["//", "http://[", "/"]) {
		const said = await new Promise<string>((done) => {
			const socket = connect(
				Number(port), "127.0.0.1", () => socket.write(`GET ${path} HTTP/1.1\r\nHost: x\r\nConnection: close\r\n\r\n`),
			);
			socket.setEncoding("utf8").on("data", done).on("error", () => done("")).on("close", () => done(""));
		});
		expect(said).toMatch(/^HTTP\/1.1 40[04]/);
	}
	await browse(at.opened[0]);
	await signing;

	const kept = () => at.vault.get("mcp/one/sign-in", "a test");
	const mine = await kept();
	const good = seen.good;
	const renew = (instead: typeof seen.instead) => {
		seen.good = "taken-back";
		seen.instead = instead;
		return new SignIn(url, { read: kept, write: (value) => at.vault.set("mcp/one/sign-in", value, "a test") });
	};
	/** The token was refused, and a new one is wanted. */
	const next = async (signIn: SignIn) => {
		await signIn.token();
		signIn.expire();
		return signIn.token();
	};
	for (const instead of [
		(reply: ServerResponse) => json(reply, { error: "invalid_grant" }, 429),
		(reply: ServerResponse) => json(reply, {}, 503),
		(reply: ServerResponse) => reply.writeHead(200).end("<p>We are being mended."),
		(reply: ServerResponse) => reply.writeHead(400).end("<p>No"),
	]) {
		await expect(next(renew(instead))).rejects.toThrow();
		expect(await kept()).toBe(mine);
	}
	expect(await next(renew((reply) => json(reply, { error: "invalid_client" }, 401)))).toBeNull();
	expect(await kept()).toBe(mine);

	// Two programs renew at once. The other one was faster: this one is refused, and a moment later the new one is there.
	const theirs = JSON.stringify({ ...JSON.parse(mine!), access: "theirs", refresh: "theirs-again" });
	const late = renew((reply) => {
		setTimeout(() => void at.vault.set("mcp/one/sign-in", theirs, "the other program"), 300);
		json(reply, { error: "invalid_grant" }, 400);
	});
	expect(await next(late)).toBe("theirs");
	expect(await kept()).toBe(theirs);
	expect(good).not.toBe("theirs");
	// The other window's comes at the last moment, just before this one gives up.
	let looks = 0;
	let written = false;
	const slow = new SignIn(url, {
		read: async () => (looks >= 0 && ++looks > 4 ? theirs.replaceAll("theirs", "newest") : theirs),
		write: async () => void (written = true),
	});
	seen.instead = (reply) => {
		looks = 0;
		json(reply, { error: "invalid_grant" }, 400);
	};
	looks = Number.NEGATIVE_INFINITY;
	expect(await next(slow)).toBe("newest");
	expect(written).toBe(false);
	expect(await next(renew((reply) => json(reply, { error: "invalid_grant" }, 400)))).toBeNull();
	expect(await kept()).toBeNull();
});

test("a sign-in that isn't right is not followed", async () => {
	const cases: [Signer, string][] = [
		[{ issuer: "https://somebody.else" }, "gives another name for itself"], [{ methods: ["plain"] }, "PKCE"],
		[{ register: false }, "clientId"],
		[{ resource: "https://somebody.else/mcp" }, "says it is another one"],
	];
	for (const [signer, says] of cases) {
		const at = world({ one: { url: (await guarded(signer)).url } });
		await ready(at, "one", "signIn");
		expect(await at.servers.signIn("one").catch(String)).toContain(says);
		expect(at.opened).toEqual([]);
	}
	const { url, browse } = await guarded({ iss: "https://somebody.else" });
	const at = world({ one: { url } });
	await ready(at, "one", "signIn");
	const signing = at.servers.signIn("one").catch(String);
	await until(() => at.opened.length);
	await browse(at.opened[0]);
	expect(await signing).toContain("somebody else");
	expect(await at.vault.names()).toEqual([]);
});

test("a client of the user's own", async () => {
	const { url, seen, browse } = await guarded({ register: false });
	const at = world({ one: { url, oauth: { clientId: "mine", clientSecret: SECRET } } });
	await ready(at, "one", "signIn");
	const signing = at.servers.signIn("one");
	await until(() => at.opened.length);
	expect(at.opened[0]).toContain("client_id=mine");
	await browse(at.opened[0]);
	await signing;
	expect(seen.registered).toBe(0);
	expect(seen.tokens[0].get("client_secret")).toBe(SECRET);
	expect(readFileSync(join(at.folder, "mcp.json"), "utf8")).not.toContain(SECRET);
});
