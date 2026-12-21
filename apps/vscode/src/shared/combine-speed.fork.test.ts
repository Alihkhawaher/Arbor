// Fork: combineApiRequests and combineCommandSequences were made linear; they must give what Cline's gave.
import { describe, it } from "bun:test"
import { strict as assert } from "node:assert"
import { combineApiRequests } from "./combineApiRequests"
import { COMMAND_OUTPUT_STRING, combineCommandSequences } from "./combineCommandSequences"
import type { ClineMessage } from "./ExtensionMessage"

/** Cline 4.1.30's combineApiRequests, as it was. */
function clineCombineApiRequests(messages: ClineMessage[]): ClineMessage[] {
	const combined: ClineMessage[] = []
	for (let i = 0; i < messages.length; i++) {
		if (messages[i].type === "say" && messages[i].say === "api_req_started") {
			let started: Record<string, unknown>
			try {
				started = JSON.parse(messages[i].text || "{}")
			} catch {
				continue
			}
			let j = i + 1
			while (j < messages.length) {
				if (messages[j].type === "say" && messages[j].say === "api_req_finished") {
					let finished: Record<string, unknown>
					try {
						finished = JSON.parse(messages[j].text || "{}")
					} catch {
						finished = {}
					}
					combined.push({ ...messages[i], text: JSON.stringify({ ...started, ...finished }) })
					i = j
					break
				}
				j++
			}
			if (j === messages.length) {
				combined.push(messages[i])
			}
		}
	}
	return messages
		.filter((msg) => !(msg.type === "say" && msg.say === "api_req_finished"))
		.map((msg) =>
			msg.type === "say" && msg.say === "api_req_started" ? combined.find((req) => req.ts === msg.ts) || msg : msg,
		)
}

/** Cline 4.1.30's combineCommandSequences, as it was. */
function clineCombineCommandSequences(messages: ClineMessage[]): ClineMessage[] {
	const combined: ClineMessage[] = []
	for (let i = 0; i < messages.length; i++) {
		if (messages[i].ask === "command" || messages[i].say === "command") {
			let text = messages[i].text || ""
			let didAddOutput = false
			let j = i + 1
			while (j < messages.length) {
				if (messages[j].ask === "command" || messages[j].say === "command") {
					break
				}
				if (messages[j].ask === "command_output" || messages[j].say === "command_output") {
					if (!didAddOutput) {
						text += `\n${COMMAND_OUTPUT_STRING}`
						didAddOutput = true
					}
					const output = messages[j].text || ""
					if (output.length > 0) {
						text += `\n${output}`
					}
				}
				j++
			}
			combined.push({ ...messages[i], text })
			i = j - 1
		}
	}
	return messages
		.filter((msg) => !(msg.ask === "command_output" || msg.say === "command_output"))
		.map((msg) => (msg.ask === "command" || msg.say === "command" ? combined.find((cmd) => cmd.ts === msg.ts) || msg : msg))
}

function random(seed: number) {
	let s = seed
	return () => {
		s = (s * 1103515245 + 12345) & 0x7fffffff
		return s / 0x7fffffff
	}
}

const KINDS: Partial<ClineMessage>[] = [
	{ type: "say", say: "api_req_started", text: '{"tokensIn":1}' },
	{ type: "say", say: "api_req_started", text: "not json" },
	{ type: "say", say: "api_req_finished", text: '{"cost":0.5}' },
	{ type: "say", say: "api_req_finished", text: "not json" },
	{ type: "say", say: "text", text: "hello" },
	{ type: "ask", ask: "command", text: "ls" },
	{ type: "say", say: "command", text: "dir" },
	{ type: "ask", ask: "command_output", text: "out" },
	{ type: "say", say: "command_output", text: "" },
]

describe("combine functions, made linear", () => {
	it("give what Cline's gave", () => {
		for (let seed = 1; seed <= 300; seed++) {
			const next = random(seed)
			const messages = Array.from({ length: Math.floor(next() * 40) }, (_, i) => ({
				...KINDS[Math.floor(next() * KINDS.length)],
				// Now and then the same ts twice.
				ts: next() < 0.1 ? Math.max(0, i - 1) : i,
			})) as ClineMessage[]
			assert.deepEqual(combineApiRequests(messages), clineCombineApiRequests(messages))
			assert.deepEqual(combineCommandSequences(messages), clineCombineCommandSequences(messages))
		}
	})
})
