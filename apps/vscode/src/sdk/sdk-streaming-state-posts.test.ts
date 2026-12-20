import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { SdkStreamingStatePosts } from "./sdk-streaming-state-posts"
import { StatePostDebouncer } from "./state-post-debouncer"

vi.mock("@/shared/services/Logger", () => ({ Logger: { error: vi.fn(), log: vi.fn(), warn: vi.fn() } }))

describe("SdkStreamingStatePosts", () => {
	beforeEach(() => {
		vi.useFakeTimers()
	})

	afterEach(() => {
		vi.useRealTimers()
	})

	/** Wired as in the controller, with builds that take `buildMs`. */
	function make(buildMs: number) {
		const startedAt: number[] = []
		const debouncer: StatePostDebouncer = new StatePostDebouncer({
			debounceMs: 50,
			flush: () =>
				streaming.track(async () => {
					startedAt.push(performance.now())
					await new Promise((resolve) => setTimeout(resolve, buildMs))
				}),
		})
		const streaming: SdkStreamingStatePosts = new SdkStreamingStatePosts(() => void debouncer.post())
		return { debouncer, streaming, startedAt }
	}

	async function stream(streaming: SdkStreamingStatePosts, ms: number) {
		for (let t = 0; t < ms; t += 10) {
			streaming.request()
			await vi.advanceTimersByTimeAsync(10)
		}
	}

	it("posts often while posts are quick", async () => {
		const { streaming, startedAt } = make(1)
		await stream(streaming, 1_000)
		expect(startedAt.length).toBeGreaterThanOrEqual(15)
	})

	it("rests between slow posts, and still sends the last of the text", async () => {
		const { streaming, startedAt } = make(100)
		await stream(streaming, 2_000)
		// A 100 ms post, a 400 ms rest, the debouncer's 50 ms.
		expect(startedAt.length).toBeLessThanOrEqual(4)
		const before = startedAt.length
		await vi.advanceTimersByTimeAsync(2_000)
		expect(startedAt.length).toBe(before + 1)
	})

	it("never holds up another post", async () => {
		const { debouncer, streaming, startedAt } = make(100)
		await stream(streaming, 200)
		expect(startedAt.length).toBe(1)
		const asked = performance.now()
		const posted = debouncer.post()
		await vi.advanceTimersByTimeAsync(160)
		await posted
		expect(startedAt[1] - asked).toBeLessThanOrEqual(51)
		// That post carried the streamed text too, so no other one follows it.
		await vi.advanceTimersByTimeAsync(5_000)
		expect(startedAt.length).toBe(2)
	})

	it("stops when disposed", async () => {
		const { streaming, startedAt } = make(100)
		await stream(streaming, 200)
		streaming.dispose()
		await stream(streaming, 2_000)
		expect(startedAt.length).toBe(1)
	})
})
