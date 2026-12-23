// Fork: the "Omni Server" provider: a server that does chat and media (pictures, speech, transcripts, videos) behind
// one OpenAI-style address. It speaks what OpenAI Compatible speaks; it has its own address and key, and what its list
// says of a model is asked for when a session starts, so the context size is the one the model is loaded with now.
import { OMNI_PROVIDER_ID, readOmniModels } from "@cline/core"
import type { ModelInfo } from "@cline/llms"
import type { ModelInfo as ListedModelInfo } from "@shared/api"
import { fetch } from "@/shared/net"
import type { ResolvedModelSelection } from "./model-catalog/contracts"
import { parseProviderId } from "./model-catalog/provider-id"
import { resolveRuntimeModelSelection } from "./model-catalog/store"
import { getProviderSettingsManager } from "./provider-migration"

/** A slow list doesn't hold a session's start up for longer. */
const WAIT_MS = 3_000

/** What the server's list says of a model; undefined: nothing (no answer, not listed, or only its name). */
export async function listedOmniModel(session: {
	baseUrl?: string
	apiKey?: string
	modelId?: string
}): Promise<ModelInfo | undefined> {
	if (!session.modelId) {
		return undefined
	}
	try {
		const { headers } = getProviderSettingsManager().getProviderSettings(OMNI_PROVIDER_ID) ?? {}
		const models = await readOmniModels({ ...session, headers, fetch }, { timeoutMs: WAIT_MS })
		const model = models[session.modelId]
		return model?.contextWindow || model?.maxTokens || model?.modalities ? model : undefined
	} catch {
		// The chat itself says it when the server is off or refuses the key.
		return undefined
	}
}

/** A model as the server's list gives it, with the user's own values over it (the settings page). */
export function omniModelSelection(modelId: string, listed: ListedModelInfo): ResolvedModelSelection {
	const selection = resolveRuntimeModelSelection(parseProviderId(OMNI_PROVIDER_ID), modelId, listed)
	const takesPictures = selection.overrides?.supportsVision
	const { modalities } = selection.modelInfo
	if (takesPictures === undefined || !modalities) {
		return selection
	}
	const others = modalities.input.filter((input) => input !== "image")
	return {
		...selection,
		modelInfo: {
			...selection.modelInfo,
			modalities: { ...modalities, input: takesPictures ? [...others, "image"] : others },
		},
	}
}
