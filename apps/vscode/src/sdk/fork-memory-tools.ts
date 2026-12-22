// Fork: session memory, as two read-only tools for the model: memory_search (every turn of every Arbor session and
// the browser's requests, newest first) and memory_read (one line whole, with its neighbours). They are approved
// like file reads (sdk-tool-policies.ts).
import { type AgentTool, createTool } from "@cline/shared"
import type { MemoryKind } from "./fork-memory-extract"
import type { MemoryEntry, MemoryStore } from "./fork-memory-store"

export const MEMORY_TOOL_NAMES = ["memory_search", "memory_read"] as const

/** How long a search waits for a running backfill before answering from what is indexed so far. */
const SETTLE_MS = 5_000
/** The most of one line memory_read shows. */
const READ_CHARS = 12_000
const AROUND_CHARS = 1_500
const KINDS: MemoryKind[] = ["user", "steps", "assistant", "network"]

export interface MemoryToolsDeps {
	store: () => MemoryStore
	/** Waits up to ms for the backfill; false while it is still running. */
	settle?: (ms: number) => Promise<boolean>
	/** "indexing past sessions: 120 of 500", while the backfill runs. */
	progress?: () => string | undefined
	/** Newest lines from other sessions, put in memory_search's description; "" for none. */
	startView?: string
}

export function formatWhen(ms: number): string {
	const d = new Date(ms)
	const pad = (n: number) => String(n).padStart(2, "0")
	return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}`
}

function where(entry: { title: string; project: string; folder: string }): string {
	const place = entry.project || entry.folder
	return `"${entry.title.slice(0, 80)}"${place ? ` [${place}]` : ""}`
}

function header(entry: MemoryEntry): string {
	return `#${entry.id} ${formatWhen(entry.at)} ${entry.kind} in ${where(entry)} (session ${entry.sessionId})`
}

function clipTo(text: string, most: number): string {
	return text.length <= most ? text : `${text.slice(0, most)}… (${text.length - most} more characters)`
}

/** The start view: a few of the newest lines of other sessions, one per line. */
export function formatStartView(entries: MemoryEntry[]): string {
	return entries
		.map(
			(e) =>
				`#${e.id} ${formatWhen(e.at)} ${e.kind} "${e.title.slice(0, 50)}": ${e.text.replace(/\s+/g, " ").slice(0, 160)}`,
		)
		.join("\n")
}

export function createMemoryTools(deps: MemoryToolsDeps): AgentTool[] {
	const search = createTool<
		{ query: string; project?: string; days?: number; kind?: string; session?: string; limit?: number },
		string
	>({
		name: "memory_search",
		description: [
			"Search the memory of the user's earlier Arbor sessions: every turn of every session (what the user said, the tool steps, your answers) and the pages the browser loaded. Use it before asking the user to repeat something, when they refer to earlier work, a decision, a name or a number you don't have.",
			"Every word must appear; parts of words and any language (Arabic too) match. Hits come newest first with an id; open one with memory_read.",
			deps.startView ? `Newest lines from other sessions in this folder:\n${deps.startView}` : "",
		]
			.filter(Boolean)
			.join(" "),
		inputSchema: {
			type: "object",
			properties: {
				query: { type: "string", description: "Words to find, all of them." },
				project: { type: "string", description: "Only sessions whose project name or working folder contains this." },
				days: { type: "number", description: "Only the last this many days." },
				kind: {
					type: "string",
					enum: KINDS,
					description:
						"user (what the user said), steps (tool calls), assistant (answers), network (browser requests).",
				},
				session: {
					type: "string",
					description:
						"Only this session id. Your own session is left out unless you give its id here (or ask for kind network).",
				},
				limit: { type: "number", description: "Hits to show, 1-50 (default 10)." },
			},
			required: ["query"],
			additionalProperties: false,
		},
		execute: async (input, context) => {
			const kind = input.kind ? String(input.kind) : undefined
			// The calling session is in its own context already; its newest line would be the very question asked.
			const self = context?.sessionId || undefined
			if (kind && !KINDS.includes(kind as MemoryKind)) {
				throw new Error(`kind is one of ${KINDS.join(", ")}.`)
			}
			const settled = (await deps.settle?.(SETTLE_MS)) ?? true
			const result = deps.store().search({
				query: String(input.query ?? ""),
				project: input.project,
				days: typeof input.days === "number" ? input.days : undefined,
				kind: kind as MemoryKind | undefined,
				session: input.session,
				// The browser's requests of this session are kept too: browser_open clears the pane's own log.
				excludeSession: input.session?.trim() || kind === "network" ? undefined : self,
				limit: typeof input.limit === "number" ? input.limit : undefined,
			})
			const lines = result.hits.map((h) => `#${h.id} ${formatWhen(h.at)} ${h.kind} in ${where(h)}\n  ${h.snippet}`)
			const notes: string[] = []
			if (!settled) {
				notes.push(`(Still ${deps.progress?.() ?? "indexing past sessions"}: older sessions may be missing.)`)
			}
			if (result.more) {
				notes.push("(More hits: narrow with days, project, kind or more words.)")
			}
			if (result.truncated) {
				notes.push("(Only the newest part was searched: narrow with days, project, kind or session.)")
			}
			if (lines.length === 0) {
				return ["No hits. Try fewer or shorter words, or another spelling.", ...notes].join("\n")
			}
			return [`${lines.length} hit(s), newest first:`, ...lines, ...notes].join("\n")
		},
	})

	const read = createTool<{ id: number; around?: number }, string>({
		name: "memory_read",
		description:
			"Open one line of the memory whole, by the id memory_search gave (#123). around: also show this many lines before and after it in the same session (0-10).",
		inputSchema: {
			type: "object",
			properties: {
				id: { type: "number", description: "The line's id." },
				around: { type: "number", description: "Lines before and after it to show too (default 0)." },
			},
			required: ["id"],
			additionalProperties: false,
		},
		execute: async (input) => {
			const id = Math.trunc(Number(String(input.id ?? "").replace(/^#/, "")))
			if (!Number.isFinite(id) || id <= 0) {
				throw new Error("Give the id of a line, as memory_search shows it (#123).")
			}
			const around = Math.max(0, Math.min(Math.trunc(Number(input.around ?? 0)) || 0, 10))
			const store = deps.store()
			const entries = around > 0 ? store.around(id, around) : [store.read(id)].filter((e): e is MemoryEntry => !!e)
			if (entries.length === 0) {
				return `No line #${id} in the memory.`
			}
			return entries
				.map((e) => `${e.id === id ? ">> " : ""}${header(e)}\n${clipTo(e.text, e.id === id ? READ_CHARS : AROUND_CHARS)}`)
				.join("\n\n")
		},
	})

	return [search, read] as AgentTool[]
}
