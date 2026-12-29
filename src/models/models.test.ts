import { afterAll, expect, test } from "bun:test";
import { generateKeyPairSync } from "node:crypto";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { type ModelAnswer, ModelError, type ModelInfo, type ModelRequest, type Piece, type Server } from "../api";
import { NetError } from "../net";
import { models } from ".";
import { framesOf, sign } from "./bedrock";
import type { Json } from "./common";
import { complete } from "./families";
import { isLlama } from "./list";
import { claudeOf } from "./messages";
import { levelsOf, lineOf, nearest } from "./table";
import { addressOf } from "./target";

// ---- A made-up server: `/<name>/...` is answered by `pages[name]` -----------------------------------------------------

type Got = { path: string; headers: IncomingMessage["headers"]; body: string; json: Json };
type Page = (got: Got, reply: ServerResponse) => unknown;
const pages: Record<string, Page> = {};
const got: Record<string, Got[]> = {};
const answer = async (from: IncomingMessage, reply: ServerResponse) => {
	const parts: Buffer[] = [];
	for await (const part of from) parts.push(part);
	const [, name, ...rest] = (from.url ?? "").split("/");
	const body = Buffer.concat(parts).toString();
	const one = { path: `/${rest.join("/")}`, headers: from.headers, body, json: body.startsWith("{") ? JSON.parse(body) : null };
	got[name] = [...(got[name] ?? []), one];
	await pages[name](one, reply);
};
const servers = [createServer(answer), createServer(answer)];
await Promise.all(servers.map((server) => new Promise<void>((ready) => server.listen(0, "127.0.0.1", ready))));
/** The second is for connections that break: Bun's own client, unlike Node's, asks again when one breaks that was kept. */
const [origin, breaking] = servers.map((server) => `http://127.0.0.1:${(server.address() as AddressInfo).port}`);
const folder = mkdtempSync(join(tmpdir(), "arbor-models-"));
afterAll(() => {
	for (const server of servers) {
		server.closeAllConnections();
		server.close();
	}
	rmSync(folder, { recursive: true, force: true });
});

const SECRET = "made-up-key-1234567890";
let count = 0;
/** A provider of the table at a page of the made-up server. */
function serve(known: string, page: Page, values: Record<string, string> = {}, path = "/v1", at = origin): { server: Server;
	got: Got[] } {
	const name = `p${count++}`;
	pages[name] = page;
	got[name] = [];
	const provider = { id: "mine", name: "Made-up", known, values: { url: `${at}/${name}${path}`, ...values }, secrets: ["key"] };
	return { server: { provider, secrets: { key: SECRET } }, get got() { return got[name]; } };
}

const model = (id: string, more: Partial<ModelInfo> = {}): ModelInfo =>
	({ id, name: id, context: 1000, maxOutput: 0, takes: ["image"], tools: true, thinking: ["off", "low", "medium", "high"],
		price: null, ...more });
const ask = (id: string, more: Partial<ModelRequest> = {}): ModelRequest => ({
	model: model(id), system: "Be brief.", messages: [{ role: "user", text: "Hello", files: [] }], thinking: "default",
		maxOutput: null, session: "s1",
	tools: [{ name: "look", about: "Looks", schema: { type: "object", properties: { path: { type: "string" } } } }], ...more,
});
const never = () => new AbortController().signal;
const failure = async (work: Promise<unknown>): Promise<ModelError> => {
	const error = await work.then(() => null, (error) => error);
	expect(error).toBeInstanceOf(ModelError);
	expect(error.message).not.toContain(SECRET);
	return error;
};
const json = (value: Json, status = 200, headers = {}): Page => (_, reply) =>
	reply.writeHead(status, { "content-type": "application/json", ...headers }).end(typeof value === "string" ? value
		: JSON.stringify(value));

// ---- One answer in each format ----------------------------------------------------------------------------------------

const events = (list: Json[], end = "") => Buffer.from(list.map((one) => `data: ${JSON.stringify(one)}\n\n`).join("") + end);
const CHAT = events([
	{ choices: [{ delta: { role: "assistant", reasoning_content: "Hm, " } }] },
	{ choices: [{ delta: { reasoning_content: "é." } }] },
	{ choices: [{ delta: { content: "So \ud83d" } }] },
	{ choices: [{ delta: { content: "\ude00 it is" } }] },
	{ choices: [{ delta: { tool_calls: [{ index: 0, id: "c1", function: { name: "look", arguments: "" } }] } }] },
	{ choices: [{ delta: { tool_calls: [{ index: 0, function: { arguments: '{"path":' } }] } }] },
	{ choices: [{ delta: { tool_calls: [{ index: 0, function: { arguments: '"a"}' } }] } }] },
	{ choices: [{ delta: { tool_calls: [{ index: 1, id: "c2", function: { name: "look", arguments: '{"path":"b"}' } }] } }] },
	{ choices: [{ delta: {}, finish_reason: "tool_calls" }] },
	{ choices: [], usage: { prompt_tokens: 100, completion_tokens: 30, prompt_tokens_details: { cached_tokens: 60 } } },
], "data: [DONE]\n\n");
const RESPONSES = events([
	{ type: "response.created", response: {} },
	{ type: "response.output_item.added", output_index: 0, item: { type: "reasoning", id: "r1", summary: [] } },
	{ type: "response.reasoning_summary_text.delta", output_index: 0, delta: "Hm, " },
	{ type: "response.reasoning_summary_text.delta", output_index: 0, delta: "é." },
	{ type: "response.output_item.done", output_index: 0,
		item: { type: "reasoning", id: "r1", summary: [{ type: "summary_text", text: "Hm, é." }], encrypted_content: "SEALED",
		status: "completed" } },
	{ type: "response.output_item.added", output_index: 1, item: { type: "message", phase: "commentary", content: [] } },
	{ type: "response.output_text.delta", output_index: 1, delta: "So \ud83d" },
	{ type: "response.output_text.delta", output_index: 1, delta: "\ude00 it is" },
	{ type: "response.output_item.done", output_index: 1,
		item: { type: "message", phase: "commentary", content: [{ type: "output_text", text: "So 😀 it is" }] } },
	{ type: "response.output_item.added", output_index: 2,
		item: { type: "function_call", call_id: "c1", name: "look", arguments: "" } },
	{ type: "response.function_call_arguments.delta", output_index: 2, delta: '{"path":' },
	{ type: "response.function_call_arguments.delta", output_index: 2, delta: '"a"}' },
	{ type: "response.output_item.done", output_index: 2,
		item: { type: "function_call", call_id: "c1", name: "look", arguments: '{"path":"a"}' } },
	{ type: "response.output_item.done", output_index: 3,
		item: { type: "function_call", call_id: "c2", name: "look", arguments: '{"path":"b"}' } },
	{ type: "response.completed", response: { usage: { input_tokens: 100, output_tokens: 30,
		input_tokens_details: { cached_tokens: 60 } } } },
]);
const CLAUDE: Json[] = [
	{ type: "message_start", message: { usage: { input_tokens: 30, cache_read_input_tokens: 60, cache_creation_input_tokens: 10,
		output_tokens: 1 } } },
	{ type: "content_block_start", index: 0, content_block: { type: "thinking", thinking: "", signature: "" } },
	{ type: "ping" },
	{ type: "content_block_delta", index: 0, delta: { type: "thinking_delta", thinking: "Hm, " } },
	{ type: "content_block_delta", index: 0, delta: { type: "thinking_delta", thinking: "é." } },
	{ type: "content_block_delta", index: 0, delta: { type: "signature_delta", signature: "SEALED" } },
	{ type: "content_block_stop", index: 0 },
	{ type: "content_block_start", index: 1, content_block: { type: "text", text: "" } },
	{ type: "content_block_delta", index: 1, delta: { type: "text_delta", text: "So \ud83d" } },
	{ type: "content_block_delta", index: 1, delta: { type: "text_delta", text: "\ude00 it is" } },
	{ type: "content_block_stop", index: 1 },
	{ type: "content_block_start", index: 2, content_block: { type: "tool_use", id: "c1", name: "look", input: {} } },
	{ type: "content_block_delta", index: 2, delta: { type: "input_json_delta", partial_json: '{"path":' } },
	{ type: "content_block_delta", index: 2, delta: { type: "input_json_delta", partial_json: '"a"}' } },
	{ type: "content_block_stop", index: 2 },
	{ type: "content_block_start", index: 3, content_block: { type: "tool_use", id: "c2", name: "look", input: { path: "b" } } },
	{ type: "content_block_stop", index: 3 },
	{ type: "message_delta", delta: { stop_reason: "tool_use" }, usage: { output_tokens: 30 } },
	{ type: "message_stop" },
];
const GEMINI = events([
	{ candidates: [{ content: { parts: [{ thought: true, text: "Hm, " }] } }],
		usageMetadata: { promptTokenCount: 100, cachedContentTokenCount: 60 } },
	{ candidates: [{ content: { parts: [{ thought: true, text: "é." }] } }] },
	{ candidates: [{ content: { parts: [{ text: "So \ud83d" }] } }] },
	{ candidates: [{ content: { parts: [{ text: "\ude00 it is" }] } }] },
	{ candidates: [{ content: { parts: [{ functionCall: { id: "c1", name: "look", args: { path: "a" } },
		thoughtSignature: "SEALED" }] } }] },
	{
		candidates: [{ content: { parts: [{ functionCall: { id: "c2", name: "look", args: { path: "b" } } }] }, finishReason: "STOP" }],
		usageMetadata: { promptTokenCount: 100, cachedContentTokenCount: 60, candidatesTokenCount: 20, thoughtsTokenCount: 10 },
	},
]);
/** One of Amazon's frames, with a header of each length before the text ones. */
function frame(headers: Record<string, string>, payload: Json): Buffer {
	const text = (value: string) => Buffer.from(value);
	const named = Object.entries(headers).map(([name, value]) => {
		const size = Buffer.alloc(2);
		size.writeUInt16BE(text(value).length);
		return Buffer.concat([Buffer.of(name.length), text(name), Buffer.of(7), size, text(value)]);
	});
	const head = Buffer.concat([Buffer.of(1), text("t"), Buffer.of(8), Buffer.alloc(8), Buffer.of(1), text("b"), Buffer.of(0),
		...named]);
	const body = text(JSON.stringify(payload));
	const start = Buffer.alloc(12);
	start.writeUInt32BE(16 + head.length + body.length, 0);
	start.writeUInt32BE(head.length, 4);
	return Buffer.concat([start, head, body, Buffer.alloc(4)]);
}
const inFrame = (event: Json) =>
	frame({ ":message-type": "event", ":event-type": "chunk" },
		{ bytes: Buffer.from(JSON.stringify(event)).toString("base64"), p: "abc" });

const FRAMES = "application/vnd.amazon.eventstream";
const FORMATS: { known: string; id: string; bytes: Buffer; type?: string; path?: string; rest: string }[] = [
	{ known: "deepseek", id: "made-up", bytes: CHAT, rest: "messages" },
	{ known: "openai", id: "gpt-6.3-astra", bytes: RESPONSES, rest: "input" },
	{ known: "anthropic", id: "claude-opus-5-6", bytes: events(CLAUDE), rest: "messages" },
	{ known: "gemini", id: "gemini-4-carbon", bytes: GEMINI, path: "/v1beta", rest: "contents" },
	{ known: "bedrock", id: "global.anthropic.claude-opus-4-5-20251101-v1:0", bytes: Buffer.concat(CLAUDE.map(inFrame)),
		type: FRAMES, rest: "messages" },
];

