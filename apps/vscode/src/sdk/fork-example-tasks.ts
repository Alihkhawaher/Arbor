// Fork: Arbor's example tasks, recorded (example/tasks/recorded.json). They go in Arbor's own storage as saved tasks,
// in the format History reads for tasks from before the SDK (state/taskHistory.json and tasks/<id>/), so the project
// "Arbor example" has a task and its reviewer sub task to open before any model runs. Cline's own data folder, which
// the Marketplace Cline shares, is not touched.
import * as fs from "node:fs"
import * as path from "node:path"
import { pathToFileURL } from "node:url"
import type { MessageWithMetadata as SdkMessage } from "@cline/llms"
import type { HistoryItem } from "@shared/HistoryItem"
import { sdkMessagesToDisplayClineMessages } from "./sdk-task-history"

interface RecordedTask {
	key: string
	parent?: string
	title: string
	provider?: string
	model?: string
	messages: { role: "user" | "assistant"; content: unknown }[]
}

export interface SeedExampleTasksOptions {
	/** The bundled recorded.json. */
	recordedFile: string
	/** Arbor's storage: History reads state/ and tasks/ there. */
	storageDir: string
	/** The example's folder. */
	folder: string
	now?: number
	/** Puts a sub task under its parent. */
	link: (taskId: string, parentId: string) => void
	/** Puts a task in the project. */
	assign: (taskId: string) => void
}

/** Every string in a value, with {{name}} filled in. */
export function fillIn<T>(value: T, values: Record<string, string>): T {
	if (typeof value === "string") {
		return value.replace(/\{\{(\w+)\}\}/g, (whole, name: string) => values[name] ?? whole) as T
	}
	if (Array.isArray(value)) {
		return value.map((item) => fillIn(item, values)) as T
	}
	if (value && typeof value === "object") {
		return Object.fromEntries(Object.entries(value).map(([key, item]) => [key, fillIn(item, values)])) as T
	}
	return value
}

function readJson<T>(file: string, fallback: T): T {
	try {
		return JSON.parse(fs.readFileSync(file, "utf8")) as T
	} catch {
		return fallback
	}
}

function writeJson(file: string, value: unknown): void {
	fs.mkdirSync(path.dirname(file), { recursive: true })
	const temporary = `${file}.${process.pid}.tmp`
	fs.writeFileSync(temporary, JSON.stringify(value, null, "\t"))
	fs.renameSync(temporary, file)
}

function newId(ms: number): string {
	return `${ms}_${Math.random().toString(36).slice(2, 7).padEnd(5, "0")}`
}

/** Whether a task is one of the recorded ones: new, though saved in the old format, so no "legacy task" warning. */
export function isExampleTask(taskId: string, storageDir: string): boolean {
	const noted = readJson<Record<string, string>>(path.join(storageDir, "fork", "example-tasks.json"), {})
	return Object.values(noted).includes(taskId)
}

/**
 * Adds the recorded example tasks, once: when they are already there (the ids noted in fork/example-tasks.json are
 * still in History), nothing changes, so opening the example again adds no copies. Returns the tasks' ids by key.
 */
export function seedExampleTasks(options: SeedExampleTasksOptions): Record<string, string> {
	const historyFile = path.join(options.storageDir, "state", "taskHistory.json")
	const noteFile = path.join(options.storageDir, "fork", "example-tasks.json")
	const history = readJson<HistoryItem[]>(historyFile, [])
	const noted = readJson<Record<string, string>>(noteFile, {})
	const ids = new Set(history.map((item) => item.id))
	if (Object.keys(noted).length > 0 && Object.values(noted).every((id) => ids.has(id))) {
		return noted
	}

	const { tasks } = readJson<{ tasks: RecordedTask[] }>(options.recordedFile, { tasks: [] })
	const now = options.now ?? Date.now()
	// The recording ends a minute ago; its messages are a few seconds apart.
	const step = 6_000
	const length = tasks.reduce((sum, task) => sum + task.messages.length, 0)
	let ts = now - 60_000 - length * step
	const taskIds = Object.fromEntries(tasks.map((task, index) => [task.key, newId(ts + index)]))
	const app = path.join(options.folder, "shop", "app.js")
	const date = new Date(now)
	const values = {
		...taskIds,
		folder: options.folder,
		app,
		appJson: JSON.stringify(app).slice(1, -1),
		pageUrl: pathToFileURL(path.join(options.folder, "shop", "index.html")).href,
		date: `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, "0")}-${String(date.getDate()).padStart(2, "0")}`,
		time: date.toString(),
	}

	const added: HistoryItem[] = []
	for (const recorded of tasks) {
		const task = fillIn(recorded, values)
		const id = taskIds[task.key]
		const messages = task.messages.map((message) => ({ ...message, ts: (ts += step) })) as unknown as SdkMessage[]
		const rows = sdkMessagesToDisplayClineMessages(messages, undefined, { finalTurnCompleted: true, cwd: options.folder })
		const dir = path.join(options.storageDir, "tasks", id)
		writeJson(path.join(dir, "ui_messages.json"), rows)
		// What a model resumes from: tool results as text, as the API takes them.
		writeJson(
			path.join(dir, "api_conversation_history.json"),
			task.messages.map((message) => ({
				role: message.role,
				content: Array.isArray(message.content)
					? message.content.map((block: { type?: string; content?: unknown; name?: string }) => {
							if (block.type !== "tool_result") {
								return block
							}
							const { name: _name, ...rest } = block
							return {
								...rest,
								content: typeof block.content === "string" ? block.content : JSON.stringify(block.content),
							}
						})
					: message.content,
			})),
		)
		added.push({
			id,
			ts,
			task: task.title,
			tokensIn: 0,
			tokensOut: 0,
			totalCost: 0,
			cwdOnTaskInitialization: options.folder,
			apiProvider: task.provider,
			modelId: task.model,
		})
	}
	writeJson(historyFile, [...added, ...history.filter((item) => !added.some((task) => task.id === item.id))])
	for (const task of tasks) {
		if (task.parent && taskIds[task.parent]) {
			options.link(taskIds[task.key], taskIds[task.parent])
		}
	}
	for (const id of Object.values(taskIds)) {
		options.assign(id)
	}
	writeJson(noteFile, taskIds)
	return taskIds
}
