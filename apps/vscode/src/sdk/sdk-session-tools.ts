/**
 * Fork: session messaging and continue timers, as tools for the model.
 *
 * - list_sessions: the user's tasks (recent and live), with their status, so a session can find another.
 * - send_to_session: a message to another task. It is queued while that task works and starts a turn when it
 *   is idle; a task that isn't live is resumed in the background. The receiver sees who sent it and can answer
 *   the same way.
 * - continue_later: "look again in 10 minutes". When the time comes, the session gets a message and goes on,
 *   even when it isn't displayed. Timers are kept in a file, so a reload of VS Code doesn't lose them.
 */

import * as fs from "node:fs"
import * as path from "node:path"
import { type AgentTool, createTool } from "@cline/shared"
import { Logger } from "@/shared/services/Logger"

// ---- Timers ----

export interface ContinueTimer {
	id: string
	sessionId: string
	dueMs: number
	note: string
	setMs: number
}

export interface SdkContinueTimersOptions {
	/** A timer is due: its session gets the message. */
	fire: (timer: ContinueTimer) => void
	/** The JSON file timers are kept in; none keeps them in memory only. */
	storePath?: string
	/** The list changed. */
	onChange?: () => void
	now?: () => number
}

/** The longest a timer can be set for. */
export const MAX_CONTINUE_DELAY_MS = 7 * 24 * 60 * 60 * 1000
/** Timers that came due while VS Code was closed fire this long after it starts. */
const OVERDUE_GRACE_MS = 5_000
/** How many timers one session can have. */
const MAX_TIMERS_PER_SESSION = 10

export function formatTimerDue(timer: ContinueTimer): string {
	return [
		`[Continue trigger] The timer you set at ${new Date(timer.setMs).toLocaleString()} is due.`,
		`Your note: ${timer.note}`,
		"Carry on with the task. If nothing is left to do, say so in one line.",
	].join("\n")
}

export class SdkContinueTimers {
	private timers: ContinueTimer[]
	private readonly handles = new Map<string, ReturnType<typeof setTimeout>>()
	private started = false

	constructor(private readonly options: SdkContinueTimersOptions) {
		this.timers = this.load()
	}

	private now(): number {
		return this.options.now?.() ?? Date.now()
	}

	/** Schedules the timers kept in the file; ones that came due meanwhile fire shortly. */
	start(): void {
		if (this.started) {
			return
		}
		this.started = true
		for (const timer of this.timers) {
			this.schedule(timer)
		}
	}

	add(sessionId: string, delayMs: number, note: string): ContinueTimer {
		const mine = this.timers.filter((t) => t.sessionId === sessionId)
		if (mine.length >= MAX_TIMERS_PER_SESSION) {
			throw new Error(`This session already has ${mine.length} timers; cancel one first.`)
		}
		const setMs = this.now()
		const timer: ContinueTimer = {
			id: `t${setMs.toString(36)}${Math.random().toString(36).slice(2, 6)}`,
			sessionId,
			dueMs: setMs + Math.min(Math.max(delayMs, 1_000), MAX_CONTINUE_DELAY_MS),
			note: note.trim() || "(no note)",
			setMs,
		}
		this.timers.push(timer)
		this.save()
		if (this.started) {
			this.schedule(timer)
		}
		this.changed()
		return timer
	}

	cancel(id: string, sessionId?: string): boolean {
		const timer = this.timers.find((t) => t.id === id && (!sessionId || t.sessionId === sessionId))
		if (!timer) {
			return false
		}
		this.remove(timer)
		return true
	}

	list(sessionId?: string): ContinueTimer[] {
		return this.timers.filter((t) => !sessionId || t.sessionId === sessionId).sort((a, b) => a.dueMs - b.dueMs)
	}

	dispose(): void {
		for (const handle of this.handles.values()) {
			clearTimeout(handle)
		}
		this.handles.clear()
		this.started = false
	}

	private schedule(timer: ContinueTimer): void {
		const wait = Math.max(timer.dueMs - this.now(), OVERDUE_GRACE_MS)
		const handle = setTimeout(() => {
			this.handles.delete(timer.id)
			if (!this.timers.includes(timer)) {
				return
			}
			this.remove(timer)
			Logger.log(`[ContinueTimers] Due for ${timer.sessionId}: ${timer.note}`)
			try {
				this.options.fire(timer)
			} catch (error) {
				Logger.error("[ContinueTimers] Failed to fire a timer:", error)
			}
		}, wait)
		handle.unref?.()
		this.handles.set(timer.id, handle)
	}

