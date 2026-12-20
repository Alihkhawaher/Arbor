// Fork: opening a file from the chat (the chat's folder first; binary files in VS Code's own viewer).
import * as fs from "node:fs"
import * as os from "node:os"
import * as path from "node:path"
import { afterEach, beforeEach, describe, expect, it } from "vitest"
import { findChatFile, isBinaryFile } from "@/integrations/misc/open-file"

describe("opening a file from the chat", () => {
	let dir: string
	beforeEach(() => {
		dir = fs.mkdtempSync(path.join(os.tmpdir(), "open-file-"))
		for (const sub of ["chat", "active", "other"]) fs.mkdirSync(path.join(dir, sub))
	})
	afterEach(() => fs.rmSync(dir, { recursive: true, force: true }))

	it("looks in the chat's folder first, then where Cline looked, then every workspace folder", () => {
		const where = (rel: string) =>
			findChatFile(rel, path.join(dir, "chat"), path.join(dir, "active", rel), [
				path.join(dir, "active"),
				path.join(dir, "other"),
			])
		fs.writeFileSync(path.join(dir, "other", "c.txt"), "c")
		expect(where("c.txt")).toBe(path.join(dir, "other", "c.txt"))
		fs.writeFileSync(path.join(dir, "active", "c.txt"), "c")
		expect(where("c.txt")).toBe(path.join(dir, "active", "c.txt"))
		fs.writeFileSync(path.join(dir, "chat", "c.txt"), "c")
		expect(where("c.txt")).toBe(path.join(dir, "chat", "c.txt"))
		expect(where("missing.txt")).toBe(path.join(dir, "active", "missing.txt"))
	})

	it("leaves an absolute path alone", () => {
		const own = path.join(dir, "x.txt")
		expect(findChatFile(own, path.join(dir, "chat"), own, [])).toBe(own)
	})

	it("knows a binary file by its type or a NUL byte", () => {
		const png = path.join(dir, "a.png")
		const blob = path.join(dir, "a.dat")
		const text = path.join(dir, "a.txt")
		fs.writeFileSync(png, "not really")
		fs.writeFileSync(blob, Buffer.from([1, 0, 2]))
		fs.writeFileSync(text, "hello")
		expect(isBinaryFile(png)).toBe(true)
		expect(isBinaryFile(blob)).toBe(true)
		expect(isBinaryFile(text)).toBe(false)
		expect(isBinaryFile(path.join(dir, "missing.png"))).toBe(false)
		expect(isBinaryFile(dir)).toBe(false)
	})
})
