/**
 * Auto or Bypass: whether a task asks before it acts. Each task has its own choice, beside Plan and Act.
 *
 * Auto asks as the auto-approve switches say. Bypass runs without a question, but what may delete or overwrite files
 * still asks (sdk-tool-policies.ts). Every new task begins in Auto. The choice is kept in memory only, so it ends when
 * VS Code closes, and only the page's own button sets it (setTaskAsking): no tool, setting, command or file does.
 */

import * as path from "node:path"
import { HostProvider } from "@/hosts/host-provider"
import { Logger } from "@/shared/services/Logger"
import { resolveArborDir } from "@/shared/storage/arbor-dir"
import type { Asking } from "@/shared/task-asking"

export class TaskAsking {
	private readonly bypassed = new Set<string>()

	of(taskId: string | undefined): Asking {
		return taskId && this.bypassed.has(taskId) ? "bypass" : "auto"
	}

	choose(taskId: string, asking: Asking, by: string): void {
		if (this.of(taskId) === asking) {
			return
		}
		if (asking === "bypass") {
			this.bypassed.add(taskId)
		} else {
			this.bypassed.delete(taskId)
		}
		Logger.log(`[TaskAsking] ${taskId}: ${asking} (${by})`)
	}
}

let shared: TaskAsking | undefined

/** The choices of every task in this window. */
export function taskAsking(): TaskAsking {
	shared ??= new TaskAsking()
	return shared
}

/** What decides whether Arbor asks: its settings (MCP servers and their ticks too), VS Code's, the connectors' guards. */
export function arborSettingsFiles(): string[] {
	const storage = HostProvider.get().globalStorageFsPath
	return [
		path.join(resolveArborDir(), "data"),
		path.join(storage, "fork", "connectors-guards.json"),
		// The storage is User/globalStorage/<extension>.
		path.resolve(storage, "..", "..", "settings.json"),
	]
}