const WANT = {
	text: "So 😀 it is", thinking: "Hm, é.", end: "calls",
	calls: [{ id: "c1", name: "look", args: '{"path":"a"}' }, { id: "c2", name: "look", args: '{"path":"b"}' }],
};
const core = ({ text, thinking, end, calls }: ModelAnswer) => ({ text, thinking, end, calls });
const pause = (ms: number) => new Promise((done) => setTimeout(done, ms));

/** Works through all, some at a time. */
async function many(jobs: (() => Promise<void>)[]) {
	await Promise.all(Array.from({ length: 96 }, async () => {
		for (let job = jobs.pop(); job; job = jobs.pop()) await job();
	}));
}

for (const { known, id, bytes, type = "text/event-stream", path, rest } of FORMATS) {
	test(`${known}: an answer is the same wherever its bytes are cut`, async () => {
		const api = models();
		await many(Array.from({ length: bytes.length }, (_, cut) => async () => {
			const at = serve(known, async (_, reply) => {
				reply.writeHead(200, { "content-type": type }).write(bytes.subarray(0, cut));
				await pause(1);
				reply.end(bytes.subarray(cut));
			}, {}, path);
			const pieces: Piece[] = [];
			const answer = await api.send(at.server, ask(id), never(), (piece) => pieces.push(piece));
			expect(core(answer), `cut at ${cut}`).toEqual(WANT as never);
			const { prompt, cached, written } = answer.usage;
			expect([prompt, cached, written]).toEqual([100, 60, 30]);
			const joined = (kind: string) => pieces.map((piece) => (piece.type === kind && "text" in piece ? piece.text : "")).join("");
			expect([joined("text"), joined("thinking"), joined("args")]).toEqual([WANT.text, WANT.thinking, '{"path":"a"}{"path":"b"}']);
		}));
	}, 60_000);

	test(`${known}: an answer that breaks off is lost, never a wrong one`, async () => {
		const api = models();
		const ends = [(reply: ServerResponse) => reply.end(), (reply: ServerResponse) => reply.destroy()];
		let [lost, whole] = [0, 0];
		// Each byte of the end, and every seventh before it.
		const cuts = Array.from(bytes.keys()).filter((cut) => cut % 7 === 0 || cut > bytes.length - 250);
		await many(cuts.map((cut) => async () => {
			const at = serve(known, async (_, reply) => {
				reply.writeHead(200, { "content-type": type, connection: "close" }).write(bytes.subarray(0, cut));
				await pause(1);
				ends[cut % 2](reply);
			}, {}, path, breaking);
			const done = await api.send(at.server, ask(id), never(), () => {}).then((answer) => ({ answer }), (error) => ({ error }));
			if ("answer" in done) {
				whole++;
				expect(at.got.length, `asked at ${cut}`).toBe(1);
				expect(core(done.answer), `broken at ${cut}`).toEqual(WANT as never);
			} else {
				lost++;
				expect(done.error.kind, `broken at ${cut}: ${done.error.message}`).toBe("lost");
			}
		}));
		expect(lost).toBeGreaterThan(cuts.length / 2);
		expect(lost + whole).toBe(cuts.length);
	}, 60_000);

	test(`${known}: the same conversation gives the same bytes, and a longer one begins with them`, async () => {
		const api = models();
		const at = serve(known, (_, reply) => reply.writeHead(200, { "content-type": type }).end(bytes), {}, path);
		const first = ask(id);
		const answer = await api.send(at.server, first, never(), () => {});
		await api.send(at.server, first, never(), () => {});
		const results = ["c1", "c2"].map((id, at) => ({ id, name: "look", ok: !at, text: "It is.", files: [] }));
		// As it comes back from the disk.
		const kept: ModelAnswer = JSON.parse(JSON.stringify(answer));
		const second = ask(id, { messages: [...first.messages, { role: "model", answer: kept }, { role: "results", results }] });
		await api.send(at.server, second, never(), () => {});
		await models().send(at.server, second, never(), () => {});
		const [one, again, longer, afresh] = at.got.map(({ body }) => body);
		expect(again).toBe(one);
		expect(afresh).toBe(longer);
		// Anthropic's marks move on; they are no part of what is kept.
		const plain = (body: string) => body.replaceAll(',"cache_control":{"type":"ephemeral"}', "");
		expect(plain(longer).startsWith(plain(one).slice(0, -2))).toBe(true);
		expect(Object.keys(JSON.parse(longer)).at(-1)).toBe(rest);
		expect(at.got.every(({ headers }) => JSON.stringify(headers).includes(SECRET))).toBe(true);
		expect(at.got[2].body).not.toContain(SECRET);
		// What was sealed goes back as it came, and only to the same model.
		if (known !== "deepseek") expect(longer).toContain("SEALED");
		await api.send(at.server, { ...second, model: model(`${id}-x`) }, never(), () => {});
		expect(at.got[4].body).not.toContain("SEALED");
		expect(at.got[4].body).toContain("It is.");
	});

	test(`${known}: a stop ends it at once`, async () => {
		const at = serve(known, (_, reply) => {
			reply.writeHead(200, { "content-type": type }).write(bytes.subarray(0, bytes.length / 2));
		}, {}, path);
		const stop = new AbortController();
		const pieces: Piece[] = [];
		const begun = performance.now();
		const error = await failure(models().send(at.server, ask(id), stop.signal, (piece) => {
			pieces.push(piece);
			if (piece.type === "text") stop.abort();
		}));
		expect([error.kind, error.begun]).toEqual(["stopped", true]);
		expect(pieces.filter(({ type }) => type === "text")).toHaveLength(1);
		expect(performance.now() - begun).toBeLessThan(1000);
	});
}

// ---- What goes wrong --------------------------------------------------------------------------------------------------

test("where the requests of each provider go to, as every program would write it", () => {
	const at = (known: string, values: Record<string, string> = {}) => models().origin({ id: "one", name: "One", known, values, secrets: [] });
	expect([at("openai"), at("openai", { url: "https://API.openai.com:443/v1/" }), at("anthropic")]).toEqual(["https://api.openai.com", "https://api.openai.com", "https://api.anthropic.com"]);
	expect([at("llamacpp"), at("custom", { url: "box:8080" }), at("custom", { url: "Shop.Example/v1" })]).toEqual(["http://localhost:8080", "http://box:8080", "https://shop.example"]);
	expect([at("bedrock"), at("bedrock", { region: "eu-west-1" })]).toEqual(["https://bedrock-runtime.us-east-1.amazonaws.com", "https://bedrock-runtime.eu-west-1.amazonaws.com"]);
	expect([at("custom"), at("custom", { url: "ftp://a" }), at("azure"), at("bedrock", { region: "a.example/" }), at("claude-plan"), at("chatgpt-plan"), at("nobody")]).toEqual(Array(7).fill(null));
});

test("a kind that one signs in to with an account has no address and no key, and every other one has both", () => {
	const values = { url: "https://made.up/v1", resource: "made-up", project: "made-up" };
	const { known, origin } = models();
	const without = known.filter(({ id }) => origin({ id: "one", name: "One", known: id, values, secrets: [] }) === null).map(({ id }) => id);
	expect(without).toEqual(["claude-plan", "chatgpt-plan"]);
	// Each stands behind the button of the one that has a key.
	expect(known.filter(({ plan }) => plan).map(({ id, plan }) => [id, plan])).toEqual([["anthropic", "claude-plan"], ["openai", "chatgpt-plan"]]);
	expect(known.filter(({ fields }) => !fields.some(({ key, secret }) => secret && key === "key")).map(({ id }) => id)).toEqual(without);
	// Only these have more than one secret: the sync leaves them out.
	expect(known.filter(({ fields }) => fields.filter(({ secret }) => secret).length > 1).map(({ id }) => id)).toEqual(["bedrock"]);
});

test("each failure has its kind, and no message holds the key", async () => {
	const said = (kind: string, status: number, error: Json, known = "openai", headers = {}) =>
		({ kind, status, error, known, headers });
	const cases = [
		said("key", 401, { error: { message: `Incorrect API key provided: ${SECRET}.` } }),
		said("key", 401, { error: { message: "Incorrect API key provided: made-****7890." } }),
		said("key", 403, { error: { message: "No access to this model" } }),
		said("key", 400, [{ error: { code: 400, message: "API key not valid. Please pass a valid API key.",
			status: "INVALID_ARGUMENT" } }]),
		said("credit", 402, {}),
		said("credit", 429, { error: { code: "insufficient_quota", message: "You exceeded your current quota" } }),
		said("credit", 400, { type: "error", error: { type: "invalid_request_error", message: "Your credit balance is too low" } },
			"anthropic"),
		said("credit", 429, { type: "error", error: { type: "rate_limit_error", message: "x",
			details: { error_code: "enforced_spend_limit_reached" } } }, "anthropic"),
		said("tooLong", 400, { error: { code: 400, type: "exceed_context_size_error",
			message: "the request exceeds the available context size" } }, "llamacpp"),
		said("tooLong", 400, { error: { message: "This model's maximum context length is 8192 tokens." } }),
		said("tooLong", 400, { type: "error", error: { type: "invalid_request_error",
			message: "prompt is too long: 9 tokens > 8 maximum" } }, "anthropic"),
		// Each alone is more than a minute's worth: it would never pass.
		said("refused", 429, { error: { code: "rate_limit_exceeded", message: "Request too large for gpt-x on tokens per min (TPM): "
			+ "Limit 30000, Requested 342389. The input or output tokens must be reduced in order to run successfully." } }),
		said("refused", 413, { error: { code: "rate_limit_exceeded",
			message: "Request too large for model `x` on tokens per minute (TPM): "
			+ "Limit 8000, Requested 42,451, please reduce your message size and try again." } }, "groq"),
		said("busy", 429, { error: { message: "Rate limit reached for model `x` on tokens per day (TPD): Limit 200000, Used 199995, "
			+ "Requested 250. Please try again in 1m45s." } }, "groq"),
		said("tooLong", 400, { error: { message: "The input token count (9) exceeds the maximum number of tokens allowed (8)." } },
			"gemini"),
		said("tooLong", 400, { message: "Input is too long for requested model." }, "bedrock"),
		said("busy", 413, { error: { code: "rate_limit_exceeded",
			message: "Request too large, tokens per minute: Limit 6000, context window" } }, "groq"),
		said("busy", 429, { error: { message: "Slow down" } }, "openai", { "retry-after": "2" }),
		said("busy", 503, { error: { type: "unavailable_error", message: "Loading model" } }, "llamacpp"),
		said("busy", 529, { type: "error", error: { type: "overloaded_error", message: "Overloaded" } }, "anthropic"),
		said("busy", 500, "<html>Oh no</html>"),
		said("refused", 500, { error: { code: 500, message: "image input is not supported - hint: a projector is missing" } },
			"llamacpp"),
		said("refused", 404, { error: { message: "No such model" } }),
		said("refused", 422, { detail: [{ loc: ["body"], msg: "Extra inputs are not permitted" }] }, "mistral"),
	];
	for (const { kind, status, error, known, headers } of cases) {
		const at = serve(known, (got, reply) => json(got.path.endsWith("/props") ? { default_generation_settings: {} } : error,
			got.path.endsWith("/props") ? 200 : status, headers)(got, reply));
		const failed = await failure(models().send(at.server, ask("made-up"), never(), () => {}));
		expect(failed.kind, failed.message).toBe(kind as never);
		expect(failed.message.startsWith("Made-up ")).toBe(true);
		expect(failed.message).not.toMatch(/\*\*\*|<html|made-\*/);
		expect(failed.begun).toBe(false);
		if ("retry-after" in headers) expect(failed.wait).toBe(2000);
	}
	const google = serve("gemini", json({ error: { code: 429, message: "Quota", details: [{}, { retryDelay: "34.5s" }] } }, 429));
	expect((await failure(models().send(google.server, ask("gemini-x"), never(), () => {}))).wait).toBe(34_500);
});

