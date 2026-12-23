/**
 * The Sessions view's tree, built from what the extension knows (no VS Code types here).
 *
 * Rows are the user's tasks: every live one (open in a tab, working without one, waiting for the user) and the
 * most recent saved ones, grouped by what they need and when they were last used. Under a task: its agent team, its subagent and teammate sessions
 * (nested by parent), the commands it left running, and its continue_later timers.
 */

import type { Project } from "./projects"
import type { LeftRunningCommand } from "./sdk-foreground-command-coordinator"
import type { ContinueTimer } from "./sdk-session-tools"
import type { ProviderFamily } from "./session-models"

export type SessionNodeStatus = "running" | "waiting" | "idle" | "saved" | "done" | "failed" | "cancelled"
export type SessionNodeKind = "project" | "group" | "task" | "subagent" | "teammate" | "team" | "command" | "timer"

/** The provider and model a session runs on. */
export interface SessionModel {
	family: ProviderFamily
	/** The provider's name. */
	label: string
	modelId?: string
}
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
	/** It is open in a tab. */
	displayed?: boolean
	updatedMs?: number
	logPath?: string
	timerId?: string
	/** A task's provider and model. */
	model?: SessionModel
	/** How many of a task's subagents and teammates work now. */
	agentsWorking?: number
	/** The task runs without asking (task-asking.ts). */
	bypass?: boolean
	/** A project row's project. */
	project?: Project
	children: SessionTreeNode[]
}

export interface SessionTreeTask {
	id: string
	title: string
	updatedMs?: number
	cwd?: string
	model?: SessionModel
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
	/** The tasks that have a tab. */
	displayedTaskIds?: Set<string>
	/** Whether a task runs without asking. */
	isBypassed?: (taskId: string) => boolean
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
	now?: number
}

const DEFAULT_MAX_SAVED_TASKS = 100
const DEFAULT_MAX_CHILDREN = 20

function oneLine(text: string | undefined, max: number): string {
	const line = (text ?? "").replace(/\s+/g, " ").trim()
	return line.length > max ? `${line.slice(0, max - 1)}…` : line
}

function time(ms: number): string {
	return new Date(ms).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })
}

/** How long ago, in as few letters as a narrow list needs. */
export function ago(ms: number, now: number): string {
	const minutes = Math.floor((now - ms) / 60_000)
	if (minutes < 1) {
		return "now"
	}
	if (minutes < 60) {
		return `${minutes}m`
	}
	if (minutes < 24 * 60) {
		return `${Math.floor(minutes / 60)}h`
	}
	const days = Math.floor(minutes / (24 * 60))
	return days < 7 ? `${days}d` : new Date(ms).toLocaleDateString([], { day: "numeric", month: "short" })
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
	const now = input.now ?? Date.now()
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
	for (const id of input.displayedTaskIds ?? []) {
		add(id)
	}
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
		const displayed = input.displayedTaskIds?.has(taskId) ?? false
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
		const model = task?.model
		const agentsWorking = countWorkingAgents(children)
		const bypass = input.isBypassed?.(taskId) || undefined
		return {
			id: `task:${taskId}`,
			kind: "task",
			label: oneLine(task?.title, 70) || taskId,
			description:
				[bypass && "⚠ Bypass", stateWord, task?.updatedMs ? ago(task.updatedMs, now) : undefined]
					.filter(Boolean)
					.join(" · ") || undefined,
			tooltip: [
				oneLine(task?.title, 400) || taskId,
				`Status: ${stateWord ?? "saved"}${displayed ? ", open in a tab" : ""}`,
				bypass ? "Bypass: it runs without asking, except before it deletes files for good or overwrites them" : undefined,
				model ? `Model: ${model.label}${model.modelId ? `, ${model.modelId}` : ""}` : undefined,
				agentsWorking > 0 ? `Sub agents working: ${agentsWorking}` : undefined,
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
			updatedMs: task?.updatedMs,
			model,
			agentsWorking,
			bypass,
			children,
		}
	})
}

/** The subagents and teammates under a task that work now, at any depth (sub tasks count for themselves). */
export function countWorkingAgents(children: SessionTreeNode[]): number {
	return children.reduce(
		(sum, child) =>
			child.kind === "subagent" || child.kind === "teammate"
				? sum + (child.status === "running" ? 1 : 0) + countWorkingAgents(child.children)
				: sum,
		0,
	)
}

