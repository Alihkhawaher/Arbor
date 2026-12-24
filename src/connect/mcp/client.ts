/**
 * The client's side of the Model Context Protocol, over any wire. It speaks the protocol as it was until 2025-11-25, with its
 * greeting, and to a server that knows only the newer one (from 2026-07-28) that one, where every request says it all.
 */

import { type Fields, isFields, say, textOf } from "../util";

export interface Message {
	jsonrpc?: string; id?: string | number | null; method?: string; params?: Fields; result?: unknown; error?: unknown;
}

/** One way to a server. */
export interface Wire {
	/** Sends one message. When `answers` is true, the reply has been given to `Ends.message` once this is done. */
	send(message: Message, signal: AbortSignal, headers: Record<string, string>): Promise<void>;
	readonly answers: boolean;
	close(): Promise<void>;
}

/** What a wire tells the client. */
export interface Ends { message(message: Message): void; closed(why: string): void }

/** The server's own "no". */
export class ServerError extends Error {
	constructor(readonly code: number, message: string, readonly data: unknown) {
		super(message);
	}
}

export interface McpTool {
	name: string; title: string; about: string; schema: Fields; reads: boolean; destroys: boolean;
	said: boolean; // It says whether it takes something away.
}

const GREETING = "2025-11-25";
const NEWER = "2026-07-28";
const START_TIME = 180_000; // `npx` may have to load the server first.
const LIST_TIME = 60_000;
const ME = { name: "Arbor", version: "1.0" }; // Of this client, not of the program.
const PREFIX = "io.modelcontextprotocol/";

interface Waiting { done(result: Fields): void; fail(error: Error): void; more(text: string): void }

export class Client {
	private readonly waiting = new Map<number, Waiting>();
	private last = 0;
	private retired = false;
	private spoken = ""; // What a server of the older protocol answered with,
	private newer = ""; // or the newer version, when it knows only that.
	private wire!: Wire;
	/** Why the way to the server is closed; empty while it is open. */
	closed = "";

	constructor(private readonly listChanged: () => void) {}

	readonly ends: Ends = {
		message: (message) => this.take(message),
		closed: (why) => {
			this.closed ||= why || "The server ended.";
			for (const { fail } of this.waiting.values()) fail(new Error(this.closed));
			this.waiting.clear();
		},
	};

	/** Greets the server. */
	async open(wire: Wire, signal: AbortSignal): Promise<void> {
		this.wire = wire;
		let first: unknown;
		try {
			const hello = await this.request(
				"initialize", { protocolVersion: GREETING, capabilities: {}, clientInfo: ME }, START_TIME, signal,
			);
			this.spoken = textOf(hello.protocolVersion) || GREETING;
			await this.tell("notifications/initialized");
			return;
		} catch (error) {
			if (!(error instanceof ServerError)) throw error;
			first = error;
		}
		this.newer = NEWER;
		try {
			await this.request("server/discover", {}, LIST_TIME, signal);
		} catch {
			this.newer = "";
			throw first;
		}
	}

	async tools(signal: AbortSignal): Promise<McpTool[]> {
		const all: McpTool[] = [];
		const seen = new Set<unknown>();
		for (let cursor: unknown; ;) {
			const page = await this.request("tools/list", cursor ? { cursor } : {}, LIST_TIME, signal);
			for (const tool of Array.isArray(page.tools) ? page.tools : []) {
				if (!isFields(tool) || !textOf(tool.name)) continue;
				const hints = isFields(tool.annotations) ? tool.annotations : {};
				all.push({
					name: textOf(tool.name), title: textOf(tool.title) || textOf(hints.title), about: textOf(tool.description),
					schema: isFields(tool.inputSchema) ? { ...tool.inputSchema, type: "object" } : { type: "object" },
					reads: hints.readOnlyHint === true, destroys: hints.readOnlyHint !== true && hints.destructiveHint === true,
					said: typeof hints.destructiveHint === "boolean",
				});
			}
			cursor = page.nextCursor;
			if (!cursor || seen.has(cursor)) return all;
			seen.add(cursor);
		}
	}

	/** Calls a tool. `time` is the longest silence: a word of progress begins it anew. */
	call(tool: McpTool, args: Fields, time: number, signal: AbortSignal, more: (text: string) => void): Promise<Fields> {
		return this.request("tools/call", { name: tool.name, arguments: args }, time, signal, more, tool);
	}

	async close(): Promise<void> {
		this.ends.closed("The server was stopped.");
		await this.wire?.close();
	}

	/** Another client takes its place: it closes when the calls that still run on it are over. */
	async retire(): Promise<void> {
		this.retired = true;
		if (!this.waiting.size) await this.close();
	}

