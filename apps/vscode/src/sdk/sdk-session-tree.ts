/**
 * Fork: the Sessions view's tree, built from what the extension knows (no VS Code types here).
 *
 * Root rows are the user's tasks: every live one (displayed, working in the background, waiting for the
 * user) and the most recent saved ones. Under a task: its agent team, its subagent and teammate sessions
 * (nested by parent), the commands it left running, and its continue_later timers.
 */

import type { LeftRunningCommand } from "./sdk-foreground-command-coordinator"
import type { ContinueTimer } from "./sdk-session-tools"

export type SessionNodeStatus = "running" | "waiting" | "idle" | "saved" | "done" | "failed" | "cancelled"
export type SessionNodeKind = "task" | "subagent" | "teammate" | "team" | "command" | "timer"
export type LiveTaskStatus = "running" | "waiting" | "idle"

export interface SessionTreeNode {
	/** Unique in the tree. */
	id: string
	kind: SessionNodeKind
	label: string
	description?: string
	tooltip?: string
	status?: SessionNodeStatus
	/** The root task the row belongs to (to open it, or send it a message). */
	taskId: string
	/** For task, subagent and teammate rows. */
	sessionId?: string
	displayed?: boolean
	logPath?: string
	timerId?: string
	children: SessionTreeNode[]
}

export interface SessionTreeTask {
	id: string
	title: string
	updatedMs?: number
	cwd?: string
}

export interface SessionTreeChildRecord {
	sessionId: string
	parentSessionId?: string
	agentId?: string
	isSubagent?: boolean
	teamName?: string
	status: string
	prompt?: string
	startedAt?: string
	updatedAt?: string
}

export interface SessionTreeInput {
	/** Recent tasks, newest first. */
	tasks: SessionTreeTask[]
	displayedTaskId?: string
	/** Live tasks (the displayed one and those in the background) and how they are. */
	live: Map<string, LiveTaskStatus>
	children: SessionTreeChildRecord[]
	commands: LeftRunningCommand[]
	timers: ContinueTimer[]
	teams: Map<string, { name: string; members: number; activeRuns: number }>
	/** How many saved (not live, nothing running) tasks to show. */
	maxSavedTasks?: number
	/** How many child sessions to show under one session. */
	maxChildren?: number
}

const DEFAULT_MAX_SAVED_TASKS = 15
const DEFAULT_MAX_CHILDREN = 20

function oneLine(text: string | undefined, max: number): string {
	const line = (text ?? "").replace(/\s+/g, " ").trim()
	return line.length > max ? `${line.slice(0, max - 1)}…` : line
}

function time(ms: number): string {
	return new Date(ms).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })
}

function childStatus(status: string): SessionNodeStatus {
	switch (status) {
		case "running":
		case "pending":
			return "running"
		case "idle":
			return "idle"
		case "completed":
			return "done"
		case "failed":
			return "failed"
		case "cancelled":
			return "cancelled"
		default:
			return "saved"
	}
}

