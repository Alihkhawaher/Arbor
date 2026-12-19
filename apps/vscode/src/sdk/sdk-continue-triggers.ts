/**
 * Fork: continue triggers.
 *
 * A session goes on by itself when something it was waiting for is done. Today that is a command that was
 * left running (the user pressed "Proceed While Running", or its time ran out): when it ends, its task gets
 * a message saying how it ended and where its output is. The message is queued if a turn is running, starts
 * a new turn if the task is idle, and waits if another task is displayed (the user gets a notification, and
 * the message goes in when that task is opened again). Waiting messages are kept in a file, so a reload of
 * VS Code doesn't lose them.
 */

import * as fs from "node:fs"
import * as path from "node:path"
import { Logger } from "@/shared/services/Logger"
import type { EndedCommand } from "./sdk-foreground-command-coordinator"

/** A message for a task that wasn't displayed when it was written. */
export interface WaitingContinueMessage {
	taskId: string
	text: string
	atMs: number
}

export interface SdkContinueTriggersOptions {
	/** Delivers a message to the task if it's the displayed one; false when it isn't. */
	deliver: (taskId: string, text: string) => Promise<boolean>
	/** Tells the user a message waits for a task that isn't displayed. */
	notify?: (taskId: string, summary: string) => void
	/** The JSON file waiting messages are kept in; none keeps them in memory only. */
	storePath?: string
	now?: () => number
}

/** How many waiting messages are kept per task, newest last. */
const MAX_WAITING_PER_TASK = 20

export function formatEndedCommand(ended: EndedCommand): string {
	return [
		"[Continue trigger] A command you left running has ended.",
		`Command: ${ended.command}`,
		`How it ended: ${ended.outcome}`,
		`Full output: ${ended.logPath}`,
		"Read the output if you need it, then carry on with the task. If nothing is left to do, say so in one line.",
	].join("\n")
}

export class SdkContinueTriggers {
	private waiting: WaitingContinueMessage[]

	constructor(private readonly options: SdkContinueTriggersOptions) {
		this.waiting = this.load()
	}

	/** A command that was left running has ended. */
	commandEnded(ended: EndedCommand): void {
		if (!ended.sessionId) {
			Logger.warn(`[ContinueTriggers] A command ended without a session to tell: ${ended.command}`)
			return
		}
		void this.wake(ended.sessionId, formatEndedCommand(ended), `"${ended.command}" ended (${ended.outcome})`)
	}

	/** Gives the task a message now if it's displayed, or keeps it for when it is. */
	async wake(taskId: string, text: string, summary: string): Promise<void> {
		try {
			if (await this.options.deliver(taskId, text)) {
				Logger.log(`[ContinueTriggers] Delivered to task ${taskId}: ${summary}`)
				return
			}
		} catch (error) {
			Logger.error(`[ContinueTriggers] Failed to deliver to task ${taskId}:`, error)
		}
		this.keep({ taskId, text, atMs: this.options.now?.() ?? Date.now() })
		Logger.log(`[ContinueTriggers] Kept for task ${taskId} until it is opened: ${summary}`)
		try {
			this.options.notify?.(taskId, summary)
		} catch (error) {
			Logger.error("[ContinueTriggers] Failed to notify:", error)
		}
	}

	/** A task was displayed: its waiting messages go in, as one message. */
	async taskShown(taskId: string): Promise<void> {
		const mine = this.waiting.filter((m) => m.taskId === taskId)
		if (mine.length === 0) {
			return
		}
		this.waiting = this.waiting.filter((m) => m.taskId !== taskId)
		this.save()
		const text = mine.map((m) => m.text).join("\n\n")
		let delivered = false
		try {
			delivered = await this.options.deliver(taskId, text)
		} catch (error) {
			Logger.error(`[ContinueTriggers] Failed to deliver waiting messages to task ${taskId}:`, error)
		}
		if (!delivered) {
			for (const m of mine) this.keep(m)
		}
	}

	/** The messages waiting for a task (for the UI). */
	waitingFor(taskId: string): WaitingContinueMessage[] {
		return this.waiting.filter((m) => m.taskId === taskId)
	}

	private keep(message: WaitingContinueMessage): void {
		this.waiting.push(message)
		const mine = this.waiting.filter((m) => m.taskId === message.taskId)
		if (mine.length > MAX_WAITING_PER_TASK) {
			const drop = new Set(mine.slice(0, mine.length - MAX_WAITING_PER_TASK))
			this.waiting = this.waiting.filter((m) => !drop.has(m))
		}
		this.save()
	}

	private load(): WaitingContinueMessage[] {
		const file = this.options.storePath
		if (!file) {
			return []
		}
		try {
			const data = JSON.parse(fs.readFileSync(file, "utf8")) as unknown
			return Array.isArray(data)
				? data.filter(
						(m): m is WaitingContinueMessage =>
							typeof m?.taskId === "string" && typeof m?.text === "string" && typeof m?.atMs === "number",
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
			fs.writeFileSync(tmp, JSON.stringify(this.waiting, null, 2))
			fs.renameSync(tmp, file)
		} catch (error) {
			Logger.error(`[ContinueTriggers] Failed to save waiting messages to ${file}:`, error)
		}
	}
}
