/**
 * Fork: what the session memory's tab (hosts/vscode/fork-memory-panel.ts) and the settings page can ask for, apart
 * from VS Code so it can be tested. It only looks: every answer opens the memory read-only and closes it again, so
 * it never creates, upgrades, repairs or holds the file the sessions write to.
 */
import * as fs from "node:fs"
import type { MemoryStatus } from "@/shared/fork-memory-status"
import type { MemoryKind } from "./fork-memory-extract"
import {
	type MemoryCursor,
	type MemoryEntry,
	type MemoryReader,
	MemoryStore,
	type SearchHit,
	type SessionRow,
} from "./fork-memory-store"

const KINDS: readonly MemoryKind[] = ["user", "steps", "assistant", "network"]
const SESSIONS_PAGE = 60
const HITS_PAGE = 40
const ENTRIES_PAGE = 40
/** Entries shown before and after one opened from a search. */
const AROUND = 3
/** How much of an entry a list of entries shows; the whole text comes when asked for. */
const PREVIEW_CHARS = 1_200
const MAX_QUERY = 500

/** `seq` comes back in the reply, so the page can drop an answer to a question it no longer asks. */
export type MemoryPageRequest = { seq?: number } & (
	| { type: "status" }
	| { type: "sessions"; place?: string; after?: { lastMs: number; sessionId: string } }
	| { type: "search"; query: string; place?: string; kind?: string; after?: MemoryCursor }
	| { type: "session"; sessionId: string; kind?: string; after?: number }
	/** An entry whole, with its neighbours. */
	| { type: "entry"; id: number }
	/** An entry's whole text, to replace its preview. */
	| { type: "text"; id: number }
	| { type: "open"; sessionId: string }
)

/** An entry as the page shows it: `clipped` when only its start is there. */
export interface PageEntry {
	id: number
	at: number
	kind: MemoryKind
	text: string
	clipped: boolean
}

export type MemoryPageReply = { seq?: number } & (
	| { type: "status"; status: MemoryStatus; places: Array<{ place: string; sessions: number }> }
	| { type: "sessions"; rows: SessionRow[]; more: boolean; first: boolean }
	| { type: "hits"; rows: SearchHit[]; next?: MemoryCursor; truncated: boolean; first: boolean }
	| { type: "session"; session: SessionRow; entries: PageEntry[]; more: boolean; first: boolean }
	| { type: "entry"; id: number; session: SessionRow; entries: PageEntry[] }
	| { type: "text"; id: number; text: string }
	| { type: "opened" }
	| { type: "error"; text: string }
)

export interface MemoryPageDeps {
	file: () => string
	enabled: () => boolean
	indexing: () => { done: number; total: number } | undefined
	/** Shows a task in its tab. */
	openSession: (taskId: string) => Promise<void>
}

/** Runs `look` on the memory; undefined when there is none yet. */
function reading<T>(file: string, look: (memory: MemoryReader) => T): T | undefined {
	const memory = MemoryStore.openToRead(file)
	if (!memory) {
		return undefined
	}
	try {
		return look(memory)
	} finally {
		memory.close()
	}
}

function sizeOnDisk(file: string): number {
	let bytes = 0
	for (const end of ["", "-wal", "-shm"]) {
		bytes += fs.statSync(file + end, { throwIfNoEntry: false })?.size ?? 0
	}
	return bytes
}

function statusReply(deps: MemoryPageDeps): Extract<MemoryPageReply, { type: "status" }> {
	const file = deps.file()
	const base = { enabled: deps.enabled(), bytes: sizeOnDisk(file), indexing: deps.indexing() }
	try {
		const found = reading(file, (memory) => ({ stats: memory.stats(), places: memory.places() }))
		if (found) {
			const { sessions, entries } = found.stats
			return { type: "status", status: { ...base, state: "ready", sessions, entries }, places: found.places }
		}
		return { type: "status", status: { ...base, state: "none", sessions: 0, entries: 0 }, places: [] }
	} catch {
		return { type: "status", status: { ...base, state: "unreadable", sessions: 0, entries: 0 }, places: [] }
	}
}

export function memoryStatus(deps: MemoryPageDeps): MemoryStatus {
	return statusReply(deps).status
}

// ---- What the page sends is checked, not trusted ----

function text(value: unknown, what: string, most = 1_000): string {
	if (typeof value !== "string" || !value.trim() || value.length > most) {
		throw new Error(`That is not ${what}.`)
	}
	return value
}

function id(value: unknown): number {
	if (!Number.isSafeInteger(value) || (value as number) <= 0) {
		throw new Error("That is not an entry of the memory.")
	}
	return value as number
}

