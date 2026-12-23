/**
 * The memory of the Arbor before this one: `arbor/memory.db` in its data. It is only read. What it has of sessions whose chat is
 * still there isn't needed, as the chat itself was moved; the rest can be brought over when the user asks for it.
 */

import { existsSync, readdirSync, statSync } from "node:fs";
import { copyFile, mkdir } from "node:fs/promises";
import { join } from "node:path";
import type { DatabaseSync } from "node:sqlite";
import { pathToFileURL } from "node:url";
import type { Memo } from "../../api";
import { remove } from "../place";
import { type Line, sqlite } from "./store";

const KINDS: Record<string, Memo["kind"]> = { user: "user", assistant: "answer", steps: "tool", network: "network" };
const WRITTEN = "another program is writing to it. Try again in a moment.";
/** `project` is its name there. */
export interface Gone { id: string; title: string; folder: string; project: string; entries: number }
interface Row { id: number; kind: string; at: number; seq: number; text: string }

const stateOf = (file: string) => (({ size, mtimeMs }) => `${size} ${mtimeMs}`)(statSync(file));

/** A copy, with what the database puts beside it. */
const drop = (copy: string) => ["", "-wal", "-shm"].forEach((end) => remove(copy + end));

/** Null: it is of a kind that nobody knows. */
function read(path: string): DatabaseSync | null {
	const db = new (sqlite().DatabaseSync)(path, { readOnly: true });
	try {
		if ((db.prepare("PRAGMA user_version").get() as { user_version: number }).user_version === 1) return db;
	} catch (error) {
		db.close();
		throw error;
	}
	db.close();
	return null;
}

export class OldMemory {
	private readonly state: string;

	/** `copy`: what is read in place of the file. */
	private constructor(private readonly folder: string, private readonly file: string, private readonly db: DatabaseSync, readonly copy = "") {
		this.state = stateOf(file);
	}

	/** Null: there is none. Its folder may be another program's: SQLite is kept from leaving files there. `own`: the folder for a copy. */
	static async open(folder: string, own: string): Promise<OldMemory | null> {
		const file = join(folder, "arbor", "memory.db"), late = `${file}-wal`;
		for (const name of existsSync(own) ? readdirSync(own) : []) if (/^old\.\d+\.db$/.test(name)) drop(join(own, name));
		if (!existsSync(file)) return null;
		if (!statSync(late, { throwIfNoEntry: false })?.size) {
			try {
				const db = read(`${pathToFileURL(file).href}?immutable=1`);
				return db && new OldMemory(folder, file, db);
			} catch {
				// A Node that doesn't know this way.
			}
		}
		// What was written last isn't in the file itself yet.
		const copy = join(own, `old.${process.pid}.db`), before = stateOf(file);
		try {
			await mkdir(own, { recursive: true });
			await copyFile(file, copy);
			if (existsSync(late)) await copyFile(late, `${copy}-wal`);
			if (stateOf(file) !== before) throw new Error(WRITTEN);
			const db = read(copy);
			if (db) return new OldMemory(folder, file, db, copy);
		} catch (error) {
			drop(copy);
			throw error;
		}
		drop(copy);
		return null;
	}

	/** Without a copy, what was just read counts only if nobody wrote meanwhile. */
	private sure<T>(found: T): T {
		if (!this.copy && stateOf(this.file) !== this.state) throw new Error(WRITTEN);
		return found;
	}

	/** The sessions that are gone: neither they nor the one they belonged to are `here`, or have a chat that could still be moved. */
	gone(here: (id: string) => boolean): Gone[] {
		const all = this.db.prepare(`
			SELECT e.id, coalesce(s.title, '') AS title, coalesce(s.folder, '') AS folder, coalesce(s.project, '') AS project, coalesce(s.root_id, e.id) AS root, e.entries
			FROM (SELECT session_id AS id, count(*) AS entries FROM entries GROUP BY session_id) e LEFT JOIN sessions s ON s.session_id = e.id`).all() as unknown as (Gone & { root: string })[];
		return this.sure(all).filter(({ id, root }) => ![id, root].some((id) => here(id) || existsSync(join(this.folder, "sessions", id)))).map(({ root: _, ...gone }) => gone);
	}

	/** All of a session in order, so many at a time. Its number there is the entry's number in the chat: so nothing comes twice. */
	*lines(session: string, step: number): Generator<Line[]> {
		const next = this.db.prepare("SELECT id, kind, at, seq, text FROM entries WHERE session_id = ? AND (at, seq, id) > (?, ?, ?) ORDER BY at, seq, id LIMIT ?");
		for (let last = { at: -1, seq: -1, id: -1 }; ; ) {
			const rows = this.sure(next.all(session, last.at, last.seq, last.id, step) as unknown as Row[]);
			if (!rows.length) return;
			last = rows[rows.length - 1];
			yield rows.flatMap(({ id, kind, at, text }) => (KINDS[kind] ? [{ item: id, at, kind: KINDS[kind], text }] : []));
		}
	}

	close(): void {
		this.db.close();
		if (this.copy) drop(this.copy);
	}
}
