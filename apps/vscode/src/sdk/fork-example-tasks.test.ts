import * as fs from "node:fs"
import * as os from "node:os"
import * as path from "node:path"
import { afterEach, describe, expect, it } from "vitest"
import { fillIn, isExampleTask, seedExampleTasks } from "./fork-example-tasks"

const recordedFile = path.join(__dirname, "..", "..", "example", "tasks", "recorded.json")
const made: string[] = []

function storage(): string {
	const dir = fs.mkdtempSync(path.join(os.tmpdir(), "arbor-example-tasks-"))
	made.push(dir)
	return dir
}

afterEach(() => {
	for (const dir of made.splice(0)) {
		fs.rmSync(dir, { recursive: true, force: true })
	}
})

type Row = { type: string; say?: string; ask?: string; text?: string }

function rowsOf(dir: string, id: string): Row[] {
	return JSON.parse(fs.readFileSync(path.join(dir, "tasks", id, "ui_messages.json"), "utf8"))
}

function toolsOf(rows: Row[]): string[] {
	return rows
		.filter((row) => row.say === "tool")
		.map((row) => JSON.parse(row.text ?? "{}").tool + ":" + JSON.parse(row.text ?? "{}").path)
}

describe("the recorded example tasks", () => {
	it("fills in every {{name}}", () => {
		expect(fillIn({ a: ["{{x}} and {{y}}"], b: 1 }, { x: "1", y: "2" })).toEqual({ a: ["1 and 2"], b: 1 })
	})

	it("become a task and its reviewer sub task, in the project, with the rows a run shows", () => {
		const dir = storage()
		const folder = path.join(dir, "example")
		const links: [string, string][] = []
		const assigned: string[] = []
		const ids = seedExampleTasks({
			recordedFile,
			storageDir: dir,
			folder,
			now: Date.UTC(2026, 11, 22, 12),
			link: (task, parent) => links.push([task, parent]),
			assign: (task) => assigned.push(task),
		})

		expect(links).toEqual([[ids.review, ids.fix]])
		expect(assigned.sort()).toEqual([ids.fix, ids.review].sort())
		const history = JSON.parse(fs.readFileSync(path.join(dir, "state", "taskHistory.json"), "utf8"))
		expect(history.map((item: { id: string }) => item.id).sort()).toEqual([ids.fix, ids.review].sort())
		expect(history.every((item: { cwdOnTaskInitialization: string }) => item.cwdOnTaskInitialization === folder)).toBe(true)

		const fix = rowsOf(dir, ids.fix)
		expect(fix[0]).toMatchObject({ type: "say", say: "task" })
		expect(fix[0].text).toContain("recorded")
		const tools = toolsOf(fix)
		expect(tools).toContain("forkBrowser:browser_open")
		expect(tools).toContain("editedExistingFile:shop/app.js")
		expect(tools).toContain("forkSession:start_session")
		expect(fix.some((row) => row.say === "user_feedback" && row.text?.includes(`[Message from session ${ids.review}`))).toBe(
			true,
		)
		expect(fix.at(-1)?.say).toBe("completion_result")
		const connector = fix
			.map((row) => JSON.parse(row.say === "tool" ? (row.text ?? "{}") : "{}"))
			.find((tool) => tool.tool === "forkConnector")
		expect(connector?.content).toBe("quick-checks.time_now")
		expect([ids.fix, ids.review, "1_other"].map((id) => isExampleTask(id, dir))).toEqual([true, true, false])

		const review = rowsOf(dir, ids.review)
		expect(toolsOf(review)).toContain("forkSession:send_to_session")
		expect(JSON.stringify(review)).toContain(ids.fix)
		expect(JSON.stringify([fix, review, history])).not.toContain("{{")
	})

	it("are added once: opening the example again adds no copies", () => {
		const dir = storage()
		const options = { recordedFile, storageDir: dir, folder: path.join(dir, "example"), link: () => {}, assign: () => {} }
		const first = seedExampleTasks(options)
		const again = seedExampleTasks(options)
		expect(again).toEqual(first)
		expect(JSON.parse(fs.readFileSync(path.join(dir, "state", "taskHistory.json"), "utf8"))).toHaveLength(2)
	})

	it("come back when the user deleted them, and keep the user's other saved tasks", () => {
		const dir = storage()
		fs.mkdirSync(path.join(dir, "state"), { recursive: true })
		const own = { id: "1_owned", ts: 1, task: "own", tokensIn: 0, tokensOut: 0, totalCost: 0 }
		fs.writeFileSync(path.join(dir, "state", "taskHistory.json"), JSON.stringify([own]))
		const options = { recordedFile, storageDir: dir, folder: path.join(dir, "example"), link: () => {}, assign: () => {} }
		const first = seedExampleTasks(options)
		fs.writeFileSync(path.join(dir, "state", "taskHistory.json"), JSON.stringify([own]))
		const again = seedExampleTasks(options)
		expect(again.fix).not.toBe(first.fix)
		const history = JSON.parse(fs.readFileSync(path.join(dir, "state", "taskHistory.json"), "utf8"))
		expect(history.map((item: { id: string }) => item.id)).toContain("1_owned")
		expect(history).toHaveLength(3)
	})
})
