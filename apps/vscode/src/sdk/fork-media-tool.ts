/**
 * Fork: read_media, a tool that lets a session read photos, videos and sound.
 *
 * - What can be seen goes to the session's own model when it can see: a photo, or pictures taken from a video at
 *   even times. Otherwise the media model describes it.
 * - A model whose server says it takes videos (`media_limits`) gets the video itself, as a small copy.
 * - What can be heard is turned into text by the media model, as coding models can't hear. Without a media model it
 *   goes to the session's own model if that one's server says it takes sound.
 *
 * The media model is any server with an OpenAI-style API, named in the settings (`arbor.media.*`). Videos, sound
 * and unusual photo formats need ffmpeg.
 */

import { execFile } from "node:child_process"
import * as fs from "node:fs/promises"
import * as os from "node:os"
import * as path from "node:path"
import {
	type AgentTool,
	AUDIO_MEDIA_TYPE,
	createTool,
	imageFileMaxDecodedBytesForBase64Limit,
	type ModelMediaLimits,
	mediaBudgetFromLimits,
	VIDEO_MEDIA_TYPE,
} from "@cline/shared"
import { planVideoCopy, smaller, type VideoCopyPlan } from "./fork-video-copy"

export const MEDIA_TOOL_NAME = "read_media"

export interface MediaSettings {
	/** The address of an OpenAI-style API, up to and including /v1; empty: no media model. */
	baseUrl: string
	model: string
	/** How sound is sent: to the transcription endpoint, or in a chat message for a model that listens. */
	soundApi: "transcriptions" | "chat"
	apiKey?: string
	ffmpegPath: string
}

export interface MediaToolDeps {
	getWorkspaceRoot: () => Promise<string>
	getSettings: () => MediaSettings
}

interface MediaInput {
	path: string
	question?: string
	from_seconds?: number
	to_seconds?: number
	pictures?: number
}

/** A picture; a video or sound too, for a model that takes them. */
type ImagePart = { type: "image"; data: string; mediaType: string }
export type MediaResult = ({ type: "text"; text: string } | ImagePart)[]

/** Formats a model takes as they are. */
const PLAIN_PHOTOS = new Map([
	[".png", "image/png"],
	[".jpg", "image/jpeg"],
	[".jpeg", "image/jpeg"],
	[".webp", "image/webp"],
	[".gif", "image/gif"],
])
const PHOTOS = new Set([...PLAIN_PHOTOS.keys(), ".bmp", ".tif", ".tiff", ".heic", ".heif", ".avif"])
const VIDEOS = new Set([".mp4", ".mov", ".mkv", ".webm", ".avi", ".m4v", ".mpg", ".mpeg", ".wmv", ".3gp", ".ts", ".flv"])
const SOUNDS = new Set([".mp3", ".wav", ".m4a", ".aac", ".flac", ".ogg", ".opus", ".wma", ".amr", ".oga"])

/** A photo above this is made smaller first. */
const MAX_PHOTO_BYTES = 3 * 1024 * 1024
const PHOTO_SIDE = 2048
const VIDEO_SIDE = 1024
const DEFAULT_PICTURES = 8
const MAX_PICTURES = 24
/** The longest stretch of sound heard in one call. */
const MAX_SOUND_SECONDS = 600
const MAX_OUTPUT_BYTES = 64 * 1024 * 1024
const FFMPEG_TIMEOUT_MS = 2 * 60_000
/** A small copy of a long film takes a while. */
const VIDEO_COPY_TIMEOUT_MS = 10 * 60_000
/** A larger copy would slow the chat down, as it goes along with every request. */
const MAX_VIDEO_COPY_BYTES = 20_000_000
const MODEL_TIMEOUT_MS = 10 * 60_000
/** ffmpeg runs at the same time. */
const CONCURRENT = 3

const NO_MEDIA_MODEL =
	'no media model is set. The user can set one in VS Code\'s settings: "arbor.media.baseUrl" and "arbor.media.model" (any server with an OpenAI-style API)'

export function formatTime(seconds: number): string {
	const whole = Math.floor(seconds)
	const parts = [Math.floor(whole / 3600), Math.floor(whole / 60) % 60, whole % 60]
	return (parts[0] > 0 ? parts : parts.slice(1)).map((n) => String(n).padStart(2, "0")).join(":")
}

/** Even times over the stretch, each in the middle of its share. */
export function pictureTimes(from: number, to: number, count: number): number[] {
	return Array.from({ length: count }, (_, i) => from + ((to - from) * (i + 0.5)) / count)
}

