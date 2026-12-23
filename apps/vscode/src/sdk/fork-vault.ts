/**
 * Fork: Arbor's vault. Secrets (API keys, tokens, passwords) in one SQLite file, each encrypted with AES-256-GCM under
 * a key kept in the operating system's keychain (VS Code's secret storage), and a log of every use: who (a connector's
 * action, or the user), from which session, and when.
 *
 * - The file alone is useless: without the key in this computer's keychain no secret can be read.
 * - The model never gets a secret's value: it sees the names (vault_list) and can ask the user to add one
 *   (vault_ask). A connector's action gets the value it asks for, and Arbor removes it from what comes back.
 * - A secret's name is bound to its value (the AES-GCM associated data), so a value moved to another name won't open.
 * - The key is never replaced over a vault it can't open: the vault says so and changes nothing.
 */
import { createCipheriv, createDecipheriv, randomBytes } from "node:crypto"
import * as fs from "node:fs"
import * as path from "node:path"
import { loadSqliteDb, type SqliteDb } from "@cline/shared/db"

export type SecretKind = "api_key" | "token" | "password" | "other"
export const SECRET_KINDS: readonly SecretKind[] = ["api_key", "token", "password", "other"]

export interface VaultEntry {
	name: string
	kind: SecretKind
	/** What it is for, in the user's words. */
	label: string
	addedMs: number
	changedMs: number
	lastUsedMs?: number
	uses: number
}

/** Who uses a secret: "user", or a connector's action ("weather.forecast"), and from which session. */
export interface VaultUse {
	who: string
	sessionId?: string
	reason?: string
}

export interface VaultLogRow {
	id: number
	at: number
	name: string
	action: "read" | "add" | "change" | "remove" | "missing"
	who: string
	sessionId?: string
	reason?: string
}

export class VaultLockedError extends Error {}

/** Names are what the user and the model call a secret: letters, digits and . _ - / (up to 120). */
export function checkSecretName(name: string): string {
	const trimmed = name.trim()
	if (!/^[A-Za-z0-9][A-Za-z0-9._/-]{0,119}$/.test(trimmed)) {
		throw new Error(
			`"${name}" is not a secret's name: use letters, digits and . _ - / (up to 120), starting with a letter or digit.`,
		)
	}
	return trimmed
}

const CHECK_NAME = "\u0000vault-check"
const CHECK_TEXT = "arbor-vault"
/** How many log rows are kept; the oldest go first. */
const MAX_LOG_ROWS = 20_000

interface Sealed {
	iv: string
	tag: string
	data: string
}

function seal(key: Buffer, name: string, value: string): Sealed {
	const iv = randomBytes(12)
	const cipher = createCipheriv("aes-256-gcm", key, iv)
	cipher.setAAD(Buffer.from(name, "utf8"))
	const data = Buffer.concat([cipher.update(value, "utf8"), cipher.final()])
	return { iv: iv.toString("base64"), tag: cipher.getAuthTag().toString("base64"), data: data.toString("base64") }
}

function open(key: Buffer, name: string, sealed: Sealed): string {
	const decipher = createDecipheriv("aes-256-gcm", key, Buffer.from(sealed.iv, "base64"))
	decipher.setAAD(Buffer.from(name, "utf8"))
	decipher.setAuthTag(Buffer.from(sealed.tag, "base64"))
	return Buffer.concat([decipher.update(Buffer.from(sealed.data, "base64")), decipher.final()]).toString("utf8")
}

export interface VaultOptions {
	file: string
	/** The 32-byte key, from the keychain; made there the first time (create: true). */
	key: (create: boolean) => Promise<Buffer | undefined>
	/** Called after each use or change, so a page showing the vault can refresh. */
	onChange?: () => void
	now?: () => number
}

export class Vault {
	private db?: SqliteDb
	private key?: Buffer

	constructor(private readonly options: VaultOptions) {}

	private now(): number {
		return this.options.now?.() ?? Date.now()
	}

