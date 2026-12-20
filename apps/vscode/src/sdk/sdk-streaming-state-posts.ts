/**
 * Fork: state posts while a reply streams.
 *
 * A state post builds and sends the whole chat, and one was made for every piece of streamed text, up to
 * 20 a second. The text itself reaches the chat by the partial-message stream, so in a long chat, where a
 * post is slow, these can wait: after a post that took T, the next streaming one starts no sooner than
 * REST_FACTOR times T later, up to MAX_REST_MS. Every other post is as quick as ever.
 */

const REST_FACTOR = 4
const MAX_REST_MS = 500

export class SdkStreamingStatePosts {
	private timer: ReturnType<typeof setTimeout> | undefined
	private building = false
	private requestedWhileBuilding = false
	private lastMs = 0
	private lastEndedAt = Number.NEGATIVE_INFINITY
	private disposed = false

	constructor(private readonly post: () => void) {}

	/** Asks for a post for streamed text. */
	request(): void {
		if (this.disposed || this.timer) {
			return
		}
		if (this.building) {
			this.requestedWhileBuilding = true
			return
		}
		const wait = this.lastEndedAt + Math.min(MAX_REST_MS, this.lastMs * REST_FACTOR) - performance.now()
		if (wait <= 0) {
			this.post()
			return
		}
		this.timer = setTimeout(() => {
			this.timer = undefined
			this.post()
		}, wait)
	}

	/** Runs a post's build, whoever asked for it, and times it. */
	async track(build: () => Promise<void>): Promise<void> {
		// This post carries what a waiting one would have.
		this.clearTimer()
		this.building = true
		const startedAt = performance.now()
		try {
			await build()
		} finally {
			this.lastEndedAt = performance.now()
			this.lastMs = this.lastEndedAt - startedAt
			this.building = false
			if (this.requestedWhileBuilding) {
				this.requestedWhileBuilding = false
				this.request()
			}
		}
	}

	dispose(): void {
		this.disposed = true
		this.clearTimer()
	}

	private clearTimer(): void {
		clearTimeout(this.timer)
		this.timer = undefined
	}
}
