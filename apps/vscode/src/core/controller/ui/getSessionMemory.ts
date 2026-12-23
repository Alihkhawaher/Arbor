import { EmptyRequest, String as ProtoString } from "@shared/proto/cline/common"
import { sessionMemoryStatus } from "@/hosts/vscode/fork-memory-host"
import { Controller } from ".."

/** Fork: whether the session memory is on, and how much it holds, for the settings page. */
export async function getSessionMemory(_controller: Controller, _request: EmptyRequest): Promise<ProtoString> {
	return ProtoString.create({ value: JSON.stringify(sessionMemoryStatus()) })
}
