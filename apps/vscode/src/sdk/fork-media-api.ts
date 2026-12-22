/**
 * Fork: the media endpoints of a server with an OpenAI-style API: pictures, speech, transcripts and videos.
 *
 * The shapes are OpenAI's own:
 * - `POST /images/generations` (JSON) and `POST /images/edits` (multipart: `image` or `image[]`, `mask`, `prompt`);
 *   pictures come back as `b64_json` or as a `url` that is fetched.
 * - `POST /audio/speech` (JSON: `model`, `input`, `voice`, `response_format`, always sent); the sound comes back.
 * - `POST /audio/transcriptions` (multipart: `file`, `model`, `response_format: "json"`); `{ text }` comes back.
 * - `POST /videos` (JSON: `model`, `prompt`, `seconds` as a string, `size`, `input_reference`), then
 *   `GET /videos/{id}` until its `status` is final, then `GET /videos/{id}/content`; the job is deleted afterwards,
 *   and on a cancel.
 * - `GET /models` for the models, with what each can do in its `media` object when the server gives one.
 *
 * Model options a server lists in `media.extra_params` go as top-level fields. An error's
 * `{"error": {message, param}}` is passed on as it is, so the model can fix what was wrong.
 * The standard both sides follow: fork/reviews/media-api-spec-2026-12-22.md.
 *
 * The base URL goes up to and including `/v1`, as for chat.
 */

export interface MediaEndpoint {
	/** Up to and including /v1. */
	baseUrl: string
	apiKey?: string
	headers?: Record<string, string>
}

export interface MediaFile {
	bytes: Uint8Array
	/** What the server said it is, or what its bytes say. */
	mediaType: string
}

export interface MediaFileInput {
	bytes: Uint8Array
	name: string
	mediaType: string
}

export interface MediaApiOptions {
	fetch?: typeof fetch
	signal?: AbortSignal
	/** For a video: how often to ask whether it is done, and for how long at most. */
	pollMs?: number
	maxWaitMs?: number
	/** Told how far a video is. */
	onProgress?: (note: string) => void
}

const REQUEST_TIMEOUT_MS = 10 * 60_000
const DEFAULT_POLL_MS = 5_000
const DEFAULT_MAX_WAIT_MS = 30 * 60_000
const DELETE_TIMEOUT_MS = 10_000
const FINAL_VIDEO_STATES = new Set(["completed", "failed", "cancelled", "expired"])

export class MediaApiError extends Error {
	constructor(
		message: string,
		readonly status?: number,
		/** The field the server named as wrong. */
		readonly param?: string,
	) {
		super(message)
		this.name = "MediaApiError"
	}
}

/** What a model can do, from its `media` object in `GET /models` (the spec's section 2). All of it optional. */
export interface MediaCapabilities {
	endpoint?: string
	voices?: string[]
	default_voice?: string
	response_formats?: string[]
	output_formats?: string[]
	extra_params?: string[]
	dialects?: string[]
	languages?: string[]
	input_reference?: boolean
	max_seconds?: number
	default_size?: string
	default_fps?: number
	max_n?: number
	max_images?: number
	max_input_chars?: number
	edits?: boolean
}

export interface MediaModelInfo {
	id: string
	media?: MediaCapabilities
}

/** Model options sent as top-level fields: only names the server listed, never one of the request's own. */
export type MediaExtras = Record<string, string | number | boolean>

function withExtras(body: Record<string, unknown>, extras: MediaExtras | undefined): Record<string, unknown> {
	const added = Object.fromEntries(
		Object.entries(extras ?? {}).filter(([key, value]) => !(key in body) && value !== undefined && value !== ""),
	)
	return { ...added, ...body }
}

