// Fork: background sessions. A pending approval can be lifted off the displayed task and shown again later,
// and "Proceed While Running" only lets go of the displayed task's commands.
import { describe, expect, it, vi } from "vitest"
import { SdkForegroundCommandCoordinator } from "./sdk-foreground-command-coordinator"
import { SdkInteractionCoordinator } from "./sdk-interaction-coordinator"
import { SdkMessageCoordinator } from "./sdk-message-coordinator"

vi.mock("@/shared/services/Logger", () => ({
	Logger: { debug: vi.fn(), error: vi.fn(), log: vi.fn(), warn: vi.fn() },
}))

function interactions() {
	return new SdkInteractionCoordinator({
		messages: new SdkMessageCoordinator({ getTask: () => undefined }),
		getSessionId: () => "s1",
		postStateToWebview: async () => {},
	})
}

const request = {
	sessionId: "s1",
	agentId: "lead",
	conversationId: "s1",
	iteration: 1,
	toolCallId: "call-1",
	toolName: "editor",
	input: { path: "/a.ts" },
	policy: {},
}

describe("SdkInteractionCoordinator.detachPending", () => {
	it("takes a pending approval off without answering it; it's answered later through resolve", async () => {
		const coordinator = interactions()
		const approval = coordinator.handleRequestToolApproval(request)
		await vi.waitFor(() => expect(coordinator.hasPendingInteraction()).toBe(true))
		const detached = coordinator.detachPending()
		expect(coordinator.hasPendingInteraction()).toBe(false)
		expect(coordinator.resolvePendingToolApproval(undefined, "yesButtonClicked")).toBe(false)
		if (detached?.kind !== "approval") {
			throw new Error("expected an approval")
		}
		expect(detached.request).toBe(request)
		detached.resolve({ approved: true })
		await expect(approval).resolves.toEqual({ approved: true })
	})

	it("takes a pending question off; nothing is left to clear", async () => {
		const coordinator = interactions()
		const answer = coordinator.handleAskQuestion("Which?", ["a", "b"], undefined)
		const detached = coordinator.detachPending()
		if (detached?.kind !== "question") {
			throw new Error("expected a question")
		}
		expect(detached).toMatchObject({ question: "Which?", options: ["a", "b"] })
		coordinator.clearPending("Task switched")
		detached.resolve("b")
		await expect(answer).resolves.toBe("b")
		expect(coordinator.detachPending()).toBeUndefined()
	})

	it("says whether the settings approve a tool", () => {
		const coordinator = new SdkInteractionCoordinator({
			messages: new SdkMessageCoordinator({ getTask: () => undefined }),
			getSessionId: () => "s1",
			postStateToWebview: async () => {},
			shouldAutoApproveTool: (r) => r.toolName === "read_files",
		})
		expect(coordinator.isAutoApproved({ ...request, toolName: "read_files" })).toBe(true)
		expect(coordinator.isAutoApproved(request)).toBe(false)
		expect(coordinator.isAutoApproved({ ...request, policy: { autoApprove: true } })).toBe(true)
	})
})

describe("SdkForegroundCommandCoordinator per session", () => {
	it("lets go of the given session's commands only", () => {
		const coordinator = new SdkForegroundCommandCoordinator()
		const shown = vi.fn()
		const background = vi.fn()
		coordinator.register({ detach: shown, sessionId: "shown" })
		coordinator.register({ detach: background, sessionId: "background" })
		expect(coordinator.isRunningFor("shown")).toBe(true)
		expect(coordinator.isRunningFor("other")).toBe(false)
		expect(coordinator.proceedWhileRunning("shown")).toBe(1)
		expect(shown).toHaveBeenCalledOnce()
		expect(background).not.toHaveBeenCalled()
	})

	it("lists commands left running until they end", () => {
		const changed = vi.fn()
		const ended = vi.fn()
		const coordinator = new SdkForegroundCommandCoordinator({ onLeftRunningChanged: changed, onCommandEnded: ended })
		coordinator.commandDetached({ sessionId: "s1", command: "npm run dev", logPath: "/tmp/dev.log", sinceMs: 5 })
		coordinator.commandDetached({ sessionId: "s2", command: "make", logPath: "/tmp/make.log" })
		expect(coordinator.leftRunning("s1")).toEqual([
			{ sessionId: "s1", command: "npm run dev", logPath: "/tmp/dev.log", sinceMs: 5 },
		])
		expect(coordinator.leftRunning()).toHaveLength(2)
		coordinator.commandEnded({ sessionId: "s1", command: "npm run dev", logPath: "/tmp/dev.log", outcome: "exited" })
		expect(coordinator.leftRunning()).toHaveLength(1)
		expect(changed).toHaveBeenCalledTimes(3)
		expect(ended).toHaveBeenCalledOnce()
	})
})
