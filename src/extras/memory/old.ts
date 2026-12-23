/**
 * The memory of the Arbor before this one: `arbor/memory.db` in its data. It is only read. What it has of sessions whose chat is
 * still there isn't needed, as the chat itself was moved; the rest can be brought over when the user asks for it.
 */

import { existsSync } from "node:fs";
import { join } from "node:path";
import type { DatabaseSync } from "node:sqlite";
import type { Memo } from "../../api";
import { type Line, sqlite } from "./store";

const KINDS: Record<string, Memo["kind"]> = { user: "user", assistant: "answer", steps: "tool", network: "network" };
/** `project` is its name there. */
export interface Gone { id: string; title: string; folder: string; project: string; entries: number }
interface Row { id: number; kind: string; at: number; seq: number; text: string }

export class OldMemory {
	private constructor(private readonly folder: string, private readonly db: DatabaseSync) {}

	/** Null: there is none, or one of a kind that nobody knows. */
	static open(folder: string): OldMemory | null {
		const file = join(folder, "arbor", "memory.db");
		if (!existsSync(file)) return null;
		const { DatabaseSync } = sqlite();
		const db = new DatabaseSync(file, { readOnly: true });
		try {
			db.exec("PRAGMA busy_timeout = 300");
			if ((db.prepare("PRAGMA user_version").get() as { user_version: number }).user_version === 1) return new OldMemory(folder, db);
		} catch (error) {
			db.close();
			throw error;
		}
		db.close();
		return null;
	}

	/** The sessions that are gone: neither they nor the one they belonged to are `here`, or have a chat that could still be moved. */
	gone(here: (id: string) => boolean): Gone[] {
		const all = this.db.prepare(`
			SELECT e.id, coalesce(s.title, '') AS title, coalesce(s.folder, '') AS folder, coalesce(s.project, '') AS project, coalesce(s.root_id, e.id) AS root, e.entries
			FROM (SELECT session_id AS id, count(*) AS entries FROM entries GROUP BY session_id) e LEFT JOIN sessions s ON s.session_id = e.id`).all() as unknown as (Gone & { root: string })[];
		return all.filter(({ id, root }) => ![id, root].some((id) => here(id) || existsSync(join(this.folder, "sessions", id)))).map(({ root: _, ...gone }) => gone);
	}

	/** All of a session in order, so many at a time. Its number there is the entry's number in the chat: so nothing comes twice. */
	*lines(session: string, step: number): Generator<Line[]> {
		const next = this.db.prepare("SELECT id, kind, at, seq, text FROM entries WHERE session_id = ? AND (at, seq, id) > (?, ?, ?) ORDER BY at, seq, id LIMIT ?");
		for (let last = { at: -1, seq: -1, id: -1 }; ; ) {
			const rows = next.all(session, last.at, last.seq, last.id, step) as unknown as Row[];
			if (!rows.length) return;
			last = rows[rows.length - 1];
			yield rows.flatMap(({ id, kind, at, text }) => (KINDS[kind] ? [{ item: id, at, kind: KINDS[kind], text }] : []));
		}
	}

	close = () => this.db.close();
}