/** The message of an error answer: OpenAI's `{"error": {message, param}}`, or the text as it came. */
export function errorFromAnswer(status: number, text: string, retryAfter?: string | null): MediaApiError {
	let message = text.trim().slice(0, 600)
	let param: string | undefined
	try {
		const parsed = JSON.parse(text) as { error?: { message?: unknown; param?: unknown } | string; message?: unknown }
		const error = typeof parsed.error === "object" && parsed.error ? parsed.error : undefined
		const said = error?.message ?? (typeof parsed.error === "string" ? parsed.error : parsed.message)
		if (typeof said === "string" && said.trim()) message = said.trim()
		if (typeof error?.param === "string" && error.param) param = error.param
	} catch {
		// Not JSON: the text itself.
	}
	const field = param ? `, field ${param}` : ""
	const wait = status === 503 && retryAfter ? ` (try again after ${retryAfter} s)` : ""
	return new MediaApiError(
		`The media server refused this (${status}${field}): ${message || "no reason given"}${wait}`,
		status,
		param,
	)
}

function join(baseUrl: string, endpoint: string): string {
	return `${baseUrl.trim().replace(/\/+$/, "")}/${endpoint.replace(/^\/+/, "")}`
}

/** What a file's first bytes say it is; undefined when they say nothing known. */
export function sniffMediaType(bytes: Uint8Array): string | undefined {
	const at = (offset: number, text: string) =>
		bytes.length >= offset + text.length && [...text].every((c, i) => bytes[offset + i] === c.charCodeAt(0))
	if (bytes[0] === 0x89 && at(1, "PNG")) return "image/png"
	if (bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) return "image/jpeg"
	if (at(0, "GIF8")) return "image/gif"
	if (at(0, "RIFF") && at(8, "WEBP")) return "image/webp"
	if (at(0, "RIFF") && at(8, "WAVE")) return "audio/wav"
	if (at(0, "RIFF") && at(8, "AVI ")) return "video/x-msvideo"
	if (bytes[0] === 0xff && (bytes[1] & 0xf6) === 0xf0) return "audio/aac"
	if (at(0, "ID3") || (bytes[0] === 0xff && (bytes[1] & 0xe0) === 0xe0)) return "audio/mpeg"
	if (at(0, "OggS")) return "audio/ogg"
	if (at(0, "fLaC")) return "audio/flac"
	if (at(4, "ftyp")) {
		const brand = String.fromCharCode(...bytes.slice(8, 12))
		return /^M4A/.test(brand) ? "audio/mp4" : "video/mp4"
	}
	if (bytes[0] === 0x1a && bytes[1] === 0x45 && bytes[2] === 0xdf && bytes[3] === 0xa3) return "video/webm"
	return undefined
}

/** A file's usual extension for a media type. */
export function extensionFor(mediaType: string): string {
	const known: Record<string, string> = {
		"image/png": "png",
		"image/jpeg": "jpg",
		"image/gif": "gif",
		"image/webp": "webp",
		"audio/mpeg": "mp3",
		"audio/mp3": "mp3",
		"audio/wav": "wav",
		"audio/x-wav": "wav",
		"audio/wave": "wav",
		"audio/ogg": "ogg",
		"audio/opus": "opus",
		"audio/aac": "aac",
		"audio/flac": "flac",
		"audio/mp4": "m4a",
		"audio/pcm": "pcm",
		"video/mp4": "mp4",
		"video/webm": "webm",
		"video/quicktime": "mov",
		"video/x-msvideo": "avi",
	}
	return known[mediaType.toLowerCase()] ?? "bin"
}

export class MediaApi {
	private readonly fetch: typeof fetch

	constructor(
		private readonly endpoint: MediaEndpoint,
		private readonly options: MediaApiOptions = {},
	) {
		this.fetch = options.fetch ?? globalThis.fetch
	}

	async listModels(): Promise<string[]> {
		return (await this.models()).map((model) => model.id)
	}

	/** The models, each with its `media` object when the server gives one. */
	async models(): Promise<MediaModelInfo[]> {
		const answer = (await this.json("GET", "models")) as { data?: { id?: unknown; media?: unknown }[] }
		return (answer.data ?? []).flatMap((model) => {
			if (typeof model?.id !== "string") return []
			const media = model.media && typeof model.media === "object" ? (model.media as MediaCapabilities) : undefined
			return [{ id: model.id, ...(media ? { media } : {}) }]
		})
	}

