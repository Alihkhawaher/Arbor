// Fork: background sessions in the task view. A task left while it works is parked, not stopped; opening it
// again attaches it, live, without a Resume button.
import type { ClineMessage } from "@shared/ExtensionMessage"
import { beforeEach, describe, expect, it, vi } from "vitest"
import type { BackgroundSession } from "./sdk-background-sessions"
import {
	SdkTaskControlCoordinator,
	type SdkTaskControlCoordinatorOptions,
	type TaskControlBackgroundHooks,
} from "./sdk-task-control-coordinator"

vi.mock("@/shared/services/Logger", () => ({
	Logger: { debug: vi.fn(), error: vi.fn(), log: vi.fn(), warn: vi.fn() },
}))

const liveRows: ClineMessage[] = [
	{ ts: 1, type: "say", say: "text", text: "working on it" },
	{ ts: 2, type: "say", say: "api_req_started", text: "{}" },
]

function parkedEntry(): BackgroundSession {
	return {
		session: { sessionId: "task-1", sdkHost: {} as never, unsubscribe: () => {}, isRunning: true, queuedPromptCount: 0 },
		status: "running",
		waiting: [],
		sinceMs: 0,
	}
}

function make(take: TaskControlBackgroundHooks["take"]) {
	const order: string[] = []
	const background = {
		parkActive: vi.fn((next: string | undefined) => {
			order.push(`park:${next}`)
			return true
		}),
		take: vi.fn(take),
		putBack: vi.fn(),
		readMessages: vi.fn(async () => liveRows),
		adopt: vi.fn(async () => {
			order.push("adopt")
		}),
	}
	const state: { task?: { taskId: string } } = {}
	const options = {
		sessions: {
			getActiveSession: vi.fn(() => undefined),
			endActiveSession: vi.fn(async () => undefined),
			setRunning: vi.fn(),
		},
		interactions: { clearPending: vi.fn(() => order.push("clearPending")) },
		messages: {
			appendAndEmit: vi.fn(),
			cancelPendingSave: vi.fn(),
			finalizeMessagesForSave: vi.fn((messages: ClineMessage[]) => messages),
		},
		taskHistory: {
			findHistoryItem: vi.fn(async (id: string) => ({ id, ts: 1, task: "hello", tokensIn: 0, tokensOut: 0, totalCost: 0 })),
			getClineMessages: vi.fn(async () => [{ ts: 1, type: "say", say: "text", text: "saved" }]),
			getSessionStatus: vi.fn(async () => "completed"),
			isLegacyTask: vi.fn(async () => false),
		},
		getTask: vi.fn(() => state.task),
		setTask: vi.fn((task: { taskId: string } | undefined) => {
			state.task = task
			order.push(`setTask:${task?.taskId}`)
		}),
		onAskResponse: vi.fn(),
		resetMessageTranslator: vi.fn(),
		setTurnPhase: vi.fn(),
		postStateToWebview: vi.fn(async () => {}),
		clearTaskSettings: vi.fn(async () => {}),
		rebuilds: { runTaskTransition: vi.fn(async (operation: () => Promise<unknown>) => operation()) },
		background,
	}
	return {
		coordinator: new SdkTaskControlCoordinator(options as unknown as SdkTaskControlCoordinatorOptions),
		options,
		background,
		order,
		state,
	}
}

describe("SdkTaskControlCoordinator with background sessions", () => {
	beforeEach(() => {
		vi.clearAllMocks()
	})

	it("parks the working task before switching, instead of refusing its approval", async () => {
		const { coordinator, order } = make(async () => undefined)
		await coordinator.showTaskWithId("task-2")
		expect(order.slice(0, 2)).toEqual(["park:task-2", "clearPending"])
	})

	it("parks the working task when the view is cleared for a new task", async () => {
		const { coordinator, order } = make(async () => undefined)
		await coordinator.clearTask()
		expect(order.slice(0, 2)).toEqual(["park:undefined", "clearPending"])
	})

	it("attaches a parked task live: its live conversation, no Resume button, phase streaming", async () => {
		const entry = parkedEntry()
		const { coordinator, options, background, order, state } = make(async () => entry)
		await coordinator.showTaskWithId("task-1")
		expect(background.readMessages).toHaveBeenCalledWith("task-1", entry)
		expect(options.taskHistory.getClineMessages).not.toHaveBeenCalled()
		expect(state.task?.taskId).toBe("task-1")
		const rows = (
			state.task as unknown as { messageStateHandler: { getClineMessages(): ClineMessage[] } }
		).messageStateHandler.getClineMessages()
		expect(rows.map((row) => row.ask ?? row.say)).toEqual(["text", "api_req_started"])
		expect(options.setTurnPhase).toHaveBeenCalledWith("streaming")
		expect(order.indexOf("adopt")).toBeGreaterThan(order.indexOf("setTask:task-1"))
	})

	it("shows a task that isn't parked from its saved conversation, as before", async () => {
		const { coordinator, options, background, state } = make(async () => undefined)
		await coordinator.showTaskWithId("task-1")
		expect(options.taskHistory.getClineMessages).toHaveBeenCalledWith("task-1")
		expect(background.adopt).not.toHaveBeenCalled()
		const rows = (
			state.task as unknown as { messageStateHandler: { getClineMessages(): ClineMessage[] } }
		).messageStateHandler.getClineMessages()
		expect(rows.at(-1)?.ask).toBe("resume_completed_task")
	})

	it("puts a taken session back when a newer selection wins meanwhile", async () => {
		const entry = parkedEntry()
		let release!: (value: BackgroundSession) => void
		const { coordinator, background } = make((taskId) =>
			taskId === "task-1"
				? new Promise<BackgroundSession>((resolve) => {
						release = resolve
					})
				: Promise.resolve(undefined),
		)
		const first = coordinator.showTaskWithId("task-1")
		await vi.waitFor(() => expect(background.take).toHaveBeenCalledWith("task-1"))
		await coordinator.showTaskWithId("task-2")
		release(entry)
		await first
		expect(background.putBack).toHaveBeenCalledWith(entry)
		expect(background.adopt).not.toHaveBeenCalled()
	})
})