	private remove(timer: ContinueTimer): void {
		this.timers = this.timers.filter((t) => t !== timer)
		const handle = this.handles.get(timer.id)
		if (handle) {
			clearTimeout(handle)
			this.handles.delete(timer.id)
		}
		this.save()
		this.changed()
	}

	private changed(): void {
		try {
			this.options.onChange?.()
		} catch (error) {
			Logger.error("[ContinueTimers] onChange failed:", error)
		}
	}

	private load(): ContinueTimer[] {
		const file = this.options.storePath
		if (!file) {
			return []
		}
		try {
			const data = JSON.parse(fs.readFileSync(file, "utf8")) as unknown
			return Array.isArray(data)
				? data.filter(
						(t): t is ContinueTimer =>
							typeof t?.id === "string" &&
							typeof t?.sessionId === "string" &&
							typeof t?.dueMs === "number" &&
							typeof t?.note === "string" &&
							typeof t?.setMs === "number",
					)
				: []
		} catch {
			return []
		}
	}

	private save(): void {
		const file = this.options.storePath
		if (!file) {
			return
		}
		try {
			fs.mkdirSync(path.dirname(file), { recursive: true })
			const tmp = `${file}.tmp`
			fs.writeFileSync(tmp, JSON.stringify(this.timers, null, 2))
			fs.renameSync(tmp, file)
		} catch (error) {
			Logger.error(`[ContinueTimers] Failed to save timers to ${file}:`, error)
		}
	}
}

// ---- Tools ----

export interface SessionSummary {
	id: string
	title: string
	/** running, waiting for the user, idle (live), or saved (not live). */
	status: "running" | "waiting" | "idle" | "saved"
	/** Shown in the editor now. */
	displayed: boolean
	cwd?: string
	updatedMs?: number
}

export interface SessionToolsDeps {
	listSessions: () => Promise<SessionSummary[]>
	/** Delivers a message to a task; says how ("queued", "started a turn", "resumed in the background"). */
	sendToSession: (toSessionId: string, text: string) => Promise<string>
	timers: SdkContinueTimers
}

export const SESSION_TOOL_NAMES = ["list_sessions", "send_to_session", "continue_later"] as const

/** How many messages one session can send to others per minute, so two sessions can't loop forever. */
const MAX_SENDS_PER_MINUTE = 6
/** How long a message can be. */
const MAX_MESSAGE_CHARS = 8_000

function parseDelay(input: { minutes?: number; at?: string }, nowMs: number): number {
	if (typeof input.minutes === "number" && Number.isFinite(input.minutes)) {
		return input.minutes * 60_000
	}
	if (typeof input.at === "string" && input.at.trim()) {
		const at = Date.parse(input.at)
		if (!Number.isFinite(at)) {
			throw new Error(`"at" is not a date and time: ${input.at}`)
		}
		return at - nowMs
	}
	throw new Error('Give "minutes" (a delay) or "at" (an ISO date and time).')
}

