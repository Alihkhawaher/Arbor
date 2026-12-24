/** The entries of the vault: which fields each kind has, what a site is, and what one is called. */

import { SECRET_FIELDS, type SecretKind, type VaultEntry } from "../../api";

/** All of it is sealed as one, the site too: whoever could change that in the file would have the password sent elsewhere. */
export interface Entry { kind: SecretKind; label: string; fields: Record<string, string>; ask?: boolean }

/** Whether it asks each time. A card does until the user switches that off. */
export const asksIn = ({ kind, ask }: Entry) => ask ?? kind === "card";
/** Whether this key can: where Arbor needs one by itself nobody is asked. */
export const mayAsk = (name: string) => ["user", "mcp"].includes(ownerOf(name)) && !name.endsWith("/sign-in");
export const CARD_ASKS = "Without it Arbor fills this card in on any https site that a model works on, unasked.";
export const KEY_ASKS = "An MCP server that has it asks when it starts, and doesn't start by itself.";

export const KINDS: Record<SecretKind, string> = { login: "a sign-in", card: "a card", key: "a key", note: "a note" };

const hiddenOf = (kind: SecretKind): readonly string[] => SECRET_FIELDS[kind].hidden;
export const isHidden = (kind: SecretKind, field: string) => hiddenOf(kind).includes(field);

/** The origin that a sign-in is for. "shop.example" is taken for https. */
export function siteOf(typed: string): string {
	const whole = typed.trim().replace(/^(?![a-z][a-z\d+.-]*:\/\/)/i, "https://");
	const { protocol = "", hostname = "", origin = "" } = URL.canParse(whole) ? new URL(whole) : {};
	if (hostname && /^https?:$/.test(protocol)) return origin;
	throw new Error("That is no address of a site. Type it like shop.example.");
}

/** Whether a password may go there: over https, or on this computer. */
export const isSafe = (origin: string) =>
	/^(https:\/\/|http:\/\/(localhost|[^/:]+\.localhost|127(\.\d+){3}|\[::1\])(:\d+)?$)/.test(origin);

/** The fields as they are kept, after a change of some. Fails when one doesn't belong to the kind, or nothing secret is left. */
export function fieldsAfter(kind: SecretKind, before: Record<string, string>, change: Record<string, string>): Record<string, string> {
	const known: readonly string[] = [...SECRET_FIELDS[kind].open, ...hiddenOf(kind)];
	const odd = Object.keys(change).find((name) => !known.includes(name));
	if (odd !== undefined) throw new Error(`There is no such field in ${KINDS[kind]}. It has: ${known.join(", ")}.`);
	const all: Record<string, string> = { ...before, ...change };
	if (kind === "login") all.site = siteOf(all.site ?? "");
	const fields = Object.fromEntries(Object.entries(all).filter(([, value]) => value));
	if (!hiddenOf(kind).some((name) => fields[name])) throw new Error("There is nothing secret in it. Fill in what is to be kept.");
	return fields;
}

/** What stands open on the page. */
export function openOf({ kind, fields }: Entry): Record<string, string> {
	const last4 = kind === "card" ? (fields.number ?? "").replace(/\D/g, "").slice(-4) : "";
	return { ...Object.fromEntries(Object.entries(fields).filter(([name]) => !isHidden(kind, name))), ...(last4 && { last4 }) };
}

export function ownerOf(name: string): VaultEntry["of"] {
	if (name.startsWith("provider/")) return "server";
	if (name.startsWith("mcp/")) return "mcp";
	return /^(arbor|media|github)\//.test(name) ? "arbor" : "user";
}

/** For a key without a label: "Hazel" for `provider/hazel/key`. */
export function labelOf(name: string): string {
	const [, id, field] = /^provider\/([^/]+)\/(.+)$/.exec(name) ?? [];
	return id ? id[0].toUpperCase() + id.slice(1) + (field === "key" ? "" : `, ${field}`) : name;
}

/** A name out of a label, that none of these has. */
export function nameFor(label: string, kind: SecretKind, taken: string[]): string {
	const plain = label.normalize("NFKD").toLowerCase().replace(/[^a-z\d._]+/g, "-").replace(/^[^a-z\d]+|[^a-z\d]+$/g, "").slice(0, 60) || kind;
	for (let next = 1; ; next++) {
		const name = next > 1 ? `${plain}-${next}` : plain;
		if (!taken.includes(name)) return name;
	}
}
