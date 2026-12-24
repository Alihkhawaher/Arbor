import * as http from "node:http";
import * as https from "node:https";
import { pipeline, type Readable, type Transform } from "node:stream";
import { createBrotliDecompress, createGunzip, createInflate } from "node:zlib";
import { NetError, netError } from "./error";

export interface Ask {
	method?: string; // GET, or POST when there is a body.
	headers?: Record<string, string>;
	body?: string | Uint8Array;
	signal?: AbortSignal;
	connect?: number; // How long the connecting may take, in ms: 10 seconds.
	/** The longest silence, until the answer begins and within it, in ms: a minute. `Infinity` waits for ever. */
	silence?: number;
	redirects?: boolean; // Followed unless false: then one is a reply like any other.
	/** Already looked up: it connects to one of these, and asks nobody for the name. Only with `redirects: false`. */
	at?: { address: string; family: number }[];
}

/** The beginning of an answer whose status is below 400. */
export interface Reply {
	status: number;
	headers: Record<string, string>; // Names in small letters.
	url: string; // Where it came from, after redirects.
	/** The bytes as they come. Whoever stops reading early closes the connection. */
	bytes: AsyncIterable<Uint8Array>;
	/** All of it; an error when it is longer than `most` bytes, 32 MB if nothing is said. */
	all(most?: number): Promise<Buffer>;
	text(most?: number): Promise<string>;
}

const REDIRECTS = 10;
/** A map, as a server may name anything: "constructor" would be found in an object. */
const UNPACK = new Map<string, () => Transform>([["gzip", createGunzip], ["br", createBrotliDecompress],
	["deflate", createInflate]]);
const REFUSAL = 64_000; // So much is read of what a server says about a refusal.
const LONGEST_TIMER = 2 ** 31 - 1;
/** What goes along to another server after a redirect. Everything else could be a secret, and is cut out of errors. */
const PLAIN = ["accept", "accept-language", "content-type", "user-agent", "range"];

/** Asks and waits for the beginning of the answer. Everything that goes wrong, a status of 400 or more too, is a `NetError`. */
export async function request(address: string, ask: Ask = {}): Promise<Reply> {
	let url = parse(address);
	// Another name after a redirect would lead to the addresses of the first.
	if (ask.at && (ask.redirects !== false || !ask.at.length)) throw new Error("`at` needs an address, and `redirects: false`.");
	let { method = ask.body === undefined ? "GET" : "POST", body } = ask;
	let headers: Record<string, string> = { "user-agent": "Arbor", "accept-encoding": "identity" };
	for (const [name, value] of Object.entries(ask.headers ?? {})) headers[name.toLowerCase()] = value;
	const secrets = Object.entries(headers).filter(([name]) => !PLAIN.includes(name) && name !== "accept-encoding")
		.flatMap(([, value]) => [value, value.replace(/^\w+ /, "")]).filter((value) => value.length >= 6);

	for (let turn = 0; turn <= REDIRECTS; turn++) {
		const reply = await send(url, { ...ask, method, headers, body });
		const { status } = reply;
		if (status >= 400) {
			let said = await reply.start(REFUSAL);
			for (const secret of secrets) said = said.replaceAll(secret, "…");
			throw new NetError("refused", `${url.host} refused the request (${status}).`, status, reply.headers, said);
		}
		const to = reply.headers.location;
		if (ask.redirects === false || !to || ![301, 302, 303, 307, 308].includes(status)) return reply;
		await reply.start(0);
		const next = parse(to, url);
		if (url.protocol === "https:" && next.protocol !== "https:") {
			throw new NetError("address", `${url.host} leads from https to plain http: not followed.`);
		}
		if (next.origin !== url.origin) headers = Object.fromEntries(Object.entries(headers).filter(([name]) => PLAIN.includes(name)));
		if (status === 303 || (status < 303 && method === "POST")) {
			if (method !== "HEAD") method = "GET";
			body = undefined;
			delete headers["content-type"];
		}
		url = next;
	}
	throw new NetError("address", `${url.host} leads on to another address again and again.`);
}

function parse(address: string, base?: URL): URL {
	const url = URL.canParse(address, base?.href) ? new URL(address, base) : null;
	if (!url || !/^https?:$/.test(url.protocol)) throw new NetError("address", "That is no address that begins with http:// or https://.");
	if (url.username || url.password) throw new NetError("address", `A name or password can't stand in the address of ${url.host}.`);
	return url;
}

/** A connection of its own to one of these: one that was kept may lead elsewhere. */
function only(at: NonNullable<Ask["at"]>): http.RequestOptions {
	return {
		agent: false,
		lookup: (_, { all }, found) => process.nextTick(() => (all ? found(null, at) : found(null, at[0].address, at[0].family))),
	};
}

type Begun = Reply & { start(most: number): Promise<string> };

