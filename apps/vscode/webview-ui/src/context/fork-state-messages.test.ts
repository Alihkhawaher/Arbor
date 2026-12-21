import type { ClineMessage, ExtensionState } from "@shared/ExtensionMessage"
import { makeLongChat } from "@shared/fork-long-chat-fixture"
import { encodeStatePost, MessageDeltaTracker } from "@shared/fork-message-delta"
import { describe, expect, it } from "vitest"
import {
	applyMessage,
	applyStateSnapshot,
	createReplicaState,
	mergeMessages,
	type ReplicaState,
} from "@/components/chat/chat-view/messageReducer"
import { applyStateMessages, applyWholeStateMessages } from "./fork-state-messages"

/** A small seeded random, so a failure can be run again. */
function random(seed: number) {
	let s = seed
	return () => {
		s = (s * 1103515245 + 12345) & 0x7fffffff
		return s / 0x7fffffff
	}
}

/** Plays a made-up session: messages added and changed (streamed), now and then a new epoch. */
function* session(seed: number, steps: number) {
	const next = random(seed)
	let epoch = 1
	let seq = 0
	let ts = 100
	let chat: ClineMessage[] = []
	for (let step = 0; step < steps; step++) {
		const roll = next()
		if (roll < 0.03) {
			epoch++
			chat = chat.slice(0, Math.floor(chat.length * next())).map((m) => ({ ...m, epoch, seq: ++seq }))
		} else if (roll < 0.5 || chat.length === 0) {
			chat = [...chat, { ts: ts++, seq: ++seq, epoch, type: "say", say: "text", text: `new ${step}`, partial: true }]
		} else {
			const at = chat.length - 1 - Math.floor(next() * Math.min(3, chat.length))
			chat = chat.map((m, i) => (i === at ? { ...m, text: `${m.text} more`, seq: ++seq, partial: next() < 0.5 } : m))
		}
		yield { chat, epoch, stateVersion: ++seq }
	}
}

const post = (json: string) => JSON.parse(json) as ExtensionState