function run(file: string, args: string[], signal?: AbortSignal, timeout = FFMPEG_TIMEOUT_MS): Promise<Buffer> {
	return new Promise((resolve, reject) => {
		execFile(
			file,
			args,
			{ encoding: "buffer", maxBuffer: MAX_OUTPUT_BYTES, timeout, windowsHide: true, signal },
			(error, stdout, stderr) => {
				if (!error) {
					resolve(stdout)
				} else if ((error as NodeJS.ErrnoException).code === "ENOENT") {
					reject(
						new Error(
							"This needs ffmpeg, which wasn't found. The user can install it, or give its path in the setting arbor.media.ffmpegPath.",
						),
					)
				} else {
					const reason = stderr.toString("utf8").trim().split("\n").at(-1) || error.message
					reject(signal?.aborted ? error : new Error(`ffmpeg couldn't read the file: ${reason.slice(0, 300)}`))
				}
			},
		)
	})
}

interface MediaInfo {
	seconds?: number
	hasSound: boolean
	hasPicture: boolean
	size?: { width: number; height: number }
}

/** The copy's size for ffmpeg, whichever way up it turns the video. */
function copySize({ width, height }: VideoCopyPlan): string {
	const long = Math.max(width, height)
	const short = Math.min(width, height)
	return `'if(gte(iw,ih),${long},${short})':'if(gte(iw,ih),${short},${long})'`
}

class Ffmpeg {
	constructor(
		private readonly ffmpeg: string,
		private readonly signal?: AbortSignal,
	) {}

	async probe(file: string): Promise<MediaInfo> {
		// ffprobe comes with ffmpeg, in the same folder.
		const ffprobe = path.join(path.dirname(this.ffmpeg), path.basename(this.ffmpeg).replace(/ffmpeg/i, "ffprobe"))
		const out = await run(
			path.dirname(this.ffmpeg) === "." ? path.basename(ffprobe) : ffprobe,
			["-v", "error", "-show_entries", "format=duration:stream=codec_type,width,height", "-of", "json", file],
			this.signal,
		)
		const info = JSON.parse(out.toString("utf8")) as {
			format?: { duration?: string }
			streams?: { codec_type?: string; width?: number; height?: number }[]
		}
		const seconds = Number(info.format?.duration)
		const has = (type: string) => !!info.streams?.some((stream) => stream.codec_type === type)
		const picture = info.streams?.find((stream) => stream.codec_type === "video")
		return {
			seconds: Number.isFinite(seconds) ? seconds : undefined,
			hasSound: has("audio"),
			hasPicture: has("video"),
			size: picture?.width && picture.height ? { width: picture.width, height: picture.height } : undefined,
		}
	}

	/** A copy without sound. It goes through a file, as a video's length can only be written in afterwards. */
	async videoCopy(file: string, from: number, seconds: number, plan: VideoCopyPlan): Promise<Buffer> {
		const folder = await fs.mkdtemp(path.join(os.tmpdir(), "arbor-video-"))
		try {
			const copy = path.join(folder, "copy.mp4")
			await run(
				this.ffmpeg,
				[
					...["-nostdin", "-v", "error", "-ss", from.toFixed(3), "-t", seconds.toFixed(3), "-i", file],
					// A video held upright has its sides swapped, so the copy fits a box of either shape.
					...["-an", "-sn", "-dn", "-vf", `fps=${plan.rate.toFixed(4)},scale=${copySize(plan)}`],
					...["-c:v", "libx264", "-preset", "veryfast", "-crf", "26", "-pix_fmt", "yuv420p"],
					...["-movflags", "+faststart", copy],
				],
				this.signal,
				VIDEO_COPY_TIMEOUT_MS,
			)
			return await fs.readFile(copy)
		} finally {
			await fs.rm(folder, { recursive: true, force: true })
		}
	}

	async picture(file: string, side: number, at?: number): Promise<ImagePart | undefined> {
		const fit = `scale='min(${side},iw)':'min(${side},ih)':force_original_aspect_ratio=decrease`
		const out = await run(
			this.ffmpeg,
			[
				...["-nostdin", "-v", "error"],
				...(at === undefined ? [] : ["-ss", at.toFixed(3)]),
				...["-i", file, "-frames:v", "1", "-vf", fit, "-c:v", "mjpeg", "-q:v", "4", "-f", "image2pipe", "-"],
			],
			this.signal,
		)
		// Nothing comes out for a time past the last picture.
		return out.length > 0 ? { type: "image", data: out.toString("base64"), mediaType: "image/jpeg" } : undefined
	}

