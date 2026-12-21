// Fork: projects in the Sessions view, and the count of sub agents that work.
import * as fs from "node:fs"
import * as os from "node:os"
import * as path from "node:path"
import { afterEach, describe, expect, it } from "vitest"
import { Projects } from "./fork-projects"
import { countWorkingAgents, placeInProjects, type SessionTreeNode } from "./sdk-session-tree"

const dirs: string[] = []
const projectsFile = () => {
	const dir = fs.mkdtempSync(path.join(os.tmpdir(), "arbor-projects-"))
	dirs.push(dir)
	return path.join(dir, "arbor", "projects.json")
}
afterEach(() => {
	for (const dir of dirs.splice(0)) {
		fs.rmSync(dir, { recursive: true, force: true })
	}
})

const task = (taskId: string, extra: Partial<SessionTreeNode> = {}): SessionTreeNode => ({
	id: `task:${taskId}`,
	kind: "task",
	label: taskId,
	taskId,
	children: [],
	...extra,
})

describe("projects", () => {
	it("keep a name, a folder and their sessions, for every window", () => {
		const file = projectsFile()
		const store = new Projects(file)
		const web = store.create("Web site", "/made-up/web")
		const api = store.create("api", "/made-up/api")
		store.assign("task-1", web.id)
		store.assign("task-2", api.id)

		const other = new Projects(file)
		expect(other.list().map((project) => project.name)).toEqual(["api", "Web site"])
		expect(other.projectOf("task-1")?.folder).toBe("/made-up/web")

		other.rename(web.id, "Site")
		other.setFolder(web.id, "/made-up/site")
		expect(store.get(web.id)).toMatchObject({ name: "Site", folder: "/made-up/site" })

		store.assign("task-1", undefined)
		expect(store.members().has("task-1")).toBe(false)
	})

	it("leave their sessions where they were when removed", () => {
		const store = new Projects(projectsFile())
		const project = store.create("Gone", "/made-up/gone")
		store.assign("task-1", project.id)
		store.remove(project.id)
		expect(store.list()).toEqual([])
		expect(store.members().size).toBe(0)
	})

	it("list their sessions under them, waiting and working first, then the newest", () => {
		const project = { id: "p1", name: "Made-up", folder: "/made-up/folder", createdMs: 0 }
		const rows = [
			task("old", { updatedMs: 1 }),
			task("new", { updatedMs: 5 }),
			task("working", { status: "running", updatedMs: 2 }),
			task("elsewhere", { updatedMs: 9 }),
		]
		const members = new Map([
			["old", "p1"],
			["new", "p1"],
			["working", "p1"],
			["gone-project", "p9"],
		])
		const { projects, rest } = placeInProjects(rows, [project], members, 10)
		expect(projects).toHaveLength(1)
		expect(projects[0]).toMatchObject({ kind: "project", label: "Made-up", project })
		expect(projects[0].description).toBe("folder · 1 working")
		expect(projects[0].children.map((node) => node.taskId)).toEqual(["working", "new", "old"])
		expect(rest.map((node) => node.taskId)).toEqual(["elsewhere"])
	})

	it("are shown when they have no session yet", () => {
		const project = { id: "p1", name: "Empty", folder: "C:\\made-up\\empty\\", createdMs: 0 }
		const { projects } = placeInProjects([], [project], new Map())
		expect(projects[0]).toMatchObject({ children: [], description: "empty" })
	})
})

describe("sub agents that work", () => {
	it("are counted at every depth, not the ones that finished, nor sub tasks", () => {
		const agent = (status: SessionTreeNode["status"], children: SessionTreeNode[] = []): SessionTreeNode => ({
			id: `session:${Math.random()}`,
			kind: "subagent",
			label: "agent",
			taskId: "t",
			status,
			children,
		})
		const children: SessionTreeNode[] = [
			agent("running", [agent("running"), agent("done")]),
			agent("done", [agent("running")]),
			{ ...agent("running"), kind: "teammate" },
			task("sub-task", { status: "running", children: [agent("running")] }),
			{ id: "command:x", kind: "command", label: "x", taskId: "t", status: "running", children: [] },
		]
		expect(countWorkingAgents(children)).toBe(4)
		expect(countWorkingAgents([])).toBe(0)
	})
})
