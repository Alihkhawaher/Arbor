/**
 * Fork: background sessions.
 *
 * Cline's VS Code extension keeps one live session, the displayed task's, and stops it when another task is
 * opened. Arbor parks it instead: a task that is still working when the user leaves it goes on in the
 * background on the same host, and it is attached again, live, when the user opens it.
 *
 * - A parked session's events still arrive (the host has one subscription for all sessions); they are not
 *   displayed, only its status is kept: running, waiting for the user, or idle.
 * - An approval or question it asks for waits here for the user, who gets a notification. Tools the user's
 *   settings approve run without asking, as they do in the displayed task.
 * - Once it is idle and nothing waits on it, it is stopped after a while, as Cline stops any task it leaves.
 *   Its conversation is saved by the engine; a later message resumes it.
 * - A message for it (from the user, another session, or a continue trigger) is queued while it works, and
 *   starts a new turn when it is idle.
 */

import type { CoreSessionEvent } from "@cline/core"
import { Logger } from "@/shared/services/Logger"
import type { ActiveSession } from "./cline-session-factory"
import { normalizeUsageEvent } from "./message-translator"
import type { DetachedInteraction, ToolApprovalRequest } from "./sdk-interaction-coordinator"

export type BackgroundSessionStatus = "running" | "waiting" | "idle"

type AskQuestionAnswer = Parameters<Extract<DetachedInteraction, { kind: "question" }>["resolve"]>[0]

export interface BackgroundTeamState {
	name: string
	members: number
	activeRuns: number
}

export interface BackgroundSession {
	session: ActiveSession
	status: BackgroundSessionStatus
	/** Approvals and questions that wait for the user, oldest first. */
	waiting: DetachedInteraction[]
	/** When it was parked. */
	sinceMs: number
	/** Its agent team, when it has one. */
	team?: BackgroundTeamState
}

export interface SdkBackgroundSessionsOptions {
	/** Stops a session on its host; never rejects. */
	stop: (session: ActiveSession, reason: string) => Promise<void>
	/** A parked session was stopped after it went idle (its usage can be saved now). */
	onStopped?: (session: ActiveSession) => void
	/** Tells the user that a session in the background waits for them. */
	notifyWaiting?: (sessionId: string, what: string) => void
	/** The list or a status changed. */
	onChange?: () => void
	/** A model request of a parked session used tokens (the displayed task counts its own). */
	onUsage?: (sessionId: string, usage: ReturnType<typeof normalizeUsageEvent>) => void
	/** How long an idle parked session is kept before it is stopped. */
	idleStopMs?: number
}

/** An idle parked session is kept this long, so a message that comes soon finds it still live. */
export const BACKGROUND_IDLE_STOP_MS = 60_000

function describeInteraction(interaction: DetachedInteraction): string {
	return interaction.kind === "approval"
		? `wants to use ${interaction.request.toolName}`
		: `asks: ${interaction.question.slice(0, 120)}`
}

export class SdkBackgroundSessions {
	private readonly parked = new Map<string, BackgroundSession>()
	private readonly idleTimers = new Map<string, ReturnType<typeof setTimeout>>()

	constructor(private readonly options: SdkBackgroundSessionsOptions) {}

	/** Takes a session the user left; it goes on in the background, with what waits on the user. */
	park(session: ActiveSession, waiting: DetachedInteraction[] = []): void {
		const entry: BackgroundSession = {
			session,
			status: waiting.length > 0 ? "waiting" : session.isRunning || session.queuedPromptCount > 0 ? "running" : "idle",
			waiting: [...waiting],
			sinceMs: Date.now(),
		}
		this.parked.set(session.sessionId, entry)
		Logger.log(`[BackgroundSessions] Parked ${session.sessionId} (${entry.status})`)
		if (waiting[0]) {
			this.notifyWaiting(session.sessionId, waiting[0])
		}
		if (entry.status === "idle") {
			this.scheduleIdleStop(session.sessionId)
		}
		this.changed()
	}

	/** Puts back a session taken a moment ago (a newer selection won), as it was. */
	putBack(entry: BackgroundSession): void {
		this.parked.set(entry.session.sessionId, entry)
		if (entry.status === "idle") {
			this.scheduleIdleStop(entry.session.sessionId)
		}
		this.changed()
	}

	has(sessionId: string | undefined): boolean {
		return !!sessionId && this.parked.has(sessionId)
	}