test("a server that still loads its model says so, until it gives its models", async () => {
	const loading = json({ error: { message: "Loading model", type: "unavailable_error", code: 503 } }, 503);
	const props = json({ default_generation_settings: { n_ctx: 4096 } });
	// Now every page says it; at older ones the list comes at once, and only the others say it.
	for (const silent of ["/v1/models", "/props"]) {
		for (const known of ["llamacpp", "custom"]) {
			let asked = 0;
			const at = serve(known, (got, reply) => {
				if (got.path === silent && ++asked <= 3) return loading(got, reply);
				return (got.path === "/props" ? props : json({ data: [{ id: "made-up", meta: null }] }))(got, reply);
			});
			const api = models();
			for (let time = 0; time < 3; time++) {
				expect(await failure(api.list(at.server, never()))).toMatchObject({ kind: "busy", loads: true, begun: false });
			}
			expect((await api.list(at.server, never())).map(({ id, context }) => [id, context])).toEqual([["made-up", 4096]]);
		}
	}

	const loads = async (status: number, error: Json) => {
		const at = serve("custom", json({ error }, status));
		const listed = await failure(models().list(at.server, never()));
		const sent = await failure(models().send(at.server, ask("made-up"), never(), () => {}));
		expect(sent.loads).toBe(listed.loads);
		return listed.loads;
	};
	expect(await loads(503, { code: "model_loading", type: "model_loading", message: "Not yet" })).toBe(true);
	expect(await loads(503, "Model made/up is currently loading")).toBe(true);
	// Nothing that stays as it is, or the page would ask for ever.
	expect(await loads(429, { message: "Loading model" })).toBe(false);
	expect(await loads(500, { message: "error loading model" })).toBe(false);
	expect(await loads(503, { message: "Loading model failed" })).toBe(false);
	expect(await loads(503, { type: "unavailable_error", message: "Error loading model" })).toBe(false);
	expect(await loads(503, { message: "server busy, please try again" })).toBe(false);
});

test("an error in the middle of an answer is one, with what it says", async () => {
	const cases: [string, string, Buffer, string][] = [
		["deepseek", "made-up", events([{ choices: [{ delta: { content: "So" } }] },
			{ error: { code: 502, message: `Upstream: ${SECRET}` } }]), "busy"],
		["anthropic", "claude-opus-5-6", events([...CLAUDE.slice(0, 9),
			{ type: "error", error: { type: "overloaded_error", message: "Overloaded" } }]), "busy"],
		["openai", "gpt-6", events([{ type: "response.output_text.delta", delta: "So" },
			{ type: "response.failed", response: { error: { code: "context_length_exceeded", message: "x" } } }]), "tooLong"],
		["deepseek", "made-up", Buffer.from('data: {"choices":[{"delta":{"content":"So"}}]}\n\ndata: {"choi\n\n'), "lost"],
		["bedrock", "claude", Buffer.concat([...CLAUDE.slice(0, 9).map(inFrame),
			frame({ ":message-type": "exception", ":exception-type": "throttlingException" },
				{ message: "Too many tokens, please wait before trying again." })]), "busy"],
		["bedrock", "claude", Buffer.concat([...CLAUDE.slice(0, 9).map(inFrame),
			frame({ ":message-type": "exception", ":exception-type": "validationException" }, { message: "No" })]), "refused"],
	];
	for (const [known, id, bytes, kind] of cases) {
		const at = serve(known, (_, reply) => reply.writeHead(200,
			{ "content-type": known === "bedrock" ? FRAMES : "text/event-stream" }).end(bytes));
		const failed = await failure(models().send(at.server, ask(id), never(), () => {}));
		expect([failed.kind, failed.begun], failed.message).toEqual([kind as never, true]);
	}
});

test("what isn't a model server, and what isn't set up, is said in plain words", async () => {
	const api = models();
	const tried = (server: Server) => failure(api.send(server, ask("x"), never(), () => {}));
	const page = serve("deepseek", (_, reply) => reply.writeHead(200, { "content-type": "text/html" }).end("<html>Hello</html>"));
	expect((await tried(page.server)).message).toContain("doesn't answer with a stream");
	const moved = serve("deepseek", (_, reply) => reply.writeHead(308, { location: "https://made-up.example/v1?x=1" }).end());
	expect((await tried(moved.server)).message).toContain("(https://made-up.example/v1)");
	expect(moved.got).toHaveLength(1);

	const { provider } = page.server;
	const with_ = (known: string, values: Record<string, string>, secrets: Record<string, string> = { key: SECRET }): Server =>
		({ provider: { ...provider, known, values }, secrets });
	expect((await tried(with_("openai", {}, {}))).kind).toBe("key");
	expect((await tried(with_("openai", {}, { key: "a b" }))).kind).toBe("key");
	expect((await tried(with_("custom", {}))).message).toContain("no address yet");
	expect((await tried(with_("azure", {}))).message).toContain("no resource yet");
	expect((await tried(with_("azure", { resource: "x.example/a" }))).message).toContain("isn't right");
	expect((await tried(with_("bedrock", { accessKey: "a" }, {}))).kind).toBe("key");
	expect((await tried(with_("openai", { url: "http://made-up.example/v1" }))).message).toContain("without https");
	expect((await tried(with_("made-up", {}))).message).toContain("doesn't know the provider");
	const nobody = await tried(with_("deepseek", { url: "http://127.0.0.1:9/v1" }));
	expect(nobody.kind).toBe("lost");
	const stopped = new AbortController();
	stopped.abort();
	expect((await failure(api.list(page.server, stopped.signal))).kind).toBe("stopped");
});

// ---- What differs between servers -------------------------------------------------------------------------------------

test("llama.cpp is asked once what it is, and gives its progress, speeds and drafts", async () => {
	const stream = events([
		{ choices: [{ delta: {} }], prompt_progress: { total: 1000, cache: 400, processed: 700, time_ms: 500 } },
		{ choices: [{ delta: { content: "<thi" } }] }, { choices: [{ delta: { content: "nk>Hm</thi" } }] },
			{ choices: [{ delta: { content: "nk>\n\nYes" } }] },
		{
			choices: [{ delta: {}, finish_reason: "stop" }],
			timings: { cache_n: 400, prompt_n: 600, prompt_per_second: 600.5, predicted_n: 40, predicted_per_second: 20.5, draft_n: 30,
				draft_n_accepted: 20 },
		},
	], "data: [DONE]\n\n");
	const props = { default_generation_settings: { n_ctx: 4096 } };
	for (const [known, found] of [["llamacpp", 200], ["custom", 200], ["custom", 404]] as const) {
		const at = serve(known, (got, reply) => {
			if (got.path === "/props") return json(found === 200 ? props : { error: "no" }, found)(got, reply);
			return reply.writeHead(200, { "content-type": "text/event-stream" }).end(stream);
		});
		const api = models();
		const pieces: Piece[] = [];
		const answer = await api.send(at.server, ask("made-up", { thinking: "off" }), never(), (piece) => pieces.push(piece));
		await api.send(at.server, ask("made-up", { messages: [{ role: "model", answer }] }), never(), () => {});
		expect(at.got.map(({ path }) => path)).toEqual(["/props", "/v1/chat/completions", "/v1/chat/completions"]);
		expect(at.got[1].json.return_progress).toBe(found === 200 ? true : undefined);
		expect(at.got[1].json.chat_template_kwargs).toEqual(found === 200 ? { enable_thinking: false } : undefined);
		expect(at.got[1].json.reasoning_effort).toBe("none");
		expect(at.got[2].json.messages[1].content).toBe("<think>Hm</think>\n\nYes");
		expect([answer.text, answer.thinking, answer.end]).toEqual(["Yes", "Hm", "done"]);
		expect(answer.usage).toMatchObject({
			model: { provider: "mine", model: "made-up" }, prompt: 1000, cached: 400, written: 40, readSpeed: 600.5, writeSpeed: 20.5,
			measured: false, drafted: 30, draftsKept: 20, cost: null,
		});
		const lives = pieces.flatMap((piece) => (piece.type === "live" ? [piece.live] : []));
		expect(lives[0].phase).toBe("waiting");
		expect(lives[1]).toMatchObject({ phase: "reading", read: 700, toRead: 1000, cached: 400, speed: 600 });
		expect(lives.at(-1)).toMatchObject({ phase: "writing", read: 1000 });
	}
});

test("a llama.cpp that wants a key is asked again what it is, and so is one with another key or address", async () => {
	const props = json({ default_generation_settings: { n_ctx: 4096 } });
	const at = serve("llamacpp", (got, reply) => {
		if (got.headers.authorization !== `Bearer ${SECRET}`) return json({ error: { message: "Invalid API Key", code: 401 } },
			401)(got, reply);
		return got.path === "/props" ? props(got, reply) : reply.writeHead(200, { "content-type": "text/event-stream" }).end(CHAT);
	});
	const api = models();
	const wrong = { ...at.server, secrets: { key: "another-made-up-key" } };
	expect((await failure(api.send(wrong, ask("x"), never(), () => {}))).kind).toBe("key");
	await api.send(at.server, ask("x"), never(), () => {});
	await api.send(at.server, ask("x"), never(), () => {});
	expect(at.got.slice(2).map(({ path, json }) => json?.return_progress ?? path)).toEqual(["/props", true, true]);

	// For a while this key had no right to the page alone.
	let refuses = true;
	const late = serve("custom", (got, reply) => {
		if (got.path === "/props") return refuses ? json({ error: "no" }, 403)(got, reply) : props(got, reply);
		return reply.writeHead(200, { "content-type": "text/event-stream" }).end(CHAT);
	});
	await api.send(late.server, ask("x"), never(), () => {});
	refuses = false;
	await api.send(late.server, ask("x"), never(), () => {});
	expect(late.got.filter(({ json }) => json).map(({ json }) => json.return_progress)).toEqual([undefined, true]);
});

test("without a server's clock the speeds are measured, and a short answer has none", async () => {
	const piece = (content: string) => events([{ choices: [{ delta: { content } }] }]);
	const end = (written: number, more = {}) =>
		events([{ choices: [{ delta: {}, finish_reason: "stop" }],
			usage: { prompt_tokens: 1000, completion_tokens: written, ...more } }]);
	const run = async (written: number, wait: number, more = {},
		price: ModelInfo["price"] = { prompt: 1, cached: 0.1, written: 5 }) => {
		const at = serve("deepseek", async (_, reply) => {
			await pause(wait);
			reply.writeHead(200, { "content-type": "text/event-stream" }).write(piece("So"));
			await pause(wait);
			reply.write(piece(" it is"));
			reply.end(end(written, more));
		});
		return (await models().send(at.server, ask("x", { model: model("x", { price }) }), never(), () => {})).usage;
	};
	const [slow, few, quick, hidden, said] = await Promise.all([
		run(101, 300), run(10, 300), run(101, 0),
		run(1101, 300, { completion_tokens_details: { reasoning_tokens: 1000 } }),
			run(100, 0, { cost: 0.5, prompt_time: 0.5, completion_time: 2 }),
	]);
	expect(slow.measured).toBe(true);
	expect(slow.writeSpeed).toBeGreaterThan(150);
	expect(slow.writeSpeed).toBeLessThan(340);
	expect(slow.readSpeed).toBeGreaterThan(1500);
	expect(slow.firstPiece).toBeGreaterThan(289);
	expect(slow.cost).toBeCloseTo((1000 + 505) / 1e6, 9);
	expect(few.writeSpeed).toBe(0);
	expect([quick.writeSpeed, quick.measured]).toEqual([0, quick.readSpeed > 0]);
	// Thinking that isn't shown came before the first piece: it is no reading, and wasn't written after it.
	expect(hidden.readSpeed).toBe(0);
	expect(hidden.writeSpeed).toBeLessThan(340);
	expect(said).toMatchObject({ cost: 0.5, readSpeed: 2000, writeSpeed: 50, measured: false });
});

