/**
 * Fork: runs a reload that many events ask for, without letting the reloads pile up.
 *
 * Only one runs at a time. Requests that come while it runs lead to one more run after it, not one each,
 * and a slow reload makes the next one wait longer, so it can never keep the extension host busy.
 */

/** After a reload that took T, the next one starts no sooner than this many times T. */
const REST_FACTOR = 4

export class CoalescedReload {
	private timer: ReturnType<typeof setTimeout> | undefined
	private running: Promise<void> | undefined
	private requestedWhileRunning = false
	private lastRunMs = 0
	private disposed = false

	constructor(
		private readonly run: () => Promise<void>,
		private readonly debounceMs: number,
	) {}

	/** Reloads soon. */
	request(): void {
		if (this.disposed || this.timer) {
			return
		}
		if (this.running) {
			this.requestedWhileRunning = true
			return
		}
		this.timer = setTimeout(
			() => {
				this.timer = undefined
				void this.now().catch(() => undefined)
			},
			Math.max(this.debounceMs, this.lastRunMs * REST_FACTOR),
		)
	}

	/** Reloads at once, or joins the reload that is running. */
	now(): Promise<void> {
		if (this.running) {
			return this.running
		}
		this.clearTimer()
		this.running = this.start()
		return this.running
	}

	dispose(): void {
		this.disposed = true
		this.clearTimer()
	}

	private async start(): Promise<void> {
		const startedAt = performance.now()
		try {
			// Never finishes before now() has stored the promise, even if run() throws at once.
			await Promise.resolve()
			await this.run()
		} finally {
			this.lastRunMs = performance.now() - startedAt
			this.running = undefined
			if (this.requestedWhileRunning) {
				this.requestedWhileRunning = false
				this.request()
			}
		}
	}

	private clearTimer(): void {
		if (this.timer) {
			clearTimeout(this.timer)
			this.timer = undefined
		}
	}
}
