import { describe, expect, it } from "vitest"
import type { ClineMessage } from "@/shared/ExtensionMessage"
import { makeLongChat } from "@/shared/fork-long-chat-fixture"
import { encodeStatePost, MessageDeltaTracker } from "@/shared/fork-message-delta"

const message = (ts: number, seq: number, text = `m${ts}`): ClineMessage => ({
	ts,
	seq,
	epoch: 1,
	type: "say",
	say: "text",
	text,
})

describe("MessageDeltaTracker", () => {
	it("sends the whole chat first, then only what is new or changed", () => {
		const tracker = new MessageDeltaTracker()
		const a = message(1, 1)
		const b = message(2, 2)
		expect(tracker.next([a, b], 1)).toEqual({ kind: "full" })
		const b2 = message(2, 3, "changed")
		const c = message(3, 4)
		expect(tracker.next([a, b2, c], 1)).toEqual({ kind: "delta", delta: { epoch: 1, total: 3, messages: [b2, c] } })
		expect(tracker.next([a, b2, c], 1)).toEqual({ kind: "delta", delta: { epoch: 1, total: 3, messages: [] } })
	})

	it("sees a change of seq on the same object", () => {
		const tracker = new MessageDeltaTracker()
		const a = message(1, 1)
		tracker.next([a], 1)
		a.seq = 2
		expect(tracker.next([a], 1)).toEqual({ kind: "delta", delta: { epoch: 1, total: 1, messages: [a] } })
	})

	it("sends the whole chat after a new epoch, a shorter chat or another order", () => {
		const tracker = new MessageDeltaTracker()
		const [a, b, c] = [message(1, 1), message(2, 2), message(3, 3)]
		tracker.next([a, b, c], 1)
		expect(tracker.next([a, b, c], 2).kind).toBe("full")
		expect(tracker.next([a, b], 2).kind).toBe("full")
		expect(tracker.next([b, a], 2).kind).toBe("full")
		expect(tracker.next([b, a, c], 2).kind).toBe("delta")
	})

	it("sends the whole chat again after reset", () => {
		const tracker = new MessageDeltaTracker()
		tracker.next([message(1, 1)], 1)
		tracker.reset()
		expect(tracker.next([message(1, 1)], 1).kind).toBe("full")
	})
})

describe("encodeStatePost", () => {
	const state = (clineMessages: ClineMessage[], epoch?: number) => ({ clineMessages, epoch, stateVersion: 1, mode: "act" })

	it("leaves out the chat when only some messages changed, and keeps the rest of the state", () => {
		const tracker = new MessageDeltaTracker()
		const chat = makeLongChat(20)
		const first = JSON.parse(encodeStatePost(state(chat, 1), tracker))
		expect(first.clineMessages).toHaveLength(chat.length)
		expect(first.clineMessagesDelta).toBeUndefined()

		const last = { ...chat[chat.length - 1], text: "streamed", seq: 9999 }
		const json = encodeStatePost(state([...chat.slice(0, -1), last], 1), tracker)
		const post = JSON.parse(json)
		expect(post.clineMessages).toBeUndefined()
		expect(post.mode).toBe("act")
		expect(post.clineMessagesDelta).toEqual({ epoch: 1, total: chat.length, messages: [last] })
		expect(json.length).toBeLessThan(JSON.stringify(chat).length / 20)
	})

	it("always sends the whole chat without an epoch or a tracker", () => {
		const chat = [message(1, 1)]
		const tracker = new MessageDeltaTracker()
		encodeStatePost(state(chat), tracker)
		expect(JSON.parse(encodeStatePost(state(chat), tracker)).clineMessages).toHaveLength(1)
		expect(JSON.parse(encodeStatePost(state(chat, 1), undefined)).clineMessages).toHaveLength(1)
	})

	it("sends the whole chat after a post that could not be made", () => {
		const tracker = new MessageDeltaTracker()
		encodeStatePost(state([message(1, 1)], 1), tracker)
		const circular: Record<string, unknown> = {}
		circular.self = circular
		expect(() => encodeStatePost({ ...state([message(1, 1), message(2, 2)], 1), circular }, tracker)).toThrow()
		expect(JSON.parse(encodeStatePost(state([message(1, 1), message(2, 2)], 1), tracker)).clineMessages).toHaveLength(2)
	})
})