function ms(value: unknown): number {
	if (typeof value !== "number" || !Number.isFinite(value)) {
		throw new Error("That is not a place in the list.")
	}
	return value
}

function kind(value: unknown): MemoryKind | undefined {
	if (value === undefined || value === "") {
		return undefined
	}
	if (!KINDS.includes(value as MemoryKind)) {
		throw new Error("That is not a kind of entry.")
	}
	return value as MemoryKind
}

const place = (value: unknown) => (value === undefined || value === "" ? undefined : text(value, "a project", 4_000))

function toPage(entry: MemoryEntry, whole = false): PageEntry {
	const clipped = !whole && entry.text.length > PREVIEW_CHARS
	return {
		id: entry.id,
		at: entry.at,
		kind: entry.kind,
		text: clipped ? `${entry.text.slice(0, PREVIEW_CHARS)}…` : entry.text,
		clipped,
	}
}

/** A session's row; browser requests can be there before their session's first turn is. */
function sessionRow(memory: MemoryReader, sessionId: string): SessionRow {
	return (
		memory.session(sessionId) ?? {
			sessionId,
			rootId: sessionId,
			title: "",
			folder: "",
			project: "",
			startedMs: 0,
			lastMs: 0,
			entries: 0,
		}
	)
}

async function answer(request: MemoryPageRequest, deps: MemoryPageDeps): Promise<MemoryPageReply | undefined> {
	const file = deps.file()
	switch (request.type) {
		case "status":
			return statusReply(deps)
		case "sessions": {
			const after = request.after && {
				lastMs: ms(request.after.lastMs),
				sessionId: text(request.after.sessionId, "a session"),
			}
			const input = { place: place(request.place), after, limit: SESSIONS_PAGE + 1 }
			const rows = reading(file, (memory) => memory.sessions(input)) ?? []
			return {
				type: "sessions",
				rows: rows.slice(0, SESSIONS_PAGE),
				more: rows.length > SESSIONS_PAGE,
				first: !after,
			}
		}
		case "search": {
			const input = {
				query: text(request.query, `a search (words, ${MAX_QUERY} characters at most)`, MAX_QUERY),
				place: place(request.place),
				kind: kind(request.kind),
				after: request.after && { at: ms(request.after.at), id: id(request.after.id) },
				limit: HITS_PAGE,
			}
			const found = reading(file, (memory) => memory.search(input))
			return {
				type: "hits",
				rows: found?.hits ?? [],
				next: found?.next,
				truncated: found?.truncated ?? false,
				first: !input.after,
			}
		}
		case "session": {
			const sessionId = text(request.sessionId, "a session")
			const after = request.after === undefined ? undefined : id(request.after)
			const input = { kind: kind(request.kind), after, limit: ENTRIES_PAGE + 1 }
			const found = reading(file, (memory) => ({
				session: sessionRow(memory, sessionId),
				entries: memory.entriesOf(sessionId, input),
			}))
			if (!found) {
				throw new Error("There is no session memory yet.")
			}
			return {
				type: "session",
				session: found.session,
				entries: found.entries.slice(0, ENTRIES_PAGE).map((entry) => toPage(entry)),
				more: found.entries.length > ENTRIES_PAGE,
				first: !after,
			}
		}
		case "entry": {
			const wanted = id(request.id)
			const found = reading(file, (memory) => {
				const entries = memory.around(wanted, AROUND)
				const self = entries.find((entry) => entry.id === wanted)
				return self && { session: sessionRow(memory, self.sessionId), entries }
			})
			if (!found) {
				throw new Error("That entry is no longer in the memory.")
			}
			return {
				type: "entry",
				id: wanted,
				session: found.session,
				entries: found.entries.map((entry) => toPage(entry, entry.id === wanted)),
			}
		}
		case "text": {
			const wanted = id(request.id)
			const entry = reading(file, (memory) => memory.read(wanted))
			if (!entry) {
				throw new Error("That entry is no longer in the memory.")
			}
			return { type: "text", id: wanted, text: entry.text }
		}
		case "open": {
			const sessionId = text(request.sessionId, "a session")
			// A subagent's or teammate's entries are opened in the task they belong to.
			await deps.openSession(reading(file, (memory) => memory.rootOf(sessionId)) ?? sessionId)
			return { type: "opened" }
		}
		default:
			return undefined
	}
}

export async function answerMemoryPage(request: MemoryPageRequest, deps: MemoryPageDeps): Promise<MemoryPageReply | undefined> {
	const seq = request?.seq
	try {
		const reply = await answer(request, deps)
		return reply && { ...reply, seq }
	} catch (error) {
		return { type: "error", text: error instanceof Error ? error.message : String(error), seq }
	}
}
