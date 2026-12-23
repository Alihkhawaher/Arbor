/**
 * Fork: a made-up media server for tests and try-outs: OpenAI's media endpoints answered with tiny made-up files and
 * made-up transcripts. Nothing here reaches another computer. It only needs Node, so a try-out script can load it.
 */
import * as http from "node:http"
import type { AddressInfo } from "node:net"

/** A 1x1 PNG. */
export const FAKE_PNG = Buffer.from(
	"iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==",
	"base64",
)

/** A valid WAV: a tenth of a second of a quiet tone, 8 kHz mono 8-bit. */
export function fakeWav(): Buffer {
	const samples = 800
	const data = Buffer.alloc(samples)
	for (let i = 0; i < samples; i++) data[i] = 128 + Math.round(20 * Math.sin((2 * Math.PI * 440 * i) / 8000))
	const header = Buffer.alloc(44)
	header.write("RIFF", 0)
	header.writeUInt32LE(36 + samples, 4)
	header.write("WAVE", 8)
	header.write("fmt ", 12)
	header.writeUInt32LE(16, 16)
	header.writeUInt16LE(1, 20)
	header.writeUInt16LE(1, 22)
	header.writeUInt32LE(8000, 24)
	header.writeUInt32LE(8000, 28)
	header.writeUInt16LE(1, 32)
	header.writeUInt16LE(8, 34)
	header.write("data", 36)
	header.writeUInt32LE(samples, 40)
	return Buffer.concat([header, data])
}

/** Bytes that start as an MP4 does; a try-out gives a real one. */
export const FAKE_MP4 = Buffer.concat([Buffer.from([0, 0, 0, 0x18]), Buffer.from("ftypisom"), Buffer.alloc(12)])

export interface FakeRequest {
	method: string
	path: string
	auth?: string
	headers?: http.IncomingHttpHeaders
	contentType?: string
	json?: Record<string, unknown>
	fields?: Record<string, string>
	files?: Record<string, { name: string; type: string; size: number }[]>
}

export interface FakeMediaServerOptions {
	/** Pictures come back as a url to fetch instead of b64_json. */
	imagesByUrl?: boolean
	/** The picture's bytes (default: a 1x1 PNG). */
	png?: Buffer
	/** The speech's WAV bytes (default: a tenth of a second of tone). */
	wav?: Buffer
	/** The video's bytes. */
	mp4?: Buffer
	/** How many times a video is asked about before it is done. */
	videoPolls?: number
	/** Each model's `media` object in GET /models, as the spec's section 2 gives it. */
	media?: Record<string, Record<string, unknown>>
	/** Speech only in these formats; another is refused (400, param response_format), as a strict server does. */
	speechFormats?: string[]
	/** The video's Content-Type (default video/mp4). */
	videoType?: string
	/** The video fails. */
	videoFails?: boolean
	/** true: answers with OpenAI's streams when asked (pictures, speech, transcription) and streams a video's events;
	 * "refuse": a 400 naming the streaming field, as a strict server without streaming; "error": an error event. */
	streaming?: boolean | "refuse" | "error"
	/** A pause after each streamed event, so a try-out can see each step. */
	streamDelayMs?: number
	/** Any other path (chat, for a try-out); undefined: 404. */
	other?: (request: http.IncomingMessage, body: Buffer, response: http.ServerResponse) => boolean
	models?: string[]
	/** More fields of a model's entry in GET /models (context_length, architecture, media_limits...). */
	entries?: Record<string, Record<string, unknown>>
	/** The API key it asks for; without it every answer is a 401. */
	key?: string
	/** A request that names this model is refused (400, param model) with this message. */
	refuseModel?: Record<string, string>
}

export interface FakeMediaServer {
	baseUrl: string
	requests: FakeRequest[]
	close: () => Promise<void>
}

