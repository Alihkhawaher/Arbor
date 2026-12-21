import { Empty, EmptyRequest } from "@shared/proto/cline/common"
import { Controller } from ".."

/** Fork: asks for the folder a new task works in. */
export async function chooseWorkingFolder(controller: Controller, _request: EmptyRequest): Promise<Empty> {
	const { chooseWorkingFolder: choose } = await import("@/hosts/vscode/fork-choose-folder")
	await choose(controller)
	return Empty.create()
}
