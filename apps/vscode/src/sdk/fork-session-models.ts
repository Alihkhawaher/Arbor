// Fork: each session has its own provider and model. A session keeps what it was given in its tab and is shown with
// its provider's icon, so one can run on OpenRouter, another on a local server and a third on Claude.
import type { ApiConfiguration } from "@shared/api"
import type { Mode } from "@shared/storage/types"
import { getProviderModelIdKey } from "@/shared/storage/provider-keys"
import { arborFile, isRecord, JsonFile } from "./fork-json-file"

/** The icons a provider is shown with (assets/icons/providers/<family>.svg). */
export type ProviderFamily = "claude" | "openrouter" | "local" | "openai" | "gemini" | "cline" | "omni" | "cloud"

export interface ProviderLook {
	family: ProviderFamily
	/** The provider's name, as the user knows it. */
	label: string
}

const LABELS: Record<string, string> = {
	anthropic: "Claude (Anthropic)",
	"claude-code": "Claude Code",
	openrouter: "OpenRouter",
	openai: "OpenAI Compatible",
	"openai-native": "OpenAI",
	"openai-codex": "OpenAI Codex",
	ollama: "Ollama",
	lmstudio: "LM Studio",
	omni: "Omni Server",
	gemini: "Gemini",
	vertex: "Vertex AI",
	bedrock: "Amazon Bedrock",
	cline: "Cline",
	"cline-pass": "ClinePass",
	litellm: "LiteLLM",
	deepseek: "DeepSeek",
	"vscode-lm": "VS Code LM",
	"vercel-ai-gateway": "Vercel AI Gateway",
	requesty: "Requesty",
	groq: "Groq",
	xai: "xAI",
	mistral: "Mistral",
}

const FAMILIES: Record<string, ProviderFamily> = {
	anthropic: "claude",
	"claude-code": "claude",
	openrouter: "openrouter",
	"openai-native": "openai",
	"openai-codex": "openai",
	ollama: "local",
	lmstudio: "local",
	omni: "omni",
	gemini: "gemini",
	vertex: "gemini",
	cline: "cline",
	"cline-pass": "cline",
}

/** Whether a server address is this computer or the local network. */
export function isLocalAddress(baseUrl: string | undefined): boolean {
	if (!baseUrl?.trim()) {
		return false
	}
	let host: string
	try {
		host = new URL(baseUrl.trim()).hostname.replace(/^\[|\]$/g, "").toLowerCase()
	} catch {
		return false
	}
	if (host === "localhost" || host.endsWith(".localhost") || host.endsWith(".local") || host.endsWith(".lan")) {
		return true
	}
	if (host.includes(":")) {
		return host === "::1" || /^(fe80|fc|fd)/.test(host)
	}
	const parts = host.split(".").map(Number)
	if (parts.length === 4 && parts.every((part) => Number.isInteger(part) && part >= 0 && part <= 255)) {
		const [a, b] = parts
		return a === 127 || a === 10 || (a === 192 && b === 168) || (a === 172 && b >= 16 && b <= 31) || (a === 169 && b === 254)
	}
	// A bare name (no dot) is a computer on the network.
	return !host.includes(".")
}

/** How a provider is shown. A compatible server (OpenAI Compatible, LiteLLM) on this computer or the network is local. */
export function providerLook(provider: string | undefined, config: Partial<ApiConfiguration> = {}): ProviderLook {
	// The engine saves OpenAI Compatible as "openai-compatible"; the settings call it "openai".
	const id = provider?.trim() === "openai-compatible" ? "openai" : (provider?.trim() ?? "")
	const label = LABELS[id] ?? (id ? id.charAt(0).toUpperCase() + id.slice(1) : "No provider")
	const baseUrl = id === "openai" ? config.openAiBaseUrl : id === "litellm" ? config.liteLlmBaseUrl : undefined
	if ((id === "openai" || id === "litellm") && isLocalAddress(baseUrl)) {
		return { family: "local", label: `${label}, local` }
	}
	return { family: FAMILIES[id] ?? "cloud", label }
}

/** The provider and model a configuration uses in a mode. */
export function selectedModel(config: Partial<ApiConfiguration>, mode: Mode): { provider?: string; modelId?: string } {
	const provider = mode === "plan" ? config.planModeApiProvider : config.actModeApiProvider
	if (!provider) {
		return {}
	}
	const modelId = (config as Record<string, unknown>)[getProviderModelIdKey(provider, mode)]
	return { provider, modelId: typeof modelId === "string" && modelId ? modelId : undefined }
}

interface SavedModel {
	savedMs: number
	selection: Record<string, unknown>
}

/** How many sessions' models are kept; the oldest go first. */
const MAX_SAVED = 1_000

/** Each session's provider and model, kept so a session opened again (after a reload too) runs on its own. */
export class SessionModels {
	private readonly store: JsonFile<Record<string, SavedModel>>

	constructor(file: string) {
		this.store = new JsonFile(
			file,
			() => ({}),
			(read): read is Record<string, SavedModel> => isRecord(read),
		)
	}

	get(taskId: string): Record<string, unknown> | undefined {
		const saved = this.store.read()[taskId]
		return isRecord(saved) && isRecord(saved.selection) ? saved.selection : undefined
	}

	save(taskId: string, selection: Record<string, unknown>, now = Date.now()): void {
		if (Object.keys(selection).length === 0 || sameJson(this.get(taskId), selection)) {
			return
		}
		this.store.update((all) => {
			all[taskId] = { savedMs: now, selection }
			const ids = Object.keys(all)
			if (ids.length > MAX_SAVED) {
				ids.sort((a, b) => (all[a]?.savedMs ?? 0) - (all[b]?.savedMs ?? 0))
				for (const id of ids.slice(0, ids.length - MAX_SAVED)) {
					delete all[id]
				}
			}
			return all
		})
	}
}

function sameJson(a: unknown, b: unknown): boolean {
	return JSON.stringify(a) === JSON.stringify(b)
}

let shared: SessionModels | undefined
export const sessionModels = (): SessionModels => {
	shared ??= new SessionModels(arborFile("session-models.json"))
	return shared
}
