/**
 * The memory on disk: one SQLite file, by Node's own SQLite. `entries` holds the texts, `words` an index of every three letters in a
 * row of the folded texts (FTS5, without a copy of them). A search asks the index and then looks at the texts it names.
 *
 * An entry's number is its time: seconds since 1970, then three digits. So the order of the numbers is the order in time, for the
 * index too, and a page of a list goes on from the last number it gave.
 *
 * Node 22.15, so VS Code 1.101, has a SQLite without FTS5. There a search looks at every text, which is slower but finds the same.
 * What is written there waits in `unindexed` until a program that has FTS5 opens the file.
 *
 * The file has a number. A broken one stays as it is, also as another program may still have it open, and the next number takes over
 * with all that can be read of it. The highest number counts.
 */

import { existsSync, mkdirSync, readdirSync, rmSync, statSync } from "node:fs";
import { basename, dirname, join } from "node:path";
import type { DatabaseSync, SQLInputValue } from "node:sqlite";
import { setImmediate as rest } from "node:timers/promises";
import type { Memo } from "../../api";
import { fold } from "./text";

const KINDS: Memo["kind"][] = ["user", "answer", "tool", "network", "message"];
const NETWORK = KINDS.indexOf("network");
/** The browser's requests that are kept, the newest. */
const MOST_NETWORK = 20_000;
/** What one step writes or looks at, before others get their turn. */
const STEP = 400;
const VERSION = 1;

/** `item`: its number in the chat, so that nothing gets in twice; null: it has none. */
export type Line = { item: number | null; at: number; kind: Memo["kind"]; text: string };
export type Known = { id: string; title: string; folder: string; project: string; updated: number };
export type Entry = { id: number; at: number; kind: Memo["kind"]; text: string; session: string; title: string; folder: string };
export type Wanted = {
	words: string[]; before?: number; since?: number; kind?: Memo["kind"];
	session?: string; not?: string; // This one alone, or all but this one.
	places?: string[]; // Ids of projects, and folders.
	most: number;
};

const SCHEMA = `
	CREATE TABLE sessions (id TEXT PRIMARY KEY, title TEXT, folder TEXT, project TEXT, updated INTEGER) WITHOUT ROWID;
	CREATE TABLE entries (id INTEGER PRIMARY KEY, session TEXT, item INTEGER, kind INTEGER, text TEXT);
	CREATE UNIQUE INDEX items ON entries (session, item);
	CREATE INDEX network ON entries (id) WHERE kind = ${NETWORK};
	CREATE TABLE unindexed (id INTEGER PRIMARY KEY);
	PRAGMA user_version = ${VERSION};`;
const INDEX = `
	CREATE VIRTUAL TABLE IF NOT EXISTS words
		USING fts5(text, content='', contentless_delete=1, detail=none, tokenize='trigram case_sensitive 1');
	CREATE VIRTUAL TABLE IF NOT EXISTS terms USING fts5vocab(words, row);`;
const ENTRY = "e.id, e.kind, e.text, e.session, s.title, s.folder FROM entries e LEFT JOIN sessions s ON s.id = e.session";

/** Trying again doesn't help while this program runs. */
export class Lasting extends Error {}

/** Node has it from 22.13 on. Its word that it is new is for programmers, not for the terminal. */
export function sqlite(): typeof import("node:sqlite") {
	const warn = process.emitWarning;
	process.emitWarning = () => {};
	try {
		const found = process.getBuiltinModule("node:sqlite");
		if (found) return found;
		throw new Lasting("This version of VS Code or Node has no SQLite, which the session memory needs. A newer one has it.");
	} finally {
		process.emitWarning = warn;
	}
}

const numberOf = (file: string) => Number(/^memory\.(\d+)\.db$/.exec(basename(file))?.[1] ?? 0);
const fileOf = (folder: string, number: number) => join(folder, `memory.${number}.db`);

const code = (error: unknown) => (error as { errcode?: number }).errcode ?? 0;
/** Another program writes just now. */
export const isBusy = (error: unknown) => [5, 6].includes(code(error) & 255) || /database is locked/.test(String(error));
/** The file is damaged, or no database at all. */
export const isBroken = (error: unknown) => [11, 26].includes(code(error) & 255) || /malformed|not a database/.test(String(error));

