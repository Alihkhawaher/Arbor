/** The models a server offers. Each names the same few facts in its own words; all are looked for. */

import { ModelError, type ModelInfo } from "../api";
import { NetError } from "../net";
import { all, type Json, num, str } from "./common";
import { complete } from "./families";
import { levelsOf } from "./table";
import { PATIENCE, type Target } from "./target";

export async function listOf(at: Target): Promise<ModelInfo[]> {
	const { line } = at;
	const rows = line.format === "bedrock" ? await profiles(at) : line.format === "vertex" ? await published(at)
		: line.list === OLLAMA ? await ollamas(at) : rowsOf(await listed(at));
	const models = rows.filter(talks).map((row) => modelOf(at, row)).filter(({ id }) => id && !line.skip?.test(id));
	// llama.cpp's list leaves some things out; `/props` has them. One with many models is asked only for those that it has loaded.
	const loaded = new Set(rows.filter((row) => row?.status?.value === "loaded").map(({ id }) => id));
	const looked = !line.llama ? [] : models.length === 1 ? models : models.filter(({ id }) => loaded.has(id));
	await Promise.all(looked.map(async (only) => {
		const page = models.length === 1 ? "/props" : `/props?model=${encodeURIComponent(only.id)}&autoload=false`;
		const props = await at.get(at.root(page), 5_000).catch((error) => {
			// Older ones (b6000 to b7400) give their list while they still load, and only this page says so.
			if (at.fail(error).loads) throw error;
			return null;
		});
		only.context = num(props?.default_generation_settings?.n_ctx) || only.context;
		const told = saidBy(props, levelsOf(line, only.id).thinking.includes("off"));
		if (told) Object.assign(only, told.length ? levelsOf(line, only.id, told) : { thinking: [] });
		for (const [kind, name] of [["image", "vision"], ["audio", "audio"], ["video", "video"]] as const) {
			if (props?.modalities?.[name] === true && !only.takes.includes(kind)) only.takes.push(kind);
		}
	}));
	return models;
}

/** The levels that a llama.cpp's template knows; null when it doesn't say. `stops`: by its name the model can go without thinking. */
function saidBy(props: Json, stops: boolean): string[] | null {
	const { reasoning_effort_levels: levels, reasoning_effort_rejected: rejected, supports_reasoning_effort: steps } = props?.chat_template_caps ?? {};
	const template = str(props?.chat_template);
	const off = (template ? template.includes("enable_thinking") : stops) ? ["off"] : [];
	if (all(levels).length) return [...off, ...all(levels).filter((level) => !all(rejected).includes(level))];
	if (!template || (steps ?? /reasoning_(effort|strength)/.test(template))) return null;
	return off.length ? ["off", "on"] : [];
}

const propsOf = (at: Target) => at.get(at.root("/props"), 5_000);

/** Whether it is a llama.cpp; undefined when it can't be said now. Fails when nobody is there, as the request would too. */
export async function isLlama(at: Target): Promise<boolean | undefined> {
	try {
		return !!(await propsOf(at))?.default_generation_settings;
	} catch (error) {
		if (error instanceof NetError && (error.kind === "stopped" || error.kind === "unreached")) throw error;
		// One that is silent or broke off may be loading a model, and one that wants a key says nothing about itself.
		return ["busy", "lost", "key"].includes(at.fail(error).kind) ? undefined : false;
	}
}

async function listed(at: Target): Promise<Json> {
	// Anthropic gives 20 of them unless it is asked for more, Google 50.
	const page = { messages: "/models?limit=1000", gemini: "/models?pageSize=1000" }[at.line.format as string] ?? "/models";
	if (at.line.list) {
		try {
			return await at.get(at.root(at.line.list));
		} catch (error) {
			// An older one, or a gateway in front of it, has only the usual list.
			if (at.fail(error).kind !== "refused") throw error;
		}
	}
	return at.get(at.url(page));
}

function rowsOf(value: Json): Json[] {
	const rows = value?.data ?? value?.models ?? value;
	if (!Array.isArray(rows)) throw new ModelError("refused", "What it answered isn't a list of models. Is the address right?");
	return rows.map((row) => (typeof row === "string" ? { id: row } : row));
}

/** A Claude is called at Amazon by the name of an inference profile, which says where it may run: `global.`, `us.`, `eu.` */
async function profiles(at: Target): Promise<Json[]> {
	const base = at.base.replace("//bedrock-runtime.", "//bedrock.");
	const said = await at.get(`${base.replace(/\/+$/, "")}/inference-profiles?maxResults=1000&type=SYSTEM_DEFINED`);
	return all(said?.inferenceProfileSummaries)
		.filter(({ inferenceProfileId: id, status }) => /anthropic\.claude-/.test(id) && status !== "INACTIVE")
		.map(({ inferenceProfileId: id, inferenceProfileName: name }) => ({ id, name }));
}

