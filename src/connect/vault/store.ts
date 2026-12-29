/**
 * The vault: secrets on this computer, each encrypted on its own (AES-256-GCM) and bound to its name, with a log of who read or
 * changed what. No error and no log line has a value in it, and no error a wrong name: that may be a key pasted into the wrong box.
 */

import { createCipheriv, createDecipheriv, randomBytes } from "node:crypto";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { DatabaseSync } from "node:sqlite";
import type { Host, SecretKind, Secrets, ToolContext, Vault, VaultEntry, VaultUse } from "../../api";
import { asksIn, CARD_ASKS, type Entry, fieldsAfter, isHidden, isSafe, KEY_ASKS, KINDS, labelOf, mayAsk, nameFor, openOf, ownerOf, siteOf } from "./entries";
import { hider, toldOf } from "../util";
import { isOpen, vaultKey } from "./key";
import { standsWith } from "./stands";

/** The vault of the extension before this one: its file, and its key (hex) out of VS Code's secret storage. */
export interface OldVault { file: string; key(): Promise<string | undefined> }

const NAME = /^[A-Za-z0-9][A-Za-z0-9._/-]{0,119}$/;
const NAMES = "A name in the vault has letters, digits, \".\", \"_\", \"-\" and \"/\", 120 at most, and begins with a letter or digit.";
const GONE = "There is no such entry in the vault.";
const TAKEN = "There is an entry of this name already. Take another one.";
/** What nobody types in on the page of the vault: their own pages do that. */
const NOT_ANYBODYS = /^(provider|mcp|arbor)\/|\/sign-in$/;
const FILLED = ["user", "password"]; // What the browser fills in of a sign-in,
const CARD = ["number", "holder", "until", "code"]; // and of a card.
const LOG_LINES = 20_000;
const SOUGHT = 10_000;
const PAGE = 200;
const AGAIN = 10 * 60_000; // Reading the same again within this time is no new line: a provider's key is read for every request.
const CHECK = "arbor-vault";
/**
 * What is done once, for who had an Arbor before it did that. A new vault has nothing from before: there all of it counts as done,
 * also when it is only new because somebody took the old one away. Nothing may be named "providers": a vault that 5.0.8 made counts
 * that as done, though it did nothing.
 */
const ONCE = ["mcp", "mcp lists", "provider keys", "timers", "schedules"];
const OLD_CHECK = "\u0000vault-check"; // The row with the same text, in the vault before this one.

type Row = Record<string, string | number | null | Uint8Array>;

function seal(key: Buffer, name: string, value: string): Buffer {
	const iv = randomBytes(12);
	const cipher = createCipheriv("aes-256-gcm", key, iv).setAAD(Buffer.from(name));
	const data = Buffer.concat([cipher.update(value, "utf8"), cipher.final()]);
	return Buffer.concat([iv, cipher.getAuthTag(), data]);
}

function open(key: Buffer, name: string, sealed: Uint8Array): string {
	const decipher = createDecipheriv("aes-256-gcm", key, sealed.subarray(0, 12), { authTagLength: 16 });
	decipher.setAAD(Buffer.from(name)).setAuthTag(sealed.subarray(12, 28));
	return Buffer.concat([decipher.update(sealed.subarray(28)), decipher.final()]).toString("utf8");
}

/** Texts that only Arbor can have written, for files that other programs can write to; see `VaultStore.sealed`. */
export interface Seals { seal(name: string, value: string): string; open(name: string, sealed: string): string | null }

/** When what is done once was done. It is sealed with the vault's own check, so that nobody takes one of them out. */
function marksOf(db: DatabaseSync, key: Buffer): Record<string, number> {
	const { value } = db.prepare("SELECT value FROM meta WHERE name = 'check'").get() as Row;
	const text = open(key, "check", value as Uint8Array);
	return text === CHECK ? {} : JSON.parse(text);
}

