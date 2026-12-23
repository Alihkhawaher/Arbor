/** Google's cloud: signed in as a service account, the way Google describes for other programs. */

import { createSign } from "node:crypto";
import { ModelError } from "../api";
import { NetError, nearby, request } from "../net";
import { num, parse, str } from "./common";
import { fromNet, refusal } from "./fail";
import type { Target } from "./target";

const TOKENS = "https://oauth2.googleapis.com/token";
const SCOPE = "https://www.googleapis.com/auth/cloud-platform";

/** What each account was given, good for about an hour. Only in memory. */
export type Tokens = Map<string, { token: string; until: number }>;

/** The account's private key stays here: only what it signed goes to Google, and only the token to the models. */
export async function signIn(at: Target, file: string, tokens: Tokens): Promise<string> {
	const { client_email: email, private_key_id: id, private_key: key, token_uri: named } = parse(file) ?? {};
	const wrong = () => new ModelError("key", `The key of ${at.name} is a service account's JSON file. Paste the whole file.`);
	if (![email, id, key].every(str)) throw wrong();
	const known = tokens.get(`${email} ${id}`);
	if (known && known.until > Date.now()) return known.token;

	const now = Math.floor(Date.now() / 1000);
	const encode = (value: unknown) => Buffer.from(JSON.stringify(value)).toString("base64url");
	const claims = { iss: email, scope: SCOPE, aud: TOKENS, iat: now, exp: now + 3600 };
	const text = `${encode({ alg: "RS256", typ: "JWT", kid: id })}.${encode(claims)}`;
	let signature: string;
	try {
		signature = createSign("RSA-SHA256").update(text).sign(key, "base64url");
	} catch {
		throw wrong();
	}
	const body = new URLSearchParams({ grant_type: "urn:ietf:params:oauth:grant-type:jwt-bearer",
		assertion: `${text}.${signature}` }).toString();
	// The file names the place too, but none may lead the sign-in to another host than Google's or one's own.
	const place = nearby(str(named)) ? str(named) : TOKENS;
	try {
		const headers = { "content-type": "application/x-www-form-urlencoded" };
		const said = parse(await (await request(place,
			{ headers, body, signal: at.signal, silence: 30_000, redirects: false })).text());
		if (!str(said?.access_token)) throw new ModelError("refused", "Google's sign-in gave no token.");
		// A few minutes early, for a clock that is a little wrong.
		tokens.set(`${email} ${id}`, { token: said.access_token, until: Date.now() + (num(said.expires_in) - 300) * 1000 });
		return said.access_token;
	} catch (error) {
		if (!(error instanceof NetError)) throw error;
		if (error.kind !== "refused") throw fromNet(error);
		const made = refusal("Google's sign-in", true, error.status, error.headers, error.body);
		throw new ModelError(made.kind === "refused" ? "key" : made.kind, made.message, made.wait);
	}
}
