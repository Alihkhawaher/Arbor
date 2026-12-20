import * as fs from "node:fs"
import * as os from "node:os"
import * as path from "node:path"
import { createSessionCompactionState } from "@cline/core"
import type { MessageWithMetadata } from "@cline/shared"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { carryKeptCompaction, readKeptCompaction } from "./sdk-keep-compacted"

const chat: MessageWithMetadata[] = [
	{ role: "user", content: "task" },
	{ role: "assistant", content: "one" },
	{ role: "user", content: "more" },
	{ role: "assistant", content: "two" },
	{ role: "user", content: "edited later" },
	{ role: "assistant", content: "three" },
]
const summary: MessageWithMetadata = { role: "user", content: "Summary" }
const compacted = createSessionCompactionState({
	sourceMessages: chat,
	compactedMessages: [summary, chat[4], chat[5]] as MessageWithMetadata[],
	conversationId: "old",
})

describe("keep the compacted chat (fork keepCompacted)", () => {
	let dir: string
	let previous: string | undefined
	beforeEach(() => {
		previous = process.env.CLINE_DATA_DIR
		dir = fs.mkdtempSync(path.join(os.tmpdir(), "keep-compacted-"))
		process.env.CLINE_DATA_DIR = dir
	})
	afterEach(() => {
		if (previous === undefined) delete process.env.CLINE_DATA_DIR
		else process.env.CLINE_DATA_DIR = previous
		fs.rmSync(dir, { recursive: true, force: true })
	})

	const oldHost = {
		readMessages: vi.fn(async () => chat as never),
		readSessionCompactionState: vi.fn(async () => compacted),
	}

	it("reads the copy from the old session and hands the new session the part that fits", async () => {
		const kept = await readKeptCompaction(oldHost, "old")
		expect(kept?.state).toBe(compacted)
		const updateSessionCompactionState = vi.fn(async () => ({ updated: true }))
		const newHost = { readMessages: vi.fn(async () => chat.slice(0, 4) as never), updateSessionCompactionState }
		expect(await carryKeptCompaction(kept, newHost, "new")).toBe(true)
		expect(updateSessionCompactionState).toHaveBeenCalledWith(
			"new",
			expect.objectContaining({ conversation_id: "new", source_message_count: 4, messages: [summary] }),
		)
	})

	it("hands nothing over when the copy doesn't fit", async () => {
		const kept = await readKeptCompaction(oldHost, "old")
		const updateSessionCompactionState = vi.fn(async () => ({ updated: true }))
		const newHost = { readMessages: vi.fn(async () => chat.slice(0, 2) as never), updateSessionCompactionState }
		expect(await carryKeptCompaction(kept, newHost, "new")).toBe(false)
		expect(updateSessionCompactionState).not.toHaveBeenCalled()
	})

	it("reads nothing when the settings file turns it off, or the host can't", async () => {
		expect(await readKeptCompaction({ readMessages: oldHost.readMessages }, "old")).toBeUndefined()
		fs.mkdirSync(path.join(dir, "settings"))
		fs.writeFileSync(
			path.join(dir, "settings", "fix-cline-patches.json"),
			JSON.stringify({ cache: { keepCompacted: false } }),
		)
		expect(await readKeptCompaction(oldHost, "old")).toBeUndefined()
	})

	it("never throws", async () => {
		const broken = {
			readMessages: vi.fn(async () => {
				throw new Error("boom")
			}),
			readSessionCompactionState: vi.fn(async () => compacted),
		}
		expect(await readKeptCompaction(broken, "old")).toBeUndefined()
		const kept = await readKeptCompaction(oldHost, "old")
		expect(await carryKeptCompaction(kept, { ...broken, updateSessionCompactionState: vi.fn() }, "new")).toBe(false)
	})
})