/**
 * Projects. Each project is a row with its sessions under it (what waits or works first, then the newest);
 * the other sessions are returned to be grouped as before.
 */
export function placeInProjects(
	rows: SessionTreeNode[],
	projectList: Project[],
	members: ReadonlyMap<string, string>,
	now = Date.now(),
): { projects: SessionTreeNode[]; rest: SessionTreeNode[] } {
	const ids = new Set(projectList.map((project) => project.id))
	const under = new Map<string, SessionTreeNode[]>()
	const rest: SessionTreeNode[] = []
	for (const row of rows) {
		const projectId = row.kind === "task" ? members.get(row.taskId) : undefined
		if (projectId && ids.has(projectId)) {
			under.set(projectId, [...(under.get(projectId) ?? []), row])
		} else {
			rest.push(row)
		}
	}
	const rank = (node: SessionTreeNode) => (node.status === "waiting" ? 0 : node.status === "running" ? 1 : 2)
	const projects = projectList.map((project): SessionTreeNode => {
		const children = (under.get(project.id) ?? []).sort(
			(a, b) => rank(a) - rank(b) || (b.updatedMs ?? now) - (a.updatedMs ?? now),
		)
		const working = children.filter((node) => node.status === "running" || node.status === "waiting").length
		return {
			id: `project:${project.id}`,
			kind: "project",
			label: project.name,
			description: [folderName(project.folder), working > 0 ? `${working} working` : undefined].filter(Boolean).join(" · "),
			tooltip: `Project ${project.name}\nFolder: ${project.folder}\n${children.length} session${children.length === 1 ? "" : "s"}`,
			taskId: "",
			project,
			children,
		}
	})
	return { projects, rest }
}

function folderName(folder: string): string {
	return (
		folder
			.replace(/[\\/]+$/, "")
			.split(/[\\/]/)
			.pop() || folder
	)
}

/** Whether something under the row goes on: an agent that works, a command, a timer. */
function hasWork(node: SessionTreeNode): boolean {
	return node.children.some((child) => child.kind === "timer" || child.status === "running" || hasWork(child))
}

/** The task rows in groups: what waits for the user, what works, then by when they were last used. */
export function groupSessionTree(tasks: SessionTreeNode[], now = Date.now()): SessionTreeNode[] {
	const today = new Date(now).setHours(0, 0, 0, 0)
	const day = 24 * 60 * 60 * 1000
	const groups: { id: string; label: string; has: (node: SessionTreeNode) => boolean }[] = [
		{ id: "waiting", label: "Waiting for you", has: (node) => node.status === "waiting" },
		{ id: "working", label: "Working", has: (node) => node.status === "running" || hasWork(node) },
		{ id: "today", label: "Today", has: (node) => (node.updatedMs ?? now) >= today },
		{ id: "yesterday", label: "Yesterday", has: (node) => (node.updatedMs ?? now) >= today - day },
		{ id: "week", label: "Last 7 days", has: (node) => (node.updatedMs ?? now) >= today - 6 * day },
		{ id: "older", label: "Older", has: () => true },
	]
	const rows = new Map(groups.map((group) => [group.id, [] as SessionTreeNode[]]))
	for (const node of tasks) {
		const group = groups.find((candidate) => candidate.has(node))
		rows.get(group?.id ?? "older")?.push(node)
	}
	return groups.flatMap(({ id, label }) => {
		const children = (rows.get(id) ?? []).sort((a, b) => (b.updatedMs ?? now) - (a.updatedMs ?? now))
		return children.length > 0 ? [{ id: `group:${id}`, kind: "group" as const, label, taskId: "", children }] : []
	})
}

/** The first message of a task that is open now. */
export interface OpenTask {
	id: string
	prompt: string
	startedMs: number
}

/** Names the tasks whose title isn't saved yet, as in a new session, by their first message. */
export function nameOpenTasks<T extends { id: string; title: string; updatedMs?: number }>(
	tasks: T[],
	open: OpenTask[],
): (T | { id: string; title: string; updatedMs: number })[] {
	const prompts = new Map(open.map((task) => [task.id, task.prompt]))
	const saved = new Set(tasks.map((task) => task.id))
	return [
		...open
			.filter((task) => !saved.has(task.id))
			.map((task) => ({ id: task.id, title: task.prompt, updatedMs: task.startedMs })),
		...tasks.map((task) => (task.title.trim() ? task : { ...task, title: prompts.get(task.id) ?? "" })),
	]
}
