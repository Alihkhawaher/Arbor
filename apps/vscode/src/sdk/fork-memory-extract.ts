// Fork: session memory. Turns a session's stored messages into the lines the memory keeps: per turn, what the user
// said, the tool steps (each call with its result clipped) and the answer. File contents a tool read whole, pictures,
// reasoning and the memory tools' own results are left out.
import { formatDisplayUserInput } from "@cline/shared"

export type MemoryKind = "user" | "steps" | "assistant" | "network"

/** One line of the memory, before it is stored. */
export interface MemoryLine {
	/** Unique within its messages file: the turn's key and the kind. */
	key: string
	turn: number
	kind: Exclude<MemoryKind, "network">
	at: number
	text: string
}

/** How much of each line is kept. */
export const CLIP = {
	user: 20_000,
	assistant: 20_000,
	steps: 8_000,
	toolInput: 300,
	toolResult: 400,
	commandResult: 800,
}

/** Tools whose result is a file's contents: only the call is kept. */
const RESULT_NOT_KEPT = new Set(["read_files", "read_file", "read_media", "list_code_definition_names"])

/** The memory's own tools: neither call nor result is kept, or every search would find the searches before it. */
const NOT_KEPT = new Set(["memory_search", "memory_read"])

/** Tools whose output is worth a bit more room: commands. */
const COMMAND_TOOLS = new Set(["run_commands", "execute_command"])

/** Input fields that carry whole files (edits, writes, patches): only their size is kept. */
const BULK_KEYS = new Set(["content", "new_text", "old_text", "text", "diff", "patch", "input", "new_str", "old_str"])

type Block = Record<string, unknown>

interface StoredMessage {
	role?: unknown
	content?: unknown
	id?: unknown
	ts?: unknown
	metadata?: unknown
}

export function clip(text: string, most: number): string {
	if (text.length <= most) {
		return text
	}
	return `${text.slice(0, most - 1).trimEnd()}…`
}

/** The head and the tail of a long text: a command's end usually matters most. */
function clipEnds(text: string, most: number): string {
	if (text.length <= most) {
		return text
	}
	const half = Math.floor((most - 5) / 2)
	return `${text.slice(0, half).trimEnd()} … ${text.slice(-half).trimStart()}`
}

function oneLine(text: string): string {
	return text.replace(/\s+/g, " ").trim()
}

function blocksOf(content: unknown): Block[] {
	if (typeof content === "string") {
		return [{ type: "text", text: content }]
	}
	return Array.isArray(content) ? content.filter((b): b is Block => !!b && typeof b === "object") : []
}

function describeInput(input: unknown): string {
	if (!input || typeof input !== "object") {
		return input === undefined ? "" : clip(oneLine(String(input)), CLIP.toolInput)
	}
	const shown: Record<string, unknown> = {}
	for (const [key, value] of Object.entries(input as Record<string, unknown>)) {
		if (BULK_KEYS.has(key) && typeof value === "string") {
			shown[key] = `<${value.length} chars>`
		} else if (Array.isArray(value) && value.some((v) => v && typeof v === "object")) {
			// Lists of edits or files: each item's own bulk fields are left out too.
			shown[key] = value.map((v) =>
				v && typeof v === "object"
					? Object.fromEntries(
							Object.entries(v as Record<string, unknown>).map(([k, x]) =>
								BULK_KEYS.has(k) && typeof x === "string" ? [k, `<${x.length} chars>`] : [k, x],
							),
						)
					: v,
			)
		} else {
			shown[key] = value
		}
	}
	return clip(oneLine(JSON.stringify(shown)), CLIP.toolInput)
}

function resultText(content: unknown): string {
	if (typeof content === "string") {
		return content
	}
	return blocksOf(content)
		.map((b) => (b.type === "text" && typeof b.text === "string" ? b.text : b.type === "image" ? "[picture]" : ""))
		.filter(Boolean)
		.join("\n")
}

function userText(blocks: Block[]): string {
	const parts: string[] = []
	for (const block of blocks) {
		if (block.type === "text" && typeof block.text === "string") {
			const text = formatDisplayUserInput(block.text).trim()
			if (text) {
				parts.push(text)
			}
		} else if (block.type === "file" && typeof block.path === "string") {
			parts.push(`[file ${block.path}]`)
		} else if (block.type === "image") {
			parts.push("[picture]")
		}
	}
	return parts.join("\n")
}

function stampOf(message: StoredMessage, fallback: number): number {
	return typeof message.ts === "number" && Number.isFinite(message.ts) && message.ts > 0 ? message.ts : fallback
}

function isDisplayOnly(message: StoredMessage): boolean {
	const metadata = message.metadata
	return !!metadata && typeof metadata === "object" && (metadata as Record<string, unknown>).displayOnly === true
}