	async generateImages(input: {
		model: string
		prompt: string
		n?: number
		size?: string
		quality?: string
		background?: string
		extras?: MediaExtras
	}): Promise<MediaFile[]> {
		const answer = await this.json(
			"POST",
			"images/generations",
			withExtras(
				{
					model: input.model,
					prompt: input.prompt,
					...(input.n && input.n > 1 ? { n: input.n } : {}),
					...(input.size ? { size: input.size } : {}),
					...(input.quality ? { quality: input.quality } : {}),
					...(input.background ? { background: input.background } : {}),
				},
				input.extras,
			),
		)
		return this.images(answer)
	}

	async editImages(input: {
		model: string
		prompt: string
		images: MediaFileInput[]
		mask?: MediaFileInput
		n?: number
		size?: string
		extras?: MediaExtras
	}): Promise<MediaFile[]> {
		const form = new FormData()
		for (const [key, value] of Object.entries(input.extras ?? {})) {
			if (!["model", "prompt", "image", "image[]", "mask", "n", "size"].includes(key)) form.append(key, String(value))
		}
		form.append("model", input.model)
		form.append("prompt", input.prompt)
		// One picture goes as `image`, as every server takes; several as `image[]`, as OpenAI's newer models take.
		const field = input.images.length > 1 ? "image[]" : "image"
		for (const image of input.images) {
			form.append(field, blob(image), image.name)
		}
		if (input.mask) {
			form.append("mask", blob(input.mask), input.mask.name)
		}
		if (input.n && input.n > 1) form.append("n", String(input.n))
		if (input.size) form.append("size", input.size)
		return this.images(await this.json("POST", "images/edits", form))
	}

	async speech(input: {
		model: string
		input: string
		voice: string
		/** Always sent; mp3 when not given. */
		format?: string
		speed?: number
		instructions?: string
		extras?: MediaExtras
	}): Promise<MediaFile> {
		const format = input.format || "mp3"
		const response = await this.send(
			"POST",
			"audio/speech",
			withExtras(
				{
					model: input.model,
					input: input.input,
					voice: input.voice,
					response_format: format,
					...(input.speed ? { speed: input.speed } : {}),
					...(input.instructions ? { instructions: input.instructions } : {}),
				},
				input.extras,
			),
		)
		const bytes = new Uint8Array(await response.arrayBuffer())
		if (bytes.length === 0) {
			throw new MediaApiError("The server answered with no sound.")
		}
		return { bytes, mediaType: mediaTypeOf(response, bytes, speechType(format)) }
	}

	async transcribe(input: { model: string; file: MediaFileInput; language?: string; prompt?: string }): Promise<string> {
		const form = new FormData()
		form.append("model", input.model)
		form.append("file", blob(input.file), input.file.name)
		form.append("response_format", "json")
		if (input.language) form.append("language", input.language)
		if (input.prompt) form.append("prompt", input.prompt)
		const answer = (await this.json("POST", "audio/transcriptions", form)) as {
			text?: unknown
		}
		if (typeof answer.text !== "string") {
			throw new MediaApiError("The server answered without a transcript.")
		}
		return answer.text.trim()
	}

	async generateVideo(input: {
		model: string
		prompt: string
		seconds?: number
		size?: string
		/** A picture the video starts from, sent as a data: URL in `input_reference`. */
		image?: MediaFileInput
		extras?: MediaExtras
	}): Promise<MediaFile & { id: string }> {
		const image = input.image
			? `data:${input.image.mediaType};base64,${Buffer.from(input.image.bytes).toString("base64")}`
			: undefined
		const created = (await this.json(
			"POST",
			"videos",
			withExtras(
				{
					model: input.model,
					prompt: input.prompt,
					...(input.seconds ? { seconds: String(input.seconds) } : {}),
					...(input.size ? { size: input.size } : {}),
					...(image ? { input_reference: { image_url: image } } : {}),
				},
				input.extras,
			),
		)) as VideoJob
		const id = typeof created.id === "string" ? created.id : undefined
		if (!id) {
			throw new MediaApiError("The server didn't give the video an id.")
		}
		try {
			const job = await this.waitForVideo(id, created)
			if (job.status !== "completed") {
				const reason = job.error?.message ?? job.status ?? "unknown"
				throw new MediaApiError(`The video failed: ${reason}`)
			}
			const response = await this.send("GET", `videos/${encodeURIComponent(id)}/content?variant=video`)
			const bytes = new Uint8Array(await response.arrayBuffer())
			if (bytes.length === 0) {
				throw new MediaApiError("The server gave an empty video.")
			}
			return { id, bytes, mediaType: mediaTypeOf(response, bytes, "video/mp4") }
		} finally {
			// Done, failed or cancelled: the server needn't keep it (and a cancelled job stops).
			await this.deleteVideo(id)
		}
	}

