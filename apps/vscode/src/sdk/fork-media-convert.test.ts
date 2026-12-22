// Fork: making a video the chat can play, by its codecs; and the server's errors as the model gets them.
import { spawnSync } from "node:child_process"
import * as fs from "node:fs"
import * as os from "node:os"
import * as path from "node:path"
import { describe, expect, it } from "vitest"
import { errorFromAnswer, extensionFor, sniffMediaType } from "./fork-media-api"
import { mp4Codecs, playableVideo, videoWork } from "./fork-media-convert"

const AVI = new Uint8Array(Buffer.concat([Buffer.from("RIFF"), Buffer.from([4, 0, 0, 0]), Buffer.from("AVI LIST")]))

/** A box: its size, its type, then what is in it. */
function box(type: string, ...content: Buffer[]): Buffer {
	const body = Buffer.concat(content)
	const head = Buffer.alloc(8)
	head.writeUInt32BE(8 + body.length, 0)
	head.write(type, 4, "latin1")
	return Buffer.concat([head, body])
}

/** A made-up MP4 with one picture track and, if given, one sound track. */
function madeUpMp4(picture: string, sound?: { entry: string; objectType?: number }): Uint8Array {
	const stsd = (entry: Buffer) => box("stsd", Buffer.from([0, 0, 0, 0, 0, 0, 0, 1]), entry)
	const track = (entry: Buffer) => box("trak", box("mdia", box("minf", box("stbl", stsd(entry)))))
	// A picture sample entry: 78 bytes after the header; its contents don't matter here.
	const pictureEntry = box(picture, Buffer.alloc(78))
	const tracks = [track(pictureEntry)]
	if (sound) {
		// A sound sample entry (version 0): 28 bytes, then an esds box with ES and DecoderConfig descriptors.
		const esds = box(
			"esds",
			Buffer.from([0, 0, 0, 0]),
			Buffer.from([0x03, 0x80, 0x80, 0x80, 0x19, 0, 1, 0]),
			Buffer.from([0x04, 0x80, 0x80, 0x80, 0x11, sound.objectType ?? 0x40, 0x15]),
			Buffer.alloc(15),
		)
		tracks.push(track(box(sound.entry, Buffer.alloc(28), sound.entry === "mp4a" ? esds : Buffer.alloc(0))))
	}
	return new Uint8Array(Buffer.concat([box("ftyp", Buffer.from("isom"), Buffer.alloc(4)), box("moov", ...tracks)]))
}

describe("the codecs of an MP4", () => {
	it("reads the picture and the sound", () => {
		expect(mp4Codecs(madeUpMp4("avc1", { entry: "mp4a", objectType: 0x40 }))).toEqual({ video: "avc1", audio: "aac" })
		expect(mp4Codecs(madeUpMp4("avc1", { entry: "mp4a", objectType: 0x6b }))).toEqual({ video: "avc1", audio: "mp3" })
		expect(mp4Codecs(madeUpMp4("hvc1", { entry: "Opus" }))).toEqual({ video: "hvc1", audio: "opus" })
		expect(mp4Codecs(madeUpMp4("avc1"))).toEqual({ video: "avc1" })
		expect(mp4Codecs(new Uint8Array([0, 0, 0, 8, 0x66, 0x74, 0x79, 0x70]))).toBeUndefined()
	})

	it("decides what has to change for the chat to play it", () => {
		const mp4 = (bytes: Uint8Array) => ({ bytes, mediaType: "video/mp4" })
		expect(videoWork(mp4(madeUpMp4("avc1", { entry: "mp4a", objectType: 0x6b })))).toBe("none")
		expect(videoWork(mp4(madeUpMp4("avc1", { entry: "fLaC" })))).toBe("none")
		expect(videoWork(mp4(madeUpMp4("avc1")))).toBe("none")
		expect(videoWork(mp4(madeUpMp4("avc1", { entry: "mp4a", objectType: 0x40 })))).toBe("sound")
		expect(videoWork(mp4(madeUpMp4("hvc1", { entry: "mp4a", objectType: 0x6b })))).toBe("all")
		expect(videoWork({ bytes: AVI, mediaType: "video/x-msvideo" })).toBe("all")
		expect(videoWork({ bytes: new Uint8Array([1]), mediaType: "video/webm" })).toBe("all")
		// An MP4 that can't be read is kept as it came.
		expect(videoWork(mp4(new Uint8Array([1, 2, 3])))).toBe("none")
	})
})

