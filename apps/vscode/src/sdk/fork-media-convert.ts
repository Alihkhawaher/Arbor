/**
 * Fork: makes a video the chat can play. VS Code's webview (1.151, tried in the chat) opens MP4 only, with no WebM
 * demuxer, and plays H.264 with MP3 or FLAC sound; AAC and Opus play without sound. So it goes by the codecs, not the
 * container: an MP4 whose picture is H.264 and whose sound is MP3, FLAC or absent is kept as it is; an MP4 with other
 * sound (most servers' AAC) gets its sound turned into MP3, the picture copied; anything else (another picture codec,
 * an AVI of MJPEG and PCM, WebM, MOV) is turned into MP4 with H.264 and MP3. Without ffmpeg the file is kept as it
 * came, with a note.
 */

import { spawn } from "node:child_process"
import * as fs from "node:fs/promises"
import * as os from "node:os"
import * as path from "node:path"
import type { MediaFile } from "./fork-media-api"

/** Picture and sound codecs the chat plays, as measured. */
const PLAYABLE_PICTURE = new Set(["avc1", "avc3"])
const PLAYABLE_SOUND = new Set(["mp3", "flac"])

export interface Mp4Codecs {
	/** The picture's sample entry, for example avc1, hvc1, av01. */
	video?: string
	/** The sound: mp3, aac, flac, opus, or the sample entry's own name. */
	audio?: string
}

const CONTAINERS = new Set(["moov", "trak", "mdia", "minf", "stbl"])
const PICTURE_ENTRIES = new Set(["avc1", "avc3", "hvc1", "hev1", "av01", "vp08", "vp09", "mp4v", "jpeg", "mjpa"])

function fourcc(bytes: Uint8Array, at: number): string {
	return String.fromCharCode(bytes[at], bytes[at + 1], bytes[at + 2], bytes[at + 3])
}

function u32(bytes: Uint8Array, at: number): number {
	return ((bytes[at] << 24) >>> 0) + (bytes[at + 1] << 16) + (bytes[at + 2] << 8) + bytes[at + 3]
}

/** The boxes between `start` and `end`: [type, content start, box end]. */
function* boxes(bytes: Uint8Array, start: number, end: number): Generator<[string, number, number]> {
	let at = start
	while (at + 8 <= end) {
		let size = u32(bytes, at)
		let header = 8
		if (size === 1 && at + 16 <= end) {
			size = u32(bytes, at + 8) * 2 ** 32 + u32(bytes, at + 12)
			header = 16
		} else if (size === 0) {
			size = end - at
		}
		if (size < header || at + size > end) return
		yield [fourcc(bytes, at + 4), at + header, at + size]
		at += size
	}
}

/** An MPEG-4 descriptor's length (1 to 4 bytes, 7 bits each). */
function descriptorLength(bytes: Uint8Array, at: number): [number, number] {
	let length = 0
	for (let i = 0; i < 4; i++) {
		const byte = bytes[at + i]
		length = (length << 7) | (byte & 0x7f)
		if (!(byte & 0x80)) return [length, at + i + 1]
	}
	return [length, at + 4]
}

/** The sound codec in an `esds` box, by the decoder's object type. */
function soundFromEsds(bytes: Uint8Array, start: number, end: number): string | undefined {
	let at = start + 4 // version and flags
	if (bytes[at] !== 0x03) return undefined
	at = descriptorLength(bytes, at + 1)[1]
	const flags = bytes[at + 2]
	at += 3
	if (flags & 0x80) at += 2
	if (flags & 0x40) at += 1 + bytes[at]
	if (flags & 0x20) at += 2
	if (at >= end || bytes[at] !== 0x04) return undefined
	at = descriptorLength(bytes, at + 1)[1]
	const objectType = bytes[at]
	if (objectType === 0x69 || objectType === 0x6b) return "mp3"
	if (objectType === 0x40 || objectType === 0x66 || objectType === 0x67 || objectType === 0x68) return "aac"
	if (objectType === 0xad) return "opus"
	return `mp4a.${objectType.toString(16)}`
}

function soundEntry(bytes: Uint8Array, type: string, start: number, end: number): string {
	if (type === ".mp3") return "mp3"
	if (type === "fLaC") return "flac"
	if (type === "Opus") return "opus"
	if (type !== "mp4a") return type
	// A sound sample entry: 28 bytes after the box header, 16 or 36 more for versions 1 and 2.
	const version = (bytes[start + 8] << 8) | bytes[start + 9]
	const children = start + 28 + (version === 1 ? 16 : version === 2 ? 36 : 0)
	for (const [child, childStart, childEnd] of boxes(bytes, children, end)) {
		if (child === "esds") return soundFromEsds(bytes, childStart, childEnd) ?? "aac"
	}
	return "aac"
}

