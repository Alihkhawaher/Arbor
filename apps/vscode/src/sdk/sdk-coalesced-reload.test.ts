import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { CoalescedReload } from "./sdk-coalesced-reload"

describe("CoalescedReload", () => {
	beforeEach(() => {
		vi.useFakeTimers()
	})

	afterEach(() => {
		vi.useRealTimers()
	})

	/** A reload that takes `ms`, counting how many ran and how many ran at the same time. */
	function makeReload(ms: number) {
		const seen = { runs: 0, active: 0, peak: 0, startedAt: [] as number[] }
		const reload = new CoalescedReload(async () => {
			seen.runs += 1
			seen.active += 1
			seen.peak = Math.max(seen.peak, seen.active)
			seen.startedAt.push(performance.now())
			await new Promise((resolve) => setTimeout(resolve, ms))
			seen.active -= 1
		}, 300)
		return { reload, seen }
	}

	it("runs once for requests that come together", async () => {
		const { reload, seen } = makeReload(10)
		for (let i = 0; i < 5; i++) {
			reload.request()
		}
		await vi.advanceTimersByTimeAsync(5_000)
		expect(seen.runs).toBe(1)
	})

	it("never overlaps, and runs once more for everything asked while it ran", async () => {
		const { reload, seen } = makeReload(1_000)
		void reload.now()
		await vi.advanceTimersByTimeAsync(10)
		for (let i = 0; i < 20; i++) {
			reload.request()
			await vi.advanceTimersByTimeAsync(10)
		}
		await vi.advanceTimersByTimeAsync(20_000)
		expect(seen.peak).toBe(1)
		expect(seen.runs).toBe(2)
	})

	it("rests after a slow reload for longer than it took", async () => {
		const { reload, seen } = makeReload(1_000)
		// Asked far more often than it can keep up with.
		for (let i = 0; i < 200; i++) {
			reload.request()
			await vi.advanceTimersByTimeAsync(100)
		}
		expect(seen.peak).toBe(1)
		// 20 s: each 1 s reload is followed by a 4 s rest.
		expect(seen.runs).toBeLessThanOrEqual(5)
		expect(seen.startedAt[1] - seen.startedAt[0]).toBeGreaterThanOrEqual(5_000)
	})

	it("now() joins the reload that is running", async () => {
		const { reload, seen } = makeReload(1_000)
		const first = reload.now()
		const second = reload.now()
		await vi.advanceTimersByTimeAsync(1_000)
		await Promise.all([first, second])
		expect(seen.runs).toBe(1)
	})

	it("goes on after a reload that failed", async () => {
		let runs = 0
		const reload = new CoalescedReload(async () => {
			runs += 1
			throw new Error("failed")
		}, 300)
		await expect(reload.now()).rejects.toThrow("failed")
		reload.request()
		await vi.advanceTimersByTimeAsync(1_000)
		expect(runs).toBe(2)
	})

	it("stops when disposed, also with a request waiting on a running reload", async () => {
		const { reload, seen } = makeReload(1_000)
		void reload.now()
		await vi.advanceTimersByTimeAsync(10)
		reload.request()
		reload.dispose()
		await vi.advanceTimersByTimeAsync(20_000)
		expect(seen.runs).toBe(1)
	})
})
