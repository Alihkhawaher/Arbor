// Fork: choosing a session's working folder.
import * as path from "node:path"
import { describe, expect, it, vi } from "vitest"
import { folderChoices, isSameFolder, searchFolders } from "./fork-working-folder"
import { Controller as SdkController } from "./SdkController"

const getWindowWorkspaceRootsMock = vi.hoisted(() => vi.fn(async (): Promise<string[]> => []))
const isWorkspaceTrustedMock = vi.hoisted(() => vi.fn((_folder: string) => true))
vi.mock("@/core/storage/disk", async (importOriginal) => ({
	...(await importOriginal<typeof import("@/core/storage/disk")>()),
	getWindowWorkspaceRoots: getWindowWorkspaceRootsMock,
}))
vi.mock("@cline/shared/storage", async (importOriginal) => ({
	...(await importOriginal<typeof import("@cline/shared/storage")>()),
	isWorkspaceTrusted: isWorkspaceTrustedMock,
}))

const full = (folder: string) => path.resolve(folder)

describe("the folder list", () => {
	it("offers the window's folders, then those of recent sessions, each once and only if usable", () => {
		const choices = folderChoices({
			current: "/b",
			windowFolders: ["/a", "/b"],
			sessionFolders: ["/c", undefined, "/b", "/a", "/gone", "/c", "", "/d"],
			isUsable: (folder) => folder !== "/gone",
		})
		expect(choices).toEqual([
			{ folder: full("/a"), kind: "window", current: false },
			{ folder: full("/b"), kind: "window", current: true },
			{ folder: full("/c"), kind: "recent", current: false },
			{ folder: full("/d"), kind: "recent", current: false },
		])
	})

	it("keeps the folder in use, and at most 12 recent ones", () => {
		const many = Array.from({ length: 20 }, (_, i) => `/r${i}`)
		const choices = folderChoices({ current: "/picked", windowFolders: [], sessionFolders: many, isUsable: () => true })
		expect(choices[0]).toEqual({ folder: full("/picked"), kind: "recent", current: true })
		expect(choices.filter((choice) => !choice.current)).toHaveLength(12)
	})

	it("searches the session's folder first, and only it when the window hasn't got it", () => {
		expect(searchFolders(undefined, ["/a", "/b"])).toEqual(["/a", "/b"])
		expect(searchFolders("/b", ["/a", "/b"])).toEqual(["/b", "/a"])
		expect(searchFolders("/elsewhere", ["/a"])).toEqual(["/elsewhere"])
		expect(isSameFolder("/a/", "/a")).toBe(true)
	})
})

describe("a session's working folder", () => {
	const controllerWith = (fields: Record<string, unknown>) =>
		Object.assign(Object.create(SdkController.prototype), { sessionsChangedListeners: new Set(), ...fields })

	it("is where the session works once chosen, and the window's again after the session is left", async () => {
		const controller = controllerWith({ postStateToWebview: vi.fn(async () => {}) })
		controller.getNoWorkspaceFallback = async () => "/chat-fallback"
		await controller.setWorkingFolder("/picked")
		expect(controller.chosenFolder).toBe("/picked")
		expect(await controller.getWorkspaceRoot()).toBe("/picked")
		expect(controller.chatPathsRoot).toBe("/picked")

		controller.task = { taskId: "t1" }
		controller.turnStateTracker = { set: vi.fn() }
		controller.cloud = { cancelPendingStart: vi.fn() }
		controller.taskControl = {
			clearTask: vi.fn(async () => {
				controller.task = undefined
			}),
		}
		await controller.clearTask()
		expect(controller.chosenFolder).toBeUndefined()
	})

	it("stays chosen when an empty session is cleared", async () => {
		const controller = controllerWith({ postStateToWebview: vi.fn(async () => {}) })
		await controller.setWorkingFolder("/picked")
		controller.turnStateTracker = { set: vi.fn() }
		controller.cloud = { cancelPendingStart: vi.fn() }
		controller.taskControl = { clearTask: vi.fn(async () => {}) }
		await controller.clearTask()
		expect(controller.chosenFolder).toBe("/picked")
	})

	it("must be trusted before a session starts there", async () => {
		getWindowWorkspaceRootsMock.mockResolvedValue(["/window"])
		isWorkspaceTrustedMock.mockImplementation((folder) => folder !== "/picked")
		const controller = controllerWith({ postStateToWebview: vi.fn(async () => {}) })
		expect(await controller.getUntrustedWorkspacePath()).toBeUndefined()
		await controller.setWorkingFolder("/picked")
		expect(await controller.getUntrustedWorkspacePath()).toBe("/picked")
	})

	it("of a session opened again is the one it ran in, while that is there", async () => {
		const controller = controllerWith({ postStateToWebview: vi.fn(async () => {}), cloud: { isCloudSessionId: () => false } })
		controller.task = { taskId: "t1" }
		await controller.keepFolderOf("t1", __dirname)
		expect(controller.chosenFolder).toBe(__dirname)
		// Not asked about: an old session from a folder this window doesn't have is shown as before.
		getWindowWorkspaceRootsMock.mockResolvedValue([])
		isWorkspaceTrustedMock.mockReturnValue(false)
		expect(await controller.getUntrustedWorkspacePath()).toBeUndefined()
		await controller.keepFolderOf("t1", path.join(__dirname, "no-such-folder"))
		expect(controller.chosenFolder).toBeUndefined()
	})
})
