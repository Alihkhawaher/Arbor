/** One entry of the settings file, in the form that other programs use as well (`mcpServers`), and the secrets in it. */

import { createHash } from "node:crypto";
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
const SECRET = /key|token|secret|passw|auth|credential|cookie|bearer|\bpat\b/i;
const MARK = /\$\{(vault|env):([^}]+)\}/g;

const texts = (value: unknown): Record<string, string> => Object.fromEntries(
	Object.entries(isFields(value) ? value : {}).filter(
		([, one]) => ["string", "number", "boolean"].includes(typeof one)
	).map(([name, one]) => [name, String(one)]),
);

/** Some programs put what leads to the server into a "transport" inside it. */
const flat = (row: Fields): Fields => ({ ...row, ...(isFields(row.transport) ? row.transport : {}) });

export const isOn = (row: Fields) => row.disabled !== true && row.enabled !== false;

/** Why an entry can't be one; empty when it can. */
export function faultOf(row: Fields): string {
	const { command, url } = flat(row);
	if (textOf(command).trim()) return "";
	if (!textOf(url)) return "It needs a \"command\", for a program on this computer, or a \"url\".";
	return /^https?:\/\//i.test(textOf(url)) ? "" : "The \"url\" must begin with https:// or http://.";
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

/** What the server is, apart from its secrets, its name and whether it is on: its tools are kept for this. */
export function identity(row: Fields): string {
	const { program, site } = entryOf(row);
	return createHash("sha256").update(JSON.stringify([program?.command, program?.args, site?.url])).digest("hex").slice(0, 16);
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

/**
 * The entry without values that look like secrets: each goes to `put` with its place in the vault, and its name stands in its
 * stead. The same entry when there is none.
 */
export function stowed(server: string, row: Fields, put: (name: string, value: string) => void): Fields {
	const place = vaultPlace(server);
	const away = (name: string, value: string) => {
		const at = `${place}/${name.replace(/[^A-Za-z0-9._-]/g, "_")}`;
		put(at, value);
		return `\${vault:${at}}`;
	};
	const isPlain = (name: string, value: unknown): value is string => typeof value === "string" && !!value && SECRET.test(name)
		&& !value.includes("${");
	const part = (fields: unknown) => (isFields(fields)
		? Object.fromEntries(
			Object.entries(fields).map(([name, value]) => [name, isPlain(name, value) ? away(name, value) : value])
		) : fields);
	const next: Fields = { ...row };
	for (const name of ["env", "headers"]) if (name in row) next[name] = part(row[name]);
	if (isFields(row.oauth) && isPlain("secret", row.oauth.clientSecret))
		next.oauth = { ...row.oauth, clientSecret: away("client-secret", row.oauth.clientSecret) };
	if (typeof row.url === "string") {
		next.url = row.url.replace(
			/([?&])([^=&#]+)=([^&#]+)/g,
			(whole, sign, name, value) => (isPlain(name, value) ? `${sign}${name}=${away(name, value)}` : whole),
		);
	}
	if (isFields(row.transport)) next.transport = stowed(server, row.transport, put);
	return JSON.stringify(next) === JSON.stringify(row) ? row : next;
}
