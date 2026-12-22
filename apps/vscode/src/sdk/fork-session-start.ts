/**
 * Fork: a session starts another. start_session opens a new session in a tab of its own, beside the chats, as a sub
 * task of the caller (listed under it, told to report back with send_to_session), in the caller's folder and
 * project, on the provider (endpoint) and model the caller chooses. list_models says which providers are set up and
 * which models one has, so the caller can choose.
 */
import { type AgentTool, createTool } from "@cline/shared"
import { toLegacyApiProvider } from "@shared/model-catalog/provider-helpers"
import { getProviderModelIdKey } from "@/shared/storage/provider-keys"
import type { Settings } from "@/shared/storage/state-keys"

export const SESSION_START_TOOLS = ["start_session", "list_models"] as const

/** A provider the user has set up (a key, a sign-in or an address), with the model it was saved with. */
export interface ProviderSetUp {
	id: string
	name: string
	model?: string
	local?: boolean
}

export interface StartSessionRequest {
	callerId: string
	message: string
	title?: string
	provider?: string
	model?: string
	folder?: string
	show?: boolean
}

export interface SessionStartDeps {
	/** The providers set up, and the one and model the caller runs on. */
	providers: () => ProviderSetUp[]
	current: (callerId: string) => { provider?: string; model?: string }
	/** A provider's models (id, and context window when known); throws when they can't be listed. */
	models: (provider: string) => Promise<Array<{ id: string; contextWindow?: number }>>
	/** Opens the session and gives it its first message; its id. */
	start: (request: StartSessionRequest & { selection?: Partial<Settings> }) => Promise<string>
}

/** How many sessions one session may start in ten minutes, so a session can't start sessions without end. */
const MAX_STARTS = 5
const START_WINDOW_MS = 10 * 60_000
const MAX_MODELS_LISTED = 60

/** The settings that make a session run on a provider and model, in both Plan and Act modes. */
export function modelSelection(provider: string, model: string): Partial<Settings> {
	const legacy = toLegacyApiProvider(provider)
	return {
		planModeApiProvider: legacy,
		actModeApiProvider: legacy,
		[getProviderModelIdKey(legacy, "plan")]: model,
		[getProviderModelIdKey(legacy, "act")]: model,
	} as Partial<Settings>
}

/** The same provider, whatever it is called: the engine's id ("openai-compatible") or the settings' ("openai"). */
export function sameProvider(a: string | undefined, b: string | undefined): boolean {
	return !!a && !!b && toLegacyApiProvider(a.trim()) === toLegacyApiProvider(b.trim())
}

export function formatProviders(providers: readonly ProviderSetUp[], current: { provider?: string; model?: string }): string {
	return [
		current.provider ? `You run on ${current.provider}${current.model ? `, model ${current.model}` : ""}.` : "",
		providers.length ? "Providers set up (give the id as provider to start_session):" : "No provider is set up.",
		...providers.map(
			(p) =>
				`- ${p.id} (${p.name}${p.local ? ", on this computer or network" : ""})${p.model ? `: saved model ${p.model}` : ""}`,
		),
		"For a provider's models, call list_models with its id.",
	]
		.filter(Boolean)
		.join("\n")
}

