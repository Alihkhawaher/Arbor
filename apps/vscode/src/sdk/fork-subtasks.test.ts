// Fork: sub tasks.
import * as fs from "node:fs"
import * as os from "node:os"
import * as path from "node:path"
import { describe, expect, it } from "vitest"
import { nestSubtasks, SubtaskLinks, subtaskHeader, withoutSubtaskHeader } from "./fork-subtasks"

interface Row {
	kind: string
	taskId: string
	children: Row[]
}
const row = (taskId: string, kind = "task"): Row => ({ kind, taskId, children: [] })

describe("sub tasks", () => {
	it("tells the sub task whom to report to", () => {
		const header = subtaskHeader({ id: "1700000000000", title: "Fix the\nlogin page" })
		expect(header).toContain('"Fix the login page"')
		expect(header).toContain("1700000000000")
		expect(header).toContain("send_to_session")
		// It is named by what the user wrote.
		expect(withoutSubtaskHeader(`Check the [tests] again\n\n${header}`)).toBe("Check the [tests] again")
		expect(withoutSubtaskHeader("No [Sub task of] here")).toBe("No [Sub task of] here")
	})

	it("lists a sub task under its parent, and its own sub tasks under it", () => {
		const roots = [row("child"), row("parent"), row("grandchild"), row("alone")]
		const parentOf = new Map([
			["child", "parent"],
			["grandchild", "child"],
			["orphan", "gone"],
		])
		const top = nestSubtasks(roots, parentOf)
		expect(top.map((node) => node.taskId)).toEqual(["parent", "alone"])
		expect(top[0].children.map((node) => node.taskId)).toEqual(["child"])
		expect(top[0].children[0].children.map((node) => node.taskId)).toEqual(["grandchild"])
	})

	it("leaves a sub task at the top when its parent isn't listed, or the links loop", () => {
		expect(nestSubtasks([row("child")], new Map([["child", "gone"]])).map((node) => node.taskId)).toEqual(["child"])
		const looping = nestSubtasks(
			[row("a"), row("b")],
			new Map([
				["a", "b"],
				["b", "a"],
			]),
		)
		expect(looping.map((node) => node.taskId)).toEqual(["a", "b"])
		expect(looping.every((node) => node.children.length === 0)).toBe(true)
	})

	it("keeps the links in a file", () => {
		const dir = fs.mkdtempSync(path.join(os.tmpdir(), "arbor-subtasks-"))
		try {
			const file = path.join(dir, "arbor", "subtasks.json")
			expect(new SubtaskLinks(file).parentOf().size).toBe(0)
			new SubtaskLinks(file).link("child", "parent")
			new SubtaskLinks(file).link("other", "parent")
			expect([...new SubtaskLinks(file).parentOf()]).toEqual([
				["child", "parent"],
				["other", "parent"],
			])
			fs.writeFileSync(file, "not json")
			expect(new SubtaskLinks(file).parentOf().size).toBe(0)
		} finally {
			fs.rmSync(dir, { recursive: true, force: true })
		}
	})
})
