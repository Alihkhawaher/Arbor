import { DEFAULT_AUTO_APPROVAL_SETTINGS } from "@shared/AutoApprovalSettings"
import { describe, expect, it } from "vitest"
import type { StorageContext } from "@/shared/storage/storage-context"
import { askForMcpToolsOnce } from "./mcp-asks"

function storageWith(useMcp?: boolean) {
	const kept = new Map<string, unknown>()
	const set = (on: boolean) =>
		kept.set("autoApprovalSettings", {
			...DEFAULT_AUTO_APPROVAL_SETTINGS,
			actions: { ...DEFAULT_AUTO_APPROVAL_SETTINGS.actions, useMcp: on },
		})
	if (useMcp !== undefined) {
		set(useMcp)
	}
	const globalState = {
		get: (key: string) => kept.get(key),
		update: (key: string, value: unknown) => void kept.set(key, value),
	}
	const read = () => kept.get("autoApprovalSettings") as typeof DEFAULT_AUTO_APPROVAL_SETTINGS | undefined
	return { storage: { globalState } as unknown as StorageContext, read, set }
}

describe("askForMcpToolsOnce", () => {
	it("turns the switch off once and leaves the user's later choice", () => {
		const { storage, read, set } = storageWith(true)
		askForMcpToolsOnce(storage)
		expect(read()?.actions.useMcp).toBe(false)
		expect(read()?.actions.readFiles).toBe(true)
		expect(read()?.version).toBe(2)
		set(true)
		askForMcpToolsOnce(storage)
		expect(read()?.actions.useMcp).toBe(true)
	})

	it("writes no settings on a fresh install", () => {
		const { storage, read } = storageWith()
		askForMcpToolsOnce(storage)
		expect(read()).toBeUndefined()
	})
})
