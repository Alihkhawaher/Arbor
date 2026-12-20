// Fork: session messaging and continue timers, as tools for the model.
import * as fs from "node:fs"
import * as os from "node:os"
import * as path from "node:path"
import type { AgentTool, AgentToolContext } from "@cline/shared"
import { afterEach, beforeEach, describe, expect, it, type Mock, vi } from "vitest"
import {
	type ContinueTimer,
	createSessionTools,
	formatTimerDue,
	SdkContinueTimers,
	type SessionSummary,
} from "./sdk-session-tools"

const ctx = (sessionId: string): AgentToolContext => ({ agentId: "lead", iteration: 1, sessionId, conversationId: sessionId })

async function run(tool: AgentTool | undefined, input: unknown, sessionId = "me"): Promise<unknown> {
	if (!tool) {
		throw new Error("no such tool")
	}
	return tool.execute(input as never, ctx(sessionId))
}

describe("SdkContinueTimers", () => {
	let dir: string
	beforeEach(() => {
		vi.useFakeTimers()
		dir = fs.mkdtempSync(path.join(os.tmpdir(), "timers-"))
	})
	afterEach(() => {
		vi.useRealTimers()
		fs.rmSync(dir, { recursive: true, force: true })
	})

	it("fires a timer when it is due, once, and forgets it", async () => {
		const fired: ContinueTimer[] = []
		const timers = new SdkContinueTimers({ fire: (t) => fired.push(t) })
		timers.start()
		const timer = timers.add("s1", 60_000, "check the build")
		expect(timers.list("s1")).toEqual([timer])
		await vi.advanceTimersByTimeAsync(59_000)
		expect(fired).toEqual([])
		await vi.advanceTimersByTimeAsync(1_000)
		expect(fired).toEqual([timer])
		expect(timers.list()).toEqual([])
		expect(formatTimerDue(timer)).toContain("Your note: check the build")
		timers.dispose()
	})

	it("keeps timers in its file across a restart; one that came due meanwhile fires soon after", async () => {
		const storePath = path.join(dir, "fork", "continue-timers.json")
		const first = new SdkContinueTimers({ fire: () => {}, storePath })
		first.start()
		first.add("s1", 10_000, "later")
		first.add("s2", 3_600_000, "much later")
		first.dispose()

		await vi.advanceTimersByTimeAsync(60_000)
		const fired: ContinueTimer[] = []
		const second = new SdkContinueTimers({ fire: (t) => fired.push(t), storePath })
		expect(second.list().map((t) => t.note)).toEqual(["later", "much later"])
		second.start()
		await vi.advanceTimersByTimeAsync(5_000)
		expect(fired.map((t) => t.note)).toEqual(["later"])
		expect(JSON.parse(fs.readFileSync(storePath, "utf8"))).toHaveLength(1)
		second.dispose()
	})

	it("cancels a timer, only its own session's when one is given", () => {
		const timers = new SdkContinueTimers({ fire: () => {} })
		const timer = timers.add("s1", 60_000, "x")
		expect(timers.cancel(timer.id, "s2")).toBe(false)
		expect(timers.cancel(timer.id, "s1")).toBe(true)
		expect(timers.cancel(timer.id)).toBe(false)
	})

	it("limits how many timers a session has", () => {
		const timers = new SdkContinueTimers({ fire: () => {} })
		for (let i = 0; i < 10; i++) {
			timers.add("s1", 60_000, `t${i}`)
		}
		expect(() => timers.add("s1", 60_000, "one too many")).toThrow("already has 10 timers")
		expect(() => timers.add("s2", 60_000, "another session")).not.toThrow()
	})
})

describe("createSessionTools", () => {
	const sessions: SessionSummary[] = [
		{ id: "me", title: "My task", status: "running", displayed: true },
		{ id: "other", title: "Build the docs", status: "saved", displayed: false, cwd: "/work" },
	]
	let sendToSession: Mock<(toSessionId: string, text: string) => Promise<string>>
	let timers: SdkContinueTimers
	let tools: Map<string, AgentTool>

	beforeEach(() => {
		sendToSession = vi.fn(async () => "the task was resumed in the background")
		timers = new SdkContinueTimers({ fire: () => {} })
		tools = new Map(
			createSessionTools({ listSessions: async () => sessions, sendToSession, timers }).map((tool) => [tool.name, tool]),
		)
	})

	it("has the three tools", () => {
		expect([...tools.keys()]).toEqual(["list_sessions", "send_to_session", "continue_later"])
	})

	it("lists the sessions, marking the caller and its timers", async () => {
		timers.add("me", 600_000, "look at the deploy")
		const text = String(await run(tools.get("list_sessions"), {}))
		expect(text).toContain("Your session id: me")
		expect(text).toContain("- me (running, displayed, this is you): My task")
		expect(text).toContain("- other (saved): Build the docs [/work]")
		expect(text).toContain("look at the deploy")
	})

	it("sends a message that says who it is from and how to answer", async () => {
		const result = await run(tools.get("send_to_session"), { session_id: "other", message: "Docs are stale." })
		expect(result).toBe("Sent to other: the task was resumed in the background.")
		const [to, text] = sendToSession.mock.calls[0] as [string, string]
		expect(to).toBe("other")
		expect(text).toContain('[Message from session me ("My task")]')
		expect(text).toContain("Docs are stale.")
		expect(text).toContain('send_to_session with session_id "me"')
	})

	it("refuses a message to itself, and too many in a minute", async () => {
		await expect(run(tools.get("send_to_session"), { session_id: "me", message: "hi" })).rejects.toThrow("your own session")
		for (let i = 0; i < 6; i++) {
			await run(tools.get("send_to_session"), { session_id: "other", message: `m${i}` })
		}
		await expect(run(tools.get("send_to_session"), { session_id: "other", message: "m7" })).rejects.toThrow(
			"Wait for answers",
		)
	})

	it("sets a timer by minutes or by time, and cancels it", async () => {
		const set = String(await run(tools.get("continue_later"), { minutes: 10, note: "check CI" }))
		expect(set).toMatch(/^Timer t\w+ set/)
		const [timer] = timers.list("me")
		expect(timer?.note).toBe("check CI")
		expect((timer?.dueMs ?? 0) - Date.now()).toBeGreaterThan(9 * 60_000)

		const at = new Date(Date.now() + 3_600_000).toISOString()
		await run(tools.get("continue_later"), { at, note: "in an hour" })
		expect(timers.list("me")).toHaveLength(2)

		expect(await run(tools.get("continue_later"), { cancel: timer?.id })).toBe(`Cancelled timer ${timer?.id}.`)
		expect(timers.list("me")).toHaveLength(1)
	})

	it("refuses a time that has passed, one too far, or none", async () => {
		await expect(run(tools.get("continue_later"), { at: "2000-01-01T00:00:00Z" })).rejects.toThrow("passed")
		await expect(run(tools.get("continue_later"), { minutes: 8 * 24 * 60 })).rejects.toThrow("7 days")
		await expect(run(tools.get("continue_later"), { note: "x" })).rejects.toThrow('Give "minutes"')
	})
})