	sound(file: string, from: number, seconds: number): Promise<Buffer> {
		return run(
			this.ffmpeg,
			[
				...["-nostdin", "-v", "error", "-ss", from.toFixed(3), "-t", seconds.toFixed(3), "-i", file],
				...["-vn", "-ac", "1", "-ar", "16000", "-b:a", "48k", "-f", "mp3", "-"],
			],
			this.signal,
		)
	}
}

class MediaModel {
	constructor(
		private readonly settings: MediaSettings,
		private readonly signal?: AbortSignal,
	) {}

	get isSet(): boolean {
		return !!this.settings.baseUrl.trim() && !!this.settings.model.trim()
	}

	async look(images: ImagePart[], question: string): Promise<string> {
		return this.chat([
			{ type: "text", text: question },
			...images.map((image) => ({
				type: "image_url",
				image_url: { url: `data:${image.mediaType};base64,${image.data}` },
			})),
		])
	}

	async listen(mp3: Buffer, question: string | undefined): Promise<string> {
		if (this.settings.soundApi === "chat") {
			return this.chat([
				{
					type: "text",
					text: question
						? `${question}\nAlso write down what is said, word for word, in its own language.`
						: "Write down what is said, word for word, in its own language. Then say in a line what else can be heard.",
				},
				{ type: "input_audio", input_audio: { data: mp3.toString("base64"), format: "mp3" } },
			])
		}
		const form = new FormData()
		form.append("model", this.settings.model.trim())
		form.append("response_format", "json")
		form.append("file", new Blob([new Uint8Array(mp3)], { type: "audio/mpeg" }), "sound.mp3")
		const answer = (await this.post("audio/transcriptions", form)) as { text?: unknown }
		return this.text(answer.text)
	}

	private async chat(content: unknown[]): Promise<string> {
		const body = JSON.stringify({
			model: this.settings.model.trim(),
			messages: [{ role: "user", content }],
			stream: false,
		})
		const answer = (await this.post("chat/completions", body)) as {
			choices?: { message?: { content?: unknown } }[]
		}
		return this.text(answer.choices?.[0]?.message?.content)
	}

	private text(value: unknown): string {
		if (typeof value !== "string" || !value.trim()) {
			throw new Error("The media model answered without text.")
		}
		return value.trim()
	}

	private async post(endpoint: string, body: string | FormData): Promise<unknown> {
		const url = `${this.settings.baseUrl.trim().replace(/\/+$/, "")}/${endpoint}`
		const timeout = AbortSignal.timeout(MODEL_TIMEOUT_MS)
		let response: Response
		try {
			response = await fetch(url, {
				method: "POST",
				headers: {
					...(typeof body === "string" ? { "Content-Type": "application/json" } : {}),
					...(this.settings.apiKey ? { Authorization: `Bearer ${this.settings.apiKey}` } : {}),
				},
				body,
				signal: this.signal ? AbortSignal.any([this.signal, timeout]) : timeout,
			})
		} catch (error) {
			if (this.signal?.aborted) {
				throw error
			}
			const cause = (error as { cause?: { code?: string } }).cause?.code
			throw new Error(`The media model's server didn't answer (${cause ?? (error as Error).message}).`)
		}
		const text = await response.text()
		if (!response.ok) {
			throw new Error(`The media model's server refused this (${response.status}): ${text.slice(0, 300)}`)
		}
		try {
			return JSON.parse(text)
		} catch {
			throw new Error("The media model's server gave an answer that isn't JSON.")
		}
	}
}

async function inParts<T, R>(items: T[], limit: number, work: (item: T) => Promise<R>): Promise<R[]> {
	const results = new Array<R>(items.length)
	let next = 0
	const worker = async () => {
		while (next < items.length) {
			const index = next++
			results[index] = await work(items[index])
		}
	}
	await Promise.all(Array.from({ length: Math.min(limit, items.length) }, worker))
	return results
}

