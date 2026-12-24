/** One entry of the settings file, in the form that other programs use as well (`mcpServers`), and the secrets in it. */

import { createHash } from "node:crypto";
import { nearby } from "../../net";
import { type Fields, isFields, textOf } from "../util";
import { vaultPlace } from "./names";
import type { OwnClient } from "./signin";
import type { Program } from "./stdio";

export interface Entry {
	program: Program | null;
	site: { url: string; headers: Record<string, string>; form: "new" | "old" | "unknown" } | null;
	time: number; // The longest silence of a call, in ms.
	client: OwnClient | null;
}

const CALL_TIME = 120_000;
/** A word that names a secret, wherever it stands in the name of a value, */
const SECRET = new RegExp(`^(${[
	"(?!mon|hot|tur|public|sort|primary)\\w*keys?", "\\w*tokens?", "\\w*secrets?", "\\w*passw(or)?ds?", "(?!by|com)\\w*pass",
	"passphrase|passcode|pwd|creds?|credentials?|cookies?|authorization|bearer|jwt|pat|sig|signature",
].join("|")})\\d*$`);
/** unless the name says that the value is only about one: by its last word, its first one, or what kind of key it is. */
const ABOUT = new RegExp(`(^| )(${[
	"file|path|dir|url|uri|host|server|port|endpoint|cmd|command|helper|process|type|method|mode|provider|user|username|name|email",
	"prefix|suffix|header name|algorithm|format|version|region|realm|domain|scopes?|audience|issuer|limit|size|length|count|ttl",
	"expiry|timeout|enabled|required",
].join("|")})$|^(no|disable|skip|use|enable|require|with|allow|is|has) |(^| )(public|sort|primary|foreign|cache|index) key`);
/** "Auth" alone is mostly a way to sign in. At the end of a name it is what one signs in with. */
const AUTH = /. auth( header| string)?$|^auth (header|string)$/;
const NO_SECRET = /^(true|false|yes|no|on|off|none|null|\d)$/i;
const HEADER = /^(x-|authorization$|proxy-authorization$|cookie$|api-?key$)/i;
const MARK = /\$\{(vault|env):([^}]+)\}/g;
/** "Server=x;User Id=y;Password=z", as databases have it: a list with ";" that names what only they need. */
const DATABASE = new RegExp(`(^|;)\\s*(${[
	"server|host ?name|host|data ?source|addr(ess)?|driver|dsn|database|initial ?catalog|user ?id|user ?name|user|uid|password|pwd",
	"account ?(name|endpoint)|endpoint|default ?endpoints ?protocol",
].join("|")})\\s*=`, "i");
const LIST = /^\s*[A-Za-z][\w .-]*=[^;"']*(;\s*[A-Za-z][\w .-]*=[^;"']*)+;?\s*$/;

const texts = (value: unknown): Record<string, string> => Object.fromEntries(
	Object.entries(isFields(value) ? value : {}).filter(
		([, one]) => ["string", "number", "boolean"].includes(typeof one)
	).map(([name, one]) => [name, String(one)]),
);

/** Some programs put what leads to the server into a "transport" inside it. */
const flat = (row: Fields): Fields => ({ ...row, ...(isFields(row.transport) ? row.transport : {}) });

export const isOn = (row: Fields) => row.disabled !== true && row.enabled !== false;

/** Why an entry can't be one; empty when it can. `hasSecrets`: some were filled in, wherever they stand now. */
export function faultOf(row: Fields, hasSecrets = false): string {
	const { command, url } = flat(row);
	if (textOf(command).trim()) return "";
	if (!textOf(url)) return "It needs a \"command\", for a program on this computer, or a \"url\".";
	if (!/^https?:\/\//i.test(textOf(url))) return "The \"url\" must begin with https:// or http://.";
	const { site, client } = entryOf(row);
	const isBare = !hasSecrets && !Object.keys(site!.headers).length && !client?.secret
		&& !/\$\{/.test(JSON.stringify(stowed("", row, () => {})));
	// An address that isn't whole yet (`${env:HOST}`) is looked at again before it is used.
	if (isBare || !URL.canParse(site!.url) || /^https:/i.test(site!.url) || nearby(site!.url)) return "";
	return `Its key and headers aren't sent to ${new URL(site!.url).host} without https, as others could read them on the way. `
		+ `Write `
		+ `https:// in its address.`;
}

/** The server that an entry's address leads to, for which its keys were typed in; empty for a program. */
export function placeOf(row: Fields): string {
	const { site } = entryOf(row);
	// A mark can't stand in an address.
	const url = site?.url.replace(MARK, (_mark, _kind, name) => name.replace(/\W/g, "_")) ?? "";
	return URL.canParse(url) ? new URL(url).origin : url;
}

export function entryOf(row: Fields): Entry {
	const all = flat(row);
	const kind = (textOf(all.type) || textOf(all.transportType)).toLowerCase();
	const oauth = isFields(all.oauth) ? all.oauth : null;
	const command = textOf(all.command).trim();
	return {
		program: command ? {
			command, args: Array.isArray(all.args) ? all.args.map(String) : [], env: texts(all.env), cwd: textOf(all.cwd),
		} : null,
		site: command ? null : {
			url: textOf(all.url), headers: texts(all.headers),
			form: kind === "sse" ? "old" : kind.includes("http") ? "new" : "unknown",
		},
		time: Number(all.timeout) > 0 ? Number(all.timeout) * 1000 : CALL_TIME,
		client: oauth ? {
			id: textOf(oauth.clientId), secret: textOf(oauth.clientSecret), port: Number(oauth.callbackPort) || 0,
		} : null,
	};
}

/**
 * What the server is, apart from its secrets, its name and whether it is on: its tools are kept for this, and what it may do.
 * `isWhole` false: as it was told before a program's folder and environment belonged to it.
 */
export function identity(row: Fields, isWhole = true): string {
	const { program, site } = entryOf(row);
	const env = Object.entries(program?.env ?? {}).sort();
	const more = isWhole && program && (program.cwd || env.length) ? [program.cwd, env] : [];
	const all = JSON.stringify([program?.command, program?.args, site?.url, ...more]);
	return createHash("sha256").update(all).digest("hex").slice(0, 16);
}

/** The names in the vault that an entry reads. */
export function namesIn(row: Fields): string[] {
	return [...new Set([...JSON.stringify(row).matchAll(MARK)].filter(([, kind]) => kind === "vault").map(([, , name]) => name))];
}

/** Goes through every text of a value. */
async function each<T>(value: T, change: (text: string) => Promise<string>): Promise<T> {
	if (typeof value === "string") return await change(value) as T;
	if (Array.isArray(value)) return await Promise.all(value.map((one) => each(one, change))) as T;
	if (!isFields(value)) return value;
	return Object.fromEntries(
		await Promise.all(Object.entries(value).map(async ([name, one]) => [name, await each(one, change)]))
	) as T;
}

/** The entry with its secrets in place, and what they are, to hide them again. */
export async function filled(
	row: Fields, get: (name: string) => Promise<string | null>,
): Promise<{ row: Fields; secrets: string[] }> {
	const secrets: string[] = [];
	const full = await each(row, async (text) => {
		let done = "";
		let from = 0;
		for (const match of text.matchAll(MARK)) {
			const [mark, kind, name] = match;
			const value = kind === "env" ? process.env[name] : await get(name);
			if (value === undefined || value === null)
				throw new Error(
					kind === "env" ? `The environment has no ${name}.` : `The vault has no "${name}". Type it in again.`
				);
			secrets.push(value);
			done += text.slice(from, match.index) + value;
			from = match.index + mark.length;
		}
		return done + text.slice(from);
	});
	return { row: full, secrets };
}

/** Whether a value of this name is a secret. "GITHUB_PAT", "dbPass" and "--api-key" are; "KEY_FILE" and "AUTH_USER" aren't. */
function isSecret(name: string): boolean {
	const words = name.replace(/([a-z0-9])([A-Z])/g, "$1 $2").toLowerCase().split(/[^a-z0-9]+/).filter(Boolean);
	return !ABOUT.test(words.join(" ")) && (words.some((word) => SECRET.test(word)) || AUTH.test(words.join(" ")));
}

/**
 * The entry without values that look like secrets: each goes to `put` with its place in the vault, and its name stands in its
 * stead. The same entry when there is none.
 */
export function stowed(server: string, row: Fields, put: (name: string, value: string) => void): Fields {
	const taken = new Set(namesIn(row));
	const given = new Map<string, string>();
	const away = (name: string, value: string) => {
		// Without the word before it: what the server says may have the secret alone.
		const [, kind = "", secret] = /^((?:bearer|basic|token)\s+)?(.+)$/is.exec(value)!;
		const base = `${vaultPlace(server)}/${name.replace(/^-+/, "").replace(/[^A-Za-z0-9._-]/g, "_").slice(-50)}`;
		let at = base;
		for (let next = 2; taken.has(at) || (given.has(at) && given.get(at) !== secret); next++) at = `${base}-${next}`;
		given.set(at, secret);
		put(at, secret);
		return `${kind}\${vault:${at}}`;
	};
	const isPlain = (name: string, value: unknown): value is string => typeof value === "string" && !!value.trim()
		&& !value.includes("${") && !NO_SECRET.test(value) && isSecret(name)
		&& !(/tokens/i.test(name) && /^\d+$/.test(value)); // As many as a model may write.
	/** What stands inside of a text: in JSON, in a list with ";" as for a database, in an address, or in a line for a shell. */
	const inside = (text: string): string => LIST.test(text) && DATABASE.test(text) ? text.replace(
		/([^;=]+)=([^;]*)/g, (whole, name, value) => (
			isPlain(name.trim(), value) && !/^\s*keys?\s*$/i.test(name) ? `${name}=${away(name.trim(), value)}` : whole
		),
	) : text.replace(
		/"([\w.-]+)"(\s*:\s*)"((?:[^"\\]|\\.)+)"/g, (whole, name, sign, value) => (
			isPlain(name, value) ? `"${name}"${sign}"${away(name, value)}"` : whole
		),
	).replace(
		/(^|[?&\s])(-*[\w.-]+)=(["']?)([^&#\s"']+)/g, (whole, before, name, quote, value) => (
			// In any other list only a variable of a shell, "A=1; API_KEY=x program": "key=value" may be anything there.
			isPlain(name, value) && (!LIST.test(text) || /^[A-Z\d]+_[A-Z\d_]+$/.test(name))
				? `${before}${name}=${quote}${away(name, value)}`
				: whole
		),
	).replace(/(:\/\/[^/\s:@]*:)([^/\s@]+)(?=@)/g, (whole, before, value) => (
		value.includes("${") ? whole : before + away("password", value)
	));
	/** "--api-key=...", "API_KEY=...", "--env=API_KEY=..." or "Authorization: ...". */
	const argument = (text: string): string => {
		if (LIST.test(text)) return inside(text);
		const [, name = "", sign = "", value = ""] = /^(-*[A-Za-z][\w.-]*)(=|:\s*)(.+)$/s.exec(text) ?? [];
		// A colon stands in names of programs as well: "auth-server:latest".
		const isOne = sign === "=" ? !/\s/.test(value) : sign.length > 1 || HEADER.test(name);
		if (isOne && !value.includes("://") && isPlain(name, value)) return name + sign + away(name, value);
		return sign === "=" && (name.startsWith("-") || !/\s/.test(value)) ? name + sign + argument(value) : inside(text);
	};
	const part = (fields: unknown) => (isFields(fields) ? Object.fromEntries(Object.entries(fields).map(
		([name, value]) => [name, isPlain(name, value) ? away(name, value) : typeof value === "string" ? inside(value) : value]
	)) : fields);
	const clean = (from: Fields): Fields => {
		const next: Fields = { ...from };
		for (const name of ["env", "headers"]) if (name in from) next[name] = part(from[name]);
		if (isFields(from.oauth) && isPlain("secret", from.oauth.clientSecret))
			next.oauth = { ...from.oauth, clientSecret: away("client-secret", from.oauth.clientSecret) };
		if (typeof from.url === "string") next.url = inside(from.url);
		if (Array.isArray(from.args))
			next.args = from.args.map((one, at, all) => {
				if (typeof one !== "string") return one;
				const before = textOf(all[at - 1]);
				const follows = /^--?[A-Za-z][\w.-]*$/.test(before) && !/^--?[A-Za-z][\w-]*$/.test(one) && !one.includes("://");
				return follows && isPlain(before, one) ? away(before, one) : argument(one);
			});
		if (isFields(from.transport)) next.transport = clean(from.transport);
		return next;
	};
	const next = clean(row);
	return JSON.stringify(next) === JSON.stringify(row) ? row : next;
}