export async function startFakeMediaServer(options: FakeMediaServerOptions = {}): Promise<FakeMediaServer> {
	const requests: FakeRequest[] = []
	const polls = new Map<string, number>()
	let videos = 0
	const server = http.createServer((request, response) => {
		const chunks: Buffer[] = []
		request.on("data", (chunk) => chunks.push(chunk))
		request.on("end", async () => {
			const body = Buffer.concat(chunks)
			const url = new URL(request.url ?? "/", "http://fake")
			const contentType = request.headers["content-type"]
			const seen: FakeRequest = {
				method: request.method ?? "GET",
				path: url.pathname + url.search,
				auth: request.headers.authorization,
				headers: request.headers,
				contentType,
			}
			const json = (status: number, value: unknown) =>
				response.writeHead(status, { "Content-Type": "application/json" }).end(JSON.stringify(value))
			const bytes = (type: string, value: Buffer) => response.writeHead(200, { "Content-Type": type }).end(value)
			try {
				if (contentType?.startsWith("application/json") && body.length > 0) {
					seen.json = JSON.parse(body.toString("utf8"))
				} else if (contentType?.startsWith("multipart/form-data")) {
					const form = await new Response(body, { headers: { "content-type": contentType } }).formData()
					seen.fields = {}
					seen.files = {}
					for (const [key, value] of form.entries()) {
						if (typeof value === "string") {
							seen.fields[key] = value
						} else {
							const file = value as File
							seen.files[key] ??= []
							seen.files[key].push({ name: file.name, type: file.type, size: file.size })
						}
					}
				}
			} catch {
				json(400, { error: { message: "bad body" } })
				return
			}
			requests.push(seen)
			if (options.key && seen.auth !== `Bearer ${options.key}`) {
				json(401, { error: { message: "made-up refusal" } })
				return
			}
			const route = `${seen.method} ${url.pathname}`
			const picture = () =>
				json(200, {
					created: 1,
					data: [
						options.imagesByUrl
							? { url: `http://127.0.0.1:${(server.address() as AddressInfo).port}/files/picture.png` }
							: { b64_json: (options.png ?? FAKE_PNG).toString("base64") },
					],
				})
			const refuse = (status: number, param: string, message: string) =>
				json(status, { error: { message, type: "invalid_request_error", param, code: status } })
			const sse = async (events: [string, Record<string, unknown>][]) => {
				response.writeHead(200, { "Content-Type": "text/event-stream" })
				for (const [name, data] of events) {
					response.write(`event: ${name}\ndata: ${JSON.stringify({ type: name, ...data })}\n\n`)
					if (options.streamDelayMs) await new Promise((resolve) => setTimeout(resolve, options.streamDelayMs))
				}
				response.end()
			}
			/** Answers a stream that was asked for in field; false when the plain answer is to be given. */
			const streamed = (asked: boolean, field: string, events: () => [string, Record<string, unknown>][]) => {
				if (!asked || !options.streaming) return false
				if (options.streaming === "refuse") {
					refuse(400, field, `${field} isn't supported by this server.`)
				} else if (options.streaming === "error") {
					sse([["error", { error: { message: "made-up stream failure" } }]])
				} else {
					sse(events())
				}
				return true
			}
			const png64 = (options.png ?? FAKE_PNG).toString("base64")
			const pictureStream = (kind: string) => (): [string, Record<string, unknown>][] => [
				[`${kind}.partial_image`, { b64_json: png64, partial_image_index: 0 }],
				[`${kind}.progress`, { phase: "sampling", step: 4, steps: 8, percent: 50, expected_seconds: 3 }],
				[`${kind}.partial_image`, { b64_json: png64, partial_image_index: 1 }],
				[`${kind}.completed`, { b64_json: png64 }],
			]
			const refusal =
				request.method === "POST" ? options.refuseModel?.[String(seen.json?.model ?? seen.fields?.model)] : undefined
			const videoId = url.pathname.match(/^\/v1\/videos\/([^/]+)/)?.[1]
			if (refusal) {
				refuse(400, "model", refusal)
			} else if (route === "GET /v1/models") {
				const ids = [...new Set([...(options.models ?? ["made-up-chat"]), ...Object.keys(options.media ?? {})])]
				json(200, {
					object: "list",
					data: ids.map((id) => ({
						id,
						object: "model",
						...options.entries?.[id],
						...(options.media?.[id] ? { media: options.media[id] } : {}),
					})),
				})
			} else if (route === "POST /v1/images/generations") {
				if (typeof seen.json?.prompt !== "string") json(400, { error: { message: "no prompt" } })
				else if (!streamed(seen.json?.stream === true, "stream", pictureStream("image_generation"))) picture()
			} else if (route === "POST /v1/images/edits") {
				if (!(seen.files?.image || seen.files?.["image[]"])) json(400, { error: { message: "no image" } })
				else if (!streamed(seen.fields?.stream === "true", "stream", pictureStream("image_edit"))) picture()
			} else if (route === "GET /files/picture.png") {
				bytes("image/png", options.png ?? FAKE_PNG)
			} else if (
				route === "POST /v1/audio/speech" &&
				options.speechFormats &&
				!options.speechFormats.includes(String(seen.json?.response_format))
			) {
				refuse(
					400,
					"response_format",
					`response_format "${seen.json?.response_format}" isn't written by this server; it writes ${options.speechFormats.join(", ")}.`,
				)
			} else if (route === "POST /v1/audio/speech") {
				const wav = seen.json?.response_format === "wav"
				const sound = wav ? (options.wav ?? fakeWav()) : Buffer.concat([Buffer.from("ID3"), Buffer.alloc(64)])
				const half = Math.floor(sound.length / 2)
				const asked = seen.json?.stream_format === "sse"
				if (
					!streamed(asked, "stream_format", () => [
						["speech.audio.delta", { audio: sound.subarray(0, half).toString("base64") }],
						["speech.audio.delta", { audio: sound.subarray(half).toString("base64") }],
						["speech.audio.done", { usage: { input_tokens: 1, output_tokens: 1, total_tokens: 2 } }],
					])
				) {
					bytes(wav ? "audio/wav" : "audio/mpeg", sound)
				}
			} else if (route === "POST /v1/audio/transcriptions") {
				if (!seen.files?.file) json(400, { error: { message: "no file" } })
				else if (
					!streamed(seen.fields?.stream === "true", "stream", () => [
						["transcript.text.delta", { delta: "made-up " }],
						["transcript.text.delta", { delta: "transcript" }],
						["transcript.text.done", { text: "made-up transcript" }],
					])
				) {
					json(200, { text: "made-up transcript" })
				}
			} else if (videoId && route === `GET /v1/videos/${videoId}/events` && options.streaming === true) {
				polls.set(videoId, options.videoPolls ?? 2)
				sse([
					[
						"video.updated",
						{
							id: videoId,
							object: "video",
							status: "in_progress",
							progress: 50,
							phase: "sampling",
							expected_seconds: 20,
							preview: `data:image/png;base64,${png64}`,
						},
					],
					[
						"video.updated",
						{
							id: videoId,
							object: "video",
							status: options.videoFails ? "failed" : "completed",
							progress: 100,
							expected_seconds: null,
							error: options.videoFails ? { code: "made_up", message: "made-up failure" } : null,
						},
					],
				])
			} else if (videoId && route === `DELETE /v1/videos/${videoId}`) {
				json(200, { id: videoId, object: "video.deleted", deleted: true })
			} else if (route === "POST /v1/videos") {
				const id = `video_${++videos}`
				polls.set(id, 0)
				json(200, {
					id,
					object: "video",
					status: "queued",
					progress: 0,
					model: seen.json?.model,
					expected_seconds: 70,
					expected_reason: "loading the video model",
				})
			} else if (videoId && route === `GET /v1/videos/${videoId}`) {
				const count = (polls.get(videoId) ?? 0) + 1
				polls.set(videoId, count)
				const done = count >= (options.videoPolls ?? 2)
				json(200, {
					id: videoId,
					object: "video",
					status: done ? (options.videoFails ? "failed" : "completed") : "in_progress",
					progress: done ? 100 : 50,
					expected_seconds: done ? null : 35,
					expected_reason: done ? null : "8 steps at ~2.1 s",
					error: done && options.videoFails ? { code: "made_up", message: "made-up failure" } : null,
				})
			} else if (videoId && route === `GET /v1/videos/${videoId}/content`) {
				bytes(options.videoType ?? "video/mp4", options.mp4 ?? FAKE_MP4)
			} else if (!options.other?.(request, body, response)) {
				json(404, { error: { message: `no ${route}` } })
			}
		})
	})
	await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve))
	const port = (server.address() as AddressInfo).port
	return {
		baseUrl: `http://127.0.0.1:${port}/v1`,
		requests,
		close: () => new Promise<void>((resolve) => server.close(() => resolve())),
	}
}