export function buildSessionTree(input: SessionTreeInput): SessionTreeNode[] {
	const maxSaved = input.maxSavedTasks ?? DEFAULT_MAX_SAVED_TASKS
	const maxChildren = input.maxChildren ?? DEFAULT_MAX_CHILDREN
	const titles = new Map(input.tasks.map((task) => [task.id, task]))

	const childrenOf = new Map<string, SessionTreeChildRecord[]>()
	for (const record of input.children) {
		if (!record.parentSessionId) {
			continue
		}
		const list = childrenOf.get(record.parentSessionId) ?? []
		list.push(record)
		childrenOf.set(record.parentSessionId, list)
	}

	const childNodes = (parentId: string, taskId: string, depth: number): SessionTreeNode[] => {
		if (depth > 4) {
			return []
		}
		const records = (childrenOf.get(parentId) ?? [])
			.slice()
			.sort((a, b) => Date.parse(b.updatedAt ?? b.startedAt ?? "") - Date.parse(a.updatedAt ?? a.startedAt ?? ""))
			.slice(0, maxChildren)
		return records.map((record) => {
			const kind: SessionNodeKind = record.teamName ? "teammate" : "subagent"
			const status = childStatus(record.status)
			return {
				id: `session:${record.sessionId}`,
				kind,
				label: record.agentId || (kind === "teammate" ? "teammate" : "subagent"),
				description: oneLine(record.prompt, 60) || status,
				tooltip: [
					`${kind === "teammate" ? "Teammate" : "Subagent"} ${record.agentId ?? ""}`.trim(),
					`Status: ${status}`,
					record.teamName ? `Team: ${record.teamName}` : undefined,
					record.prompt ? `Task: ${oneLine(record.prompt, 400)}` : undefined,
					`Session: ${record.sessionId}`,
				]
					.filter(Boolean)
					.join("\n"),
				status,
				taskId,
				sessionId: record.sessionId,
				children: childNodes(record.sessionId, taskId, depth + 1),
			}
		})
	}

	const busyTaskIds = new Set<string>([
		...input.commands.map((command) => command.sessionId).filter((id): id is string => !!id),
		...input.timers.map((timer) => timer.sessionId),
	])

	const rootIds: string[] = []
	const add = (id: string | undefined) => {
		if (id && !rootIds.includes(id)) {
			rootIds.push(id)
		}
	}
	add(input.displayedTaskId)
	for (const [id, status] of input.live) {
		if (status !== "idle") {
			add(id)
		}
	}
	for (const id of input.live.keys()) {
		add(id)
	}
	for (const id of busyTaskIds) {
		add(id)
	}
	let saved = 0
	for (const task of input.tasks) {
		if (rootIds.includes(task.id)) {
			continue
		}
		if (saved >= maxSaved) {
			break
		}
		add(task.id)
		saved += 1
	}

	return rootIds.map((taskId) => {
		const task = titles.get(taskId)
		const live = input.live.get(taskId)
		const status: SessionNodeStatus = live ?? "saved"
		const displayed = taskId === input.displayedTaskId
		const children: SessionTreeNode[] = []
		const team = input.teams.get(taskId)
		if (team) {
			children.push({
				id: `team:${taskId}`,
				kind: "team",
				label: `Team ${team.name}`,
				description: `${team.members} teammate${team.members === 1 ? "" : "s"}, ${team.activeRuns} run${team.activeRuns === 1 ? "" : "s"} working`,
				status: team.activeRuns > 0 ? "running" : "idle",
				taskId,
				children: [],
			})
		}
		children.push(...childNodes(taskId, taskId, 0))
		for (const command of input.commands.filter((c) => c.sessionId === taskId)) {
			children.push({
				id: `command:${command.logPath}`,
				kind: "command",
				label: oneLine(command.command, 60),
				description: `running since ${time(command.sinceMs)}`,
				tooltip: `Left running: ${command.command}\nOutput: ${command.logPath}\nThe task gets a message when it ends.`,
				status: "running",
				taskId,
				logPath: command.logPath,
				children: [],
			})
		}
		for (const timer of input.timers.filter((t) => t.sessionId === taskId)) {
			children.push({
				id: `timer:${timer.id}`,
				kind: "timer",
				label: oneLine(timer.note, 60),
				description: `due ${time(timer.dueMs)}`,
				tooltip: `Continue timer ${timer.id}, due ${new Date(timer.dueMs).toLocaleString()}\nNote: ${timer.note}`,
				status: "idle",
				taskId,
				timerId: timer.id,
				children: [],
			})
		}
		const stateWord =
			status === "waiting" ? "waiting for you" : status === "saved" ? undefined : status === "idle" ? "idle" : "working"
		return {
			id: `task:${taskId}`,
			kind: "task",
			label: oneLine(task?.title, 70) || taskId,
			description: [displayed ? "shown" : undefined, stateWord].filter(Boolean).join(", ") || undefined,
			tooltip: [
				oneLine(task?.title, 400) || taskId,
				`Status: ${stateWord ?? "saved"}${displayed ? ", shown in the chat" : ""}`,
				task?.cwd ? `Folder: ${task.cwd}` : undefined,
				task?.updatedMs ? `Last: ${new Date(task.updatedMs).toLocaleString()}` : undefined,
				`Task: ${taskId}`,
			]
				.filter(Boolean)
				.join("\n"),
			status,
			taskId,
			sessionId: taskId,
			displayed,
			children,
		}
	})
}
