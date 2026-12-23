/**
 * Fork: tools that make pictures, speech and videos, and turn speech into text, on the session's own server.
 *
 * They use the media endpoints of an OpenAI-style API (fork-media-api.ts): the session's own server when its provider
 * is OpenAI Compatible or Omni Server, otherwise the media server in the settings (`arbor.media.baseUrl`). Each tool is offered when
 * its model is set (`arbor.media.imageModel` and so on) or the server's model list names one that does it. What they make is saved in the session's folder, under
 * `arbor.media.outputFolder` unless a path is given, and never over a file that is there. The result names the file
 * on a line `Saved: <path> (<type>, <size>)`, which the chat reads to show it (fork-media-display.ts).
 */

import * as fs from "node:fs/promises"
import * as path from "node:path"
import { type AgentTool, type AgentToolContext, createTool } from "@cline/shared"
import {
	extensionFor,
	MediaApi,
	type MediaCapabilities,
	type MediaEndpoint,
	type MediaExtras,
	type MediaFile,
	type MediaFileInput,
} from "./fork-media-api"
import { playableVideo } from "./fork-media-convert"

export const GENERATE_IMAGE_TOOL = "generate_image"
export const EDIT_IMAGE_TOOL = "edit_image"
export const GENERATE_SPEECH_TOOL = "generate_speech"
export const TRANSCRIBE_AUDIO_TOOL = "transcribe_audio"
export const GENERATE_VIDEO_TOOL = "generate_video"
export const LIST_MEDIA_MODELS_TOOL = "list_media_models"

export const MEDIA_GENERATION_TOOLS = [
	GENERATE_IMAGE_TOOL,
	EDIT_IMAGE_TOOL,
	GENERATE_SPEECH_TOOL,
	TRANSCRIBE_AUDIO_TOOL,
	GENERATE_VIDEO_TOOL,
] as const

/** The settings in `arbor.media` that name a model, as the settings page shows them. */
export const MEDIA_MODEL_KEYS = [
	"imageModel",
	"imageEditModel",
	"speechModel",
	"speechVoice",
	"transcriptionModel",
	"videoModel",
] as const
export type MediaModelKey = (typeof MEDIA_MODEL_KEYS)[number]

export interface MediaGenerationSettings {
	/** Empty: the server's own (see autoModels), else the tool isn't offered. */
	imageModel: string
	/** Empty: the image model. */
	imageEditModel: string
	speechModel: string
	speechVoice: string
	transcriptionModel: string
	videoModel: string
	/** Take a model that isn't set from the server's list, when it says what each does. Default: yes. */
	autoModels?: boolean
	/** Where made files go, relative to the session's folder. */
	outputFolder: string
	/** The media server for a session whose provider isn't OpenAI Compatible or Omni Server; empty: none. */
	baseUrl: string
	apiKey?: string
	/** To turn a video the chat can't play (an AVI, or an MP4 with AAC sound) into one it can (H.264 and MP3). Default ffmpeg. */
	ffmpegPath?: string
}

/** What the tools need of the session they serve. */
export interface MediaSessionConfig {
	providerId?: string
	baseUrl?: string
	apiKey?: string
	headers?: Record<string, string>
	cwd?: string
}

export interface MediaGenerationDeps {
	session: MediaSessionConfig
	getSettings: () => MediaGenerationSettings
	getWorkspaceRoot: () => Promise<string>
	fetch?: typeof fetch
	/** For a video: how often to ask whether it is done. */
	videoPollMs?: number
}

const OMNI = "omni"
/** The providers whose own server makes the media. */
const OPENAI_COMPATIBLE = new Set(["openai", "openai-compatible", OMNI])
const REQUEST_TIMEOUT_MS = 11 * 60_000
const VIDEO_TIMEOUT_MS = 35 * 60_000
const MAX_INPUT_BYTES = 200 * 1024 * 1024
const MAX_PICTURES = 4

const INPUT_TYPES: Record<string, string> = {
	".png": "image/png",
	".jpg": "image/jpeg",
	".jpeg": "image/jpeg",
	".webp": "image/webp",
	".gif": "image/gif",
	".mp3": "audio/mpeg",
	".mpga": "audio/mpeg",
	".mpeg": "audio/mpeg",
	".wav": "audio/wav",
	".m4a": "audio/mp4",
	".mp4": "video/mp4",
	".webm": "video/webm",
	".ogg": "audio/ogg",
	".oga": "audio/ogg",
	".opus": "audio/ogg",
	".flac": "audio/flac",
	".aac": "audio/aac",
	".mov": "video/quicktime",
}

/** The server the tools use for this session, if any. */
export function mediaEndpointFor(
	session: MediaSessionConfig,
	settings: Pick<MediaGenerationSettings, "baseUrl" | "apiKey">,
): MediaEndpoint | undefined {
	if (session.providerId && OPENAI_COMPATIBLE.has(session.providerId) && session.baseUrl?.trim()) {
		return { baseUrl: session.baseUrl.trim(), apiKey: session.apiKey, headers: session.headers }
	}
	if (settings.baseUrl.trim()) {
		return { baseUrl: settings.baseUrl.trim(), apiKey: settings.apiKey }
	}
	return undefined
}