	private database(): SqliteDb {
		if (!this.db) {
			fs.mkdirSync(path.dirname(this.options.file), { recursive: true })
			const db = loadSqliteDb(this.options.file)
			db.exec(`
				CREATE TABLE IF NOT EXISTS secrets (
					name TEXT PRIMARY KEY,
					kind TEXT NOT NULL,
					label TEXT NOT NULL DEFAULT '',
					iv TEXT NOT NULL,
					tag TEXT NOT NULL,
					data TEXT NOT NULL,
					added_ms INTEGER NOT NULL,
					changed_ms INTEGER NOT NULL
				);
				CREATE TABLE IF NOT EXISTS access_log (
					id INTEGER PRIMARY KEY AUTOINCREMENT,
					at INTEGER NOT NULL,
					name TEXT NOT NULL,
					action TEXT NOT NULL,
					who TEXT NOT NULL,
					session_id TEXT,
					reason TEXT
				);
				CREATE INDEX IF NOT EXISTS access_log_name ON access_log(name, at);
			`)
			this.db = db
		}
		return this.db
	}

	/** The key that opens this vault; a new vault gets a new key. */
	private async unlock(): Promise<Buffer> {
		if (this.key) {
			return this.key
		}
		const db = this.database()
		const check = db.prepare("SELECT iv, tag, data FROM secrets WHERE name = ?").get(CHECK_NAME) as Sealed | null
		const key = await this.options.key(!check)
		if (!key || key.length !== 32) {
			throw new VaultLockedError(
				check
					? "The vault's key is not in this computer's keychain, so its secrets can't be read. Nothing was changed."
					: "The keychain could not give the vault a key.",
			)
		}
		if (check) {
			try {
				if (open(key, CHECK_NAME, check) !== CHECK_TEXT) {
					throw new Error("mismatch")
				}
			} catch {
				throw new VaultLockedError(
					"The key in this computer's keychain doesn't open the vault (it was made with another key). Nothing was changed.",
				)
			}
		} else {
			const sealed = seal(key, CHECK_NAME, CHECK_TEXT)
			const at = this.now()
			db.prepare(
				"INSERT INTO secrets (name, kind, label, iv, tag, data, added_ms, changed_ms) VALUES (?, 'other', '', ?, ?, ?, ?, ?)",
			).run(CHECK_NAME, sealed.iv, sealed.tag, sealed.data, at, at)
		}
		this.key = key
		return key
	}

	private record(name: string, action: VaultLogRow["action"], use: VaultUse): void {
		const db = this.database()
		db.prepare("INSERT INTO access_log (at, name, action, who, session_id, reason) VALUES (?, ?, ?, ?, ?, ?)").run(
			this.now(),
			name,
			action,
			use.who.slice(0, 200),
			use.sessionId ?? null,
			use.reason?.slice(0, 500) ?? null,
		)
		const count = Number(db.prepare("SELECT count(*) AS n FROM access_log").get()?.n ?? 0)
		if (count > MAX_LOG_ROWS) {
			db.prepare("DELETE FROM access_log WHERE id IN (SELECT id FROM access_log ORDER BY id LIMIT ?)").run(
				count - MAX_LOG_ROWS,
			)
		}
		this.options.onChange?.()
	}

	/** Names and what they are for; never a value. */
	list(): VaultEntry[] {
		const rows = this.database()
			.prepare(
				`SELECT s.name, s.kind, s.label, s.added_ms, s.changed_ms,
					(SELECT max(at) FROM access_log a WHERE a.name = s.name AND a.action = 'read') AS last_used,
					(SELECT count(*) FROM access_log a WHERE a.name = s.name AND a.action = 'read') AS uses
				FROM secrets s WHERE s.name <> ? ORDER BY s.name`,
			)
			.all(CHECK_NAME)
		return rows.map((row) => ({
			name: String(row.name),
			kind: String(row.kind) as SecretKind,
			label: String(row.label ?? ""),
			addedMs: Number(row.added_ms),
			changedMs: Number(row.changed_ms),
			lastUsedMs: row.last_used == null ? undefined : Number(row.last_used),
			uses: Number(row.uses ?? 0),
		}))
	}

	has(name: string): boolean {
		return !!this.database().prepare("SELECT 1 AS x FROM secrets WHERE name = ?").get(checkSecretName(name))
	}

	/** A secret's value, logged; undefined when there is none (logged as missing). */
	async get(name: string, use: VaultUse): Promise<string | undefined> {
		const key = checkSecretName(name)
		const row = this.database().prepare("SELECT iv, tag, data FROM secrets WHERE name = ?").get(key) as Sealed | null
		if (!row) {
			this.record(key, "missing", use)
			return undefined
		}
		const value = open(await this.unlock(), key, row)
		this.record(key, "read", use)
		return value
	}

