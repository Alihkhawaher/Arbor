import { Empty, KeyValuePair } from "@shared/proto/cline/common"
import { writeMediaModel } from "@/hosts/vscode/fork-media-settings"
import { Controller } from ".."

/** Fork: sets one of the media tools' models; new sessions get the tool. */
export async function setMediaModel(_controller: Controller, request: KeyValuePair): Promise<Empty> {
	await writeMediaModel(request.key, request.value ?? "")
	return Empty.create()
}
