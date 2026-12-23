// Fork: looking at Arbor's session memory (sdk/fork-memory.ts) in VS Code: the command that opens its tab, and what
// the settings page shows of it.
import * as vscode from "vscode"
import { ExtensionRegistryInfo } from "@/registry"
import { memoryFile, memoryIndexing, readMemorySettings } from "@/sdk/fork-memory"
import { type MemoryPageDeps, memoryStatus } from "@/sdk/fork-memory-page"
import type { MemoryStatus } from "@/shared/fork-memory-status"
import { showMemoryPanel } from "./fork-memory-panel"

const OPEN_COMMAND = `${ExtensionRegistryInfo.prefix}.memory.open`

let openSession: MemoryPageDeps["openSession"] = async () => {
	throw new Error("Arbor is still starting.")
}

const deps: MemoryPageDeps = {
	file: memoryFile,
	enabled: () => readMemorySettings().enabled,
	indexing: memoryIndexing,
	openSession: (taskId) => openSession(taskId),
}

export function sessionMemoryStatus(): MemoryStatus {
	return memoryStatus(deps)
}

export async function openSessionMemory(): Promise<void> {
	showMemoryPanel(deps)
}

/** The memory's switch, in VS Code's own settings. */
export async function openMemorySettings(): Promise<void> {
	await vscode.commands.executeCommand("workbench.action.openSettings", `${ExtensionRegistryInfo.prefix}.memory`)
}

export function registerSessionMemory(context: vscode.ExtensionContext, open: MemoryPageDeps["openSession"]): void {
	openSession = open
	context.subscriptions.push(vscode.commands.registerCommand(OPEN_COMMAND, openSessionMemory))
}
