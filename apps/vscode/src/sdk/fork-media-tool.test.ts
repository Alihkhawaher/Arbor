// Fork: the read_media tool, with made-up media and a made-up media model on this computer.
import { execFileSync, spawnSync } from "node:child_process"
import * as fs from "node:fs"
import * as http from "node:http"
import type { AddressInfo } from "node:net"
import * as os from "node:os"
import * as path from "node:path"
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest"
import { formatTime, type MediaSettings, pictureTimes, readMedia } from "./fork-media-tool"

const hasFfmpeg = spawnSync("ffmpeg", ["-version"], { windowsHide: true }).status === 0
const PIXEL = Buffer.from(
	"iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==",
	"base64",
)

interface Seen {
	url: string
	auth?: string
	body: string
}

describe("read_media", () => {
	let dir: string
	let server: http.Server
	let settings: MediaSettings
	let requests: Seen[]
	let refuse: number | undefined

	const read = (input: Parameters<typeof readMedia>[0], canSee = true, signal?: AbortSignal) =>
		readMedia(input, { getWorkspaceRoot: async () => dir, getSettings: () => settings }, { canSee, signal })
	const textOf = (result: Awaited<ReturnType<typeof readMedia>>) =>
		result.map((part) => (part.type === "text" ? part.text : "")).join("")
	const picturesOf = (result: Awaited<ReturnType<typeof readMedia>>) => result.filter((part) => part.type === "image")

	beforeAll(async () => {
		dir = fs.mkdtempSync(path.join(os.tmpdir(), "arbor-media-"))
		fs.writeFileSync(path.join(dir, "photo.png"), PIXEL)
		fs.writeFileSync(path.join(dir, "notes.txt"), "text")
		if (hasFfmpeg) {
			const make = (...args: string[]) =>
				execFileSync("ffmpeg", ["-v", "error", "-y", ...args], { cwd: dir, windowsHide: true })
			const video = ["-f", "lavfi", "-i", "testsrc=duration=4:size=1600x900:rate=5"]
			const sound = ["-f", "lavfi", "-i", "sine=frequency=440:duration=4"]
			make(...video, ...sound, "-c:v", "mpeg4", "-c:a", "aac", "with sound.mp4")
			make(...video, "-c:v", "mpeg4", "silent.mp4")
			make(...sound, "recording.wav")
			make("-f", "lavfi", "-i", "testsrc=duration=1:size=3000x1000:rate=1", "-frames:v", "1", "wide.bmp")
		}
		server = http.createServer((request, response) => {
			const chunks: Buffer[] = []
			request.on("data", (chunk) => chunks.push(chunk))
			request.on("end", () => {
				requests.push({
					url: request.url ?? "",
					auth: request.headers.authorization,
					body: Buffer.concat(chunks).toString("latin1"),
				})
				if (refuse) {
					response.writeHead(refuse).end("made-up refusal")
					return
				}
				const answer = request.url?.endsWith("/audio/transcriptions")
					? { text: "made-up words" }
					: { choices: [{ message: { content: "a made-up description" } }] }
				response.writeHead(200, { "Content-Type": "application/json" }).end(JSON.stringify(answer))
			})
		})
		await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve))
	})

	afterAll(async () => {
		await new Promise((resolve) => server.close(resolve))
		fs.rmSync(dir, { recursive: true, force: true })
	})

	beforeEach(() => {
		requests = []
		refuse = undefined
		settings = {
			baseUrl: `http://127.0.0.1:${(server.address() as AddressInfo).port}/v1/`,
			model: "made-up-model",
			soundApi: "transcriptions",
			ffmpegPath: "ffmpeg",
		}
	})

	it("shows a photo to a model that can see, and asks nobody else", async () => {
		const result = await read({ path: "photo.png" })
		expect(picturesOf(result)).toEqual([{ type: "image", data: PIXEL.toString("base64"), mediaType: "image/png" }])
		expect(requests).toEqual([])
	})

	it("has the media model describe a photo for a model that can't see", async () => {
		settings.apiKey = "made-up-key"
		const result = await read({ path: "photo.png", question: "Which colour?" }, false)
		expect(textOf(result)).toContain("a made-up description")
		expect(picturesOf(result)).toEqual([])
		expect(requests).toMatchObject([{ url: "/v1/chat/completions", auth: "Bearer made-up-key" }])
		expect(requests[0].body).toContain("Which colour?")
	})

	it("says what to set when nothing can see the photo", async () => {
		settings.baseUrl = ""
		await expect(read({ path: "photo.png" }, false)).rejects.toThrow("arbor.media.baseUrl")
	})

	it("refuses other files, and says so when the file isn't there", async () => {
		await expect(read({ path: "notes.txt" })).rejects.toThrow("Use read_files")
		await expect(read({ path: "missing.png" })).rejects.toThrow("ENOENT")
	})

	it("says that ffmpeg is missing", async () => {
		fs.writeFileSync(path.join(dir, "any.mp4"), "x")
		settings.ffmpegPath = path.join(dir, "no-ffmpeg-here")
		await expect(read({ path: "any.mp4" })).rejects.toThrow("needs ffmpeg")
	})

	it("takes pictures at even times and writes times shortly", () => {
		expect(pictureTimes(10, 30, 4)).toEqual([12.5, 17.5, 22.5, 27.5])
		expect([5.9, 65, 3725].map(formatTime)).toEqual(["00:05", "01:05", "01:02:05"])
	})

	describe.skipIf(!hasFfmpeg)("with ffmpeg", () => {
		it("shows a video as pictures in order, with its sound as text", async () => {
			const result = await read({ path: "with sound.mp4", pictures: 4 })
			const pictures = picturesOf(result)
			expect(pictures).toHaveLength(4)
			expect(new Set(pictures.map((picture) => picture.type === "image" && picture.data)).size).toBe(4)
			expect(textOf(result)).toContain("taken at 00:00, 00:01, 00:02, 00:03")
			expect(textOf(result)).toContain("made-up words")
			expect(requests.map((request) => request.url)).toEqual(["/v1/audio/transcriptions"])
			expect(requests[0].body).toContain('name="model"')
		})

		it("still shows the pictures when the sound can't be read, and says what is missing", async () => {
			refuse = 500
			const refused = await read({ path: "with sound.mp4" })
			expect(picturesOf(refused)).toHaveLength(8)
			expect(textOf(refused)).toContain("Not complete: The media model's server refused this (500)")
			settings.baseUrl = ""
			const unset = await read({ path: "with sound.mp4" })
			expect(picturesOf(unset)).toHaveLength(8)
			expect(textOf(unset)).toContain("its sound wasn't read")
		})

		it("has the media model look at a video for a model that can't see", async () => {
			const result = await read({ path: "silent.mp4", pictures: 3 }, false)
			expect(picturesOf(result)).toEqual([])
			expect(textOf(result)).toContain("a made-up description")
			expect(textOf(result)).toContain("It has no sound.")
			expect(requests[0].body.match(/data:image\/jpeg;base64,/g)).toHaveLength(3)
		})

		it("turns a recording into text, by either way of sending it", async () => {
			expect(textOf(await read({ path: "recording.wav" }))).toContain("heard, 00:00 to 00:04:\nmade-up words")
			settings.soundApi = "chat"
			expect(textOf(await read({ path: "recording.wav", from_seconds: 1, to_seconds: 3 }))).toContain(
				"heard, 00:01 to 00:03:\na made-up description",
			)
			const sent = JSON.parse(requests[1].body).messages[0].content[1]
			expect(sent).toMatchObject({ type: "input_audio", input_audio: { format: "mp3" } })
			expect(Buffer.from(sent.input_audio.data, "base64").length).toBeGreaterThan(5_000)
		})

		it("says when the time asked for is past the end", async () => {
			await expect(read({ path: "recording.wav", from_seconds: 60 })).rejects.toThrow("is 00:04 long")
		})

		it("makes a photo in another format readable, and keeps its shape", async () => {
			const [, photo] = await read({ path: "wide.bmp" })
			expect(photo).toMatchObject({ type: "image", mediaType: "image/jpeg" })
			const file = path.join(dir, "check.jpg")
			fs.writeFileSync(file, Buffer.from(photo.type === "image" ? photo.data : "", "base64"))
			const size = execFileSync("ffprobe", [
				...["-v", "error", "-show_entries", "stream=width,height", "-of", "csv=p=0", file],
			]).toString()
			expect(size.trim()).toBe("2048,683")
		})

		it("stops when the user stops the turn", async () => {
			await expect(read({ path: "with sound.mp4" }, true, AbortSignal.abort())).rejects.toThrow(/abort/i)
		})
	})
})