export class Store {
	private constructor(readonly file: string, private readonly db: DatabaseSync, private readonly indexed: boolean) {}

	/** `index`: false in tests, as if this SQLite had no FTS5. */
	static open(folder: string, index = true): Store {
		mkdirSync(folder, { recursive: true });
		return Store.openFile(Store.newest(folder), index);
	}

	static newest(folder: string): string {
		return fileOf(folder, Math.max(1, ...readdirSync(folder).map(numberOf)));
	}

	private static openFile(file: string, index = true): Store {
		const { DatabaseSync } = sqlite();
		const db = new DatabaseSync(file);
		try {
			// Short: whoever waits here holds up the whole program. Who writes tries again later.
			db.exec("PRAGMA busy_timeout = 300; PRAGMA journal_mode = WAL; PRAGMA synchronous = NORMAL; PRAGMA cache_size = -16000;");
			const store = new Store(file, db, index && db.prepare("SELECT 1 FROM pragma_module_list WHERE name = 'fts5'").get() !== undefined);
			const version = () => (db.prepare("PRAGMA user_version").get() as { user_version: number }).user_version;
			if (version() === 0) store.write(() => version() === 0 && db.exec(SCHEMA));
			if (version() !== VERSION) throw new Lasting("A newer Arbor made this session memory. Use that one, or move the file away.");
			if (store.indexed && !db.prepare("SELECT 1 FROM sqlite_schema WHERE name = 'terms'").get()) store.write(() => db.exec(INDEX));
			return store;
		} catch (error) {
			db.close();
			throw error;
		}
	}

	/** The file after a broken one, with what can still be read of that. When another program has made it already, that one. */
	static async rescue(broken: string): Promise<Store> {
		const folder = dirname(broken);
		const next = fileOf(folder, numberOf(broken) + 1);
		if (existsSync(next)) return Store.open(folder);
		const store = Store.openFile(next);
		// Of the broken ones only the last stays.
		for (const old of readdirSync(folder)) {
			const number = Number(/^memory\.(\d+)\.db/.exec(old)?.[1] ?? Infinity);
			if (number < numberOf(broken)) rmSync(join(folder, old), { force: true });
		}
		const { DatabaseSync } = sqlite();
		// From both ends, as a bad place in the middle stops the reading.
		for (const order of ["ASC", "DESC"]) {
			let old: DatabaseSync | null = null;
			try {
				old = new DatabaseSync(broken, { readOnly: true });
				const get = <T>(sql: string) => old?.prepare(sql).iterate() as Iterable<T>;
				if (order === "ASC") for (const known of get<Known>("SELECT * FROM sessions")) {
					// Some of it may be lost, so its chat is read again; not of one that was forgotten.
					store.write(() => store.know({ ...known, updated: known.folder ? 0 : known.updated }));
				}
				let rows: (Omit<Entry, "kind" | "at"> & { item: number | null; kind: number })[] = [];
				const keep = () => store.write(() => rows.forEach((row) => store.put(row.session, { ...row, at: 0, kind: KINDS[row.kind] }, row.id)));
				try {
					for (const row of get<(typeof rows)[0]>(`SELECT * FROM entries ORDER BY id ${order}`)) {
						if (order === "DESC" && store.has(row.id)) break;
						rows.push(row);
						if (rows.length < STEP) continue;
						keep();
						rows = [];
						await rest();
					}
				} finally {
					keep();
				}
			} catch {
				// What comes after the bad place is lost, unless the other end gives it.
			} finally {
				old?.close();
			}
		}
		return store;
	}

	close(): void {
		try {
			this.db.close();
		} catch {
			// It is closed already.
		}
	}

	private write<T>(work: () => T): T {
		this.db.exec("BEGIN IMMEDIATE");
		try {
			const made = work();
			this.db.exec("COMMIT");
			return made;
		} catch (error) {
			try {
				this.db.exec("ROLLBACK");
			} catch {
				// It is over already: a full disk ends it by itself. Node 22.15 can't tell.
			}
			throw error;
		}
	}

	private run(sql: string, ...values: SQLInputValue[]) {
		return this.db.prepare(sql).run(...values);
	}

