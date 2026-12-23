// Fork: session memory. One local SQLite file holds a line for every turn of every Arbor session (what the user said,
// the tool steps, the answer) and the browser's requests, with an FTS5 trigram index over them: every word must
// match, parts of words too, in any language, newest first. It is a copy: the sessions' own files are the record, so
// deleting the file only costs a rebuild (the browser's requests, kept nowhere else, are lost then).
//
// SQLite comes from the runtime (node:sqlite in VS Code, bun:sqlite under bun test) through Cline's own loader, as
// core's session search does; better-sqlite3 is a native module the .vsix doesn't ship.
import * as fs from "node:fs"
import { loadSqliteDb, type SqliteDb } from "@cline/shared/db"
import { clip, type MemoryKind, type MemoryLine } from "./fork-memory-extract"

/** Raised when what is stored or how changes: the file is then built again from the sessions. */
const SCHEMA_VERSION = 1
/** Searches look at this many candidate rows at most, newest first. */
const MAX_SCANNED = 50_000
/** Rows a search reads at a time: more each time, as every read looks the words up again. */
const PAGE = 400
const MAX_PAGE = 6_400
const SNIPPET = 220
/** The newest browser requests kept; older ones are dropped. */
export const MAX_NETWORK_ROWS = 20_000

export interface MemorySession {
	sessionId: string
	/** The root task for a subagent's or teammate's own messages. */
	rootId?: string
	title: string
	folder?: string
	project?: string
	startedMs?: number
}

export interface BrowserRequestEntry {
	method: string
	url: string
	status?: number
	statusText?: string
	type: string
	ms?: number
	size?: number
	failure?: string
	/** When it was made: ms since 1970, or an ISO date. */
	at: number | string
}

export interface SearchInput {
	query: string
	/** Part of the project's name or of the working folder. */
	project?: string
	/** Only the last this many days. */
	days?: number
	kind?: MemoryKind
	/** A session id (or the start of one). */
	session?: string
	limit?: number
	/** Leave this session out (the one searching). */
	excludeSession?: string
	/** Exactly this project, or this folder for sessions without one (as places() names them). */
	place?: string
	/** Go on from an earlier result's `next`. */
	after?: MemoryCursor
}

/** Where a page of a list ended. */
export interface MemoryCursor {
	at: number
	id: number
}

export interface SearchHit {
	id: number
	at: number
	kind: MemoryKind
	sessionId: string
	title: string
	folder: string
	project: string
	snippet: string
}

export interface SearchResult {
	hits: SearchHit[]
	more: boolean
	/** Candidates were cut at MAX_SCANNED: narrow the search to see older ones. */
	truncated: boolean
	/** Where to go on from, when there is more or the search was cut. */
	next?: MemoryCursor
}

export interface MemoryEntry {
	id: number
	at: number
	kind: MemoryKind
	sessionId: string
	title: string
	folder: string
	project: string
	text: string
}

/** One remembered session, for the memory's tab. */
export interface SessionRow {
	sessionId: string
	/** The task it belongs to; its own id unless it is a subagent's or teammate's. */
	rootId: string
	title: string
	folder: string
	project: string
	startedMs: number
	/** Its newest entry. */
	lastMs: number
	entries: number
}

/** What a reader of the memory can call: nothing that changes it. */
export type MemoryReader = Pick<
	MemoryStore,
	"stats" | "search" | "read" | "around" | "rootOf" | "places" | "sessions" | "session" | "entriesOf" | "close"
>