test("calls come in many ways and are the same", async () => {
	const call = (...pieces: Json[]) => events([...pieces.map((piece) => ({ choices: [{ delta: { tool_calls: [piece] } }] })),
		{ choices: [{ delta: {}, finish_reason: "stop" }] }]);
	const run = async (bytes: Buffer) => {
		const at = serve("mistral", (_, reply) => reply.writeHead(200, { "content-type": "text/event-stream" }).end(bytes));
		return { at, answer: await models().send(at.server, ask("x"), never(), () => {}) };
	};
	// Every call numbered 0; no numbers; arguments before the name, and as an object; the same id twice; no id.
	const zero = await run(call({ index: 0, id: "a", function: { name: "look", arguments: "{" } },
		{ index: 0, function: { arguments: "}" } }, { index: 0, id: "b", function: { name: "look", arguments: "{}" } }));
	expect(zero.answer.calls).toEqual([{ id: "a", name: "look", args: "{}" }, { id: "b", name: "look", args: "{}" }]);
	expect(zero.answer.end).toBe("calls");
	const none = await run(call({ id: "a", function: { name: "look" } }, { function: { arguments: "{}" } },
		{ id: "b", function: { name: "look", arguments: { a: 1 } } }));
	expect(none.answer.calls.map(({ args }) => args)).toEqual(["{}", '{"a":1}']);
	const early = await run(call({ index: 0, id: "a", function: { arguments: "{" } },
		{ index: 0, function: { name: "look", arguments: "}" } }));
	expect(early.answer.calls).toEqual([{ id: "a", name: "look", args: "{}" }]);
	const twice = await run(call({ index: 0, id: "a", function: { name: "look", arguments: "{}" } },
		{ index: 1, id: "a", function: { name: "look", arguments: "{" } }, { index: 2, function: { name: "look" } }));
	expect(new Set(twice.answer.calls.map(({ id }) => id)).size).toBe(3);

	// Whole calls without an id, numbered 0 or not at all, are as many as they are; a name said again is no new one.
	const look = (path: string) => ({ name: "look", arguments: JSON.stringify({ path }) });
	for (const more of [{}, { index: 0 }, { index: 0, id: "" }]) {
		const whole = await run(call({ ...more, function: look("a") }, { ...more, function: look("b") },
			{ ...more, function: { name: "list", arguments: "" } }));
		expect(whole.answer.calls.map(({ name, args }) => [name, args])).toEqual([["look", '{"path":"a"}'], ["look", '{"path":"b"}'],
			["list", ""]]);
		const again = await run(call({ ...more, function: { name: "look", arguments: '{"path":' } },
			{ ...more, function: { name: "look", arguments: '"a"}' } },
			{ ...more, function: { name: "look", arguments: "" } }));
		expect(again.answer.calls.map(({ args }) => args)).toEqual(['{"path":"a"}']);
	}

	// Back at Mistral they have ids of nine letters, the same in the call and its result, and arguments that are an object.
	const results = twice.answer.calls.map(({ id }) => ({ id, name: "look", ok: true, text: "", files: [] }));
	await models().send(twice.at.server, ask("x",
		{ messages: [{ role: "model", answer: twice.answer }, { role: "results", results }] }), never(), () => {});
	const sent = twice.at.got[1].json;
	expect(sent.stream_options).toBeUndefined();
	const [, said, ...back] = sent.messages;
	expect(said.tool_calls.map((one: Json) => one.function.arguments)).toEqual(["{}", '{"invalid_json":"{"}', "{}"]);
	expect(back.map((one: Json) => one.tool_call_id)).toEqual(said.tool_calls.map((one: Json) => one.id));
	expect(back.every((one: Json) => /^\w{9}$/.test(one.tool_call_id))).toBe(true);
});

test("thinking in pieces goes back whole: OpenRouter's details and Mistral's chunks", async () => {
	const at = serve("openrouter", (_, reply) => reply.writeHead(200, { "content-type": "text/event-stream" }).end(events([
		{ choices: [{ delta: { reasoning: "Hm", reasoning_details: [{ type: "reasoning.text", index: 0, text: "Hm",
			format: "x" }] } }] },
		{ choices: [{ delta: { reasoning: ", so",
			reasoning_details: [{ type: "reasoning.text", index: 0, text: ", so", signature: null }] } }] },
		{ choices: [{ delta: { reasoning_details: [{ type: "reasoning.text", index: 0, signature: "S" }] } }] },
		{ choices: [{ delta: { content: "Yes" }, finish_reason: "stop" }], usage: { cost: 0.25 } },
	])));
	const claude = ask("anthropic/claude-opus-5.6");
	const answer = await models().send(at.server, claude, never(), () => {});
	expect([answer.thinking, answer.usage.cost]).toEqual(["Hm, so", 0.25]);
	const next: ModelRequest["messages"] = [{ role: "model", answer }, { role: "user", text: "And?", files: [] }];
	await models().send(at.server, { ...claude, messages: [...claude.messages, ...next] }, never(), () => {});
	await models().send(at.server, { ...claude, messages: next }, never(), () => {});
	const details = [{ type: "reasoning.text", index: 0, text: "Hm, so", signature: "S", format: "x" }];
	expect(at.got[1].json.messages[2].reasoning_details).toEqual(details);
	expect(at.got[1].json.cache_control).toEqual({ type: "ephemeral" });
	expect(at.got[2].body).not.toContain("reasoning_details"); // What came before it has changed.

	const mistral = serve("mistral", (_, reply) => reply.writeHead(200, { "content-type": "text/event-stream" }).end(events([
		{ choices: [{ delta: { content: [{ type: "thinking", thinking: [{ type: "text", text: "Hm" }] }] } }] },
		{ choices: [{ delta: { content: [{ type: "thinking", thinking: [{ type: "text", text: "." }] },
			{ type: "text", text: "Yes" }] } }] },
		{ choices: [{ delta: { content: "!" }, finish_reason: "stop" }] },
	])));
	const said = await models().send(mistral.server, ask("mistral-large-4"), never(), () => {});
	expect([said.text, said.thinking]).toEqual(["Yes!", "Hm."]);
	await models().send(mistral.server, ask("mistral-large-4", { messages: [{ role: "model", answer: said }] }), never(), () => {});
	expect(mistral.got[1].json.messages[1].content).toEqual([{ type: "thinking", thinking: [{ type: "text", text: "Hm." }] },
		{ type: "text", text: "Yes!" }]);
});

test("Claude's thinking goes back only while nothing before it has changed", async () => {
	const at = serve("anthropic", (_, reply) => reply.writeHead(200, { "content-type": "text/event-stream" }).end(events(CLAUDE)));
	const first = ask("claude-opus-5-6", { thinking: "max" });
	const answer = await models().send(at.server, first, never(), () => {});
	const results: ModelRequest["messages"][number] = { role: "results",
		results: [{ id: "c1", name: "look", ok: true, text: "a", files: [] },
		{ id: "c2", name: "look", ok: false, text: "", files: [] }] };
	const send = async (change: Partial<ModelRequest>) => {
		await models().send(at.server, { ...first, messages: [...first.messages, { role: "model", answer }, results], ...change },
			never(), () => {});
		return at.got.at(-1)!.json;
	};
	const same = await send({});
	expect(same.messages[1].content.map(({ type }: Json) => type)).toEqual(["thinking", "text", "tool_use", "tool_use"]);
	expect(same.messages[1].content[0]).toEqual({ type: "thinking", thinking: "Hm, é.", signature: "SEALED" });
	expect(same.messages[1].content[3].input).toEqual({ path: "b" });
	expect(same.messages[2].content[1]).toMatchObject({ is_error: true, content: "It failed.",
		cache_control: { type: "ephemeral" } });
	expect(same).toMatchObject({ max_tokens: 32_000, thinking: { type: "adaptive", display: "summarized" },
		output_config: { effort: "high" } });
	expect(at.got[0].headers).toMatchObject({ "x-api-key": SECRET, "anthropic-version": "2023-06-01" });
	for (const change of [{ system: "Be long." }, { tools: [] },
		{ messages: [{ role: "user" as const, text: "Hi", files: [] }, { role: "model" as const, answer }, results] }]) {
		expect((await send(change)).messages[1].content.map(({ type }: Json) => type)).toEqual(["text", "tool_use", "tool_use"]);
	}
	// Another level or a longer answer is no change.
	expect((await send({ thinking: "low", maxOutput: 9000 })).messages[1].content[0].type).toBe("thinking");
});

test("each Claude is asked to think in its own way", async () => {
	const at = serve("anthropic", (_, reply) => reply.writeHead(200, { "content-type": "text/event-stream" }).end(events(CLAUDE)));
	const adaptive = { type: "adaptive", display: "summarized" };
	const cases: [string, ModelRequest["thinking"], Json, Json][] = [
		["claude-opus-5-6", "default", adaptive, undefined], ["claude-opus-5-6", "off", adaptive, "low"],
		["claude-sonnet-5-5", "off", { type: "between_tools" }, undefined], ["claude-sonnet-5", "off", { type: "disabled" }, undefined],
		["claude-haiku-5-5", "off", { type: "disabled" }, undefined], ["claude-opus-4-6", "default", undefined, undefined],
		["claude-opus-4-6", "max", adaptive, "max"],
			["claude-opus-4-5-20251101", "low", { type: "enabled", budget_tokens: 4096 }, "low"],
		["claude-haiku-4-5", "max", { type: "enabled", budget_tokens: 16_000 }, undefined],
			["claude-new", "medium", adaptive, "medium"],
	];
	for (const [id, thinking, want, effort] of cases) {
		const { thinking: known } = levelsOf(lineOf(at.server.provider)!, id);
		await models().send(at.server, ask(id, { thinking, model: model(id, { thinking: known }) }), never(), () => {});
		const { json } = at.got.at(-1)!;
		expect([json.thinking, json.output_config?.effort], `${id} ${thinking}`).toEqual([want, effort]);
	}
	expect(claudeOf("us.anthropic.claude-3-5-sonnet-20241022-v2:0")).toEqual({ family: "sonnet", version: 305 });
	expect(claudeOf("claude-sonnet-4@20250514")).toEqual({ family: "sonnet", version: 400 });
	expect(claudeOf("anthropic/claude-opus-4.5")).toEqual({ family: "opus", version: 405 });
	expect(claudeOf("gpt-6")).toBeNull();
});

