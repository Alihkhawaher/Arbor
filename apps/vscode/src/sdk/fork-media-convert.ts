/**
 * Fork: makes a video the chat can play. VS Code's webview (1.151, tried in the chat) opens MP4 only, with no WebM
 * demuxer, and plays H.264 with MP3 or FLAC sound; AAC and Opus play without sound. It can't open the AVI some
 * servers answer with (MJPEG frames and PCM sound, as llama.cpp's `/v1/videos/generations` sends), so ffmpeg turns
 * such a file into MP4 (H.264 and MP3). Without ffmpeg the file is kept as it came.
 */

import { spawn } from "node:child_process"
import * as fs from "node:fs/promises"
import * as os from "node:os"
import * as path from "node:path"
import type { MediaFile } from "./fork-media-api"

/** Video types the chat's player can't open, which are turned into MP4 when ffmpeg is there. */
const UNPLAYABLE = new Set(["video/x-msvideo", "video/avi", "video/msvideo", "video/webm", "video/quicktime"])

export function isPlayableVideo(mediaType: string): boolean {
	return !UNPLAYABLE.has(mediaType.toLowerCase())
}

/**
 * The file as MP4 when the chat couldn't play it as it is; `note` says what was done, or why it wasn't.
 * `run` is for tests.
 */
export async function playableVideo(
	file: MediaFile,
	ffmpegPath: string,
	signal?: AbortSignal,
	run: typeof runFfmpeg = runFfmpeg,
): Promise<{ file: MediaFile; note?: string }> {
	if (isPlayableVideo(file.mediaType)) {
		return { file }
	}
	const dir = await fs.mkdtemp(path.join(os.tmpdir(), "arbor-video-"))
	try {
		const input = path.join(dir, "in.video")
		const output = path.join(dir, "out.mp4")
		await fs.writeFile(input, file.bytes)
		// H.264 (yuv420p, which every player takes) and MP3; the frames stay their size, the index goes first.
		await run(
			ffmpegPath || "ffmpeg",
			[
				"-v",
				"error",
				"-y",
				"-i",
				input,
				"-c:v",
				"libx264",
				"-preset",
				"veryfast",
				"-crf",
				"20",
				"-pix_fmt",
				"yuv420p",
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
			note: `The server sent ${file.mediaType}; it was turned into MP4 to play in the chat.`,
		}
	} catch (error) {
		return {
			file,
			note: `The chat can't play ${file.mediaType}, and it couldn't be turned into MP4 (${(error as Error).message}).`,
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