const SCHEMA = [
	`CREATE TABLE IF NOT EXISTS files (
		path TEXT PRIMARY KEY,
		session_id TEXT NOT NULL,
		root_id TEXT NOT NULL,
		revision TEXT NOT NULL
	)`,
	`CREATE TABLE IF NOT EXISTS sessions (
		session_id TEXT PRIMARY KEY,
		root_id TEXT NOT NULL,
		title TEXT NOT NULL DEFAULT '',
		folder TEXT NOT NULL DEFAULT '',
		project TEXT NOT NULL DEFAULT '',
		started_ms INTEGER NOT NULL DEFAULT 0
	)`,
	`CREATE TABLE IF NOT EXISTS entries (
		id INTEGER PRIMARY KEY,
		key TEXT UNIQUE,
		session_id TEXT NOT NULL,
		seq INTEGER NOT NULL DEFAULT 0,
		kind TEXT NOT NULL,
		at INTEGER NOT NULL,
		text TEXT NOT NULL
	)`,
	"CREATE INDEX IF NOT EXISTS entries_at ON entries(at DESC, id DESC)",
	"CREATE INDEX IF NOT EXISTS entries_session ON entries(session_id, at, seq)",
	`CREATE TABLE IF NOT EXISTS network (
		entry_id INTEGER PRIMARY KEY,
		session_id TEXT NOT NULL,
		at INTEGER NOT NULL,
		method TEXT NOT NULL,
		url TEXT NOT NULL,
		status INTEGER,
		status_text TEXT,
		type TEXT NOT NULL,
		ms REAL,
		size INTEGER,
		failure TEXT
	)`,
	`CREATE VIRTUAL TABLE IF NOT EXISTS entries_fts USING fts5(
		text, content='entries', content_rowid='id', detail=none, tokenize='trigram'
	)`,
	`CREATE TRIGGER IF NOT EXISTS entries_ai AFTER INSERT ON entries BEGIN
		INSERT INTO entries_fts(rowid, text) VALUES (new.id, new.text);
	END`,
	`CREATE TRIGGER IF NOT EXISTS entries_ad AFTER DELETE ON entries BEGIN
		INSERT INTO entries_fts(entries_fts, rowid, text) VALUES ('delete', old.id, old.text);
	END`,
	`CREATE TRIGGER IF NOT EXISTS entries_au AFTER UPDATE OF text ON entries BEGIN
		INSERT INTO entries_fts(entries_fts, rowid, text) VALUES ('delete', old.id, old.text);
		INSERT INTO entries_fts(rowid, text) VALUES (new.id, new.text);
	END`,
]

const KIND_ORDER: Record<string, number> = { user: 0, steps: 1, assistant: 2 }

function terms(query: string): string[] {
	return [...new Set(query.toLowerCase().split(/\s+/u).filter(Boolean))]
}

/** The FTS5 query: every three-letter piece of every word of three letters or more. "" when there is none. */
function trigramQuery(words: string[]): string {
	const grams = new Set<string>()
	for (const word of words) {
		const chars = Array.from(word)
		for (let i = 0; i + 3 <= chars.length; i++) {
			grams.add(chars.slice(i, i + 3).join(""))
		}
	}
	return [...grams].map((g) => `"${g.replaceAll('"', '""')}"`).join(" AND ")
}

function likePattern(word: string): string {
	return `%${word.replace(/[\\%_]/g, (c) => `\\${c}`)}%`
}

export function snippetOf(text: string, word: string | undefined): string {
	const flat = text.replace(/\s+/g, " ").trim()
	const at = word ? flat.toLowerCase().indexOf(word) : -1
	if (at < 0) {
		return clip(flat, SNIPPET)
	}
	const start = Math.max(0, at - Math.floor(SNIPPET / 3))
	const cut = flat.slice(start, start + SNIPPET)
	return `${start > 0 ? "…" : ""}${cut}${start + SNIPPET < flat.length ? "…" : ""}`
}

function toMs(at: number | string): number {
	const ms = typeof at === "number" ? at : Date.parse(at)
	return Number.isFinite(ms) ? ms : Date.now()
}

function formatSize(size: number): string {
	return size >= 1024 * 1024
		? `${(size / 1024 / 1024).toFixed(1)} MB`
		: size >= 1024
			? `${(size / 1024).toFixed(1)} KB`
			: `${size} B`
}

/** The searchable line of one browser request. */
export function networkLine(entry: BrowserRequestEntry): string {
	const parts = [String(entry.method || "GET").toUpperCase(), String(entry.url ?? "")]
	if (entry.status !== undefined) {
		parts.push(`${entry.status}${entry.statusText ? ` ${entry.statusText}` : ""}`)
	}
	parts.push(String(entry.type || "other"))
	if (typeof entry.ms === "number") {
		parts.push(`${Math.round(entry.ms)} ms`)
	}
	if (typeof entry.size === "number") {
		parts.push(formatSize(entry.size))
	}
	if (entry.failure) {
		parts.push(`failed: ${entry.failure}`)
	}
	return parts.join(" ")
}

