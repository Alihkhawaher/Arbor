/** One provider, ready to be asked: its line of the table, its address, its key, and everything that is sent there. */

import { ModelError, type Server } from "../api";
import { type Ask as NetAsk, NetError, nearby, type Reply, request } from "../net";
import { sign } from "./bedrock";
import { bodyText, type Json, parse } from "./common";
import { fromNet, refusal } from "./fail";
import { signIn, type Tokens } from "./google";
import { type Format, KEY, type Line, lineOf } from "./table";

const MINUTE = 60_000;
/** For lists and small questions. */
export const PATIENCE = 30_000;

export class Target {
	readonly line: Line;
	readonly name: string;
	readonly base: string;
	readonly near: boolean; // On the user's own network.

	constructor(private readonly server: Server, readonly signal: AbortSignal, private readonly tokens: Tokens) {
		const { provider, secrets } = server;
		const line = lineOf(provider);
		if (!line) throw new ModelError("refused", `This Arbor doesn't know the provider of "${provider.name}". Add it again.`);
		this.line = line;
		this.name = provider.name.trim() || line.name;
		for (const field of line.fields ?? []) {
			if (field.required && !this.field(field.key)) throw this.missing(field.label, field.secret);
		}
		const typed = provider.values.url?.trim() ?? "";
		if (!typed && !line.base) throw this.missing("Address", false);
		this.base = !typed || typed.replace(/\/+$/, "") === line.base ? this.filled(line.base) : addressOf(typed, line.format);
		this.near = nearby(this.base);
		if (!this.field(KEY)) {
			if (!line.local && !line.keyless) throw this.missing(line.keyLabel ?? "Key", true);
		} else if (!line.keyLabel && !/^[\x21-\x7e]+$/.test(this.field(KEY))) {
			throw new ModelError("key", `The key of ${this.name} has a space or a letter in it that no key has. Copy it again.`);
		}
		if (!this.near && !this.base.startsWith("https:") && Object.values(secrets).some(Boolean)) {
			const { host } = new URL(this.base);
			throw new ModelError("refused", `The key isn't sent to ${host} without https, as others could read it on the way.`);
		}
	}

	private missing(label: string, secret: boolean) {
		return new ModelError(secret ? "key" : "refused", `${this.name} has no ${label.toLowerCase()} yet. Add it in the settings.`);
	}

	/** What the user gave in this field, or what stands there by itself. */
	field(key: string): string {
		const { provider, secrets } = this.server;
		return (secrets[key] ?? provider.values[key])?.trim() || (this.line.fields?.find((field) => field.key === key)?.default ?? "");
	}

	/** The line's own address with the user's fields in it. */
	private filled(base: string): string {
		return (this.line.mend ?? ((made) => made))(base.replace(/\{(\w+)\}/g, (_, key) => {
			const value = this.field(key);
			// Anything else could make it another server's address, and the key would go there.
			if (/^[\w-]+$/.test(value)) return value;
			throw new ModelError("refused", `The ${key} of ${this.name} isn't right: letters, digits and "-" only.`);
		}));
	}

	get id(): string {
		return this.server.provider.id;
	}

	/** Only the same model at the same provider can read what it sealed. */
	by(model: string): string {
		return `${this.id}/${model}`;
	}

	/** `page` under the address, before the query the address may have. */
	url(page: string): string {
		return page.startsWith("https:") ? page : join(this.base, page);
	}

	/** The server's own pages beside `/v1`. */
	root(page: string): string {
		return join(this.base.replace(/\/v1\/?(?=$|\?)/, ""), page);
	}