/**
 * The session config the extension builds may leave the key, the address or the
 * provider's own headers to the saved provider settings (providers.json), which
 * core merges in for the chat. Do the same for the media endpoints.
 */
export function withStoredProviderSettings(
	session: MediaSessionConfig,
	stored: { apiKey?: string; baseUrl?: string; headers?: Record<string, string> | null } | undefined,
): MediaSessionConfig {
	if (!stored) return session
	const headers = { ...(stored.headers ?? {}), ...(session.headers ?? {}) }
	return {
		...session,
		apiKey: session.apiKey || stored.apiKey,
		baseUrl: session.baseUrl?.trim() ? session.baseUrl : stored.baseUrl,
		headers: Object.keys(headers).length > 0 ? headers : undefined,
	}
}

export function formatBytes(bytes: number): string {
	if (bytes < 1024) return `${bytes} B`
	if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`
	return `${(bytes / 1024 / 1024).toFixed(1)} MB`
}

/** A short file name from a prompt: its first words, in letters and digits. */
export function nameFromPrompt(prompt: string, fallback: string): string {
	const words = prompt
		.toLowerCase()
		.normalize("NFKD")
		.replace(/\p{M}+/gu, "")
		.replace(/[^a-z0-9]+/g, " ")
		.trim()
		.split(" ")
		.filter(Boolean)
		.slice(0, 6)
		.join("-")
		.slice(0, 48)
		.replace(/-+$/, "")
	return words || fallback
}

function stamp(date = new Date()): string {
	const two = (n: number) => String(n).padStart(2, "0")
	return `${date.getFullYear()}${two(date.getMonth() + 1)}${two(date.getDate())}-${two(date.getHours())}${two(date.getMinutes())}${two(date.getSeconds())}`
}

async function exists(file: string): Promise<boolean> {
	try {
		await fs.access(file)
		return true
	} catch {
		return false
	}
}

const endpointOf = (c: MediaCapabilities) => (typeof c.endpoint === "string" ? c.endpoint : "").replace(/^\/?(v1\/)?/, "")

/**
 * The settings, with each model that isn't set taken from the server's list: the first whose `media.endpoint` is the
 * one that tool calls. A server whose list doesn't say (OpenAI's own) changes nothing.
 *
 * The settings are shared by all providers, so a model set by hand may be another server's. On an Omni Server (its id
 * is given) one that its list doesn't name gives way to the server's own for that job.
 */
export function withServerModels(
	settings: MediaGenerationSettings,
	caps: Map<string, MediaCapabilities>,
	providerId?: string,
): MediaGenerationSettings {
	if (settings.autoModels === false) {
		return settings
	}
	if (providerId === OMNI) {
		const here = (model: string) => (caps.has(model) ? model : "")
		const own = withServerModels(
			{
				...settings,
				imageModel: here(settings.imageModel),
				imageEditModel: here(settings.imageEditModel),
				speechModel: here(settings.speechModel),
				transcriptionModel: here(settings.transcriptionModel),
				videoModel: here(settings.videoModel),
			},
			caps,
		)
		return {
			...own,
			imageModel: own.imageModel || settings.imageModel,
			// Empty there means the picture model, the server's own.
			imageEditModel: own.imageEditModel || (own.imageModel ? "" : settings.imageEditModel),
			speechModel: own.speechModel || settings.speechModel,
			transcriptionModel: own.transcriptionModel || settings.transcriptionModel,
			videoModel: own.videoModel || settings.videoModel,
		}
	}
	const first = (test: (endpoint: string, c: MediaCapabilities) => boolean) =>
		([...caps].find(([, c]) => c.default === true && test(endpointOf(c), c)) ??
			[...caps].find(([, c]) => test(endpointOf(c), c)))?.[0] ?? ""
	const imageModel = settings.imageModel || first((endpoint) => endpoint === "images/generations")
	// The picture model changes pictures too, unless the server says it can't.
	// A default the server marks stays even then: the server says what can edit, and the agent chooses.
	const imageCanEdit = !!imageModel && (caps.get(imageModel)?.edits !== false || caps.get(imageModel)?.default === true)
	return {
		...settings,
		imageModel,
		imageEditModel:
			settings.imageEditModel ||
			(imageCanEdit
				? ""
				: first((endpoint, c) => endpoint === "images/edits" || (endpoint.startsWith("images/") && c.edits === true))),
		speechModel: settings.speechModel || first((endpoint) => endpoint === "audio/speech"),
		transcriptionModel: settings.transcriptionModel || first((endpoint) => endpoint === "audio/transcriptions"),
		videoModel: settings.videoModel || first((endpoint) => endpoint.startsWith("videos")),
	}
}

/** The media models a session's server lists, for the settings page to choose from. */
export async function listedMediaModels(
	session: MediaSessionConfig,
	settings: MediaGenerationSettings,
	fetchFn?: typeof fetch,
): Promise<string[]> {
	const endpoint = mediaEndpointFor(session, settings)
	return endpoint ? [...(await mediaCapabilities(endpoint, fetchFn)).keys()] : []
}

/** The models the server's own list gives for the settings left empty, for the settings page. */
export async function serverMediaModels(
	session: MediaSessionConfig,
	settings: MediaGenerationSettings,
	fetchFn?: typeof fetch,
): Promise<Partial<Record<MediaModelKey, string>>> {
	const endpoint = settings.autoModels === false ? undefined : mediaEndpointFor(session, settings)
	if (!endpoint) {
		return {}
	}
	const caps = await mediaCapabilities(endpoint, fetchFn)
	const used = withServerModels(settings, caps, session.providerId)
	const speech = caps.get(used.speechModel)
	// Only a voice the server names itself; the page already says what an empty field means.
	const voice = speech?.default_voice || speech?.voices?.length ? settingsVoice(settings.speechVoice, speech) : ""
	const found: Partial<Record<MediaModelKey, string>> = {}
	for (const key of ["imageModel", "imageEditModel", "speechModel", "transcriptionModel", "videoModel"] as const) {
		if (used[key] && used[key] !== settings[key]) found[key] = used[key]
	}
	if (voice) found.speechVoice = voice
	return found
}

class MediaTools {
	constructor(
		private readonly deps: MediaGenerationDeps,
		private readonly caps: Map<string, MediaCapabilities>,
	) {}

	async folder(context: AgentToolContext): Promise<string> {
		return this.deps.session.cwd || context.cwd || (await this.deps.getWorkspaceRoot())
	}

	/** A file in the session's folder; outside it is refused. */
	async resolve(given: string, context: AgentToolContext): Promise<string> {
		const root = path.resolve(await this.folder(context))
		const file = path.resolve(root, given.trim())
		const relative = path.relative(root, file)
		if (relative.startsWith("..") || path.isAbsolute(relative)) {
			throw new Error(`${given} is outside the session's folder (${root}).`)
		}
		return file
	}

	async readInput(given: string, context: AgentToolContext, kinds: string[]): Promise<MediaFileInput> {
		if (!given?.trim()) {
			throw new Error("Give the file's path.")
		}
		const root = await this.folder(context)
		const file = path.isAbsolute(given) ? path.normalize(given) : path.resolve(root, given)
		const mediaType = INPUT_TYPES[path.extname(file).toLowerCase()]
		if (!mediaType || !kinds.some((kind) => mediaType.startsWith(`${kind}/`))) {
			throw new Error(`${path.basename(file)} isn't ${kinds.join(" or ")} this tool takes.`)
		}
		const stat = await fs.stat(file)
		if (!stat.isFile()) {
			throw new Error(`Not a file: ${file}`)
		}
		if (stat.size > MAX_INPUT_BYTES) {
			throw new Error(`${path.basename(file)} is too large (${formatBytes(stat.size)}).`)
		}
		return { bytes: new Uint8Array(await fs.readFile(file)), name: path.basename(file), mediaType }
	}

	/**
	 * Saves what was made, never over a file that is there. `given` names the file (its extension follows what came
	 * back); without it the file goes in the output folder, named after the prompt.
	 */
	async save(
		files: MediaFile[],
		context: AgentToolContext,
		given: string | undefined,
		prompt: string,
		fallback: string,
	): Promise<string[]> {
		const settings = this.deps.getSettings()
		const named = `${nameFromPrompt(prompt, fallback)}-${stamp()}`
		let base = given?.trim()
			? await this.resolve(given, context)
			: await this.resolve(path.join(settings.outputFolder || "media", named), context)
		// A folder that is there (".", "media") means: in it, named after the prompt; not "<folder>.png" beside it.
		if (given?.trim() && (await fs.stat(base).catch(() => undefined))?.isDirectory()) {
			base = path.join(base, named)
		}
		const stem = base.slice(0, base.length - path.extname(base).length) || base
		const saved: string[] = []
		for (const [index, file] of files.entries()) {
			const extension = `.${extensionFor(file.mediaType)}`
			const numbered = files.length > 1 ? `${stem}-${index + 1}` : stem
			let target = `${numbered}${extension}`
			for (let n = 2; await exists(target); n++) {
				target = `${numbered}-${n}${extension}`
			}
			await fs.mkdir(path.dirname(target), { recursive: true })
			await fs.writeFile(target, file.bytes, { flag: "wx" })
			saved.push(target)
		}
		return saved
	}

	report(what: string, saved: string[], files: MediaFile[], extra?: string): string {
		const lines = saved.map((file, i) => `Saved: ${file} (${files[i].mediaType}, ${formatBytes(files[i].bytes.length)})`)
		return [`${what}:`, ...lines, ...(extra ? [extra] : [])].join("\n")
	}

	api(context: AgentToolContext): MediaApi {
		const endpoint = mediaEndpointFor(this.deps.session, this.deps.getSettings())
		if (!endpoint) {
			throw new Error(
				"No media server: this session's provider isn't OpenAI Compatible or Omni Server, and arbor.media.baseUrl is empty.",
			)
		}
		return new MediaApi(endpoint, {
			fetch: this.deps.fetch,
			signal: context.signal,
			pollMs: this.deps.videoPollMs,
			// A preview (a partial picture, a video's frame) rides along as a data: URL, when it is small enough to send to
			// the chat page on every update.
			onProgress: (note, preview) =>
				context.emitUpdate?.({
					note,
					...(preview && preview.bytes.length <= MAX_PREVIEW_BYTES
						? { preview: `data:${preview.mediaType};base64,${Buffer.from(preview.bytes).toString("base64")}` }
						: {}),
				}),
		})
	}

	model(key: "imageModel" | "imageEditModel" | "speechModel" | "transcriptionModel" | "videoModel"): string {
		const settings = withServerModels(this.deps.getSettings(), this.caps, this.deps.session.providerId)
		const model = settings[key] || (key === "imageEditModel" ? settings.imageModel : "")
		if (!model) {
			throw new Error(`No model is set for this (arbor.media.${key}).`)
		}
		return model
	}

	/**
	 * The model for a call: the one the agent named, else the settings' or the server's. What the agent asks of a
	 * model it named goes to the server as it is, so the server's error says what that model can't do.
	 */
	choose(key: Parameters<MediaTools["model"]>[0], named: string | undefined) {
		const model = named?.trim() || this.model(key)
		const caps = this.caps.get(model)
		return {
			model,
			caps,
			named: !!named?.trim(),
			options: (given: unknown, offered: string[], covered: string[]) =>
				pickOptions(given, named?.trim() ? offered : otherOptions(caps, covered)),
		}
	}
}