/** A session's project, or its folder when it has none. */
const PLACE = "coalesce(nullif(s.project, ''), s.folder)"

const SESSION_ROWS = `SELECT s.session_id, s.root_id, s.title, s.folder, s.project, s.started_ms,
	coalesce((SELECT max(e.at) FROM entries e WHERE e.session_id = s.session_id), s.started_ms) AS last_ms
	FROM sessions s`

export class MemoryStore {
	private readonly db: SqliteDb

	constructor(
		readonly file: string,
		readOnlyDb?: SqliteDb,
	) {
		this.db = readOnlyDb ?? MemoryStore.open(file)
	}

	/**
	 * The memory opened only to look at it, beside the sessions that use it: nothing is created, upgraded, repaired or
	 * written, and a session's writes don't wait for it. undefined when there is no memory yet, or it is another
	 * version's (the next session builds it again).
	 */
	static openToRead(file: string): MemoryReader | undefined {
		if (!fs.existsSync(file)) {
			return undefined
		}
		const db = loadSqliteDb(file, { readOnly: true })
		try {
			db.exec("PRAGMA busy_timeout = 1000")
			const version = Number(db.prepare("PRAGMA user_version").get()?.user_version ?? 0)
			if (version === SCHEMA_VERSION) {
				return new MemoryStore(file, db)
			}
		} catch (error) {
			db.close?.()
			throw error
		}
		db.close?.()
		return undefined
	}

	private static open(file: string): SqliteDb {
		let db = loadSqliteDb(file)
		try {
			MemoryStore.prepareSchema(db)
		} catch (error) {
			// A damaged file: it is only a copy, so start it again.
			try {
				db.close?.()
			} catch {}
			if (!/locked|busy/i.test(String(error))) {
				for (const end of ["", "-wal", "-shm"]) {
					fs.rmSync(file + end, { force: true })
				}
				db = loadSqliteDb(file)
				MemoryStore.prepareSchema(db)
			} else {
				throw error
			}
		}
		return db
	}

	private static prepareSchema(db: SqliteDb): void {
		db.exec("PRAGMA busy_timeout = 5000")
		db.exec("PRAGMA journal_mode = WAL")
		db.exec("PRAGMA synchronous = NORMAL")
		const version = Number(db.prepare("PRAGMA user_version").get()?.user_version ?? 0)
		if (version !== SCHEMA_VERSION) {
			db.exec("BEGIN IMMEDIATE")
			try {
				const again = Number(db.prepare("PRAGMA user_version").get()?.user_version ?? 0)
				if (again !== SCHEMA_VERSION) {
					for (const name of ["entries_fts", "entries", "network", "sessions", "files"]) {
						db.exec(`DROP TABLE IF EXISTS ${name}`)
					}
					for (const statement of SCHEMA) {
						db.exec(statement)
					}
					db.exec(`PRAGMA user_version = ${SCHEMA_VERSION}`)
				}
				db.exec("COMMIT")
			} catch (error) {
				db.exec("ROLLBACK")
				throw error
			}
		}
	}

	close(): void {
		this.db.close?.()
	}

	private transaction<T>(work: () => T): T {
		this.db.exec("BEGIN IMMEDIATE")
		try {
			const result = work()
			this.db.exec("COMMIT")
			return result
		} catch (error) {
			this.db.exec("ROLLBACK")
			throw error
		}
	}

	// ---- What is indexed ----

	/** The revision a messages file was indexed at ("" when never). */
	fileRevision(path: string): string {
		return String(this.db.prepare("SELECT revision FROM files WHERE path = ?").get(path)?.revision ?? "")
	}

	/** The task a subagent's or teammate's session belongs to, when it was indexed before. */
	rootOf(sessionId: string): string | undefined {
		const row = this.db.prepare("SELECT root_id FROM sessions WHERE session_id = ?").get(sessionId)
		return row ? String(row.root_id) : undefined
	}