/** Google's own and Anthropic's, each from its publisher's list. A project may be allowed only one of them. */
async function published(at: Target): Promise<Json[]> {
	const { origin } = new URL(at.base);
	const lists = await Promise.allSettled(["google", "anthropic"].map((publisher) =>
		at.get(`${origin}/v1beta1/publishers/${publisher}/models?pageSize=1000`)));
	const found = lists.flatMap((one) => (one.status === "fulfilled" ? all(one.value?.publisherModels) : []));
	const [failed] = lists.filter((one) => one.status === "rejected");
	if (!found.length && failed) throw failed.reason;
	return found.map(({ name }) => ({ id: str(name).replace(/.*\//, "") })).filter(({ id }) => /^(gemini|claude)-/.test(id));
}

const OLLAMA = "/api/tags";

/** Ollama's list says little; each model's own page has what it can do, and the window it gets, which is Ollama's to set. */
async function ollamas(at: Target): Promise<Json[]> {
	const [tags, running] = await Promise.all([at.get(at.root(OLLAMA)), at.get(at.root("/api/ps"), 5_000).catch(() => null)]);
	return Promise.all(rowsOf(tags).map(async ({ name: id }) => {
		const shown = await at.get(at.root("/api/show"), PATIENCE, { model: id }).catch(() => null);
		const loaded = all(running?.models).find(({ name }) => name === id);
		const set = /^num_ctx\s+(\d+)/m.exec(str(shown?.parameters))?.[1];
		const can: string[] | null = shown?.capabilities ? all(shown.capabilities) : null;
		return {
			id, capabilities: can, efforts: shown?.thinking?.values,
			...(can ? { type: can.includes("completion") ? "" : "embedding", supports_tools: can.includes("tools"),
				supports_reasoning: can.includes("thinking") } : {}),
			context_length: num(loaded?.context_length) || num(shown?.serving_context_length) || num(Number(set)),
		};
	}));
}

/** What stands in the first of these places that has something. A place is written as `meta.n_ctx`. */
function first<T>(row: Json, places: string, read: (value: Json) => T): T | undefined {
	return places.split(" ").map((place) => read(place.split(".").reduce((value, name) => value?.[name], row))).find(Boolean);
}
// Some write it as text.
const numberIn = (row: Json, places: string) => first(row, places, (value) => num(Number(value ?? 0))) ?? 0;
const listIn = (row: Json, places: string): string[] =>
	(first(row, places, (value) => (all(value).length ? all(value) : undefined)) ?? [])
		// Ollama's thinking is true or false.
		.map((one) => (typeof one === "boolean" ? (one ? "on" : "off") : str(one).toLowerCase()));

const OTHERS = /embed|whisper|tts|dall-e|moderation|-image|^sora|babbage|davinci|realtime|transcribe|rerank|gpt-audio|ocr|guard/;
const OTHER_KINDS = /embed|image|audio|video|moderation|rerank|transcri|tts|stt|speech|decision/;

/** Not a model for sound, pictures, search or moderation alone. */
function talks(row: Json): boolean {
	if (str(row?.media?.endpoint).trim()) return false; // An Omni Server's: for the media tools.
	const gives = listIn(row, "architecture.output_modalities output_modalities");
	if (gives.length) return gives.includes("text");
	const ways = all(row?.supportedGenerationMethods);
	if (ways.length) return ways.includes("generateContent");
	if (row?.capabilities?.completion_chat === false) return false;
	const kind = str(row?.type) || str(row?.model_type);
	if (kind && kind !== "model") return !OTHER_KINDS.test(kind);
	return !OTHERS.test((str(row?.id) || str(row?.name)).toLowerCase());
}

function modelOf(at: Target, row: Json): ModelInfo {
	const id = (str(row?.id) || str(row?.key) || str(row?.model) || str(row?.name)).replace(/^models\//, "");
	const model: ModelInfo = {
		id, name: str(row?.displayName) || str(row?.display_name) || str(row?.name).replace(/^models\//, "") || id,
		// The size it is loaded with goes before the one it was made with.
		context: numberIn(row, "meta.n_ctx loaded_context_length loaded_instances.0.config.context_length "
			+ "context_length context_window max_model_len max_context_length max_context_window_tokens max_input_tokens inputTokenLimit "
			+ "context_size meta.n_ctx_train top_provider.context_length limits.max_context_length limit.context "
			+ "providers.0.context_length"),
		maxOutput: numberIn(row, "top_provider.max_completion_tokens max_completion_tokens max_output_tokens outputTokenLimit "
			+ "max_output_length max_tokens limit.output"),
		takes: takesOf(row), tools: true, thinking: [], price: priceOf(row),
	};
	const can = [...listIn(row, "supported_parameters"), ...listIn(row, "capabilities"), ...listIn(row, "tags features")];
	const tools = first(row, "capabilities.tools supports_tools supports_function_calling capabilities.function_calling "
		+ "capabilities.trained_for_tool_use supportsTools", (value) => (typeof value === "boolean" ? String(value) : ""));
	if (tools === "false" || (listIn(row, "supported_parameters").length && !can.includes("tools"))) model.tools = false;
	complete(at.line.id, model);
	if (thinks(at, row, can, id)) Object.assign(model, levelsOf(at.line, id, toldOf(row)));
	return model;
}

function takesOf(row: Json): ModelInfo["takes"] {
	const listed = listIn(row, "architecture.input_modalities input_modalities modalities.input inputModalities");
	const can = [...listIn(row, "capabilities"), ...listIn(row, "tags features")];
	const limits = row?.media_limits; // An Omni Server's: what it takes, each with its sizes.
	const says = (places: string) => !!first(row, places, (value) => value === true || value?.supported === true);
	const kinds: [ModelInfo["takes"][number], boolean][] = [
		["image", !!limits?.vision || can.includes("vision") || row?.type === "vlm"
			|| says("capabilities.vision capabilities.image_input supports_image_in supports_vision supports_image_input")],
		["audio", !!limits?.audio || can.includes("audio") || says("capabilities.audio capabilities.audio_input")],
		["video", !!limits?.video || says("capabilities.video supports_video_in")],
		["pdf", listed.includes("file") || says("capabilities.pdf_input")],
	];
	return kinds.filter(([kind, known]) => known || listed.includes(kind)).map(([kind]) => kind);
}

/** The makers and names whose models think, for the many lists that don't say. */
const THINKERS = new RegExp("claude|gemini-([3-9]|2\\.5)|gpt-([5-9]|oss)|^o\\d|grok|deepseek"
	+ "|glm-(4\\.[5-9]|[5-9])|kimi|minimax|qwen-?([3-9]|max|plus|flash)|qwq"
	+ "|magistral|mistral-(small|medium|large)|nemotron|step-|seed|hy3|hunyuan|command-a|gemma-?[4-9]|think|reason|-r1");

function thinks(at: Target, row: Json, can: string[], id: string): boolean {
	const said = first(row, "capabilities.reasoning capabilities.thinking.supported supports_reasoning reasoning thinking",
		(value) => (typeof value === "boolean" ? String(value) : value ? "true" : ""));
	if (said) return said === "true";
	if (listIn(row, "supported_parameters").length) return can.includes("reasoning") || can.includes("reasoning_effort");
	return can.includes("reasoning") || can.includes("thinking") || THINKERS.test(id.toLowerCase()) || !!at.line.local;
}

/** The server's own words for how much a model can think: a list, or Anthropic's `{ low: { supported: true } }`. */
function toldOf(row: Json): string[] {
	const listed = listIn(row,
		"reasoning.supported_efforts capabilities.reasoning.allowed_options efforts supported_reasoning_efforts");
	if (listed.length) return row?.reasoning?.mandatory ? listed.filter((word) => word !== "none") : listed;
	const { effort, thinking } = row?.capabilities ?? {};
	if (!effort?.supported) return row?.reasoning?.mandatory ? ["low", "medium", "high", "max"] : [];
	const off = thinking?.types?.disabled?.supported || thinking?.types?.between_tools?.supported;
	return [...(off ? ["off"] : []), ...Object.keys(effort).filter((level) => effort[level]?.supported)];
}

/** For a million tokens. Said for one token in most lists, as text or number, for a million in the others. */
function priceOf(row: Json): ModelInfo["price"] {
	const prices = row?.pricing ?? row?.metadata?.pricing;
	const [prompt, written] = [numberIn(prices, "prompt input input_tokens"), numberIn(prices, "completion output output_tokens")];
	if (!prompt || !written) return null;
	const cached = numberIn(prices, "input_cache_read cached_input cache_read cached_prompt cache_read_tokens") || prompt;
	const per = (price: number) => (written < 0.001 ? Math.round(price * 1e10) / 1e4 : price);
	return { prompt: per(prompt), cached: per(cached), written: per(written) };
}
