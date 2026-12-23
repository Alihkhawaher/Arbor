import * as fs from "node:fs"
import * as os from "node:os"
import * as path from "node:path"
import type { AgentToolContext } from "@cline/shared"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import {
	type Bin,
	createDeleteTool,
	DELETE_FOR_GOOD,
	type DeletePlaces,
	KEEP_FILES,
	neverDeleted,
	registryNumbers,
} from "./delete-files"

describe("delete_files", () => {
	let base: string
	let project: string
	let bin: Bin
	const recycle = vi.fn(async (_file: string) => {})
	const ask = vi.fn(async (_question: string, _options: string[]) => KEEP_FILES)

	const at = (...names: string[]) => path.join(project, ...names)
	const put = (name: string, text = "x") => {
		fs.mkdirSync(path.dirname(at(name)), { recursive: true })
		fs.writeFileSync(at(name), text)
	}
	const places = (): DeletePlaces => ({
		project,
		home: path.join(base, "home"),
		own: [path.join(base, "own")],
		free: [path.join(base, "own", "connectors")],
		system: [path.join(base, "system")],
		main: [path.join(base, "home", "Desktop")],
	})
	const run = (...paths: string[]) =>
		createDeleteTool({ places: async () => places(), bin: async () => ({ ...bin }), recycle, ask }).execute(
			{ paths },
			{} as AgentToolContext,
		)

	beforeEach(() => {
		base = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "arbor-delete-")))
		project = path.join(base, "project")
		fs.mkdirSync(project)
		bin = { room: 1_000_000 }
		recycle.mockReset().mockImplementation(async (file) => fs.rmSync(file, { recursive: true }))
		ask.mockReset().mockResolvedValue(KEEP_FILES)
	})
	afterEach(() => fs.rmSync(base, { recursive: true, force: true }))

	it("moves files and folders to the bin without a question", async () => {
		put("a.txt")
		put("old/b.txt")
		const said = await run("a.txt", at("old"), at("old", "b.txt"), "gone.txt")
		expect(recycle.mock.calls.map(([file]) => file)).toEqual([at("a.txt"), at("old")])
		expect(ask).not.toHaveBeenCalled()
		expect(said).toContain("Moved to the recycle bin")
		expect(said).toContain(`Not there:\n- ${at("gone.txt")}`)
	})

	it("asks when the bin has no room, and keeps the file unless the user agrees", async () => {
		put("big.bin", "x".repeat(600))
		put("big2.bin", "x".repeat(600))
		bin = { room: 1_000 }
		expect(await run("big.bin", "big2.bin")).toContain("the user keeps it")
		// The first took the room of the second.
		expect(recycle.mock.calls).toEqual([[at("big.bin")]])
		expect(ask.mock.calls[0][0]).toContain(at("big2.bin"))
		expect(ask.mock.calls[0][0]).toContain("can't be brought back")
		expect(fs.existsSync(at("big2.bin"))).toBe(true)
	})

	it("deletes for good only what the user agreed to, that once", async () => {
		put("a.txt")
		put("b.txt")
		bin = { none: "this drive has no recycle bin" }
		ask.mockResolvedValueOnce(DELETE_FOR_GOOD)
		expect(await run("a.txt")).toContain("Deleted for good, as the user agreed")
		expect(fs.existsSync(at("a.txt"))).toBe(false)
		await run("b.txt")
		expect(ask).toHaveBeenCalledTimes(2)
		expect(fs.existsSync(at("b.txt"))).toBe(true)
		expect(recycle).not.toHaveBeenCalled()
	})

	it("keeps a file that couldn't be moved, such as one in use, without a question", async () => {
		put("a.txt")
		recycle.mockRejectedValueOnce(new Error("Operation was aborted"))
		expect(await run("a.txt")).toContain("Not deleted, it couldn't be moved to the recycle bin")
		expect(ask).not.toHaveBeenCalled()
		expect(fs.existsSync(at("a.txt"))).toBe(true)
	})

	it("touches nothing when one of them is never deleted", async () => {
		put("a.txt")
		await expect(run("a.txt", ".")).rejects.toThrow("Nothing was deleted")
		expect(recycle).not.toHaveBeenCalled()
	})

	it("never deletes drives, the project, the user's folder, the system's or Arbor's data", () => {
		const never = (...names: string[]) => !!neverDeleted(path.join(base, ...names), places())
		expect(neverDeleted(path.parse(base).root, places())).toBe("it is a whole drive")
		expect([never(), never("project"), never("home"), never("system", "x"), never("own"), never("own", "vault")]).toEqual(
			Array(6).fill(true),
		)
		expect([never("own", "connectors"), never("home", "Desktop")]).toEqual([true, true])
		expect(never("home", "Desktop", "old")).toBe(false)
		expect([never("own", "connectors", "old"), never("project", "src"), never("home", "x"), never("other")]).toEqual(
			Array(4).fill(false),
		)
	})

	it("reads the numbers of a registry key", () => {
		const text =
			"\r\nHKEY_CURRENT_USER\\Volume\\{1}\r\n    MaxCapacity    REG_DWORD    0x2fff\r\n    NukeOnDelete    REG_DWORD    0x1\r\n\r\n"
		expect([...registryNumbers(text)]).toEqual([
			["maxcapacity", 0x2fff],
			["nukeondelete", 1],
		])
	})
})