test("thinking stays on for the whole of a row of calls, when the row began with it", async () => {
	const id = "claude-haiku-4-5";
	const call = (name: string) => [{ type: "content_block_start", index: 1,
		content_block: { type: "tool_use", id: name, name: "look", input: {} } },
		{ type: "content_block_stop", index: 1 }, { type: "message_delta", delta: { stop_reason: "tool_use" } },
			{ type: "message_stop" }];
	const thought = [{ type: "content_block_start", index: 0,
		content_block: { type: "thinking", thinking: "Hm", signature: "SEALED" } },
		{ type: "content_block_stop", index: 0 }];
	const run = async (first: Json[]) => {
		// It thinks before its first call and not again within the row, as it does without interleaving.
		const answers = [[...first, ...call("c0")], call("c1"), call("c2"), call("c3")];
		const at = serve("anthropic", (_, reply) =>
			reply.writeHead(200, { "content-type": "text/event-stream" }).end(events(answers.shift()!)));
		const messages: ModelRequest["messages"] = [{ role: "user", text: "Look", files: [] }];
		for (let turn = 0; turn < 4; turn++) {
			const answer = await models().send(at.server, ask(id, { thinking: "low", messages }), never(), () => {});
			messages.push({ role: "model", answer }, { role: "results", results: answer.calls.map(({ id, name }) =>
				({ id, name, ok: true, text: "There", files: [] })) });
		}
		return at.got.map(({ json }) => json.thinking?.type);
	};
	expect(await run(thought)).toEqual(["enabled", "enabled", "enabled", "enabled"]);
	// One that began without it can't have it in between.
	expect(await run([])).toEqual(["enabled", undefined, undefined, undefined]);
});

test("thinking that the chat template began ends where the model says so", async () => {
	const run = async (known: string, id: string, pieces: string[], end = "stop", field = "content") => {
		const at = serve(known, (got, reply) => got.path === "/props" ? json({}, 404)(got, reply)
			: reply.writeHead(200, { "content-type": "text/event-stream" }).end(events([...pieces.map((text, at) =>
				({ choices: [{ delta: { [at ? "content" : field]: text } }] })), { choices: [{ delta: {}, finish_reason: end }] }])));
		const given: Piece[] = [];
		const { text, thinking } = await models().send(at.server, ask(id), never(), (piece) => given.push(piece));
		return { said: [thinking, text], first: given.find(({ type }) => type !== "live")?.type };
	};
	const pieces = ["Hm, ", "so.\n</th", "ink>\n\nYes, `</think>` ends it."];
	for (const known of ["vllm", "custom"]) {
		expect(await run(known, "Qwen/Qwen3-235B-A22B-Thinking-2507", pieces))
			.toEqual({ said: ["Hm, so.\n", "Yes, `</think>` ends it."], first: "thinking" });
	}
	expect((await run("vllm", "Qwen/QwQ-32B", ["Hm, cut"], "length")).said).toEqual(["Hm, cut", ""]);
	// A server that tells thinking apart itself, with some and with none.
	expect((await run("vllm", "Qwen/QwQ-32B", ["Hm", "The tag is </think>"], "stop", "reasoning")).said).toEqual(["Hm",
		"The tag is </think>"]);
	expect((await run("vllm", "Qwen/QwQ-32B", ["Yes, ", "all of it."])).said).toEqual(["", "Yes, all of it."]);
	// What was shown as thinking goes out again as text, before the call that follows, and goes back to the model as text.
	const look = { choices: [{ delta: { tool_calls: [{ index: 0, id: "c1", function: { name: "look", arguments: "{}" } }] },
		finish_reason: "tool_calls" }] };
	const calls = serve("vllm", (_, reply) => reply.writeHead(200, { "content-type": "text/event-stream" }).end(events([
		{ choices: [{ delta: { content: "I read " } }] }, { choices: [{ delta: { content: "it. <" } }] }, look])));
	const given: Piece[] = [];
	const answer = await models().send(calls.server, ask("Qwen/QwQ-32B"), never(), (piece) => given.push(piece));
	expect([answer.thinking, answer.text, answer.end, answer.sealed]).toEqual(["", "I read it. <", "calls", null]);
	expect(given.filter(({ type }) => type !== "live").map((piece) => [piece.type, "text" in piece ? piece.text : ""]))
		.toEqual([["thinking", "I read "], ["thinking", "it. "], ["text", "I read it. "], ["text", "<"], ["call", ""], ["args", "{}"]]);
	await models().send(calls.server, ask("Qwen/QwQ-32B", { messages: [{ role: "model", answer },
		{ role: "results", results: [{ id: "c1", name: "look", ok: true, text: "", files: [] }] }] }), never(), () => {});
	expect(calls.got[1].json.messages[1].content).toBe("I read it. <");
	// The model's own tag is no guess.
	expect((await run("vllm", "Qwen/QwQ-32B", ["<think>Hm"])).said).toEqual(["Hm", ""]);
	// Any other model may say the word as it likes.
	for (const [known, id] of [["vllm", "Qwen/Qwen3-32B"], ["deepseek", "qwq-32b"]]) {
		expect((await run(known, id, ["It ends with\n</think>\n\nand no more"])).said).toEqual(["",
			"It ends with\n</think>\n\nand no more"]);
	}
});

const VERIFY = "Your organization must be verified to generate reasoning summaries.";
test("OpenAI is asked again without a summary when it refuses one", async () => {
	const at = serve("openai", (got, reply) => {
		if (got.json.reasoning?.summary) return json({ error: { message: VERIFY } }, 400)(got, reply);
		return reply.writeHead(200, { "content-type": "text/event-stream" }).end(RESPONSES);
	});
	const api = models();
	const request = ask("gpt-6.3-astra", { thinking: "high" });
	for (let turn = 0; turn < 2; turn++) expect((await api.send(at.server, request, never(), () => {})).text).toBe(WANT.text);
	expect(at.got.map(({ json }) => json.reasoning)).toEqual([{ summary: "auto", effort: "high" }, { effort: "high" },
		{ effort: "high" }]);
	expect(at.got[2].json).toMatchObject({ store: false, include: ["reasoning.encrypted_content"], prompt_cache_key: "s1",
		instructions: "Be brief." });
	// A model that doesn't think, or isn't known, isn't asked anything about it.
	await api.send(at.server, ask("made-up", { model: model("made-up", { thinking: [] }) }), never(), () => {});
	expect(at.got).toHaveLength(4);
	expect(at.got[3].json.reasoning).toBeUndefined();
});

test("Gemini gets its signatures back, and a word for the calls of others", async () => {
	const at = serve("gemini", (_, reply) => reply.writeHead(200, { "content-type": "text/event-stream" }).end(GEMINI), {},
		"/v1beta");
	const first = ask("gemini-4-neon", { thinking: "max",
		model: model("gemini-4-neon", { thinking: ["low", "medium", "high", "max"] }) });
	const answer = await models().send(at.server, first, never(), () => {});
	expect(at.got[0].path).toBe("/v1beta/models/gemini-4-neon:streamGenerateContent?alt=sse");
	expect(at.got[0].json.generationConfig).toEqual({ thinkingConfig: { thinkingLevel: "xhigh", includeThoughts: true } });
	const results = [{ id: "c1", name: "look", ok: true, text: "a", files: [] },
		{ id: "c2", name: "look", ok: false, text: "b", files: [] }];
	for (const one of [answer, { ...answer, sealed: null }]) {
		await models().send(at.server, { ...first, messages: [{ role: "model", answer: one }, { role: "results", results }] }, never(),
			() => {});
	}
	const [own, other] = at.got.slice(1).map(({ json }) => json.contents);
	expect(own[0].parts).toEqual([
		{ text: WANT.text }, { functionCall: { id: "c1", name: "look", args: { path: "a" } }, thoughtSignature: "SEALED" },
		{ functionCall: { id: "c2", name: "look", args: { path: "b" } } },
	]);
	expect(own[1].parts[1]).toEqual({ functionResponse: { id: "c2", name: "look", response: { error: "b" } } });
	expect(other[0].parts.map((part: Json) => part.thoughtSignature)).toEqual([undefined, "skip_thought_signature_validator",
		undefined]);
});

test("files are read when they are sent, only for a model that takes them, and the oldest go first", async () => {
	const file = (name: string, start: string | Uint8Array, size = 100) => {
		const path = join(folder, name);
		writeFileSync(path, Buffer.concat([Buffer.from(start as string, "latin1"), Buffer.alloc(size)]));
		return path;
	};
	const [png, mp3, mp4, pdf, odd] = [
		file("a.png", "\x89PNG\r\n"), file("b.mp3", "ID3"), file("c.mp4", "\0\0\0\x20ftypisom"), file("d.pdf", "%PDF-1"),
			file("e.png", "hello"),
	];
	const files = [png, mp3, mp4, pdf, odd, join(folder, "gone.png")];
	const at = serve("deepseek", (_, reply) => reply.writeHead(200, { "content-type": "text/event-stream" }).end(CHAT));
	const sent = async (request: Partial<ModelRequest>) => {
		await models().send(at.server, ask("x", request), never(), () => {});
		return at.got.at(-1)!.json.messages;
	};
	const user: ModelRequest["messages"] = [{ role: "user", text: "See", files }];
	const [, all] = await sent({ messages: user, model: model("x", { takes: ["image", "audio", "video", "pdf"] }) });
	expect(all.content.map(({ type }: Json) => type)).toEqual(["text", "image_url", "input_audio", "video_url", "file", "text",
		"text"]);
	expect(all.content[1].image_url.url.startsWith("data:image/png;base64,iVBORw0K")).toBe(true);
	expect(all.content[2].input_audio.format).toBe("mp3");
	const [, none] = await sent({ messages: user, model: model("x", { takes: [] }) });
	expect(none.content.map(({ text }: Json) => text)).toEqual([
		"See", "[The file a.png isn't sent: this model takes no pictures.]", "[The file b.mp3 isn't sent: this model takes no sound.]",
		"[The file c.mp4 isn't sent: this model takes no videos.]", "[The file d.pdf isn't sent: this model takes no PDFs.]",
		"[The file e.png is of a kind that can't be sent.]", "[The file gone.png is no longer there.]",
	]);
	const results = [{ id: "c", name: "look", ok: true, text: "Here", files: [png] }];
	const [, tool, after] = await sent({ messages: [{ role: "results", results }] });
	expect([tool.role, tool.content, after.role, after.content[0].text]).toEqual(["tool", "Here", "user",
		"[Files of the result of look]"]);

	// Pictures of 10 MB each: 60 MB fit in one's own network, and then half of that is free again.
	const large = file("large.png", "\x89PNG", 10_000_000);
	const shown = async (count: number) => {
		const messages = await sent({ messages: Array.from({ length: count }, () =>
			({ role: "user" as const, text: "", files: [large] })) });
		return messages.slice(1).map(({ content: [{ type }] }: Json) => (type === "image_url" ? "x" : "-")).join("");
	};
	expect([await shown(5), await shown(6), await shown(7), await shown(8)]).toEqual(["xxxxx", "----xx", "----xxx", "----xxxx"]);
}, 60_000);

/** The first bytes of a picture with this size, and zeros after them. */
function picture(name: string, width: number, height: number, size = 200): string {
	const bytes = Buffer.alloc(size);
	const kind = name.split(".").at(-1);
	if (kind === "png") {
		bytes.write("\x89PNG\r\n\x1a\n", "latin1");
		bytes.writeUInt32BE(width, 16);
		bytes.writeUInt32BE(height, 20);
	} else if (kind === "gif") {
		bytes.write("GIF89a");
		bytes.writeUInt16LE(width, 6);
		bytes.writeUInt16LE(height, 8);
	} else if (kind === "webp") {
		bytes.write("RIFF....WEBPVP8X");
		bytes.writeUIntLE(width - 1, 24, 3);
		bytes.writeUIntLE(height - 1, 27, 3);
	} else {
		// A block of the camera's own, and only then the size.
		Buffer.of(0xff, 0xd8, 0xff, 0xe1, 0, 100).copy(bytes);
		Buffer.of(0xff, 0xc2, 0, 17, 8, height >> 8, height & 255, width >> 8, width & 255).copy(bytes, 104);
	}
	const path = join(folder, name);
	writeFileSync(path, bytes);
	return path;
}

