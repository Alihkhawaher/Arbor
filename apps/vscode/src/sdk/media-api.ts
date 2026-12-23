/**
 * The media endpoints of a server with an OpenAI-style API: pictures, speech, transcripts and videos.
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
 * Streaming (spec section 10): pictures ask `stream: true` with `partial_images`, speech `stream_format: "sse"`,
 * transcription `stream: true`, and a video job is followed through `GET /videos/{id}/events`. A server that answers
 * plainly, refuses a streaming field (400 naming it) or has no events (404) gets today's requests.
 *
 * Model options a server lists in `media.extra_params` go as top-level fields. An error's
 * `{"error": {message, param}}` is passed on as it is, so the model can fix what was wrong.
 * The standard both sides follow: arbor/reviews/media-api-spec-2026-12-22.md.
 *
 * The base URL goes up to and including `/v1`, as for chat.
 */
import { base64Field, isEventStream, progressNote, readEvents, streamError } from "./media-stream"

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
	/** Told how far a job is (a video's percent and predicted wait, a streamed picture's step, the speech or text
	 * received so far), with a preview picture when the server sends one (a partial picture, a video's frame). */
	onProgress?: (note: string, preview?: MediaFile) => void
}

/** How many partial pictures to ask for when streaming (OpenAI allows 0 to 3). */
const PARTIAL_IMAGES = 2
/** The fields that ask for a stream: a server that refuses one of them gets the plain request again. */
const STREAM_PARAMS = new Set(["stream", "partial_images", "stream_format"])

