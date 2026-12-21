// Fork: a state post sends only the chat messages that are new or changed since the last post to that page.
//
// A post carried the whole chat (6 MiB at 2,000 messages, built, sent and merged again two or more times a second
// while a reply streams). Now the first post to a page, and any post after the chat was replaced (a new epoch, a
// shorter or reordered list), carries it whole; every other post carries `clineMessagesDelta`: the messages added or
// changed since, and how many the chat holds. The page merges them as it merged a whole chat of the same epoch
// (by ts, the higher seq winning, never dropping one), so the result is the same. A page that finds itself short
// of messages after a delta asks for the whole state again (`getLatestState`).
import type { ClineMessage } from "./ExtensionMessage"

export interface ClineMessagesDelta {
	/** The epoch of the chat the messages belong to. */
	epoch: number
	/** How many messages the chat holds after this post. */
	total: number
	/** The messages added or changed since the last post to this page, in the chat's order. */
	messages: ClineMessage[]
}

export type MessagesPost = { kind: "full" } | { kind: "delta"; delta: ClineMessagesDelta }

/** What was last posted to one page. One per page (state stream). */
export class MessageDeltaTracker {
	private epoch: number | undefined
	/** By position: the ts, the object and its seq last posted. */
	private sentTs: number[] = []
	private sentRefs: ClineMessage[] = []
	private sentSeqs: (number | undefined)[] = []

	/**
	 * Works out what to post for `messages` at `epoch`, and records it as posted. The messages are compared by
	 * object and seq: the extension replaces a message's object (and stamps a new seq) whenever it changes.
	 */
	next(messages: readonly ClineMessage[], epoch: number): MessagesPost {
		const full = this.epoch !== epoch || messages.length < this.sentTs.length || !this.samePrefix(messages)
		const changed: ClineMessage[] = []
		if (!full) {
			for (let i = 0; i < messages.length; i++) {
				const message = messages[i]
				if (i >= this.sentRefs.length || this.sentRefs[i] !== message || this.sentSeqs[i] !== message.seq) {
					changed.push(message)
				}
			}
		}
		this.record(messages, epoch)
		return full ? { kind: "full" } : { kind: "delta", delta: { epoch, total: messages.length, messages: changed } }
	}

	/** Forgets what was posted, so the next post is whole. */
	reset(): void {
		this.epoch = undefined
		this.sentTs = []
		this.sentRefs = []
		this.sentSeqs = []
	}

	private samePrefix(messages: readonly ClineMessage[]): boolean {
		for (let i = 0; i < this.sentTs.length; i++) {
			if (messages[i].ts !== this.sentTs[i]) {
				return false
			}
		}
		return true
	}

	private record(messages: readonly ClineMessage[], epoch: number): void {
		this.epoch = epoch
		this.sentTs = messages.map((message) => message.ts)
		this.sentRefs = [...messages]
		this.sentSeqs = messages.map((message) => message.seq)
	}
}

/**
 * The JSON of a state post for one page: the whole chat, or only what changed. `state` is left as it is.
 * Without `epoch` (classic state) the chat always goes whole.
 */
export function encodeStatePost<T extends { clineMessages: ClineMessage[]; epoch?: number }>(
	state: T,
	tracker: MessageDeltaTracker | undefined,
): string {
	if (!tracker || state.epoch === undefined) {
		return JSON.stringify(state)
	}
	const post = tracker.next(state.clineMessages ?? [], state.epoch)
	try {
		if (post.kind === "full") {
			return JSON.stringify(state)
		}
		return JSON.stringify({ ...state, clineMessages: undefined, clineMessagesDelta: post.delta })
	} catch (error) {
		// Nothing went: the next post goes whole.
		tracker.reset()
		throw error
	}
}