/** The agent's choice of model, for every media tool. */
const modelField = {
	type: "string",
	description:
		"The model to use, by its id from list_media_models. Optional: without it the user's or the server's default does the job.",
}

interface ImageInput {
	model?: string
	prompt: string
	path?: string
	size?: string
	quality?: string
	background?: string
	n?: number
	options?: Record<string, unknown>
}

interface EditInput {
	model?: string
	prompt: string
	images: string[] | string
	mask?: string
	path?: string
	size?: string
	n?: number
	options?: Record<string, unknown>
}

interface SpeechInput {
	model?: string
	text: string
	voice?: string
	format?: string
	speed?: number
	instructions?: string
	language?: string
	dialect?: string
	options?: Record<string, unknown>
	path?: string
}

interface TranscribeInput {
	model?: string
	path: string
	language?: string
	prompt?: string
	save_to?: string
}

interface VideoInput {
	model?: string
	prompt: string
	seconds?: number
	size?: string
	image?: string
	options?: Record<string, unknown>
	path?: string
}

const pathField = {
	type: "string",
	description:
		"Where to save it, relative to the session's folder, without an extension (it follows the file's type). Optional: by default it goes in the media folder, named after the prompt.",
}

function count(n: number | undefined, max = MAX_PICTURES): number {
	return Math.min(max, Math.max(1, Math.round(Number(n) || 1)))
}