export async function readMedia(
	input: MediaInput,
	deps: MediaToolDeps,
	context: { canSee: boolean; signal?: AbortSignal; limits?: ModelMediaLimits; contextWindow?: number },
): Promise<MediaResult> {
	const given = String(input.path ?? "").trim()
	if (!given) {
		throw new Error("Give the file's path.")
	}
	const file = path.isAbsolute(given) ? path.normalize(given) : path.resolve(await deps.getWorkspaceRoot(), given)
	const extension = path.extname(file).toLowerCase()
	const isPhoto = PHOTOS.has(extension)
	if (!isPhoto && !VIDEOS.has(extension) && !SOUNDS.has(extension)) {
		throw new Error(`${path.basename(file)} isn't a photo, video or sound file. Use read_files for text.`)
	}
	const stat = await fs.stat(file)
	if (!stat.isFile()) {
		throw new Error(`Not a file: ${file}`)
	}

	const settings = deps.getSettings()
	const ffmpeg = new Ffmpeg(settings.ffmpegPath.trim() || "ffmpeg", context.signal)
	const media = new MediaModel(settings, context.signal)
	const question = input.question?.trim() || undefined
	const name = path.basename(file)
	const limits = context.canSee ? context.limits : undefined
	const requestBytes = imageFileMaxDecodedBytesForBase64Limit(mediaBudgetFromLimits(limits)?.maxTotalMediaBytes)

	if (isPhoto) {
		if (!context.canSee && !media.isSet) {
			throw new Error(`This session's model can't see pictures, and ${NO_MEDIA_MODEL}.`)
		}
		const plain = PLAIN_PHOTOS.get(extension)
		const taken = limits?.image?.mediaTypes
		const photo =
			plain &&
			stat.size <= Math.min(MAX_PHOTO_BYTES, limits?.image?.maxBytes ?? MAX_PHOTO_BYTES) &&
			(!taken || taken.includes(plain))
				? { type: "image" as const, data: (await fs.readFile(file)).toString("base64"), mediaType: plain }
				: await ffmpeg.picture(file, PHOTO_SIDE)
		if (!photo) {
			throw new Error(`No picture could be read from ${name}.`)
		}
		if (context.canSee) {
			return [{ type: "text", text: `Photo: ${name}` }, photo]
		}
		const seen = await media.look([photo], question ?? "Describe this picture in detail, with any text in it word for word.")
		return [{ type: "text", text: `Photo: ${name}, described by the media model:\n${seen}` }]
	}

	const info = await ffmpeg.probe(file)
	const end = info.seconds ?? Number.POSITIVE_INFINITY
	const from = Math.max(0, Number(input.from_seconds) || 0)
	const to = Math.min(end, Number(input.to_seconds) > 0 ? Number(input.to_seconds) : end)
	if (from >= to) {
		throw new Error(
			`Nothing to read from ${formatTime(from)}: ${name} ${Number.isFinite(end) ? `is ${formatTime(end)} long` : "ends before"}.`,
		)
	}
	const length = info.seconds === undefined ? "of unknown length" : `${formatTime(info.seconds)} long`
	const result: MediaResult = []
	const notes: string[] = []
	const failures: string[] = []
	const isVideo = VIDEOS.has(extension) && info.hasPicture

	const look = async (): Promise<void> => {
		if (!context.canSee && !media.isSet) {
			throw new Error(`its pictures weren't read: this session's model can't see, and ${NO_MEDIA_MODEL}`)
		}
		const count = Math.min(MAX_PICTURES, Math.max(1, Math.round(Number(input.pictures) || DEFAULT_PICTURES)))
		const times = info.seconds === undefined ? [from] : pictureTimes(from, to, count)
		const taken = await inParts(times, CONCURRENT, (at) => ffmpeg.picture(file, VIDEO_SIDE, at))
		const shots = times.flatMap((at, i) => {
			const image = taken[i]
			return image ? [{ at: formatTime(at), image }] : []
		})
		if (shots.length === 0) {
			throw new Error("no pictures could be taken from it")
		}
		const when = shots.map((shot) => shot.at).join(", ")
		const images = shots.map((shot) => shot.image)
		if (context.canSee) {
			notes.push(`${images.length} pictures from it follow, in order, taken at ${when}.`)
			result.push(...images)
			return
		}
		const seen = await media.look(
			images,
			`These pictures are from one video, in order, taken at ${when}. ${question ?? "Say what happens in it, with any text in it word for word."}`,
		)
		notes.push(`What the media model saw (pictures at ${when}):\n${seen}`)
	}

	/** The video itself, for a model that watches videos. */
	const watch = async (
		video: NonNullable<ModelMediaLimits["video"]>,
		size: { width: number; height: number },
	): Promise<void> => {
		const seconds = to - from
		const most = Math.min(MAX_VIDEO_COPY_BYTES, requestBytes, video.maxBytes ?? MAX_VIDEO_COPY_BYTES)
		let plan = planVideoCopy({ ...size, seconds }, video, context.contextWindow)
		let copy = await ffmpeg.videoCopy(file, from, seconds, plan)
		for (let tries = 0; copy.length > most && tries < 4; tries++) {
			plan = smaller(plan)
			copy = await ffmpeg.videoCopy(file, from, seconds, plan)
		}
		if (copy.length > most) {
			throw new Error("a copy small enough for this session's model couldn't be made. Ask for a shorter stretch")
		}
		const often = seconds / plan.frames
		notes.push(
			`The video itself follows, ${formatTime(from)} to ${formatTime(to)}, as a copy of ${plan.width}x${plan.height} without sound. You see about ${
				often <= 1 ? `${Math.round(1 / often)} pictures a second` : `one picture every ${Math.round(often)} seconds`
			}. For small text or a closer look, call again with from_seconds and to_seconds, or with pictures.`,
		)
		result.push({ type: "image", data: copy.toString("base64"), mediaType: VIDEO_MEDIA_TYPE })
	}

	const see = async (): Promise<void> => {
		if (!limits?.video || !info.size || info.seconds === undefined || Number(input.pictures) > 0) {
			return look()
		}
		try {
			await watch(limits.video, info.size)
		} catch (error) {
			context.signal?.throwIfAborted()
			failures.push(`the video itself wasn't sent, so pictures from it are (${(error as Error).message})`)
			await look()
		}
	}

	const listen = async (): Promise<void> => {
		if (!info.hasSound) {
			notes.push("It has no sound.")
			return
		}
		const own = media.isSet ? undefined : limits?.audio
		if (!media.isSet && !own) {
			throw new Error(`its sound wasn't read: ${NO_MEDIA_MODEL}`)
		}
		const seconds = Math.min(to - from, MAX_SOUND_SECONDS)
		const sound = await ffmpeg.sound(file, from, seconds)
		const until = from + seconds
		const more = until < to ? ` To hear more, call again with from_seconds ${Math.floor(until)}.` : ""
		const stretch = Number.isFinite(until) ? `${formatTime(from)} to ${formatTime(until)}` : `from ${formatTime(from)}`
		if (own) {
			if (sound.length > Math.min(requestBytes, own.maxBytes ?? requestBytes)) {
				throw new Error("its sound is too large for this session's model. Ask for a shorter stretch")
			}
			notes.push(`Its sound follows, ${stretch}.${more}`)
			result.push({ type: "image", data: sound.toString("base64"), mediaType: AUDIO_MEDIA_TYPE })
			return
		}
		const heard = await media.listen(sound, question)
		notes.push(`What the media model heard, ${stretch}:\n${heard}${more}`)
	}

	// One part that can't be read doesn't cost the other.
	for (const part of isVideo ? [see, listen] : [listen]) {
		try {
			await part()
		} catch (error) {
			context.signal?.throwIfAborted()
			failures.push((error as Error).message)
		}
	}
	if (notes.length === 0) {
		throw new Error(`${name}: ${failures.join("; ")}.`)
	}
	const text = [`${isVideo ? "Video" : "Sound"}: ${name}, ${length}.`, ...notes, ...failures.map((f) => `Not complete: ${f}.`)]
	return [{ type: "text", text: text.join("\n\n") }, ...result]
}