/** What a server is sent for these files: "x" for each picture, or the line in its place. */
async function shownTo(known: string, id: string, files: string[], context = 1_000_000) {
	const at = serve(known, (_, reply) => reply.writeHead(200, { "content-type": "text/event-stream" }).end(known === "anthropic"
		? events(CLAUDE) : CHAT));
	await models().send(at.server, ask(id, { model: model(id, { context }),
		messages: files.map((file) => ({ role: "user" as const, text: "", files: [file] })) }), never(), () => {});
	const messages: Json[] = at.got[0].json.messages.filter(({ role }: Json) => role === "user");
	return messages.map(({ content: [part] }) => (part.type === "text" ? part.text : "x"));
}

test("a picture that is too large for the server never reaches it", async () => {
	const large = picture("nine.png", 100, 100, 9_000_000);
	const five = picture("five.png", 100, 100, 5_000_000);
	const wide = ["png", "gif", "webp", "jpg"].map((kind) => picture(`wide.${kind}`, 100, 8001));
	const fits = ["png", "gif", "webp", "jpg"].map((kind) => picture(`fits.${kind}`, 8000, 100));
	const claude = await shownTo("anthropic", "claude-opus-5-6", [large, five, ...wide, ...fits]);
	expect(claude[0]).toBe("[The file nine.png is too large to be sent: it has 9 MB, and 7.5 MB is the most here.]");
	expect(claude[2]).toBe("[The file wide.png is too large to be sent: it has 8001 pixels, and 8000 is the most here.]");
	expect(claude.map((one) => (one === "x" ? "x" : "-")).join("")).toBe("-x----xxxx");
	// A Claude has its limits at others too; another model doesn't.
	expect((await shownTo("openrouter", "anthropic/claude-opus-5.6", [large]))[0]).toContain("too large");
	expect(await shownTo("deepseek", "made-up", [large, wide[0]])).toEqual(["x", "x"]);

	// Amazon takes less.
	const bedrock = serve("bedrock", (_, reply) => reply.writeHead(200, { "content-type": FRAMES }).end(FORMATS[4].bytes), {}, "");
	await models().send(bedrock.server, ask("global.anthropic.claude-opus-5-6",
		{ messages: [{ role: "user", text: "", files: [five] }] }), never(), () => {});
	expect(bedrock.got[0].json.messages[0].content[0].text).toContain("5 MB, and 3.8 MB is the most");
});

test("many pictures: the oldest are left out, and earlier when one of them is wide", async () => {
	const small = Array.from({ length: 25 }, (_, at) => picture(`s${at}.png`, 3000, 100));
	const wide = picture("screen.png", 3840, 2160);
	const row = (shown: string[]) => shown.map((one) => (one === "x" ? "x" : "-")).join("");
	expect(row(await shownTo("anthropic", "claude-opus-5-6", small))).toBe("x".repeat(25));
	expect(row(await shownTo("anthropic", "claude-opus-5-6", [...small.slice(0, 19), wide]))).toBe("x".repeat(20));
	expect(row(await shownTo("anthropic", "claude-opus-5-6",
		[...small.slice(0, 20), wide]))).toBe(`${"-".repeat(11)}${"x".repeat(10)}`);
	// It stays so when the wide one itself is left out.
	expect(row(await shownTo("anthropic", "claude-opus-5-6",
		[wide, ...small.slice(0, 20)]))).toBe(`${"-".repeat(11)}${"x".repeat(10)}`);
	expect(row(await shownTo("fireworks", "made-up",
		Array.from({ length: 121 }, () => small[0])))).toBe(`${"-".repeat(61)}${"x".repeat(60)}`);
	expect(row(await shownTo("anthropic", "claude-haiku-4-5", Array.from({ length: 101 }, () => small[0]),
		200_000))).toBe(`${"-".repeat(51)}${"x".repeat(50)}`);
});

test("a refusal says which file it may be about, after one request", async () => {
	const [first, second, third] = ["first", "second", "third"]
		.map((name, at) => picture(`${name}.png`, 100 + at, 100, 200 + 100 * at));
	const said = (...files: string[]) => ({ role: "user" as const, text: "See", files });
	const answer = { text: "", thinking: "", calls: [{ id: "c1", name: "look", args: "{}" }], sealed: null,
		end: "calls" as const } as ModelAnswer;
	const messages: ModelRequest["messages"] = [said(first), { role: "model", answer },
		{ role: "results", results: [{ id: "c1", name: "look", ok: true, text: "There", files: [second, third] }] }];
	const about = async (known: string, message: string, status = 400, sent = messages) => {
		const at = serve(known, json({ error: { message } }, status));
		const { files, kind } = await failure(models().send(at.server, ask("claude-opus-5-6", { messages: sent }), never(), () => {}));
		expect(kind, message).toBe("refused");
		expect(at.got).toHaveLength(1);
		return files;
	};
	// The server names the place, with words of its own between.
	expect(await about("anthropic", "messages.2.content.0.tool_result.content.1.image.source.base64: image exceeds 10 MB maximum"))
		.toEqual([second]);
	expect(await about("anthropic", "messages.0.content.1.image: Could not process image")).toEqual([first]);
	expect(await about("openai", "Invalid 'input[2].output[2].image_url'. The image data is not valid.")).toEqual([third]);
	// It names none, or a place that isn't there: any of them, the newest first, each once.
	expect(await about("deepseek", "Invalid image")).toEqual([third, second, first]);
	expect(await about("deepseek", "messages.9.content.1.image is not right", 400, [...messages, said(third)])).toEqual([third,
		second, first]);
	expect(await about("deepseek", "Invalid image", 400, [said(first)])).toEqual([first]);
	// A gateway may count in a request of its own: what it names comes first, and the others stay under suspicion.
	expect(await about("openrouter", "messages.1.content.1.image: Could not process image")).toEqual([first, third, second]);
	// A picture that never went out can't be the reason, and most refusals are about something else.
	expect(await about("anthropic", "Invalid image", 400, [said(first), said(picture("wide.png", 100, 8001))])).toEqual([first]);
	expect(await about("deepseek", "No such model", 404)).toEqual([]);
});

test("a request with too many bytes for a server in between is no chat that is too long: a picture may be the reason", async () => {
	const [small, large, middle] = [300, 900, 600].map((size) => picture(`size${size}.png`, 100, 100, size));
	const page = "<html>\r\n<head><title>413 Request Entity Too Large</title></head>\r\n<body></body>\r\n</html>";
	const send = (known: string, answer: Json) => failure(models().send(serve(known, json(answer, 413)).server,
		ask("x", { messages: [{ role: "user", text: "See", files: [small, large, middle] }] }), never(), () => {}));
	for (const error of [await send("custom", page),
		await send("anthropic", { error: { type: "request_too_large",
			message: "Request exceeds the maximum allowed number of bytes" } })]) {
		expect(error.kind).toBe("refused");
		expect(error.message).toContain("a server in between, such as a proxy, refuses a request of this size (413)");
		expect(error.files).toEqual([large, middle, small]);
	}
	const long = await send("custom", { error: { message: "Too large: 9000 tokens, the model has 8000" } });
	expect([long.kind, long.files]).toEqual(["tooLong", []]);
});

test("what a stopped or broken request had used is told", async () => {
	const price = { prompt: 4, cached: 0.4, written: 20 };
	const use = async (known: string, bytes: Buffer, stops = false) => {
		const at = serve(known, (_, reply) => {
			reply.writeHead(200, { "content-type": "text/event-stream" }).write(bytes);
			if (!stops) setTimeout(() => reply.destroy(), 30);
		}, {}, "/v1", breaking);
		const stop = new AbortController();
		const error = await failure(models().send(at.server, ask("claude-opus-5-6", { model: model("claude-opus-5-6", { price }) }),
			stop.signal,
			(piece) => stops && piece.type === "text" && stop.abort()));
		expect(error.kind).toBe(stops ? "stopped" : "lost");
		return error.usage;
	};
	for (const stops of [true, false]) {
		const usage = await use("anthropic", events(CLAUDE.slice(0, 10)), stops);
		expect(usage).toMatchObject({ model: { provider: "mine", model: "claude-opus-5-6" }, prompt: 100, cached: 60 });
		expect(usage!.cost).toBeCloseTo((40 * 4 + 10 * 0.25 * 4 + 60 * 0.4) / 1e6, 9);
	}
	expect((await use("deepseek", events([{ choices: [{ delta: { content: "So" } }],
		usage: { prompt_tokens: 9, completion_tokens: 1 } }])))!
		.written).toBe(1);
	// It said no number: nothing is made up.
	expect(await use("deepseek", events([{ choices: [{ delta: { content: "So" } }] }]), true)).toBeNull();
});

test("many ways to end: a word that every object has is none of them", async () => {
	const end = async (known: string, id: string, list: Json[]) => {
		const at = serve(known, (_, reply) => reply.writeHead(200, { "content-type": "text/event-stream" }).end(events(list)));
		return (await models().send(at.server, ask(id), never(), () => {})).end;
	};
	for (const word of ["constructor", "toString", "__proto__"]) {
		expect(await end("anthropic", "claude-opus-5-6",
			[{ type: "content_block_start", index: 0, content_block: { type: "text", text: "So" } },
			{ type: "message_delta", delta: { stop_reason: word } }, { type: "message_stop" }])).toBe("done");
		expect(await end("gemini", "gemini-3", [{ candidates: [{ content: { parts: [{ text: "So" }] },
			finishReason: word }] }])).toBe("refused");
		expect(await end("openrouter", "x", [{ choices: [{ delta: { content: "So",
			reasoning_details: [{ type: word, text: "a" }, { type: word }] },
			finish_reason: word }] }])).toBe("done");
	}
});

test("a picture of a phone is no video", async () => {
	const paths = ["heic", "heix", "mif1", "avif"].map((brand) => {
		const path = join(folder, `${brand}.bin`);
		writeFileSync(path, Buffer.concat([Buffer.from(`\0\0\0\x20ftyp${brand}`, "latin1"), Buffer.alloc(100)]));
		return path;
	});
	const at = serve("deepseek", (_, reply) => reply.writeHead(200, { "content-type": "text/event-stream" }).end(CHAT));
	const takes: ModelInfo["takes"] = ["image", "video"];
	await models().send(at.server, ask("x", { model: model("x", { takes }),
		messages: [{ role: "user", text: "See", files: paths }] }), never(), () => {});
	expect(at.got[0].json.messages[1].content
		.filter(({ text }: Json) => text?.includes("of a kind that can't be sent"))).toHaveLength(4);
});

test("a server that is silent about what it is gets its request all the same", async () => {
	const target = { root: () => "", get: async () => { throw new NetError("broken", "It said nothing for 5 seconds."); },
		fail: () => ({ kind: "lost" }) };
	expect(await isLlama(target as never)).toBeUndefined();
	const gone = { ...target, get: async () => { throw new NetError("unreached", "Nothing answers."); } };
	expect(await isLlama(gone as never).catch((error: NetError) => error.kind)).toBe("unreached");
});

