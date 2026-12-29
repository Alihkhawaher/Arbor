/** The vault: what the user keeps in it, for its page and for the program. `src/connect` does it. No model gets a value. */

import type { ToolContext } from "./tools";

/**
 * The kinds of an entry, with the fields each may have: those that stand open on the page, and those that only `Vault.reveal`
 * shows. "site": a whole origin, "https://shop.example". "until": "08/29". "otp": the key that one-time codes are made from, bare or as
 * an `otpauth://` address. A card's "code" is kept. A sign-in's is no field: it is made from "otp" when one asks for it.
 */
export const SECRET_FIELDS = {
	login: { open: ["site", "user"], hidden: ["password", "otp"] }, // Only the browser fills it in, on this site alone.
	card: { open: ["holder", "until"], hidden: ["number", "code"] }, // Only the browser, on any site.
	key: { open: [], hidden: ["value"] }, // For connectors, MCP servers and Arbor itself.
	note: { open: [], hidden: ["text"] }, // For the user alone.
} as const satisfies Record<string, { open: readonly string[]; hidden: readonly string[] }>;
export type SecretKind = keyof typeof SECRET_FIELDS;

export interface VaultEntry {
	name: string; // What the model and connectors call it.
	label: string; // What the user calls it. Never empty: "Hazel" for `provider/hazel/key`.
	kind: SecretKind;
	of: "user" | "server" | "mcp" | "arbor"; // Whose it is: "server" a model server's, "arbor" what else the program keeps for itself.
	open: Record<string, string>; // Its open fields; of a card also "last4".
	/** Words under its label, where the open fields don't say it: "only for hazel.example", where it was allowed, that it can't be opened. */
	about: string;
	/** "Ask me each time", with what that means for this one. Null: it can't be had, as Arbor uses it by itself. */
	ask: boolean | null; says: string;
	changed: number; used: number | null; // The first: a hidden field, not its label or its switch.
}

/** A line of the vault's log. `did`: "read", "shown", "allowed", "refused", "added", "changed", "removed", "missing". */
export interface VaultUse { at: number; name: string; did: string; who: string; to: string; session: string | null } // `to`: the page's origin, or empty.

/** For its page only. */
export interface Vault {
	list(): Promise<VaultEntry[]>; // By label.
	/**
	 * A new one. Without a name it gets one made from its label; fails for a name that is taken or Arbor's own. A card asks each time,
	 * unless `ask` is false. Gives the name, which stays: files, connectors and the log know the entry by it. Its kind stays too.
	 */
	add(entry: { name?: string; label: string; kind: SecretKind; fields: Record<string, string>; ask?: boolean }): Promise<string>;
	/** Only what is named: an empty field goes. Another "site", and `ask` when it is set to true, forget where it was allowed. */
	change(name: string, what: { label?: string; fields?: Record<string, string>; ask?: boolean }): Promise<void>;
	remove(name: string): Promise<void>;
	reveal(name: string, field: string): Promise<string>; // On the user's click; it stands in the log. A sign-in's "code" is its one-time code of now.
	/** The file in which its key lies open, as this system keeps no keys: the page says so for as long as it is so. Null: the system has it. */
	openKey(): Promise<string | null>;
	log(before: number | null, name?: string): Promise<VaultUse[]>; // The newest first, 200 at most; of one entry, or of all.
}

/**
 * The sync with the Windows app, which shows what would change and asks. For the vault's page only: no tool, command, setting or hook reaches
 * it. `can` false: `why` says what it would need. `now`: the one that runs, with the number that the Windows app shows, too, once it has one.
 * `last`: what came of the last one, until a page has `seen` it, or for ten minutes. Each change is told as one of the "vault".
 */