	/** Every indexed messages file with its root session. */
	indexedFiles(): Array<{ path: string; rootId: string }> {
		return this.db
			.prepare("SELECT path, root_id FROM files")
			.all()
			.map((row) => ({ path: String(row.path), rootId: String(row.root_id) }))
	}

	/**
	 * Stores a messages file's lines: new ones are added, changed ones replaced. Lines of turns that are gone from the
	 * file (a restored checkpoint, an edited message) stay: the memory keeps what was said.
	 */
	indexFile(path: string, revision: string, session: MemorySession, lines: readonly MemoryLine[]): number {
		const upsert = this.db.prepare(
			`INSERT INTO entries (key, session_id, seq, kind, at, text) VALUES (?, ?, ?, ?, ?, ?)
			ON CONFLICT(key) DO UPDATE SET seq = excluded.seq, at = excluded.at, text = excluded.text
			WHERE entries.text <> excluded.text OR entries.at <> excluded.at`,
		)
		return this.transaction(() => {
			this.saveSession(session)
			let changed = 0
			for (const line of lines) {
				const seq = line.turn * 4 + (KIND_ORDER[line.kind] ?? 3)
				const result = upsert.run(
					`${session.sessionId}:${line.key}`,
					session.sessionId,
					seq,
					line.kind,
					line.at,
					line.text,
				)
				changed += Number(result.changes ?? 0)
			}
			this.db
				.prepare(
					`INSERT INTO files (path, session_id, root_id, revision) VALUES (?, ?, ?, ?)
					ON CONFLICT(path) DO UPDATE SET session_id = excluded.session_id, root_id = excluded.root_id,
						revision = excluded.revision`,
				)
				.run(path, session.sessionId, session.rootId ?? session.sessionId, revision)
			return changed
		})
	}

	private saveSession(session: MemorySession): void {
		this.db
			.prepare(
				`INSERT INTO sessions (session_id, root_id, title, folder, project, started_ms) VALUES (?, ?, ?, ?, ?, ?)
				ON CONFLICT(session_id) DO UPDATE SET root_id = excluded.root_id, title = excluded.title,
					folder = excluded.folder, project = excluded.project, started_ms = excluded.started_ms`,
			)
			.run(
				session.sessionId,
				session.rootId ?? session.sessionId,
				session.title,
				session.folder ?? "",
				session.project ?? "",
				session.startedMs ?? 0,
			)
	}

	/** Forgets a deleted task: its messages, its subagents' and its browser requests. */
	forgetRoot(rootId: string): void {
		this.transaction(() => {
			const ids = this.db
				.prepare("SELECT session_id FROM sessions WHERE root_id = ?")
				.all(rootId)
				.map((row) => String(row.session_id))
			for (const id of new Set([rootId, ...ids])) {
				this.db.prepare("DELETE FROM entries WHERE session_id = ?").run(id)
				this.db.prepare("DELETE FROM network WHERE session_id = ?").run(id)
				this.db.prepare("DELETE FROM sessions WHERE session_id = ?").run(id)
			}
			this.db.prepare("DELETE FROM files WHERE root_id = ?").run(rootId)
		})
	}

