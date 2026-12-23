// The Sessions view's tree.
import { describe, expect, it } from "vitest"
import { ago, buildSessionTree, groupSessionTree, nameOpenTasks, type SessionTreeInput } from "./sdk-session-tree"

function input(overrides: Partial<SessionTreeInput> = {}): SessionTreeInput {
	return {
		tasks: [
			{ id: "t1", title: "Newest saved task", updatedMs: 3 },
			{ id: "t2", title: "Working in the background", updatedMs: 2 },
			{ id: "t3", title: "Shown in the chat", updatedMs: 1 },
		],
		displayedTaskIds: new Set(["t3"]),
		live: new Map([
			["t3", "idle"],
			["t2", "waiting"],
		]),
		children: [],
		commands: [],
		timers: [],
		teams: new Map(),
		now: 60_003,
		...overrides,
	}
}

describe("buildSessionTree", () => {
	it("puts the shown task first, then live ones, then recent saved ones", () => {
		const tree = buildSessionTree(input())
		expect(tree.map((node) => [node.taskId, node.status, node.description])).toEqual([
			["t3", "idle", "idle · 1m"],
			["t2", "waiting", "waiting for you · 1m"],
			["t1", "saved", "1m"],
		])
	})

	it("marks a task that runs without asking", () => {
		const tree = buildSessionTree(input({ isBypassed: (taskId) => taskId === "t2" }))
		const row = (id: string) => tree.find((node) => node.taskId === id)
		expect(row("t2")?.description).toBe("⚠ Bypass · waiting for you · 1m")
		expect(row("t2")?.bypass).toBe(true)
		expect(row("t1")?.bypass).toBeUndefined()
	})

	it("shows only so many saved tasks", () => {
		const tasks = Array.from({ length: 30 }, (_, i) => ({ id: `s${i}`, title: `Task ${i}` }))
		const tree = buildSessionTree(input({ tasks, displayedTaskIds: new Set(), live: new Map(), maxSavedTasks: 5 }))
		expect(tree.map((node) => node.taskId)).toEqual(["s0", "s1", "s2", "s3", "s4"])
	})

	it("nests subagent and teammate sessions under their parent", () => {
		const tree = buildSessionTree(
			input({
				children: [
					{
						sessionId: "c1",
						parentSessionId: "t2",
						agentId: "researcher",
						isSubagent: true,
						status: "running",
						prompt: "Find the API",
					},
					{ sessionId: "c2", parentSessionId: "c1", agentId: "helper", isSubagent: true, status: "completed" },
					{ sessionId: "c3", parentSessionId: "t2", agentId: "tester", teamName: "qa", status: "failed" },
				],
			}),
		)
		const t2 = tree.find((node) => node.taskId === "t2")
		expect(t2?.children.map((node) => [node.kind, node.label, node.status])).toEqual(
			expect.arrayContaining([
				["subagent", "researcher", "running"],
				["teammate", "tester", "failed"],
			]),
		)
		const researcher = t2?.children.find((node) => node.label === "researcher")
		expect(researcher?.description).toBe("Find the API")
		expect(researcher?.children.map((node) => [node.label, node.status, node.taskId])).toEqual([["helper", "done", "t2"]])
	})

	it("lists a task's team, commands left running and timers, and keeps such a task even when old", () => {
		const tree = buildSessionTree(
			input({
				tasks: [{ id: "t1", title: "Task one" }],
				displayedTaskIds: new Set(),
				live: new Map(),
				maxSavedTasks: 0,
				commands: [{ sessionId: "old", command: "npm run build", logPath: "/tmp/build.log", sinceMs: 0 }],
				timers: [{ id: "tm1", sessionId: "old", dueMs: 0, note: "check the build", setMs: 0 }],
				teams: new Map([["old", { name: "qa", members: 2, activeRuns: 1 }]]),
			}),
		)
		expect(tree).toHaveLength(1)
		const old = tree[0]
		expect(old?.label).toBe("old")
		expect(old?.children.map((node) => [node.kind, node.label])).toEqual([
			["team", "Team qa"],
			["command", "npm run build"],
			["timer", "check the build"],
		])
		expect(old?.children[0]?.description).toBe("2 teammates, 1 run working")
		expect(old?.children[1]?.logPath).toBe("/tmp/build.log")
		expect(old?.children[2]?.timerId).toBe("tm1")
	})
})

describe("groupSessionTree", () => {
	const now = new Date(2030, 4, 20, 15, 0).getTime()
	const hour = 60 * 60 * 1000

	it("groups by what needs the user, what works, and when it was last used", () => {
		const tasks = [
			{ id: "old", title: "Old", updatedMs: now - 30 * 24 * hour },
			{ id: "week", title: "Week", updatedMs: now - 3 * 24 * hour },
			{ id: "yesterday", title: "Yesterday", updatedMs: now - 20 * hour },
			{ id: "early", title: "Early", updatedMs: now - 5 * hour },
			{ id: "late", title: "Late", updatedMs: now - hour },
			{ id: "asks", title: "Asks", updatedMs: now - 40 * 24 * hour },
			{ id: "works", title: "Works", updatedMs: now - 40 * 24 * hour },
			{ id: "timer", title: "Timer", updatedMs: now - 40 * 24 * hour },
		]
		const groups = groupSessionTree(
			buildSessionTree(
				input({
					now,
					tasks,
					displayedTaskIds: new Set(),
					live: new Map([
						["asks", "waiting"],
						["works", "running"],
					]),
					timers: [{ id: "x", sessionId: "timer", dueMs: now + hour, note: "look again", setMs: now }],
				}),
			),
			now,
		)
		expect(groups.map((group) => [group.label, group.children.map((node) => node.taskId)])).toEqual([
			["Waiting for you", ["asks"]],
			["Working", ["works", "timer"]],
			["Today", ["late", "early"]],
			["Yesterday", ["yesterday"]],
			["Last 7 days", ["week"]],
			["Older", ["old"]],
		])
	})

	it("says how long ago in a few letters", () => {
		expect([10_000, 5 * 60_000, 3 * hour, 50 * hour].map((ms) => ago(now - ms, now))).toEqual(["now", "5m", "3h", "2d"])
	})
})

describe("nameOpenTasks", () => {
	const open = [{ id: "new", prompt: "made-up question", startedMs: 5 }]

	it("names a new session by its first message, saved without a title or not saved yet", () => {
		expect(nameOpenTasks([{ id: "new", title: "", updatedMs: 7 }], open)).toEqual([
			{ id: "new", title: "made-up question", updatedMs: 7 },
		])
		expect(nameOpenTasks([{ id: "old", title: "Old", updatedMs: 1 }], open)).toEqual([
			{ id: "new", title: "made-up question", updatedMs: 5 },
			{ id: "old", title: "Old", updatedMs: 1 },
		])
	})

	it("keeps a saved title, as after a rename", () => {
		expect(nameOpenTasks([{ id: "new", title: "Renamed", updatedMs: 7 }], open)).toEqual([
			{ id: "new", title: "Renamed", updatedMs: 7 },
		])
	})
})
