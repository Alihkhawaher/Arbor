import { EmptyRequest, String as ProtoString } from "@shared/proto/cline/common"
import { readMediaModels } from "@/hosts/vscode/fork-media-settings"
import { Controller } from ".."

/** Fork: the media tools' models (arbor.media.*Model), for the settings page. */
export async function getMediaModels(_controller: Controller, _request: EmptyRequest): Promise<ProtoString> {
	return ProtoString.create({ value: JSON.stringify(readMediaModels()) })
}