/** The number as the agent gave it: the model it named answers for its own limit. */
function asked(n: number | undefined): number | undefined {
	return Number.isFinite(Number(n)) && Number(n) > 0 ? Math.round(Number(n)) : undefined
}

const CAPABILITY_TIMEOUT_MS = 3_000
const LIST_TIMEOUT_MS = 20_000
/** The largest preview sent to the chat with a progress note. */
const MAX_PREVIEW_BYTES = 2 * 1024 * 1024
const CAPABILITY_KEEP_MS = 5 * 60_000
const capabilityCache = new Map<string, { at: number; models: Promise<Map<string, MediaCapabilities>> }>()

/**
 * What each model can do, from the server's `GET /models` (each model's `media` object), read once in a few minutes
 * per server. A server that doesn't answer in time, or gives no `media`, leaves it empty: OpenAI's defaults then.
 */
export function mediaCapabilities(endpoint: MediaEndpoint, fetchFn?: typeof fetch): Promise<Map<string, MediaCapabilities>> {
	const key = `${endpoint.baseUrl}\n${endpoint.apiKey ?? ""}`
	const cached = capabilityCache.get(key)
	if (cached && Date.now() - cached.at < CAPABILITY_KEEP_MS) {
		return cached.models
	}
	const models = new MediaApi(endpoint, { fetch: fetchFn, signal: AbortSignal.timeout(CAPABILITY_TIMEOUT_MS) })
		.models()
		.then((list) => new Map(list.flatMap((model) => (model.media ? [[model.id, model.media] as const] : []))))
		.catch(() => {
			capabilityCache.delete(key)
			return new Map<string, MediaCapabilities>()
		})
	capabilityCache.set(key, { at: Date.now(), models })
	return models
}