export interface VaultSync {
	state(): Promise<{ can: boolean; why: string; now: { step: "starts" | "asks" | "works"; number: string } | null;
		last: { says: string; bad: boolean; failed: { label: string; why: string }[] } | null }>;
	start(): Promise<void>; // Comes back at once, as does `cancel`.
	cancel(): Promise<void>; seen(says: string): Promise<void>; // `seen`: the page has taken the `last` with these words over: it is forgotten here.
}

/** What the vault asks the user before a use: only what Arbor knows by itself, no word of a model. And no model, tool or hook sees it. */
export interface SecretUse {
	name: string; label: string; kind: SecretKind;
	about: string; // The user's name on the site, the card's last four digits.
	fields: string[];
	who: string; // "the browser", "the connector weather", "the MCP server orders".
	at: string | null; // The origin it goes to.
	each: boolean; // The user's own "Ask me each time". False: only this first time on this site.
}

/** For the program itself. Every reading is in the vault's log, with `who`. */
export interface Secrets {
	/** A key's value. Null also when it is there and asks each time (`take` is for that) or is no key: whether it is there says `names`. */
	get(name: string, who: string): Promise<string | null>;
	set(name: string, value: string | null, who: string): Promise<void>; // A key; its switch stays. Null removes it. Fails for another kind.
	names(): Promise<string[]>;
	/**
	 * The text with a mark in place of every hidden value of the vault. Fewer than four characters stay, as a card's code, and fewer than eight go
	 * only as a whole word. It is no reading: the log has nothing of it. Fails when not all can be read. No model hears whether something was
	 * found: it could try its guesses.
	 */
	hide(text: string): Promise<string>;
	/**
	 * Where a hidden value of the vault stands in this text, and whose it is, "the password of “Shop”", never the value. Short and common ones are
	 * left out, and an entry that is damaged is, too. `names`: also the user names and card holders. It is no reading either. For `Privacy` alone.
	 */
	standsIn(text: string, names?: boolean): Promise<{ from: number; to: number; what: string }[]>;
	/** A text for a file that other programs can write to: only what Arbor sealed under this name is given back, null for any other. */
	sealed(name: string, value: string): Promise<string>;
	unsealed(name: string, sealed: string): Promise<string | null>;
	once(name: string, work: () => Promise<void>): Promise<number>; // Does it once in the life of the vault, and says when that was.
	whenOpen(then: () => void): void; // Each time that it opens, which can fail at first: for who tries something again then.
	/** What could be filled in on this site. For a model. `asks`: "Ask me each time" is on, so `take` asks. */
	fits(at: string): Promise<{ name: string; label: string; kind: SecretKind; fields: string[]; asks?: true }[]>;
	/**
	 * Fields of an entry for one use within a call; those it hasn't are left out. The vault looks whether it may go there, asks where that
	 * is due, and waits as long as it takes: so whoever calls looks afterwards whether all is as it was. One yes counts for this entry and
	 * place until the call ends. A throw is for the model: no such entry, not for this site, the user said no. `at`: the whole origin as
	 * the browser itself has it, https or this computer; a sign-in and a card go nowhere else, a note nowhere.
	 */
	take(context: ToolContext, use: { name: string; fields: string[]; who: string; at: string | null }): Promise<Record<string, string>>;
	/**
	 * A sign-in that the user typed by hand on this origin: whether the vault has it. "changed": it has this user with another password.
	 * `keep`: and it is kept, a new one or the new password. Without it nothing is logged, as nobody gets a value.
	 */
	signIn(at: string, user: string, password: string, keep: boolean): Promise<"new" | "changed" | "same">;
	/**
	 * A text for a file that other programs can write to: only what Arbor sealed under this name is given back, null for any other. It
	 * shows that Arbor wrote it, not that it is the newest: who kept an old one can put it back after the user changed their mind.
	 */
	sealed(name: string, value: string): Promise<string>;
	unsealed(name: string, sealed: string): Promise<string | null>;
	once(name: string, work: () => Promise<void>): Promise<number>; // Does it once in the life of the vault, and says when that was.
}
