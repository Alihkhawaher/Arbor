// Fork: the read_media tool, with made-up media and a made-up media model on this computer.
import { execFileSync, spawnSync } from "node:child_process"
import * as fs from "node:fs"
import * as http from "node:http"
import type { AddressInfo } from "node:net"
import * as os from "node:os"
import * as path from "node:path"
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest"
import { formatTime, type MediaSettings, pictureTimes, readMedia } from "./fork-media-tool"
import { planVideoCopy, smaller } from "./fork-video-copy"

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

/** Each test encodes a few videos: seconds, or many times that on a busy PC. */
const SLOW = 120_000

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
			make("-display_rotation", "90", "-i", "silent.mp4", "-c", "copy", "upright.mp4")
			// Noise can't be made small.
			make(
				"-f",
				"lavfi",
				"-i",
				"nullsrc=s=640x360:r=5:d=4,geq=random(1)*255:128:128",
				"-c:v",
				"mpeg4",
				"-q:v",
				"2",
				"noise.mp4",
			)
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
	}, SLOW)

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

	it("plans a copy that the model's context has room for", () => {
		const film = { width: 1920, height: 1080 }
		const limits = { framesPerSecond: 2, maxFrames: 600 }
		// Short: as many pictures as the model looks at, as large as is of use.
		expect(planVideoCopy({ ...film, seconds: 10 }, limits, 200_000)).toEqual({
			width: 1024,
			height: 576,
			rate: 2,
			frames: 20,
		})
		// A two-hour film: its 600 pictures are spread over the whole length, and smaller.
		const long = planVideoCopy({ ...film, seconds: 7200 }, limits, 200_000)
		expect(long.frames).toBe(600)
		expect(long.rate).toBeCloseTo(1 / 6)
		expect((long.width * long.height * long.frames) / 784).toBeLessThan(40_000)
		// A small video isn't made larger, and a server that says nothing about pictures still gets a copy.
		expect(planVideoCopy({ width: 161, height: 121, seconds: 5 }, {}, undefined)).toMatchObject({
			width: 162,
			height: 122,
			rate: 2,
		})
		expect(smaller(long).width).toBeLessThan(long.width)
	})

	describe.skipIf(!hasFfmpeg)("with ffmpeg", { timeout: SLOW }, () => {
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

		describe("for a model whose server takes videos and sound", () => {
			const limits = { video: { framesPerSecond: 2, maxFrames: 600 }, audio: {} }
			const watch = (input: Parameters<typeof readMedia>[0], told: object = limits, canSee = true) =>
				readMedia(
					input,
					{ getWorkspaceRoot: async () => dir, getSettings: () => settings },
					{ canSee, limits: told, contextWindow: 100_000 },
				)
			const typesOf = (result: Awaited<ReturnType<typeof readMedia>>) =>
				result.map((part) => (part.type === "image" ? part.mediaType : part.type))
			const probe = (data: string) => {
				const file = path.join(dir, "check.mp4")
				fs.writeFileSync(file, Buffer.from(data, "base64"))
				const out = execFileSync("ffprobe", [
					...["-v", "error", "-show_entries", "format=duration:stream=codec_type,width,height,avg_frame_rate"],
					...["-of", "json", file],
				]).toString()
				return JSON.parse(out) as { streams: Record<string, unknown>[]; format: { duration: string } }
			}

			it("sends the video itself, as a small copy of the whole length, with its sound as text", async () => {
				const result = await watch({ path: "with sound.mp4" })
				expect(typesOf(result)).toEqual(["text", "video/mp4"])
				expect(textOf(result)).toContain("The video itself follows, 00:00 to 00:04")
				expect(textOf(result)).toContain("about 2 pictures a second")
				expect(textOf(result)).toContain("made-up words")
				const copy = probe(result[1].type === "image" ? result[1].data : "")
				expect(copy.streams).toEqual([
					expect.objectContaining({ codec_type: "video", width: 1024, height: 576, avg_frame_rate: "2/1" }),
				])
				expect(Number(copy.format.duration)).toBeCloseTo(4, 0)
			})

			it("sends the sound itself when there is no media model", async () => {
				settings.baseUrl = ""
				expect(typesOf(await watch({ path: "with sound.mp4" }))).toEqual(["text", "video/mp4", "audio/mpeg"])
				const recording = await watch({ path: "recording.wav", from_seconds: 1, to_seconds: 3 })
				expect(typesOf(recording)).toEqual(["text", "audio/mpeg"])
				expect(textOf(recording)).toContain("Its sound follows, 00:01 to 00:03.")
				expect(requests).toEqual([])
			})

			it("keeps an upright video upright, and sends only the stretch asked for", async () => {
				const result = await watch({ path: "upright.mp4", from_seconds: 1, to_seconds: 3 })
				const copy = probe(result[1].type === "image" ? result[1].data : "")
				expect(copy.streams[0]).toMatchObject({ width: 576, height: 1024 })
				expect(Number(copy.format.duration)).toBeCloseTo(2, 0)
			})

			it("gives pictures when asked for them, or when the model can't watch videos", async () => {
				expect(picturesOf(await watch({ path: "silent.mp4", pictures: 3 }))).toHaveLength(3)
				expect(typesOf(await watch({ path: "silent.mp4", pictures: 3 }))[1]).toBe("image/jpeg")
				expect(picturesOf(await watch({ path: "silent.mp4" }, { audio: {} }))).toHaveLength(8)
				expect(textOf(await watch({ path: "silent.mp4" }, limits, false))).toContain("a made-up description")
			})

			it("makes the copy smaller until it fits, or falls back to pictures and says so", async () => {
				const full = await watch({ path: "noise.mp4" })
				const bytes = Buffer.from(full[1].type === "image" ? full[1].data : "", "base64").length
				const fits = await watch({ path: "noise.mp4" }, { video: { framesPerSecond: 2, maxBytes: bytes * 0.7 } })
				expect(typesOf(fits)).toEqual(["text", "video/mp4"])
				const copy = Buffer.from(fits[1].type === "image" ? fits[1].data : "", "base64")
				expect(copy.length).toBeLessThanOrEqual(bytes * 0.7)
				const none = await watch({ path: "noise.mp4" }, { video: { framesPerSecond: 2, maxBytes: 500 } })
				expect(typesOf(none).slice(1)).toEqual(Array(8).fill("image/jpeg"))
				expect(textOf(none)).toContain("the video itself wasn't sent")
			})

			it("turns a photo into a format the model takes", async () => {
				const told = { image: { mediaTypes: ["image/jpeg"] } }
				expect(typesOf(await watch({ path: "photo.png" }, told))).toEqual(["text", "image/jpeg"])
			})

			it("leaves no copies behind", async () => {
				const left = () => fs.readdirSync(os.tmpdir()).filter((name) => name.startsWith("arbor-video-")).length
				const before = left()
				await watch({ path: "silent.mp4" })
				expect(left()).toBe(before)
			})
		})

		it("stops when the user stops the turn", async () => {
			await expect(read({ path: "with sound.mp4" }, true, AbortSignal.abort())).rejects.toThrow(/abort/i)
		})
	})
})