	get(sessionId: string): BackgroundSession | undefined {
		return this.parked.get(sessionId)
	}

	list(): BackgroundSession[] {
		return [...this.parked.values()]
	}

	/** Removes a parked session to display it again; the caller shows what waits on it. */
	take(sessionId: string): BackgroundSession | undefined {
		const entry = this.parked.get(sessionId)
		if (!entry) {
			return undefined
		}
		this.parked.delete(sessionId)
		this.clearIdleTimer(sessionId)
		entry.session.isRunning = entry.status !== "idle"
		Logger.log(`[BackgroundSessions] Taken back ${sessionId} (${entry.status}, ${entry.waiting.length} waiting)`)
		this.changed()
		return entry
	}

	/** Follows a parked session's events; others are ignored. */
	observe(event: CoreSessionEvent): void {
		const sessionId = event.payload.sessionId
		const entry = this.parked.get(sessionId)
		if (!entry) {
			return
		}
		switch (event.type) {
			case "status": {
				const status = event.payload.status
				if (status === "running") {
					this.setStatus(entry, entry.waiting.length > 0 ? "waiting" : "running")
				} else if (status === "idle") {
					this.setStatus(entry, entry.waiting.length > 0 ? "waiting" : "idle")
				} else if (status !== "pending") {
					// completed, failed, cancelled, … : the session is over.
					this.forget(sessionId, `status ${status}`)
				}
				return
			}
			case "pending_prompt_submitted":
				this.setStatus(entry, "running")
				return
			case "pending_prompts":
				entry.session.queuedPromptCount = event.payload.prompts.length
				return
			case "ended":
				this.forget(sessionId, `ended: ${event.payload.reason}`)
				return
			case "agent_event": {
				const agentEvent = event.payload.event
				if (agentEvent.type === "usage") {
					try {
						this.options.onUsage?.(sessionId, normalizeUsageEvent(agentEvent))
					} catch (error) {
						Logger.error("[BackgroundSessions] Failed to count usage:", error)
					}
				}
				return
			}
			case "team_progress": {
				const summary = event.payload.summary
				entry.team = {
					name: event.payload.teamName,
					members: summary.members.teammateCount,
					activeRuns: summary.runs.activeRunIds.length,
				}
				this.changed()
				return
			}
			default:
				return
		}
	}

	/** A parked session asks for a tool approval: approved at once when the settings say so, else it waits. */
	requestApproval(
		request: ToolApprovalRequest & { sessionId: string },
		isAutoApproved: boolean,
	): Promise<{ approved: boolean; reason?: string }> | undefined {
		const entry = this.parked.get(request.sessionId)
		if (!entry) {
			return undefined
		}
		if (isAutoApproved) {
			return Promise.resolve({ approved: true })
		}
		return new Promise((resolve) => {
			this.wait(entry, { kind: "approval", request, resolve })
		})
	}

	/** A parked session asks the user a question: it waits until the task is opened. */
	askQuestion(sessionId: string, question: string, options: string[]): Promise<AskQuestionAnswer> | undefined {
		const entry = this.parked.get(sessionId)
		if (!entry) {
			return undefined
		}
		return new Promise((resolve) => {
			this.wait(entry, { kind: "question", question, options, resolve })
		})
	}

	/**
	 * Gives a parked session a message: queued while it works or waits on the user, a new turn when it's
	 * idle. False when the session isn't parked here.
	 */
	deliver(sessionId: string, text: string): boolean {
		const entry = this.parked.get(sessionId)
		if (!entry) {
			return false
		}
		const { sdkHost } = entry.session
		if (entry.status === "idle") {
			this.clearIdleTimer(sessionId)
			this.setStatus(entry, "running")
			Logger.log(`[BackgroundSessions] New turn for ${sessionId}`)
			sdkHost.send({ sessionId, prompt: text }).catch((error: unknown) => {
				Logger.error(`[BackgroundSessions] Turn failed for ${sessionId}:`, error)
				const current = this.parked.get(sessionId)
				if (current) {
					this.setStatus(current, current.waiting.length > 0 ? "waiting" : "idle")
				}
			})
		} else {
			Logger.log(`[BackgroundSessions] Queued for ${sessionId}`)
			sdkHost.send({ sessionId, prompt: text, delivery: "queue" }).catch((error: unknown) => {
				Logger.error(`[BackgroundSessions] Failed to queue a message for ${sessionId}:`, error)
			})
		}
		return true
	}

