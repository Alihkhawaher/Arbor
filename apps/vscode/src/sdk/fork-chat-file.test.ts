// Fork: which file a name in the chat means.
import * as fs from "node:fs"
import * as os from "node:os"
import * as path from "node:path"
import { afterEach, beforeEach, describe, expect, it } from "vitest"
import { findNamedFile, isNetworkPath } from "@/integrations/misc/fork-chat-file"

describe("a file named in the chat", () => {
	let dir: string
	let chat: string
	let other: string
	beforeEach(() => {
		dir = fs.mkdtempSync(path.join(os.tmpdir(), "chat-file-"))
		chat = path.join(dir, "chat")
		other = path.join(dir, "other")
		fs.mkdirSync(path.join(chat, "src"), { recursive: true })
		fs.mkdirSync(other)
		fs.writeFileSync(path.join(chat, "src", "two.ts"), "two")
		fs.writeFileSync(path.join(chat, "with space (1).md"), "x")
		fs.writeFileSync(path.join(other, "three.txt"), "three")
	})
	afterEach(() => fs.rmSync(dir, { recursive: true, force: true }))

	const find = (value: string) => findNamedFile(value, { chat, workspace: other, workspaceFolders: [other] })

	it("finds it in the session's folder, with either slash and with spaces", () => {
		const two = path.join(chat, "src", "two.ts")
		expect(find("src/two.ts")).toEqual({ path: two, exists: true })
		expect(find("src\\two.ts")).toMatchObject({ exists: true })
		expect(find("with space (1).md")).toMatchObject({ path: path.join(chat, "with space (1).md"), exists: true })
		expect(find(two)).toEqual({ path: two, exists: true })
	})

	it("finds it in the window's folders too", () => {
		expect(find("three.txt")).toEqual({ path: path.join(other, "three.txt"), exists: true })
	})

	it("takes the line off: file.ts:12, file.ts:12:3, file.ts#L12-L20", () => {
		for (const [value, line] of [
			["src/two.ts:12", 12],
			["src/two.ts:12:3", 12],
			["src/two.ts:12-20", 12],
			["src/two.ts#L7-L9", 7],
		] as const) {
			expect(find(value)).toEqual({ path: path.join(chat, "src", "two.ts"), line, exists: true })
		}
	})

	it("says when there is no such file, and needs a folder to look in", () => {
		expect(find("src/none.ts")).toMatchObject({ exists: false })
		expect(find("src/none.ts:3")).toMatchObject({ exists: false, line: 3 })
		expect(findNamedFile("a.ts", {})).toBeUndefined()
		expect(findNamedFile("a.ts", { chat })).toMatchObject({ path: path.join(chat, "a.ts"), exists: false })
	})

	it("knows a network path", () => {
		expect(isNetworkPath("\\\\server\\share\\a.txt")).toBe(true)
		expect(isNetworkPath("//server/share/a.txt")).toBe(true)
		expect(isNetworkPath("C:\\a.txt")).toBe(false)
		expect(isNetworkPath("/home/a.txt")).toBe(false)
	})
})