describe("state posts with only what changed", () => {
	it("leave the page with the same chat as whole posts would", () => {
		for (let seed = 1; seed <= 20; seed++) {
			const tracker = new MessageDeltaTracker()
			let withDeltas = createReplicaState()
			let withWhole = createReplicaState()
			for (const { chat, epoch, stateVersion } of session(seed, 300)) {
				const state = { clineMessages: chat, epoch, stateVersion }
				const applied = applyStateMessages(withDeltas, post(encodeStatePost(state, tracker)))
				expect(applied.missing).toBe(false)
				withDeltas = applied.replica
				withWhole = applyStateSnapshot(withWhole, post(JSON.stringify(state)).clineMessages, epoch, stateVersion)
				expect(withDeltas.messages).toEqual(withWhole.messages)
			}
		}
	})

	it("are smaller than whole ones", () => {
		const tracker = new MessageDeltaTracker()
		const chat = makeLongChat(100)
		encodeStatePost({ clineMessages: chat, epoch: 1 }, tracker)
		const streamed = [...chat.slice(0, -1), { ...chat[chat.length - 1], text: "more", seq: 99_999 }]
		expect(encodeStatePost({ clineMessages: streamed, epoch: 1 }, tracker).length).toBeLessThan(2_000)
	})

	it("find a missed post and ask for the whole chat", () => {
		const tracker = new MessageDeltaTracker()
		const a: ClineMessage = { ts: 1, seq: 1, epoch: 1, type: "say", say: "text", text: "a" }
		const b: ClineMessage = { ts: 2, seq: 2, epoch: 1, type: "say", say: "text", text: "b" }
		const c: ClineMessage = { ts: 3, seq: 3, epoch: 1, type: "say", say: "text", text: "c" }
		let page = applyStateMessages(
			createReplicaState(),
			post(encodeStatePost({ clineMessages: [a], epoch: 1, stateVersion: 1 }, tracker)),
		)
		// The post with b never arrives.
		encodeStatePost({ clineMessages: [a, b], epoch: 1, stateVersion: 2 }, tracker)
		page = applyStateMessages(
			page.replica,
			post(encodeStatePost({ clineMessages: [a, b, c], epoch: 1, stateVersion: 3 }, tracker)),
		)
		expect(page.missing).toBe(true)
		// The whole state puts it right, in order, keeping a newer copy the page holds.
		const c2 = { ...c, text: "c, newer", seq: 9 }
		const held = applyStateSnapshot(page.replica, [c2], 1, 5)
		const whole = applyWholeStateMessages(held, post(JSON.stringify({ clineMessages: [a, b, c], epoch: 1, stateVersion: 4 })))
		expect(whole.messages.map((m) => m.text)).toEqual(["a", "b", "c, newer"])
		expect(whole.epoch).toBe(1)
		expect(whole.transcriptCarriedForward).toBeFalsy()
	})

	it("ask for the whole chat when the post that started it was missed", () => {
		const a: ClineMessage = { ts: 1, seq: 1, epoch: 2, type: "say", say: "text", text: "a" }
		const held = applyStateSnapshot(createReplicaState(), [{ ...a, epoch: 1 }], 1, 1)
		const delta = { epoch: 2, total: 1, messages: [a] }
		const result = applyStateMessages(held, {
			clineMessagesDelta: delta,
			epoch: 2,
			stateVersion: 2,
		} as unknown as ExtensionState)
		expect(result.missing).toBe(true)
		expect(result.replica).toBe(held)
		// A streamed message of the new chat came first: the page still shows the old one.
		const carried = applyStateMessages(applyMessage(held, { ...a, ts: 5 }), {
			clineMessagesDelta: delta,
			epoch: 2,
			stateVersion: 3,
		} as unknown as ExtensionState)
		expect(carried.missing).toBe(true)
		// A post of a chat the page has left is dropped.
		const stale = applyStateMessages(applyMessage(held, { ...a, epoch: 3 }), {
			clineMessagesDelta: delta,
			epoch: 2,
			stateVersion: 3,
		} as unknown as ExtensionState)
		expect(stale.missing).toBe(false)
	})

	it("merge their messages even after a newer post, each by its seq", () => {
		const a: ClineMessage = { ts: 1, seq: 1, epoch: 1, type: "say", say: "text", text: "a", partial: true }
		const page = applyStateSnapshot(createReplicaState(), [a], 1, 10)
		const final = { ...a, seq: 5, partial: false, text: "a, final" }
		const older = { ...a, seq: 0, text: "a, older" }
		const late = { clineMessagesDelta: { epoch: 1, total: 1, messages: [final] }, epoch: 1, stateVersion: 4 }
		const applied = applyStateMessages(page, late as unknown as ExtensionState)
		expect(applied.replica.messages).toEqual([final])
		expect(applied.replica.stateVersion).toBe(10)
		const stale = { clineMessagesDelta: { epoch: 1, total: 1, messages: [older] }, epoch: 1, stateVersion: 3 }
		expect(applyStateMessages(applied.replica, stale as unknown as ExtensionState).replica.messages).toEqual([final])
	})

	it("keep the objects of the messages that did not change", () => {
		const tracker = new MessageDeltaTracker()
		const chat = makeLongChat(10)
		const page = applyStateMessages(
			createReplicaState(),
			post(encodeStatePost({ clineMessages: chat, epoch: 1, stateVersion: 1 }, tracker)),
		)
		const streamed = [...chat.slice(0, -1), { ...chat[chat.length - 1], text: "more", seq: 99_999 }]
		const after = applyStateMessages(
			page.replica,
			post(encodeStatePost({ clineMessages: streamed, epoch: 1, stateVersion: 2 }, tracker)),
		)
		expect(after.replica.messages.slice(0, -1).every((m, i) => m === page.replica.messages[i])).toBe(true)
		expect(after.replica.messages.at(-1)?.text).toBe("more")
	})
})

describe("mergeMessages", () => {
	it("gives what applyMessage one at a time gives", () => {
		for (let seed = 1; seed <= 30; seed++) {
			const next = random(seed)
			let state: ReplicaState = { ...createReplicaState(), epoch: 2 }
			for (let round = 0; round < 20; round++) {
				const incoming: ClineMessage[] = Array.from({ length: Math.floor(next() * 30) }, () => ({
					ts: Math.floor(next() * 40),
					seq: Math.floor(next() * 50),
					epoch: [1, 2, 2, 2, 3][Math.floor(next() * 5)],
					type: "say",
					say: "text",
					text: `t${Math.floor(next() * 1000)}`,
				}))
				let oneByOne = state
				for (const message of incoming) {
					oneByOne = applyMessage(oneByOne, message)
				}
				const merged = mergeMessages(state, incoming)
				expect(merged.messages).toEqual(oneByOne.messages)
				expect(merged.epoch).toBe(oneByOne.epoch)
				expect([...merged.seqByTs]).toEqual([...oneByOne.seqByTs])
				state = merged
			}
		}
	})

	it("returns the same state when nothing changes", () => {
		const state = createReplicaState()
		expect(mergeMessages(state, [])).toBe(state)
		const old: ClineMessage = { ts: 1, seq: 1, epoch: -1, type: "say", say: "text" }
		expect(mergeMessages(state, [old])).toBe(state)
	})
})