	/** Stores browser requests made in a session; the oldest go once there are more than MAX_NETWORK_ROWS. */
	addNetwork(sessionId: string, entries: readonly BrowserRequestEntry[]): number {
		if (entries.length === 0) {
			return 0
		}
		const insertEntry = this.db.prepare(
			"INSERT INTO entries (session_id, seq, kind, at, text) VALUES (?, 0, 'network', ?, ?)",
		)
		const insertNetwork = this.db.prepare(
			`INSERT INTO network (entry_id, session_id, at, method, url, status, status_text, type, ms, size, failure)
			VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
		)
		return this.transaction(() => {
			for (const entry of entries) {
				const at = toMs(entry.at)
				const id = Number(insertEntry.run(sessionId, at, clip(networkLine(entry), 4_000)).lastInsertRowid)
				insertNetwork.run(
					id,
					sessionId,
					at,
					String(entry.method || "GET").toUpperCase(),
					String(entry.url ?? ""),
					typeof entry.status === "number" ? entry.status : null,
					entry.statusText ?? null,
					String(entry.type || "other"),
					typeof entry.ms === "number" ? entry.ms : null,
					typeof entry.size === "number" ? entry.size : null,
					entry.failure ?? null,
				)
			}
			const count = Number(this.db.prepare("SELECT count(*) AS n FROM network").get()?.n ?? 0)
			if (count > MAX_NETWORK_ROWS) {
				const old = this.db
					.prepare("SELECT entry_id FROM network ORDER BY at ASC, entry_id ASC LIMIT ?")
					.all(count - MAX_NETWORK_ROWS)
				for (const row of old) {
					this.db.prepare("DELETE FROM entries WHERE id = ?").run(row.entry_id)
					this.db.prepare("DELETE FROM network WHERE entry_id = ?").run(row.entry_id)
				}
			}
			return entries.length
		})
	}

	// ---- Reading ----

	stats(): { entries: number; sessions: number; network: number } {
		const n = (sql: string) => Number(this.db.prepare(sql).get()?.n ?? 0)
		return {
			entries: n("SELECT count(*) AS n FROM entries"),
			sessions: n("SELECT count(*) AS n FROM sessions"),
			network: n("SELECT count(*) AS n FROM network"),
		}
	}

	/** Entries whose text holds every word of the query (case-insensitive, parts of words too), newest first. */
	search(input: SearchInput, now = Date.now()): SearchResult {
		const words = terms(input.query ?? "")
		if (words.length === 0) {
			throw new Error("The query is empty: give one or more words to look for.")
		}
		const limit = Math.max(1, Math.min(Math.trunc(input.limit ?? 10), 50))
		const long = words.filter((w) => Array.from(w).length >= 3)
		const match = trigramQuery(long)
		const where: string[] = []
		const params: unknown[] = []
		if (match) {
			where.push("e.id IN (SELECT rowid FROM entries_fts WHERE entries_fts MATCH ?)")
			params.push(match)
		} else {
			// Every word is under three letters: no trigram to look up, so a plain scan (newest first, bounded).
			for (const word of words) {
				where.push("e.text LIKE ? ESCAPE '\\'")
				params.push(likePattern(word))
			}
		}
		if (input.kind) {
			where.push("e.kind = ?")
			params.push(input.kind)
		}
		if (input.days && input.days > 0) {
			where.push("e.at >= ?")
			params.push(now - input.days * 86_400_000)
		}
		if (input.session?.trim()) {
			where.push("(e.session_id = ? OR e.session_id LIKE ? ESCAPE '\\' OR s.root_id = ?)")
			const session = input.session.trim()
			params.push(session, `${session.replace(/[\\%_]/g, (c) => `\\${c}`)}%`, session)
		}
		if (input.project?.trim()) {
			const pattern = likePattern(input.project.trim().toLowerCase())
			where.push("(lower(s.project) LIKE ? ESCAPE '\\' OR lower(s.folder) LIKE ? ESCAPE '\\')")
			params.push(pattern, pattern)
		}
		if (input.excludeSession) {
			where.push("e.session_id <> ? AND coalesce(s.root_id, '') <> ?")
			params.push(input.excludeSession, input.excludeSession)
		}
		if (input.place) {
			where.push(`${PLACE} = ?`)
			params.push(input.place)
		}
		const sql = `SELECT e.id, e.session_id, e.kind, e.at, e.text,
				coalesce(s.title, '') AS title, coalesce(s.folder, '') AS folder, coalesce(s.project, '') AS project
			FROM entries e LEFT JOIN sessions s ON s.session_id = e.session_id
			WHERE ${where.join(" AND ")} AND (e.at < ? OR (e.at = ? AND e.id < ?))
			ORDER BY e.at DESC, e.id DESC LIMIT ?`
		const statement = this.db.prepare(sql)
		const hits: SearchHit[] = []
		let cursorAt = input.after?.at ?? Number.MAX_SAFE_INTEGER
		let cursorId = input.after?.id ?? Number.MAX_SAFE_INTEGER
		let page = PAGE
		let scanned = 0
		let more = false
		let truncated = false
		for (;;) {
			const rows = statement.all(...params, cursorAt, cursorAt, cursorId, page)
			for (const row of rows) {
				const text = String(row.text)
				const low = text.toLowerCase()
				if (words.every((w) => low.includes(w))) {
					if (hits.length >= limit) {
						more = true
						break
					}
					hits.push({
						id: Number(row.id),
						at: Number(row.at),
						kind: String(row.kind) as MemoryKind,
						sessionId: String(row.session_id),
						title: String(row.title),
						folder: String(row.folder),
						project: String(row.project),
						snippet: snippetOf(text, long[0] ?? words[0]),
					})
				}
			}
			scanned += rows.length
			if (more || rows.length < page) {
				break
			}
			const last = rows[rows.length - 1]
			cursorAt = Number(last.at)
			cursorId = Number(last.id)
			page = Math.min(page * 4, MAX_PAGE)
			if (scanned >= MAX_SCANNED) {
				truncated = true
				break
			}
		}
		const oldest = hits[hits.length - 1]
		const next = truncated ? { at: cursorAt, id: cursorId } : more ? { at: oldest.at, id: oldest.id } : undefined
		return { hits, more, truncated, next }
	}

	/** The projects of the remembered sessions, and the folders of those without one, most sessions first. */
	places(): Array<{ place: string; sessions: number }> {
		return this.db
			.prepare(
				`SELECT ${PLACE} AS place, count(*) AS n FROM sessions s WHERE ${PLACE} <> '' GROUP BY 1 ORDER BY n DESC, place`,
			)
			.all()
			.map((row) => ({ place: String(row.place), sessions: Number(row.n) }))
	}

	/** Remembered sessions, the one with the newest entry first; `after` is the last row of the page before. */
	sessions(input: { place?: string; after?: { lastMs: number; sessionId: string }; limit: number }): SessionRow[] {
		const where: string[] = []
		const params: unknown[] = []
		if (input.place) {
			where.push(`${PLACE} = ?`)
			params.push(input.place)
		}
		const inPlace = where.length > 0 ? `WHERE ${where.join(" AND ")}` : ""
		const from = input.after ? "WHERE last_ms < ? OR (last_ms = ? AND session_id < ?)" : ""
		if (input.after) {
			params.push(input.after.lastMs, input.after.lastMs, input.after.sessionId)
		}
		return this.db
			.prepare(`SELECT * FROM (${SESSION_ROWS} ${inPlace}) ${from} ORDER BY last_ms DESC, session_id DESC LIMIT ?`)
			.all(...params, input.limit)
			.map((row) => this.toSessionRow(row))
	}

	/** One remembered session, or undefined. */
	session(sessionId: string): SessionRow | undefined {
		const row = this.db.prepare(`${SESSION_ROWS} WHERE s.session_id = ?`).get(sessionId)
		return row ? this.toSessionRow(row) : undefined
	}

	private toSessionRow(row: Record<string, unknown>): SessionRow {
		const sessionId = String(row.session_id)
		const count = this.db.prepare("SELECT count(*) AS n FROM entries WHERE session_id = ?").get(sessionId)
		return {
			sessionId,
			rootId: String(row.root_id),
			title: String(row.title),
			folder: String(row.folder),
			project: String(row.project),
			startedMs: Number(row.started_ms),
			lastMs: Number(row.last_ms),
			entries: Number(count?.n ?? 0),
		}
	}

	/** A session's entries from its start, after the entry with the id `after`. */
	entriesOf(sessionId: string, input: { kind?: MemoryKind; after?: number; limit: number }): MemoryEntry[] {
		const where = ["e.session_id = ?"]
		const params: unknown[] = [sessionId]
		if (input.kind) {
			where.push("e.kind = ?")
			params.push(input.kind)
		}
		if (input.after) {
			where.push("(e.at, e.seq, e.id) > (SELECT a.at, a.seq, a.id FROM entries a WHERE a.id = ?)")
			params.push(input.after)
		}
		return this.db
			.prepare(
				`SELECT e.id, e.session_id, e.kind, e.at, e.text, coalesce(s.title, '') AS title,
					coalesce(s.folder, '') AS folder, coalesce(s.project, '') AS project
				FROM entries e LEFT JOIN sessions s ON s.session_id = e.session_id
				WHERE ${where.join(" AND ")} ORDER BY e.at, e.seq, e.id LIMIT ?`,
			)
			.all(...params, input.limit)
			.map((r) => this.toEntry(r))
	}

	/** One entry whole, or undefined. */
	read(id: number): MemoryEntry | undefined {
		const row = this.db
			.prepare(
				`SELECT e.id, e.session_id, e.kind, e.at, e.text, coalesce(s.title, '') AS title,
					coalesce(s.folder, '') AS folder, coalesce(s.project, '') AS project
				FROM entries e LEFT JOIN sessions s ON s.session_id = e.session_id WHERE e.id = ?`,
			)
			.get(id)
		return row ? this.toEntry(row) : undefined
	}

	/** The entries just before and after one in its session, in order, itself included. */
	around(id: number, count: number): MemoryEntry[] {
		const self = this.db.prepare("SELECT session_id, at, seq FROM entries WHERE id = ?").get(id)
		if (!self) {
			return []
		}
		const columns = `e.id, e.session_id, e.kind, e.at, e.text, coalesce(s.title, '') AS title,
			coalesce(s.folder, '') AS folder, coalesce(s.project, '') AS project
			FROM entries e LEFT JOIN sessions s ON s.session_id = e.session_id`
		const before = this.db
			.prepare(
				`SELECT ${columns} WHERE e.session_id = ? AND (e.at < ? OR (e.at = ? AND (e.seq < ? OR (e.seq = ? AND e.id < ?))))
				ORDER BY e.at DESC, e.seq DESC, e.id DESC LIMIT ?`,
			)
			.all(self.session_id, self.at, self.at, self.seq, self.seq, id, count)
			.reverse()
		const after = this.db
			.prepare(
				`SELECT ${columns} WHERE e.session_id = ? AND (e.at > ? OR (e.at = ? AND (e.seq > ? OR (e.seq = ? AND e.id > ?))))
				ORDER BY e.at ASC, e.seq ASC, e.id ASC LIMIT ?`,
			)
			.all(self.session_id, self.at, self.at, self.seq, self.seq, id, count)
		const middle = this.read(id)
		return [...before.map((r) => this.toEntry(r)), ...(middle ? [middle] : []), ...after.map((r) => this.toEntry(r))]
	}

	/** The newest user and assistant lines of other sessions, for a new session's start view. */
	newest(count: number, options: { folder?: string; excludeSession?: string } = {}): MemoryEntry[] {
		if (count <= 0) {
			return []
		}
		const where = ["e.kind IN ('user', 'assistant')"]
		const params: unknown[] = []
		if (options.folder) {
			where.push("lower(s.folder) = ?")
			params.push(options.folder.toLowerCase())
		}
		if (options.excludeSession) {
			where.push("e.session_id <> ? AND coalesce(s.root_id, '') <> ?")
			params.push(options.excludeSession, options.excludeSession)
		}
		return this.db
			.prepare(
				`SELECT e.id, e.session_id, e.kind, e.at, e.text, coalesce(s.title, '') AS title,
					coalesce(s.folder, '') AS folder, coalesce(s.project, '') AS project
				FROM entries e LEFT JOIN sessions s ON s.session_id = e.session_id
				WHERE ${where.join(" AND ")} ORDER BY e.at DESC, e.id DESC LIMIT ?`,
			)
			.all(...params, count)
			.map((r) => this.toEntry(r))
			.reverse()
	}

	private toEntry(row: Record<string, unknown>): MemoryEntry {
		return {
			id: Number(row.id),
			at: Number(row.at),
			kind: String(row.kind) as MemoryKind,
			sessionId: String(row.session_id),
			title: String(row.title ?? ""),
			folder: String(row.folder ?? ""),
			project: String(row.project ?? ""),
			text: String(row.text),
		}
	}
}
