import { renderHook } from "@testing-library/react"
import { describe, expect, it, vi } from "vitest"
import type { ExtensionStateContextType } from "./ExtensionStateContext"
import { useStableRowState } from "./fork-row-state"

const contextValue = (overrides: Record<string, unknown> = {}) =>
	({
		clineMessages: [],
		mode: "act",
		mcpServers: [],
		globalClineRulesToggles: {},
		navigateToSettings: vi.fn(),
		...overrides,
	}) as unknown as ExtensionStateContextType

describe("useStableRowState", () => {
	it("keeps its value while only the chat changes", () => {
		const first = contextValue()
		const { result, rerender } = renderHook(({ value }) => useStableRowState(value), { initialProps: { value: first } })
		const before = result.current
		expect("clineMessages" in before).toBe(false)
		// A streamed piece: a new chat, new copies of equal settings, new functions.
		rerender({ value: contextValue({ clineMessages: [{ ts: 1, type: "say", say: "text" }], globalClineRulesToggles: {} }) })
		expect(result.current).toBe(before)
		// A state post: its counter moves, the rest is equal.
		rerender({ value: contextValue({ stateVersion: 7, epoch: 2, globalClineRulesToggles: {} }) })
		expect(result.current).toBe(before)
		expect("stateVersion" in result.current).toBe(false)
	})

	it("changes when anything but the chat changes", () => {
		const { result, rerender } = renderHook(({ value }) => useStableRowState(value), {
			initialProps: { value: contextValue() },
		})
		const before = result.current
		rerender({ value: contextValue({ mode: "plan" }) })
		expect(result.current).not.toBe(before)
		expect(result.current.mode).toBe("plan")
	})

	it("calls the newest function", () => {
		const firstNavigate = vi.fn()
		const newestNavigate = vi.fn()
		const { result, rerender } = renderHook(({ value }) => useStableRowState(value), {
			initialProps: { value: contextValue({ navigateToSettings: firstNavigate }) },
		})
		const navigate = result.current.navigateToSettings
		rerender({ value: contextValue({ navigateToSettings: newestNavigate }) })
		expect(result.current.navigateToSettings).toBe(navigate)
		result.current.navigateToSettings()
		expect(newestNavigate).toHaveBeenCalledTimes(1)
		expect(firstNavigate).not.toHaveBeenCalled()
	})
})
