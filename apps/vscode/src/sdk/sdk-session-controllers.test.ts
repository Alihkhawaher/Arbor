// Fork: one controller per open session.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { SessionControllers, type SessionHome } from "./sdk-session-controllers"

vi.mock("@/shared/services/Logger", () => ({ Logger: { error: vi.fn(), warn: vi.fn(), log: vi.fn(), debug: vi.fn() } }))

class FakeController implements SessionHome {
	task?: { taskId: string }
	busy = false
	disposed = false
	load?: Promise<void>
	stop?: Promise<void>

	isBusy(): boolean {
		return this.busy
	}

	async showTaskWithId(taskId: string): Promise<void> {
		await this.load
		this.task = { taskId }
	}

	async dispose(): Promise<void> {
		this.disposed = true
		await this.stop
	}
}

describe("SessionControllers", () => {
	let next: Partial<FakeController>
	let sessions: SessionControllers<FakeController>

	beforeEach(() => {
		vi.useFakeTimers()
		next = {}
		sessions = new SessionControllers({
			create: () => Object.assign(new FakeController(), next),
			idleMs: 60_000,
			checkMs: 10_000,
		})
	})

	afterEach(async () => {
		await sessions.dispose()
		vi.useRealTimers()
	})

	it("gives each session its own controller, and the same one again", async () => {
		const a = sessions.obtain("a")
		const b = sessions.obtain("b")
		await Promise.all([a.ready, b.ready])
		expect(a.controller).not.toBe(b.controller)
		expect(sessions.obtain("a").controller).toBe(a.controller)
		expect(sessions.ownerOf("b")).toBe(b.controller)
	})

	it("loads a session once when it is asked for twice at the same time", async () => {
		let loaded = () => {}
		next.load = new Promise<void>((resolve) => {
			loaded = resolve
		})
		const first = sessions.obtain("a")
		const second = sessions.obtain("a")
		expect(second.controller).toBe(first.controller)
		expect(sessions.isLoading(first.controller)).toBe(true)
		loaded()
		await second.ready
		expect(second.controller.task?.taskId).toBe("a")
		expect(sessions.all()).toHaveLength(1)
	})

	it("stops a session at once when its tab is closed and it has nothing to do", async () => {
		const { controller, ready } = sessions.obtain("a")
		await ready
		sessions.setShown(controller, true)
		sessions.setShown(controller, false)
		expect(controller.disposed).toBe(true)
		expect(sessions.ownerOf("a")).toBeUndefined()
	})

	it("keeps a working session whose tab was closed, and stops it a while after its work is done", async () => {
		const { controller, ready } = sessions.obtain("a")
		await ready
		sessions.setShown(controller, true)
		controller.busy = true
		sessions.setShown(controller, false)
		await vi.advanceTimersByTimeAsync(10 * 60_000)
		expect(controller.disposed).toBe(false)
		expect(sessions.obtain("a").controller).toBe(controller)

		controller.busy = false
		await vi.advanceTimersByTimeAsync(50_000)
		expect(controller.disposed).toBe(false)
		await vi.advanceTimersByTimeAsync(30_000)
		expect(controller.disposed).toBe(true)
	})

	it("never stops a session that has a tab", async () => {
		const { controller, ready } = sessions.obtain("a")
		await ready
		sessions.setShown(controller, true)
		const other = sessions.create(false)
		await vi.advanceTimersByTimeAsync(10 * 60_000)
		expect(controller.disposed).toBe(false)
		expect(other.disposed).toBe(true)
	})

	it("waits for a session's earlier controller to stop before loading it again, but not for ever", async () => {
		next.stop = new Promise<void>(() => {})
		const first = sessions.obtain("a")
		await first.ready
		next.stop = undefined
		void sessions.remove(first.controller)

		const again = sessions.obtain("a")
		await vi.advanceTimersByTimeAsync(4_000)
		expect(again.controller.task).toBeUndefined()
		await vi.advanceTimersByTimeAsync(2_000)
		expect(again.controller.task?.taskId).toBe("a")
	})
})