export function createSessionStartTools(deps: SessionStartDeps): AgentTool[] {
	const starts = new Map<string, number[]>()

	const listModels = createTool<{ provider?: string; filter?: string }, string>({
		name: "list_models",
		description:
			"Which providers (endpoints) the user has set up and which model each is saved with; with provider, that provider's models. Use it to choose the provider and model for start_session.",
		inputSchema: {
			type: "object",
			properties: {
				provider: { type: "string", description: "A provider's id from the list: its models." },
				filter: { type: "string", description: "Only models whose id has these words." },
			},
			additionalProperties: false,
		},
		execute: async (input, context) => {
			const providers = deps.providers()
			const provider = String(input.provider ?? "").trim()
			if (!provider) {
				return formatProviders(providers, deps.current(context.sessionId ?? ""))
			}
			const found = providers.find((p) => sameProvider(p.id, provider))
			if (!found) {
				throw new Error(`"${provider}" is not set up. ${formatProviders(providers, {})}`)
			}
			const words = String(input.filter ?? "")
				.toLowerCase()
				.split(/\s+/)
				.filter(Boolean)
			const models = (await deps.models(found.id)).filter((m) => words.every((w) => m.id.toLowerCase().includes(w)))
			if (models.length === 0) {
				return `${found.id} lists no model${words.length ? ` matching "${input.filter}"` : ""}.${found.model ? ` Its saved model is ${found.model}.` : ""}`
			}
			const shown = models.slice(0, MAX_MODELS_LISTED)
			return [
				`${models.length} model(s) of ${found.id}${models.length > shown.length ? ` (the first ${shown.length}; narrow with filter)` : ""}:`,
				...shown.map((m) => `- ${m.id}${m.contextWindow ? ` (${Math.round(m.contextWindow / 1000)}k context)` : ""}`),
			].join("\n")
		},
	})

	const startSession = createTool<
		{ message: string; title?: string; provider?: string; model?: string; folder?: string; show?: boolean },
		string
	>({
		name: "start_session",
		description:
			"Start another session (a sub task of yours) with a message, on a provider and model you choose, to work in parallel or to get a second opinion from another model. It opens in a tab of its own beside the chats, in your folder, listed under your session, and is told to send what it found back to you with send_to_session: that comes to you as a new message, so end your turn instead of waiting. Without provider and model it runs on yours. list_models shows what is set up.",
		inputSchema: {
			type: "object",
			properties: {
				message: { type: "string", description: "Its task, self-contained: it doesn't see your chat." },
				title: { type: "string", description: "A short title for its tab." },
				provider: { type: "string", description: "A provider's id from list_models (default: yours)." },
				model: { type: "string", description: "A model id of that provider (default: its saved model)." },
				folder: { type: "string", description: "The folder it works in (default: yours)." },
				show: { type: "boolean", description: "Bring its tab to the front (default false: it opens beside)." },
			},
			required: ["message"],
			additionalProperties: false,
		},
		execute: async (input, context) => {
			const callerId = context.sessionId || context.conversationId
			if (!callerId) {
				throw new Error("This tool needs to know its session, and none was given.")
			}
			const message = String(input.message ?? "").trim()
			if (!message) {
				throw new Error("Give the new session its message.")
			}
			const now = Date.now()
			const recent = (starts.get(callerId) ?? []).filter((t) => now - t < START_WINDOW_MS)
			if (recent.length >= MAX_STARTS) {
				throw new Error(`You started ${recent.length} sessions in the last ten minutes. Wait for their answers first.`)
			}
			const current = deps.current(callerId)
			const askedProvider = String(input.provider ?? "").trim()
			const askedModel = String(input.model ?? "").trim()
			let selection: Partial<Settings> | undefined
			let runsOn = current.provider ? `${current.provider}${current.model ? `, ${current.model}` : ""}` : "your provider"
			if (askedProvider || askedModel) {
				const providers = deps.providers()
				const providerId = askedProvider || current.provider || ""
				const found = providers.find((p) => sameProvider(p.id, providerId))
				if (!found) {
					throw new Error(`"${providerId}" is not set up. ${formatProviders(providers, current)}`)
				}
				const model = askedModel || (sameProvider(found.id, current.provider) ? current.model : undefined) || found.model
				if (!model) {
					throw new Error(`Give a model of ${found.id}: list_models with provider "${found.id}" lists them.`)
				}
				selection = modelSelection(found.id, model)
				runsOn = `${found.id}, ${model}`
			}
			const id = await deps.start({
				callerId,
				message,
				title: String(input.title ?? "").trim() || undefined,
				provider: askedProvider || undefined,
				model: askedModel || undefined,
				folder: String(input.folder ?? "").trim() || undefined,
				show: input.show === true,
				selection,
			})
			starts.set(callerId, [...recent, now])
			return `Started session ${id} on ${runsOn}. It will send its answer to you with send_to_session; end your turn now rather than wait.`
		},
	})

	return [listModels, startSession] as AgentTool[]
}