	private request(
		method: string, params: Fields, time: number, signal: AbortSignal, more: (text: string) => void = () => {}, tool?: McpTool,
	): Promise<Fields> {
		if (this.closed) return Promise.reject(new Error(this.closed));
		const id = ++this.last;
		const over = new AbortController();
		return new Promise<Fields>((done, fail) => {
			let timer: NodeJS.Timeout;
			const end = (then: () => void) => {
				clearTimeout(timer);
				signal.removeEventListener("abort", stop);
				this.waiting.delete(id);
				then();
				if (this.retired && !this.waiting.size) void this.close();
			};
			const leave = (why: string) => {
				end(() => fail(new Error(why)));
				// Where each request has its own connection, its end says it already.
				if (!this.newer && !this.closed)
					void this.tell("notifications/cancelled", { requestId: id, reason: why }).catch(() => {});
				over.abort();
			};
			const stop = () => leave("Stopped.");
			const wait = () => {
				clearTimeout(timer);
				timer = setTimeout(() => leave(`The server gave no answer in ${Math.round(time / 1000)} seconds.`), time);
			};
			if (signal.aborted) return fail(new Error("Stopped."));
			signal.addEventListener("abort", stop, { once: true });
			wait();
			this.waiting.set(id, {
				done: (result) => end(() => done(result)),
				fail: (error) => end(() => fail(error)),
				more: (text) => {
					wait();
					if (text) more(text);
				},
			});
			const meta: Fields = tool ? { progressToken: id } : {};
			if (this.newer) {
				meta[`${PREFIX}protocolVersion`] = this.newer;
				meta[`${PREFIX}clientInfo`] = ME;
				meta[`${PREFIX}clientCapabilities`] = {};
			}
			const full = Object.keys(meta).length ? { ...params, _meta: meta } : params;
			this.wire.send(
				{ jsonrpc: "2.0", id, method, params: full }, over.signal, this.headers(method, params, tool),
			).then(() => {
				if (this.wire.answers) this.waiting.get(id)?.fail(new Error("The server ended its answer before it was whole."));
			}, (error) => this.waiting.get(id)?.fail(error instanceof Error ? error : new Error(say(error))));
		});
	}

	private tell(method: string, params: Fields = {}): Promise<void> {
		return this.wire.send({ jsonrpc: "2.0", method, params }, AbortSignal.timeout(LIST_TIME), this.headers(method, params));
	}

	/** For a server on the web. The newer protocol wants the most important fields there as well. */
	private headers(method: string, params: Fields, tool?: McpTool): Record<string, string> {
		if (!this.newer) return this.spoken ? { "mcp-protocol-version": this.spoken } : {};
		const headers: Record<string, string> = { "mcp-protocol-version": this.newer, "mcp-method": method };
		if (tool) headers["mcp-name"] = plain(tool.name);
		for (const [name, about] of Object.entries(isFields(tool?.schema.properties) ? tool.schema.properties : {})) {
			const value = (params.arguments as Fields)[name];
			if (isFields(about) && textOf(about["x-mcp-header"]) && ["string", "number", "boolean"].includes(typeof value)) {
				headers[`mcp-param-${about["x-mcp-header"]}`] = plain(String(value));
			}
		}
		return headers;
	}

	private take(message: Message): void {
		const { id } = message;
		const method = textOf(message.method);
		const params = isFields(message.params) ? message.params : {};
		if (method) {
			if (method === "notifications/tools/list_changed") this.listChanged();
			else if (method === "notifications/progress") {
				const { progress, total, message: text } = params;
				const part = typeof progress === "number" && typeof total === "number" ? `${progress}/${total}` : "";
				this.waiting.get(numberOf(params.progressToken))?.more([part, textOf(text)].filter(Boolean).join(" "));
			}
			if (id === undefined || id === null) return;
			// Arbor offers a server nothing to ask for; that it is alive it may ask.
			const answer = method === "ping" ? { result: {} } : {
				error: { code: -32601, message: `Arbor doesn't know ${method}.` },
			};
			void this.wire.send(
				{ jsonrpc: "2.0", id, ...answer }, AbortSignal.timeout(LIST_TIME), this.headers(method, {}),
			).catch(() => {});
			return;
		}
		const waiting = this.waiting.get(numberOf(id));
		if (!waiting) return;
		if (isFields(message.error)) {
			const { code, message: text, data } = message.error;
			waiting.fail(new ServerError(numberOf(code), textOf(text) || "The server refused without saying why.", data));
		} else waiting.done(isFields(message.result) ? message.result : {});
	}
}

/** What a server sends may be anything; `Number` of an object can throw. */
const numberOf = (value: unknown) => (typeof value === "number" || typeof value === "string" ? Number(value) : Number.NaN);

/** A header takes plain characters only. */
function plain(value: string): string {
	return /^[\x21-\x7e]([\x20-\x7e]*[\x21-\x7e])?$/.test(value) && !value.startsWith("=?base64?") ? value
		: `=?base64?${Buffer.from(value).toString("base64")}?=`;
}