function send(url: URL, ask: Ask, again = false): Promise<Begun> {
	const { signal, connect = 10_000, silence = 60_000 } = ask;
	const { host } = url;
	const stopped = () => new NetError("stopped", "Stopped.");
	return new Promise((done, fail) => {
		if (signal?.aborted) return fail(stopped());
		const secure = url.protocol === "https:";
		const sent = (secure ? https : http).request(url, { method: ask.method, headers: ask.headers, ...(ask.at && only(ask.at)) });
		let answer: http.IncomingMessage | null = null;
		const end = (why: NetError) => (answer ?? sent).destroy(why);
		const stop = () => end(stopped());
		signal?.addEventListener("abort", stop, { once: true });
		const over = () => signal?.removeEventListener("abort", stop);

		/** Ends it when nothing was sent or received for so long. While it connects nothing can be sent yet. */
		let timer: NodeJS.Timeout | undefined;
		const watch = (time: number, why: () => NetError, connects = false) => {
			clearTimeout(timer);
			const before = sent.socket?.bytesWritten;
			const late = () => (connects || sent.socket?.bytesWritten === before ? end(why()) : watch(time, why));
			if (time <= LONGEST_TIMER) timer = setTimeout(late, time);
		};
		const silent = () => new NetError("broken", `${host} said nothing for ${Math.round(silence / 1000)} seconds.`);

		watch(connect, () => new NetError("unreached",
			`${host} can't be reached: no connection in ${Math.round(connect / 1000)} seconds.`), true);
		sent.on("socket", (socket) => {
			const ready = () => watch(silence, silent);
			socket.setKeepAlive(true, 30_000); // A silence of minutes would else end at some router on the way.
			if (sent.reusedSocket || !(socket.connecting || (secure && "secureConnecting" in socket && socket.secureConnecting))) ready();
			else socket.once(secure ? "secureConnect" : "connect", ready);
		});
		let failed = false;
		sent.on("error", (error: NodeJS.ErrnoException) => {
			failed = true;
			clearTimeout(timer);
			over();
			if (answer) return;
			// The server had closed a connection that was kept from before, just as it was used again.
			if (sent.reusedSocket && !again && ["ECONNRESET", "EPIPE"].includes(error.code ?? "")) send(url, ask, true).then(done, fail);
			else fail(signal?.aborted ? stopped() : netError(error, host, false));
		});
		// A server that wants to speak something else than http (101) gives neither an answer nor an error.
		sent.on("close", () => {
			if (answer || failed) return;
			clearTimeout(timer);
			over();
			fail(signal?.aborted ? stopped() : new NetError("broken", `${host} gave no answer that can be read.`));
		});
		sent.on("response", (response) => {
			answer = response;
			clearTimeout(timer);
			const headers = Object.fromEntries(Object.entries(response.headers).map(([name, value]) => [name, String(value)]));
			const unpack = UNPACK.get(headers["content-encoding"]);
			// Not asked for, but some send it all the same.
			const body: Readable = unpack ? pipeline(response, unpack(), () => {}) : response;

			async function* read(): AsyncGenerator<Uint8Array> {
				const source = body[Symbol.asyncIterator]() as AsyncIterator<Uint8Array>;
				let ended = false;
				try {
					for (;;) {
						watch(silence, silent);
						const next = await source.next();
						clearTimeout(timer);
						if (signal?.aborted) throw stopped();
						if (next.done) break;
						yield next.value;
					}
					ended = true;
				} catch (error) {
					ended = true;
					response.destroy();
					throw signal?.aborted ? stopped() : netError(error, host, true);
				} finally {
					clearTimeout(timer);
					over();
					if (!ended) void rest(source, response);
				}
			}
			const bytes = read();
			async function gather(most: number, cut: boolean): Promise<Buffer> {
				const parts: Uint8Array[] = [];
				let size = 0;
				for await (const part of bytes) {
					parts.push(part);
					size += part.length;
					if (size > most && !cut) throw new NetError("broken", `The answer of ${host} is longer than ${most} bytes.`);
					if (size >= most && cut) break;
				}
				return Buffer.concat(parts);
			}
			const all = (most = 32_000_000) => gather(most, false);
			done({
				status: response.statusCode ?? 0, headers, url: url.href, bytes, all,
				text: async (most) => new TextDecoder().decode(await all(most)),
				start: async (most) => (await gather(most, true).catch((error) => {
					if (signal?.aborted) throw error;
					return Buffer.alloc(0);
				})).toString("utf8", 0, most),
			});
		});
		sent.end(ask.body);
	});
}

/** After a stream's last event its end is a moment away: with it the connection can be used again. Else it is closed. */
async function rest(source: AsyncIterator<unknown>, response: http.IncomingMessage) {
	const timer = setTimeout(() => response.destroy(), 50);
	try {
		while (!(await source.next()).done);
	} catch {
		// It was closed.
	}
	clearTimeout(timer);
}