	/** Stops a parked session for the user: what waits is refused, its turn aborted, the session stopped. */
	async stop(sessionId: string): Promise<boolean> {
		const entry = this.parked.get(sessionId)
		if (!entry) {
			return false
		}
		this.parked.delete(sessionId)
		this.clearIdleTimer(sessionId)
		for (const interaction of entry.waiting) {
			if (interaction.kind === "approval") {
				interaction.resolve({ approved: false, reason: "The user stopped this task." })
			} else {
				interaction.resolve("")
			}
		}
		try {
			await entry.session.sdkHost.abort(sessionId, new Error("Stopped by the user"))
		} catch (error) {
			Logger.debug(`[BackgroundSessions] Abort while stopping ${sessionId}: ${error}`)
		}
		await this.options.stop(entry.session, "background stop")
		this.options.onStopped?.(entry.session)
		this.changed()
		return true
	}

	/** Lets go of every timer (VS Code is closing; the host stops the sessions). */
	dispose(): void {
		for (const timer of this.idleTimers.values()) {
			clearTimeout(timer)
		}
		this.idleTimers.clear()
		this.parked.clear()
	}

	private wait(entry: BackgroundSession, interaction: DetachedInteraction): void {
		const resolve = interaction.resolve as (value: unknown) => void
		// Once answered (when the task is opened), it no longer waits here.
		const tracked = {
			...interaction,
			resolve: (value: unknown) => {
				entry.waiting = entry.waiting.filter((item) => item !== tracked)
				resolve(value)
			},
		} as DetachedInteraction
		entry.waiting.push(tracked)
		this.clearIdleTimer(entry.session.sessionId)
		this.setStatus(entry, "waiting")
		this.notifyWaiting(entry.session.sessionId, tracked)
	}

	private notifyWaiting(sessionId: string, interaction: DetachedInteraction): void {
		try {
			this.options.notifyWaiting?.(sessionId, describeInteraction(interaction))
		} catch (error) {
			Logger.error("[BackgroundSessions] Failed to notify:", error)
		}
	}

	private setStatus(entry: BackgroundSession, status: BackgroundSessionStatus): void {
		entry.session.isRunning = status !== "idle"
		if (entry.status === status) {
			return
		}
		entry.status = status
		if (status === "idle") {
			this.scheduleIdleStop(entry.session.sessionId)
		} else {
			this.clearIdleTimer(entry.session.sessionId)
		}
		this.changed()
	}

	private scheduleIdleStop(sessionId: string): void {
		this.clearIdleTimer(sessionId)
		const timer = setTimeout(() => {
			this.idleTimers.delete(sessionId)
			const entry = this.parked.get(sessionId)
			// A lead whose teammates still run is woken by core when they end: keep it.
			if (!entry || entry.status !== "idle" || entry.session.queuedPromptCount > 0 || (entry.team?.activeRuns ?? 0) > 0) {
				return
			}
			this.parked.delete(sessionId)
			Logger.log(`[BackgroundSessions] Stopping idle ${sessionId}`)
			void this.options.stop(entry.session, "background idle").then(() => this.options.onStopped?.(entry.session))
			this.changed()
		}, this.options.idleStopMs ?? BACKGROUND_IDLE_STOP_MS)
		timer.unref?.()
		this.idleTimers.set(sessionId, timer)
	}

	private clearIdleTimer(sessionId: string): void {
		const timer = this.idleTimers.get(sessionId)
		if (timer) {
			clearTimeout(timer)
			this.idleTimers.delete(sessionId)
		}
	}

	private forget(sessionId: string, why: string): void {
		const entry = this.parked.get(sessionId)
		if (!entry) {
			return
		}
		this.parked.delete(sessionId)
		this.clearIdleTimer(sessionId)
		for (const interaction of entry.waiting) {
			if (interaction.kind === "approval") {
				interaction.resolve({ approved: false, reason: "The session ended." })
			} else {
				interaction.resolve("")
			}
		}
		Logger.log(`[BackgroundSessions] ${sessionId} is over (${why})`)
		this.options.onStopped?.(entry.session)
		this.changed()
	}

	private changed(): void {
		try {
			this.options.onChange?.()
		} catch (error) {
			Logger.error("[BackgroundSessions] onChange failed:", error)
		}
	}
}
