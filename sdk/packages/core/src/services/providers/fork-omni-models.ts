/**
 * Fork: the model list of an Omni Server: a server that does chat and media (pictures, speech, transcripts, videos)
 * behind one OpenAI-style address. `GET <address>/models` names them all; an entry whose `media.endpoint` is set is a
 * media model, which the media tools use and a chat can't. The rest are the chat models, with what the list says
 * about each: context size, longest answer, and what it takes (pictures, sound, video).
 */

import type { ModelInfo } from "@cline/shared";

export const OMNI_PROVIDER_ID = "omni";

const TIMEOUT_MS = 5_000;

const INPUTS = ["text", "image", "audio", "video", "pdf"] as const;
type Input = (typeof INPUTS)[number];

type Fields = Record<string, unknown>;

function fields(value: unknown): Fields | undefined {
	return value && typeof value === "object" && !Array.isArray(value)
		? (value as Fields)
		: undefined;
}

function firstPositive(...values: unknown[]): number | undefined {
	return values.find(
		(value): value is number =>
			typeof value === "number" && Number.isFinite(value) && value > 0,
	);
}

/** What the model takes, when the list says; undefined: it doesn't, and the usual defaults stand. */
function inputsOf(entry: Fields): Input[] | undefined {
	const listed = fields(entry.architecture)?.input_modalities;
	if (Array.isArray(listed)) {
		const known = INPUTS.filter((input) => listed.includes(input));
		return known.length > 0 ? known : undefined;
	}
	const limits = fields(entry.media_limits);
	const media = (
		[
			["image", limits?.vision],
			["audio", limits?.audio],
			["video", limits?.video],
		] as const
	).flatMap(([input, limit]) => (fields(limit) ? [input] : []));
	return media.length > 0 ? ["text", ...media] : undefined;
}

function isChatModel(entry: Fields): boolean {
	const endpoint = fields(entry.media)?.endpoint;
	if (typeof endpoint === "string" && endpoint.trim()) return false;
	const outputs = fields(entry.architecture)?.output_modalities;
	return (
		!Array.isArray(outputs) || outputs.length === 0 || outputs.includes("text")
	);
}

/** The chat models of a list, by their ids exactly as listed (a gateway may put a prefix before them). */
export function parseOmniModels(list: unknown): Record<string, ModelInfo> {
	const data = Array.isArray(list) ? list : fields(list)?.data;
	const models: Record<string, ModelInfo> = {};
	for (const item of Array.isArray(data) ? data : []) {
		const entry = typeof item === "string" ? { id: item } : fields(item);
		const id = entry?.id;
		if (!entry || typeof id !== "string" || !id.trim() || !isChatModel(entry)) {
			continue;
		}
		const inputs = inputsOf(entry);
		// n_ctx is the size the model is loaded with; n_ctx_train, what it could have, isn't what this server takes.
		const contextWindow = firstPositive(
			entry.context_length,
			entry.context_window,
			entry.max_model_len,
			fields(entry.meta)?.n_ctx,
		);
		const maxTokens = firstPositive(
			entry.max_output_tokens,
			entry.max_completion_tokens,
			fields(entry.top_provider)?.max_completion_tokens,
		);
		models[id] = {
			id,
			name: id,
			...(contextWindow ? { contextWindow } : {}),
			...(maxTokens ? { maxTokens } : {}),
			...(inputs ? { modalities: { input: inputs, output: ["text"] } } : {}),
		};
	}
	return models;
}

/**
 * The address to call: an Omni Server's gets its `/v1` when it was given without a path (`http://localhost:8080`). One
 * with a path of its own, and any other provider's, stays as it is. The list, the chat and the media tools all use this.
 */
export function connectionBaseUrl<T extends string | undefined>(
	providerId: string | undefined,
	baseUrl: T,
): T | string {
	if (providerId !== OMNI_PROVIDER_ID || !baseUrl) return baseUrl;
	try {
		const url = new URL(baseUrl.trim());
		if (url.pathname !== "/") return baseUrl;
		url.pathname = "/v1";
		return url.toString();
	} catch {
		return baseUrl;
	}
}

/** The address as a message may show it: without a name, a password or a query. */
function shown(url: string): string {
	try {
		const { origin, pathname } = new URL(url);
		return `${origin}${pathname}`;
	} catch {
		return "the address";
	}
}

export interface OmniServer {
	baseUrl?: string;
	apiKey?: string;
	headers?: Record<string, string>;
	fetch?: typeof fetch;
}

/** Asks the server for its chat models. An error says in plain words what went wrong; it never holds the key. */
export async function readOmniModels(
	server: OmniServer,
	options: { timeoutMs?: number } = {},
): Promise<Record<string, ModelInfo>> {
	const baseUrl = connectionBaseUrl(
		OMNI_PROVIDER_ID,
		server.baseUrl?.trim(),
	)?.replace(/\/+$/, "");
	if (!baseUrl) {
		throw new Error("The server's address isn't set.");
	}
	if (!/^https?:\/\//i.test(baseUrl) || !URL.canParse(baseUrl)) {
		throw new Error(
			"The server's address isn't a web address, such as http://localhost:8080/v1.",
		);
	}
	const address = shown(baseUrl);
	const key = server.apiKey?.trim();
	let response: Response;
	let list: unknown;
	try {
		const headers = new Headers({ "Cache-Control": "no-cache" });
		if (key) headers.set("Authorization", `Bearer ${key}`);
		for (const [name, value] of Object.entries(server.headers ?? {})) {
			headers.set(name, value);
		}
		response = await (server.fetch ?? globalThis.fetch)(`${baseUrl}/models`, {
			headers,
			// The key goes to this server only.
			redirect: "error",
			signal: AbortSignal.timeout(options.timeoutMs ?? TIMEOUT_MS),
		});
	} catch {
		throw new Error(
			`No answer from ${address}. Is the server running, and is the address right?`,
		);
	}
	if (response.status === 401 || response.status === 403) {
		throw new Error(
			key
				? `The server at ${address} refused the API key (HTTP ${response.status}).`
				: `The server at ${address} asks for an API key (HTTP ${response.status}).`,
		);
	}
	if (response.status === 404) {
		throw new Error(
			`There is no model list at ${address}/models (HTTP 404). Does the address end in /v1?`,
		);
	}
	if (!response.ok) {
		throw new Error(
			`The server at ${address} answered HTTP ${response.status} when asked for its models.`,
		);
	}
	try {
		list = await response.json();
	} catch {
		list = undefined;
	}
	if (!Array.isArray(list) && !Array.isArray(fields(list)?.data)) {
		throw new Error(`What ${address}/models answered isn't a model list.`);
	}
	return parseOmniModels(list);
}
