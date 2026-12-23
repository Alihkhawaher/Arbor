import { expect, test } from "bun:test";
import { existsSync, mkdirSync, readdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { tempFolder } from "../testing";
import { madeUpProgram } from "./made-up.test";
import { moveOver } from "./move";
import { conversation } from "./old";

type Files = Record<string, unknown>;
const write = (folder: string, files: Files) => {
	for (const [name, content] of Object.entries(files)) {
		mkdirSync(dirname(join(folder, name)), { recursive: true });
		writeFileSync(join(folder, name), typeof content === "string" ? content : JSON.stringify(content));
	}
};
const hash = (folder: string) =>
	readdirSync(folder, { recursive: true, withFileTypes: true }).filter((one) => one.isFile())
		.map((one) => join(one.parentPath, one.name)).sort()
		.map((file) => [file, statSync(file).mtimeMs, readFileSync(file, "utf8")]);

function old(files: Files, stored: Files = {}, settings: Files = {}) {
	const [data, storage] = [tempFolder(), tempFolder()];
	write(join(data, "data"), files);
	write(storage, stored);
	const { made, program } = madeUpProgram();
	return {
		data, storage, made, program, move: () => moveOver({ data, storage, setting: (key) => settings[key], parts: program }),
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
	const words = await it.move();
	const list = join(it.data, "moved.json");
	expect(words).toBe(
		"Arbor moved 4 sessions and 4 providers over from the version before. The old files are still there. " +
			`3 things could not be moved; ${list} names them.`,
	);
	expect(JSON.parse(readFileSync(list, "utf8")).problems).toEqual([
		"Provider bedrock: its own headers are not sent any more", "Provider strange: this Arbor doesn't know it",
		"Project Lost: There is no folder /gone.",
	]);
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
	expect(infos.ex).toMatchObject(
		{ title: "The example", folder: "/ex", project: null, recorded: true,
			model: { provider: "openai-compatible", model: "m-0" } },
	);
	expect([infos.ex.created, infos.ex.updated]).toEqual([9, 9]);
	const example = made.adopted.find(({ info }) => info.id === "ex")!;
	expect(example.messages[0].message).toEqual({ role: "user", text: "The example", files: [] });

	expect([hash(join(it.data, "data")), hash(it.storage)]).toEqual(before);
	expect(await it.move()).toBe("");
	expect(made.adopted).toHaveLength(4);
});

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
	expect(await it.move()).toContain("moved 2 sessions");
	expect(it.made.adopted.map(({ info }) => info.title).sort()).toEqual(["First line", "Still here"]);
	const { problems } = JSON.parse(readFileSync(join(it.data, "moved.json"), "utf8")) as { problems: string[] };
	expect(problems.map((words) => words.split(":")[0]).sort()).toEqual(["Projects", "Providers", "Session bad", "The example"]);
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

	const problems = (data: string) => JSON.parse(readFileSync(join(data, "moved.json"), "utf8")).problems;
	const used = old({ "arbor/x": "" }, profile);
	write(used.data, { "extras/browser/profile/Local State": "new", "extras/browser/profile.half/x": "" });
	await used.move();
	expect(readFileSync(join(used.data, "extras/browser/profile/Local State"), "utf8")).toBe("new");
	expect(problems(used.data)).toEqual([]);

	const runs = old({ "arbor/x": "" }, { ...profile, "arbor-browser/lockfile": "" });
	await runs.move();
	expect(files(runs.data)).toEqual([]);
	expect(problems(runs.data)[0]).toContain("still open");
});

test("nothing old, nothing said", async () => {
	const it = old({});
	expect(await it.move()).toBe("");
	mkdirSync(join(it.data, "data"));
	expect(await it.move()).toBe("");
});

test("of two windows at once one moves; one that broke off is done again", async () => {
	const it = old(session("a", [user("Hello")]));
	const said = await Promise.all([it.move(), it.move()]);
	expect(said.filter(Boolean)).toHaveLength(1);
	expect(it.made.adopted).toHaveLength(1);

	const lock = (pid: string) => {
		const again = old(session("a", [user("Hello")]));
		writeFileSync(join(again.data, "moving"), pid);
		return again.move();
	};
	expect(await lock(String(process.ppid))).toBe("");
	expect(await lock("")).toBe("");
	expect(await lock("2147483646")).toContain("moved 1 session over");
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
