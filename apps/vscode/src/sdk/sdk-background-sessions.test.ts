// Fork: background sessions. A task left while it works goes on; its approvals wait for the user.
import type { CoreSessionEvent } from "@cline/core"
import { afterEach, beforeEach, describe, expect, it, type Mock, vi } from "vitest"
import type { ActiveSession } from "./cline-session-factory"
import { SdkBackgroundSessions } from "./sdk-background-sessions"
import type { SdkSessionHost } from "./session-host"

function fakeSession(sessionId: string, isRunning = true) {
	const send = vi.fn(async (_input: { sessionId: string; prompt?: string; delivery?: string }) => undefined)
	const abort = vi.fn(async () => {})
	const session: ActiveSession = {
		sessionId,
		sdkHost: { send, abort } as unknown as SdkSessionHost,
		unsubscribe: () => {},
		isRunning,
		queuedPromptCount: 0,
	}
	return { session, send, abort }
}

const status = (sessionId: string, value: string): CoreSessionEvent => ({
	type: "status",
	payload: { sessionId, status: value },
})

function approval(sessionId: string, toolName = "editor") {
	return {
		sessionId,
		agentId: "lead",
		conversationId: sessionId,
		iteration: 1,
		toolCallId: "call-1",
		toolName,
		input: {},
		policy: {},
	}
}