test("what a request costs: what goes into the cache, and a long prompt", async () => {
	const usage = { input_tokens: 1000, output_tokens: 100, input_tokens_details: { cached_tokens: 200, cache_write_tokens: 400 } };
	const openai = serve("openai", (_, reply) => reply.writeHead(200, { "content-type": "text/event-stream" }).end(events([
		{ type: "response.output_text.delta", output_index: 0, delta: "Yes" }, { type: "response.completed", response: { usage } },
	])));
	const price = { prompt: 1, cached: 0.1, written: 5 };
	const paid = await models().send(openai.server, ask("gpt-6-sol", { model: model("gpt-6-sol", { price }) }), never(), () => {});
	expect(paid.usage.cost).toBeCloseTo((800 + 100 + 20 + 500) / 1e6, 9);

	const haiku = async (tokens: number) => {
		const at = serve("anthropic", (_, reply) => reply.writeHead(200, { "content-type": "text/event-stream" }).end(events([
			{ type: "message_start", message: { usage: { input_tokens: 1000, cache_read_input_tokens: tokens - 1000 } } },
				...CLAUDE.slice(1),
		])));
		const [{ price }] = (await listed("anthropic", { "/v1/models?limit=1000": { data: [{ id: "claude-haiku-5-5" }] } })).found;
		return (await models().send(at.server, ask("claude-haiku-5-5", { model: model("claude-haiku-5-5", { price }) }), never(),
			() => {})).usage.cost;
	};
	expect(await haiku(100_000)).toBeCloseTo((1000 * 0.1 + 99_000 * 0.01 + 30 * 0.5) / 1e6, 9);
	expect(await haiku(100_001)).toBeCloseTo((1000 * 0.5 + 99_001 * 0.05 + 30 * 2.5) / 1e6, 9);
});

test("the older Claudes in the clouds have their own window", () => {
	const known = (id: string) => {
		const made = model(id, { context: 0, takes: [] });
		complete("bedrock", made);
		return [made.context, made.maxOutput];
	};
	expect(known("us.anthropic.claude-opus-4-1-20250805-v1:0")).toEqual([200_000, 32_000]);
	expect(known("anthropic.claude-opus-4-20250514-v1:0")).toEqual([200_000, 32_000]);
	expect(known("claude-opus-4@20250514")).toEqual([200_000, 32_000]);
	expect(known("global.anthropic.claude-sonnet-4-5-20250929-v1:0")).toEqual([200_000, 64_000]);
	expect(known("global.anthropic.claude-opus-4-5-20251101-v1:0")).toEqual([200_000, 64_000]);
	expect(known("anthropic.claude-opus-4-8")).toEqual([1_000_000, 128_000]);
});

// ---- Lists ------------------------------------------------------------------------------------------------------------

/** The list of a made-up server that answers each path with what stands for it here. */
async function listed(known: string, answers: Record<string, Json>, path = "/v1") {
	const at = serve(known, (got, reply) => {
		const answer = answers[got.path + (got.json ? ` ${got.json.model}` : "")];
		return json(answer ?? { error: { message: "not found" } }, answer ? 200 : 404)(got, reply);
	}, {}, path);
	return { at, found: await models().list(at.server, never()) };
}

test("a list says what each model can do, in the server's own words", async () => {
	const llama = await listed("llamacpp", {
		"/v1/models": { data: [{ id: "made-up.gguf", meta: { n_ctx: 8192, n_ctx_train: 262_144 } }] },
		"/props": {
			default_generation_settings: { n_ctx: 4096 }, modalities: { vision: true, audio: false },
			chat_template_caps: { reasoning_effort_levels: ["low", "high"], reasoning_effort_rejected: ["low"] },
		},
	});
	expect(llama.found).toEqual([{ id: "made-up.gguf", name: "made-up.gguf", context: 4096, maxOutput: 0, takes: ["image"],
		tools: true, thinking: ["off", "high"], price: null }]);

	const studio = await listed("lmstudio", { "/api/v1/models": { models: [
		{
			type: "llm", key: "made/up", display_name: "Made Up", max_context_length: 100_000,
				loaded_instances: [{ config: { context_length: 5000 } }],
			capabilities: { vision: true, trained_for_tool_use: false, reasoning: { allowed_options: ["off", "on"], default: "on" } },
		},
		{ type: "embedding", key: "made/embed" },
	] } });
	expect(studio.found).toEqual([{ id: "made/up", name: "Made Up", context: 5000, maxOutput: 0, takes: ["image"], tools: false,
		thinking: ["off", "high"], price: null }]);
	expect((await listed("lmstudio", { "/v1/models": { data: [{ id: "old" }] } })).found.map(({ id }) => id)).toEqual(["old"]);

	const ollama = await listed("ollama", {
		"/api/tags": { models: [{ name: "a:8b" }, { name: "b:latest" }, { name: "c-embed" }, { name: "d" }] },
			"/api/ps": { models: [{ name: "a:8b", context_length: 32_000 }] },
		"/api/show c-embed": { capabilities: ["embedding"] },
			"/api/show d": { capabilities: ["completion", "thinking"], thinking: { values: [false, true] } },
		"/api/show a:8b": { capabilities: ["completion", "tools", "thinking", "vision"], thinking: { values: ["none", "low", "max"] },
			parameters: "num_ctx  1000" },
		"/api/show b:latest": { capabilities: ["completion"], parameters: 'stop "x"\nnum_ctx                        16000' },
	});
	expect(ollama.found.map(({ id, context, takes, tools, thinking }) => [id, context, takes, tools, thinking])).toEqual([
		["a:8b", 32_000, ["image"], true, ["off", "low", "max"]], ["b:latest", 16_000, [], false, []],
		["d", 0, [], false, ["off", "high"]],
	]);

	const router = await listed("openrouter", { "/v1/models": { data: [
		{
			id: "made/thinker", name: "Thinker", context_length: 200_000, top_provider: { max_completion_tokens: 64_000 },
			architecture: { input_modalities: ["text", "image", "file"], output_modalities: ["text"] },
				supported_parameters: ["tools", "reasoning"],
			reasoning: { mandatory: true, supported_efforts: ["none", "low", "high"] },
			pricing: { prompt: "0.000003", completion: "0.000015", input_cache_read: "0.0000003" },
		},
		{ id: "made/plain", supported_parameters: ["temperature"], pricing: { prompt: "-1", completion: "-1" } },
		{ id: "made/painter", architecture: { output_modalities: ["image"] } }, { id: "made/thinker:batch" },
	] } });
	expect(router.found).toEqual([
		{ id: "made/thinker", name: "Thinker", context: 200_000, maxOutput: 64_000, takes: ["image", "pdf"], tools: true,
			thinking: ["low", "high"], price: { prompt: 3, cached: 0.3, written: 15 } },
		{ id: "made/plain", name: "made/plain", context: 0, maxOutput: 0, takes: [], tools: false, thinking: [], price: null },
	]);

	const claude = await listed("anthropic", { "/v1/models?limit=1000": { data: [{
		type: "model", id: "claude-opus-5-6", display_name: "Claude Opus 5.6", max_input_tokens: 1_000_000, max_tokens: 128_000,
		capabilities: {
			image_input: { supported: true }, pdf_input: { supported: true },
				thinking: { supported: true, types: { disabled: { supported: false } } },
			effort: { supported: true, low: { supported: true }, medium: { supported: true }, high: { supported: true },
				max: { supported: false } },
		},
	}] } });
	expect(claude.found[0]).toMatchObject({ name: "Claude Opus 5.6", context: 1_000_000, maxOutput: 128_000, takes: ["image", "pdf"],
		thinking: ["low", "medium", "high"] });
	expect(claude.found[0].price?.written).toBeGreaterThan(0);

	const google = await listed("gemini", { "/v1beta/models?pageSize=1000": { models: [
		{ name: "models/gemini-4-neon", displayName: "Gemini 4 Neon", inputTokenLimit: 1_048_576, outputTokenLimit: 65_536,
			supportedGenerationMethods: ["generateContent"], thinking: true },
		{ name: "models/gemini-embedding", supportedGenerationMethods: ["embedContent"] },
	] } }, "/v1beta");
	expect(google.found).toHaveLength(1);
	expect(google.found[0]).toMatchObject({ id: "gemini-4-neon", name: "Gemini 4 Neon", context: 1_048_576, maxOutput: 65_536,
		takes: ["image", "audio", "video", "pdf"], thinking: ["low", "medium", "high", "max"] });

	// What the list leaves out comes from the small table; what isn't in it stays unknown.
	const openai = await listed("openai", { "/v1/models": { data: [{ id: "gpt-6-sol" }, { id: "text-embedding-3" },
		{ id: "gpt-4o" }] } });
	expect(openai.found.map(({ id, thinking, context }) =>
		[id, thinking, context > 0])).toEqual([["gpt-6-sol", ["off", "low", "medium", "high", "max"], true], ["gpt-4o", [], false]]);

	const page = serve("custom", json({ hello: "you" }));
	expect((await failure(models().list(page.server, never()))).message).toContain("isn't a list of models");
	const keyless = serve("vllm", json({ error: { message: "Unauthorized" } }, 401));
	expect(await failure(models().list({ ...keyless.server, secrets: {} }, never()))).toMatchObject({ kind: "key",
		message: "Made-up wants a key (401): Unauthorized" });
});

test("the levels of a model whose server says nothing are those of its maker, wherever it runs", () => {
	const of = (known: string, id: string, told?: string[]) =>
		levelsOf(lineOf({ id: "a", name: "", known, values: {}, secrets: [] })!, id, told);
	const cases: [string, string][] = [
		["Qwen3.5-35B-A3B-Q4_K_M.gguf", "off high"], ["qwen/qwen-4-max", "off low high max"], ["qwen2.5-coder:7b", ""], ["qwq-32b", ""],
		["openai/gpt-oss-120b", "low medium high"], ["gpt-6-sol", "off low medium high max"], ["gpt-4o", ""], ["deepseek-r1:8b", ""],
		["deepseek-v4-pro", "off low high max"], ["glm-5.4", "low high max"], ["glm-4.7-flash", "off high"], ["gemma-4-31b-it", "off high"],
		["gemma-3-27b-it", ""], ["Llama-3.3-70B-Instruct", ""], ["anthropic/claude-opus-5-6", "low medium high max"],
		["google/gemini-2.5-pro", "low medium high"], ["mistral-small-4", "off high"], ["my-own-model", "off low medium high"],
	];
	for (const known of ["llamacpp", "omni", "vllm", "lmstudio", "ollama", "litellm"]) {
		for (const [id, levels] of cases) expect(of(known, id).thinking.join(" "), `${known} ${id}`).toBe(levels);
	}
	// What the server says goes before that, with its own word where that is another.
	expect(of("llamacpp", "my-own-model", ["minimal", "high", "xhigh"])).toEqual({ thinking: ["low", "high", "max"],
		words: { low: "minimal", max: "xhigh" } });
	expect(of("llamacpp", "Qwen3.5-35B", ["none", "low", "medium"])).toEqual({ thinking: ["off", "low", "medium"],
		words: { low: "low", medium: "medium" } });
	expect(of("openai", "gpt-6-sol", ["none", "low", "xhigh"])).toEqual({ thinking: ["off", "low", "max"], words: { max: "xhigh" } });
});