	private has(id: number): boolean {
		return this.db.prepare("SELECT 1 FROM entries WHERE id = ?").get(id) !== undefined;
	}

	/** Without a folder only the time counts, and that never goes back. */
	private know({ id, title, folder, project, updated }: Known): void {
		const names = folder ? "title = excluded.title, folder = excluded.folder, project = excluded.project, " : "";
		this.run(`INSERT INTO sessions VALUES (?, ?, ?, ?, ?) ON CONFLICT(id) DO UPDATE SET ${names}updated = max(updated, excluded.updated)`, id, title, folder, project, updated);
	}

	/** `id`: the number it had in another file. */
	private put(session: string, { item, at, kind, text }: Line, id = this.free(at)): void {
		if (item !== null && this.db.prepare("SELECT 1 FROM entries WHERE session = ? AND item = ?").get(session, item)) return;
		this.run("INSERT INTO entries VALUES (?, ?, ?, ?, ?)", id, session, item, KINDS.indexOf(kind), text);
		if (this.indexed) this.index(id, text);
		else this.run("INSERT OR IGNORE INTO unindexed VALUES (?)", id);
	}

	/** The space at the end: so also the last two letters begin a group of three, and words of two can be looked up. */
	private index(id: number, text: string): void {
		this.run("INSERT INTO words (rowid, text) VALUES (?, ?)", id, `${fold(text)} `);
	}

	/** Brings into the index what a program without FTS5 wrote, or took away. */
	private async catchUp(): Promise<void> {
		const some = this.db.prepare(`SELECT u.id, e.text FROM unindexed u LEFT JOIN entries e ON e.id = u.id LIMIT ${STEP}`);
		while (some.get()) {
			this.write(() => {
				for (const { id, text } of some.all() as { id: number; text: string | null }[]) {
					this.run("DELETE FROM words WHERE rowid = ?", id);
					if (text !== null) this.index(id, text);
					this.run("DELETE FROM unindexed WHERE id = ?", id);
				}
			});
			await rest();
		}
	}

	/** The first number after those of the same second; a second with a thousand entries runs over into the next. */
	private free(at: number): number {
		const last = this.db.prepare("SELECT max(id) AS id FROM entries WHERE id >= ? AND id < ?");
		for (let second = timeOf(at); ; second += 1000) {
			const { id } = last.get(second, second + 1000) as { id: number | null };
			if (id === null) return second;
			if (id < second + 999) return id + 1;
		}
	}

	add(session: Known, lines: Line[]): void {
		this.write(() => {
			this.know(session);
			for (const line of lines) this.put(session.id, line);
			if (!lines.some((line) => line.kind === "network")) return;
			const old = this.db.prepare(`SELECT id FROM entries WHERE kind = ${NETWORK} ORDER BY id DESC LIMIT -1 OFFSET ${MOST_NETWORK}`).all();
			for (const { id } of old as { id: number }[]) this.drop(id);
		});
	}

	private drop(id: number): void {
		if (this.indexed) this.run("DELETE FROM words WHERE rowid = ?", id);
		else this.run("INSERT OR IGNORE INTO unindexed VALUES (?)", id);
		this.run("DELETE FROM entries WHERE id = ?", id);
	}

	/** The session's line stays without a name: with its time, so that nothing of before comes back. */
	forget(session: string): void {
		this.write(() => {
			for (const { id } of this.db.prepare("SELECT id FROM entries WHERE session = ?").all(session) as { id: number }[]) this.drop(id);
			this.run("INSERT OR REPLACE INTO sessions VALUES (?, '', '', '', ?)", session, Date.now());
		});
	}

	/** Until when each session is here. */
	known(): Map<string, number> {
		const all = this.db.prepare("SELECT id, updated FROM sessions").all() as { id: string; updated: number }[];
		return new Map(all.map(({ id, updated }) => [id, updated]));
	}