	/** Adds a secret or changes its value; the kind and label are kept when not given. */
	async put(name: string, value: string, use: VaultUse, meta: { kind?: SecretKind; label?: string } = {}): Promise<void> {
		const key = checkSecretName(name)
		if (!value) {
			throw new Error("A secret can't be empty.")
		}
		const sealed = seal(await this.unlock(), key, value)
		const db = this.database()
		const at = this.now()
		const existing = db.prepare("SELECT kind, label FROM secrets WHERE name = ?").get(key)
		const kind = meta.kind ?? (existing ? (String(existing.kind) as SecretKind) : "other")
		const label = (meta.label ?? (existing ? String(existing.label) : "")).slice(0, 300)
		if (existing) {
			db.prepare("UPDATE secrets SET kind = ?, label = ?, iv = ?, tag = ?, data = ?, changed_ms = ? WHERE name = ?").run(
				kind,
				label,
				sealed.iv,
				sealed.tag,
				sealed.data,
				at,
				key,
			)
		} else {
			db.prepare(
				"INSERT INTO secrets (name, kind, label, iv, tag, data, added_ms, changed_ms) VALUES (?, ?, ?, ?, ?, ?, ?, ?)",
			).run(key, kind, label, sealed.iv, sealed.tag, sealed.data, at, at)
		}
		this.record(key, existing ? "change" : "add", use)
	}

	/** Adds a new secret; one that is there already is never overwritten. Returns its name. */
	async add(name: string, value: string, use: VaultUse, meta: { kind?: SecretKind; label?: string } = {}): Promise<string> {
		const key = checkSecretName(name)
		if (this.has(key)) {
			throw new Error(`"${key}" is already in the vault.`)
		}
		await this.put(key, value, use, { kind: meta.kind, label: meta.label })
		return key
	}

	/** Changes a secret's name, kind, label or value; what isn't given stays. Returns its name. */
	async edit(
		name: string,
		change: { name?: string; kind?: SecretKind; label?: string; value?: string },
		use: VaultUse,
	): Promise<string> {
		const from = checkSecretName(name)
		const to = checkSecretName(change.name ?? from)
		const key = await this.unlock()
		const db = this.database()
		const row = db.prepare("SELECT kind, label, iv, tag, data FROM secrets WHERE name = ?").get(from)
		if (!row) {
			throw new Error(`"${from}" is no longer in the vault.`)
		}
		if (to !== from && this.has(to)) {
			throw new Error(`"${to}" is already in the vault.`)
		}
		let sealed = row as unknown as Sealed
		if (change.value || to !== from) {
			// The name is part of what is sealed, so a rename seals the value again.
			sealed = seal(key, to, change.value || open(key, from, sealed))
		}
		db.prepare(
			"UPDATE secrets SET name = ?, kind = ?, label = ?, iv = ?, tag = ?, data = ?, changed_ms = ? WHERE name = ?",
		).run(
			to,
			change.kind ?? String(row.kind),
			(change.label ?? String(row.label)).slice(0, 300),
			sealed.iv,
			sealed.tag,
			sealed.data,
			this.now(),
			from,
		)
		if (to !== from) {
			// Its log goes with it, so "last used" and "who used it" stay right.
			db.prepare("UPDATE access_log SET name = ? WHERE name = ?").run(to, from)
			this.record(from, "change", { ...use, reason: `renamed to ${to}` })
		}
		this.record(to, "change", to === from ? use : { ...use, reason: `renamed from ${from}` })
		return to
	}

	/** Takes a secret out of the vault (the user's choice; its log stays). */
	remove(name: string, use: VaultUse): boolean {
		const key = checkSecretName(name)
		const removed = Number(this.database().prepare("DELETE FROM secrets WHERE name = ?").run(key).changes ?? 0) > 0
		if (removed) {
			this.record(key, "remove", use)
		}
		return removed
	}

	/** The newest uses, of one secret or all. */
	log(limit = 200, name?: string): VaultLogRow[] {
		const rows = name
			? this.database()
					.prepare("SELECT * FROM access_log WHERE name = ? ORDER BY id DESC LIMIT ?")
					.all(checkSecretName(name), limit)
			: this.database().prepare("SELECT * FROM access_log ORDER BY id DESC LIMIT ?").all(limit)
		return rows.map((row) => ({
			id: Number(row.id),
			at: Number(row.at),
			name: String(row.name),
			action: String(row.action) as VaultLogRow["action"],
			who: String(row.who),
			sessionId: row.session_id == null ? undefined : String(row.session_id),
			reason: row.reason == null ? undefined : String(row.reason),
		}))
	}

	close(): void {
		this.db?.close?.()
		this.db = undefined
		this.key = undefined
	}
}
