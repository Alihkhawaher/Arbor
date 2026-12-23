import { Empty, StringRequest } from "@shared/proto/cline/common"
import { openMemorySettings, openSessionMemory as openTab } from "@/hosts/vscode/memory-host"
import { Controller } from ".."

/** Opens the session memory's tab, or with "settings" its settings in VS Code. */
export async function openSessionMemory(_controller: Controller, request: StringRequest): Promise<Empty> {
	await (request.value === "settings" ? openMemorySettings() : openTab())
	return Empty.create()
}
