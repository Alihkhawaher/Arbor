import type { MemoryStatus } from "@shared/fork-memory-status"
import { fireEvent, render, screen } from "@testing-library/react"
import { beforeEach, describe, expect, it, vi } from "vitest"
import { ForkSessionMemory } from "./ForkSessionMemory"

const mocks = vi.hoisted(() => ({ getSessionMemory: vi.fn(), openSessionMemory: vi.fn() }))

vi.mock("@/services/grpc-client", () => ({ UiServiceClient: mocks }))

const answer = (status: Partial<MemoryStatus>) =>
	mocks.getSessionMemory.mockResolvedValue({
		value: JSON.stringify({ enabled: true, state: "ready", sessions: 0, entries: 0, bytes: 0, ...status }),
	})

describe("ForkSessionMemory", () => {
	beforeEach(() => {
		vi.clearAllMocks()
		mocks.openSessionMemory.mockResolvedValue({})
	})

	it("says the memory is on and what it holds", async () => {
		answer({ sessions: 1, entries: 18204, bytes: 38 * 1024 * 1024, indexing: { done: 3, total: 9 } })
		render(<ForkSessionMemory />)
		expect(await screen.findByText("On")).toBeTruthy()
		expect(screen.getByRole("status").textContent).toBe(
			`1 session, ${(18204).toLocaleString()} entries, 38.0 MB on disk. Reading past sessions: 3 of 9.`,
		)
	})

	it("says the memory is off, and still opens what was kept", async () => {
		answer({ enabled: false, sessions: 2, entries: 1, bytes: 10 })
		render(<ForkSessionMemory />)
		expect(await screen.findByText("Off")).toBeTruthy()
		expect(screen.getByText(/nothing new is kept/)).toBeTruthy()
		fireEvent.click(screen.getByRole("button", { name: "Open Session Memory" }))
		expect(mocks.openSessionMemory).toHaveBeenCalledWith(expect.objectContaining({ value: "" }))
		fireEvent.click(screen.getByRole("button", { name: "Change its settings" }))
		expect(mocks.openSessionMemory).toHaveBeenLastCalledWith(expect.objectContaining({ value: "settings" }))
	})

	it("says so when there is no memory yet, its file can't be read, or the state doesn't come", async () => {
		answer({ state: "none" })
		const { unmount } = render(<ForkSessionMemory />)
		expect(await screen.findByText("Nothing is remembered yet.")).toBeTruthy()
		unmount()
		answer({ state: "unreadable" })
		render(<ForkSessionMemory />)
		expect(await screen.findByText("Its file could not be read.")).toBeTruthy()
		mocks.getSessionMemory.mockRejectedValue(new Error("made-up"))
		vi.spyOn(console, "error").mockImplementation(() => {})
		fireEvent.focus(window)
		expect(await screen.findByText("Its state could not be read.")).toBeTruthy()
	})

	it("reads again when the page is looked at again", async () => {
		answer({ sessions: 1, entries: 1 })
		render(<ForkSessionMemory />)
		await screen.findByText(/1 session, 1 entry/)
		answer({ sessions: 2, entries: 5 })
		fireEvent.focus(window)
		expect(await screen.findByText(/2 sessions, 5 entries/)).toBeTruthy()
	})
})
