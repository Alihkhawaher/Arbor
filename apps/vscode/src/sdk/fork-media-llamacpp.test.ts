// Fork: a server shaped like llama.cpp's media server: no /videos (an AVI from /videos/generations) and wav-only speech.
import { spawnSync } from "node:child_process"
import * as os from "node:os"
import * as path from "node:path"
import { describe, expect, it } from "vitest"
import { extensionFor, MediaApi, sniffMediaType } from "./fork-media-api"
import { isPlayableVideo, playableVideo } from "./fork-media-convert"

const AVI = new Uint8Array(Buffer.concat([Buffer.from("RIFF"), Buffer.from([4, 0, 0, 0]), Buffer.from("AVI LIST")]))
const WAV = new Uint8Array(Buffer.concat([Buffer.from("RIFF"), Buffer.from([4, 0, 0, 0]), Buffer.from("WAVEfmt ")]))

function llamaServer() {
	const seen: { path: string; body: Record<string, unknown> }[] = []
	const madeUpFetch = (async (url: string | URL, init?: RequestInit) => {
		const path = new URL(String(url)).pathname
		const body = init?.body ? JSON.parse(String(init.body)) : {}
		seen.push({ path, body })
		const refuse = (status: number, message: string) =>
			new Response(JSON.stringify({ error: { code: status, message } }), {
				status,
				headers: { "Content-Type": "application/json" },
			})
		if (path === "/v1/videos") return refuse(404, "File Not Found")
		if (path === "/v1/videos/generations") return new Response(AVI, { headers: { "Content-Type": "video/x-msvideo" } })
		if (path === "/v1/audio/speech") {
			if (body.response_format !== "wav" && body.response_format !== "pcm") {
				return refuse(400, `"response_format" ${body.response_format}: this server writes wav or pcm`)
			}
			return new Response(WAV, { headers: { "Content-Type": "audio/wav" } })
		}
		return refuse(404, "File Not Found")
	}) as typeof fetch
	return { seen, api: new MediaApi({ baseUrl: "http://made-up.test/v1" }, { fetch: madeUpFetch, pollMs: 5 }) }
}

describe("a llama.cpp-style media server", () => {
	it("makes a video by /videos/generations when /videos isn't there", async () => {
		const { api, seen } = llamaServer()
		const video = await api.generateVideo({ model: "made-up-video", prompt: "waves", seconds: 1, size: "768x512" })
		expect(seen.map((s) => s.path)).toEqual(["/v1/videos", "/v1/videos/generations"])
		expect(seen[1].body).toEqual({ model: "made-up-video", prompt: "waves", seconds: 1, size: "768x512" })
		expect(video.mediaType).toBe("video/x-msvideo")
		expect(extensionFor(video.mediaType)).toBe("avi")
	})

	it("asks for wav when the default mp3 is refused, but not when a format was asked for", async () => {
		const { api, seen } = llamaServer()
		const sound = await api.speech({ model: "made-up-speech", input: "hello", voice: "alba" })
		expect(seen.map((s) => s.body.response_format)).toEqual(["mp3", "wav"])
		expect(sound.mediaType).toBe("audio/wav")
		await expect(api.speech({ model: "made-up-speech", input: "hello", voice: "alba", format: "mp3" })).rejects.toThrow(/400/)
	})

	it("knows an AVI by its first bytes", () => {
		expect(sniffMediaType(AVI)).toBe("video/x-msvideo")
		expect(sniffMediaType(WAV)).toBe("audio/wav")
	})
})

describe("playableVideo", () => {
	const avi = { bytes: AVI, mediaType: "video/x-msvideo" }

	it("leaves a video the chat plays as it is", async () => {
		const mp4 = { bytes: new Uint8Array([1]), mediaType: "video/mp4" }
		expect(isPlayableVideo("video/webm")).toBe(false)
		expect(isPlayableVideo("video/mp4")).toBe(true)
		expect(await playableVideo(mp4, "ffmpeg", undefined, async () => expect.fail("ffmpeg ran"))).toEqual({ file: mp4 })
	})

	it("turns an AVI into MP4 (H.264 and MP3) with ffmpeg", async () => {
		const fs = await import("node:fs/promises")
		let args: string[] = []
		const made = await playableVideo(avi, "my-ffmpeg", undefined, async (ffmpeg, given) => {
			expect(ffmpeg).toBe("my-ffmpeg")
			args = given
			await fs.writeFile(given.at(-1) as string, "mp4 bytes")
		})
		expect(args).toEqual(expect.arrayContaining(["libx264", "libmp3lame", "+faststart"]))
		expect(made.file.mediaType).toBe("video/mp4")
		expect(Buffer.from(made.file.bytes).toString()).toBe("mp4 bytes")
		expect(made.note).toMatch(/turned into MP4/)
	})

	const hasFfmpeg = spawnSync("ffmpeg", ["-version"], { windowsHide: true }).status === 0
	it.skipIf(!hasFfmpeg)(
		"turns a real MJPEG and PCM AVI into H.264 and MP3 (ffmpeg on this computer)",
		async () => {
			const fs = await import("node:fs")
			const dir = fs.mkdtempSync(path.join(os.tmpdir(), "arbor-avi-test-"))
			try {
				const made = path.join(dir, "in.avi")
				const lavfi = [
					"-f",
					"lavfi",
					"-i",
					"testsrc=duration=1:size=320x240:rate=24",
					"-f",
					"lavfi",
					"-i",
					"sine=duration=1",
				]
				spawnSync("ffmpeg", ["-v", "error", ...lavfi, "-c:v", "mjpeg", "-c:a", "pcm_s16le", "-shortest", made], {
					windowsHide: true,
				})
				const bytes = new Uint8Array(fs.readFileSync(made))
				expect(sniffMediaType(bytes)).toBe("video/x-msvideo")
				const result = await playableVideo({ bytes, mediaType: "video/x-msvideo" }, "ffmpeg")
				expect(result.file.mediaType).toBe("video/mp4")
				fs.writeFileSync(path.join(dir, "out.mp4"), result.file.bytes)
				const probe = spawnSync(
					"ffprobe",
					["-v", "error", "-show_entries", "stream=codec_name", "-of", "csv=p=0", path.join(dir, "out.mp4")],
					{
						encoding: "utf8",
						windowsHide: true,
					},
				)
				expect(probe.stdout.trim().split(/\s+/)).toEqual(["h264", "mp3"])
			} finally {
				fs.rmSync(dir, { recursive: true, force: true })
			}
		},
		60_000,
	)

	it("keeps the AVI, and says why, when ffmpeg fails", async () => {
		const made = await playableVideo(avi, "ffmpeg", undefined, async () => {
			throw new Error("ffmpeg wasn't found")
		})
		expect(made.file).toBe(avi)
		expect(made.note).toMatch(/couldn't be turned into MP4 \(ffmpeg wasn't found\)/)
	})
})