interface Turn {
	key: string
	userAt: number
	stepsAt: number
	answerAt: number
	user: string[]
	steps: string[]
	answer: string[]
}

/**
 * The memory's lines for one messages file. A turn starts at each message the user typed; the tool calls and
 * results until the next one are its steps, the model's text its answer. `fallbackAt` dates messages that carry
 * no time of their own (the session's start).
 */
export function extractMemoryLines(messages: readonly unknown[], fallbackAt: number): MemoryLine[] {
	const turns: Turn[] = []
	const toolNames = new Map<string, string>()
	let current: Turn | undefined
	let lastAt = fallbackAt

	const startTurn = (key: string, at: number): Turn => {
		const turn: Turn = { key, userAt: at, stepsAt: at, answerAt: at, user: [], steps: [], answer: [] }
		turns.push(turn)
		return turn
	}

	messages.forEach((raw, ordinal) => {
		if (!raw || typeof raw !== "object") {
			return
		}
		const message = raw as StoredMessage
		if (isDisplayOnly(message)) {
			return
		}
		const at = stampOf(message, lastAt)
		lastAt = at
		const blocks = blocksOf(message.content)
		const metadata = (message.metadata ?? {}) as Record<string, unknown>
		if (metadata.kind === "compaction_summary") {
			// Compaction's summary of the turns before it: kept as a step of its own, not as words the user typed.
			const summary = typeof metadata.summary === "string" && metadata.summary.trim() ? metadata.summary : userText(blocks)
			current = startTurn(typeof message.id === "string" && message.id ? message.id : `o${ordinal}`, at)
			current.steps.push(`[compaction summary] ${summary.trim()}`)
			return
		}
		if (message.role === "user") {
			const results = blocks.filter((b) => b.type === "tool_result")
			const typed = userText(blocks.filter((b) => b.type !== "tool_result"))
			if (results.length === 0 || !current) {
				if (!typed && results.length === 0) {
					return
				}
				const key = typeof message.id === "string" && message.id ? message.id : `o${ordinal}`
				current = startTurn(key, at)
			}
			for (const result of results) {
				const name = toolNames.get(String(result.tool_use_id)) ?? (typeof result.name === "string" ? result.name : "tool")
				if (NOT_KEPT.has(name)) {
					continue
				}
				const error = result.is_error === true ? " (error)" : ""
				let body: string
				if (RESULT_NOT_KEPT.has(name) && result.is_error !== true) {
					body = "(not kept)"
				} else {
					const text = oneLine(resultText(result.content))
					body = COMMAND_TOOLS.has(name) ? clipEnds(text, CLIP.commandResult) : clip(text, CLIP.toolResult)
				}
				current.steps.push(`  → ${name}${error}: ${body}`)
				current.stepsAt = at
			}
			if (typed) {
				// Typed while the model worked: it went in with the results, so it belongs to this turn.
				current.user.push(typed)
				if (current.user.length === 1) {
					current.userAt = at
				}
			}
			return
		}
		if (message.role !== "assistant") {
			return
		}
		if (!current) {
			current = startTurn(typeof message.id === "string" && message.id ? message.id : `o${ordinal}`, at)
		}
		for (const block of blocks) {
			if (block.type === "text" && typeof block.text === "string" && block.text.trim()) {
				current.answer.push(block.text.trim())
				current.answerAt = at
			} else if (block.type === "tool_use") {
				const name = typeof block.name === "string" ? block.name : "tool"
				if (typeof block.id === "string") {
					toolNames.set(block.id, name)
				}
				if (NOT_KEPT.has(name)) {
					continue
				}
				current.steps.push(`${name} ${describeInput(block.input)}`.trimEnd())
				current.stepsAt = at
			}
		}
	})

	const lines: MemoryLine[] = []
	turns.forEach((turn, index) => {
		const add = (kind: MemoryLine["kind"], parts: string[], at: number, most: number, joiner: string) => {
			const joined = parts.join(joiner).trim()
			// A long answer keeps its start and its end (the summary); steps keep their start.
			const text = kind === "assistant" ? clipEnds(joined, most) : clip(joined, most)
			if (text) {
				lines.push({ key: `${turn.key}:${kind}`, turn: index, kind, at, text })
			}
		}
		add("user", turn.user, turn.userAt, CLIP.user, "\n\n")
		add("steps", turn.steps, turn.stepsAt, CLIP.steps, "\n")
		// The answer is what the model said in the turn; the last part is usually the summary.
		add("assistant", turn.answer, turn.answerAt, CLIP.assistant, "\n\n")
	})
	return lines
}