describe("SdkBackgroundSessions", () => {
	let stop: Mock<(session: ActiveSession, reason: string) => Promise<void>>
	let notifyWaiting: Mock<(sessionId: string, what: string) => void>
	let onStopped: Mock<(session: ActiveSession) => void>
	let onChange: Mock<() => void>
	let background: SdkBackgroundSessions

	beforeEach(() => {
		vi.useFakeTimers()
		stop = vi.fn(async () => {})
		notifyWaiting = vi.fn()
		onStopped = vi.fn()
		onChange = vi.fn()
		background = new SdkBackgroundSessions({ stop, notifyWaiting, onStopped, onChange, idleStopMs: 1_000 })
	})

	afterEach(() => {
		background.dispose()
		vi.useRealTimers()
	})

	it("keeps a working session and follows its status", () => {
		const { session } = fakeSession("s1")
		background.park(session)
		expect(background.get("s1")?.status).toBe("running")
		background.observe(status("s1", "idle"))
		expect(background.get("s1")?.status).toBe("idle")
		expect(session.isRunning).toBe(false)
		background.observe(status("s1", "running"))
		expect(background.get("s1")?.status).toBe("running")
		background.observe(status("other", "idle"))
		expect(onChange).toHaveBeenCalled()
	})

	it("stops an idle session after a while, and not one that started again", async () => {
		const { session } = fakeSession("s1")
		background.park(session)
		background.observe(status("s1", "idle"))
		await vi.advanceTimersByTimeAsync(500)
		background.observe(status("s1", "running"))
		await vi.advanceTimersByTimeAsync(2_000)
		expect(stop).not.toHaveBeenCalled()
		background.observe(status("s1", "idle"))
		await vi.advanceTimersByTimeAsync(1_000)
		expect(stop).toHaveBeenCalledWith(session, "background idle")
		expect(background.has("s1")).toBe(false)
		expect(onStopped).toHaveBeenCalledWith(session)
	})

	it("keeps an idle lead whose teammates still run", async () => {
		const { session } = fakeSession("s1")
		background.park(session)
		const progress = (active: string[]) =>
			({
				type: "team_progress",
				payload: {
					sessionId: "s1",
					teamName: "crew",
					lifecycle: {},
					summary: { members: { teammateCount: 2 }, runs: { activeRunIds: active } },
				},
			}) as unknown as CoreSessionEvent
		background.observe(progress(["run-1"]))
		background.observe(status("s1", "idle"))
		await vi.advanceTimersByTimeAsync(2_000)
		expect(stop).not.toHaveBeenCalled()
		background.observe(progress([]))
		background.observe(status("s1", "running"))
		background.observe(status("s1", "idle"))
		await vi.advanceTimersByTimeAsync(1_000)
		expect(stop).toHaveBeenCalledWith(session, "background idle")
	})

	it("forgets a session that ended", () => {
		const { session } = fakeSession("s1")
		background.park(session)
		background.observe({ type: "ended", payload: { sessionId: "s1", reason: "x", ts: 1 } })
		expect(background.has("s1")).toBe(false)
		background.park(session)
		background.observe(status("s1", "completed"))
		expect(background.has("s1")).toBe(false)
	})

	it("approves at once what the settings approve, and keeps the rest waiting for the user", async () => {
		const { session } = fakeSession("s1")
		background.park(session)
		await expect(background.requestApproval(approval("s1", "read_files"), true)).resolves.toEqual({ approved: true })
		expect(background.requestApproval(approval("not-parked"), false)).toBeUndefined()

		const pending = background.requestApproval(approval("s1"), false)
		expect(background.get("s1")?.status).toBe("waiting")
		expect(background.get("s1")?.waiting).toHaveLength(1)
		expect(notifyWaiting).toHaveBeenCalledWith("s1", "wants to use editor")
		// A running status doesn't hide that it waits for the user.
		background.observe(status("s1", "running"))
		expect(background.get("s1")?.status).toBe("waiting")

		const entry = background.take("s1")
		expect(entry?.waiting).toHaveLength(1)
		const waiting = entry?.waiting[0]
		if (waiting?.kind !== "approval") {
			throw new Error("expected an approval")
		}
		waiting.resolve({ approved: true })
		await expect(pending).resolves.toEqual({ approved: true })
		expect(entry?.waiting).toHaveLength(0)
	})

	it("keeps a question waiting", async () => {
		const { session } = fakeSession("s1")
		background.park(session)
		const answer = background.askQuestion("s1", "Which one?", ["a", "b"])
		const entry = background.take("s1")
		const waiting = entry?.waiting[0]
		if (waiting?.kind !== "question") {
			throw new Error("expected a question")
		}
		expect(waiting.options).toEqual(["a", "b"])
		waiting.resolve("b")
		await expect(answer).resolves.toBe("b")
	})

	it("parks with what waited in the displayed task", () => {
		const { session } = fakeSession("s1")
		const resolve = vi.fn()
		background.park(session, [{ kind: "approval", request: approval("s1"), resolve }])
		expect(background.get("s1")?.status).toBe("waiting")
		expect(notifyWaiting).toHaveBeenCalledTimes(1)
	})

	it("queues a message while working, and starts a turn when idle", () => {
		const { session, send } = fakeSession("s1")
		background.park(session)
		expect(background.deliver("s1", "first")).toBe(true)
		expect(send).toHaveBeenLastCalledWith({ sessionId: "s1", prompt: "first", delivery: "queue" })
		background.observe(status("s1", "idle"))
		expect(background.deliver("s1", "second")).toBe(true)
		expect(send).toHaveBeenLastCalledWith({ sessionId: "s1", prompt: "second" })
		expect(background.get("s1")?.status).toBe("running")
		expect(background.deliver("nope", "x")).toBe(false)
	})

	it("stops a session for the user, refusing what waited", async () => {
		const { session, abort } = fakeSession("s1")
		background.park(session)
		const pending = background.requestApproval(approval("s1"), false)
		await expect(background.stop("s1")).resolves.toBe(true)
		await expect(pending).resolves.toEqual({ approved: false, reason: "The user stopped this task." })
		expect(abort).toHaveBeenCalled()
		expect(stop).toHaveBeenCalledWith(session, "background stop")
		expect(background.has("s1")).toBe(false)
		await expect(background.stop("s1")).resolves.toBe(false)
	})

	it("puts back a session taken a moment ago", () => {
		const { session } = fakeSession("s1")
		background.park(session)
		const entry = background.take("s1")
		expect(background.has("s1")).toBe(false)
		if (!entry) {
			throw new Error("expected the entry")
		}
		background.putBack(entry)
		expect(background.get("s1")).toBe(entry)
	})

	it("counts the tokens of a parked session", () => {
		const onUsage = vi.fn()
		const counted = new SdkBackgroundSessions({ stop, onUsage })
		const { session } = fakeSession("s1")
		counted.park(session)
		counted.observe({
			type: "agent_event",
			payload: {
				sessionId: "s1",
				event: { type: "usage", inputTokens: 100, outputTokens: 10, cacheReadTokens: 40, totalCost: 0.5 },
			},
		} as CoreSessionEvent)
		expect(onUsage).toHaveBeenCalledWith("s1", {
			tokensIn: 60,
			tokensOut: 10,
			cacheReads: 40,
			cacheWrites: 0,
			totalCost: 0.5,
		})
		counted.dispose()
	})
})