	counts(): { sessions: number; entries: number; bytes: number } {
		const count = (sql: string) => (this.db.prepare(sql).get() as { n: number }).n;
		const size = (end: string) => statSync(this.file + end, { throwIfNoEntry: false })?.size ?? 0;
		return {
			sessions: count("SELECT count(*) AS n FROM sessions s WHERE EXISTS (SELECT 1 FROM entries WHERE session = s.id)"),
			entries: count("SELECT count(*) AS n FROM entries"),
			bytes: size("") + size("-wal"),
		};
	}

	/** The entries that hold every word, the newest first. Others get their turn meanwhile, so a rare word holds up nobody. */
	async search(wanted: Wanted, stopped: () => boolean = () => false): Promise<Entry[]> {
		const [where, values]: [string[], SQLInputValue[]] = [[], []];
		const only = (sql: string, ...given: SQLInputValue[]) => {
			where.push(sql);
			values.push(...given);
		};
		if (this.indexed) await this.catchUp();
		const match = this.indexed ? this.match(wanted.words) : "";
		const id = match ? "words.rowid" : "e.id";
		if (match) only("words MATCH ?", match);
		if (wanted.since) only(`${id} >= ?`, timeOf(wanted.since));
		if (wanted.kind) only("e.kind = ?", KINDS.indexOf(wanted.kind));
		if (wanted.session) only("e.session = ?", wanted.session);
		if (wanted.not) only("e.session <> ?", wanted.not);
		if (wanted.places) {
			const marks = wanted.places.map(() => "?").join();
			only(`(s.project IN (${marks}) OR s.folder IN (${marks}))`, ...wanted.places, ...wanted.places);
		}
		const found = this.db.prepare(
			`SELECT ${match ? ENTRY.replace("FROM entries e", "FROM words CROSS JOIN entries e ON e.id = words.rowid") : ENTRY}
			WHERE ${[...where, `${id} < ?`].join(" AND ")} ORDER BY ${id} DESC LIMIT ?`,
		);
		const entries: Entry[] = [];
		let before = wanted.before ?? Number.MAX_SAFE_INTEGER;
		// Most of what the index names is right, so the first look is a short one.
		for (let step = wanted.most * 2; !stopped(); step = STEP) {
			const rows = found.all(...values, before, step) as (Omit<Entry, "kind"> & { kind: number })[];
			for (const row of rows) {
				before = row.id;
				if (wanted.words.length) {
					const text = fold(row.text);
					if (!wanted.words.every((word) => text.includes(word))) continue;
				}
				entries.push(whole(row));
				if (entries.length === wanted.most) return entries;
			}
			if (rows.length < step) break;
			await rest();
		}
		return entries;
	}

	/** What to ask the index: all groups of three letters of every word; of a word of two, any group that begins with it. */
	private match(words: string[]): string {
		const quoted = (group: string) => `"${group.replaceAll('"', '""')}"`;
		const asked = new Set<string>();
		for (const word of words) {
			const letters = [...word];
			if (letters.length === 2) {
				const terms = this.db.prepare("SELECT term FROM terms WHERE term >= ? AND term < ?").all(word, `${word}\u{10ffff}`);
				asked.add(`(${terms.map(({ term }) => quoted(String(term))).join(" OR ") || quoted(`${word} `)})`);
			}
			for (let at = 0; at + 3 <= letters.length; at++) asked.add(quoted(letters.slice(at, at + 3).join("")));
		}
		return [...asked].join(" AND ");
	}

	/** An entry, with so many of the same session before and after it. */
	around(id: number, count: number): Entry[] {
		const one = this.db.prepare(`SELECT ${ENTRY} WHERE e.id = ?`).get(id) as { session: string } | undefined;
		if (!one) return [];
		const beside = (sign: string, order: string) =>
			this.db.prepare(`SELECT ${ENTRY} WHERE e.session = ? AND e.id ${sign} ? ORDER BY e.id ${order} LIMIT ?`).all(one.session, id, count);
		const rows = count ? [...beside("<", "DESC").reverse(), one, ...beside(">", "ASC")] : [one];
		return rows.map((row) => whole(row as never));
	}
}

const timeOf = (id: number) => Math.floor(id / 1000) * 1000;
const whole = (row: Omit<Entry, "kind"> & { kind: number }): Entry => ({
	...row, at: timeOf(row.id), kind: KINDS[row.kind], title: row.title ?? "", folder: row.folder ?? "",
});
