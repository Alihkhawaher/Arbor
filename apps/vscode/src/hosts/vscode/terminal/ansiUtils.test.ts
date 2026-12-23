import { describe, it } from "bun:test"
import "should"
import { stripAnsi } from "./ansiUtils"

const ESC = "\u001B"

describe("stripAnsi", () => {
	it("takes a window title out whole, with its spaces and backslashes", () => {
		const title = `${ESC}]0;C:\\Program Files\\PowerShell\\7\\pwsh.exe\u0007`
		stripAnsi(`${title}done\r\n`).should.equal("done\r\n")
		stripAnsi(`a${ESC}]2;my folder (1)${ESC}\\b`).should.equal("ab")
	})

	it("keeps a link's words, and takes colours out", () => {
		stripAnsi(`${ESC}]8;;https://example.com/a b\u0007here${ESC}]8;;\u0007`).should.equal("here")
		stripAnsi(`${ESC}[31mred${ESC}[0m C:\\a b`).should.equal("red C:\\a b")
	})
})