/** All of `work` or nothing, while no other window writes. */
function alone(db: DatabaseSync, work: () => void): void {
	db.exec("BEGIN IMMEDIATE");
	try {
		work();
		db.exec("COMMIT");
	} catch (error) {
		db.exec("ROLLBACK");
		throw error;
	}
}
/** The long words of a longer value, as the tokens of a sign-in or the lines of a private key. Plain addresses are no secret. */
const inside = (value: string) => value.split(/\\n|[\s"',;=]+/).filter((one) => one.length >= 16 && !/^\w+:\/\/[^@]*$/.test(one));

/** Whether something hidden in it is another than before. */
const isOther = (before: Entry | null, now: Entry | null) => Object.keys({ ...before?.fields, ...now?.fields })
	.some((field) => isHidden((now ?? before)!.kind, field) && before?.fields[field] !== now?.fields[field]);

/** An entry that asks each time, and the user said no, or nobody can be asked. */
export class NotNow extends Error {}

type Use = Parameters<Secrets["take"]>[1];
/** An entry that may go where it is wanted. `about`: what the question says of it besides its label. */
interface Fit { kind: SecretKind; label: string; about: string; fields: Record<string, string>; asks: boolean }

/** See `VaultStore.raw`. `ask` as it counts: a card's is on until the user switched it off. */
export type Kept = Entry & { ask: boolean; changed: number };
export interface Raw {
	names(): string[];
	read(name: string): Kept | null;
	write(name: string, entry: Entry | null): void;
	alone(work: () => void): void;
	gave(name: string): void; // For the log: its values went out.
	done(): void; // Whoever shows the vault hears of what was written.
}

export class VaultStore implements Secrets {
	private opened: Promise<{ db: DatabaseSync; key: Buffer }> | null = null;
	private closed = false;
	private readonly waiting: (() => void)[] = [];
	private readonly keyFile: string;
	/** The user's answers, one for each entry and place, as long as a call runs. */
	private readonly said = new WeakMap<ToolContext, Map<string, Promise<boolean>>>();

	/** `changed`: a name came, went or has a new value. */
	constructor(
		private readonly folder: string, private readonly old?: OldVault, private readonly changed: () => void = () => {},
		private readonly keyOf: typeof vaultKey = vaultKey,
	) {
		this.keyFile = join(folder, "vault-key.json");
	}

	/**
	 * `session`: in the log, for whom it was read. A name that isn't there is null, and stands in the log too, as does no key.
	 * `yes`: the user is at it, so that a key that asks each time comes as well.
	 */
	async get(name: string, who: string, session: string | null = null, yes = false): Promise<string | null> {
		const { db, key } = await this.ready();
		const row = this.valid(name) ? this.row(db, name) : undefined;
		const found = row && this.keyIn(key, name, row);
		const isFree = found && (yes || !found.ask);
		if (this.valid(name)) this.write(db, name, isFree ? "read" : this.kindOf(db, name) ? "refused" : "missing", who, session);
		if (!isFree) return null;
		db.prepare("UPDATE secrets SET used = ? WHERE name = ?").run(Date.now(), name);
		return found.value;
	}

	/** Whether this is a key that asks each time. */
	async asks(name: string): Promise<boolean> {
		const { db, key } = await this.ready();
		const row = this.valid(name) ? this.row(db, name) : undefined;
		return !!row && this.keyIn(key, name, row).ask;
	}

	set(name: string, value: string | null, who: string): Promise<void> {
		return this.change(name, value, who);
	}

	/** A key. `label`, `ask` undefined: they stay. `isNew` false: it has the same value. */
	async change(
		name: string, value: string | null, who: string, label?: string, session: string | null = null, isNew = true, ask?: boolean,
	): Promise<void> {
		if (!this.valid(name)) throw new Error(NAMES);
		if (value === "") throw new Error("An empty secret can't be kept.");
		const { db, key } = await this.ready();
		const had = this.row(db, name);
		const isAsking = () => {
			try {
				return !!had && this.keyIn(key, name, had).ask;
			} catch {
				return false; // It is damaged, and this mends it.
			}
		};
		if (ask && !mayAsk(name)) throw new Error("Arbor uses this one by itself, so it can't ask each time.");
		const other = had ? null : this.kindOf(db, name);
		if (other) throw new Error(`"${name}" is ${KINDS[other]} in the vault, and no key. Take another name.`);
		if (value === null && !had) return;
		const next: Entry | null = value === null ? null : { kind: "key", label: label ?? (had?.label as string) ?? "", fields: { value }, ask: ask ?? isAsking() };
		this.put(db, key, name, next, !had, isNew, who, session);
		this.changed();
	}

	/** Writes one, or takes it away. `isOther`: something hidden in it is another than before. */
	private put(db: DatabaseSync, key: Buffer, name: string, entry: Entry | null, isNew: boolean, isOther: boolean, who: string, session: string | null = null): void {
		if (entry) {
			const [table, column, value, sealed] = entry.kind === "key" ? ["secrets", "label", entry.label, seal(key, (entry.ask ? "?" : "") + name, entry.fields.value)]
				: ["entries", "kind", entry.kind, seal(key, `=${name}`, JSON.stringify(entry))];
			db.prepare(`INSERT INTO ${table} (name, ${column}, sealed, changed) VALUES (?, ?, ?, ?) ON CONFLICT (name) DO UPDATE SET ${column} = `
				+ `excluded.${column}, sealed = excluded.sealed, changed = CASE WHEN ? THEN excluded.changed ELSE changed END`).run(name, value, sealed, Date.now(), isOther ? 1 : 0);
		} else for (const table of ["secrets", "entries"]) db.prepare(`DELETE FROM ${table} WHERE name = ?`).run(name);
		this.write(db, name, !entry ? "removed" : isNew ? "added" : "changed", who, session);
	}

	/** For the sync alone, which looks at an entry and writes it in one step. `read`: null when there is none of this name; fails for a damaged one. */
	async raw(who: string): Promise<Raw> {
		const { db, key } = await this.ready();
		const read = (name: string): Kept | null => {
			const row = this.row(db, name);
			const own = row && this.keyIn(key, name, row);
			const entry = own ? { kind: "key" as const, label: String(row.label || labelOf(name)), fields: { value: own.value }, ask: own.ask } : this.entry(db, key, name);
			if (!entry) return null;
			const { changed } = db.prepare(`SELECT changed FROM ${row ? "secrets" : "entries"} WHERE name = ?`).get(name) as { changed: number };
			return { ...entry, ask: entry.kind !== "note" && asksIn(entry), changed };
		};
		return {
			names: () => db.prepare("SELECT name FROM secrets UNION SELECT name FROM entries ORDER BY name").all().map(({ name }) => String(name)),
			read, alone: (work) => alone(db, work), done: this.changed,
			write: (name, entry) => {
				const before = read(name);
				this.put(db, key, name, entry, !before, isOther(before, entry), who);
			},
			gave: (name) => this.write(db, name, "read", who, null),
		};
	}

	async names(): Promise<string[]> {
		return (await this.raw("")).names();
	}

	/** One that is damaged makes it fail as well: nobody knows whether it stands in the text. */
	async hide(text: string): Promise<string> {
		const { db, key } = await this.ready();
		const keys = (db.prepare("SELECT name, label, sealed FROM secrets").all() as Row[]).map((row) => this.keyIn(key, String(row.name), row).value);
		const fields = db.prepare("SELECT name FROM entries").all().flatMap(({ name }) => {
			const { kind, fields } = this.entry(db, key, String(name))!;
			return Object.entries(fields).flatMap(([field, value]) => (isHidden(kind, field) ? [value] : []));
		});
		return hider([...keys, ...fields].flatMap((value) => [value, ...inside(value)]))(text);
	}

	async list(): Promise<VaultEntry[]> {
		const { db, key } = await this.ready();
		type Seen = Pick<VaultEntry, "name" | "changed" | "used"> & { label: string; kind: SecretKind };
		const rows = db.prepare("SELECT name, 'key' AS kind, label, changed, used FROM secrets UNION ALL "
			+ "SELECT name, kind, '', changed, used FROM entries").all();
		return rows.map((row): VaultEntry => {
			const { name, kind, label: given, changed, used } = row as unknown as Seen;
			const [of, label] = [ownerOf(name), given || labelOf(name)];
			const all = { name, label, kind, of, open: {}, about: label === name ? "" : name, ask: null, says: "", changed, used };
			try {
				if (kind === "key") return mayAsk(name) ? { ...all, ask: this.keyIn(key, name, this.row(db, name)!).ask, says: KEY_ASKS } : all;
				const entry = this.entry(db, key, name)!;
				return { ...all, kind: entry.kind, label: entry.label, open: openOf(entry), ask: entry.kind === "note" ? null : asksIn(entry), says: entry.kind === "card" ? CARD_ASKS : "" };
			} catch (error) {
				return { ...all, about: (error as Error).message };
			}
		}).sort((a, b) => a.label.localeCompare(b.label) || a.name.localeCompare(b.name));
	}

	private async add(who: string, { name: given, label, kind, fields, ask }: Parameters<Vault["add"]>[0]): Promise<string> {
		const taken = await this.names();
		const name = given?.trim() || nameFor(label, kind, taken);
		if (!this.valid(name)) throw new Error(NAMES);
		if (NOT_ANYBODYS.test(name)) throw new Error("That name is Arbor's own. Take another one.");
		if (taken.includes(name)) throw new Error(TAKEN);
		const all = fieldsAfter(kind, {}, fields);
		if (kind === "key") await this.change(name, all.value, who, label.trim(), null, true, ask);
		else await this.keep(name, who, { kind, label: label.trim() || name, fields: all, ask });
		return name;
	}

	/** Makes one that is no key, or changes it: then `next` gets it as it is, while no other window changes it. */
	/** An entry that isn't a key. A function: it is there, and this is what becomes of it. */
	async keep(name: string, who: string, next: Entry | ((entry: Entry) => Entry)): Promise<void> {
		const { db, key } = await this.ready();
		alone(db, () => {
			const before = this.entry(db, key, name);
			if (!before === (typeof next === "function")) throw new Error(before ? TAKEN : GONE); // Another window was faster.
			const entry = typeof next === "function" ? next(before!) : next;
			this.put(db, key, name, entry, !before, isOther(before, entry), who);
		});
		this.changed();
	}

	/** The sign-ins for just this origin, or the cards, when such may go there. */
	private async allFor(at: string, kind: "login" | "card"): Promise<{ name: string; entry: Entry }[]> {
		const { db, key } = await this.ready();
		return db.prepare("SELECT name FROM entries WHERE kind = ? ORDER BY name").all(kind).flatMap((row) => {
			const name = String(row.name);
			try {
				const entry = this.entry(db, key, name)!;
				return entry.kind === kind && (kind === "card" || entry.fields.site === at) && isSafe(at) ? [{ name, entry }] : [];
			} catch {
				return []; // Its page says that it is damaged.
			}
		});
	}

	/** What to look for, for a few seconds: a history is looked through piece by piece. */
	private sought: { at: number; find: Promise<ReturnType<typeof standsWith>> } | null = null;
	standsIn: Secrets["standsIn"] = async (text, names = false) => {
		if (!this.sought || Date.now() - this.sought.at > SOUGHT) {
			const find = this.ready().then(({ db, key }) => standsWith([
				...(db.prepare("SELECT name, label, sealed FROM secrets").all() as Row[]).map((row) => () => (
					{ kind: "key" as const, label: String(row.label || labelOf(String(row.name))), fields: { value: this.keyIn(key, String(row.name), row).value } })),
				...db.prepare("SELECT name FROM entries").all().map(({ name }) => () => this.entry(db, key, String(name))!),
			].flatMap((read) => {
				try {
					return [read()];
				} catch {
					return []; // It is damaged: its page says so.
				}
			})));
			const sought = (this.sought = { at: Date.now(), find });
			const forget = () => void (this.sought === sought && (this.sought = null));
			find.catch(forget);
			setTimeout(forget, SOUGHT).unref();
		}
		return (await this.sought.find)(text, names);
	};

	fits: Secrets["fits"] = async (at) => [...await this.allFor(at, "login"), ...await this.allFor(at, "card")].map(({ name, entry }) => (
		{ name, label: entry.label, kind: entry.kind, fields: (entry.kind === "card" ? CARD : FILLED).filter((field) => entry.fields[field]), ...(asksIn(entry) && { asks: true as const }) }
	));

	async take(context: ToolContext, use: Use): Promise<Record<string, string>> {
		const { session, askUse } = context, { name, fields, who, at } = use;
		if (session.asking === "secure") throw new Error("The session is in Secure, which has no vault.");
		const { db } = await this.there(name);
		const { asks, label, kind, about, fields: has } = await this.fit(session.id, use);
		if (asks) {
			const said = this.said.get(context) ?? new Map<string, Promise<boolean>>();
			this.said.set(context, said);
			const place = `${name} ${at}`;
			if (!said.has(place)) said.set(place, askUse({ name, label, kind, about, fields: fields.filter((field) => has[field]), who, at, each: true }).then((yes) => {
				this.write(db, name, yes ? "allowed" : "refused", who, session.id, at ?? "");
				return yes;
			}));
			if (!(await said.get(place))) throw new NotNow(`The user didn't allow the use of "${label}" from the vault. Ask what they want instead.`);
		}
		const now = await this.fit(session.id, use); // It may be another one, or gone, since the user was asked.
		this.write(db, name, "read", who, session.id, at ?? "");
		db.prepare(`UPDATE ${kind === "key" ? "secrets" : "entries"} SET used = ? WHERE name = ?`).run(Date.now(), name);
		context.did({ secret: now.label });
		return Object.fromEntries(fields.filter((field) => now.fields[field]).map((field) => [field, now.fields[field]]));
	}

	/** The entry with what may go there of it. A throw is for the model. */
	private async fit(session: string, { name, who, at }: Use): Promise<Fit> {
		const { db, key, kind } = await this.there(name);
		const no = (why: string) => {
			this.write(db, name, "refused", who, session, at ?? "");
			throw new Error(why);
		};
		if (kind === "key") {
			if (at !== null) no(`"${name}" is a key in the vault. Only a connector or an MCP server can use it, no page.`);
			const row = this.row(db, name)!;
			const { value, ask } = this.keyIn(key, name, row);
			return { kind, label: row.label as string || labelOf(name), about: "", fields: { value }, asks: ask };
		}
		const entry = this.entry(db, key, name)!;
		const { label, fields } = entry;
		if (entry.kind === "note") no(`"${label}" is a note of the user's, and for nobody else.`);
		const isCard = entry.kind === "card";
		if (isCard && at === null) no(`"${label}" is a card, and goes only into the payment form of a page.`);
		if (!isCard && fields.site !== at) no(`"${label}" is the sign-in for ${fields.site}, and goes nowhere else${at ? `, so not to ${at}` : ""}.`);
		if (!isSafe(at!)) no(`"${label}" can't be filled in on ${at}: ${isCard ? "a card" : "a password"} goes only over https, or to this computer.`);
		const may = Object.fromEntries((isCard ? CARD : FILLED).map((field) => [field, fields[field]]));
		return { kind: entry.kind, label, about: isCard ? `•••• ${openOf(entry).last4 ?? ""}` : fields.user ?? "", fields: may, asks: asksIn(entry) };
	}

	async signIn(at: string, user: string, password: string, keep: boolean): Promise<"new" | "changed" | "same"> {
		const site = siteOf(at);
		if (!isSafe(site)) throw new Error("A password is kept from a page only over https, or on this computer.");
		const there = await this.allFor(site, "login");
		const own = there.filter(({ entry }) => (entry.fields.user ?? "") === user);
		if (own.some(({ entry }) => entry.fields.password === password)) return "same";
		const [old] = own;
		if (keep && old) {
			await this.keep(old.name, "the browser", (entry) => ({ ...entry, fields: fieldsAfter("login", entry.fields, { password }) }));
		} else if (keep) {
			const { host } = new URL(site);
			const label = there.length && user ? `${host} (${user})` : host;
			const name = nameFor(host, "login", await this.names()); // "shop.example", also when its label has the user in it.
			await this.add("the browser", { name, label, kind: "login", fields: { site, user, password } });
		}
		return old ? "changed" : "new";
	}

	async log(before: number | null, name?: string): Promise<VaultUse[]> {
		const { db } = await this.ready();
		return db.prepare(`SELECT at, name, did, who, place AS "to", session FROM log WHERE at < ? AND name = ifnull(?, name) ORDER BY at DESC, id DESC LIMIT ${PAGE}`)
			.all(before ?? Number.MAX_SAFE_INTEGER, name ?? null).map((row) => ({ ...row })) as never;
	}

	/**
	 * A text that only Arbor can have written, for a file that other programs can write to. `unsealed` gives it back, and null for
	 * any other. No secret can have such a name, so none passes for it.
	 */
	async sealed(name: string, value: string): Promise<string> {
		return (await this.seals()).seal(name, value);
	}

	async unsealed(name: string, sealed: string): Promise<string | null> {
		return (await this.seals()).open(name, sealed);
	}

	/** Both at once, for who can't wait between two looks at a file. */
	async seals(): Promise<Seals> {
		const { key } = await this.ready();
		return {
			seal: (name, value) => seal(key, `:${name}`, value).toString("base64"),
			open: (name, sealed) => {
				try {
					return open(key, `:${name}`, Buffer.from(sealed, "base64"));
				} catch {
					return null;
				}
			},
		};
	}

	/** Does this once in the life of the vault, and says when that was. Its name stands in `ONCE`, but for a Bypass that the user took back. */
	async once(name: string, work: () => Promise<void>): Promise<number> {
		if (!ONCE.includes(name) && !name.startsWith("bypass ")) throw new Error(`"${name}" doesn't stand in ONCE.`);
		const { db, key } = await this.ready();
		if (!marksOf(db, key)[name]) {
			// Arbor 5.0.7 had it in a row of its own.
			const row = db.prepare("SELECT value FROM meta WHERE name = ?").get(`once ${name}`) as Row | undefined;
			if (!row) await work();
			alone(db, () => {
				const marks = { [name]: Number(row?.value) || Date.now(), ...marksOf(db, key) }; // Another window's stays.
				db.prepare("UPDATE meta SET value = ? WHERE name = 'check'").run(seal(key, "check", JSON.stringify(marks)));
			});
		}
		return marksOf(db, key)[name];
	}

	/** Shows a field on the page. */
	private async show(name: string, field: string): Promise<string> {
		const { db, key, kind } = await this.there(name);
		const value = kind === "key" ? this.keyIn(key, name, this.row(db, name)!).value : this.entry(db, key, name)!.fields[field];
		if (!isHidden(kind, field) || !value) return "";
		this.write(db, name, "shown", "you", null);
		return value;
	}

	/** The page's side: every change is the user's own. `did`: for the history, which knows an entry by its label alone. */
	screen(did: Host["userDid"] = () => {}): Vault {
		const labelled = async (name: string) => (await this.list()).find((one) => one.name === name)?.label;
		const tell = async (name: string, work: () => Promise<void>) => {
			const was = await labelled(name);
			await work();
			const now = await labelled(name);
			if (was) did(now ? `Changed ${was} in the vault` : `Removed ${was} from the vault`, [toldOf("setting", now ?? was, now ? "changed" : "gone", ...(now && now !== was ? [was, now] : []))]);
		};
		return {
			add: async (entry) => {
				const name = await this.add("you", entry);
				const label = (await labelled(name)) ?? name;
				did(`Added ${label} to the vault`, [toldOf("setting", label, "new")]);
				return name;
			},
			change: (name, { label, fields = {}, ask }) => tell(name, async () => {
				const { db, key, kind } = await this.there(name);
				if (kind === "key") {
					const { value } = fieldsAfter("key", {}, { value: fields.value ?? this.keyIn(key, name, this.row(db, name)!).value, ...fields });
					return this.change(name, value, "you", label?.trim(), null, fields.value !== undefined, ask);
				}
				await this.keep(name, "you", (entry) => (
					{ ...entry, label: label?.trim() || entry.label, fields: fieldsAfter(entry.kind, entry.fields, fields), ask: ask ?? entry.ask }
				));
			}),
			list: () => this.list(),
			log: (before, name) => this.log(before, name),
			openKey: async () => {
				await this.ready(); // The first use chooses where the key is.
				return isOpen(this.keyFile) ? this.keyFile : null;
			},
			reveal: (name, field) => this.show(name, field),
			remove: (name) => tell(name, async () => {
				const { db, key } = await this.ready();
				if (!this.kindOf(db, name)) return;
				this.put(db, key, name, null, false, true, "you");
				this.changed();
			}),
		};
	}

	/** For good: who is still on the way would else open it again, and nobody would close it. */
	async close(): Promise<void> {
		const { opened } = this;
		[this.closed, this.opened] = [true, null];
		(await opened?.catch(() => null))?.db.close();
	}

	private valid = (name: string) => NAME.test(name);

	private row(db: DatabaseSync, name: string): Row | undefined {
		return db.prepare("SELECT label, sealed FROM secrets WHERE name = ?").get(name) as Row | undefined;
	}

	private async there(name: string) {
		const { db, key } = await this.ready();
		const kind = this.valid(name) && this.kindOf(db, name);
		if (!kind) throw new Error(GONE);
		return { db, key, kind };
	}

	private kindOf(db: DatabaseSync, name: string): SecretKind | null {
		if (this.row(db, name)) return "key";
		return (db.prepare("SELECT kind FROM entries WHERE name = ?").get(name)?.kind as SecretKind | undefined) ?? null;
	}

	/** One that is no key; null when there is none. The kind in its seal counts, and not the one beside it. */
	private entry(db: DatabaseSync, key: Buffer, name: string): Entry | null {
		const row = db.prepare("SELECT sealed FROM entries WHERE name = ?").get(name) as Row | undefined;
		return row ? JSON.parse(this.unseal(key, name, row, "=")) as Entry : null;
	}

	/** One that asks each time has a mark in its seal, so that nobody turns the switch in the file. An Arbor from before it can't use it at all. */
	private keyIn(key: Buffer, name: string, row: Row): { value: string; ask: boolean } {
		try {
			return { value: open(key, `?${name}`, row.sealed as Uint8Array), ask: true };
		} catch {
			return { value: this.unseal(key, name, row), ask: false };
		}
	}

	/** `mark`: before its name in the seal, so that no other seal passes for it. No name begins so. */
	private unseal(key: Buffer, name: string, row: Row, mark = ""): string {
		try {
			return open(key, mark + name, row.sealed as Uint8Array);
		} catch {
			throw new Error(`The secret "${name}" is damaged and can't be read. ${mark ? "Remove it and add it again." : "Type it in again."}`);
		}
	}

	private write(db: DatabaseSync, name: string, did: string, who: string, session: string | null, to = ""): void {
		if (/^(?:added|changed|removed)$/.test(did)) this.sought = null;
		const now = Date.now();
		if (did === "read" || did === "missing") {
			const same = db.prepare("SELECT 1 FROM log WHERE name = ? AND did = ? AND who = ? AND session IS ? AND place = ? AND at > ? LIMIT 1");
			if (same.get(name, did, who, session, to, now - AGAIN)) return;
		}
		// Each line has a time of its own, so that a page of the log ends between two of them.
		const { at } = db.prepare(
			"INSERT INTO log (at, name, did, who, session, place) VALUES (max(?, coalesce((SELECT max(at) FROM log), 0) + 1), "
				+ "?, ?, ?, ?, ?) RETURNING id AS at"
		)
			.get(now, name, did, who, session, to) as { at: number };
		if (at % 100 === 0) db.prepare("DELETE FROM log WHERE id <= ?").run(at - LOG_LINES);
	}

	/** Opens it at its first use. What went wrong is tried anew the next time: a keychain may be unlocked by then. */
	private ready(): Promise<{ db: DatabaseSync; key: Buffer }> {
		if (this.closed) return Promise.reject(new Error("The vault is closed, as Arbor ends."));
		this.opened ??= this.begin().then((opened) => (this.waiting.forEach((then) => then()), opened), (error) => {
			this.opened = null;
			throw error;
		});
		return this.opened;
	}

	whenOpen = (then: () => void) => void this.waiting.push(then);

	private async begin() {
		const { DatabaseSync } = await import("node:sqlite");
		mkdirSync(this.folder, { recursive: true, mode: 0o700 });
		const db = new DatabaseSync(join(this.folder, "vault.db"));
		try {
			db.exec("PRAGMA busy_timeout = 5000; PRAGMA journal_mode = WAL; PRAGMA secure_delete = ON;");
			const tables = db.prepare("SELECT name FROM sqlite_master").all().map(({ name }) => name);
			if (tables.includes("secrets") && !tables.includes("entries")) {
				try {
					db.prepare("VACUUM INTO ?").run(join(this.folder, "vault-before-kinds.db"));
				} catch {} // It is there already, or there is no room. What was kept isn't touched by the new table.
			}
			db.exec(`
				CREATE TABLE IF NOT EXISTS meta (name TEXT PRIMARY KEY, value BLOB);
				CREATE TABLE IF NOT EXISTS secrets
					(name TEXT PRIMARY KEY, label TEXT NOT NULL, sealed BLOB NOT NULL, changed INTEGER NOT NULL, used INTEGER);
				CREATE TABLE IF NOT EXISTS log
					(id INTEGER PRIMARY KEY, at INTEGER NOT NULL, name TEXT NOT NULL,
					did TEXT NOT NULL, who TEXT NOT NULL, session TEXT);
				CREATE INDEX IF NOT EXISTS log_at ON log (at);
				CREATE TABLE IF NOT EXISTS entries
					(name TEXT PRIMARY KEY, kind TEXT NOT NULL, sealed BLOB NOT NULL, changed INTEGER NOT NULL, used INTEGER);`);
			const hasPlace = () => db.prepare("SELECT 1 FROM pragma_table_info('log') WHERE name = 'place'").get();
			try {
				if (!hasPlace()) db.exec("ALTER TABLE log ADD COLUMN place TEXT NOT NULL DEFAULT ''");
			} catch (error) {
				if (!hasPlace()) throw error; // Another window was faster.
			}
			const isNew = !db.prepare("SELECT 1 FROM meta WHERE name = 'check'").get();
			const key = await this.keyOf(this.keyFile, isNew);
			const marks = JSON.stringify(Object.fromEntries(ONCE.map((name) => [name, Date.now()])));
			db.prepare("INSERT OR IGNORE INTO meta VALUES ('check', ?)").run(seal(key, "check", marks));
			try {
				marksOf(db, key);
			} catch {
				throw new Error(
					"The vault's key is not the one its secrets were kept with. Nothing was changed: put the right key back."
				);
			}
			if (isNew && isOpen(this.keyFile))
				this.write(db, "", "added", `Arbor: this system keeps no keys, so the vault's is in ${this.keyFile}`, null);
			await this.copyOld(db, key, DatabaseSync);
			return { db, key };
		} catch (error) {
			db.close();
			throw error;
		}
	}

	/** Takes over what the vault before this one has, once. That one stays as it is. */
	private async copyOld(db: DatabaseSync, key: Buffer, Database: typeof DatabaseSync): Promise<void> {
		if (!this.old || !existsSync(this.old.file) || db.prepare("SELECT 1 FROM meta WHERE name = 'old'").get()) return;
		let from: DatabaseSync | null = null;
		let copy = "";
		const busy = "it is damaged or another program holds it";
		let problem = busy;
		try {
			copy = mkdtempSync(join(this.folder, "vault-before-"));
			from = new Database(takeCopy(this.old.file, copy));
			// Nobody ever put something into it: then it may have no key either.
			if (!from.prepare("SELECT 1 FROM sqlite_master WHERE name = 'secrets'").get()) return;
			if (!from.prepare("SELECT 1 FROM secrets").get()) return;
			problem = "its key is another";
			const oldKey = Buffer.from((await this.old.key()) ?? "", "hex");
			const value = (name: string, row: Row) => open(
				oldKey, name, Buffer.concat(["iv", "tag", "data"].map((part) => Buffer.from(String(row[part]), "base64"))),
			);
			if (oldKey.length !== 32) throw new Error();
			problem = busy;
			// It tells a wrong key from a damaged value. By its constant name: Node 22 gives one with a zero byte back as empty.
			const check = from.prepare("SELECT iv, tag, data FROM secrets WHERE name = ?").get(OLD_CHECK) as Row | undefined;
			problem = "its key is another";
			if (!check || value(OLD_CHECK, check) !== CHECK) throw new Error();
			problem = busy;
			const rows = from.prepare(
				"SELECT name, label, iv, tag, data, changed_ms FROM secrets WHERE name <> ?"
			).all(OLD_CHECK) as Row[];
			const put = db.prepare("INSERT OR IGNORE INTO secrets (name, label, sealed, changed) VALUES (?, ?, ?, ?)");
			alone(db, () => {
				this.write(db, "", "copied from the vault before this one", "Arbor", null);
				for (const row of rows) {
					const name = String(row.name);
					let sealed: Buffer;
					try {
						sealed = seal(key, name, value(name, row));
					} catch {
						this.write(db, name, "missing", "Arbor: it is damaged in the vault before this one, and wasn't copied", null);
						continue;
					}
					if (this.valid(name)) put.run(name, row.label ?? "", sealed, row.changed_ms);
					else this.write(db, "", "missing", "Arbor: a name in the vault before this one isn't allowed here", null);
				}
				db.exec("INSERT OR IGNORE INTO meta VALUES ('old', 'copied')");
			});
		} catch {
			this.write(db, "", "missing", `Arbor: the vault before this one can't be read, ${problem}`, null);
		} finally {
			from?.close();
			try {
				if (copy) rmSync(copy, { recursive: true, force: true, maxRetries: 5 });
			} catch {
				// Another program looks at it. All in it is sealed.
			}
		}
	}
}

/**
 * Copies a database with what isn't in its main file yet. Where it stands it is never opened: even for reading that leaves files
 * beside it, and the folder may be another program's, which may be writing there now.
 */
function takeCopy(file: string, folder: string): string {
	const main = readFileSync(file);
	const more = existsSync(`${file}-wal`) ? readFileSync(`${file}-wal`) : null;
	// As long as the main file stays the same, what was added beside it fits, also when its last part is only half there.
	if (existsSync(`${file}-journal`) || !readFileSync(file).equals(main)) throw new Error("It is being written to.");
	const to = join(folder, "vault.db");
	writeFileSync(to, main, { mode: 0o600 });
	if (more) writeFileSync(`${to}-wal`, more, { mode: 0o600 });
	return to;
}
