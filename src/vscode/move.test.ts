import { SERVICES } from "../connect/mcp/search";
import { expect, test } from "bun:test";
import { existsSync, mkdirSync, readdirSync, readFileSync, rmdirSync, rmSync, statSync, symlinkSync, utimesSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { openArbor } from "../program";
import { tempFolder } from "../testing";
import { documentFolders, home, madeUpProgram, pause, until } from "./made-up.test";
import { moveOver } from "./move";
import { alone, copyWhole, replace } from "./moving";
import { conversation } from "./old";

delete (SERVICES as Partial<typeof SERVICES>).firecrawl; // It is real, and a new Arbor asks it for its tools.

type Files = Record<string, unknown>;
const write = (folder: string, files: Files) => {
	for (const [name, content] of Object.entries(files)) {
		if (content === undefined) continue;
		mkdirSync(dirname(join(folder, name)), { recursive: true });
		writeFileSync(join(folder, name), typeof content === "string" ? content : JSON.stringify(content));
	}
};
/** As if they had been written long ago: one that is broken and new may still be in the writing. */
const aged = (...folders: string[]) => {
	for (const folder of folders) for (const name of readdirSync(folder, { recursive: true, encoding: "utf8" })) utimesSync(join(folder, name), LONG_AGO, LONG_AGO);
};
const LONG_AGO = new Date(2026, 0, 2);
const hash = (folder: string) =>
	readdirSync(folder, { recursive: true, withFileTypes: true }).filter((one) => one.isFile())
		.map((one) => join(one.parentPath, one.name)).sort()
		.map((file) => [file, statSync(file).mtimeMs, readFileSync(file, "utf8")]);

function old(files: Files, stored: Files = {}, settings: Files = {}) {
	const [data, storage, documents] = [tempFolder(), tempFolder(), tempFolder()];
	write(join(data, "data"), files);
	write(storage, stored);
	const { made, program } = madeUpProgram();
	const folders = [documents];
	/** The folder above the old data. */
	const from: { old?: string } = { old: data };
	return {
		data, storage, documents, folders, from, made, program,
		move: (parts: Parameters<typeof moveOver>[0]["parts"] = program) =>
			moveOver({ data, ...from, storage, setting: (key) => settings[key], documents: async () => folders, parts }),
	};
}

const user = (text: string, ts = 1) =>
	({ role: "user", ts, content: [{ type: "text", text: `<user_input mode="act" date="2026-01-02">${text}</user_input>` }] });
const says = (text: string, ts = 2) => ({
	role: "assistant", ts, content: [{ type: "thinking", thinking: "Hm." }, { type: "text", text }],
	modelInfo: { id: "m-2", provider: "openai-compatible" },
	metrics: { inputTokens: 100, outputTokens: 7, cacheReadTokens: 60, cost: 0.5 },
});
const session = (id: string, messages: unknown[], more: Files = {}): Files => ({
	[`sessions/${id}/${id}.json`]: {
		session_id: id, started_at: "2026-01-02T03:04:05.000Z", provider: "openai-compatible", model: "m-1", cwd: "/work",
		prompt: "First line\nsecond", ...more,
	},
	[`sessions/${id}/${id}.messages.json`]: { messages },
});
const PROVIDERS = {
	lastUsedProvider: "openai-compatible",
	providers: {
		"openai-compatible": {
			settings: { provider: "openai-compatible", apiKey: "k1", model: "m-2", baseUrl: "http://192.168.0.9:1234/v1" },
		},
		bedrock: { settings: { headers: { a: "b" }, aws: { region: "eu-1", sessionToken: "k5" } } },
		anthropic: { settings: { apiKey: "k2", model: "claude" } },
		"some-host": { settings: { apiKey: "k3", baseUrl: "https://example.com/v1" } },
		strange: { settings: { apiKey: "k4" } },
	},
};

test("everything of the old Arbor comes along, once, and its files stay as they were", async () => {
	const it = old({
		"settings/providers.json": PROVIDERS,
		"settings/cline_mcp_settings.json": { mcpServers: {
			files: { type: "stdio", command: "npx", args: ["x"], autoApprove: ["read"], disabled: true },
			web: { type: "streamableHttp", url: "https://example.com/mcp" },
		} },
		"arbor/projects.json": {
			projects: [
				{ id: "bad" }, { id: "old2", name: "Lost", folder: "/gone" },
				{ id: "old1", name: "Shop", folder: "/shop", createdMs: 1 },
			],
			members: { a: "old1", lost: "gone", ex: "old2" },
		},
		"arbor/subtasks.json": { b: "a" },
		...session("a", [user("Hello"), says("Hi", 5)], { metadata: { title: "Greeting" } }),
		...session("b", [user("Look at it")]),
		"sessions/a/agent_7.messages.json": { sessionId: "a__agent_7", messages: [user("Count the files", 3), says("Nine", 4)] },
		...session("empty", []),
	}, {
		"fork/connectors/mine/connector.json": "{}", "fork/connectors/quick-checks/connector.json": "{}",
		"fork/connectors-data/mine/settings.json": '{"place":"here"}', "fork/example-tasks.json": { task: "ex" },
		"state/taskHistory.json": [
			{ id: "ex", ts: 9, task: "The example", cwdOnTaskInitialization: "/ex", apiProvider: "openai", modelId: "m-0" },
			{ id: "../up", ts: 1 },
		],
		"tasks/ex/api_conversation_history.json": [
			{
				role: "user",
				content: [
					{ type: "text", text: "<task>\nThe example\n</task>" }, { type: "text", text: "<environment_details>\nx" },
				],
			},
			{ role: "assistant", content: "Done" },
		],
	});
	const before = [hash(join(it.data, "data")), hash(it.storage)];
	const { moved, failed, left, notes, news } = await it.move();
	expect([moved, news]).toEqual([["4 providers", "1 project", "2 MCP servers", "1 connector", "4 sessions"], true]);
	expect(failed).toEqual([]);
	expect(left.map(({ what }) => what)).toEqual(["the headers of the provider bedrock", "the provider strange", "The project Lost"]);
	expect(left[2].why).toContain("Its folder /gone is gone.");
	expect(notes.join()).toContain(`The connectors are in ${join(it.data, "connectors")} now, and ${join(it.storage, "fork", "connectors")} is no longer read.`);
	expect(existsSync(join(it.data, "moving"))).toBe(false);
	expect(readdirSync(join(it.data, "connectors"))).toEqual(["mine"]);
	expect(readFileSync(join(it.data, "connect/connectors-data/mine/settings.json"), "utf8")).toBe('{"place":"here"}');

	const { made } = it;
	expect(made.providers.map(({ id, known, name, values }) => [id, known, name, values.url])).toEqual([
		["openai-compatible", "custom", "", "http://192.168.0.9:1234/v1"], ["bedrock", "bedrock", "", undefined],
		["anthropic", "anthropic", "", undefined],
		["some-host", "custom", "some-host", "https://example.com/v1"],
	]);
	expect(made.secrets).toEqual({
		"openai-compatible": { key: "k1" }, bedrock: { token: "k5" }, anthropic: { key: "k2" }, "some-host": { key: "k3" },
	});
	expect(JSON.stringify(made.providers)).not.toMatch(/k\d/);
	expect(made.providers[1].values).toEqual({ region: "eu-1" });
	expect(made.set).toEqual({ "models.default": "openai-compatible/m-2" });
	expect(made.projects).toEqual([{ id: "old1", name: "Shop", folder: "/shop" }]);
	expect(made.mcp).toEqual({
		files: { type: "stdio", command: "npx", args: ["x"], autoApprove: ["read"], disabled: true },
		web: { type: "streamableHttp", url: "https://example.com/mcp" },
	});
	const infos = Object.fromEntries(made.adopted.map(({ info }) => [info.id, info]));
	const model = { provider: "openai-compatible", model: "m-2" };
	expect(infos.a).toEqual({
		id: "a", title: "Greeting", folder: "/work", recorded: false, created: Date.parse("2026-01-02T03:04:05Z"), updated: 5,
		parent: null, project: "old1", model,
	});
	expect(infos.b).toMatchObject({ title: "First line", parent: "a", project: "old1", model: { model: "m-1" } });
	expect(infos.a__agent_7).toMatchObject({ title: "Count the files", parent: "a", project: "old1" });
	// Its project is gone with its folder.
	expect(infos.ex).toMatchObject(
		{ title: "The example", folder: "/ex", project: null, recorded: true,
			model: { provider: "openai-compatible", model: "m-0" } },
	);
	expect([infos.ex.created, infos.ex.updated]).toEqual([9, 9]);
	const example = made.adopted.find(({ info }) => info.id === "ex")!;
	expect(example.messages[0].message).toEqual({ role: "user", text: "The example", files: [] });

	expect([hash(join(it.data, "data")), hash(it.storage)]).toEqual(before);
	expect(await it.move()).toMatchObject({ moved: [], left: [], news: false });
	expect(made.adopted).toHaveLength(4);
});

test("the real program takes it all: every kind of provider, with what the old Arbor didn't ask for", async () => {
	const it = old({
		"settings/providers.json": {
			lastUsedProvider: "openai-compatible",
			providers: {
				...PROVIDERS.providers, "openai-native": { settings: { apiKey: "k6" } }, vertex: { settings: { model: "m" } },
				qwen: { settings: { apiKey: "k7" } }, ollama: { settings: { model: "m" } },
			},
		},
		"settings/cline_mcp_settings.json": { mcpServers: { files: { command: "none", disabled: true, autoApprove: ["read"] } } },
		...session("a", [user("Hello"), says("Hi")]),
	}, {}, { "media.ffmpegPath": "/bin/ffmpeg", "memory.enabled": false, "connectors.timeoutSeconds": 90 });
	write(it.documents, { "Cline/Rules/a.md": "First." });
	// The system's place for keys is not for tests.
	write(it.data, { "connect/vault-key.json": { in: "file", key: Buffer.alloc(32, 7).toString("base64") } });
	// The program makes its own list of MCP servers here, without one on the internet, as the old one is there.
	const files = (part: string) => join(import.meta.dirname, "..", part, "files");
	const arbor = await openArbor({ data: it.data, files, openLink: async () => {}, old: { folder: it.data } });
	try {
		const { failed, left } = await it.move(arbor);
		expect(failed).toEqual([]);
		expect(left.map(({ what, why }) => `${what}: ${why}`)).toEqual([
			"the headers of the provider bedrock: This Arbor sends no headers of your own.",
			"the provider strange: This Arbor doesn't know it, and it has no address.",
			'the provider vertex: "Project" is missing.',
		]);
		const { backend } = arbor;
		expect((await backend.providers()).map(({ id, known, values, secrets }) => [id, known, values, secrets])).toEqual([
			["openai-compatible", "custom", { url: "http://192.168.0.9:1234/v1", format: "OpenAI chat" }, ["key"]],
			["bedrock", "bedrock", { region: "eu-1" }, ["token"]],
			["anthropic", "anthropic", { url: "https://api.anthropic.com/v1" }, ["key"]],
			["some-host", "custom", { url: "https://example.com/v1", format: "OpenAI chat" }, ["key"]],
			["openai-native", "openai", { url: "https://api.openai.com/v1" }, ["key"]],
			["qwen", "qwen", { region: "ap-southeast-1" }, ["key"]],
			["ollama", "ollama", { url: "http://localhost:11434/v1" }, []],
		]);
		expect((await backend.settings()).values).toMatchObject({
			"models.default": "openai-compatible/m-2", "rules.own": "# a\n\nFirst.", "media.ffmpeg": "/bin/ffmpeg",
			"memory.on": false, "connectors.time": 90,
		});
		expect((await backend.sessions())[0].model).toEqual({ provider: "openai-compatible", model: "m-2" });
		expect((await arbor.mcp.list()).map(({ name, on }) => [name, on])).toEqual([["files", false]]);
	} finally {
		await arbor.close();
	}
});

for (const how of ["closed by everybody", "open, with what was written last beside it"]) {
	test(`the real program takes all from Cline's folder and changes no byte in it; its databases are ${how}`, async () => {
		const it = old({});
		const cline = tempFolder();
		it.from.old = cline;
		write(join(cline, "data"), {
			"settings/providers.json": PROVIDERS, ...session("a", [user("Hello"), says("Hi")]), "arbor/projects.json": {},
			"settings/cline_mcp_settings.json": { mcpServers: { exa: { command: "none", disabled: true, env: { KEY: "k9" } } } },
		});
		write(cline, { "skills/dates/SKILL.md": "Dates.", "rules/a.md": "First." });
		const { DatabaseSync } = await import("node:sqlite");
		const open = ["vault.db", "memory.db"].map((name) => new DatabaseSync(join(cline, "data/arbor", name)));
		for (const db of open) db.exec("PRAGMA journal_mode = WAL; PRAGMA user_version = 1; CREATE TABLE made_up (x)");
		if (how.startsWith("closed")) for (const db of open.splice(0)) db.close();
		const all = () =>
			readdirSync(cline, { recursive: true, withFileTypes: true }).filter((one) => one.isFile())
				.map((one) => join(one.parentPath, one.name)).sort()
				// Nobody else can read the one for its locks while it is open.
				.map((file) => [file, statSync(file).mtimeMs, file.endsWith("-shm") ? "" : readFileSync(file).toString("base64")]);
		const before = all();
		write(it.data, { "connect/vault-key.json": { in: "file", key: Buffer.alloc(32, 7).toString("base64") } });
		const files = (part: string) => join(import.meta.dirname, "..", part, "files");
		const given = { folder: cline, vaultKey: async () => "07".repeat(32) };
		const arbor = await openArbor({ data: it.data, files, openLink: async () => {}, old: given });
		try {
			expect((await it.move(arbor)).failed).toEqual([]);
			await arbor.vault.list();
			await arbor.memory.old().catch(() => {});
			expect((await arbor.mcp.list()).map(({ name, on }) => [name, on])).toEqual([["exa", false]]);
			expect(readFileSync(join(it.data, "connect/mcp.json"), "utf8")).not.toContain("k9");
			expect((await arbor.backend.sessions()).map(({ id }) => id)).toEqual(["a"]);
		} finally {
			await arbor.close();
			const after = all();
			for (const db of open) db.close();
			expect(after).toEqual(before);
		}
	});
}

test("what the user has here already is left alone", async () => {
	const it = old({
		"settings/providers.json": PROVIDERS,
		"arbor/projects.json": { projects: [{ id: "x", name: "Shop", folder: "/shop" }], members: { a: "x" } },
		"settings/cline_mcp_settings.json": { mcpServers: { files: { command: "old" } } }, ...session("a", [user("Hello")]),
	});
	it.made.providers.push({ id: "anthropic", name: "Mine", known: "anthropic", values: {}, secrets: ["key"] });
	it.made.projects.push({ id: "x", name: "My shop", folder: "/other" });
	it.made.mcp.files = "mine";
	await it.move();
	expect(it.made.secrets.anthropic).toBeUndefined();
	expect(it.made.projects).toEqual([{ id: "x", name: "My shop", folder: "/other" }]);
	expect(it.made.adopted[0].info.project).toBe("x");
	expect(it.made.mcp).toEqual({ files: "mine" });
});

test("connectors come from the folder the user had set, and one that is here already stays", async () => {
	const own = tempFolder();
	write(own, { "mine/connector.json": "old", "more/connector.json": "old" });
	const it = old({ "arbor/x": "" }, { "fork/connectors/other/connector.json": "{}" }, { "connectors.folder": ` ${own} ` });
	write(it.data, { "connectors/mine/connector.json": "new" });
	await it.move();
	const read = (name: string) => readFileSync(join(it.data, "connectors", name, "connector.json"), "utf8");
	expect([read("mine"), read("more")]).toEqual(["new", "old"]);
	expect(existsSync(join(it.data, "connectors/other"))).toBe(false);
});

test("of a repository with connectors only those come, without keys, packages and environments, and the message says so", async () => {
	const own = tempFolder();
	write(own, {
		"mail/connector.json": "{}", "mail/actions.mjs": "x", "mail/.env": "KEY=1", "mail/.env.local": "KEY=1", "mail/.env.example": "KEY=", "mail/.git": "x",
		"mail/lib/node_modules/big/index.js": "x", "mail/py/tools/pyvenv.cfg": "x", "mail/py/tools/lib/x.py": "x", "mail/py/run.py": "x",
		"plain/connector.json": "{}", "README.md": "Mine", ".env": "KEY=1", "node_modules/big/index.js": "x", ".venv/lib/x.py": "x", ".git/config": "x", "lib/x.mjs": "x",
	});
	const before = hash(own);
	const it = old({ "arbor/x": "" }, {}, { "connectors.folder": own });
	const { moved, left, notes } = await it.move();
	const to = join(it.data, "connectors");
	expect(moved).toEqual(["2 connectors"]);
	expect(hash(to).map(([file]) => String(file).slice(to.length + 1).replaceAll("\\", "/"))).toEqual(
		["mail/.env.example", "mail/actions.mjs", "mail/connector.json", "mail/py/run.py", "plain/connector.json"],
	);
	expect(left.map(({ what }) => what.split(" of ")[1])).toEqual(["the connector mail"]);
	for (const name of [".env", ".env.local", "node_modules", "tools"]) expect(left[0].what).toContain(name);
	expect(left[0].why).toMatch(/still in .*vault.*packages.*Python environment/);
	expect(notes).toEqual([`The connectors are in ${to} now, and ${own} is no longer read. Only its folders with a connector.json were copied.`]);
	expect(hash(own)).toEqual(before);
	expect((await it.move()).notes).toEqual([]);
});

test("what is behind a link is copied, and a link that leads nowhere or back stops nothing", async () => {
	const [from, elsewhere, to] = [tempFolder(), tempFolder(), join(tempFolder(), "to")];
	write(from, { "one/SKILL.md": "Hello", "two/x.md": "x" });
	write(elsewhere, { "shared.md": "Shared" });
	const link = (target: string, path: string) => symlinkSync(target, join(from, path), "junction");
	link(elsewhere, "one/more");
	link(join(from, "one"), "one/itself");
	// Two that lead to each other.
	link(join(from, "two"), "one/two");
	link(join(from, "one"), "two/one");
	link(join(elsewhere, "none"), "one/nothing");
	await copyWhole(from, to, join(to, "..", "half"));
	expect(readdirSync(to, { recursive: true, withFileTypes: true }).filter((one) => one.isSymbolicLink())).toEqual([]);
	expect(readFileSync(join(to, "one/more/shared.md"), "utf8")).toBe("Shared");
	expect(readFileSync(join(to, "one/two/x.md"), "utf8")).toBe("x");
	writeFileSync(join(to, "one/more/shared.md"), "Changed here");
	expect(readFileSync(join(elsewhere, "shared.md"), "utf8")).toBe("Shared");
});

test("broken files stop nothing", async () => {
	const it = old({
		"settings/providers.json": '{"providers": {', "settings/cline_mcp_settings.json": [1],
		"arbor/projects.json": "", "arbor/subtasks.json": "null",
		...session("good", [
			user("Hello"), null, 7, { role: "assistant" },
			{ role: "user", content: [null, { type: "tool_result", tool_use_id: "none" }] },
		]),
		"sessions/half/half.json": "{", "sessions/half/half.messages.json": { messages: [user("Still here")] },
		"sessions/bad/bad.messages.json": '{"messages": [{"ro', "sessions/file": "x",
	}, { "state/taskHistory.json": "no", "fork/example-tasks.json": "{" });
	aged(it.data, it.storage);
	const { moved, failed, left, news } = await it.move();
	expect([moved, failed, news]).toEqual([["2 sessions"], [], true]);
	expect(it.made.adopted.map(({ info }) => info.title).sort()).toEqual(["First line", "Still here"]);
	expect(left.map(({ what }) => what.replace(/ of .* \(/, " (")).sort()).toEqual([
		"The example", "The list of the oldest sessions", "The projects", "The providers", "The session (bad)",
		"the name and folder (half)",
	]);
	// They are as broken tomorrow: the move is at its end, and nobody hears of it again.
	const list = readFileSync(join(it.data, "moved.json"), "utf8");
	expect(JSON.parse(list).finished).toBe(true);
	expect(await it.move()).toMatchObject({ failed: [], left: [], news: false });
	expect(readFileSync(join(it.data, "moved.json"), "utf8")).toBe(list);
});

test("a broken file that is new may still be in the writing: it is tried again, then left behind once", async () => {
	const it = old({ ...session("a", [user("Hello")]), "sessions/cut/cut.messages.json": '{"messages": [{"ro' });
	const first = await it.move();
	expect([first.moved, first.failed.length, first.left]).toEqual([["1 session"], 1, []]);
	write(join(it.data, "data"), { "sessions/late/late.messages.json": '{"messages": [{"ro' });
	aged(join(it.data, "data/sessions/cut"));
	const second = await it.move();
	expect([second.failed.length, second.left.map(({ what }) => /\((\w+)\)/.exec(what)![1]), second.news]).toEqual([1, ["cut"], true]);
	write(join(it.data, "data"), { "sessions/late/late.messages.json": { messages: [user("Hello")] } });
	const third = await it.move();
	expect([third.moved, third.failed, third.left]).toEqual([["1 session"], [], []]);
	expect(it.made.adopted.map(({ info }) => info.id)).toEqual(["a", "late"]);
});

test("what can never come ends no move: a session whose name is no id, and a project whose folder is gone; a disk that is away is waited for", async () => {
	const odd = "a b";
	const away = process.platform === "win32" ? `${[..."ZYXWVUTSRQ"].find((letter) => !existsSync(`${letter}:/`))}:\\gone` : "/mnt/none/gone";
	const projects = [{ id: "lost", name: "Lost", folder: "/gone" }, { id: "away", name: "Away", folder: away }];
	const it = old({ ...session(odd, [user("Hello")]), ...session("a", [user("Hello")]), ...session("b", [user("Hello")]), "arbor/projects.json": { projects, members: { a: "lost", b: "away" } } });
	const { moved, failed, left } = await it.move();
	expect([moved, failed.map(({ what }) => what)]).toEqual([["2 sessions"], ["The project Away"]]);
	expect(left.map(({ why }) => why).join()).toContain(`"a b" can't be the id of a session here.`);
	expect(left.map(({ what }) => what)).toContain("The project Lost");
	expect(Object.fromEntries(it.made.adopted.map(({ info }) => [info.id, info.project]))).toEqual({ a: null, b: "away" });
	// A start that has nothing to do writes the list twice, at its beginning and its end, and not once for each session.
	const { backend } = it.program;
	let told = 0;
	it.program.adopt = async () => void told++;
	backend.saveProject = async (project) => (it.made.projects.push(project), project);
	const last = await it.move();
	expect([last.moved, last.failed, told]).toEqual([["1 project"], [], 0]);
	expect(JSON.parse(readFileSync(join(it.data, "moved.json"), "utf8")).finished).toBe(true);
});

test("the oldest chats have no times in them: their list says when they were begun and used", async () => {
	const id = "1767000000000_ab1";
	const it = old({ "sessions/x/x.messages.json": { messages: [{ role: "user", content: "Hello" }] } }, {
		"state/taskHistory.json": [{ id, ts: 1767000099000, task: "Old" }],
		[`tasks/${id}/api_conversation_history.json`]: [{ role: "user", content: "Old" }, { role: "assistant", content: "Yes" }],
	});
	await it.move();
	const [x, oldest] = ["x", id].map((name) => it.made.adopted.find(({ info }) => info.id === name)!);
	expect(oldest.info).toMatchObject({ created: 1767000000000, updated: 1767000099000 });
	expect(oldest.messages[1].at).toBe(1767000000000);
	expect(Date.now() - x.info.updated).toBeLessThan(60_000);
	expect(Number.isInteger(x.info.updated)).toBe(true);
});

test("the browser's profile comes along whole or not at all", async () => {
	const profile = {
		"arbor-browser/Local State": "key", "arbor-browser/Default/Network/Cookies": "signed in",
		"arbor-browser/Default/Cache/x": "big",
		"arbor-browser/Default/Service Worker/CacheStorage/x": "big", "arbor-browser/Default/Service Worker/Database/x": "kept",
		"arbor-browser/DevToolsActivePort": "1", "arbor-browser/GrShaderCache/x": "big",
	};
	const files = (data: string) => {
		const folder = join(data, "extras/browser");
		if (!existsSync(folder)) return [];
		return readdirSync(folder, { recursive: true, withFileTypes: true }).filter((one) => one.isFile())
			.map((one) => join(one.parentPath, one.name).slice(folder.length + 1).replaceAll("\\", "/")).sort();
	};
	const it = old({}, profile);
	mkdirSync(join(it.data, "data"));
	await it.move();
	const wanted = ["Default/Network/Cookies", "Default/Service Worker/Database/x", "Local State"];
	expect(files(it.data)).toEqual(wanted.map((file) => `profile/${file}`));

	const used = old({ "arbor/x": "" }, profile);
	write(used.data, { "extras/browser/profile/Local State": "new", "extras/browser/profile.half/x": "" });
	const late = await used.move();
	expect([late.failed, late.left.map(({ what }) => what)]).toEqual([[], ["the sign-ins of the old browser pane"]]);
	expect(late.left[0].why).toContain(join(used.storage, "arbor-browser"));
	expect(readFileSync(join(used.data, "extras/browser/profile/Local State"), "utf8")).toBe("new");

	const runs = old({ "arbor/x": "" }, { ...profile, "arbor-browser/lockfile": "" });
	expect((await runs.move()).failed[0].why).toContain("still open");
	expect(files(runs.data)).toEqual([]);
	// The old browser is closed, and the new pane is used before the next start.
	rmSync(join(runs.storage, "arbor-browser/lockfile"));
	write(runs.data, { "extras/browser/profile/Local State": "new" });
	const then = await runs.move();
	expect([then.failed, then.left.length, then.news]).toEqual([[], 1, true]);

	// It is used while the old one is copied.
	const both = old({ "arbor/x": "" }, { ...profile, ...Object.fromEntries([...Array(200).keys()].map((n) => [`arbor-browser/Default/${n}`, "x"])) });
	let over = false;
	const going = both.move().finally(() => (over = true));
	while (!over && !existsSync(join(both.data, "moved.half/browser/Default"))) await pause(0);
	write(both.data, { "extras/browser/profile/Local State": "new" });
	const said = await going;
	expect([said.failed, said.left.length, files(both.data)]).toEqual([[], 1, ["profile/Local State"]]);
});

test("nothing old, nothing said", async () => {
	const it = old({});
	expect((await it.move()).news).toBe(false);
	const none = old({}, { "fork/connectors/mine/connector.json": "{}" });
	none.from.old = undefined;
	expect((await none.move()).news).toBe(false);
	expect(readdirSync(none.data)).toEqual([]);
});

test("of two windows at once one moves; one that broke off is done again", async () => {
	const it = old(session("a", [user("Hello")]));
	const said = await Promise.all([it.move(), it.move()]);
	expect(said.map(({ busy }) => busy).sort()).toEqual([false, true]);
	expect(it.made.adopted).toHaveLength(1);

	const lock = (content: string) => {
		const again = old(session("a", [user("Hello")]));
		writeFileSync(join(again.data, "moving"), content);
		return again;
	};
	expect((await lock(String(process.ppid)).move()).busy).toBe(true);
	expect((await lock(`${process.ppid} x`).move()).busy).toBe(true);
	expect((await lock("").move()).busy).toBe(true);
	const crashed = lock("2147483646");
	await Promise.all([crashed.move(), crashed.move(), crashed.move()]);
	expect(crashed.made.adopted).toHaveLength(1);
});

test("a lock counts as long as its window shows that it lives, and a busy one gets more than some seconds", async () => {
	const signs = { beat: 20, silent: 150 };
	/** The lock of a window whose last sign was so long ago, in ms. The number is that of a program that lives. */
	const locked = (age: number) => {
		const folder = tempFolder();
		const lock = join(folder, "moving");
		const sign = (ago = 0) => utimesSync(lock, new Date(Date.now() - ago), new Date(Date.now() - ago));
		writeFileSync(lock, String(process.ppid));
		sign(age);
		return { folder, lock, sign };
	};
	const work = async () => "moved";
	// Its number was given to another program: nothing is heard of it, and in the end it is taken.
	const silent = locked(1e6);
	expect(await alone(silent.folder, work, signs)).toBe("moved");
	expect(existsSync(silent.lock)).toBe(false);
	// It was only busy, and its next sign comes while the other one waits.
	const busy = locked(1e6);
	const going = alone(busy.folder, work, signs);
	await pause(60);
	busy.sign();
	expect(await going).toBeNull();
	expect(readFileSync(busy.lock, "utf8")).toBe(String(process.ppid));
	// As it is set for the user: ten seconds without a sign are nothing yet.
	expect(await alone(locked(10_000).folder, work)).toBeNull();

	// One that moves gives signs by itself.
	const folder = tempFolder();
	const lock = join(folder, "moving");
	await alone(folder, async () => {
		utimesSync(lock, LONG_AGO, LONG_AGO);
		await pause(200);
		expect(Date.now() - statSync(lock).mtimeMs).toBeLessThan(1000);
		expect(await alone(folder, work, signs)).toBeNull();
	}, signs);
	expect(existsSync(lock)).toBe(false);
	// Taken for gone all the same, it leaves the lock to the one that has it now.
	let end = () => {};
	const first = alone(folder, () => new Promise<void>((done) => (end = done)), { beat: 1e6, silent: 1e6 });
	await until(() => existsSync(lock) && readFileSync(lock, "utf8"));
	utimesSync(lock, LONG_AGO, LONG_AGO);
	await alone(folder, async () => {
		end();
		await first;
		expect(existsSync(lock)).toBe(true);
	}, signs);
	expect(readdirSync(folder)).toEqual([]);
});

test("a window that waited for the lock finds the move done", async () => {
	const it = old(session("a", [user("Hello")]));
	// Taking over an old lock takes a moment. The other window finishes in it.
	writeFileSync(join(it.data, "moving"), "2147483646");
	const going = it.move();
	await pause(100);
	write(it.data, { "moved.json": { finished: true } });
	await going;
	expect(it.made.adopted).toEqual([]);
});

test("what failed is tried again, and only that: what the user deleted meanwhile stays away", async () => {
	const it = old({
		"settings/providers.json": PROVIDERS, ...session("a", [user("Hello")]), ...session("b", [user("Hello")]),
		"arbor/projects.json": { projects: [{ id: "x", name: "Shop", folder: "/shop" }], members: { a: "x" } },
	});
	it.made.locked = true;
	await it.move();
	expect(it.made.providers).toEqual([]);
	expect(it.made.adopted).toHaveLength(2);
	// The user deletes a session and the project.
	it.made.adopted.splice(0);
	it.made.projects.splice(0);
	it.made.locked = false;
	await it.move();
	expect(it.made.providers.map(({ id }) => id)).toContain("anthropic");
	expect([it.made.adopted, it.made.projects]).toEqual([[], []]);
	it.made.providers.splice(0);
	await it.move();
	expect(it.made.providers).toEqual([]);
});

test("while this Arbor's own projects or providers can't be read, the sessions wait for them and come later with both", async () => {
	const it = old({
		"settings/providers.json": PROVIDERS, ...session("a", [user("Hello")]),
		"arbor/projects.json": { projects: [{ id: "x", name: "Shop", folder: "/shop" }], members: { a: "x" } },
	});
	const { projects, providers } = it.program.backend;
	const fails = async () => Promise.reject(new Error("Arbor can't read it"));
	Object.assign(it.program.backend, { projects: fails });
	expect((await it.move()).failed.map(({ what }) => what)).toEqual(["The projects", "The sessions"]);
	Object.assign(it.program.backend, { projects, providers: fails });
	expect((await it.move()).failed.map(({ what }) => what)).toContain("The sessions");
	expect(it.made.adopted).toEqual([]);
	Object.assign(it.program.backend, { providers });
	expect((await it.move()).failed).toEqual([]);
	expect(it.made.adopted.map(({ info }) => [info.id, info.project])).toEqual([["a", "x"]]);
});

test("where the list can't be written, nothing is begun", async () => {
	const it = old(session("a", [user("Hello")]));
	mkdirSync(join(it.data, "moved.json.arbor-new"));
	await it.move().catch(() => {});
	expect(it.made.adopted).toEqual([]);
	rmdirSync(join(it.data, "moved.json.arbor-new"));
	await it.move();
	expect(it.made.adopted).toHaveLength(1);
});

test("a file that can't be read just now is not one that isn't there", async () => {
	// A folder in its place can't be read either.
	const it = old({
		...session("a", [user("Hello")]), "settings/providers.json/x": "",
		...session("b", [user("Hello")]), "sessions/b/b.messages.json": undefined, "sessions/b/b.messages.json/x": "",
	});
	const first = await it.move();
	expect(it.made.adopted).toEqual([]);
	expect(JSON.stringify(first)).toContain("The providers");
	rmSync(join(it.data, "data/settings/providers.json"), { recursive: true });
	write(join(it.data, "data"), { "settings/providers.json": PROVIDERS });
	const second = await it.move();
	expect(it.made.adopted.map(({ info }) => info.id)).toEqual(["a"]);
	expect(JSON.stringify(second)).toContain("(b)");
	rmSync(join(it.data, "data/sessions/b/b.messages.json"), { recursive: true });
	write(join(it.data, "data"), { "sessions/b/b.messages.json": { messages: [user("Hello")] } });
	await it.move();
	expect(it.made.adopted.map(({ info }) => info.id)).toEqual(["a", "b"]);
});

test("a chat with messages that give nothing is named, one that never had any is not", async () => {
	const it = old({ ...session("odd", [{ strange: 1 }]), ...session("empty", []) });
	const result = JSON.stringify(await it.move());
	expect(result).toContain("(odd)");
	expect(result).not.toContain("(empty)");
});

test("a second try takes the pictures it has", async () => {
	const seen = [user("See"), { role: "user", content: [{ type: "image", data: "AAAA", mediaType: "image/png" }] }];
	const it = old({ ...session("a", seen), ...session("b", seen) });
	const { adopt } = it.program;
	const files: string[] = [];
	it.program.backend.keepFile = async (name) => {
		files.push(join(it.data, `${files.length}-${name}`));
		writeFileSync(files.at(-1)!, "");
		return files.at(-1)!;
	};
	it.program.adopt = async (past) => {
		if (past.info.id === "b") throw new Error("The disk is full.");
		return adopt(past);
	};
	await it.move();
	const kept = files.length;
	it.program.adopt = adopt;
	await it.move();
	expect(it.made.adopted.map(({ info }) => info.id)).toEqual(["a", "b"]);
	expect([kept, files.length]).toEqual([2, 2]);
});

test("a connector is there whole or not at all, also when a crash cuts the copying off", async () => {
	const all = Object.fromEntries([...Array(300).keys()].map((at) => [`fork/connectors/mine/${at}.json`, "whole"]));
	const it = old({ "arbor/x": "" }, { "fork/connectors/mine/connector.json": "{}", ...all });
	// This is how far an earlier one came.
	write(it.data, { "moved.half/one/0.json": "wh" });
	const to = join(it.data, "connectors/mine");
	const seen = new Set<number>();
	let going = true;
	const move = it.move().finally(() => (going = false));
	while (going) {
		if (existsSync(to)) seen.add(readdirSync(to).length);
		await pause(0);
	}
	await move;
	expect([...seen, readdirSync(to).length].filter((many) => many !== 301)).toEqual([]);
	expect(readFileSync(join(to, "0.json"), "utf8")).toBe("whole");
	expect(existsSync(join(it.data, "moved.half"))).toBe(false);
});

test("a file that another program holds for a moment is replaced all the same", async () => {
	const folder = tempFolder();
	// A folder in its place refuses it too.
	write(folder, { "a.new": "new", "a/x": "" });
	const going = replace(join(folder, "a.new"), join(folder, "a"));
	await pause(80);
	rmSync(join(folder, "a"), { recursive: true });
	await going;
	expect(readFileSync(join(folder, "a"), "utf8")).toBe("new");
	await expect(replace(join(folder, "none"), join(folder, "b"))).rejects.toThrow("ENOENT");
});

test("a setting of a part that could not be opened waits for it", async () => {
	const it = old({ "arbor/x": "" }, {}, { "media.ffmpegPath": "/bin/ffmpeg" });
	const { settings } = it.program.backend;
	it.program.backend.settings = async () => ({ table: [], values: {} });
	expect((await it.move()).failed).toHaveLength(1);
	it.program.backend.settings = settings;
	await it.move();
	expect(it.made.set).toEqual({ "media.ffmpeg": "/bin/ffmpeg" });
});

test("the rules for every project become one text; what was off or only for some files is named", async () => {
	const it = old({ "arbor/x": "" });
	const { data, documents, made } = it;
	const more = join(documents, "..", "Moved");
	write(join(documents, "Cline/Rules"), {
		"b.txt": "Second.\n", "a.md": "\uFEFF---\ndescription: x\n---\nFirst.\r\nMore.\n---\nEnd.",
		"on.markdown": "Third.\n---\ndisabled: true\n---\nStill.",
		"off.md": "Never.", "off too.md": "---\r\ndisabled: true\r\n---\r\nNever.", "empty.md": "---\na: b\n---\n",
		"some.md": '---\npaths:\n  - "src/**"\n---\nOnly there.', "picture.png": "x", "below/deep.md": "Never read.",
	});
	write(more, { "Cline/Rules/same.md": "Second.", "Cline/Rules/more.md": "Fourth." });
	write(data, {
		"rules/own.md": "Zero.",
		"data/globalState.json": {
			globalClineRulesToggles: {
				[join(documents, "Cline/Rules/off.md")]: false, [join(documents, "Cline/Rules/on.markdown")]: true,
			},
		},
	});
	write(home, { ".agents/AGENTS.md": "Shared." });
	it.folders.push(more, documents);
	const { moved, failed, left } = await it.move();
	rmSync(join(home, ".agents"), { recursive: true });
	rmSync(more, { recursive: true });
	expect(made.set["rules.own"]).toBe([
		"# own\n\nZero.", "# a\n\nFirst.\r\nMore.\n---\nEnd.", "# b\n\nSecond.",
		"# on\n\nThird.\n---\ndisabled: true\n---\nStill.", "# more\n\nFourth.",
	].join("\n\n"));
	expect([moved, failed]).toEqual([["5 rules"], []]);
	expect(left.map(({ what, why }) => `${what}: ${why.split(".")[0]}`)).toEqual([
		'the rule "off too": It was off', 'the rule "off": It was off',
		'the rule "some": It was only for certain files, and your rules here are for all of them',
		`the rules in .agents: Other programs read ${join(home, ".agents").split(".")[0]}`,
	]);
	expect(readFileSync(join(documents, "Cline/Rules/off.md"), "utf8")).toBe("Never.");

	// What the user takes out of them stays out.
	made.set["rules.own"] = "";
	expect((await it.move()).left).toEqual([]);
	expect(made.set["rules.own"]).toBe("");
});

test("workflows and hooks are named with their folder", async () => {
	const it = old({ "arbor/x": "" });
	write(it.documents, { "Cline/Workflows/release.md": "x", "Cline/Hooks/PreToolUse": "x", "Cline/Rules/x.png": "" });
	write(it.data, { "tasks/example/more.md": "---\na: b\n---\nMade by a session" });
	write(it.data, { "workflows/build.md": "x", "tasks/shop/count.md": "---\ntitle: Count\n---\nCount them", "tasks/example/GUIDE.md": "This Arbor's own" });
	const skill = (folder: string, name: string) => `In Arbor a skill does the same now. The old ones are in ${folder}: ${name}.`;
	expect((await it.move()).left).toEqual([
		{ what: "the workflows", why: skill(join(it.data, "workflows"), "build.md") },
		{ what: "the workflows", why: skill(join(it.documents, "Cline", "Workflows"), "release.md") },
		{
			what: "the hooks",
			why: "Arbor has hooks of another form now: see the guide on hooks. "
				+ `The old ones are in ${join(it.documents, "Cline", "Hooks")}: PreToolUse.`,
		},
		{ what: "the tasks", why: `This Arbor has no list of tasks. The old ones are in ${join(it.data, "tasks")}: shop/count.md.` },
	]);
});

test("the documents are where the system says too, but in a made-up home nothing outside of it is asked for", async () => {
	const env = { OneDrive: "/one", OneDriveCommercial: "/work" };
	const asked: string[] = [];
	const ask = async () => (asked.push("system"), "/moved");
	const usual = ["/me", join("/me", "Documents")];
	expect(await documentFolders("/me", "/me", env, ask)).toEqual(
		[...usual, join("/one", "Documents"), join("/work", "Documents"), "/moved"],
	);
	expect(await documentFolders("/me", "/me", {}, () => Promise.reject(new Error("No answer.")))).toEqual(usual);
	expect(await documentFolders("/me", "/other", env, ask)).toEqual(usual);
	expect(asked).toEqual(["system"]);
});

test("rules the user has here already stay, and those that can't be read yet are tried again", async () => {
	const mine = old({ "arbor/x": "" });
	write(mine.documents, { "Cline/Rules/a.md": "Old." });
	mine.made.set["rules.own"] = "Mine.";
	expect((await mine.move()).left.map(({ what }) => what)).toEqual(["the old rules for every project"]);
	expect(mine.made.set["rules.own"]).toBe("Mine.");

	// A folder in place of the file can't be read. Then nobody knows which rules were off.
	const it = old({ "globalState.json/x": "" });
	write(it.documents, { "Cline/Rules/a.md": "Old." });
	expect((await it.move()).failed.map(({ what }) => what)).toEqual(["The rules for every project"]);
	expect(it.made.set).toEqual({});
	rmSync(join(it.data, "data/globalState.json"), { recursive: true });
	await it.move();
	expect(it.made.set["rules.own"]).toBe("# a\n\nOld.");
});

test("all of it comes from Cline's folder when the old Arbor had none of its own, and that one is only read", async () => {
	const it = old({}, {}, {});
	const cline = tempFolder();
	it.from.old = cline;
	write(cline, {
		"data/settings/providers.json": PROVIDERS, "rules/a.md": "First.", "workflows/build.md": "x", "hooks/PreToolUse": "x",
		"data/settings/cline_mcp_settings.json": { mcpServers: { files: { command: "x" } } },
		"skills/dates/SKILL.md": "Dates.", "skills/dates/more/months.md": "x",
		"skills/mine/SKILL.md": "Old.", "skills/note.txt": "x",
	});
	write(join(cline, "data"), session("a", [user("Hello"), says("Hi")]));
	write(it.data, { "skills/mine/SKILL.md": "New." });
	const before = hash(cline);
	it.program.adopt = async () => {
		throw new Error("Not now.");
	};
	const { moved, left } = await it.move();
	expect(moved).toEqual(["4 providers", "1 rule", "1 skill", "1 MCP server"]);
	expect(left.map(({ what }) => what)).toContain("the workflows");
	expect(it.made.set["rules.own"]).toBe("# a\n\nFirst.");
	const skill = (name: string) => readFileSync(join(it.data, "skills", name), "utf8");
	expect([skill("dates/SKILL.md"), skill("dates/more/months.md"), skill("mine/SKILL.md")]).toEqual(["Dates.", "x", "New."]);

	// Now a folder comes into being that would have counted before. The user deleted a skill.
	it.from.old = it.data;
	write(join(it.data, "data"), session("other", [user("Hello")]));
	rmSync(join(it.data, "skills/dates"), { recursive: true });
	it.program.adopt = async (past) => void it.made.adopted.push(past);
	await it.move();
	expect(it.made.adopted.map(({ info }) => info.id)).toEqual(["a"]);
	expect(existsSync(join(it.data, "skills/dates"))).toBe(false);
	expect(hash(cline)).toEqual(before);
	expect(readdirSync(cline).sort()).toEqual(["data", "hooks", "rules", "skills", "workflows"]);
});

/** The old database of schedules, with the columns that count here: what isn't given is null. */
async function scheduled(data: string, rows: Record<string, string | number>[]) {
	const { DatabaseSync } = await import("node:sqlite");
	mkdirSync(join(data, "data/db"), { recursive: true });
	const db = new DatabaseSync(join(data, "data/db/cron.db"));
	db.exec(`PRAGMA journal_mode = WAL; CREATE TABLE cron_specs (
		spec_id TEXT, source_path TEXT, title TEXT, prompt TEXT, enabled INTEGER DEFAULT 1, removed INTEGER DEFAULT 0,
		trigger_kind TEXT DEFAULT 'schedule', schedule_expr TEXT, event_type TEXT, last_run_at TEXT, next_run_at TEXT, workspace_root TEXT,
		model_id TEXT, provider_id TEXT, system_prompt TEXT, timezone TEXT, mode TEXT)`);
	// Not by `prepare`: Bun keeps the file open for that until it cleans up, and takes the ones beside it away in the middle of a test.
	const word = (value: string | number) => (typeof value === "string" ? `'${value.replaceAll("'", "''")}'` : value);
	for (const row of rows) db.exec(`INSERT INTO cron_specs (${Object.keys(row)}) VALUES (${Object.values(row).map(word)})`);
	db.close();
}
const WORK = resolve("/work");

test("the old schedules come over switched off, once, and what can't come is named with its reason", async () => {
	const it = old({ "settings/providers.json": PROVIDERS });
	write(it.data, {
		"cron/daily.cron.md": `---\r\ntitle: "Morning round"\r\nschedule: "0 9 * * *"\r\nworkspaceRoot: ${WORK}\r\n---\r\nLook at the builds.\r\nThen write to me.\r\n`,
		"cron/off.cron.md": `---\nenabled: false\nschedule: 0 10 * * 1\nworkspaceRoot: "${WORK}"\n---\nTidy up`,
		"cron/deep/paused.cron.md": "---\nschedule: 0 11 * * *\n---\nPaused elsewhere",
		"cron/deep/push.event.md": "---\nevent: github.push\n---\nReview it", "cron/mail.event.md": "---\non: mail\n---\nRead it",
		"cron/broken.cron.md": "no head at all", "cron/nowhere.cron.md": "---\nschedule: 0 1 * * *\n---\nHello",
		"cron/odd.cron.md": `---\nschedule: "@daily"\nworkspaceRoot: ${WORK}\n---\nHello`,
		"cron/silent.cron.md": `---\nschedule: 0 1 * * *\nworkspaceRoot: ${WORK}\n---\n`,
		"cron/reports/r.cron.md": "---\nschedule: 0 1 * * *\n---\nDone", "cron/notes.md": "Mine",
	});
	mkdirSync(join(it.data, "cron/folder.cron.md"));
	const work = { workspace_root: WORK, prompt: "Hello" };
	await scheduled(it.data, [
		{ spec_id: "1", source_path: "daily.cron.md", title: "Older name", prompt: "Older", schedule_expr: "0 9 * * *", workspace_root: WORK, provider_id: "openai", model_id: "m-9", mode: "plan" },
		{ spec_id: "2", source_path: "deep/paused.cron.md", title: "paused", mode: "act", enabled: 0, schedule_expr: "0 11 * * *", workspace_root: WORK, provider_id: "nobody", model_id: "m" },
		{ ...work, spec_id: "3", source_path: "hub/schedules/off.cron.md.cron.md", title: "By command", schedule_expr: "*/5 * * * *", timezone: "Asia/Kathmandu", system_prompt: "Be brief", mode: "act" },
		{ ...work, spec_id: "4", title: "Removed", removed: 1, schedule_expr: "* * * * *" },
		{ ...work, spec_id: "5", title: "Done", trigger_kind: "one_off", last_run_at: "2026-01-02T03:04:05.000Z", next_run_at: "2026-01-02T03:04:05.000Z" },
		{ ...work, spec_id: "6", title: "Some time", trigger_kind: "one_off" },
		{ ...work, spec_id: "7", title: "Once", trigger_kind: "one_off", next_run_at: "2036-01-02T03:04:05.000Z", mode: "yolo" },
		{ ...work, spec_id: "8", title: "At a push", trigger_kind: "event", event_type: "git.push" },
	]);
	const [before, folder] = [hash(join(it.data, "cron")), readdirSync(join(it.data, "data/db"))];
	const { moved, schedules, left, failed, news } = await it.move();
	expect([failed, news, moved.at(-1)]).toEqual([[], true, "5 schedules"]);
	const { made } = it;
	const came = (name: string) => {
		const { id, ...rest } = made.schedules.find((one) => one.name === name)!;
		expect(id).toMatch(/^[a-z\d]+$/);
		return rest;
	};
	const all = { on: false, folder: WORK, message: { text: "Hello", files: [] } };
	const model = { provider: "openai-compatible", model: "m-9" };
	const morning = { text: "Look at the builds.\r\nThen write to me.", files: [] };
	expect(made.schedules).toHaveLength(5);
	expect(came("Morning round")).toEqual({ ...all, name: "Morning round", when: "0 9 * * *", message: morning, mode: "plan", model });
	expect(came("off")).toEqual({ ...all, name: "off", when: "0 10 * * 1", message: { text: "Tidy up", files: [] }, mode: "plan" });
	expect(came("paused")).toEqual({ ...all, name: "paused", when: "0 11 * * *", message: { text: "Paused elsewhere", files: [] } });
	expect(came("By command")).toEqual({ ...all, name: "By command", when: "*/5 * * * *" });
	expect(came("Once")).toEqual({ ...all, name: "Once", when: Date.UTC(2036, 0, 2, 3, 4, 5) });
	expect(schedules.map(({ what, why, stopped }) => [what.slice(14, -1), why.replace(/^.*\d\. /, ""), !!stopped])).toEqual([
		["Morning round", "By 0 9 * * *. It was on.", true], ["paused", "By 0 11 * * *. It was off.", false],
		["off", "It was off.", false], ["By command", "By */5 * * * *. It was on.", true], ["Once", "It was on.", true],
	]);

	const file = (name: string) => `It is still in ${join(it.data, "cron", name)}.`;
	const named = left.filter(({ what }) => what.startsWith("the schedule"));
	expect(named.map(({ what, why, stopped }) => [what.slice(14, -1), why, !!stopped])).toEqual([
		["broken", `It doesn't say when it runs. Its message: "no head at all". ${file("broken.cron.md")}`, false],
		["push", `It ran at an event (github.push), and here a schedule has times. Its message: "Review it". ${file("deep/push.event.md")}`, true],
		["folder", `It can't be read. ${file("folder.cron.md")}`, false],
		["mail", `It ran at an event (something), and here a schedule has times. Its message: "Read it". ${file("mail.event.md")}`, true],
		["nowhere", `It doesn't say in which folder it works. Its message: "Hello". ${file("nowhere.cron.md")}`, true],
		["odd", `Its times "@daily" can't be read: Five fields are needed. Its message: "Hello". ${file("odd.cron.md")}`, true],
		["silent", `It has no message. ${file("silent.cron.md")}`, true],
		["Done", 'It was for a single time, and that is over. Its message: "Hello".', false],
		["Some time", 'It was for a single time, and doesn\'t say which. Its message: "Hello".', true],
		["At a push", 'It ran at an event (git.push), and here a schedule has times. Its message: "Hello".', true],
	]);
	const lost = left.filter(({ what }) => what === 'something of the schedule "By command"').map(({ why }) => why);
	expect([lost.length, lost[0].includes("Asia/Kathmandu"), lost[1].includes("system prompt")]).toEqual([2, true, true]);
	expect([hash(join(it.data, "cron")), readdirSync(join(it.data, "data/db"))]).toEqual([before, folder]);

	// The user deletes one: it stays deleted.
	made.schedules.pop();
	expect((await it.move()).news).toBe(false);
	expect(made.schedules).toHaveLength(4);
});

test("a move that 5.0.0 or 5.0.1 finished gets the schedules and the word on the system prompt, once, and nothing else", async () => {
	const it = old({ "settings/providers.json": PROVIDERS, ...session("late", [user("Hello")]), "settings/fix-cline-system-prompt.md": "\uFEFFYou are mine.\n" });
	write(it.data, {
		"cron/daily.cron.md": `---\nschedule: 0 9 * * *\nworkspaceRoot: ${WORK}\n---\nHello`,
		"moved.json": { from: it.data, finished: true, did: ["schedule daily.cron.md", "session a"], failed: [], left: [{ what: "x", why: "y" }], pictures: {} },
	});
	await scheduled(it.data, [{ spec_id: "1", source_path: "daily.cron.md", title: "daily", schedule_expr: "0 9 * * *", provider_id: "anthropic", model_id: "m", mode: "act" }]);
	it.made.providers.push({ id: "anthropic", name: "", known: "anthropic", values: {}, secrets: [] });
	it.made.locked = true;
	const first = await it.move();
	expect([first.failed, first.moved, first.news]).toEqual([[{ what: 'the schedule "daily"', why: "The disk is full." }], [], true]);
	expect(first.left.map(({ what, atOnce }) => [what, atOnce])).toEqual([["your own system prompt", true]]);
	expect(first.left[0].why).toContain(join(it.data, "data/settings/fix-cline-system-prompt.md"));
	it.made.locked = false;
	const { moved, failed, left } = await it.move();
	expect([moved, failed, left]).toEqual([["1 schedule"], [], []]);
	expect(it.made.schedules[0]).toMatchObject({ name: "daily", on: false, model: { provider: "anthropic", model: "m" } });
	expect([it.made.adopted, it.made.providers.length, (await it.move()).news]).toEqual([[], 1, false]);
	const { finished, later, did, left: kept } = JSON.parse(readFileSync(join(it.data, "moved.json"), "utf8"));
	expect([finished, later, did.includes("session a"), kept.length]).toEqual([true, true, true, 2]);
});

test("one that came before the move was called off isn't made again, and is told all the same", async () => {
	const it = old({ "arbor/x": "" });
	write(it.data, { "cron/daily.cron.md": `---\nschedule: 0 9 * * *\nworkspaceRoot: ${WORK}\n---\nHello` });
	await it.move();
	// The user has switched it on since, and what was written down is lost.
	it.made.schedules[0].on = true;
	rmSync(join(it.data, "moved.json"));
	const { moved, schedules } = await it.move();
	expect([moved, schedules.length, it.made.schedules.length, it.made.schedules[0].on]).toEqual([["1 schedule"], 1, 1, true]);
});

test("a broken list of schedules is named, and the move goes on; without the schedules' part they come later", async () => {
	const it = old({ "db/cron.db": "no database at all ".repeat(99), ...session("a", [user("Hello")]) });
	write(it.data, { "cron/daily.cron.md": `---\nschedule: 0 9 * * *\nworkspaceRoot: ${WORK}\n---\nHello` });
	const list = it.program.schedules.list;
	it.program.schedules.list = () => Promise.reject(new Error("The timers could not be opened."));
	const first = await it.move();
	expect([first.moved, first.failed.map(({ what }) => what), first.left]).toEqual([["1 session"], ["The schedules"], []]);
	it.program.schedules.list = list;
	const { moved, failed, left } = await it.move();
	expect([moved, failed]).toEqual([["1 schedule"], []]);
	const lost = 'something of the schedule "daily"';
	expect(left.map(({ what }) => what)).toEqual(["the list of schedules", lost, lost]);
	// What nobody said isn't taken for a yes to changing files.
	expect(left[1].why).toBe("It names no mode that Arbor knows, so it is in Plan mode here.");
	expect(it.made.schedules[0].mode).toBe("plan");
});

test("what a schedule's file says in its head counts, however it is written there", async () => {
	const it = old({ "settings/providers.json": PROVIDERS });
	const at = `schedule: 0 9 * * * # daily\nworkspaceRoot: ${WORK}\n`;
	write(it.data, {
		"cron/a.cron.md": `---\n${at}prompt: "Check \\"the\\" builds"\n---\nNotes for myself.\n`,
		"cron/b.cron.md": `---\n${at}mode: act\nprompt: |\n  Check the builds.\n\n    Then: write # to me.\nmodelSelection:\n  providerId: openai-compatible\n  modelId: "maker/m:9"\n---\n`,
		"cron/c.cron.md": `---\n${at}mode: 'plan'\nprompt: >-\n  Check\n  the builds\nsystemPrompt: Be brief\nmodelSelection: { providerId: nobody, modelId: m-1 }\n---\n`,
		"cron/d.cron.md": `---\n${at}mode: act\nprompt: 'It''s time'\n---\n`,
	});
	await scheduled(it.data, [{ spec_id: "1", source_path: "a.cron.md", title: "a", prompt: "Check", mode: "act", workspace_root: WORK }]);
	const { left, failed } = await it.move();
	expect(failed).toEqual([]);
	expect(it.made.schedules.map(({ name, when, mode, model, message }) => [name, when, mode, model?.model, message.text])).toEqual([
		["a", "0 9 * * *", undefined, undefined, 'Check "the" builds'],
		["b", "0 9 * * *", undefined, "maker/m:9", "Check the builds.\n\n  Then: write # to me."],
		["c", "0 9 * * *", "plan", undefined, "Check the builds"], ["d", "0 9 * * *", undefined, undefined, "It's time"],
	]);
	expect(left.filter(({ what }) => what.startsWith("something")).map(({ what, why }) => [what.at(-2), why])).toEqual([
		["c", "It had a system prompt of its own, and here all sessions have the same."],
		["c", "It ran on nobody/m-1, which isn't set up here. It takes the model for new sessions."],
		["d", "It names no model, so it takes the one for new sessions."],
	]);
});

test("two schedules of one name keep to their own rows, days that had to fit both are named, and a time that passed has its date", async () => {
	const it = old({ "arbor/x": "" });
	write(it.data, {
		"cron/daily.cron.md": "---\nschedule: 0 9 * * *\n---\nAt the top", "cron/shop/daily.cron.md": "---\nschedule: 0 10 1-7 * 1\n---\nOf the shop",
	});
	const at = "2026-01-02T03:04:05.000Z";
	await scheduled(it.data, [
		{ spec_id: "1", source_path: "shop/daily.cron.md", workspace_root: join(WORK, "shop"), mode: "plan" },
		{ spec_id: "2", source_path: "daily.cron.md", workspace_root: join(WORK, "top"), mode: "act" },
		{ spec_id: "3", title: "Once", prompt: "Hello", workspace_root: WORK, trigger_kind: "one_off", next_run_at: at, mode: "act" },
	]);
	const { left } = await it.move();
	expect(it.made.schedules.map(({ folder, mode, message }) => [folder, mode, message.text])).toEqual([
		[join(WORK, "top"), undefined, "At the top"], [join(WORK, "shop"), "plan", "Of the shop"],
	]);
	expect(left.map(({ what, why, stopped }) => [what, why, stopped])).toEqual([
		['something of the schedule "daily"', "It ran on days that fitted both its day of the month and its day of the week. Here one of them is enough: look at its times.", undefined],
		['the schedule "Once"', `It was for a single time, ${new Date(at).toLocaleString()}, and that passed without a run. Its message: "Hello".`, undefined],
	]);
});

test("no word on a system prompt that was never written", async () => {
	expect((await old({ "arbor/x": "", "settings/fix-cline-system-prompt.md": " \n" }).move()).left).toEqual([]);
});

test("timers and settings without a place are named once", async () => {
	const it = old({ "arbor/x": "" }, {
		"fork/continue-timers.json": [{ id: "t", sessionId: "a", dueMs: 1767000000000, note: "Look at the build", setMs: 1 }],
	}, {
		"media.imageModel": "painter", "media.apiKeyVariable": "MADE_UP_KEY", "media.speechVoice": "",
		"media.autoModels": true, "connectors.enabled": true, "media.ffmpegPath": "/bin/ffmpeg",
	});
	const { left } = await it.move();
	expect(left.map(({ what }) => what.replace(/for .*/, ""))).toEqual(["the model ", "the media server's key", "the timer "]);
	expect(left.map(({ why }) => why).join()).toContain("Look at the build");
	expect(left[1].why).toContain("media/key");
	expect(it.made.set).toEqual({ "media.ffmpeg": "/bin/ffmpeg" });
	expect((await it.move()).left).toEqual([]);
});

// ---- Who comes from 5.0.1: what it wrote down as done, and what the user did since

/** `moved.json` as 5.0.1 leaves it: it has no word on what came later. */
const from501 = (it: ReturnType<typeof old>, did: string[], failed: { what: string; why: string }[] = []) =>
	write(it.data, { "moved.json": { from: it.data, finished: !failed.length, did, failed, left: [{ what: "x", why: "y" }], pictures: {} } });
const kept = (it: ReturnType<typeof old>) => JSON.parse(readFileSync(join(it.data, "moved.json"), "utf8"));

test("after 5.0.1 the old tasks are named, once, and a start with nothing late says nothing", async () => {
	const it = old({ "arbor/x": "" });
	write(it.data, { "tasks/shop/count.md": "---\ntitle: Count\n---\nCount them" });
	from501(it, ["rules own", "rules gone"]);
	expect((await it.move()).left.map(({ what }) => what)).toEqual(["the tasks"]);
	expect(await it.move()).toMatchObject({ left: [], news: false });

	const plain = old(session("a", [user("Hello")]));
	from501(plain, ["session a"]);
	expect(await plain.move()).toMatchObject({ moved: [], notes: [], left: [], failed: [], news: false });
	expect([plain.made.adopted, kept(plain).finished, kept(plain).later, kept(plain).early]).toEqual([[], true, true, []]);
});

test("a window that still has 5.0.1 may write its list once more: nothing comes or is said twice", async () => {
	const it = old({ "arbor/x": "", "settings/fix-cline-system-prompt.md": "Mine" }, { "arbor-browser/Local State": {}, "fork/connectors/mail/connector.json": "{}" });
	write(it.data, {
		"tasks/shop/count.md": "---\ntitle: Count\n---\nCount them", "extras/browser/profile/Local State": {}, "connectors/mail/connector.json": "{}",
		"cron/daily.cron.md": `---\nschedule: 0 9 * * *\nworkspaceRoot: ${WORK}\n---\nHello`,
	});
	from501(it, ["browser profile", "connector mail", "schedule daily.cron.md"]);
	const first = await it.move();
	expect([first.moved, first.notes.length, first.left.length]).toEqual([["1 schedule"], 1, 5]);
	it.made.schedules.pop();
	const { later, early, ...rest } = kept(it);
	write(it.data, { "moved.json": rest });
	expect(await it.move()).toMatchObject({ moved: [], notes: [], left: [], failed: [], news: false });
	expect(it.made.schedules).toEqual([]);
});

test("a move that 5.0.1 never ended comes to its end: what can never come is told once, and nothing the user did since is written over", async () => {
	const it = old({
		"settings/providers.json": PROVIDERS, ...session("a", [user("Hello")]), ...session("b", [user("Hello")]),
		"sessions/cut/cut.messages.json": '{"messages": [{"ro',
		"arbor/projects.json": { projects: [{ id: "lost", name: "Lost", folder: "/gone" }, { id: "x", name: "Shop", folder: "/shop" }], members: { a: "lost" } },
		"settings/cline_mcp_settings.json": { mcpServers: { files: { command: "old" }, mine: { command: "old" } } },
	});
	aged(join(it.data, "data"));
	write(it.documents, { "Cline/Rules/a.md": "Old." });
	const failed = [
		{ what: "The project Lost", why: "There is no folder /gone." }, { what: "The session (cut)", why: "It is broken." },
		{ what: "The rules for every project", why: "Busy." }, { what: "The MCP server mine", why: "The keychain is locked." },
	];
	from501(it, [
		...["openai-compatible", "bedrock", "anthropic", "some-host", "strange"].map((id) => `provider ${id}`),
		"setting models.default", "project x", "session a", "session b", "MCP server files", "rules gone", "browser profile",
	], failed);
	// Since then the user took out providers, a project, a session and a server, and wrote rules and a server of their own.
	it.made.providers.push({ id: "anthropic", name: "Mine", known: "anthropic", values: {}, secrets: [] });
	Object.assign(it.made.set, { "models.default": "anthropic/new", "rules.own": "Mine." });
	it.made.mcp.mine = "mine";
	const { left, failed: still, news } = await it.move();
	expect([still, news, kept(it).finished, kept(it).later]).toEqual([[], true, true, true]);
	expect(left.map(({ what }) => what.replace(/ of .* \(/, " ("))).toEqual(["The project Lost", "the old rules for every project", "The session (cut)"]);
	expect(it.made).toMatchObject({ adopted: [], projects: [], mcp: { mine: "mine" }, set: { "models.default": "anthropic/new", "rules.own": "Mine." } });
	expect(it.made.providers.map(({ name }) => name)).toEqual(["Mine"]);
	expect(await it.move()).toMatchObject({ left: [], news: false });
});

test("after 5.0.1 a word says where the connectors are, and what else of the old folder was copied; without connectors there is none", async () => {
	const own = tempFolder();
	const all = { "mail/connector.json": "{}", "mail/.env": "KEY=1", "mail/actions.mjs": "x", "README.md": "Mine", "node_modules/big/index.js": "x", "gone/connector.json": "{}" };
	write(own, all);
	const it = old({ "arbor/x": "" }, {}, { "connectors.folder": own });
	const to = join(it.data, "connectors");
	write(to, { ...all, "gone/connector.json": undefined, "new/connector.json": "{}" });
	from501(it, ["mail", "README.md", "node_modules", "gone"].map((name) => `connector ${name}`));
	const { notes, news, moved } = await it.move();
	expect([news, moved, notes]).toEqual([true, [], [
		`The connectors are in ${to} now, and ${own} is no longer read. An earlier start copied this too: mail/.env, README.md, node_modules. `
			+ "Delete there what your connectors don't use. Keys belong in the vault now: ask Arbor to change the connector so that it reads them there.",
	]]);
	expect(existsSync(join(to, "mail/.env"))).toBe(true);
	expect(await it.move()).toMatchObject({ notes: [], news: false });

	const none = old({ "arbor/x": "" });
	from501(none, ["skill dates"]);
	expect((await none.move()).notes).toEqual([]);
});

test("after 5.0.1 the old browser's sign-ins are named, unless they came", async () => {
	const state = (key: string) => ({ os_crypt: { encrypted_key: key } });
	const names = async (now: object | null, did = ["browser profile"]) => {
		const it = old({ "arbor/x": "" }, { "arbor-browser/Local State": state("made-up-1"), "arbor-browser/Default/Network/Cookies": "x" });
		if (now) write(it.data, { "extras/browser/profile/Local State": now });
		from501(it, did);
		const { left } = await it.move();
		expect((await it.move()).news).toBe(false);
		return left.map(({ what }) => what);
	};
	expect(await names(state("made-up-2"))).toEqual(["the sign-ins of the old browser pane"]);
	// Where a system gives it no key, nobody can tell.
	expect(await names({})).toEqual(["the sign-ins of the old browser pane"]);
	expect(await names(state("made-up-1"))).toEqual([]);
	expect(await names(null)).toEqual([]);
});

test("after 5.0.1 a link in a copied skill or connector becomes what is behind it; the user's own links and files stay", async () => {
	const [cline, elsewhere] = [tempFolder(), tempFolder()];
	const it = old({}, { "fork/connectors/mail/connector.json": "{}" });
	it.from.old = cline;
	write(elsewhere, { "shared.md": "Shared", "node_modules/x.js": "x" });
	write(cline, { "data/arbor/x": "", "skills/dates/SKILL.md": "Dates.", "skills/linked/SKILL.md": "x" });
	const [from, to] = [join(cline, "skills/dates"), join(it.data, "skills/dates")];
	write(to, { "SKILL.md": "Changed here.", "below/x.md": "x" });
	mkdirSync(join(from, "below"));
	const mail = join(it.storage, "fork/connectors/mail");
	write(join(it.data, "connectors/mail"), { "connector.json": "{}" });
	const link = (target: string, path: string) => symlinkSync(target, path, "junction");
	for (const folder of [from, to, mail, join(it.data, "connectors/mail")]) link(elsewhere, join(folder, "more"));
	for (const folder of [from, to]) link(from, join(folder, "below/round"));
	// The user's own: one inside, and a whole skill that is a link to the old one.
	link(elsewhere, join(to, "mine"));
	link(elsewhere, join(cline, "skills/linked/more"));
	link(join(cline, "skills/linked"), join(it.data, "skills/linked"));
	write(it.data, { "moved.json": { from: cline, finished: true, did: ["skill dates", "skill linked", "connector mail"], failed: [], left: [], pictures: {} } });
	const { failed, left } = await it.move();
	expect([failed, left]).toEqual([[], []]);
	const links = (folder: string): string[] =>
		readdirSync(folder, { withFileTypes: true }).flatMap((one) => (one.isSymbolicLink() ? one.name : one.isDirectory() ? links(join(folder, one.name)) : [])).sort();
	expect([links(to), links(from), links(join(it.data, "connectors/mail"))]).toEqual([["mine"], ["more", "round"], []]);
	expect(readdirSync(join(it.data, "connectors/mail/more"))).toEqual(["shared.md"]);
	expect(readdirSync(join(cline, "skills/linked")).sort()).toEqual(["SKILL.md", "more"]);
	expect(links(join(cline, "skills/linked"))).toEqual(["more"]);
	expect(readFileSync(join(to, "SKILL.md"), "utf8")).toBe("Changed here.");
	writeFileSync(join(to, "more/shared.md"), "Changed here");
	expect(readFileSync(join(elsewhere, "shared.md"), "utf8")).toBe("Shared");
});

test("after 5.0.1 a schedule keeps its model, but never takes a provider of another kind that has the old one's name now", async () => {
	const providers = { "openai-compatible": { settings: { apiKey: "k1", baseUrl: "http://192.168.0.9:1/v1" } }, anthropic: { settings: { apiKey: "k2" } } };
	for (const [here, model] of [["custom", { provider: "openai-compatible", model: "m" }], ["bedrock", undefined]] as const) {
		const it = old({ "settings/providers.json": { providers } });
		it.made.providers.push({ id: "openai-compatible", name: "", known: here, values: {}, secrets: [] });
		// Made by the user since, by the name that the old settings had for the server of their own.
		it.made.providers.push({ id: "openai", name: "", known: "openai", values: {}, secrets: [] });
		await scheduled(it.data, [{ spec_id: "1", title: "Daily", prompt: "Hello", schedule_expr: "0 9 * * *", workspace_root: WORK, provider_id: "openai", model_id: "m", mode: "act" }]);
		from501(it, ["provider openai-compatible", "provider anthropic", "schedule 1"]);
		const { left } = await it.move();
		expect(it.made.schedules.map(({ on, model }) => [on, model])).toEqual([[false, model]]);
		expect(left.length).toBe(model ? 0 : 1);
	}
});

test("an MCP server that is refused each time stays behind; one that waits for the keychain is tried again", async () => {
	const servers = {
		empty: {}, "a/b": { command: "x" }, open: { url: "http://example.com/mcp", headers: { Authorization: "Bearer made-up" } },
		near: { url: "http://192.168.0.9/mcp" }, odd: { transport: { type: "stdio", command: "x" } },
	};
	const it = old({ "settings/cline_mcp_settings.json": { mcpServers: servers } });
	const names = ["empty", "a/b", "open", "near", "odd"].map((name) => ({ what: `The MCP server ${name}`, why: "No." }));
	from501(it, [], names);
	const { save } = it.program.mcp;
	it.program.mcp.save = () => Promise.reject(new Error("No."));
	const { failed, left } = await it.move();
	expect(left.map(({ what }) => what)).toEqual(["The MCP server empty", "The MCP server a/b", "The MCP server open"]);
	expect(left[0].why).toContain("No. It is still in ");
	expect(failed.map(({ what }) => what)).toEqual(["The MCP server near", "The MCP server odd"]);
	it.program.mcp.save = save;
	expect(await it.move()).toMatchObject({ moved: ["2 MCP servers"], left: [] });
	expect(kept(it).finished).toBe(true);
});

// ---- Conversations

const talk = async (...messages: unknown[]) => {
	const kept: string[] = [];
	const all = await conversation(
		messages, async (name, data) => (kept.push(data), `/kept/${name}`), { provider: "p", model: "m" }, 50,
	);
	return { all, kept, results: all.flatMap(({ message }) => (message.role === "results" ? message.results : [])) };
};
const call = (id: string, name = "run_commands") => ({ type: "tool_use", id, name, input: { commands: ["ls"] } });
const result = (id: string, content: unknown, more = {}) =>
	({ role: "user", content: [{ type: "tool_result", tool_use_id: id, content, ...more }] });

test("answers keep their thinking, their calls and their numbers", async () => {
	const { all } = await talk(user("Go", 0), { ...says("Hi", 9), content: [...says("Hi").content, call("1")] });
	expect(all[0].at).toBe(50);
	expect(all[1]).toMatchObject({ at: 9, message: { role: "model", answer: {
		text: "Hi", thinking: "Hm.", end: "calls", calls: [{ id: "1", name: "run_commands", args: '{"commands":["ls"]}' }],
		usage: { at: 9, prompt: 100, cached: 60, written: 7, cost: 0.5, measured: false },
	} } });
});

test("results of one answer stand together, however many messages they came in; one is missing, one comes twice", async () => {
	const { all, results } = await talk(
		{ role: "assistant", content: [call("1"), call("2"), call("3"), call("4")] },
		result("2", "two"), result("1", [{ query: "ls", result: "one", success: true }]),
		result("4", "no", { is_error: true }), result("2", "again"), user("On"),
		{ role: "assistant", content: [call("5")] },
	);
	expect(all.map(({ message }) => message.role)).toEqual(["model", "results", "user", "model"]);
	expect(results.map(({ id, text, ok }) => [id, text, ok])).toEqual(
		[["2", "two", true], ["1", "one", true], ["4", "no", false]],
	);
});

test("every form of a result, with its pictures", async () => {
	const picture = { type: "image", data: "AAAA", mediaType: "image/png" };
	const { results, kept } = await talk(
		{ role: "assistant", content: ["a", "b", "c", "d", "e", "f", "g"].map((id) => call(id)) },
		result("a", [{ query: "ls", result: "x", success: true }, { query: "cat", result: "bad", success: false }]),
		result("b", [{ query: "shot.png", result: [{ type: "text", text: "A picture" }, picture], success: true }]),
		result("c", [{ type: "text", text: "Page" }, { type: "image", source: { data: "BBBB", media_type: "image/jpeg" } }]),
		result("d", '[{"query":"a.ts","result":"1 | x","success":true}]'), result("e", { odd: 1 }),
		result("f", { query: "edit:a.ts", result: "Edited", success: true }),
		result("g", '{"query":"edit:a.ts","result":"No such line","success":false}'),
	);
	expect(results.map(({ text, ok, files }) => [text, ok, files])).toEqual([
		["ls:\nx\n\ncat:\nbad", false, []], ["A picture", true, ["/kept/picture.png"]],
		["Page", true, ["/kept/picture.jpeg"]], ["1 | x", true, []], ['{"odd":1}', true, []],
		["Edited", true, []], ["No such line", false, []],
	]);
	expect(kept).toEqual(["AAAA", "BBBB"]);
});

test("the user's pictures and files; what was only for show is left out", async () => {
	const { all } = await talk(
		{
			role: "user",
			content: [
				{ type: "text", text: "See" }, { type: "image", data: "AA", mediaType: "image/webp" },
				{ type: "image", data: "AA", mediaType: "image/../x" }, { type: "file", path: "/a.ts" },
			],
		},
		{ ...user("Only shown"), metadata: { displayOnly: true } },
	);
	expect(all.map(({ message }) => message)).toEqual([{ role: "user", text: "See", files: ["/kept/picture.webp", "/a.ts"] }]);
});