/** Long: a careful picture model on the user's own card can take more than ten minutes. */
const REQUEST_TIMEOUT_MS = 30 * 60_000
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
	/** Our server's own: whether it is in memory, and its measured times. */
	/** What it can do, such as "edit" or "dialects"; a server that says so refuses what it can't. */
	can?: string[]
	status?: { value?: string }
	seconds?: { load?: number | null; run?: number | null }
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
	/** The model that did the last job, when the server names it (`X-Media-Model`). */
	usedModel?: string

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
		/** Left out: the server says which models can do it. */
		model?: string
		prompt: string
		n?: number
		size?: string
		quality?: string
		background?: string
		extras?: MediaExtras
	}): Promise<MediaFile[]> {
		const plain = withExtras(
			{
				model: input.model,
				prompt: input.prompt,
				...(input.n && input.n > 1 ? { n: input.n } : {}),
				...(input.size ? { size: input.size } : {}),
				...(input.quality ? { quality: input.quality } : {}),
				...(input.background ? { background: input.background } : {}),
			},
			input.extras,
		)
		const response = await this.streamed(
			"images/generations",
			{ ...plain, stream: true, partial_images: PARTIAL_IMAGES },
			() => plain,
		)
		return this.imagesFrom(response, "images/generations")
	}

	async editImages(input: {
		/** Left out: the server says which models can do it. */
		model?: string
		prompt: string
		images: MediaFileInput[]
		mask?: MediaFileInput
		n?: number
		size?: string
		extras?: MediaExtras
	}): Promise<MediaFile[]> {
		const form = (stream: boolean) => {
			const form = new FormData()
			for (const [key, value] of Object.entries(input.extras ?? {})) {
				if (!["model", "prompt", "image", "image[]", "mask", "n", "size", "stream", "partial_images"].includes(key)) {
					form.append(key, String(value))
				}
			}
			if (stream) {
				form.append("stream", "true")
				form.append("partial_images", String(PARTIAL_IMAGES))
			}
			if (input.model) form.append("model", input.model)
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
			return form
		}
		const response = await this.streamed("images/edits", form(true), () => form(false))
		return this.imagesFrom(response, "images/edits")
	}

	async speech(input: {
		/** Left out: the server says which models can do it. */
		model?: string
		input: string
		voice: string
		/** Always sent; mp3 when not given. */
		format?: string
		speed?: number
		instructions?: string
		extras?: MediaExtras
	}): Promise<MediaFile> {
		const format = input.format || "mp3"
		const plain = withExtras(
			{
				model: input.model,
				input: input.input,
				voice: input.voice,
				response_format: format,
				...(input.speed ? { speed: input.speed } : {}),
				...(input.instructions ? { instructions: input.instructions } : {}),
			},
			input.extras,
		)
		const response = await this.streamed("audio/speech", { ...plain, stream_format: "sse" }, () => plain)
		const bytes = isEventStream(response) ? await this.speechStream(response) : new Uint8Array(await response.arrayBuffer())
		if (bytes.length === 0) {
			throw new MediaApiError("The server answered with no sound.")
		}
		return { bytes, mediaType: mediaTypeOf(response, bytes, speechType(format)) }
	}

	async transcribe(input: { model?: string; file: MediaFileInput; language?: string; prompt?: string }): Promise<string> {
		const form = (stream: boolean) => {
			const form = new FormData()
			if (input.model) form.append("model", input.model)
			form.append("file", blob(input.file), input.file.name)
			form.append("response_format", "json")
			if (input.language) form.append("language", input.language)
			if (input.prompt) form.append("prompt", input.prompt)
			if (stream) form.append("stream", "true")
			return form
		}
		const response = await this.streamed("audio/transcriptions", form(true), () => form(false))
		if (isEventStream(response)) {
			return this.transcriptStream(response)
		}
		const answer = (await parseJson(response, "audio/transcriptions")) as {
			text?: unknown
		}
		if (typeof answer.text !== "string") {
			throw new MediaApiError("The server answered without a transcript.")
		}
		return answer.text.trim()
	}

	async generateVideo(input: {
		/** Left out: the server says which models can do it. */
		model?: string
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
			const job = await this.followVideo(id, created)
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

	/** Follows the job through `GET /videos/{id}/events` (our server's extension); a server without it (OpenAI, an
	 * older one: 404), or a stream that ends early, leaves the rest to polling. */
	private async followVideo(id: string, first: VideoJob): Promise<VideoJob> {
		this.reportVideo(first)
		if (FINAL_VIDEO_STATES.has(first.status ?? "")) {
			return first
		}
		let last = first
		try {
			last = (await this.videoEvents(id, first)) ?? first
		} catch (error) {
			if (
				this.options.signal?.aborted ||
				(error instanceof MediaApiError && error.message.startsWith("The video failed"))
			) {
				throw error
			}
			// The stream broke off (a timeout, a dropped connection): polling carries on.
		}
		return FINAL_VIDEO_STATES.has(last.status ?? "") ? last : this.waitForVideo(id, last)
	}

	/** The job as the events stream it, until it is done; undefined when the server has no events for it. */
	private async videoEvents(id: string, first: VideoJob): Promise<VideoJob | undefined> {
		let response: Response
		try {
			response = await this.send("GET", `videos/${encodeURIComponent(id)}/events`)
		} catch (error) {
			if (error instanceof MediaApiError && [404, 405, 501].includes(error.status ?? 0)) {
				return undefined
			}
			throw error
		}
		if (!isEventStream(response)) {
			await response.body?.cancel().catch(() => {})
			return undefined
		}
		let job = first
		for await (const event of readEvents(response)) {
			if (event.type === "error") {
				throw new MediaApiError(`The video failed: ${streamError(event.data)}`)
			}
			const data = (typeof event.data.status === "string" ? event.data : (event.data.video ?? event.data.data)) as
				| VideoJob
				| undefined
			if (!data || typeof data !== "object" || typeof data.status !== "string") {
				continue
			}
			// Each event is the whole job (spec section 10), so an old reason or wait never lingers.
			job = data
			this.reportVideo(job, previewOf(data))
			if (FINAL_VIDEO_STATES.has(job.status ?? "")) {
				break
			}
		}
		return job
	}

	private async waitForVideo(id: string, first: VideoJob): Promise<VideoJob> {
		const end = Date.now() + (this.options.maxWaitMs ?? DEFAULT_MAX_WAIT_MS)
		let job = first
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
	private reportVideo(job: VideoJob, preview?: MediaFile): void {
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
		if (typeof job.phase === "string" && job.phase && !FINAL_VIDEO_STATES.has(job.status ?? "")) {
			parts.splice(1, 0, job.phase)
		}
		if (parts.length > 1 || typeof job.progress === "number") {
			this.options.onProgress?.(parts.join(", "), preview)
		}
	}

	/** Pictures from a stream (partial pictures shown as they come, the final ones at `.completed`) or a plain answer. */
	private async imagesFrom(response: Response, endpoint: string): Promise<MediaFile[]> {
		if (!isEventStream(response)) {
			return this.images(await parseJson(response, endpoint))
		}
		const files: MediaFile[] = []
		let partials = 0
		for await (const event of readEvents(response)) {
			if (event.type === "error") {
				throw new MediaApiError(`The media server failed: ${streamError(event.data)}`)
			}
			if (event.type.endsWith(".partial_image")) {
				const bytes = base64Field(event.data, "b64_json")
				if (bytes?.length) {
					partials++
					this.options.onProgress?.(`Picture: draft ${partials}`, {
						bytes,
						mediaType: sniffMediaType(bytes) ?? "image/png",
					})
				}
				continue
			}
			if (event.type.endsWith(".completed")) {
				const bytes = base64Field(event.data, "b64_json")
				if (bytes?.length) {
					files.push({ bytes, mediaType: sniffMediaType(bytes) ?? "image/png" })
				} else if (typeof event.data.url === "string" && event.data.url) {
					files.push(await this.download(event.data.url))
				}
				continue
			}
			const note = progressNote("Picture", event.data)
			if (note) this.options.onProgress?.(note)
		}
		if (files.length === 0) {
			throw new MediaApiError("The server's stream ended without a picture.")
		}
		return files
	}

	/** The sound of a `stream_format: "sse"` answer: the `speech.audio.delta` pieces joined, up to `speech.audio.done`. */
	private async speechStream(response: Response): Promise<Uint8Array> {
		const pieces: Uint8Array[] = []
		let size = 0
		for await (const event of readEvents(response)) {
			if (event.type === "error") {
				throw new MediaApiError(`The media server failed: ${streamError(event.data)}`)
			}
			if (event.type === "speech.audio.delta") {
				const piece = base64Field(event.data, "audio", "delta")
				if (piece?.length) {
					pieces.push(piece)
					size += piece.length
					this.options.onProgress?.(`Speech: ${Math.max(1, Math.round(size / 1024))} KB received`)
				}
			} else if (event.type === "speech.audio.done") {
				break
			} else {
				const note = progressNote("Speech", event.data)
				if (note) this.options.onProgress?.(note)
			}
		}
		return new Uint8Array(Buffer.concat(pieces))
	}

	/** The text of a streamed transcription: `transcript.text.delta` shown as it comes, `transcript.text.done` final. */
	private async transcriptStream(response: Response): Promise<string> {
		let text = ""
		for await (const event of readEvents(response)) {
			if (event.type === "error") {
				throw new MediaApiError(`The media server failed: ${streamError(event.data)}`)
			}
			if (event.type === "transcript.text.delta" && typeof event.data.delta === "string") {
				text += event.data.delta
				const heard = text.trim()
				this.options.onProgress?.(`Heard so far: ${heard.length > 200 ? `…${heard.slice(-200)}` : heard}`)
			} else if (event.type === "transcript.text.done") {
				if (typeof event.data.text === "string") text = event.data.text
				break
			} else {
				const note = progressNote("Transcription", event.data)
				if (note) this.options.onProgress?.(note)
			}
		}
		if (!text.trim()) {
			throw new MediaApiError("The server's stream ended without a transcript.")
		}
		return text.trim()
	}

	/** Asks for a stream; a server that refuses a streaming field (400 naming it) gets the plain request instead. A
	 * server that ignores the fields answers plainly, which the callers read as before. */
	private async streamed(endpoint: string, streaming: unknown, plain: () => unknown): Promise<Response> {
		try {
			return await this.send("POST", endpoint, streaming)
		} catch (error) {
			if (error instanceof MediaApiError && error.status === 400 && STREAM_PARAMS.has(error.param ?? "")) {
				return this.send("POST", endpoint, plain())
			}
			throw error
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
		return parseJson(await this.send(method, endpoint, body), endpoint)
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
		// Holds for the answer's body too, so the words are given here and not where the answer is read.
		const timeout = new AbortController()
		const minutes = REQUEST_TIMEOUT_MS / 60_000
		const late = `The media server wasn't done after ${minutes} minutes, so the request was given up. A quicker model or a smaller size may do.`
		setTimeout(() => timeout.abort(new MediaApiError(late)), REQUEST_TIMEOUT_MS).unref?.()
		const signal = this.options.signal ? AbortSignal.any([this.options.signal, timeout.signal]) : timeout.signal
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
			if (this.options.signal?.aborted || error instanceof MediaApiError) {
				throw error
			}
			const cause = (error as { cause?: { code?: string } }).cause?.code
			throw new MediaApiError(`The media server didn't answer (${cause ?? (error as Error).message}).`)
		}
		if (!response.ok) {
			const text = await response.text().catch(() => "")
			throw errorFromAnswer(response.status, text, response.headers.get("retry-after"))
		}
		this.usedModel = response.headers.get("x-media-model") || this.usedModel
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
	/** What the server is doing now (our server's extension), such as "loading the video model". */
	phase?: string | null
	error?: { message?: string } | null
}

async function parseJson(response: Response, endpoint: string): Promise<unknown> {
	const text = await response.text()
	try {
		return JSON.parse(text)
	} catch {
		throw new MediaApiError(`The server's answer to ${endpoint} isn't JSON: ${text.slice(0, 200)}`)
	}
}

/** A video event's preview frame, when the server sends one (`preview` as a data: URL or base64, or `preview_b64_json`). */
function previewOf(job: Record<string, unknown> | VideoJob): MediaFile | undefined {
	const bytes = base64Field(job as Record<string, unknown>, "preview", "preview_b64_json", "preview_b64")
	if (!bytes?.length) return undefined
	const mediaType = sniffMediaType(bytes)
	return mediaType?.startsWith("image/") ? { bytes, mediaType } : undefined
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
