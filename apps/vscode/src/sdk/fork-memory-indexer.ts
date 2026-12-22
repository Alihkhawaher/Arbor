// Fork: session memory. Fills the store from the sessions Cline keeps on disk: `<sessions>/<id>/<id>.json` (the
// manifest: title, folder, start) and `<id>.messages.json` beside it, with a `<agent id>.messages.json` for each of its
// subagents and teammates. The backfill reads them all in the background, newest first, one at a time, skipping files
// that haven't changed since they were indexed; a turn that ends indexes its session again the same way.
import * as fs from "node:fs"
import * as path from "node:path"
import { formatDisplayUserInput } from "@cline/shared"
import { Logger } from "@/shared/services/Logger"
import { extractMemoryLines } from "./fork-memory-extract"
import type { MemorySession, MemoryStore } from "./fork-memory-store"

const MESSAGES_SUFFIX = ".messages.json"
/** A turn's end is indexed this long after it, so the last write of its messages has landed. */
export const LIVE_DELAY_MS = 1_500
/** The whole store is checked against the sessions again this often, for turns no event announced. */
const RECONCILE_EVERY_MS = 10 * 60_000

export interface MemoryIndexerOptions {
	store: MemoryStore
	/** Cline's sessions folder. */
	sessionsDir: string
	/** The project a task belongs to, by its id. */
	projectOf?: (rootId: string) => string | undefined
	/** Waits between sessions of the backfill, so the editor never stalls on it. */
	pause?: () => Promise<void>
	liveDelayMs?: number
}

export interface BackfillProgress {
	running: boolean
	done: number
	total: number
	/** When the last complete pass ended (0: none yet). */
	finishedMs: number
}

interface Manifest {
	session_id?: string
	started_at?: string
	cwd?: string
	workspace_root?: string
	prompt?: string
	metadata?: Record<string, unknown>
}

interface MessagesFile {
	sessionId?: string
	agent?: string
	messages?: unknown[]
}

const yieldToEditor = () => new Promise<void>((resolve) => setImmediate(resolve))

function titleOf(manifest: Manifest | undefined, sessionId: string): string {
	const title = manifest?.metadata?.title
	const source = typeof title === "string" && title.trim() ? title : formatDisplayUserInput(manifest?.prompt ?? "")
	const line = source.replace(/\s+/g, " ").trim()
	return (line.length > 120 ? `${line.slice(0, 119)}…` : line) || sessionId
}

export class MemoryIndexer {
	private readonly pending = new Map<string, ReturnType<typeof setTimeout>>()
	private backfillRun: Promise<void> | undefined
	private reconcileTimer: ReturnType<typeof setInterval> | undefined
	private disposed = false
	readonly progress: BackfillProgress = { running: false, done: 0, total: 0, finishedMs: 0 }

	constructor(private readonly options: MemoryIndexerOptions) {}

	/** Starts the backfill (once) and its periodic check. */
	start(): Promise<void> {
		if (!this.reconcileTimer && !this.disposed) {
			this.reconcileTimer = setInterval(() => void this.backfill(), RECONCILE_EVERY_MS)
			this.reconcileTimer.unref?.()
		}
		return this.backfill()
	}

	dispose(): void {
		this.disposed = true
		if (this.reconcileTimer) {
			clearInterval(this.reconcileTimer)
		}
		for (const timer of this.pending.values()) {
			clearTimeout(timer)
		}
		this.pending.clear()
	}

	/** Every session's files, newest first; unchanged files are skipped. One pass at a time. */
	backfill(): Promise<void> {
		if (!this.backfillRun) {
			this.backfillRun = this.runBackfill()
				.catch((error) => Logger.warn("[Arbor memory] Backfill failed:", error))
				.finally(() => {
					this.backfillRun = undefined
				})
		}
		return this.backfillRun
	}

	/** Waits for a running backfill, at most `ms`. True when none is running at the end. */
	async settle(ms: number): Promise<boolean> {
		const run = this.backfillRun
		if (!run) {
			return true
		}
		let timer: ReturnType<typeof setTimeout> | undefined
		const finished = await Promise.race([
			run.then(() => true),
			new Promise<boolean>((resolve) => {
				timer = setTimeout(() => resolve(false), ms)
			}),
		])
		clearTimeout(timer)
		return finished
	}

