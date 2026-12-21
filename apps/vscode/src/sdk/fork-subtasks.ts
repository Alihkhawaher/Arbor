// Fork: sub tasks. A task started from another one with "New sub task" is listed under it in the Sessions view,
// works in its folder, and is told which session to report to.
import * as fs from "node:fs"
import * as path from "node:path"
import { resolveClineDataDir } from "@cline/shared/storage"
import { Logger } from "@/shared/services/Logger"

export interface ParentTask {
	id: string
	title: string
}

/** The line a sub task's first message starts with. */
export function subtaskHeader(parent: ParentTask): string {
	const title = parent.title.replace(/\s+/g, " ").trim().slice(0, 200) || parent.id
	return (
		`[Sub task of the session "${title}" (session id ${parent.id}). ` +
		"When you finish, send what you found or did to that session with send_to_session.]"
	)
}

const HEADER = /\s*\[Sub task of the session "[^\n]*?" \(session id [^)\n]+\)\. When you finish[^\]\n]*\]\s*$/

/** A task's text without the line about its parent: what the user wrote, to name the task by. */
export function withoutSubtaskHeader(text: string): string {
	return text.replace(HEADER, "")
}

/** Puts each sub task's row under its parent's, when both are listed. Rows stay in their order. */
export function nestSubtasks<T extends { kind: string; taskId: string; children: T[] }>(
	roots: T[],
	parentOf: ReadonlyMap<string, string>,
): T[] {
	if (parentOf.size === 0) {
		return roots
	}
	const byId = new Map(roots.filter((node) => node.kind === "task").map((node) => [node.taskId, node]))
	// A parent chain that comes back to the task (a broken file) leaves it at the top.
	const loops = (taskId: string): boolean => {
		const seen = new Set<string>([taskId])
		for (let id = parentOf.get(taskId); id; id = parentOf.get(id)) {
			if (seen.has(id)) {
				return true
			}
			seen.add(id)
		}
		return false
	}
	const nested = new Set<T>()
	for (const node of roots) {
		const parent = node.kind === "task" ? byId.get(parentOf.get(node.taskId) ?? "") : undefined
		if (parent && parent !== node && !loops(node.taskId)) {
			parent.children.push(node)
			nested.add(node)
		}
	}
	return roots.filter((node) => !nested.has(node))
}

/** Which task each sub task was started from, kept in Cline's data folder so it lasts. */
export class SubtaskLinks {
	private links: Record<string, string> = {}
	private readAtMs = -1

	constructor(private readonly file: string) {}

	parentOf(): Map<string, string> {
		return new Map(Object.entries(this.load()))
	}

	link(taskId: string, parentId: string): void {
		const links = { ...this.load(), [taskId]: parentId }
		try {
			fs.mkdirSync(path.dirname(this.file), { recursive: true })
			const temporary = `${this.file}.${process.pid}.tmp`
			fs.writeFileSync(temporary, JSON.stringify(links, null, "\t"))
			fs.renameSync(temporary, this.file)
			this.links = links
			this.readAtMs = fs.statSync(this.file).mtimeMs
		} catch (error) {
			Logger.warn("[Arbor] Could not save the sub task's parent:", error)
		}
	}

	/** Read again only when another window changed the file. */
	private load(): Record<string, string> {
		try {
			const changedMs = fs.statSync(this.file).mtimeMs
			if (changedMs !== this.readAtMs) {
				const read = JSON.parse(fs.readFileSync(this.file, "utf8"))
				this.links = read && typeof read === "object" && !Array.isArray(read) ? read : {}
				this.readAtMs = changedMs
			}
		} catch {
			// No sub tasks yet.
		}
		return this.links
	}
}

let shared: SubtaskLinks | undefined
export const subtaskLinks = (): SubtaskLinks => {
	shared ??= new SubtaskLinks(path.join(resolveClineDataDir(), "arbor", "subtasks.json"))
	return shared
}