describe("playableVideo", () => {
	const avi = { bytes: AVI, mediaType: "video/x-msvideo" }

	it("leaves a video the chat plays as it is", async () => {
		const mp4 = { bytes: madeUpMp4("avc1", { entry: "mp4a", objectType: 0x6b }), mediaType: "video/mp4" }
		expect(await playableVideo(mp4, "ffmpeg", undefined, async () => expect.fail("ffmpeg ran"))).toEqual({ file: mp4 })
	})

	it("turns an AVI into MP4 (H.264 and MP3) with ffmpeg", async () => {
		let args: string[] = []
		const made = await playableVideo(avi, "my-ffmpeg", undefined, async (ffmpeg, given) => {
			expect(ffmpeg).toBe("my-ffmpeg")
			args = given
			fs.writeFileSync(given.at(-1) as string, "mp4 bytes")
		})
		expect(args).toEqual(expect.arrayContaining(["libx264", "libmp3lame", "+faststart"]))
		expect(made.file.mediaType).toBe("video/mp4")
		expect(Buffer.from(made.file.bytes).toString()).toBe("mp4 bytes")
		expect(made.note).toMatch(/turned into MP4/)
	})

	it("turns only the sound of an MP4 with AAC into MP3, copying the picture", async () => {
		const aac = { bytes: madeUpMp4("avc1", { entry: "mp4a", objectType: 0x40 }), mediaType: "video/mp4" }
		let args: string[] = []
		const made = await playableVideo(aac, "ffmpeg", undefined, async (_ffmpeg, given) => {
			args = given
			fs.writeFileSync(given.at(-1) as string, "mp4 bytes")
		})
		expect(args.join(" ")).toContain("-c:v copy -c:a libmp3lame")
		expect(args).not.toContain("libx264")
		expect(made.note).toBe(
			"The server sent video/mp4 with aac sound, which plays silently in the chat; its sound was turned into MP3.",
		)
	})

	it("keeps the AVI, and says why, when ffmpeg fails", async () => {
		const made = await playableVideo(avi, "ffmpeg", undefined, async () => {
			throw new Error("ffmpeg wasn't found")
		})
		expect(made.file).toBe(avi)
		expect(made.note).toMatch(/couldn't be converted \(ffmpeg wasn't found\)/)
	})

	const hasFfmpeg = spawnSync("ffmpeg", ["-version"], { windowsHide: true }).status === 0
	const probe = (file: string) =>
		spawnSync("ffprobe", ["-v", "error", "-show_entries", "stream=codec_name", "-of", "csv=p=0", file], {
			encoding: "utf8",
			windowsHide: true,
		})
			.stdout.trim()
			.split(/\s+/)
	const lavfi = ["-f", "lavfi", "-i", "testsrc=duration=1:size=320x240:rate=24", "-f", "lavfi", "-i", "sine=duration=1"]

	it.skipIf(!hasFfmpeg)(
		"makes real files play: an MJPEG and PCM AVI, and an H.264 and AAC MP4 (ffmpeg on this computer)",
		async () => {
			const dir = fs.mkdtempSync(path.join(os.tmpdir(), "arbor-video-test-"))
			try {
				const make = (name: string, codecs: string[]) => {
					const file = path.join(dir, name)
					spawnSync("ffmpeg", ["-v", "error", ...lavfi, ...codecs, "-shortest", file], { windowsHide: true })
					return new Uint8Array(fs.readFileSync(file))
				}
				const aviBytes = make("in.avi", ["-c:v", "mjpeg", "-c:a", "pcm_s16le"])
				expect(sniffMediaType(aviBytes)).toBe("video/x-msvideo")
				const fromAvi = await playableVideo({ bytes: aviBytes, mediaType: "video/x-msvideo" }, "ffmpeg")
				fs.writeFileSync(path.join(dir, "from-avi.mp4"), fromAvi.file.bytes)
				expect(probe(path.join(dir, "from-avi.mp4"))).toEqual(["h264", "mp3"])

				const aacBytes = make("aac.mp4", ["-c:v", "libx264", "-pix_fmt", "yuv420p", "-c:a", "aac"])
				expect(mp4Codecs(aacBytes)).toEqual({ video: "avc1", audio: "aac" })
				const fromAac = await playableVideo({ bytes: aacBytes, mediaType: "video/mp4" }, "ffmpeg")
				fs.writeFileSync(path.join(dir, "from-aac.mp4"), fromAac.file.bytes)
				expect(probe(path.join(dir, "from-aac.mp4"))).toEqual(["h264", "mp3"])
				expect(mp4Codecs(fromAac.file.bytes)).toEqual({ video: "avc1", audio: "mp3" })

				const mp3Bytes = make("mp3.mp4", ["-c:v", "libx264", "-pix_fmt", "yuv420p", "-c:a", "libmp3lame"])
				expect(videoWork({ bytes: mp3Bytes, mediaType: "video/mp4" })).toBe("none")
			} finally {
				fs.rmSync(dir, { recursive: true, force: true })
			}
		},
		60_000,
	)
})

describe("the server's errors", () => {
	it("passes on the message and the field of OpenAI's error shape", () => {
		const body = JSON.stringify({
			error: {
				message: 'voice "alloy" isn\'t a voice of model made-up-speech; its voices are made-up-voice, other-voice.',
				type: "invalid_request_error",
				param: "voice",
				code: 400,
			},
		})
		const error = errorFromAnswer(400, body)
		expect(error.message).toBe(
			'The media server refused this (400, field voice): voice "alloy" isn\'t a voice of model made-up-speech; its voices are made-up-voice, other-voice.',
		)
		expect(error.param).toBe("voice")
		expect(error.status).toBe(400)
	})

	it("says when to try again, and gives a plain answer as it came", () => {
		const busy = errorFromAnswer(503, JSON.stringify({ error: { message: "the video model is busy", code: 503 } }), "30")
		expect(busy.message).toBe("The media server refused this (503): the video model is busy (try again after 30 s)")
		expect(errorFromAnswer(500, "<html>oops</html>").message).toBe("The media server refused this (500): <html>oops</html>")
		expect(errorFromAnswer(404, "").message).toBe("The media server refused this (404): no reason given")
	})

	it("knows an AVI by its first bytes", () => {
		expect(sniffMediaType(AVI)).toBe("video/x-msvideo")
		expect(extensionFor("video/x-msvideo")).toBe("avi")
	})
})