/** The picture and sound codecs of an MP4; undefined when it can't be read. */
export function mp4Codecs(bytes: Uint8Array): Mp4Codecs | undefined {
	const found: Mp4Codecs = {}
	let read = false
	const walk = (start: number, end: number) => {
		for (const [type, contentStart, boxEnd] of boxes(bytes, start, end)) {
			if (CONTAINERS.has(type)) {
				walk(contentStart, boxEnd)
			} else if (type === "stsd") {
				read = true
				// version and flags, then the number of entries, then the entries
				for (const [entry, entryStart, entryEnd] of boxes(bytes, contentStart + 8, boxEnd)) {
					if (PICTURE_ENTRIES.has(entry)) found.video ??= entry
					else found.audio ??= soundEntry(bytes, entry, entryStart, entryEnd)
				}
			}
		}
	}
	try {
		walk(0, bytes.length)
	} catch {
		return undefined
	}
	return read ? found : undefined
}

/** What has to change for the chat to play it: nothing, the sound only, or everything. */
export function videoWork(file: MediaFile): "none" | "sound" | "all" {
	if (file.mediaType.toLowerCase() !== "video/mp4") return "all"
	const codecs = mp4Codecs(file.bytes)
	if (!codecs) return "none" // unreadable: keep it as it came
	if (codecs.video && !PLAYABLE_PICTURE.has(codecs.video)) return "all"
	if (codecs.audio && !PLAYABLE_SOUND.has(codecs.audio)) return "sound"
	return "none"
}

/**
 * The file as the chat can play it; `note` says what was done, or why it wasn't.
 * `run` is for tests.
 */
export async function playableVideo(
	file: MediaFile,
	ffmpegPath: string,
	signal?: AbortSignal,
	run: typeof runFfmpeg = runFfmpeg,
): Promise<{ file: MediaFile; note?: string }> {
	const work = videoWork(file)
	if (work === "none") {
		return { file }
	}
	const what = work === "sound" ? `${file.mediaType} with ${mp4Codecs(file.bytes)?.audio} sound` : file.mediaType
	const dir = await fs.mkdtemp(path.join(os.tmpdir(), "arbor-video-"))
	try {
		const input = path.join(dir, "in.video")
		const output = path.join(dir, "out.mp4")
		await fs.writeFile(input, file.bytes)
		// H.264 (yuv420p, which every player takes) and MP3; the frames stay their size, the index goes first.
		const picture =
			work === "sound" ? ["-c:v", "copy"] : ["-c:v", "libx264", "-preset", "veryfast", "-crf", "20", "-pix_fmt", "yuv420p"]
		await run(
			ffmpegPath || "ffmpeg",
			[
				"-v",
				"error",
				"-y",
				"-i",
				input,
				...picture,
				"-c:a",
				"libmp3lame",
				"-b:a",
				"160k",
				"-movflags",
				"+faststart",
				output,
			],
			signal,
		)
		const bytes = new Uint8Array(await fs.readFile(output))
		if (bytes.length === 0) {
			throw new Error("ffmpeg made an empty file")
		}
		return {
			file: { ...file, bytes, mediaType: "video/mp4" },
			note:
				work === "sound"
					? `The server sent ${what}, which plays silently in the chat; its sound was turned into MP3.`
					: `The server sent ${what}; it was turned into MP4 to play in the chat.`,
		}
	} catch (error) {
		return {
			file,
			note: `The chat can't play ${what} fully, and it couldn't be converted (${(error as Error).message}).`,
		}
	} finally {
		await fs.rm(dir, { recursive: true, force: true }).catch(() => {})
	}
}

export function runFfmpeg(ffmpeg: string, args: string[], signal?: AbortSignal): Promise<void> {
	return new Promise((resolve, reject) => {
		const child = spawn(ffmpeg, args, { windowsHide: true, signal })
		let errors = ""
		child.stderr?.on("data", (chunk) => {
			errors = (errors + chunk).slice(-2000)
		})
		child.on("error", (error) => {
			const missing = (error as NodeJS.ErrnoException).code === "ENOENT"
			reject(new Error(missing ? "ffmpeg wasn't found; arbor.media.ffmpegPath can name it" : error.message))
		})
		child.on("close", (code) => {
			if (code === 0) resolve()
			else reject(new Error(`ffmpeg stopped with ${code}: ${errors.trim().slice(-300)}`))
		})
	})
}
