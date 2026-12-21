// Fork: the chat's hooks list covers the session's working folder, not only the window's.
import * as fs from "node:fs"
import * as os from "node:os"
import * as path from "node:path"
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest"

const windowFolders = vi.hoisted(() => ({ paths: [] as string[] }))
vi.mock("@/hosts/host-provider", () => ({
	HostProvider: { workspace: { getWorkspacePaths: async () => windowFolders } },
}))
vi.mock("@/core/hooks/HookDiscoveryCache", () => ({
	HookDiscoveryCache: { getInstance: () => ({ invalidateAll: async () => {} }) },
}))

import { createHook } from "@/core/controller/file/createHook"
import { refreshHooks } from "@/core/controller/file/refreshHooks"
import { hookFolders } from "@/core/hooks/fork-hook-folders"
import { resolveHooksDirectory } from "@/core/hooks/utils"

const hookFile = (name: string) => (process.platform === "win32" ? `${name}.ps1` : name)

describe("hooks of the session's working folder", () => {
	let root: string
	let project: string
	let chosen: string
	let globalHooks: string

	beforeAll(() => {
		root = fs.mkdtempSync(path.join(os.tmpdir(), "arbor-hooks-"))
		project = path.join(root, "project")
		chosen = path.join(root, "chosen folder")
		globalHooks = path.join(root, "global")
		fs.mkdirSync(path.join(project, ".clinerules", "hooks"), { recursive: true })
		fs.mkdirSync(path.join(chosen, ".clinerules", "hooks"), { recursive: true })
		fs.mkdirSync(globalHooks)
		fs.writeFileSync(path.join(chosen, ".clinerules", "hooks", hookFile("TaskStart")), "exit 0\n", { mode: 0o755 })
		windowFolders.paths = [project]
	})
	afterAll(() => fs.rmSync(root, { recursive: true, force: true }))

	it("adds the working folder once, after the window's", async () => {
		expect(await hookFolders(undefined)).toEqual([project])
		expect(await hookFolders(project)).toEqual([project])
		expect(await hookFolders(chosen)).toEqual([project, chosen])
	})

	it("lists the working folder's hooks", async () => {
		const controller = { chosenFolder: chosen } as never
		const toggles = await refreshHooks(controller, undefined, globalHooks)
		expect(toggles.workspaceHooks.map((workspace) => workspace.workspaceName)).toEqual(["project", "chosen folder"])
		expect(toggles.workspaceHooks[1].hooks.map((hook) => hook.name)).toEqual(["TaskStart"])

		const windowOnly = await refreshHooks({} as never, undefined, globalHooks)
		expect(windowOnly.workspaceHooks.map((workspace) => workspace.workspaceName)).toEqual(["project"])
	})

	it("creates a hook in the working folder", async () => {
		expect(await resolveHooksDirectory(false, "chosen folder", globalHooks, chosen)).toBe(
			path.join(chosen, ".clinerules", "hooks"),
		)
		await expect(resolveHooksDirectory(false, "chosen folder", globalHooks)).rejects.toThrow(/not found/)

		const controller = { chosenFolder: chosen } as never
		await createHook(
			controller,
			{ hookName: "UserPromptSubmit", isGlobal: false, workspaceName: "chosen folder" } as never,
			globalHooks,
		)
		expect(fs.existsSync(path.join(chosen, ".clinerules", "hooks", hookFile("UserPromptSubmit")))).toBe(true)
	})
})