	private async runBackfill(): Promise<void> {
		const pause = this.options.pause ?? yieldToEditor
		const dirs = await this.sessionDirs()
		if (!dirs) {
			return // the sessions folder can't be read: index nothing, and forget nothing
		}
		this.progress.running = true
		this.progress.done = 0
		this.progress.total = dirs.length
		try {
			const present = new Set(dirs.map((d) => d.id))
			for (const dir of dirs) {
				if (this.disposed) {
					return
				}
				try {
					await this.indexSessionDir(dir.id)
				} catch (error) {
					Logger.warn(`[Arbor memory] Could not index session ${dir.id}:`, error)
				}
				this.progress.done++
				await pause()
			}
			// A task deleted from Arbor is forgotten by the memory too.
			const gone = new Set(
				this.options.store
					.indexedFiles()
					.map((f) => f.rootId)
					.filter((id) => !present.has(id)),
			)
			for (const rootId of gone) {
				if (!fs.existsSync(path.join(this.options.sessionsDir, rootId))) {
					this.options.store.forgetRoot(rootId)
				}
			}
			this.progress.finishedMs = Date.now()
		} finally {
			this.progress.running = false
		}
	}

	private async sessionDirs(): Promise<Array<{ id: string; mtimeMs: number }> | undefined> {
		let names: string[]
		try {
			names = await fs.promises.readdir(this.options.sessionsDir)
		} catch {
			return undefined
		}
		const dirs: Array<{ id: string; mtimeMs: number }> = []
		for (const name of names) {
			try {
				const stat = await fs.promises.stat(path.join(this.options.sessionsDir, name))
				if (stat.isDirectory()) {
					dirs.push({ id: name, mtimeMs: stat.mtimeMs })
				}
			} catch {}
		}
		return dirs.sort((a, b) => b.mtimeMs - a.mtimeMs)
	}

	/** A session's turn ended (or it stopped): index its files shortly, once however many events come. */
	sessionChanged(sessionId: string): void {
		if (this.disposed || !sessionId) {
			return
		}
		const known = this.pending.get(sessionId)
		if (known) {
			clearTimeout(known)
		}
		const timer = setTimeout(() => {
			this.pending.delete(sessionId)
			// A subagent's or teammate's id: its file is in its task's folder.
			const rootId = fs.existsSync(path.join(this.options.sessionsDir, sessionId))
				? sessionId
				: (this.options.store.rootOf(sessionId) ?? sessionId)
			void this.indexSessionDir(rootId).catch((error) =>
				Logger.warn(`[Arbor memory] Could not index session ${sessionId}:`, error),
			)
		}, this.options.liveDelayMs ?? LIVE_DELAY_MS)
		timer.unref?.()
		this.pending.set(sessionId, timer)
	}

	/** Indexes the changed messages files of one task (its own and its subagents'). Returns lines added or changed. */
	async indexSessionDir(rootId: string): Promise<number> {
		const dir = path.join(this.options.sessionsDir, rootId)
		let names: string[]
		try {
			names = await fs.promises.readdir(dir)
		} catch {
			return 0 // not a task of its own (a subagent's id), or not written yet
		}
		const manifest = await this.readJson<Manifest>(path.join(dir, `${rootId}.json`))
		const rootTitle = titleOf(manifest, rootId)
		const folder = manifest?.cwd || manifest?.workspace_root || ""
		const startedMs = manifest?.started_at ? Date.parse(manifest.started_at) || 0 : 0
		const project = this.options.projectOf?.(rootId) ?? ""
		let changed = 0
		for (const name of names.filter((n) => n.endsWith(MESSAGES_SUFFIX))) {
			const file = path.join(dir, name)
			let stat: fs.Stats
			try {
				stat = await fs.promises.stat(file)
			} catch {
				continue
			}
			const revision = `${stat.size}:${Math.trunc(stat.mtimeMs)}`
			if (this.options.store.fileRevision(file) === revision) {
				continue
			}
			const payload = await this.readJson<MessagesFile | unknown[]>(file)
			if (!payload) {
				continue
			}
			const messages = Array.isArray(payload) ? payload : Array.isArray(payload.messages) ? payload.messages : []
			const stem = name.slice(0, -MESSAGES_SUFFIX.length)
			const own = stem === rootId
			const agent = !Array.isArray(payload) && typeof payload.agent === "string" ? payload.agent : "subagent"
			const session: MemorySession = {
				sessionId: own ? rootId : stem,
				rootId,
				title: own ? rootTitle : `${rootTitle} › ${agent} ${stem}`,
				folder,
				project,
				startedMs,
			}
			const lines = extractMemoryLines(messages, startedMs || Math.trunc(stat.mtimeMs))
			changed += this.options.store.indexFile(file, revision, session, lines)
		}
		return changed
	}

	private async readJson<T>(file: string): Promise<T | undefined> {
		try {
			const raw = (await fs.promises.readFile(file, "utf8")).trim()
			return raw ? (JSON.parse(raw) as T) : undefined
		} catch {
			return undefined // missing, or caught mid-write: the next turn or pass reads it again
		}
	}
}