export function createSessionTools(deps: SessionToolsDeps): AgentTool[] {
	const sends = new Map<string, number[]>()
	const callerOf = (context: { sessionId?: string; conversationId?: string }): string => {
		const id = context.sessionId || context.conversationId
		if (!id) {
			throw new Error("This tool needs to know its session, and none was given.")
		}
		return id
	}

	const listSessions = createTool<Record<string, never>, string>({
		name: "list_sessions",
		description:
			"List the user's tasks (sessions) in this editor: recent ones and every one still working, with their id, title, and status (running, waiting for the user, idle, or saved), plus your own continue_later timers. Use it to find a session to send a message to with send_to_session.",
		inputSchema: { type: "object", properties: {}, additionalProperties: false },
		execute: async (_input, context) => {
			const me = callerOf(context)
			const sessions = await deps.listSessions()
			const lines = sessions.map((s) => {
				const marks = [s.status, s.displayed ? "displayed" : undefined, s.id === me ? "this is you" : undefined]
					.filter(Boolean)
					.join(", ")
				const when = s.updatedMs ? `, last ${new Date(s.updatedMs).toLocaleString()}` : ""
				return `- ${s.id} (${marks}${when}): ${s.title}${s.cwd ? ` [${s.cwd}]` : ""}`
			})
			const timers = deps.timers.list(me)
			const timerLines = timers.map((t) => `- ${t.id}: due ${new Date(t.dueMs).toLocaleString()}: ${t.note}`)
			return [
				`Your session id: ${me}`,
				"Sessions:",
				...(lines.length > 0 ? lines : ["(none)"]),
				"Your continue_later timers:",
				...(timerLines.length > 0 ? timerLines : ["(none)"]),
			].join("\n")
		},
	})

	const sendToSession = createTool<{ session_id: string; message: string }, string>({
		name: "send_to_session",
		description:
			"Send a message to another of the user's tasks (sessions), found with list_sessions. It is queued while that task is working and starts a new turn there when it is idle; a task that isn't live is resumed in the background. The receiver sees your session id and can answer with send_to_session. Don't wait for an answer by polling: an answer comes to you as a new message.",
		inputSchema: {
			type: "object",
			properties: {
				session_id: { type: "string", description: "The id of the session to send to." },
				message: { type: "string", description: "What to tell it. Self-contained: it doesn't see your chat." },
			},
			required: ["session_id", "message"],
			additionalProperties: false,
		},
		execute: async (input, context) => {
			const me = callerOf(context)
			const to = String(input.session_id ?? "").trim()
			const message = String(input.message ?? "").trim()
			if (!to || !message) {
				throw new Error("Give session_id and message.")
			}
			if (to === me) {
				throw new Error("That is your own session.")
			}
			if (message.length > MAX_MESSAGE_CHARS) {
				throw new Error(`The message is ${message.length} characters; keep it under ${MAX_MESSAGE_CHARS}.`)
			}
			const now = Date.now()
			const recent = (sends.get(me) ?? []).filter((t) => now - t < 60_000)
			if (recent.length >= MAX_SENDS_PER_MINUTE) {
				throw new Error(
					`You sent ${recent.length} messages in the last minute. Wait for answers instead of sending more.`,
				)
			}
			sends.set(me, [...recent, now])
			const sessions = await deps.listSessions()
			const sender = sessions.find((s) => s.id === me)
			const text = [
				`[Message from session ${me}${sender ? ` ("${sender.title.slice(0, 80)}")` : ""}]`,
				message,
				`(To answer, use send_to_session with session_id "${me}".)`,
			].join("\n")
			const how = await deps.sendToSession(to, text)
			return `Sent to ${to}: ${how}.`
		},
	})

	const continueLater = createTool<{ minutes?: number; at?: string; note?: string; cancel?: string }, string>({
		name: "continue_later",
		description:
			'Be woken up later to carry on: after a delay ("minutes") or at a time ("at", ISO 8601). When it is due, you get a message with your note and continue, even if the user is looking at another task. Use it instead of waiting in a loop, for example to check on a build, a deploy or a long job. End your turn after setting it. Give "cancel" with a timer id to cancel one.',
		inputSchema: {
			type: "object",
			properties: {
				minutes: { type: "number", description: "Wake up after this many minutes (up to 7 days)." },
				at: { type: "string", description: "Or wake up at this time, ISO 8601, e.g. 2026-12-20T15:30:00." },
				note: { type: "string", description: "What to do then; it is all you'll get, so be specific." },
				cancel: { type: "string", description: "A timer id to cancel instead." },
			},
			additionalProperties: false,
		},
		execute: async (input, context) => {
			const me = callerOf(context)
			if (input.cancel) {
				return deps.timers.cancel(String(input.cancel), me)
					? `Cancelled timer ${input.cancel}.`
					: `No timer ${input.cancel} of yours.`
			}
			const delayMs = parseDelay(input, Date.now())
			if (delayMs <= 0) {
				throw new Error("That time has passed.")
			}
			if (delayMs > MAX_CONTINUE_DELAY_MS) {
				throw new Error("A timer can be at most 7 days away.")
			}
			const timer = deps.timers.add(me, delayMs, String(input.note ?? ""))
			return `Timer ${timer.id} set: you will be woken at ${new Date(timer.dueMs).toLocaleString()}. End your turn now.`
		},
	})

	return [listSessions, sendToSession, continueLater] as AgentTool[]
}
