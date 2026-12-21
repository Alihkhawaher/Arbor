// Fork: the speed of a long chat's data path, on a made-up chat. Runs only when asked:
//   ARBOR_BENCH=1 bunx vitest run src/components/chat/chat-view/fork-long-chat.bench.test.ts
// Results: fork/reviews/long-chat-speed-2026-12-21.md.
import { combineApiRequests } from "@shared/combineApiRequests"
import { combineCommandSequences } from "@shared/combineCommandSequences"
import type { ClineMessage } from "@shared/ExtensionMessage"
import { makeLongChat } from "@shared/fork-long-chat-fixture"
import { encodeStatePost, MessageDeltaTracker } from "@shared/fork-message-delta"
import { getApiMetrics, getLastApiReqTotalTokens } from "@shared/getApiMetrics"
import { describe, it } from "vitest"
import { applyStateMessages } from "@/context/fork-state-messages"
import { applyMessage, applyStateSnapshot, createReplicaState } from "./messageReducer"
import { filterVisibleMessages, groupLowStakesTools, groupMessages } from "./utils/messageUtils"

const RUNS = 15

function median(times: number[]): number {
	const sorted = [...times].sort((a, b) => a - b)
	return sorted[Math.floor(sorted.length / 2)]
}

function time(work: () => void): number {
	const times: number[] = []
	for (let i = 0; i < RUNS; i++) {
		const start = performance.now()
		work()
		times.push(performance.now() - start)
	}
	return median(times)
}

/** The rest of a state post, made up at about its real size: settings and 100 history rows. */
const REST_OF_STATE = {
	version: "4.1.30",
	apiConfiguration: { actModeApiProvider: "openai", actModeOpenAiModelId: "made-up" },
	taskHistory: Array.from({ length: 100 }, (_, i) => ({
		id: `task-${i}`,
		ts: 1_000 + i,
		task: `Made-up task number ${i} with a title of some length`,
		tokensIn: 1000,
		tokensOut: 100,
		totalCost: 0.1,
	})),
}

function chain(messages: ClineMessage[]) {
	const modified = combineApiRequests(combineCommandSequences(messages.slice(1)))
	getApiMetrics(modified)
	getLastApiReqTotalTokens(modified)
	return groupLowStakesTools(groupMessages(filterVisibleMessages(modified)))
}

describe.skipIf(!process.env.ARBOR_BENCH)("long chat bench", () => {
	for (const steps of [65, 260, 625]) {
		it(`${steps * 8 + 1} messages`, () => {
			const messages = makeLongChat(steps)
			const rows: string[] = []
			const report = (name: string, value: string) => rows.push(`| ${messages.length} | ${name} | ${value} |`)

			// The extension: a state post carries the whole chat.
			const state = { ...REST_OF_STATE, clineMessages: messages }
			let json = ""
			report("extension: JSON.stringify of a state post", `${time(() => (json = JSON.stringify(state))).toFixed(2)} ms`)
			report("bytes of a state post", `${(Buffer.byteLength(json, "utf8") / 1024).toFixed(0)} KiB`)

			// The page: parse it, merge it into the replica that already holds the chat.
			const held = applyStateSnapshot(createReplicaState(), messages, 1, 1)
			report("page: JSON.parse of a state post", `${time(() => JSON.parse(json)).toFixed(2)} ms`)
			let version = 2
			report(
				"page: merge a state post into the replica",
				`${time(() => {
					const parsed = JSON.parse(json).clineMessages as ClineMessage[]
					applyStateSnapshot(held, parsed, 1, version++)
				}).toFixed(2)} ms (parse included)`,
			)

			// Fork: a post with only what changed, here the last message, as while a reply streams.
			const tracker = new MessageDeltaTracker()
			const stamped = { ...state, epoch: 1, stateVersion: 1 }
			encodeStatePost(stamped, tracker)
			const last0 = messages.at(-1)!
			const versions = [0, 1].map((n) => ({
				...stamped,
				clineMessages: [...messages.slice(0, -1), { ...last0, text: `${last0.text}${n}`, seq: (last0.seq ?? 0) + 1 + n }],
			}))
			let flip = 0
			let deltaJson = ""
			report(
				"extension: a post with only what changed (one message)",
				`${time(() => (deltaJson = encodeStatePost(versions[flip++ % 2], tracker))).toFixed(2)} ms`,
			)
			report("bytes of that post", `${(Buffer.byteLength(deltaJson, "utf8") / 1024).toFixed(0)} KiB`)
			report(
				"page: parse and merge that post",
				`${time(() => applyStateMessages(held, { ...JSON.parse(deltaJson), stateVersion: version++ })).toFixed(2)} ms`,
			)

			// A streamed piece of the last message.
			const last = messages.at(-1)!
			report(
				"page: merge one streamed message",
				`${time(() => applyMessage(held, { ...last, text: `${last.text}x`, seq: (last.seq ?? 0) + 1 })).toFixed(3)} ms`,
			)

			// What ChatView works out again for every change of the chat.
			report("page: ChatView's combine, filter and group", `${time(() => chain(held.messages)).toFixed(2)} ms`)
			const sliced = held.messages.slice(1)
			const combined = combineApiRequests(combineCommandSequences(sliced))
			const visible = filterVisibleMessages(combined)
			const grouped = groupMessages(visible)
			report(
				"page: of which combine / metrics / filter / group / tool groups",
				[
					time(() => combineApiRequests(combineCommandSequences(sliced))),
					time(() => {
						getApiMetrics(combined)
						getLastApiReqTotalTokens(combined)
					}),
					time(() => filterVisibleMessages(combined)),
					time(() => groupMessages(visible)),
					time(() => groupLowStakesTools(grouped)),
				]
					.map((ms) => ms.toFixed(2))
					.join(" / ") + " ms",
			)

			console.log(rows.join("\n"))
		}, 600_000)
	}
})
