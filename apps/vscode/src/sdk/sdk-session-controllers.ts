/**
 * Fork: a tab per session. One controller for each open session (no VS Code types here).
 *
 * Cline has one controller that shows one task. Arbor gives each session its own, and a tab is only a view of
 * it: a tab that is closed while its session works leaves the controller here, unseen, until the work is done.
 * Opening the session again gives the same controller a new tab.
 */

import { Logger } from "@/shared/services/Logger"

/** What this needs of a controller. */
export interface SessionHome {
	readonly task?: { taskId: string }
	/** Its session works, waits for the user, or left a command running. */
	isBusy(): boolean
	showTaskWithId(taskId: string): Promise<unknown>
	dispose(): Promise<void>
}

interface Entry {
	/** It has a tab. */
	shown: boolean
	/** The session it is loading, before its task is set. */
	loading?: { taskId: string; ready: Promise<void> }
	/** Since when it has had no tab and nothing to do. */
	idleSinceMs?: number
}

export interface SessionControllersOptions<C extends SessionHome> {
	create: () => C
	/** A controller came or went. */
	onChange?: () => void
	/** How long a session without a tab is kept after its work is done. */
	idleMs?: number
	/** How often sessions without a tab are checked. */
	checkMs?: number
	now?: () => number
}

const DEFAULT_IDLE_MS = 60_000
const DEFAULT_CHECK_MS = 10_000
/** The longest a session waits for its own earlier controller to stop. */
const MAX_STOP_WAIT_MS = 5_000

export class SessionControllers<C extends SessionHome> {
	private readonly entries = new Map<C, Entry>()
	/** Controllers being stopped, by session, so the same session doesn't start over a late stop. */
	private readonly stopping = new Map<string, Promise<void>>()
	private checkTimer?: ReturnType<typeof setInterval>

	constructor(private readonly options: SessionControllersOptions<C>) {}

	all(): C[] {
		return [...this.entries.keys()]
	}

	/** The controller that has a session, loaded or still loading. */
	ownerOf(taskId: string): C | undefined {
		for (const [controller, entry] of this.entries) {
			if (controller.task?.taskId === taskId || (!controller.task && entry.loading?.taskId === taskId)) {
				return controller
			}
		}
		return undefined
	}

	/** Whether it is still loading its session. */
	isLoading(controller: C): boolean {
		return !!this.entries.get(controller)?.loading
	}

	/** A controller without a session, for a new one. */
	create(shown: boolean): C {
		const controller = this.options.create()
		this.entries.set(controller, { shown })
		this.options.onChange?.()
		this.watch()
		return controller
	}

	/** The controller for a session: the one that has it, or a new one that loads it. `ready` is when it is loaded. */
	obtain(taskId: string, into?: C): { controller: C; ready: Promise<void> } {
		const owner = this.ownerOf(taskId)
		if (owner) {
			return { controller: owner, ready: this.entries.get(owner)?.loading?.ready ?? Promise.resolve() }
		}
		const controller = into ?? this.create(false)
		const entry = this.entries.get(controller)
		if (!entry) {
			throw new Error("That controller is gone.")
		}
		const ready = (async () => {
			try {
				await this.waitForStop(taskId)
				await controller.showTaskWithId(taskId)
			} finally {
				entry.loading = undefined
			}
		})()
		entry.loading = { taskId, ready }
		// The caller decides what a failed load means; it must not be an unhandled rejection meanwhile.
		ready.catch(() => {})
		return { controller, ready }
	}

	/** Its tab was opened or closed. A closed one stays while its session works. */
	setShown(controller: C, shown: boolean): void {
		const entry = this.entries.get(controller)
		if (!entry) {
			return
		}
		entry.shown = shown
		entry.idleSinceMs = undefined
		if (!shown && !entry.loading && !controller.isBusy()) {
			void this.remove(controller)
			return
		}
		this.options.onChange?.()
		this.watch()
	}

	/** Stops a controller and forgets it; never rejects. */
	async remove(controller: C): Promise<void> {
		if (!this.entries.delete(controller)) {
			return
		}
		const taskId = controller.task?.taskId
		const stopped = controller.dispose().catch((error) => {
			Logger.error("[SessionControllers] Failed to stop a session's controller:", error)
		})
		if (taskId) {
			this.stopping.set(taskId, stopped)
			void stopped.then(() => {
				if (this.stopping.get(taskId) === stopped) {
					this.stopping.delete(taskId)
				}
			})
		}
		this.options.onChange?.()
		await stopped
	}

	/** Stops the sessions without a tab whose work has been done for a while. */
	check(): void {
		const now = this.options.now?.() ?? Date.now()
		for (const [controller, entry] of [...this.entries]) {
			if (entry.shown || entry.loading || controller.isBusy()) {
				entry.idleSinceMs = undefined
				continue
			}
			entry.idleSinceMs ??= now
			if (now - entry.idleSinceMs >= (this.options.idleMs ?? DEFAULT_IDLE_MS)) {
				void this.remove(controller)
			}
		}
		this.watch()
	}

	async dispose(): Promise<void> {
		clearInterval(this.checkTimer)
		this.checkTimer = undefined
		await Promise.all(this.all().map((controller) => this.remove(controller)))
	}

	private async waitForStop(taskId: string): Promise<void> {
		const stopped = this.stopping.get(taskId)
		if (!stopped) {
			return
		}
		let timer: ReturnType<typeof setTimeout> | undefined
		await Promise.race([
			stopped,
			new Promise<void>((resolve) => {
				timer = setTimeout(resolve, MAX_STOP_WAIT_MS)
			}),
		])
		clearTimeout(timer)
	}

	/** The check runs only while a session has no tab. */
	private watch(): void {
		const needed = [...this.entries.values()].some((entry) => !entry.shown)
		if (needed && !this.checkTimer) {
			this.checkTimer = setInterval(() => this.check(), this.options.checkMs ?? DEFAULT_CHECK_MS)
		} else if (!needed && this.checkTimer) {
			clearInterval(this.checkTimer)
			this.checkTimer = undefined
		}
	}
}