	/** `DELETE /videos/{id}`, even after a cancel; what it answers doesn't matter. */
	private async deleteVideo(id: string): Promise<void> {
		try {
			await this.fetch(join(this.endpoint.baseUrl, `videos/${encodeURIComponent(id)}`), {
				method: "DELETE",
				headers: {
					...this.endpoint.headers,
					...(this.endpoint.apiKey ? { Authorization: `Bearer ${this.endpoint.apiKey}` } : {}),
				},
				signal: AbortSignal.timeout(DELETE_TIMEOUT_MS),
			})
		} catch {
			// The server forgets it in time anyway.
		}
	}

	private async waitForVideo(id: string, first: VideoJob): Promise<VideoJob> {
		const end = Date.now() + (this.options.maxWaitMs ?? DEFAULT_MAX_WAIT_MS)
		let job = first
		this.reportVideo(job)
		while (!FINAL_VIDEO_STATES.has(job.status ?? "")) {
			if (Date.now() > end) {
				throw new MediaApiError(`The video ${id} wasn't done in time (still ${job.status ?? "unknown"}).`)
			}
			await sleep(this.options.pollMs ?? videoPollMs(job), this.options.signal)
			job = (await this.json("GET", `videos/${encodeURIComponent(id)}`)) as VideoJob
			this.reportVideo(job)
		}
		return job
	}

	/** Shows how far the job is and, when the server predicts it, how long it has left and why. */
	private reportVideo(job: VideoJob): void {
		const parts = [`Video ${job.status ?? ""}`.trim()]
		if (typeof job.progress === "number") {
			parts[0] += ` ${Math.round(job.progress)}%`
		}
		if (typeof job.expected_seconds === "number" && !FINAL_VIDEO_STATES.has(job.status ?? "")) {
			parts.push(`about ${Math.max(1, Math.round(job.expected_seconds))} s left`)
			if (typeof job.expected_reason === "string" && job.expected_reason) {
				parts.push(job.expected_reason)
			}
		}
		if (parts.length > 1 || typeof job.progress === "number") {
			this.options.onProgress?.(parts.join(", "))
		}
	}

	private async images(answer: unknown): Promise<MediaFile[]> {
		const data = (answer as { data?: { b64_json?: unknown; url?: unknown }[] }).data ?? []
		const files: MediaFile[] = []
		for (const item of data) {
			if (typeof item?.b64_json === "string" && item.b64_json) {
				const bytes = new Uint8Array(Buffer.from(item.b64_json, "base64"))
				files.push({ bytes, mediaType: sniffMediaType(bytes) ?? "image/png" })
			} else if (typeof item?.url === "string" && item.url) {
				files.push(await this.download(item.url))
			}
		}
		if (files.length === 0) {
			throw new MediaApiError("The server answered without a picture.")
		}
		return files
	}

	private async download(url: string): Promise<MediaFile> {
		if (url.startsWith("data:")) {
			const match = url.match(/^data:([^;,]+)?(;base64)?,(.*)$/s)
			const bytes = new Uint8Array(
				match?.[2] ? Buffer.from(match[3], "base64") : Buffer.from(decodeURIComponent(match?.[3] ?? "")),
			)
			return { bytes, mediaType: sniffMediaType(bytes) ?? match?.[1] ?? "image/png" }
		}
		if (!/^https?:\/\//i.test(url)) {
			throw new MediaApiError("The server gave a picture's address that isn't http or https.")
		}
		const response = await this.request(url, { method: "GET" }, false)
		const bytes = new Uint8Array(await response.arrayBuffer())
		return { bytes, mediaType: mediaTypeOf(response, bytes, "image/png") }
	}

