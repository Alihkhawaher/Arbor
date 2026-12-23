/**
 * Signing in to a server on the web (OAuth 2.1 with PKCE), as the protocol says: the server names who signs its users in, that one
 * is asked how, the user says yes in the browser, and the answer comes back to an address of this computer. What it gave is kept in
 * the vault, for that one server's address only.
 */

import { createHash, randomBytes } from "node:crypto";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { NetError, nearby, request } from "../../net";
import { type Fields, isFields, sleep, textOf, within } from "../util";

/** What is kept of a sign-in. */
interface Grant {
	server: string; // The address it is for. For another one it isn't used.
	tokens: string; resource: string; client: string; clientSecret: string; scope: string;
	access: string; refresh: string; ends: number; // `ends` 0: the server didn't say.
}

export interface OwnClient { id: string; secret: string; port: number }

export interface Keeper { read(): Promise<string | null>; write(value: string | null): Promise<void> }

const PATIENCE = 5 * 60_000;
const EARLY = 60_000; // So long before its end a token is exchanged for a new one.

const isFresh = ({ ends }: Grant) => !ends || Date.now() < ends - EARLY;

export class SignIn {
	private grant: Grant | null | undefined;
	private refreshing: Promise<string | null> | null = null;

	constructor(private readonly server: string, private readonly keeper: Keeper) {}

	/** What to send along; null when nobody signed in, or it has ended for good. */
	async token(): Promise<string | null> {
		if (this.grant === undefined) {
			const kept = await this.keeper.read();
			const read = kept ? JSON.parse(kept) as Grant : null;
			this.grant = read?.server === this.server ? read : null;
		}
		const { grant } = this;
		if (!grant) return null;
		if (isFresh(grant)) return grant.access;
		this.refreshing ??= this.refresh(grant).finally(() => (this.refreshing = null));
		return this.refreshing;
	}

	/** Before the server is asked again although it refused the token: the next one is new. */
	expire(): void {
		if (this.grant?.refresh) this.grant.ends = 1;
	}

	private async refresh(grant: Grant): Promise<string | null> {
		const other = await this.other(grant);
		if (other) return isFresh(other) ? other.access : this.refresh(other);
		if (!grant.refresh) return this.keep(null);
		try {
			const given = await this.exchange(grant, { grant_type: "refresh_token", refresh_token: grant.refresh });
			return await this.keep({ ...grant, ...given, refresh: given.refresh || grant.refresh });
		} catch (error) {
			if (!(error instanceof Refused) || !error.code) throw error; // Out of reach or busy: that ends nothing.
			// Any other "no" isn't about this sign-in. Without it the server asks for a new one, and the old one stays until then.
			if (error.code !== "invalid_grant") return null;
			for (let turn = 0; turn < 5; turn++) {
				if (turn) await sleep(250); // The other program may have it already and not have kept it yet.
				const other = await this.other(grant); // The last look is right before the end: nobody's new one is thrown away.
				if (other) return isFresh(other) ? other.access : this.refresh(other);
			}
			return this.keep(null);
		}
	}

	/** The new one that another program on the same folder has got meanwhile: a refresh token often counts only once. */
	private async other(grant: Grant): Promise<Grant | null> {
		const kept = JSON.parse((await this.keeper.read()) ?? "null") as Grant | null;
		if (kept?.server !== this.server || kept.access === grant.access) return null;
		return this.grant = kept;
	}

	private async keep(grant: Grant | null): Promise<string | null> {
		this.grant = grant;
		await this.keeper.write(grant && JSON.stringify(grant));
		return grant?.access ?? null;
	}

	private async exchange(at: Pick<Grant, "tokens" | "client" | "clientSecret" | "resource">, fields: Record<string, string>) {
		const body = new URLSearchParams({ ...fields, client_id: at.client, resource: at.resource });
		if (at.clientSecret) body.set("client_secret", at.clientSecret);
		const said = await this.json(at.tokens, { body: String(body), type: "application/x-www-form-urlencoded" });
		const access = textOf(said.access_token);
		if (!access) throw new Error("The sign-in gave no token.");
		const lasts = Number(said.expires_in);
		return { access, refresh: textOf(said.refresh_token), ends: lasts > 0 ? Date.now() + lasts * 1000 : 0 };
	}

