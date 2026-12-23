// Fork: session memory, wired into the extension. One store and one indexer per extension host, shared by every
// session tab: the tools each session gets, the hook that indexes a turn when it ends, and recordBrowserRequests for
// the browser pane. Local only: nothing here is sent anywhere. Settings: arbor.memory.* (package.json).
import type { CoreSessionEvent } from "@cline/core"
import type { AgentTool } from "@cline/shared"
import { resolveSessionDataDir } from "@cline/shared/storage"
import * as vscode from "vscode"
import { ExtensionRegistryInfo } from "@/registry"
import { Logger } from "@/shared/services/Logger"
import { arborFile } from "./fork-json-file"
import { MemoryIndexer } from "./fork-memory-indexer"
import { type BrowserRequestEntry, MemoryStore } from "./fork-memory-store"
import { createMemoryTools, formatStartView } from "./fork-memory-tools"
import { projects } from "./fork-projects"

export type { BrowserRequestEntry } from "./fork-memory-store"

/** The backfill starts this long after the first session, so it never competes with the editor's start. */
const BACKFILL_DELAY_MS = 15_000
const MAX_START_VIEW_LINES = 50

export interface MemorySettings {
	enabled: boolean
	/** Lines of other sessions a new session sees in memory_search's description. */
	startViewLines: number
	/** Keep the browser pane's requests. */
	recordBrowser: boolean
}

export function readMemorySettings(): MemorySettings {
	const config = vscode.workspace.getConfiguration(`${ExtensionRegistryInfo.prefix}.memory`)
	const lines = Number(config.get<number>("startViewLines", 0))
	return {
		enabled: config.get<boolean>("enabled", true) !== false,
		startViewLines: Number.isFinite(lines) ? Math.max(0, Math.min(Math.trunc(lines), MAX_START_VIEW_LINES)) : 0,
		recordBrowser: config.get<boolean>("recordBrowser", true) !== false,
	}
}

export function memoryFile(): string {
	return arborFile("memory.db")
}

/** How far the reading of past sessions is, while it runs in this window. Opens nothing. */
export function memoryIndexing(): { done: number; total: number } | undefined {
	const progress = memory?.indexer.progress
	return progress?.running ? { done: progress.done, total: progress.total } : undefined
}

interface Memory {
	store: MemoryStore
	indexer: MemoryIndexer
	backfillTimer?: ReturnType<typeof setTimeout>
	backfillStarted: boolean
}

/** undefined: not opened yet; null: it could not be (logged once). */
let memory: Memory | null | undefined

function openMemory(): Memory | undefined {
	if (memory === undefined) {
		try {
			const store = new MemoryStore(memoryFile())
			const indexer = new MemoryIndexer({
				store,
				sessionsDir: resolveSessionDataDir(),
				projectOf: (rootId) => projects().projectOf(rootId)?.name,
			})
			memory = { store, indexer, backfillStarted: false }
		} catch (error) {
			Logger.error("[Arbor memory] Could not open the memory; its tools are off in this window:", error)
			memory = null
		}
	}
	return memory ?? undefined
}

function startBackfill(now: boolean): void {
	const m = openMemory()
	if (!m || m.backfillStarted) {
		return
	}
	if (now) {
		if (m.backfillTimer) {
			clearTimeout(m.backfillTimer)
		}
		m.backfillStarted = true
		void m.indexer.start()
	} else if (!m.backfillTimer) {
		m.backfillTimer = setTimeout(() => startBackfill(true), BACKFILL_DELAY_MS)
		m.backfillTimer.unref?.()
	}
}

/** The memory tools for a session that starts; none when the memory is off. */
export function memoryTools(session: { cwd?: string; sessionId?: string }): AgentTool[] {
	const settings = readMemorySettings()
	if (!settings.enabled) {
		return []
	}
	const m = openMemory()
	if (!m) {
		return []
	}
	startBackfill(false)
	let startView = ""
	if (settings.startViewLines > 0) {
		try {
			startView = formatStartView(
				m.store.newest(settings.startViewLines, { folder: session.cwd, excludeSession: session.sessionId }),
			)
		} catch (error) {
			Logger.warn("[Arbor memory] Could not read the start view:", error)
		}
	}
	return createMemoryTools({
		store: () => m.store,
		settle: (ms) => {
			startBackfill(true)
			return m.indexer.settle(ms)
		},
		progress: () => {
			const p = m.indexer.progress
			return p.running ? `indexing past sessions: ${p.done} of ${p.total}` : undefined
		},
		startView,
	})
}

/** The session event hook: a turn that ended (or a session that stopped) is indexed. */
export function observeMemoryEvent(event: CoreSessionEvent): void {
	// Never in the way of the session's own event handling.
	try {
		const sessionId = event.payload?.sessionId
		if (!sessionId) {
			return
		}
		const ended =
			(event.type === "agent_event" && (event.payload.event?.type === "done" || event.payload.event?.type === "error")) ||
			event.type === "ended" ||
			(event.type === "status" && event.payload.status !== "running")
		if (!ended || !readMemorySettings().enabled) {
			return
		}
		openMemory()?.indexer.sessionChanged(sessionId)
	} catch (error) {
		Logger.warn("[Arbor memory] Could not note a session event:", error)
	}
}

/**
 * Keeps requests the browser pane saw in a session, so memory_search finds them (kind "network"). Local only;
 * nothing happens when the memory or arbor.memory.recordBrowser is off.
 */
export function recordBrowserRequests(sessionId: string, entries: readonly BrowserRequestEntry[]): void {
	if (!sessionId || entries.length === 0) {
		return
	}
	const settings = readMemorySettings()
	if (!settings.enabled || !settings.recordBrowser) {
		return
	}
	try {
		openMemory()?.store.addNetwork(sessionId, entries)
	} catch (error) {
		Logger.warn("[Arbor memory] Could not keep browser requests:", error)
	}
}
