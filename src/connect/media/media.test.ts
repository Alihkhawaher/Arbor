import { afterAll, afterEach, beforeAll, expect, test } from "bun:test";
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, readdirSync, readFileSync, statSync, writeFileSync } from "node:fs";
import http, { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { join, resolve } from "node:path";
import { isOutside, type ModelInfo, type Tool, type ToolContext, type ToolResult } from "../../api";
import { MODEL, madeUpContext, madeUpHost, madeUpSession, tempFolder } from "../../testing";
import type { Fields } from "../util";
import { VaultStore } from "../vault/store";
import { plainType, typeByName, typeOf } from "./kinds";
import { MediaTools } from "./make";
import { Offers } from "./offers";
import { asksToRead, placeFor, save } from "./places";

const KEY = "made-up-key-0123456789";
const PNG = Buffer.from(
	"iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR4nGP4z8DwHwAFAAH/iZk9HQAAAABJRU5ErkJggg==", "base64",
);
const WAV = Buffer.concat([
	Buffer.from("RIFF\x24\0\0\0WAVEfmt \x10\0\0\0\x01\0\x01\0\x40\x1f\0\0\x80\x3e\0\0\x02\0\x10\0data\0\0\0\0", "latin1"),
	Buffer.alloc(2000),
]);
const hasFfmpeg = (() => {
	try {
		return !!execFileSync("ffmpeg", ["-version"], { stdio: "pipe" });
	} catch {
		return false;
	}
})();

interface Asked { method: string; page: string; key: string; type: string; body: string; json: Fields }

/** A made-up server with OpenAI's media endpoints. `ways` changes what it does. */
class MadeUpServer {
	asked: Asked[] = [];
	ways: {
		plain?: boolean; link?: boolean; error?: string; noEvents?: boolean; fails?: boolean; hangs?: boolean; video?: Buffer;
		unnamed?: boolean; lists?: number | "never"; locked?: boolean;
		off?: string[]; // Its owner turned these kinds of work off.
	} = {};
	private readonly server = http.createServer((ask: any, answer: any) => void this.answer(ask, answer));
	url = "";

	async start() {
		await new Promise<void>((done) => void this.server.listen(0, "127.0.0.1", done));
		this.url = `http://127.0.0.1:${(this.server.address() as AddressInfo).port}/v1`;
	}

	stop() {
		this.server.closeAllConnections();
		this.server.close();
	}

	private async answer(ask: any, answer: any) {
		const parts: Buffer[] = [];
		for await (const part of ask) parts.push(part);
		const body = Buffer.concat(parts).toString("latin1");
		const type = String(ask.headers["content-type"] ?? "");
		const page = ask.url.replace("/v1/", "");
		const json: Fields = type.includes("json") ? JSON.parse(body) : {};
		this.asked.push({ method: ask.method, page, key: ask.headers.authorization ?? "", type, body, json });
		const send = (status: number, value: unknown, headers: Record<string, string> = {}) => {
			answer.writeHead(status, { "content-type": "application/json", ...headers });
			answer.end(Buffer.isBuffer(value) ? value : JSON.stringify(value));
		};
		const refuse = (status: number, message: string, param?: string) => send(status, { error: { message, param } });
		const stream = (events: [string, unknown][]) => {
			answer.writeHead(200, { "content-type": "text/event-stream", "x-media-model": String(json.model ?? "") });
			for (const [event, data] of events) answer.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`);
			answer.end("data: [DONE]\n\n");
		};
		const { ways } = this;
		if (page === "models") {
			if (ways.lists === "never") return;
			if (ways.locked) return refuse(401, "Which key?");
			if (ways.lists) await new Promise((done) => setTimeout(done, ways.lists as number));
			const rows = [
				{
					id: "painter",
					media: {
						kind: "image", can: ["generate", "edit"], endpoint: "/v1/images/generations", loaded: true,
						seconds: { load: 4, run: 9 },
					},
				},
				{
					id: "speaker",
					media: {
						kind: "speech", can: ["speak"], voices: ["noor", "sam"], default_voice: "noor",
						response_formats: ["wav", "flac"],
					},
				},
				{ id: "ears", media: { endpoint: "/v1/audio/transcriptions" } },
				{ id: "filmer", media: { endpoint: "videos", loaded: false } }, { id: "chatter" },
			];
			const on = rows.filter(({ media }) => !ways.off?.includes(String((media as Fields | undefined)?.kind)));
			return send(200, { data: ways.unnamed ? [{ id: "whisper-1" }, { id: "gpt-image-1" }, { id: "gpt-9" }] : on });
		}
		if (page === "picture.png") return send(200, PNG, { "content-type": "image/png" });
		if (ways.hangs) return;
		if (ways.error) return refuse(400, `${ways.error} ${ask.headers.authorization}`, ways.error.split(" ")[0]);
		const isStream = json.stream === true || json.stream_format === "sse" || body.includes('name="stream"');
		if (ways.plain && isStream) return refuse(400, "Unknown field", json.stream_format ? "stream_format" : "stream");
		if (page.startsWith("images/")) {
			if (ways.off?.includes("image")) return send(501, { error: { type: "not_supported_error", message: "Pictures are turned off here." } });
			if (json.model === "nobody") return refuse(404, "No such model: nobody");
			const row = ways.link ? { url: `${this.url}/picture.png` } : { b64_json: PNG.toString("base64") };
			if (!isStream) return send(200, { data: [row, row].slice(0, Number(json.n ?? 1)) });
			const what = page === "images/edits" ? "image_edit" : "image_generation";
			return stream([
				["progress", { phase: "drawing", step: 1, steps: 4 }], ["progress", { phase: "drawing", step: 1, steps: 4 }],
				[`${what}.completed`, row],
			]);
		}
		if (page === "audio/speech") {
			if (!isStream) return send(200, WAV, { "content-type": "audio/wav" });
			return stream([
				["speech.audio.delta", { audio: WAV.subarray(0, 99).toString("base64") }],
				["speech.audio.delta", { audio: WAV.subarray(99).toString("base64") }], ["speech.audio.done", {}],
			]);
		}
		if (page === "audio/transcriptions") {
			if (!isStream) return send(200, { text: " Good morning. " });
			return stream([
				["transcript.text.delta", { delta: "Good " }], ["transcript.text.delta", { delta: "day" }],
				["transcript.text.done", { text: "Good day." }],
			]);
		}
		const job = { id: "v 1", status: "queued", expected_seconds: 1 };
		if (page === "videos") return send(200, job);
		if (ask.method === "DELETE") return send(200, {});
		const end = ways.fails ? { ...job, status: "failed", error: { message: "Too dark." } } : { ...job, status: "completed" };
		if (page === "videos/v%201/events")
			return ways.noEvents ? refuse(404, "Not found") : stream([
				["video", { ...job, status: "in_progress", progress: 40 }], ["video", end],
			]);
		if (page === "videos/v%201") return send(200, end);
		if (page.startsWith("videos/v%201/content"))
			return send(200, ways.video ?? Buffer.from("\0\0\0\x18ftypisom made up", "latin1"), { "content-type": "video/mp4" });
		refuse(404, `No page ${page}`);
	}
}

const server = new MadeUpServer();
let vault: VaultStore;
beforeAll(async () => {
	await server.start();
	vault = new VaultStore(tempFolder(), undefined, undefined, async () => Buffer.alloc(32, 7));
});
afterEach(() => {
	server.asked = [];
	server.ways = {};
});
afterAll(() => {
	server.stop();
	vault.close();
	(globalThis as unknown as { Bun: { gc(now: boolean): void } }).Bun.gc(true);
});

const wait = async (is: () => unknown) => {
	for (let turn = 0; turn < 200 && !is(); turn++) await new Promise((done) => setTimeout(done, 10));
};

/** A session at the made-up server, with the tools that it gets once the list is there. */
async function open(
	{ takes = ["image"], url = server.url, settings = {}, count = 8 }: {
		takes?: ModelInfo["takes"]; url?: string; settings?: Fields; count?: number;
	} = {}
) {
	const host = madeUpHost({
		settings: { "media.server": "", "media.folder": "media", "media.ffmpeg": "", ...settings } as Record<string, string>,
	});
	const provider = { id: "mine", name: "Mine", known: "custom", values: { url }, secrets: ["key"] };
	host.providers = () => [provider];
	host.server = async () => ({ provider, secrets: { key: KEY } });
	host.models = async () => [
		{ ...MODEL, id: "own", takes, context: 32_000 },
		{ ...MODEL, id: "watcher", name: "The watcher", takes: ["image", "video", "audio"] },
	];
	const context = madeUpContext({ model: { provider: "mine", model: "own" } }, host);
	const media = new MediaTools(tempFolder(), vault);
	media.start(host);
	const all = () => new Map(media.tools(context.session).map((tool): [string, Tool] => [tool.name, tool]));
	await wait(() => all().size >= count);
	const call = async (name: string, args: Fields, at: ToolContext = context): Promise<ToolResult> => {
		const tool = all().get(name);
		if (!tool) throw new Error(`There is no ${name}`);
		await tool.check(args, at);
		return tool.run(args, at);
	};
	const last = (page: string) => server.asked.findLast((ask) => ask.page.startsWith(page)) as Asked;
	return { host, context, media, all, call, last, folder: context.session.folder };
}

test("a file's kind: by its bytes, by its name", () => {
	expect(typeOf(PNG)).toBe("image/png");
	expect(typeOf(WAV)).toBe("audio/wav");
	expect(typeOf(Buffer.from("\0\0\0\x18ftypM4A ", "latin1"))).toBe("audio/mp4");
	expect(typeOf(Buffer.from([0xff, 0xf1, 0x50]))).toBe("audio/aac");
	expect(typeOf(Buffer.from([0xff, 0xfb, 0x50]))).toBe("audio/mpeg");
	expect(typeOf(Buffer.from("hello"))).toBe("");
	expect([
		typeByName("a/B.JPEG"), typeByName("x.ts.txt"), typeByName("png"), plainType("audio/x-wav"),
	]).toEqual(["image/jpeg", "", "", "audio/wav"]);
});

test("files are saved in the session's folder only, and never over another", () => {
	const context = madeUpContext();
	const { folder } = context.session;
	const at = (given: string, words = "A cat, قطة, in São Paulo!") => save(
		[{ type: "image/png", bytes: PNG, name: "" }], placeFor(context, "media", given, words, "picture"),
	)[0];
	writeFileSync(join(folder, "cat.png"), "mine");
	mkdirSync(join(folder, "sub"));
	mkdirSync(join(folder, ".git"));
	expect(at("cat.png")).toBe(join(folder, "cat-2.png"));
	expect(at("cat.jpg")).toBe(join(folder, "cat-3.png"));
	expect(at("new/v1.2 cat")).toBe(join(folder, "new", "v1.2 cat.png"));
	expect(at("sub").startsWith(join(folder, "sub", "a-cat-in-sao-paulo-2"))).toBe(true);
	expect(at("").startsWith(join(folder, "media", "a-cat-"))).toBe(true);
	expect(at("", "قطة").startsWith(join(folder, "media", "picture-2"))).toBe(true);
	expect(readFileSync(join(folder, "cat.png"), "utf8")).toBe("mine");
	for (const bad of ["../x", "sub/../../x", resolve(folder, "..", "x"), ".git/x"]) expect(() => at(bad)).toThrow();
	if (process.platform === "win32")
		for (const bad of ["a:b", "sub/x:y", "//server/share/x", "NUL"]) expect(() => at(bad)).toThrow();
});

test("files are shown to the user from anywhere on this computer, and the model gets their names alone", async () => {
	const { context, call, all, folder } = await open();
	const other = tempFolder();
	for (const path of [join(folder, "a.png"), join(folder, "a.html"), join(other, "Tide table.pdf")]) writeFileSync(path, "made up");
	const show = all().get("show_media")!;
	const asks = async (paths: unknown, at = context) => (await show.check({ paths }, at)).needs!.map(({ why }) => why);
	const paths = ["a.png", join(other, "Tide table.pdf")];
	expect(await asks(paths)).toEqual([]);
	expect(await call("show_media", { paths, caption: "The tides" })).toEqual({
		ok: true, text: "The user sees in the chat: a.png, Tide table.pdf", files: [join(folder, "a.png"), paths[1]], show: { caption: "The tides" },
	});
	expect((await call("show_media", { paths: "a.png" })).show).toEqual({ caption: "" });
	const secure = madeUpContext({ ...context.session, asking: "secure" }, context.host);
	expect([(await asks(["a.png"], secure)).length, (await asks(paths, secure)).length]).toEqual([0, 1]);
	if (process.platform === "win32") expect((await asks(["\\\\server\\share\\a.png"]))[0]).toContain("another computer");
	expect((await call("show_media", { paths: [] })).text).toContain("at least one");
	expect((await call("show_media", { paths: ["a.html"] })).text).toContain("show_visual");
	expect((await call("show_media", { paths: ["gone.png"] })).text).toContain("There is no file");
});

test("reading outside of the folder asks, but not for what the user gave", () => {
	const context = madeUpContext();
	const other = join(tempFolder(), "a.png");
	const ask = (path: string) => asksToRead(context, [path]);
	expect(ask("a.png")).toEqual([]);
	expect(ask(other)[0].again?.keys[0]).toMatch(/^read:/);
	expect(ask(other)[0].beyond).toBe(true); // Secure refuses it.
	expect(ask(join(context.host.data, "secret.png"))[0].always).toBe(true);
	context.host.files.push(other);
	expect(ask(other)).toEqual([]);
	expect(ask(join(context.host.data, "sessions", context.session.id, "a.png"))).toEqual([]);
});

test("the tools are those the server has a model for, and the list is the server's own", async () => {
	const { all, call, media, context, host } = await open();
	expect([...all().keys()]).toEqual([
		"read_media", "show_media", "list_media_models", "generate_image", "edit_image", "generate_speech", "transcribe_audio", "generate_video",
	]);
	// What a server says is a word from outside, a file of the user's isn't.
	expect([...all().values()].filter((tool) => !isOutside(tool)).map(({ name }) => name)).toEqual(["read_media", "show_media"]);
	const { text } = await call("list_media_models", {});
	expect(text.split("\n")).toHaveLength(4);
	expect(text).toContain(
		'painter: {"kind":"image","can":["generate","edit"],"endpoint":"/v1/images/generations","loaded":true,'
			+ '"seconds":{"load":4,"run":9}}'
	);
	expect(server.asked.every(({ key }) => key === `Bearer ${KEY}`)).toBe(true);
	// Of what a server says the tools have the names alone, and at once from what was kept.
	const named = (name: string) => ((all().get(name)!.schema.properties as Record<string, Fields>).model.description as string).split(". ")[0];
	const words = ["generate_image", "edit_image", "generate_speech", "transcribe_audio", "generate_video"].map(named);
	expect(words.map((one) => one.replace("The model that does it: ", ""))).toEqual(["painter", "painter", "speaker", "ears", "filmer"]);
	expect(JSON.stringify([...all().values()])).not.toContain("noor");
	server.ways.unnamed = true;
	expect((await call("list_media_models", {})).text).toBe(
		"The server doesn't say what its models do. Its models: whisper-1, gpt-image-1, gpt-9"
	);
	expect([...all().keys()]).toEqual(["read_media", "show_media", "list_media_models", "generate_image", "edit_image", "transcribe_audio"]);
	expect(named("generate_image")).toBe("The model that does it: gpt-image-1");
	host.providers = () => [];
	expect(media.tools(context.session).map(({ name }) => name)).toEqual(["read_media", "show_media"]);
});

test("the first turn with a new provider has its tools, and a server that says nothing costs a short time once", async () => {
	const host = madeUpHost({ settings: { "media.server": "", "media.folder": "media", "media.ffmpeg": "" } });
	const provider = { id: "mine", name: "Mine", known: "custom", values: { url: server.url }, secrets: ["key"] };
	host.server = async () => ({ provider, secrets: { key: KEY } });
	const { session } = madeUpContext({ model: { provider: "mine", model: "own" } }, host);
	const open = () => {
		const media = new MediaTools(tempFolder(), vault);
		media.start(host);
		return media;
	};
	/** How long a turn waits, and how many tools it has then. */
	const turn = async (media: MediaTools) => {
		const began = performance.now();
		await media.ready(session);
		return { time: performance.now() - began, tools: media.tools(session).length };
	};

	// Saved while Arbor runs, and the first message comes at once.
	const first = open();
	expect(await turn(first)).toMatchObject({ tools: 2 });
	expect(server.asked).toEqual([]);
	server.ways.lists = 300;
	host.providers = () => [provider];
	first.renew("providers");
	await wait(() => server.asked.length);
	expect(server.asked.length).toBe(1); // Before anybody gathers tools.
	const began = await turn(first);
	expect(began.tools).toBe(8);
	expect(began.time).toBeLessThan(1500);
	expect((await turn(first)).time).toBeLessThan(100);
	expect(server.asked.length).toBe(1);

	// Asked when Arbor starts, without a word from anybody.
	server.asked = [];
	const second = open();
	await wait(() => server.asked.length);
	expect(server.asked.length).toBe(1);
	expect((await turn(second)).tools).toBe(8);

	server.ways.lists = "never";
	const third = open();
	const off = await turn(third);
	expect(off.tools).toBe(2);
	expect(off.time).toBeGreaterThan(1500);
	expect(off.time).toBeLessThan(3000);
	expect((await turn(third)).time).toBeLessThan(100);
	// Settings and secrets change all the time, and no turn waits again for that.
	const { length } = server.asked;
	third.renew("settings");
	third.renew("vault");
	expect((await turn(third)).time).toBeLessThan(100);
	expect(server.asked.length).toBe(length);
	// It is there now, and the user saves it again.
	server.ways.lists = 0;
	third.renew("providers");
	expect((await turn(third)).tools).toBe(8);
	for (const media of [first, second, third]) media.stop();
}, 20_000);

test("a server that refused the key is asked again once there is another", async () => {
	server.ways.locked = true;
	const { media, context, all } = await open({ count: 1 });
	await media.ready(context.session);
	await wait(() => server.asked.length);
	expect(all().size).toBe(2);
	server.ways.locked = false;
	await media.ready(context.session);
	expect(all().size).toBe(2); // Not before something changed: it would be refused again.
	media.renew("vault");
	await media.ready(context.session);
	expect(all().size).toBe(8);
	const { length } = server.asked;
	media.renew("vault"); // What has answered isn't asked again for every change.
	media.renew("settings");
	await new Promise((done) => setTimeout(done, 100));
	expect(server.asked.length).toBe(length);
	media.stop();
});

test("a media server typed into the settings is asked at once", async () => {
	const { host, media, context, all } = await open({ url: "", count: 1 });
	expect(server.asked).toEqual([]);
	const { setting } = host;
	host.setting = (key) => (key === "media.server" ? server.url : setting(key));
	media.renew("settings");
	await media.ready(context.session);
	expect(all().size).toBe(8);
	media.stop();
});

test("a session whose server has nothing gets the one in the settings, with its key from the vault", async () => {
	await vault.set("media/key", "another-made-up-key", "the test");
	const { call } = await open({ url: "", settings: { "media.server": server.url.replace("http://", "").replace("/v1", "/") } });
	expect((await call("generate_image", { prompt: "A cat", model: "painter" })).ok).toBe(true);
	expect(server.asked.every(({ key }) => key === "Bearer another-made-up-key")).toBe(true);
});

/** Sessions at the provider "chat", which has nothing for media, beside these providers, each with a key of its own. */
async function beside(urls: Record<string, string>, setting = "") {
	const host = madeUpHost({ settings: { "media.server": setting, "media.folder": "media", "media.ffmpeg": "" } });
	const all = Object.entries({ chat: "http://127.0.0.1:9/v1", ...urls }).map(
		([id, url]) => ({ id, name: id, known: "custom", values: { url }, secrets: ["key"] })
	);
	host.providers = () => all;
	host.server = async (id) => ({ provider: all.find((one) => one.id === id)!, secrets: { key: `key-of-${id}` } });
	const context = madeUpContext({ model: { provider: "chat", model: "own" } }, host);
	const media = new MediaTools(tempFolder(), vault);
	media.start(host);
	await media.ready(context.session);
	const names = () => media.tools(context.session).map(({ name }) => name);
	const call = async (name: string, args: Fields = {}) => media.tools(context.session).find((tool) => tool.name === name)!.run(args, context);
	return { host, context, media, names, call };
}

test("a provider that says it makes media serves every session, with its own key, and one that only lists names doesn't", async () => {
	const { names, call, media } = await beside({ omni: server.url });
	expect(names()).toHaveLength(8);
	expect((await call("list_media_models")).text).toMatch(/^painter: /); // One server: nobody has to be told apart.
	for (const model of ["painter", "omni/painter"]) {
		expect(await call("generate_image", { prompt: "A cat", model })).toMatchObject({ ok: true });
		expect(server.asked.at(-1)!.json.model).toBe("painter");
	}
	expect(new Set(server.asked.map(({ key }) => key))).toEqual(new Set(["Bearer key-of-omni"]));
	server.ways.unnamed = true;
	const other = await beside({ omni: server.url });
	expect(other.names()).toEqual(["read_media", "show_media"]);
	const { length } = server.asked;
	other.names(); // It said that it has none, so not every turn asks it again.
	expect(server.asked.length).toBe(length);
	for (const one of [media, other.media]) one.stop();
});

test("several media servers: the one in the settings goes first, the list says whose a model is, and one that is off is named", async () => {
	const [second, third] = [new MadeUpServer(), new MadeUpServer()];
	for (const one of [second, third]) await one.start();
	await vault.set("media/key", "key-of-the-setting", "the test");
	const { call, names, media } = await beside({ omni: server.url, studio: third.url }, second.url);
	expect(names()).toHaveLength(8);
	const { text } = await call("list_media_models");
	expect(text.split("\n").map((line) => line.split(":")[0])).toEqual(
		["media", "omni", "studio"].flatMap((name) => ["painter", "speaker", "ears", "filmer"].map((id) => `${name}/${id}`))
	);
	const asked = () => [second, server, third].map((one) => one.asked.filter(({ page }) => page.startsWith("audio/")).length);
	const speak = (model: string) => call("generate_speech", { text: "Hello", model });
	for (const [model, counts] of [["speaker", [1, 0, 0]], ["omni/speaker", [1, 1, 0]], ["studio/speaker", [1, 1, 1]], ["media/speaker", [2, 1, 1]]] as const) {
		expect(await speak(model)).toMatchObject({ ok: true });
		expect([model, asked()]).toEqual([model, [...counts]]);
	}
	expect(third.asked.at(-1)!.json).toMatchObject({ model: "speaker", voice: "noor" });
	const keysOf = (one: MadeUpServer) => [...new Set(one.asked.map(({ key }) => key))];
	expect([second, server, third].map(keysOf)).toEqual([["Bearer key-of-the-setting"], ["Bearer key-of-omni"], ["Bearer key-of-studio"]]);
	// A model that nobody has is refused by the server it was named with, and the answer has what there is.
	const wrong = await call("generate_image", { prompt: "A cat", model: "omni/nobody" });
	expect(wrong.text).toContain("No such model: nobody");
	expect(wrong.text).toContain("studio/painter: ");
	expect(server.asked.some(({ json }) => json.model === "nobody")).toBe(true);
	third.stop();
	const left = (await call("list_media_models")).text.split("\n");
	expect(left[0]).toMatch(/^studio can't be asked now: /);
	expect(left).toHaveLength(9);
	expect(await speak("speaker")).toMatchObject({ ok: true });
	for (const one of [media, second]) one.stop();
});

test("of two providers at one address a session has the key of its own, and the title says when it is another server than its own", async () => {
	const { host, context, media, call } = await beside({ first: server.url, second: server.url });
	const titleFor = (name: string, args: Fields) => (
		media.tools(context.session).find((tool) => tool.name === name)!.check(args, context) as { title: string }
	).title;
	const picture = { prompt: "A cat", model: "painter" };
	host.providers().find(({ id }) => id === "first")!.name = "Omni Server";
	expect(titleFor("generate_image", picture)).toBe("Make a picture with Omni Server: A cat");
	expect(titleFor("transcribe_audio", { path: "talk.mp3", model: "ears" })).toBe("Write down what is said in talk.mp3 with Omni Server");
	context.session.model = { provider: "second", model: "own" };
	expect(titleFor("generate_image", picture)).toBe("Make a picture: A cat");
	server.asked = [];
	expect(await call("generate_image", picture)).toMatchObject({ ok: true });
	await call("list_media_models");
	expect(new Set(server.asked.map(({ key }) => key))).toEqual(new Set(["Bearer key-of-second"]));
	host.settings["media.server"] = server.url.replace("127.0.0.1", "localhost");
	media.renew("settings");
	await media.ready(context.session);
	expect(titleFor("generate_image", picture)).toBe(`Make a picture with ${new URL(server.url).host.replace("127.0.0.1", "localhost")}: A cat`);
	media.stop();
});

test("a name from the list goes to the server that the list says, also when another has a model of just that name", async () => {
	const seen: string[] = [];
	const list = async (name: string, ...ids: string[]) => {
		const server = createServer(async (asked, answer) => {
			let body = "";
			for await (const part of asked) body += part;
			if (asked.method === "POST") seen.push(`${name} ${JSON.parse(body).model}`);
			const media = { endpoint: "images/generations" };
			const data = asked.method === "POST" ? [{ b64_json: PNG.toString("base64") }] : ids.map((id) => ({ id, media }));
			answer.writeHead(200, { "content-type": "application/json" }).end(JSON.stringify({ data }));
		});
		await new Promise<void>((done) => server.listen(0, "127.0.0.1", done));
		return { url: `http://127.0.0.1:${(server.address() as AddressInfo).port}/v1`, stop: () => server.close() };
	};
	const [many, openai] = [await list("many", "openai/painter", "painter"), await list("openai", "painter")];
	const both = await beside({ openai: openai.url }, many.url);
	const names = (await both.call("list_media_models")).text.split("\n").map((line) => line.split(":")[0]);
	expect(names).toEqual(["media/openai/painter", "media/painter", "openai/painter"]);
	// With one server the list has the ids alone.
	const one = await beside({}, many.url);
	for (const [at, model] of [...names.map((name) => [both, name] as const), [both, "painter"], [one, "openai/painter"], [one, "painter"]] as const)
		expect(await at.call("generate_image", { prompt: "A cat", model })).toMatchObject({ ok: true });
	expect(seen).toEqual(["many openai/painter", "many painter", "openai painter", "many painter", "many openai/painter", "many painter"]);
	for (const each of [both.media, one.media, many, openai]) each.stop();
});

test("a media server at the address of a provider has that one's key as long as it has none for this address", async () => {
	await vault.set("media/key", null, "the test");
	const { call, media } = await beside({ omni: server.url }, server.url);
	expect((await call("list_media_models")).text).toMatch(/^painter: /);
	expect(new Set(server.asked.map(({ key }) => key))).toEqual(new Set(["Bearer key-of-omni"]));
	media.stop();
	// The same when its own was given for another address.
	await vault.set("media/key", "key-of-another", "the test");
	const other = await beside({ omni: server.url }, "http://127.0.0.1:9/v1");
	server.asked = [];
	other.host.settings["media.server"] = server.url;
	other.media.renew("settings");
	await other.media.ready(other.context.session);
	await wait(() => server.asked.length);
	expect(new Set(server.asked.map(({ key }) => key))).toEqual(new Set(["Bearer key-of-omni"]));
	other.media.stop();
	await vault.set("media/key", null, "the test");
});

test("in Secure there is no media server of the user's network, but the one that its model is on", async () => {
	for (const [urls, setting] of [[{ omni: server.url }, ""], [{}, server.url]] as const) {
		const { media, host, names } = await beside(urls, setting);
		expect(names()).toHaveLength(8);
		const secure = madeUpContext({ model: { provider: "chat", model: "own" }, asking: "secure" }, host);
		expect(media.tools(secure.session).map(({ name }) => name)).toEqual(["read_media", "show_media"]);
		// The switch came during a turn, with the tools that it began with.
		const { length } = server.asked;
		const make = media.tools(madeUpSession({ model: { provider: "chat", model: "own" } })).find(({ name }) => name === "generate_image")!;
		expect((await make.run({ prompt: "A cat", model: "painter" }, secure)).ok).toBe(false);
		expect(server.asked.length).toBe(length);
		if (urls.omni) expect(media.tools(madeUpSession({ model: { provider: "omni", model: "x" }, asking: "secure" }))).toHaveLength(8);
		media.stop();
	}
});

test("a media server is an address of the web, as people type it; anything else counts as none", async () => {
	for (const [typed, url] of [
		[" localhost:1234/ ", "http://localhost:1234/v1"], ["one.example:8443/v1/models", "https://one.example:8443/v1"],
		["odd://one.example", ""], ["file:///etc", ""], ["one example", ""], ["", ""],
	]) {
		const offers = new Offers(join(tempFolder(), "media-models.json"), vault) as any;
		offers.host = madeUpHost({ settings: { "media.server": typed } }); // Without a start: nobody is asked.
		expect(offers.ofSettings(), typed).toBe(url);
	}
});

/** A server that only writes down which key it was sent. */
async function serve(name: string, seen: string[], list = "[]") {
	const server = createServer((asked, answer) => {
		const { authorization = "no key" } = asked.headers;
		seen.push(`${name} ${authorization}`);
		answer.writeHead(authorization === "no key" && list === "[]" ? 401 : 200, { "content-type": "application/json" }).end(`{"data": ${list}}`);
	});
	await new Promise<void>((done) => server.listen(0, "127.0.0.1", done));
	return { url: `http://127.0.0.1:${(server.address() as AddressInfo).port}/v1`, stop: () => server.close() };
}

test("a provider that gets another address while its key is read: the old address never gets the new key", async () => {
	const seen: string[] = [];
	const [first, second] = [await serve("first", seen), await serve("second", seen)];
	const provider = (url: string) => ({ id: "mine", name: "Mine", known: "openai", values: { url }, secrets: ["key"] });
	const host = madeUpHost({ settings: { "media.server": "" } });
	let now = provider(first.url);
	host.providers = () => [now];
	host.server = async () => {
		await new Promise((done) => setTimeout(done, 20));
		now = provider(second.url);
		return { provider: now, secrets: { key: "key-of-the-second" } };
	};
	const offers = new Offers(join(tempFolder(), "media-models.json"), vault);
	offers.start(host); // Asks for the list.
	await wait(() => seen.length);
	expect(seen).toEqual(["first no key"]);
	now = provider(first.url);
	const session = madeUpSession({ model: { provider: "mine", model: "any" } });
	const { server } = await offers.server(session, new AbortController().signal, () => {}); // For a call: chosen anew.
	await server.models();
	expect(seen).toEqual(["first no key", "second Bearer key-of-the-second"]);
	for (const one of [offers, first, second]) one.stop();
});

test("what a server makes is known without asking it again, and in Secure nothing of the user's network counts", async () => {
	const seen: string[] = [];
	const server = await serve("only", seen, '[{"id": "brush", "media": {"kind": "image", "can": ["generate"]}}]');
	const host = madeUpHost({ settings: { "media.server": server.url } });
	const offers = new Offers(join(tempFolder(), "media-models.json"), vault);
	offers.start(host);
	const session = { model: null, asking: "auto" as const };
	await wait(() => offers.known(session).length);
	const asked = seen.length;
	expect(offers.known(session)).toEqual(["picture"]);
	expect(offers.known({ ...session, asking: "secure" })).toEqual([]);
	expect(seen.length).toBe(asked);
	for (const one of [offers, server]) one.stop();
});

test("the media server's address and key change while the vault answers: the old address never gets the new key", async () => {
	for (const when of ["list", "get"] as const) {
		const seen: string[] = [];
		const [first, second] = [await serve("first", seen), await serve("second", seen)];
		await vault.set("media/key", `key-of-the-first-${when}`, "the test");
		const host = madeUpHost({ settings: { "media.server": first.url } });
		let moves = false;
		const slow = async (name: string) => {
			if (!moves || name !== when) return;
			moves = false;
			host.settings["media.server"] = second.url;
			await vault.set("media/key", "key-of-the-second", "the test");
		};
		const offers = new Offers(join(tempFolder(), "media-models.json"), {
			list: async () => (await slow("list"), vault.list()),
			get: async (name: string, who: string) => (await slow("get"), vault.get(name, who)),
		} as unknown as VaultStore);
		if (when === "get") {
			offers.start(host);
			await wait(() => seen.length);
		} else (offers as unknown as { host: unknown }).host = host; // Nobody has looked yet whose key it is.
		moves = true;
		const { server } = await offers.server(madeUpSession(), new AbortController().signal, () => {});
		await server.models().catch(() => {});
		expect(moves).toBe(false);
		host.settings["media.server"] = first.url;
		await (await offers.server(madeUpSession(), new AbortController().signal, () => {})).server.models().catch(() => {});
		expect(seen.filter((one) => one.includes("first Bearer key-of-the-second"))).toEqual([]);
		expect(seen).toContain(when === "get" ? "second Bearer key-of-the-second" : "second no key");
		for (const one of [offers, first, second]) one.stop();
	}
});

test("the media server's key is for the address that it was typed in for", async () => {
	const seen: string[] = [];
	const [first, second] = [await serve("first", seen), await serve("second", seen)];
	const folder = tempFolder();
	await vault.set("media/key", "key-of-the-first", "the test");
	const host = madeUpHost({ settings: { "media.server": first.url } });
	const offers = new Offers(join(folder, "media-models.json"), vault);
	offers.start(host);
	await wait(() => seen.length);
	host.settings["media.server"] = second.url;
	offers.renew("settings");
	await wait(() => seen.length > 1);
	expect(seen).toEqual(["first Bearer key-of-the-first", "second no key"]);
	const { server } = await offers.server(madeUpSession(), new AbortController().signal, () => {});
	expect(await server.models().catch(String)).toContain(`was given for ${new URL(first.url).origin}`);
	expect(readFileSync(join(folder, "media-key.json"), "utf8")).not.toContain("key-of-the-first");

	await vault.set("media/key", "key-of-the-second", "the test"); // Typed in again.
	offers.renew("vault");
	await wait(() => seen.at(-1)?.includes("Bearer"));
	expect(seen.at(-1)).toBe("second Bearer key-of-the-second");
	for (const one of [offers, first, second]) one.stop();
});

test("a picture: streamed, plain, by its address, several", async () => {
	const { call, last, context, folder } = await open();
	const made = await call("generate_image", {
		prompt: "A red cat", model: "painter", size: "64x64", path: "cat", extra: { seed: 7, model: "other", stream: false },
	});
	expect(made).toEqual({
		ok: true, text: `Saved: cat.png (image/png, ${PNG.length} B)\nModel: painter`, files: [join(folder, "cat.png")],
	});
	expect(readFileSync(join(folder, "cat.png"))).toEqual(PNG);
	expect(last("images").json).toEqual({
		seed: 7, model: "painter", prompt: "A red cat", size: "64x64", stream: true, partial_images: 0,
	});
	expect((context as any).shown).toBe("Picture: drawing, 25%\n");
	server.ways = { plain: true, link: true };
	expect(
		(await call("generate_image", { prompt: "Two cats", model: "painter", n: "2", path: "two" })).files
	).toEqual([join(folder, "two-1.png"), join(folder, "two-2.png")]);
	expect(last("images").json).toEqual({ model: "painter", prompt: "Two cats", n: 2 });
	expect(last("picture.png").key).toBe(`Bearer ${KEY}`);
});

test("a refused call gives the server's words, without the key, and the models when the model may be wrong", async () => {
	const { call } = await open();
	const none = await call("generate_image", { prompt: "A cat" });
	expect(none.ok).toBe(false);
	expect(none.text).toMatch(/^Name the model that suits best. There are:\npainter: /);
	expect(none.text).not.toContain("speaker");
	expect(server.asked.some(({ page }) => page.startsWith("images"))).toBe(false);
	expect((await call("generate_image", { prompt: "A cat", model: "nobody" })).text).toMatch(
		/^The media server refused this \(404\): No such model: nobody\nName the model/
	);
	server.ways.error = "size is too large";
	const { ok, text } = await call("generate_image", { prompt: "A cat", model: "painter" });
	expect({ ok, text }).toEqual({ ok: false, text: "The media server refused this (400, field size): size is too large …" });
	expect((await call("generate_image", { model: "painter" })).text).toBe("Give prompt as well.");
	await expect(call("generate_image", { prompt: "A cat", model: "painter", path: "../x" })).rejects.toThrow("outside");
});

test("other models than a chat began with are told at its end, and only for the tools it has", async () => {
	const { media, context: { session }, call, host } = await open();
	const { now } = media.news(session, null)!;
	expect(now).toBe("Pictures: painter\nChanging pictures: painter\nSpeech: speaker\nWriting down speech: ears\nVideos: filmer");
	expect(media.news(session, now)).toBeNull();
	server.ways.off = ["image"];
	await call("list_media_models", {});
	const { now: later, says } = media.news(session, now)!;
	expect(says).toBe("The media models are others now than you know of. Pictures: none. Changing pictures: none. Speech: speaker. Writing down speech: ears. Videos: filmer.");
	expect(media.news(session, later)).toBeNull();
	// A chat without a tool for pictures hears nothing of them; what is back is told again.
	server.ways.off = [];
	await call("list_media_models", {});
	expect(media.news(session, "Speech: speaker")).toBeNull();
	expect(media.news(session, later)!.now).toBe(now);
	host.providers = () => [];
	expect(media.news(session, null)).toBeNull();
});

test("a kind of work that is turned off: its words, no second try, and the list anew before the next request", async () => {
	const { all, call, context } = await open();
	// As a chat has it that began before.
	const painter = all().get("generate_image")!;
	const paint = () => painter.run({ prompt: "A cat", model: "painter" }, context);
	const asked = () => server.asked.splice(0).map(({ page }) => page);
	const listed = () => wait(() => server.asked.some(({ page }) => page === "models"));
	asked();
	server.ways.off = ["image"];
	const { ok, text } = await paint();
	expect(ok).toBe(false);
	expect(text.startsWith("The media server refused this (501): Pictures are turned off here.")).toBe(true);
	expect(text).toContain("Tell the user");
	await listed();
	expect(asked()).toEqual(["images/generations", "models"]);
	await wait(() => !all().has("generate_image"));
	expect(all().has("generate_image")).toBe(false);
	expect((await paint()).text).toBe(text);
	expect(asked()).toEqual(["models"]);
	expect((await call("generate_speech", { text: "Hello", model: "speaker" })).ok).toBe(true);
	expect(asked()).toEqual(["models", "audio/speech"]);
	server.ways.off = [];
	expect((await paint()).ok).toBe(true);
	expect(asked()).toEqual(["models", "images/generations"]);
	expect((await paint()).ok).toBe(true);
	expect(asked()).toEqual(["images/generations"]);
});

test("pictures are changed: one as `image`, several as `image[]`, with a mask", async () => {
	const { call, last, folder } = await open();
	for (const name of ["a.png", "b.png"]) writeFileSync(join(folder, name), PNG);
	expect((await call("edit_image", { prompt: "Make it blue", images: "a.png", mask: "b.png", model: "painter" })).ok).toBe(true);
	const { body, type } = last("images/edits");
	expect(type).toMatch(/^multipart\/form-data; boundary=/);
	expect(body).toContain('name="image"; filename="a.png"');
	expect(body).toContain('name="mask"; filename="b.png"');
	expect(body).toContain('name="prompt"\r\n\r\nMake it blue\r\n');
	server.ways.plain = true;
	expect((await call("edit_image", { prompt: "Join them", images: ["a.png", "b.png"], model: "painter" })).ok).toBe(true);
	expect(last("images/edits").body.match(/name="image\[\]"/g)).toHaveLength(2);
	expect(last("images/edits").body).not.toContain('name="stream"');
	await expect(call("edit_image", { prompt: "x", images: ["none.png"], model: "painter" })).resolves.toMatchObject({ ok: false });
});

test("speech: in the model's own voice and a format it has, streamed or not", async () => {
	const { call, last, folder } = await open();
	const { files } = await call("generate_speech", {
		text: "Good day", model: "speaker", language: "ar-SA", speed: 1.5, path: "day",
	});
	expect(files).toEqual([join(folder, "day.wav")]);
	expect(readFileSync(join(folder, "day.wav"))).toEqual(WAV);
	expect(last("audio").json).toEqual({
		model: "speaker", input: "Good day", voice: "noor", response_format: "flac", language: "ar-SA", speed: 1.5,
		stream_format: "sse",
	});
	server.ways.plain = true;
	expect(
		(await call("generate_speech", { text: "Good day", model: "unknown", voice: "sam", format: "wav", path: "day" })).files
	).toEqual([join(folder, "day-2.wav")]);
	expect(last("audio").json).toEqual({ model: "unknown", input: "Good day", voice: "sam", response_format: "wav" });
});

test("a transcript: streamed or not, in plan mode too", async () => {
	const { call, last, folder, all, context } = await open();
	writeFileSync(join(folder, "a.wav"), WAV);
	expect(
		await call("transcribe_audio", { path: "a.wav", model: "ears", language: "en" })
	).toEqual({ ok: true, text: "Good day.\n\nModel: ears" });
	expect(last("audio").body).toContain('name="language"\r\n\r\nen\r\n');
	server.ways.plain = true;
	expect((await call("transcribe_audio", { path: "a.wav", model: "ears" })).text).toBe("Good morning.\n\nModel: ears");
	const check = (name: string, args: Fields) => all().get(name)?.check(args, context) as any;
	expect(check("transcribe_audio", { path: "a.wav" })).toMatchObject({
		inPlan: true, changes: [], needs: [], title: "Write down what is said in a.wav",
	});
	expect(check("generate_speech", { text: "Hi" }).inPlan).toContain("plan mode only reads");
	expect(check("generate_speech", { text: "Hi" }).needs[0].again.keys).toEqual(["edit"]);
});

test("a video: by events, by asking, failed, stopped; the server's copy goes in each case", async () => {
	const { call, last, folder, context } = await open({ settings: { "media.ffmpeg": "no-such-ffmpeg" } });
	writeFileSync(join(folder, "a.png"), PNG);
	const gone = async () => {
		await wait(() => last("videos")?.method === "DELETE");
		expect(last("videos").method).toBe("DELETE");
		server.asked = [];
	};
	const made = await call("generate_video", { prompt: "Waves", model: "filmer", seconds: 4, image: "a.png", path: "waves" });
	expect(made.files).toEqual([join(folder, "waves.mp4")]);
	expect(made.text).toContain("may not play in the chat: This needs ffmpeg");
	expect((context as any).shown).toContain("Video: in_progress, 40%, about 1 s left\n");
	expect(server.asked.find(({ page }) => page === "videos")?.json).toEqual({
		model: "filmer", prompt: "Waves", seconds: "4",
		input_reference: { image_url: `data:image/png;base64,${PNG.toString("base64")}` },
	});
	await gone();
	server.ways.noEvents = true;
	expect(
		(await call("generate_video", { prompt: "Waves", model: "filmer", path: "waves" })).files
	).toEqual([join(folder, "waves-2.mp4")]);
	await gone();
	server.ways = { fails: true };
	expect(
		await call("generate_video", { prompt: "Night", model: "filmer" })
	).toEqual({ ok: false, text: "The video failed: Too dark." });
	await gone();
	server.ways = { hangs: true };
	const running = call("generate_image", { prompt: "Never", model: "painter" });
	await wait(() => last("images"));
	const began = Date.now();
	(context as any).stop();
	await expect(running).rejects.toThrow();
	await running.catch(() => {});
	expect(Date.now() - began).toBeLessThan(500);
});

test("a key is never sent over plain http to somewhere else", async () => {
	const { call, host } = await open();
	const provider = { ...host.providers()[0], values: { url: "http://example.com/v1" } };
	host.providers = () => [provider];
	await expect(call("read_media", { path: "x.txt" })).rejects.toThrow("no image, video or audio");
	const { MediaServer } = await import("./server");
	await expect(
		new MediaServer({ url: "http://example.com/v1", key: KEY }, new AbortController().signal).models()
	).rejects.toThrow("isn't sent to example.com without https");
});

test("a picture is shown to a model that sees, and told to one that doesn't by another it names", async () => {
	const seeing = await open();
	writeFileSync(join(seeing.folder, "a.png"), PNG);
	expect(await seeing.call("read_media", { path: "a.png" })).toEqual({
		ok: true, text: "The picture a.png.", files: [join(seeing.folder, "a.png")],
	});
	const blind = await open({ takes: [] });
	writeFileSync(join(blind.folder, "a.png"), PNG);
	const { ok, text } = await blind.call("read_media", { path: "a.png" });
	expect(ok).toBe(false);
	expect(text).toBe('You don\'t take pictures.\nThese do: watcher. Name one as "model", and it tells you what is there.');
	const asked: unknown[] = [];
	blind.host.complete = async (...all) => (asked.push(all.slice(0, 2)), "A red dot.");
	expect(
		await blind.call("read_media", { path: "a.png", model: "watcher", question: "Which colour?" })
	).toEqual({ ok: true, text: "The picture a.png.\n\nThe watcher says:\nA red dot." });
	expect(asked).toEqual([
		[
			{ provider: "mine", model: "watcher" },
			{ text: "The picture a.png.\n\nWhich colour?", files: [join(blind.folder, "a.png")] },
		],
	]);
	await expect(blind.call("read_media", { path: "none.png" })).rejects.toThrow("There is no file");
	await expect(blind.call("read_media", { path: "a.txt" })).rejects.toThrow("is no image, video or audio file");
});

/** A made-up video of 6 seconds with a tone. */
function film(folder: string, name: string, ...codecs: string[]) {
	const path = join(folder, name);
	execFileSync(
		"ffmpeg",
		[
			"-v", "error", "-f", "lavfi", "-i", "testsrc=size=320x240:rate=10:duration=6", "-f", "lavfi", "-i", "sine=duration=6",
			...codecs, "-shortest", path,
		],
	);
	return path;
}

test.if(hasFfmpeg)("a video: itself, or pictures at even times; its sound where it is heard", async () => {
	const seeing = await open();
	film(seeing.folder, "a.mkv", "-c:v", "libx264", "-c:a", "aac");
	const pictures = await seeing.call("read_media", { path: "a.mkv", pictures: 3 });
	expect(pictures.files).toHaveLength(3);
	expect(pictures.text).toContain(
		"The video a.mkv, 00:06 long.\nPictures from it, in order, at 00:01, 00:03, 00:05.\nIts sound isn't here. transcribe_audio"
	);
	expect(typeOf(readFileSync(pictures.files?.[0] ?? ""))).toBe("image/jpeg");
	expect((
		await seeing.call("read_media", { path: "a.mkv", from_seconds: 9 }).catch(String)
	)).toContain("There is nothing from 00:09");
	expect(
		await seeing.call("transcribe_audio", { path: "a.mkv", from_seconds: 1, to_seconds: 3, model: "ears" })
	).toMatchObject({ ok: true });
	expect(seeing.last("audio").body).toContain('filename="sound.mp3"');

	const watching = await open({ takes: ["image", "video", "audio"] });
	film(watching.folder, "b.webm", "-c:v", "libvpx", "-c:a", "libopus");
	const { files = [], text } = await watching.call("read_media", { path: "b.webm", from_seconds: 1, to_seconds: 5 });
	expect(files.map((file) => typeOf(readFileSync(file)))).toEqual(["video/mp4", "audio/mpeg"]);
	expect(text).toContain("It follows from 00:01 to 00:05, without sound and as small as 320x240.");
	expect(text).toContain("Its sound, from 00:01 to 00:05.");
	const deaf = await open({ takes: [] });
	film(deaf.folder, "c.mp4");
	expect((await deaf.call("read_media", { path: "c.mp4" })).text).toContain(
		"You don't take videos or pictures.\nThese do: watcher."
	);
}, 60_000);

test.if(hasFfmpeg)("a large picture is made smaller, and a made video is one that VS Code plays", async () => {
	const { call, folder } = await open();
	execFileSync(
		"ffmpeg", ["-v", "error", "-f", "lavfi", "-i", "testsrc=size=2400x1200", "-frames:v", "1", join(folder, "big.bmp")],
	);
	const [small] = (await call("read_media", { path: "big.bmp" })).files ?? [];
	expect(typeOf(readFileSync(small))).toBe("image/jpeg");
	expect(statSync(small).size).toBeLessThan(1_000_000);
	const codecs = (file: string) => execFileSync(
		"ffprobe", ["-v", "error", "-show_entries", "stream=codec_name", "-of", "csv=p=0", file],
	).toString().trim().split(/\s+/);
	for (
		const [name, words, ...how] of [
			["a.mp4", "MP3 sound", "-c:v", "libx264", "-c:a", "aac"],
			["b.avi", "H.264 and MP3", "-c:v", "mjpeg", "-c:a", "pcm_s16le"],
			["c.mp4", "", "-c:v", "libx264", "-c:a", "libmp3lame"],
		]
	) {
		server.ways.video = readFileSync(film(folder, name, ...how));
		const { files = [], text } = await call("generate_video", { prompt: "Waves", model: "filmer" });
		expect(codecs(files[0])).toEqual(["h264", "mp3"]);
		expect(text.includes("It was turned into")).toBe(!!words);
		expect(text).toContain(words);
	}
}, 60_000);

test("nothing is left behind, and old shown pictures go", async () => {
	expect(existsSync(join(tempFolder(), "media-files"))).toBe(false);
	const folder = tempFolder();
	mkdirSync(join(folder, "media-files"));
	writeFileSync(join(folder, "media-files", "old.jpg"), PNG);
	const { utimesSync } = await import("node:fs");
	utimesSync(join(folder, "media-files", "old.jpg"), 1000, 1000);
	writeFileSync(join(folder, "media-files", "new.jpg"), PNG);
	new MediaTools(folder, vault);
	expect(readdirSync(join(folder, "media-files"))).toEqual(["new.jpg"]);
});
