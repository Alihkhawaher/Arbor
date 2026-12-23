import * as fs from "node:fs"
import * as os from "node:os"
import * as path from "node:path"
import { afterEach, describe, expect, it, vi } from "vitest"
import { formatEndedCommand, SdkContinueTriggers } from "./sdk-continue-triggers"
import { SdkForegroundCommandCoordinator } from "./sdk-foreground-command-coordinator"

const ended = {
	sessionId: "task-1",
	toolCallId: "call-1",
	command: "npm run build",
	logPath: "/logs/build.log",
	outcome: "Command exited with code 0",
}

const dirs: string[] = []
function tempStore(): string {
	const dir = fs.mkdtempSync(path.join(os.tmpdir(), "continue-triggers-"))
	dirs.push(dir)
	return path.join(dir, "fork", "continue-triggers.json")
}

afterEach(() => {
	for (const dir of dirs.splice(0)) fs.rmSync(dir, { recursive: true, force: true })
})

describe("formatEndedCommand", () => {
	it("says which command ended, how, and where its output is", () => {
		const text = formatEndedCommand(ended)
		expect(text).toContain("[Continue trigger] A command you left running has ended.")
		expect(text).toContain("Command: npm run build")
		expect(text).toContain("How it ended: Command exited with code 0")
		expect(text).toContain("Full output: /logs/build.log")
	})
})

describe("SdkContinueTriggers", () => {
	it("delivers at once to the displayed task", async () => {
		const deliver = vi.fn(async () => true)
		const notify = vi.fn()
		const triggers = new SdkContinueTriggers({ deliver, notify })
		await triggers.wake("task-1", "hello", "summary")
		expect(deliver).toHaveBeenCalledWith("task-1", "hello")
		expect(notify).not.toHaveBeenCalled()
		expect(triggers.waitingFor("task-1")).toEqual([])
	})

	it("keeps the message for a task that isn't displayed, tells the user, and delivers when it is shown", async () => {
		let displayed = "task-2"
		const deliver = vi.fn(async (taskId: string) => taskId === displayed)
		const notify = vi.fn()
		const triggers = new SdkContinueTriggers({ deliver, notify, now: () => 5 })
		await triggers.wake("task-1", "first", "s1")
		await triggers.wake("task-1", "second", "s2")
		expect(notify).toHaveBeenCalledWith("task-1", "s1")
		expect(triggers.waitingFor("task-1").map((m) => m.text)).toEqual(["first", "second"])

		displayed = "task-1"
		await triggers.taskShown("task-1")
		expect(deliver).toHaveBeenLastCalledWith("task-1", "first\n\nsecond")
		expect(triggers.waitingFor("task-1")).toEqual([])
	})

	it("keeps the messages again when the task is shown but delivery fails", async () => {
		const deliver = vi.fn(async () => false)
		const triggers = new SdkContinueTriggers({ deliver })
		await triggers.wake("task-1", "first", "s1")
		await triggers.taskShown("task-1")
		expect(triggers.waitingFor("task-1").map((m) => m.text)).toEqual(["first"])
	})

	it("keeps waiting messages across a reload, in its file", async () => {
		const storePath = tempStore()
		const first = new SdkContinueTriggers({ deliver: async () => false, storePath })
		await first.wake("task-1", "kept", "s")
		const second = new SdkContinueTriggers({ deliver: async () => false, storePath })
		expect(second.waitingFor("task-1").map((m) => m.text)).toEqual(["kept"])
	})

	it("never throws when delivery throws, and keeps the message", async () => {
		const triggers = new SdkContinueTriggers({
			deliver: async () => {
				throw new Error("boom")
			},
		})
		await triggers.wake("task-1", "kept", "s")
		expect(triggers.waitingFor("task-1")).toHaveLength(1)
	})

	it("turns an ended command into a message for its task", async () => {
		const deliver = vi.fn(async () => true)
		const triggers = new SdkContinueTriggers({ deliver })
		triggers.commandEnded(ended)
		await vi.waitFor(() => expect(deliver).toHaveBeenCalledWith("task-1", formatEndedCommand(ended)))
	})

	it("ignores an ended command without a session", () => {
		const deliver = vi.fn(async () => true)
		const triggers = new SdkContinueTriggers({ deliver })
		triggers.commandEnded({ ...ended, sessionId: undefined })
		expect(deliver).not.toHaveBeenCalled()
	})
})

describe("SdkForegroundCommandCoordinator, Arbor's additions", () => {
	it("passes an ended command on, and survives a throwing listener", () => {
		const onCommandEnded = vi.fn(() => {
			throw new Error("boom")
		})
		const coordinator = new SdkForegroundCommandCoordinator({ onCommandEnded })
		expect(() => coordinator.commandEnded(ended)).not.toThrow()
		expect(onCommandEnded).toHaveBeenCalledWith(ended)
	})

	it("gives background commands the Proceed While Running button", () => {
		const coordinator = new SdkForegroundCommandCoordinator()
		const controller = coordinator.executionController()
		const detach = vi.fn(() => true)
		const unregister = controller.register({ executionId: "e1", sessionId: "task-1", detach })
		expect(coordinator.isRunning).toBe(true)
		expect(coordinator.proceedWhileRunning()).toBe(1)
		expect(detach).toHaveBeenCalledTimes(1)
		unregister()
		expect(coordinator.isRunning).toBe(false)
		expect(controller.proceedWhileRunning("task-1")).toBe(0)
	})
})
