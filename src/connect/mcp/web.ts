/** A server on the web: streamable HTTP, and the older form with one lasting stream of events beside it. */

import { eventsOf, NetError, type Reply, request } from "../../net";
import { isFields, say, sleep } from "../util";
import { type Ends, type Message, ServerError, type Wire } from "./client";

/** The server wants a sign-in, or one that allows more. `challenge`: its `WWW-Authenticate`. */
export class SignInNeeded extends Error {
	constructor(readonly challenge: string) {
		super("The server wants you to sign in: Settings, MCP servers.");
	}
}

/** The server doesn't know this connection any more. */
export class Forgotten extends Error {}

/** It is no server of this form: it may be one of the older. */
export class OtherForm extends Error {}

export interface Site { url: string; headers: Record<string, string>; token(): Promise<string | null> }

const forever = { silence: Infinity }; // The client has its own patience.

async function ask(
	site: Site, url: string, method: string, headers: Record<string, string>, signal: AbortSignal, body?: string,
): Promise<Reply> {
	const token = await site.token();
	const all = { ...site.headers, ...(token ? { authorization: `Bearer ${token}` } : {}), ...headers };
	try {
		return await request(url, { ...forever, method, headers: all, body, signal });
	} catch (error) {
		if (!(error instanceof NetError) || error.kind !== "refused") throw error;
		const challenge = error.headers["www-authenticate"] ?? "";
		if (error.status === 401 || (error.status === 403 && /insufficient_scope/.test(challenge)))
			throw new SignInNeeded(challenge);
		throw error;
	}
}

/** What a refusal says: the protocol's own error when there is one in it, else its words. */
function refusal(error: unknown): unknown {
	if (!(error instanceof NetError) || error.kind !== "refused") return error;
	try {
		const { error: inside } = JSON.parse(error.body);
		if (isFields(inside)) return new ServerError(Number(inside.code), String(inside.message), inside.data);
	} catch {
		// No JSON.
	}
	const words = error.body.replace(/<[^>]*>/g, " ").replace(/\s+/g, " ").trim(); // Whoever hides secrets in it cuts it.
	return new Error(words ? `${error.message} It says: ${words}` : error.message);
}

export function openSite(site: Site, ends: Ends): Wire {
	let session = "";
	let greeted = false;
	const closing = new AbortController();
	const own = () => (session ? { "mcp-session-id": session } : undefined);

	/** Gives on what comes. The id of the last event, when the stream ended before the reply to `wanted`. */
	async function read(reply: Reply, wanted: unknown): Promise<{ last: string; replied: boolean }> {
		let last = "";
		let replied = false;
		const take = (text: string) => {
			const read: unknown = JSON.parse(text);
			for (const message of (Array.isArray(read) ? read : [read]).filter(isFields) as Message[]) {
				if (message.method === undefined && message.id === wanted) replied = true;
				ends.message(message);
			}
		};
		if (!/text\/event-stream/.test(reply.headers["content-type"] ?? "")) {
			const text = await reply.text();
			if (text.trim()) take(text);
			return { last, replied };
		}
		try {
			for await (const { data, id } of eventsOf(reply.bytes)) {
				last = id;
				if (data.trim()) take(data);
				if (replied) break;
			}
		} catch (error) {
			if (!last || !(error instanceof NetError) || error.kind !== "broken") throw error;
		}
		return { last, replied };
	}

	return {
		answers: true,
		async send(message, signal, headers) {
			const either = AbortSignal.any([signal, closing.signal]);
			const accept = { accept: "application/json, text/event-stream", ...headers, ...own() };
			let reply: Reply;
			try {
				reply = await ask(
					site, site.url, "POST", { ...accept, "content-type": "application/json" }, either, JSON.stringify(message),
				);
			} catch (error) {
				// Whatever else it says: by the protocol that is a connection it doesn't know, as after a restart.
				if (error instanceof NetError && error.status === 404 && session)
					throw new Forgotten("The server has forgotten this connection.");
				const said = refusal(error);
				if (said instanceof ServerError || !(error instanceof NetError)) throw said;
				if (!greeted && message.method === "initialize" && [400, 404, 405].includes(error.status))
					throw new OtherForm(say(said));
				throw said;
			}
			greeted = true;
			session = reply.headers["mcp-session-id"] ?? session;
			const wanted = message.method === undefined ? undefined : message.id;
			let { last, replied } = await read(reply, wanted);
			// The server may let go of the stream before it has the answer, and is asked for the rest.
			for (let turn = 1; wanted !== undefined && !replied && last && turn <= 10; turn++) {
				await sleep(Math.min(turn, 5) * 500);
				const more = await ask(
					site, site.url, "GET", { ...accept, accept: "text/event-stream", "last-event-id": last }, either,
				).catch((error) => {
					throw refusal(error);
				});
				const next = await read(more, wanted);
				last = next.last || last;
				replied = next.replied;
			}
		},
		async close() {
			closing.abort();
			const signal = AbortSignal.timeout(2000);
			if (session) await ask(site, site.url, "DELETE", { ...own() }, signal).then((reply) => reply.text()).catch(() => {});
		},
	};
}

/** The older form: a lasting stream of events says where messages go, and brings every answer. */
export async function openOldSite(site: Site, ends: Ends, signal: AbortSignal, patience = 30_000): Promise<Wire> {
	const closing = new AbortController();
	let late = "";
	const timer = setTimeout(() => {
		late = `The server didn't say in ${patience / 1000} seconds where messages go.`;
		closing.abort();
	}, patience);
	const stream = await ask(
		site, site.url, "GET", { accept: "text/event-stream" }, AbortSignal.any([closing.signal, signal]),
	).catch((error) => {
		clearTimeout(timer);
		throw late ? new Error(late) : refusal(error);
	});
	if (!/text\/event-stream/.test(stream.headers["content-type"] ?? "")) {
		clearTimeout(timer);
		closing.abort();
		throw new Error("What answers at this address is no MCP server.");
	}
	let post = "";
	let found = () => {};
	const ready = new Promise<void>((done) => (found = done));
	const reading = (async () => {
		for await (const { event, data } of eventsOf(stream.bytes)) {
			if (event === "endpoint") {
				const to = new URL(data, site.url);
				// Else a server could have the headers, with the key in them, sent to another.
				if (to.origin !== new URL(site.url).origin)
					throw new Error("The server leads to another one for its messages. That isn't followed.");
				post = to.href;
				found();
			} else if (data.trim()) {
				const message: unknown = JSON.parse(data);
				if (isFields(message)) ends.message(message as Message);
			}
		}
	})().then(
		() => "The server closed the connection.",
		(error) => late || (closing.signal.aborted ? "The server was stopped." : say(error)),
	);
	void reading.then((why) => {
		ends.closed(why);
		found();
	});
	await ready;
	clearTimeout(timer);
	if (!post) throw new Error((await reading) || "The server doesn't say where messages go.");
	return {
		answers: false,
		async send(message, stop, headers) {
			const either = AbortSignal.any([stop, closing.signal]);
			const reply = await ask(
				site, post, "POST", { "content-type": "application/json", ...headers }, either, JSON.stringify(message),
			).catch((error) => {
				throw refusal(error);
			});
			await reply.text();
		},
		async close() {
			closing.abort();
		},
	};
}
