// Fork: the compaction row says why a compaction was skipped, marks a basic fallback, and shows overflow recovery
// (it was raw slugs such as overflow-recovery-compacted). The compaction review of 2026-12-21, item 9.
import { describe, expect, it } from "vitest"
import { parseCompactionNoticeMetadata } from "./message-translator"

describe("compaction notices", () => {
	it("carries the reason a compaction was skipped", () => {
		expect(
			parseCompactionNoticeMetadata({
				kind: "auto_compaction",
				phase: "skipped",
				skipReason: "the chat is too short to compact",
			}),
		).toEqual({ status: "skipped", mode: "auto", reason: "the chat is too short to compact" })
	})

	it("marks basic compaction standing in for a failed summary", () => {
		expect(parseCompactionNoticeMetadata({ kind: "auto_compaction", phase: "completed", fallback: true })).toMatchObject({
			status: "completed",
			fallback: true,
		})
	})

	it("turns overflow-recovery notices into compaction rows", () => {
		expect(parseCompactionNoticeMetadata({ kind: "overflow_recovery_compaction", phase: "started" })).toEqual({
			status: "started",
			mode: "auto",
			recovery: true,
		})
		expect(
			parseCompactionNoticeMetadata({ kind: "overflow_recovery_compaction", phase: "completed", tokensBefore: 10 }),
		).toMatchObject({ status: "completed", recovery: true, tokensBefore: 10 })
	})

	it("leaves other notices alone", () => {
		expect(parseCompactionNoticeMetadata({ kind: "context_overflow_recovery", phase: "started" })).toBeUndefined()
	})
})
