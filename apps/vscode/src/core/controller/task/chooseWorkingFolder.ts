import { Empty, EmptyRequest } from "@shared/proto/cline/common"
import { Controller } from ".."

/** Asks for the folder a new task works in. */
export async function chooseWorkingFolder(controller: Controller, _request: EmptyRequest): Promise<Empty> {
	const { chooseWorkingFolder: choose } = await import("@/hosts/vscode/choose-folder")
	await choose(controller)
	return Empty.create()
}