/** The lists are asked for again: the settings page of an Omni Server, and tests. */
export function forgetMediaCapabilities(): void {
	capabilityCache.clear()
}

/** The speech format to ask for: the one wanted if the server writes it, else mp3, flac or wav, as the spec says. */
export function speechFormat(wanted: string | undefined, caps: MediaCapabilities | undefined): string {
	const formats = caps?.response_formats?.filter((format) => typeof format === "string") ?? []
	if (formats.length === 0) return wanted || "mp3"
	if (wanted && formats.includes(wanted)) return wanted
	return ["mp3", "flac", "wav"].find((format) => formats.includes(format)) ?? formats[0]
}

/**
 * The voice to use when the model names none: the one in the settings if the speech model has it, else the model's
 * own default, else OpenAI's alloy.
 */
export function settingsVoice(configured: string, caps: MediaCapabilities | undefined): string {
	const voices = caps?.voices ?? []
	if (configured && (voices.length === 0 || voices.includes(configured))) return configured
	return caps?.default_voice || configured || "alloy"
}

/** Is an option offered? Yes when the server says nothing about the model; else only when it lists it. */
function advertised(caps: MediaCapabilities | undefined, name: string): boolean {
	return !caps || (caps.extra_params ?? []).includes(name)
}

/** The model options the server lists that no field of the tool already covers. */
function otherOptions(caps: MediaCapabilities | undefined, covered: string[]): string[] {
	return (caps?.extra_params ?? []).filter((name) => typeof name === "string" && !covered.includes(name))
}

function optionsField(names: string[]): Record<string, unknown> {
	return names.length === 0
		? {}
		: {
				options: {
					type: "object",
					description: `Model options this server takes, sent as they are: ${names.join(", ")}. Optional.`,
					properties: Object.fromEntries(names.map((name) => [name, { description: name }])),
					additionalProperties: false,
				},
			}
}

/** The options given that the server listed, as plain values. */
function pickOptions(given: unknown, names: string[]): MediaExtras | undefined {
	if (!given || typeof given !== "object") return undefined
	const picked: MediaExtras = {}
	for (const [name, value] of Object.entries(given as Record<string, unknown>)) {
		if (names.includes(name) && ["string", "number", "boolean"].includes(typeof value)) {
			picked[name] = value as string | number | boolean
		}
	}
	return Object.keys(picked).length > 0 ? picked : undefined
}

function listed(names: string[] | undefined, what: string): string {
	return names && names.length > 0 ? ` ${what}: ${names.slice(0, 40).join(", ")}.` : ""
}