	private async send(url: string, ask: NetAsk & { method: string }): Promise<Reply> {
		const key = this.field(KEY);
		const { auth, headers } = this.line;
		const signed: Record<string, string> = auth === "google" ? { authorization: `Bearer ${await signIn(this, key, this.tokens)}` }
			: auth === "aws" && !key ? sign(this, ask.method, url, String(ask.body ?? ""))
			: !key ? {}
			: auth && auth !== "aws" ? { [auth]: key } : { authorization: `Bearer ${key}` };
		// A conversation and a key go only where the settings say.
		const reply = await request(url, { ...ask, headers: { ...headers, ...ask.headers, ...signed }, signal: this.signal,
			redirects: false });
		if (reply.status < 300) return reply;
		const to = URL.canParse(reply.headers.location, url) ? new URL(reply.headers.location, url) : null;
		await reply.text(64_000).catch(() => "");
		const where = to ? ` (${to.origin}${to.pathname})` : "";
		throw new ModelError("refused", `${this.name} points to another address${where}. If that is right, put it in the settings.`);
	}

	/** One whole answer; with a `body` it is a question of its own. */
	async get(url: string, patience = PATIENCE, body?: Json): Promise<Json> {
		const ask = {
			method: body ? "POST" : "GET",
			headers: { accept: "application/json", ...(body ? { "content-type": "application/json" } : {}) },
			body: body && bodyText(body), connect: Math.min(patience, 10_000), silence: patience,
		};
		const value = parse(await (await this.send(url, ask)).text());
		if (value === undefined) throw new ModelError("refused",
			`${this.name} doesn't answer as a model server does. Is the address right?`);
		return value;
	}

	post(page: string, body: Json, session: string): Promise<Reply> {
		const headers: Record<string, string> = { "content-type": "application/json", accept: this.line.accept ?? "text/event-stream" };
		if (this.line.sessionHeader && session) headers[this.line.sessionHeader] = session;
		// A long prompt is read in silence for minutes, on one's own computer for many.
		return this.send(this.url(page), { method: "POST", headers, body: bodyText(body), silence: (this.near ? 60 : 15) * MINUTE });
	}

	lost(why = "broke off before its answer was whole"): ModelError {
		return new ModelError("lost", `${this.name} ${why}.`);
	}

	/** An error in the middle of an answer. */
	broke(body: Json): ModelError {
		return refusal(this.name, !!this.field(KEY), 0, {}, body);
	}

	/** Whatever went wrong, as a `ModelError` without a key in it: some servers repeat the one they refuse, whole or with stars. */
	fail(error: unknown, begun = false): ModelError {
		const made = error instanceof ModelError ? error
			: error instanceof NetError ? (error.status ? refusal(this.name, !!this.field(KEY), error.status, error.headers, error.body)
				: fromNet(error))
			: new ModelError("refused", `Arbor couldn't ask ${this.name}: ${error instanceof Error ? error.message : error}`);
		let { message } = made;
		for (const secret of Object.values(this.server.secrets).map((one) => one.trim())) {
			if (secret.length >= 6) message = message.replaceAll(secret, "…");
		}
		return new ModelError(made.kind, message.replace(/\S*\*\*\*\S*/g, "…"), made.wait, begun || made.begun, made.loads);
	}
}

function join(base: string, page: string): string {
	const url = new URL(base);
	const [path, query] = page.split("?");
	url.pathname = url.pathname.replace(/\/+$/, "") + path;
	for (const [name, value] of new URLSearchParams(query)) url.searchParams.set(name, value);
	return url.href;
}

/** What people type as an address: http for their own network when they left it out, and `/v1` when they gave only the server. */
export function addressOf(typed: string, format: Format): string {
	const full = /^\w+:\/\//.test(typed) ? typed : `${nearby(`http://${typed}`) ? "http" : "https"}://${typed}`;
	if (!URL.canParse(full)) throw new ModelError("refused", "The address isn't a web address, such as http://localhost:8080/v1.");
	const url = new URL(full);
	let path = url.pathname.replace(/\/+$/, "").replace(/\/(chat\/completions|messages|models|responses)$/, "");
	if (format === "messages" ? !path.endsWith("/v1") : !path) path += format === "gemini" ? "/v1beta" : "/v1";
	[url.pathname, url.hash] = [path, ""];
	return url.href;
}