	private async json(method: string, endpoint: string, body?: unknown): Promise<unknown> {
		const response = await this.send(method, endpoint, body)
		const text = await response.text()
		try {
			return JSON.parse(text)
		} catch {
			throw new MediaApiError(`The server's answer to ${endpoint} isn't JSON: ${text.slice(0, 200)}`)
		}
	}

	private send(method: string, endpoint: string, body?: unknown): Promise<Response> {
		const isForm = body instanceof FormData
		return this.request(
			join(this.endpoint.baseUrl, endpoint),
			{
				method,
				headers: body !== undefined && !isForm ? { "Content-Type": "application/json" } : {},
				body: body === undefined ? undefined : isForm ? body : JSON.stringify(body),
			},
			true,
		)
	}

	private async request(url: string, init: RequestInit, withKey: boolean): Promise<Response> {
		const timeout = AbortSignal.timeout(REQUEST_TIMEOUT_MS)
		const signal = this.options.signal ? AbortSignal.any([this.options.signal, timeout]) : timeout
		let response: Response
		try {
			response = await this.fetch(url, {
				...init,
				headers: {
					...(withKey ? this.endpoint.headers : {}),
					...(init.headers as Record<string, string>),
					...(withKey && this.endpoint.apiKey ? { Authorization: `Bearer ${this.endpoint.apiKey}` } : {}),
				},
				signal,
			})
		} catch (error) {
			if (this.options.signal?.aborted) {
				throw error
			}
			const cause = (error as { cause?: { code?: string } }).cause?.code
			throw new MediaApiError(`The media server didn't answer (${cause ?? (error as Error).message}).`)
		}
		if (!response.ok) {
			const text = await response.text().catch(() => "")
			throw errorFromAnswer(response.status, text, response.headers.get("retry-after"))
		}
		return response
	}
}

interface VideoJob {
	id?: unknown
	status?: string
	progress?: number
	/** The server's predicted seconds until the clip is ready, and why (spec section 5). Null once done. */
	expected_seconds?: number | null
	expected_reason?: string | null
	error?: { message?: string } | null
}

/** Asks again after a quarter of the predicted wait, 2 to 30 s, as the server's Retry-After does; 5 s without one. */
export function videoPollMs(job: { expected_seconds?: number | null }): number {
	if (typeof job.expected_seconds !== "number" || !Number.isFinite(job.expected_seconds)) {
		return DEFAULT_POLL_MS
	}
	return Math.min(30, Math.max(2, job.expected_seconds / 4)) * 1000
}

function blob(file: MediaFileInput): Blob {
	return new Blob([new Uint8Array(file.bytes)], { type: file.mediaType })
}

function speechType(format: string): string {
	const types: Record<string, string> = {
		mp3: "audio/mpeg",
		wav: "audio/wav",
		opus: "audio/ogg",
		aac: "audio/aac",
		flac: "audio/flac",
		pcm: "audio/pcm",
	}
	return types[format] ?? "audio/mpeg"
}

/** The bytes' own word first, then the server's, then what was asked for. */
function mediaTypeOf(response: Response, bytes: Uint8Array, fallback: string): string {
	const sniffed = sniffMediaType(bytes)
	if (sniffed) return sniffed
	const told = response.headers.get("content-type")?.split(";")[0].trim().toLowerCase()
	return told && /^(image|audio|video)\//.test(told) ? told : fallback
}

function sleep(ms: number, signal?: AbortSignal): Promise<void> {
	return new Promise((resolve, reject) => {
		if (signal?.aborted) {
			reject(signal.reason)
			return
		}
		const timer = setTimeout(() => {
			signal?.removeEventListener("abort", onAbort)
			resolve()
		}, ms)
		const onAbort = () => {
			clearTimeout(timer)
			reject(signal?.reason)
		}
		signal?.addEventListener("abort", onAbort, { once: true })
	})
}