	/** Has the user sign in. `challenge`: what the server said when it refused, it may name what to ask for and whom. */
	async run(
		challenge: string, own: OwnClient | null, openLink: (url: string) => Promise<void>, signal: AbortSignal,
	): Promise<void> {
		const about = await this.about(challenge);
		const who = await this.signer(about.signer);
		const state = randomBytes(24).toString("base64url");
		const verifier = randomBytes(48).toString("base64url");
		const back = await listen(own?.port ?? 0, state, who.issuer);
		try {
			const client = own?.id ? { client: own.id, clientSecret: own.secret } : await this.register(who.register, back.url);
			const page = new URL(who.authorize);
			const scope = /\bscope="([^"]*)"/.exec(challenge)?.[1] ?? about.scope;
			for (const [name, value] of Object.entries({
				response_type: "code", client_id: client.client, redirect_uri: back.url, state, resource: about.resource, scope,
				code_challenge: createHash("sha256").update(verifier).digest("base64url"), code_challenge_method: "S256",
			})) if (value) page.searchParams.set(name, value);
			await openLink(page.href);
			const code = await within(
				back.code, PATIENCE, "Nobody signed in within five minutes. Try again when you are ready.", signal,
			);
			const at = { ...client, tokens: who.tokens, resource: about.resource };
			const given = await this.exchange(at, {
				grant_type: "authorization_code", code, redirect_uri: back.url, code_verifier: verifier,
			});
			await this.keep({ server: this.server, scope, ...at, ...given });
		} finally {
			back.close();
		}
	}

	/** Who signs its users in, by the server's own word. One from before that was settled does it itself. */
	private async about(challenge: string): Promise<{ signer: string; resource: string; scope: string }> {
		const { origin, pathname } = new URL(this.server);
		const path = pathname.replace(/\/$/, "");
		const named = /\bresource_metadata="([^"]+)"/.exec(challenge)?.[1];
		const places = named ? [named] : [
			`${origin}/.well-known/oauth-protected-resource${path}`, `${origin}/.well-known/oauth-protected-resource`,
		];
		const found = await this.first(places);
		const resource = textOf(found?.resource) || this.server.replace(/[#?].*$/, "");
		if (new URL(resource).origin !== origin)
			throw new Error("The server says it is another one than the one you set up. That is not followed.");
		const [signer] = Array.isArray(found?.authorization_servers) ? found.authorization_servers : [];
		return { signer: textOf(signer) || origin, resource, scope: words(found?.scopes_supported) };
	}

	private async signer(issuer: string) {
		const { origin, pathname } = new URL(this.safe(issuer));
		const path = pathname.replace(/\/$/, "");
		const found = await this.first([
			`${origin}/.well-known/oauth-authorization-server${path}`, `${origin}/.well-known/openid-configuration${path}`,
			...(path ? [`${origin}${path}/.well-known/openid-configuration`] : []),
		]);
		if (!found)
			return { issuer: "", authorize: `${origin}/authorize`, tokens: `${origin}/token`, register: `${origin}/register` };
		if (textOf(found.issuer).replace(/\/$/, "") !== issuer.replace(/\/$/, ""))
			throw new Error("The one who should do the sign-in gives another name for itself. That is not followed.");
		const ways = found.code_challenge_methods_supported;
		if (!Array.isArray(ways) || !ways.includes("S256"))
			throw new Error("The sign-in of this server has no protection against a stolen code (PKCE), so Arbor doesn't use it.");
		return {
			issuer: textOf(found.issuer), authorize: this.safe(textOf(found.authorization_endpoint)),
			tokens: this.safe(textOf(found.token_endpoint)),
			register: found.registration_endpoint ? this.safe(textOf(found.registration_endpoint)) : "",
		};
	}

	private async register(at: string, back: string): Promise<{ client: string; clientSecret: string }> {
		const help = "Make a client at the service itself and put its ID in the server's entry, as \"oauth\": { \"clientId\": "
			+ "\"...\" }.";
		if (!at) throw new Error(`This service doesn't let programs sign up by themselves. ${help}`);
		const said = await this.json(at, {
			type: "application/json",
			body: JSON.stringify({
				client_name: "Arbor", redirect_uris: [back], grant_types: ["authorization_code", "refresh_token"],
				response_types: ["code"],
				token_endpoint_auth_method: "none", application_type: "native",
			}),
		}).catch((error) => {
			throw error instanceof Refused ? new Error(`The service didn't let Arbor sign up: ${error.message} ${help}`) : error;
		});
		if (!textOf(said.client_id)) throw new Error(`The service gave Arbor no client ID. ${help}`);
		return { client: textOf(said.client_id), clientSecret: textOf(said.client_secret) };
	}

	/** The first of these that is there. */
	private async first(places: string[]): Promise<Fields | null> {
		for (const place of places) {
			try {
				const found = await this.json(place);
				if (Object.keys(found).length) return found;
			} catch (error) {
				if (!(error instanceof Refused)) throw error;
			}
		}
		return null;
	}

	/** Only https, but where the server itself is on this computer or its network. */
	private safe(url: string): string {
		const plain = nearby(this.server) && url.startsWith("http://") && nearby(url);
		if (!URL.canParse(url) || !(url.startsWith("https://") || plain))
			throw new Error("The sign-in leads to an address without https. That is not followed.");
		return url;
	}

	private async json(url: string, post?: { body: string; type: string }): Promise<Fields> {
		const headers: Record<string, string> = { accept: "application/json", ...(post ? { "content-type": post.type } : {}) };
		try {
			// A redirect would take a code or a token along.
			const reply = await request(this.safe(url), { headers, body: post?.body, redirects: !post, silence: 30_000 });
			const said: unknown = JSON.parse(await reply.text(1_000_000));
			return isFields(said) ? said : {};
		} catch (error) {
			if (error instanceof SyntaxError) throw new Refused("It gave no JSON.");
			if (!(error instanceof NetError) || error.kind !== "refused" || error.status >= 500) throw error;
			let said: Fields = {};
			try {
				said = JSON.parse(error.body);
			} catch {
				// Then without its words.
			}
			// Too many requests is no word about the sign-in, whatever else it says.
			const code = error.status === 429 ? "" : textOf(said.error);
			throw new Refused(textOf(said.error_description) || textOf(said.error) || error.message, code);
		}
	}
}

