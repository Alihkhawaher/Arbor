// The state a chat row reads, without the chat itself.
//
// Every row read `useExtensionState()`, whose value is new whenever anything changes, the chat above all: each
// streamed piece of text re-rendered every row on screen and every Markdown block in them. `useRowState()` gives
// the same state less the chat and the post counters, and a new value only when something else in it changed; its functions keep
// one identity and call the newest. A row that needs the chat reads it itself (`useExtensionState()`).
import { deepEqual } from "@shared/deep-equal"
import type React from "react"
import { createContext, useContext, useRef } from "react"
import { type ExtensionStateContextType, useExtensionState } from "./ExtensionStateContext"

/** The chat, and the counters that change with every post; no row reads them. */
const LEFT_OUT = new Set(["clineMessages", "clineMessagesDelta", "stateVersion", "epoch"])

export type RowState = Omit<ExtensionStateContextType, "clineMessages" | "clineMessagesDelta" | "stateVersion" | "epoch">

const RowStateContext = createContext<RowState | undefined>(undefined)

type AnyFunction = (...args: unknown[]) => unknown

/** The value for rows: the one before while nothing but the chat changed. */
export function useStableRowState(value: ExtensionStateContextType): RowState {
	const latest = useRef(value)
	latest.current = value
	const stable = useRef<RowState | undefined>(undefined)
	const callers = useRef(new Map<string, AnyFunction>())

	const before = stable.current as Record<string, unknown> | undefined
	let changed = !before
	if (before) {
		for (const key of Object.keys(value)) {
			if (LEFT_OUT.has(key)) {
				continue
			}
			const now = (value as unknown as Record<string, unknown>)[key]
			if (typeof now === "function") {
				if (!(key in before)) {
					changed = true
					break
				}
				continue
			}
			if (before[key] !== now && !deepEqual(before[key], now)) {
				changed = true
				break
			}
		}
	}
	if (changed) {
		const next: Record<string, unknown> = {}
		for (const [key, now] of Object.entries(value)) {
			if (LEFT_OUT.has(key)) {
				continue
			}
			if (typeof now === "function") {
				let caller = callers.current.get(key)
				if (!caller) {
					caller = (...args: unknown[]) =>
						((latest.current as unknown as Record<string, AnyFunction>)[key] as AnyFunction)(...args)
					callers.current.set(key, caller)
				}
				next[key] = caller
			} else {
				next[key] = now
			}
		}
		stable.current = next as unknown as RowState
	}
	return stable.current as RowState
}

export const RowStateProvider: React.FC<{ value: ExtensionStateContextType; children: React.ReactNode }> = ({
	value,
	children,
}) => <RowStateContext.Provider value={useStableRowState(value)}>{children}</RowStateContext.Provider>

/**
 * The state for a chat row, without the chat. Outside a `RowStateProvider` (some tests) it is the whole state;
 * whether there is one never changes for a mounted row, so the hooks run in the same order every time.
 */
export function useRowState(): RowState {
	const rowState = useContext(RowStateContext)
	if (rowState) {
		return rowState
	}
	// biome-ignore lint/correctness/useHookAtTopLevel: the provider is there for a row's whole life, or never.
	return useExtensionState()
}