/** The tools this session gets: none without a media server, and each only with a model, set or the server's own. */
export async function createMediaGenerationTools(deps: MediaGenerationDeps): Promise<AgentTool[]> {
	const chosen = deps.getSettings()
	const endpoint = mediaEndpointFor(deps.session, chosen)
	if (!endpoint) {
		return []
	}
	const anyModel = chosen.imageModel || chosen.speechModel || chosen.transcriptionModel || chosen.videoModel
	const caps =
		anyModel || chosen.autoModels !== false
			? await mediaCapabilities(endpoint, deps.fetch)
			: new Map<string, MediaCapabilities>()
	const settings = withServerModels(chosen, caps, deps.session.providerId)
	const tools = new MediaTools(deps, caps)
	const offered: AgentTool[] = []
	/** What any model of a tool's kind takes, as the agent may name another than the default. */
	const optionsOf = (test: (endpoint: string, c: MediaCapabilities) => boolean, usual: string, covered: string[]) => [
		...new Set(
			[...caps].filter(([id, c]) => id === usual || test(endpointOf(c), c)).flatMap(([, c]) => otherOptions(c, covered)),
		),
	]

	if (settings.imageModel) {
		const imageCaps = caps.get(settings.imageModel)
		const covered = ["size", "quality", "background", "n"]
		const imageOptions = optionsOf((endpoint) => endpoint === "images/generations", settings.imageModel, covered)
		const maxImages = Math.min(MAX_PICTURES, imageCaps?.max_n || MAX_PICTURES)
		offered.push(
			createTool<ImageInput, string>({
				name: GENERATE_IMAGE_TOOL,
				description:
					"Make a picture from a description, with the image model, and save it as a file in the working folder. The result gives the file's path; the user sees the picture in the chat.",
				inputSchema: {
					type: "object",
					properties: {
						prompt: { type: "string", description: "What the picture shows, in detail." },
						model: modelField,
						path: pathField,
						size: {
							type: "string",
							description: `For example 1024x1024, 1536x1024 or 1024x1536.${imageCaps?.default_size ? ` Default ${imageCaps.default_size}.` : ""} Optional.`,
						},
						quality: { type: "string", description: "For example low, medium, high or auto. Optional." },
						background: { type: "string", description: "transparent, opaque or auto. Optional." },
						n: { type: "number", description: `How many pictures, 1 to ${maxImages}. Default 1.` },
						...optionsField(imageOptions),
					},
					required: ["prompt"],
					additionalProperties: false,
				},
				timeoutMs: REQUEST_TIMEOUT_MS,
				execute: async (input, context) => {
					const use = tools.choose("imageModel", input.model)
					const api = tools.api(context)
					const files = await api.generateImages({
						model: use.model,
						prompt: input.prompt,
						n: use.named ? asked(input.n) : count(input.n, maxImages),
						size: input.size,
						quality: input.quality,
						background: input.background,
						extras: use.options(input.options, imageOptions, covered),
					})
					const saved = await tools.save(files, context, input.path, input.prompt, "image")
					return tools.report(
						files.length > 1 ? `Made ${files.length} pictures` : "Made the picture",
						saved,
						files,
						ranOn(api, use.model),
					)
				},
			}) as AgentTool,
		)
	}

	const editModel = settings.imageEditModel || settings.imageModel
	const editCaps = editModel ? caps.get(editModel) : undefined
	if (editModel && (editCaps?.edits !== false || [...caps.values()].some((c) => c.edits === true))) {
		const covered = ["size", "n", "mask"]
		const editOptions = optionsOf(
			(endpoint, c) => endpoint === "images/edits" || (endpoint.startsWith("images/") && c.edits === true),
			editModel,
			covered,
		)
		const maxEdits = Math.min(MAX_PICTURES, editCaps?.max_n || MAX_PICTURES)
		offered.push(
			createTool<EditInput, string>({
				name: EDIT_IMAGE_TOOL,
				description:
					"Change pictures by a description, with the image model: give the pictures (and a mask whose clear parts are to be changed, if wanted). The new picture is saved as a file in the working folder; the originals stay as they are.",
				inputSchema: {
					type: "object",
					properties: {
						prompt: { type: "string", description: "What to change, or the picture to make from these." },
						model: modelField,
						images: {
							type: "array",
							items: { type: "string" },
							description: `The pictures (png, jpg or webp), relative to the session's folder or absolute.${editCaps?.max_images ? ` At most ${editCaps.max_images}.` : ""}`,
						},
						mask: {
							type: "string",
							description: "A png the size of the first picture; its clear parts are changed. Optional.",
						},
						path: pathField,
						size: { type: "string", description: "The new picture's size, for example 1024x1024. Optional." },
						n: { type: "number", description: `How many pictures, 1 to ${maxEdits}. Default 1.` },
						...optionsField(editOptions),
					},
					required: ["prompt", "images"],
					additionalProperties: false,
				},
				timeoutMs: REQUEST_TIMEOUT_MS,
				execute: async (input, context) => {
					const given = (Array.isArray(input.images) ? input.images : [input.images]).filter(Boolean)
					if (given.length === 0) {
						throw new Error("Give at least one picture.")
					}
					const images = await Promise.all(given.map((file) => tools.readInput(file, context, ["image"])))
					const mask = input.mask ? await tools.readInput(input.mask, context, ["image"]) : undefined
					const use = tools.choose("imageEditModel", input.model)
					const api = tools.api(context)
					const files = await api.editImages({
						model: use.model,
						prompt: input.prompt,
						images,
						mask,
						n: use.named ? asked(input.n) : count(input.n, maxEdits),
						size: input.size,
						extras: use.options(input.options, editOptions, covered),
					})
					const saved = await tools.save(files, context, input.path, input.prompt, "edited")
					return tools.report("Made the changed picture", saved, files, ranOn(api, use.model))
				},
			}) as AgentTool,
		)
	}

	if (settings.speechModel) {
		const speechCaps = caps.get(settings.speechModel)
		const formats = speechCaps?.response_formats?.length ? speechCaps.response_formats : ["mp3", "wav", "opus", "aac", "flac"]
		const defaultFormat = speechFormat(undefined, speechCaps)
		const defaultVoice = settingsVoice(settings.speechVoice, speechCaps)
		const named = ["speed", "instructions", "language", "dialect"]
		// The speech model may be changed in the settings during the session, and the tool can't change then: it
		// offers what any of the server's speech models takes, and each call sends only what the model in use takes.
		const speechModels = [...caps.entries()].filter(([id, c]) => c.endpoint === "audio/speech" || id === settings.speechModel)
		const takers = (name: string) => speechModels.filter(([, c]) => (c.extra_params ?? []).includes(name)).map(([id]) => id)
		const offers = (name: string) => advertised(speechCaps, name) || takers(name).length > 0
		// Words that steer the model away from an option make it refuse what the user asked (seen with the Gulf dialect):
		// the descriptions say what the models take, and the server's 400 names the right values if the model in use
		// lacks one.
		const voicesByModel = new Map<string, string[]>()
		for (const [id, c] of speechModels) {
			if (c.voices?.length) {
				const key = c.voices.join(", ")
				voicesByModel.set(key, [...(voicesByModel.get(key) ?? []), id])
			}
		}
		const voiceList =
			voicesByModel.size > 1
				? ` Voices: ${[...voicesByModel].map(([voices, ids]) => `${voices} (${ids.join(", ")})`).join("; ")}.`
				: listed(speechCaps?.voices, "Voices")
		const speechOptions = [
			...new Set(speechModels.flatMap(([, c]) => otherOptions(c, [...named, "voice", "response_format"]))),
		]
		const languages = listed([...new Set(speechModels.flatMap(([, c]) => c.languages ?? []))], "Languages")
		const dialects = listed([...new Set(speechModels.flatMap(([, c]) => c.dialects ?? []))], "Dialects")
		offered.push(
			createTool<SpeechInput, string>({
				name: GENERATE_SPEECH_TOOL,
				description:
					"Turn text into speech, with the speech model, and save it as a sound file in the working folder. The user can play it in the chat." +
					(speechModels.length > 1
						? " Send the voice, language or dialect the user asks for, with a model that has it; if the model lacks it, the answer says what it has."
						: ""),
				inputSchema: {
					type: "object",
					properties: {
						text: {
							type: "string",
							description: `What is to be said.${speechCaps?.max_input_chars ? ` At most ${speechCaps.max_input_chars} characters.` : ""}`,
						},
						model: modelField,
						voice: {
							type: "string",
							description: `The voice. Default ${defaultVoice}.${voiceList}`,
						},
						format: { type: "string", enum: formats, description: `Default ${defaultFormat}.` },
						...(offers("speed") ? { speed: { type: "number", description: `0.25 to 4. Default 1.` } } : {}),
						...(offers("instructions")
							? {
									instructions: {
										type: "string",
										description: `How to say it (tone, accent, pace). Optional.`,
									},
								}
							: {}),
						...(speechCaps && offers("language")
							? {
									language: {
										type: "string",
										description: `The language of the text, as a BCP 47 tag such as en-US or ar-SA.${languages} Optional.`,
									},
								}
							: {}),
						...(speechCaps && offers("dialect")
							? {
									dialect: {
										type: "string",
										description: `The model's own dialect code.${dialects} Optional.`,
									},
								}
							: {}),
						...optionsField(speechOptions),
						path: pathField,
					},
					required: ["text"],
					additionalProperties: false,
				},
				timeoutMs: REQUEST_TIMEOUT_MS,
				execute: async (input, context) => {
					// The settings may have changed since the session started: the model, voice and formats are read now.
					const use = tools.choose("speechModel", input.model)
					const now = use.caps
					// A server that lists what a model can do refuses the rest with a reason: better than dropping it unsaid.
					const takes = (name: string) => use.named || Array.isArray(now?.can) || advertised(now, name)
					const extras: MediaExtras = {
						...use.options(input.options, speechOptions, [...named, "voice", "response_format"]),
					}
					if (input.language?.trim() && now && takes("language")) extras.language = input.language.trim()
					if (input.dialect?.trim() && now && takes("dialect")) extras.dialect = input.dialect.trim()
					const api = tools.api(context)
					const file = await api.speech({
						model: use.model,
						input: input.text,
						voice: input.voice?.trim() || settingsVoice(deps.getSettings().speechVoice, now),
						format: (use.named && input.format) || speechFormat(input.format, now),
						speed: takes("speed") ? input.speed : undefined,
						instructions: takes("instructions") ? input.instructions : undefined,
						extras,
					})
					const saved = await tools.save([file], context, input.path, input.text, "speech")
					return tools.report("Made the speech", saved, [file], ranOn(api, use.model))
				},
			}) as AgentTool,
		)
	}

	if (settings.transcriptionModel) {
		offered.push(
			createTool<TranscribeInput, string>({
				name: TRANSCRIBE_AUDIO_TOOL,
				description:
					"Write down what is said in a sound or video file, with the transcription model, in its own language. The text comes back; with save_to it is saved as a file too.",
				inputSchema: {
					type: "object",
					properties: {
						path: { type: "string", description: "The sound or video file (mp3, wav, m4a, ogg, flac, webm, mp4)." },
						model: modelField,
						language: { type: "string", description: "The language spoken, as ISO 639-1 (en, ar, ...). Optional." },
						prompt: { type: "string", description: "Words or names to expect, to help it spell them. Optional." },
						save_to: {
							type: "string",
							description: "Save the text here too, relative to the session's folder. Optional.",
						},
					},
					required: ["path"],
					additionalProperties: false,
				},
				timeoutMs: REQUEST_TIMEOUT_MS,
				execute: async (input, context) => {
					const file = await tools.readInput(input.path, context, ["audio", "video"])
					const { model } = tools.choose("transcriptionModel", input.model)
					const api = tools.api(context)
					const text = await api.transcribe({
						model,
						file,
						language: input.language,
						prompt: input.prompt,
					})
					let note = ""
					if (input.save_to?.trim()) {
						let target = await tools.resolve(input.save_to, context)
						for (let n = 2; await exists(target); n++) {
							const ext = path.extname(input.save_to) || ".txt"
							target = `${target.slice(0, target.length - path.extname(target).length)}-${n}${ext}`
						}
						await fs.mkdir(path.dirname(target), { recursive: true })
						await fs.writeFile(target, text, { flag: "wx" })
						note = `\nThe text is saved in ${target}.`
					}
					return `Transcript of ${file.name} with ${api.usedModel ?? model}:\n${text || "(nothing is said)"}${note}`
				},
			}) as AgentTool,
		)
	}

	if (settings.videoModel) {
		const videoCaps = caps.get(settings.videoModel)
		const covered = ["seconds", "size", "input_reference", "image"]
		const isVideo = (endpoint: string) => endpoint.startsWith("videos")
		const videoOptions = optionsOf(isVideo, settings.videoModel, covered)
		const startPicture =
			videoCaps?.input_reference !== false ||
			[...caps.values()].some((c) => isVideo(endpointOf(c)) && c.input_reference === true)
		const length = videoCaps?.max_seconds ? ` At most ${videoCaps.max_seconds}.` : ""
		offered.push(
			createTool<VideoInput, string>({
				name: GENERATE_VIDEO_TOOL,
				description:
					"Make a short video from a description, with the video model, and save it as a file in the working folder. It can take minutes. The user can play it in the chat.",
				inputSchema: {
					type: "object",
					properties: {
						prompt: { type: "string", description: "What happens in the video, in detail." },
						model: modelField,
						seconds: { type: "number", description: `How long, for example 4, 8 or 12.${length} Optional.` },
						size: {
							type: "string",
							description: `For example 1280x720 or 720x1280.${videoCaps?.default_size ? ` Default ${videoCaps.default_size}.` : ""} Optional.`,
						},
						...(startPicture
							? {
									image: {
										type: "string",
										description: "A picture (png, jpg or webp) the video starts from. Optional.",
									},
								}
							: {}),
						...optionsField(videoOptions),
						path: pathField,
					},
					required: ["prompt"],
					additionalProperties: false,
				},
				timeoutMs: VIDEO_TIMEOUT_MS,
				execute: async (input, context) => {
					const use = tools.choose("videoModel", input.model)
					const image = input.image ? await tools.readInput(input.image, context, ["image"]) : undefined
					const api = tools.api(context)
					const file = await api.generateVideo({
						model: use.model,
						prompt: input.prompt,
						seconds: input.seconds,
						size: input.size,
						image,
						extras: use.options(input.options, videoOptions, covered),
					})
					const playable = await playableVideo(file, deps.getSettings().ffmpegPath ?? "ffmpeg", context.signal)
					const saved = await tools.save([playable.file], context, input.path, input.prompt, "video")
					const notes = [ranOn(api, use.model), playable.note].filter(Boolean).join("\n")
					return tools.report("Made the video", saved, [playable.file], notes)
				},
			}) as AgentTool,
		)
	}

	return offered.length > 0 ? [listMediaModelsTool(endpoint, deps.fetch), ...offered] : []
}