test("a llama.cpp's template says which levels there are, and one with many models is asked only for the loaded ones", async () => {
	const says = async (props: Json) => (await listed("llamacpp", {
		"/v1/models": { data: [{ id: "my-own-model" }] }, "/props": { default_generation_settings: { n_ctx: 4096 }, ...props },
	})).found[0];
	const caps = (levels: string[]) => ({ chat_template_caps: { supports_reasoning_effort: levels.length > 0, reasoning_effort_levels: levels } });
	expect((await says({ chat_template: "{% if enable_thinking %}", ...caps([]) })).thinking).toEqual(["off", "high"]);
	expect((await says({ chat_template: "{{ messages }}", ...caps([]) })).thinking).toEqual([]);
	expect(await says({ chat_template: "{{ reasoning_effort }}", ...caps(["low", "high", "xhigh"]) })).toMatchObject({
		thinking: ["low", "high", "max"], words: { max: "xhigh" } });
	// An older one has only the template, and the oldest nothing.
	expect((await says({ chat_template: "{{ enable_thinking }}" })).thinking).toEqual(["off", "high"]);
	expect((await says({})).thinking).toEqual(["off", "low", "medium", "high"]);

	const many = await listed("llamacpp", {
		"/v1/models": { data: [{ id: "a/one", status: { value: "loaded" } }, { id: "two", status: { value: "unloaded" } }] },
		"/props?model=a%2Fone&autoload=false": { default_generation_settings: { n_ctx: 8192 }, chat_template: "{{ enable_thinking }}" },
	});
	expect(many.found.map(({ id, context, thinking }) => [id, context, thinking.join(" ")])).toEqual([["a/one", 8192, "off high"],
		["two", 0, "off low medium high"]]);
	expect(many.at.got.map(({ path }) => path)).toEqual(["/v1/models", "/props?model=a%2Fone&autoload=false"]);
});

test("a level that the server refuses is taken out with a word, and not asked for again", async () => {
	const levels: Json[] = [];
	let knows = ["low", undefined];
	let status = 200;
	const page: Page = (got, reply) => {
		if (!got.json) return json({ data: [{ id: "my-own-model" }] })(got, reply);
		levels.push(got.json.reasoning_effort);
		if (!knows.includes(got.json.reasoning_effort)) return json({ error: { message: "reasoning_effort is not supported" } }, 400)(got, reply);
		if (status !== 200) return json({ error: { message: "Overloaded" } }, status)(got, reply);
		return reply.writeHead(200, { "content-type": "text/event-stream" }).end(CHAT);
	};
	const request = ask("my-own-model", { thinking: "high" });
	const run = async (api = models(), at = serve("vllm", page)) => {
		const pieces: Piece[] = [];
		levels.length = 0;
		const answer = await api.send(at.server, request, never(), (piece) => pieces.push(piece)).catch((error: ModelError) => error);
		return { api, at, answer, asked: [...levels], told: pieces.flatMap((piece) => (piece.type === "level" ? [piece] : [])) };
	};
	const first = await run();
	expect(first.asked).toEqual(["high", "medium", "low"]);
	expect(first.told).toEqual([{ type: "level", now: "low", left: ["off", "low"],
		text: `Made-up doesn't know "high" and "medium" as a level of thinking for my-own-model. Arbor asks for "low" now and doesn't offer what it doesn't know any more.` }]);
	const again = await run(first.api, first.at);
	expect([again.asked, again.told]).toEqual([["low"], []]);
	// The list still has them, but it is known better.
	expect((await first.api.list(first.at.server, never()))[0].thinking).toEqual(["off", "low"]);

	// It is learned though the request fails for another reason then.
	status = 503;
	const busy = await run();
	expect([busy.answer instanceof ModelError && busy.answer.kind, busy.told.length]).toEqual(["busy", 1]);
	expect((await run(busy.api, busy.at)).asked).toEqual(["low"]);

	// Refused without any level too: it wasn't the level, so all stay.
	knows = [];
	const other = await run();
	expect([other.answer instanceof ModelError && other.answer.kind, other.told]).toEqual(["refused", []]);
	expect((await run(other.api, other.at)).asked).toEqual(other.asked);

	// A thought of another model that is refused is no level.
	const thought = serve("vllm", json({ error: { message: "Invalid signature in thinking config" } }, 400));
	expect((await failure(models().send(thought.server, request, never(), () => {}))).kind).toBe("refused");
	expect(thought.got).toHaveLength(1);
});

// ---- The table and the clouds -------------------------------------------------------------------------------------------

test("every line of the table is whole", () => {
	const { known } = models();
	expect(new Set(known.map(({ id }) => id)).size).toBe(known.length);
	expect(new Set(known.map(({ name }) => name)).size).toBe(known.length);
	const cloud = known.findIndex(({ local }) => !local);
	expect(known.slice(cloud).some(({ local }) => local)).toBe(false);
	for (const { id, about, local, keyPage, fields } of known) {
		const line = lineOf({ id, name: "", known: id, values: {}, secrets: [] })!;
		expect(about.length, id).toBeGreaterThan(5);
		if (line.format === "program") continue; // It has neither an address nor a key.
		expect(keyPage.startsWith("https://"), id).toBe(!local);
		expect(fields.at(-1)?.key, id).toBe("key");
		const keys = fields.map(({ key }) => key);
		expect(new Set(keys).size, id).toBe(keys.length);
		// Every place in an address has its field, and what comes out is an address.
		for (const [, name] of line.base.matchAll(/\{(\w+)\}/g)) expect(keys, id).toContain(name);
		if (line.base) expect(URL.canParse(line.base.replace(/\{\w+\}/g, "x")), id).toBe(true);
		expect(line.base.startsWith("https://") || local, id).toBe(true);
	}
	// A new one that has a say in where a key goes, be it an address or a program, belongs into `hostOf` in `src/engine/servers.ts`.
	const open = known.flatMap(({ fields }) => fields.filter(({ secret }) => !secret).map(({ key }) => key));
	expect([...new Set(open)].sort()).toEqual(["accessKey", "beyond", "format", "project", "region", "resource", "url"]);
	expect(nearest("max", ["off", "low", "high"])).toBe("high");
	expect(nearest("off", ["low", "high"])).toBe("low");
	expect(nearest("medium", [])).toBe("default");
	// Who wants a little thinking doesn't want none.
	expect(nearest("low", ["off", "high"])).toBe("high");
	expect(nearest("low", ["off"])).toBe("default");
	expect(["localhost:8080", "192.168.1.5:1234/", "made-up.example/api/", "https://made-up.example/v1/chat/completions"]
		.map((typed) => addressOf(typed, "chat")))
		.toEqual(["http://localhost:8080/v1", "http://192.168.1.5:1234/v1", "https://made-up.example/api",
			"https://made-up.example/v1"]);
});

test("a request to Amazon is signed as its own example is", () => {
	// "get-vanilla" of the examples Amazon publishes for Signature Version 4.
	const values: Record<string, string> = { region: "us-east-1", accessKey: "AKIDEXAMPLE",
		secretKey: ["wJalrXUtnFEMI/K7MDENG", "bPxRfiCYEXAMPLEKEY"].join("+") };
	const at = { field: (name: string) => values[name] ?? "" };
	const signed = sign(at, "GET", "https://example.amazonaws.com/", "", new Date("2015-08-30T12:36:00Z"), "service");
	expect(signed["x-amz-date"]).toBe("20150830T123600Z");
	expect(signed.authorization).toContain("SignedHeaders=host;x-amz-date, "
		+ "Signature=5fa00fa31553b73ebf1942676e86291e8372ff2a2260956d9b8aae1d763fbf31");
	expect(sign({ field: (name) => (name === "token" ? "T" : at.field(name)) }, "GET", "https://example.amazonaws.com/",
		"")["x-amz-security-token"]).toBe("T");
});

test("Bedrock is asked in Amazon's way, signed or with its own key", async () => {
	const { id, bytes } = FORMATS[4];
	const at = serve("bedrock", (_, reply) => reply.writeHead(200, { "content-type": FRAMES }).end(bytes),
		{ accessKey: "made-up-id" }, "");
	await models().send(at.server, ask(id), never(), () => {});
	await models().send({ ...at.server, secrets: { secretKey: SECRET } }, ask(id), never(), () => {});
	const [keyed, signed] = at.got;
	expect(keyed.path).toBe(`/model/${encodeURIComponent(id)}/invoke-with-response-stream`);
	expect(keyed.json.anthropic_version).toBe("bedrock-2023-05-31");
	expect([keyed.json.model, keyed.json.stream]).toEqual([undefined, undefined]);
	expect(keyed.headers.authorization).toBe(`Bearer ${SECRET}`);
	expect(signed.headers.authorization).toMatch(
		/^AWS4-HMAC-SHA256 Credential=made-up-id\/\d{8}\/us-east-1\/bedrock\/aws4_request, /);
	expect(JSON.stringify(signed)).not.toContain(SECRET);
});

test("Bedrock's bytes that are no frames are an error, not a wait", async () => {
	const bytes = async function* () { yield Buffer.from("HTTP/1.1 502 Bad Gateway, made up"); };
	expect(await framesOf(bytes()).next().then(() => "", (error: NetError) => error.kind)).toBe("broken");
});

test("Google's cloud: one sign-in for many requests, and the private key stays here", async () => {
	const { privateKey } = generateKeyPairSync("rsa", { modulusLength: 2048 });
	const key = privateKey.export({ type: "pkcs8", format: "pem" }).toString();
	let refuse = false;
	const google = serve("custom", (got, reply) =>
		json(refuse ? { error: "invalid_grant", error_description: "Invalid JWT" } : { access_token: "TOKEN", expires_in: 3600 },
		refuse ? 400 : 200)(got, reply));
	const cloud = serve("vertex", (got, reply) =>
		reply.writeHead(200, { "content-type": "text/event-stream" }).end(got.path.includes("claude") ? events(CLAUDE) : GEMINI));
	const file = JSON.stringify({ client_email: "made-up@made-up.example", private_key_id: "1", private_key: key,
		token_uri: `${google.server.provider.values.url}/token` });
	const server: Server = { provider: { ...cloud.server.provider, values: { ...cloud.server.provider.values, project: "made-up" } },
		secrets: { key: file } };
	const api = models();
	const claude = await api.send(server, ask("claude-opus-5-6"), never(), () => {});
	const gemini = await api.send(server, ask("gemini-4-neon"), never(), () => {});
	expect([claude.text, gemini.text, claude.sealed?.format, gemini.sealed?.format]).toEqual([WANT.text, WANT.text, "messages",
		"gemini"]);
	expect(cloud.got.map(({ path }) => path)).toEqual([
		"/v1/publishers/anthropic/models/claude-opus-5-6:streamRawPredict",
			"/v1/publishers/google/models/gemini-4-neon:streamGenerateContent?alt=sse",
	]);
	expect(cloud.got.every(({ headers }) => headers.authorization === "Bearer TOKEN")).toBe(true);
	expect(cloud.got[0].json).toMatchObject({ anthropic_version: "vertex-2023-10-16" });
	expect(cloud.got[0].json.model).toBeUndefined();
	expect(google.got).toHaveLength(1);
	expect(google.got[0].body).toContain("grant_type=urn%3Aietf");
	expect(google.got[0].body + cloud.got.map(({ body }) => body).join("")).not.toContain("PRIVATE");
	refuse = true;
	const failed = await failure(models().send(server, ask("gemini-4-neon"), never(), () => {}));
	expect([failed.kind, failed.message]).toEqual(["key", "Google's sign-in refused the request (400): Invalid JWT"]);
	expect((await failure(models().send({ ...server, secrets: { key: "{}" } }, ask("x"), never(), () => {}))).kind).toBe("key");
});