class Refused extends Error {
	/** `code`: the word that the protocol has for it, such as "invalid_grant". */
	constructor(message: string, readonly code = "") {
		super(message);
	}
}

const words = (list: unknown) => (Array.isArray(list) ? list.filter((one) => typeof one === "string").join(" ") : "");

/** Waits for the browser to come back with the code. */
async function listen(port: number, state: string, issuer: string): Promise<{ url: string; code: Promise<string>; close(): void }> {
	let done = (_code: string) => {};
	let fail = (_error: Error) => {};
	const code = new Promise<string>((yes, no) => [done, fail] = [yes, no]);
	code.catch(() => {});
	const server = createServer((asked, answer) => {
		if (!URL.canParse(asked.url ?? "/", "http://127.0.0.1")) return void answer.writeHead(400).end();
		const url = new URL(asked.url ?? "/", "http://127.0.0.1");
		const given = url.searchParams;
		// Another page of the browser can call this address too, but it doesn't know the state.
		if (url.pathname !== "/callback" || given.get("state") !== state) return void answer.writeHead(404).end();
		const wrong = given.get("error_description") || given.get("error") || (
			given.has("iss") && issuer && given.get("iss") !== issuer ? "It came from somebody else." : ""
		)
			|| (given.get("code") ? "" : "It brought no code.");
		answer.writeHead(200, { "content-type": "text/plain; charset=utf-8", connection: "close" });
		answer.end(
			wrong ? `The sign-in didn't work: ${wrong}\nBack in Arbor you can try again.`
				: "You are signed in. You can close this page and go back to Arbor."
		);
		if (wrong) fail(new Error(`The sign-in didn't work: ${wrong}`));
		else done(given.get("code") ?? "");
	});
	await new Promise<void>((ready, no) => server.once("error", (error: NodeJS.ErrnoException) => {
		no(new Error(error.code === "EADDRINUSE" ? `Port ${port} is taken, and the sign-in must come back there.` : error.message));
	}).listen(port, "127.0.0.1", ready));
	return { url: `http://127.0.0.1:${(server.address() as AddressInfo).port}/callback`, code, close: () => void server.close() };
}
