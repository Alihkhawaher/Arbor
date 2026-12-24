import { expect, test } from "bun:test";
import { existsSync, mkdirSync, readdirSync, readFileSync, rmdirSync, rmSync, statSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { openArbor } from "../program";
import { tempFolder } from "../testing";
import { documentFolders, home, madeUpProgram, pause } from "./made-up.test";
import { moveOver } from "./move";
import { replace } from "./moving";
import { conversation } from "./old";

type Files = Record<string, unknown>;
const write = (folder: string, files: Files) => {
	for (const [name, content] of Object.entries(files)) {
		if (content === undefined) continue;
		mkdirSync(dirname(join(folder, name)), { recursive: true });
		writeFileSync(join(folder, name), typeof content === "string" ? content : JSON.stringify(content));
	}
};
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
	const { moved, failed, left, news } = await it.move();
	expect([moved, news]).toEqual([["4 providers", "1 project", "2 MCP servers", "1 connector", "4 sessions"], true]);
	expect(failed).toEqual([{ what: "The project Lost", why: "There is no folder /gone." }]);
	expect(left.map(({ what }) => what)).toEqual(["the headers of the provider bedrock", "the provider strange"]);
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
	// Its project is made when its folder is there again.
	expect(infos.ex).toMatchObject(
		{ title: "The example", folder: "/ex", project: "old2", recorded: true,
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
	const { moved, failed, left } = await it.move();
	expect(moved).toEqual(["2 sessions"]);
	expect(it.made.adopted.map(({ info }) => info.title).sort()).toEqual(["First line", "Still here"]);
	expect(failed.map(({ what }) => what.replace(/ of .* \(/, " (")).sort()).toEqual(
		["The example", "The list of the oldest sessions", "The projects", "The providers", "The session (bad)"],
	);
	expect(left.map(({ why }) => why)).toEqual([`${join(it.data, "data/sessions/half/half.json")} is broken.`]);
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
	expect((await used.move()).failed).toEqual([]);
	expect(readFileSync(join(used.data, "extras/browser/profile/Local State"), "utf8")).toBe("new");

	const runs = old({ "arbor/x": "" }, { ...profile, "arbor-browser/lockfile": "" });
	expect((await runs.move()).failed[0].why).toContain("still open");
	expect(files(runs.data)).toEqual([]);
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

test("where the list can't be written, nothing is begun", async () => {
	const it = old(session("a", [user("Hello")]));
	mkdirSync(join(it.data, "moved.json.new"));
	await it.move().catch(() => {});
	expect(it.made.adopted).toEqual([]);
	rmdirSync(join(it.data, "moved.json.new"));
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
	write(it.data, { "workflows/build.md": "x" });
	const skill = (folder: string, name: string) => `In Arbor a skill does the same now. The old ones are in ${folder}: ${name}.`;
	expect((await it.move()).left).toEqual([
		{ what: "the workflows", why: skill(join(it.data, "workflows"), "build.md") },
		{ what: "the workflows", why: skill(join(it.documents, "Cline", "Workflows"), "release.md") },
		{
			what: "the hooks",
			why: "Arbor has hooks of another form now: see the guide on hooks. "
				+ `The old ones are in ${join(it.documents, "Cline", "Hooks")}: PreToolUse.`,
		},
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

test("the old schedules are named, also those that stand only in the database, and what was on has stopped", async () => {
	const it = old({ "db/sessions.db": "" });
	write(it.data, {
		"cron/daily.cron.md":
			'---\r\ntitle: "Morning round"\r\nschedule: "0 9 * * *"\r\n---\r\nLook at the builds.\r\nThen write to me.\r\n',
		"cron/off.cron.md": "---\nenabled: false\nschedule: 0 10 * * 1\n---\nTidy up",
		"cron/paused.cron.md": "---\nschedule: 0 11 * * *\n---\nPaused elsewhere",
		"cron/deep/push.event.md": "---\nevent: github.push\n---\nReview it",
		"cron/mail.event.md": "---\non: mail\n---\nRead it", "cron/broken.cron.md": "no head at all",
		"cron/reports/r.cron.md": "---\nschedule: x\n---\nDone", "cron/notes.md": "Mine",
	});
	mkdirSync(join(it.data, "cron/folder.cron.md"));
	const { DatabaseSync } = await import("node:sqlite");
	const db = new DatabaseSync(join(it.data, "data/db/cron.db"));
	db.exec(`PRAGMA journal_mode = WAL;
		CREATE TABLE cron_specs (
			spec_id TEXT, source_path TEXT, title TEXT, prompt TEXT, enabled INTEGER, removed INTEGER, trigger_kind TEXT,
			schedule_expr TEXT, event_type TEXT, last_run_at TEXT
		);
		INSERT INTO cron_specs VALUES
			('0', 'notdaily.cron.md', 'Gone file', 'x', 0, 0, 'schedule', '1 1 1 1 *', NULL, NULL),
			('1', 'daily.cron.md', 'Morning round', 'x', 1, 0, 'schedule', '0 9 * * *', NULL, 't'),
			('2', 'paused.cron.md', 'paused', 'x', 0, 0, 'schedule', '0 11 * * *', NULL, NULL),
			('3', 'hub/schedules/off.cron.md.cron.md', 'By command', 'Count the ${"very ".repeat(30)}many', 1, 0,
				'schedule', '*/5 * * * *', NULL, NULL),
			('4', NULL, 'Removed', 'x', 1, 1, 'schedule', '* * * * *', NULL, NULL),
			('5', NULL, 'Done', 'x', 1, 0, 'one_off', NULL, NULL, 't'),
			('6', NULL, 'Once', 'x', 1, 0, 'one_off', NULL, NULL, NULL);`);
	db.close();
	const [before, folder] = [hash(join(it.data, "cron")), readdirSync(join(it.data, "data/db"))];
	const { left, failed, news } = await it.move();
	expect([failed, news]).toEqual([[], true]);
	const none = "This Arbor has no schedules that start sessions yet.";
	const file = (name: string) => `It is still in ${join(it.data, "cron", name)}. ${none}`;
	expect(left.map(({ what, why, stopped }) => [what.slice(14, -1), why, !!stopped])).toEqual([
		["broken", `It doesn't say when it runs. ${file("broken.cron.md")}`, false],
		["Morning round", `It ran by "0 9 * * *". Its first message: "Look at the builds. …". ${file("daily.cron.md")}`, true],
		["push", `It ran by "github.push". Its first message: "Review it". ${file("deep/push.event.md")}`, true],
		["folder", `It can't be read. ${file("folder.cron.md")}`, false],
		["mail", `It ran by "an event". Its first message: "Read it". ${file("mail.event.md")}`, true],
		["off", `It was off. It ran by "0 10 * * 1". Its first message: "Tidy up". ${file("off.cron.md")}`, false],
		["paused", `It was off. It ran by "0 11 * * *". Its first message: "Paused elsewhere". ${file("paused.cron.md")}`, false],
		["Gone file", `It was off. It ran by "1 1 1 1 *". Its first message: "x". ${none}`, false],
		["By command", `It ran by "*/5 * * * *". Its first message: "Count the ${"very ".repeat(18)}…". ${none}`, true],
		["Once", `It ran by "once". Its first message: "x". ${none}`, true],
	]);
	expect([hash(join(it.data, "cron")), readdirSync(join(it.data, "data/db"))]).toEqual([before, folder]);
	expect((await it.move()).left).toEqual([]);
});

test("a broken list of schedules is named, and the move goes on", async () => {
	const it = old({ "db/cron.db": "no database at all ".repeat(99), ...session("a", [user("Hello")]) });
	write(it.data, { "cron/daily.cron.md": "---\nschedule: 0 9 * * *\n---\nHello" });
	const { moved, failed, left } = await it.move();
	expect([moved, failed]).toEqual([["1 session"], []]);
	expect(left.map(({ what }) => what)).toEqual(["the list of schedules", 'the schedule "daily"']);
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
