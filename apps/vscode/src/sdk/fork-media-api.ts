/**
 * Fork: the media endpoints of a server with an OpenAI-style API: pictures, speech, transcripts and videos.
 *
 * The shapes are OpenAI's own:
 * - `POST /images/generations` (JSON) and `POST /images/edits` (multipart: `image` or `image[]`, `mask`, `prompt`);
 *   pictures come back as `b64_json` or as a `url` that is fetched.
 * - `POST /audio/speech` (JSON: `model`, `input`, `voice`, `response_format`); the sound itself comes back.
 * - `POST /audio/transcriptions` and `/audio/translations` (multipart: `file`, `model`); `{ text }` comes back.
 * - `POST /videos` (JSON: `model`, `prompt`, `seconds` as a string, `size`), then `GET /videos/{id}` until its
 *   `status` is `completed` or `failed`, then `GET /videos/{id}/content`. A server without `/videos` (404) is asked
 *   `POST /videos/generations` instead, which answers with the video itself (llama.cpp's media server: an AVI).
 * - `GET /models` for the list of models.
 *
 * Speech asked in the default mp3 from a server that refuses that format (400) is asked again as wav.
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

export class MediaApiError extends Error {
	constructor(
		message: string,
		readonly status?: number,
	) {
		super(message)
		this.name = "MediaApiError"
	}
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
		const answer = (await this.json("GET", "models")) as { data?: { id?: unknown }[] }
		return (answer.data ?? []).flatMap((model) => (typeof model?.id === "string" ? [model.id] : []))
	}

	async generateImages(input: {
		model: string
		prompt: string
		n?: number
		size?: string
		quality?: string
		background?: string
	}): Promise<MediaFile[]> {
		const answer = await this.json("POST", "images/generations", {
			model: input.model,
			prompt: input.prompt,
			...(input.n && input.n > 1 ? { n: input.n } : {}),
			...(input.size ? { size: input.size } : {}),
			...(input.quality ? { quality: input.quality } : {}),
			...(input.background ? { background: input.background } : {}),
		})
		return this.images(answer)
	}

	async editImages(input: {
		model: string
		prompt: string
		images: MediaFileInput[]
		mask?: MediaFileInput
		n?: number
		size?: string
	}): Promise<MediaFile[]> {
		const form = new FormData()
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
		format?: string
		speed?: number
		instructions?: string
	}): Promise<MediaFile> {
		let format = input.format || "mp3"
		const ask = () =>
			this.send("POST", "audio/speech", {
				model: input.model,
				input: input.input,
				voice: input.voice,
				response_format: format,
				...(input.speed ? { speed: input.speed } : {}),
				...(input.instructions ? { instructions: input.instructions } : {}),
			})
		let response: Response
		try {
			response = await ask()
		} catch (error) {
			// A server that writes only wav (llama.cpp's) refuses the default mp3: the default gives way to wav.
			if (input.format || !(error instanceof MediaApiError) || error.status !== 400 || !/format/i.test(error.message)) {
				throw error
			}
			format = "wav"
			response = await ask()
		}
		const bytes = new Uint8Array(await response.arrayBuffer())
		if (bytes.length === 0) {
			throw new MediaApiError("The server answered with no sound.")
		}
		return { bytes, mediaType: mediaTypeOf(response, bytes, speechType(format)) }
	}

	async transcribe(input: {
		model: string
		file: MediaFileInput
		/** Into English, by /audio/translations. */
		translate?: boolean
		language?: string
		prompt?: string
	}): Promise<string> {
		const form = new FormData()
		form.append("model", input.model)
		form.append("file", blob(input.file), input.file.name)
		form.append("response_format", "json")
		if (input.language && !input.translate) form.append("language", input.language)
		if (input.prompt) form.append("prompt", input.prompt)
		const answer = (await this.json("POST", input.translate ? "audio/translations" : "audio/transcriptions", form)) as {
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
		/** A picture the video starts from. */
		image?: MediaFileInput
	}): Promise<MediaFile & { id: string }> {
		const image = input.image
			? `data:${input.image.mediaType};base64,${Buffer.from(input.image.bytes).toString("base64")}`
			: undefined
		let created: VideoJob
		try {
			created = (await this.json("POST", "videos", {
				model: input.model,
				prompt: input.prompt,
				...(input.seconds ? { seconds: String(input.seconds) } : {}),
				...(input.size ? { size: input.size } : {}),
				...(image ? { input_reference: { image_url: image } } : {}),
			})) as VideoJob
		} catch (error) {
			if (error instanceof MediaApiError && error.status === 404) {
				return this.generateVideoAtOnce(input, image)
			}
			throw error
		}
		const id = typeof created.id === "string" ? created.id : undefined
		if (!id) {
			throw new MediaApiError("The server didn't give the video an id.")
		}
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
	}

	/** `POST /videos/generations`: the answer is the video itself, or OpenAI-style `data` as for pictures. */
	private async generateVideoAtOnce(
		input: { model: string; prompt: string; seconds?: number; size?: string },
		image: string | undefined,
	): Promise<MediaFile & { id: string }> {
		const response = await this.send("POST", "videos/generations", {
			model: input.model,
			prompt: input.prompt,
			...(input.seconds ? { seconds: input.seconds } : {}),
			...(input.size ? { size: input.size } : {}),
			...(image ? { image } : {}),
		})
		const told = response.headers.get("content-type")?.toLowerCase() ?? ""
		if (told.includes("json")) {
			const [file] = await this.images(await response.json().catch(() => ({})))
			if (!file) {
				throw new MediaApiError("The server's answer to videos/generations has no video.")
			}
			return { id: "", ...file }
		}
		const bytes = new Uint8Array(await response.arrayBuffer())
		if (bytes.length === 0) {
			throw new MediaApiError("The server gave an empty video.")
		}
		return { id: "", bytes, mediaType: mediaTypeOf(response, bytes, "video/mp4") }
	}

	private async waitForVideo(id: string, first: VideoJob): Promise<VideoJob> {
		const pollMs = this.options.pollMs ?? DEFAULT_POLL_MS
		const end = Date.now() + (this.options.maxWaitMs ?? DEFAULT_MAX_WAIT_MS)
		let job = first
		while (job.status !== "completed" && job.status !== "failed" && job.status !== "cancelled") {
			if (Date.now() > end) {
				throw new MediaApiError(`The video ${id} wasn't done in time (still ${job.status ?? "unknown"}).`)
			}
			await sleep(pollMs, this.options.signal)
			job = (await this.json("GET", `videos/${encodeURIComponent(id)}`)) as VideoJob
			if (typeof job.progress === "number") {
				this.options.onProgress?.(`Video ${job.status ?? ""} ${Math.round(job.progress)}%`.trim())
			}
		}
		return job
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
			throw new MediaApiError(`The media server refused this (${response.status}): ${text.slice(0, 300)}`, response.status)
		}
		return response
	}
}

interface VideoJob {
	id?: unknown
	status?: string
	progress?: number
	error?: { message?: string } | null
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
