// Fork: live settings. A settings file written outside VS Code is taken in, and survives Cline's next save.
import * as fs from "node:fs"
import * as os from "node:os"
import * as path from "node:path"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { watchLiveSettings } from "@/core/storage/fork-live-settings"
import { ClineFileStorage } from "@/shared/storage/ClineFileStorage"

function touchLater(file: string, data: unknown, seconds: number): void {
	fs.writeFileSync(file, JSON.stringify(data))
	const at = Date.now() / 1000 + seconds
	fs.utimesSync(file, at, at)
}

describe("ClineFileStorage, fork live settings", () => {
	let dir: string
	beforeEach(() => {
		dir = fs.mkdtempSync(path.join(os.tmpdir(), "live-settings-"))
	})
	afterEach(() => fs.rmSync(dir, { recursive: true, force: true }))

	it("keeps what another program wrote when it saves", async () => {
		const file = path.join(dir, "globalState.json")
		fs.writeFileSync(file, JSON.stringify({ a: 1 }))
		const store = new ClineFileStorage<number>(file)
		touchLater(file, { a: 1, b: 2 }, 5)
		await store.setBatch({ c: 3 })
		expect(JSON.parse(fs.readFileSync(file, "utf-8"))).toEqual({ a: 1, b: 2, c: 3 })
		expect(store.get("b")).toBe(2)
	})

	it("reads the file again only when it changed, and keeps its copy when the file isn't JSON", () => {
		const file = path.join(dir, "globalState.json")
		fs.writeFileSync(file, JSON.stringify({ a: 1 }))
		const store = new ClineFileStorage<number>(file)
		expect(store.reloadIfChanged()).toBe(false)
		touchLater(file, { a: 2 }, 5)
		expect(store.reloadIfChanged()).toBe(true)
		expect(store.get("a")).toBe(2)
		fs.writeFileSync(file, "{half")
		const at = Date.now() / 1000 + 10
		fs.utimesSync(file, at, at)
		expect(store.reloadIfChanged()).toBe(false)
		expect(store.get("a")).toBe(2)
		expect(store.filePath).toBe(file)
	})
})

describe("watchLiveSettings", () => {
	let dir: string
	beforeEach(() => {
		dir = fs.mkdtempSync(path.join(os.tmpdir(), "live-settings-"))
		fs.mkdirSync(path.join(dir, "settings"))
	})
	afterEach(() => fs.rmSync(dir, { recursive: true, force: true }))

	it("tells the listener when globalState.json changes, with the settings from before", async () => {
		const globalStatePath = path.join(dir, "globalState.json")
		fs.writeFileSync(globalStatePath, "{}")
		const previous = { actModeApiProvider: "openai" }
		const stateManager = {
			getApiConfiguration: vi.fn(() => previous as never),
			syncGlobalStateFromDisk: vi.fn(async () => ["actModeOpenAiModelId"]),
		}
		const listener = vi.fn()
		const watch = watchLiveSettings(stateManager, listener, { globalStatePath, pollMs: 20 })
		try {
			touchLater(globalStatePath, { actModeOpenAiModelId: "m" }, 5)
			await vi.waitFor(() => expect(listener).toHaveBeenCalledWith(previous, ["actModeOpenAiModelId"]), {
				timeout: 3000,
			})
		} finally {
			watch.dispose()
		}
	})

	it("tells the listener when models.json changes", async () => {
		const globalStatePath = path.join(dir, "globalState.json")
		fs.writeFileSync(globalStatePath, "{}")
		const modelsPath = path.join(dir, "settings", "models.json")
		fs.writeFileSync(modelsPath, JSON.stringify({ version: 1, providers: {} }))
		const listener = vi.fn()
		const watch = watchLiveSettings(
			{ getApiConfiguration: vi.fn(), syncGlobalStateFromDisk: vi.fn(async () => []) },
			listener,
			{ globalStatePath, pollMs: 20 },
		)
		try {
			touchLater(modelsPath, { version: 1, providers: {} }, 5)
			await vi.waitFor(() => expect(listener).toHaveBeenCalledWith(undefined, []), { timeout: 3000 })
		} finally {
			watch.dispose()
		}
	})
})