export function createMediaTool(deps: MediaToolDeps): AgentTool {
	return createTool<MediaInput, MediaResult>({
		name: MEDIA_TOOL_NAME,
		description:
			"Read a photo, a video or a sound recording from a file. A photo is shown to you. A video is shown as a video if you can watch one, otherwise as pictures taken at even times, with what is said in it as text. A sound recording comes back as text, or as sound if you can hear it. For a closer look at part of a video, or the rest of a long recording, give from_seconds and to_seconds.",
		inputSchema: {
			type: "object",
			properties: {
				path: { type: "string", description: "The file, absolute or relative to the workspace." },
				question: { type: "string", description: "What you want to know, if it isn't everything." },
				from_seconds: { type: "number", description: "Start here in a video or recording." },
				to_seconds: { type: "number", description: "Stop here." },
				pictures: {
					type: "number",
					description: `How many pictures to take from a video: ${DEFAULT_PICTURES} unless given, ${MAX_PICTURES} at most. Given, you always get pictures, larger than in the video itself.`,
				},
			},
			required: ["path"],
			additionalProperties: false,
		},
		timeoutMs: MODEL_TIMEOUT_MS + VIDEO_COPY_TIMEOUT_MS + FFMPEG_TIMEOUT_MS,
		execute: (input, context) =>
			readMedia(input, deps, {
				canSee: context.metadata?.modelSupportsImages === true,
				signal: context.signal,
				limits: context.metadata?.mediaLimits as ModelMediaLimits | undefined,
				contextWindow: context.metadata?.modelContextWindow as number | undefined,
			}),
	}) as AgentTool
}
