import { EmptyRequest, String as ProtoString } from "@shared/proto/cline/common"
import { readMediaGenerationSettings, readMediaModels } from "@/hosts/vscode/fork-media-settings"
import { Controller } from ".."

/** Fork: the media tools' models (arbor.media.*Model), and what the server's list has for those left empty, for the settings page. */
export async function getMediaModels(controller: Controller, _request: EmptyRequest): Promise<ProtoString> {
	const { server, listed } = await controller.serverMediaModels().catch(() => ({ server: {}, listed: [] }))
	return ProtoString.create({
		value: JSON.stringify({ ...readMediaModels(), server, listed, auto: readMediaGenerationSettings().autoModels !== false }),
	})
}