function ranOn(api: MediaApi, asked: string): string {
	return `Model: ${api.usedModel ?? asked}`
}

/** The server's media models as it describes them itself, read again on each call: what is loaded changes. */
function listMediaModelsTool(endpoint: MediaEndpoint, fetchFn?: typeof fetch): AgentTool {
	return createTool<Record<string, never>, string>({
		name: LIST_MEDIA_MODELS_TOOL,
		description:
			"List the models the media server has now for pictures, speech, transcripts and video, with what the server says of each: what it can do and is good for, its languages or voices, whether it is loaded, and its seconds to load and to run. Look here before you choose a `model` for a media tool: take one that can do the job; when several can, weigh how good each is for it against the time, as one that isn't loaded must load first.",
		inputSchema: { type: "object", properties: {}, additionalProperties: false },
		timeoutMs: LIST_TIMEOUT_MS,
		execute: async (_input, context) => {
			const timeout = AbortSignal.timeout(LIST_TIMEOUT_MS)
			const signal = context.signal ? AbortSignal.any([context.signal, timeout]) : timeout
			const models = await new MediaApi(endpoint, { fetch: fetchFn, signal }).models()
			const media = models.filter((model) => model.media)
			if (media.length === 0) {
				return `The server doesn't say what its models do. Its models: ${models.map((model) => model.id).join(", ") || "none"}`
			}
			return media.map((model) => `${model.id}: ${JSON.stringify(model.media)}`).join("\n")
		},
	}) as AgentTool
}
