// Fork: the media endpoints, against a made-up server on this computer.
import { afterEach, describe, expect, it } from "vitest"
import { extensionFor, MediaApi, MediaApiError, sniffMediaType, videoPollMs } from "./fork-media-api"
import { FAKE_MP4, FAKE_PNG, type FakeMediaServer, fakeWav, startFakeMediaServer } from "./fork-media-fake-server.test-util"

describe("MediaApi", () => {
	let server: FakeMediaServer | undefined
	const start = async (options?: Parameters<typeof startFakeMediaServer>[0]) => {
		server = await startFakeMediaServer(options)
		return {
			server,
			api: new MediaApi(
				{ baseUrl: `${server.baseUrl}/`, apiKey: "made-up-key", headers: { "X-Made-Up": "1" } },
				{ pollMs: 5 },
			),
		}
	}
	afterEach(async () => {
		await server?.close()
		server = undefined
	})

	it("reads each model's media object", async () => {
		server = await startFakeMediaServer({ models: ["chat"], media: { "made-up-speech": { voices: ["v1"] } } })
		const api = new MediaApi({ baseUrl: server.baseUrl })
		expect(await api.models()).toEqual([{ id: "chat" }, { id: "made-up-speech", media: { voices: ["v1"] } }])
		expect(await api.listModels()).toEqual(["chat", "made-up-speech"])
	})

	it("lists the server's models", async () => {
		const { api } = await start({ models: ["made-up-image", "made-up-speech"] })
		expect(await api.listModels()).toEqual(["made-up-image", "made-up-speech"])
	})

	it("makes pictures from b64_json, with the key, the headers and the fields asked for", async () => {
		const { api, server } = await start()
		const files = await api.generateImages({ model: "made-up-image", prompt: "a cat", size: "1024x1024", n: 2 })
		expect(files).toHaveLength(1)
		expect(Buffer.from(files[0].bytes).equals(FAKE_PNG)).toBe(true)
		expect(files[0].mediaType).toBe("image/png")
		const seen = server.requests[0]
		expect(seen.path).toBe("/v1/images/generations")
		expect(seen.auth).toBe("Bearer made-up-key")
		expect(seen.json).toEqual({
			model: "made-up-image",
			prompt: "a cat",
			size: "1024x1024",
			n: 2,
			stream: true,
			partial_images: 2,
		})
	})

	it("fetches a picture given as a url, without the key", async () => {
		const { api, server } = await start({ imagesByUrl: true })
		const files = await api.generateImages({ model: "made-up-image", prompt: "a dog" })
		expect(Buffer.from(files[0].bytes).equals(FAKE_PNG)).toBe(true)
		expect(server.requests[1].path).toBe("/files/picture.png")
		expect(server.requests[1].auth).toBeUndefined()
	})

	it("changes a picture as multipart: image, mask, prompt and model", async () => {
		const { api, server } = await start()
		const png = { bytes: new Uint8Array(FAKE_PNG), name: "in.png", mediaType: "image/png" }
		await api.editImages({ model: "made-up-image", prompt: "add a hat", images: [png], mask: { ...png, name: "mask.png" } })
		const seen = server.requests[0]
		expect(seen.path).toBe("/v1/images/edits")
		expect(seen.contentType).toMatch(/^multipart\/form-data/)
		expect(seen.fields).toEqual({ model: "made-up-image", prompt: "add a hat", stream: "true", partial_images: "2" })
		expect(seen.files?.image).toEqual([{ name: "in.png", type: "image/png", size: FAKE_PNG.length }])
		expect(seen.files?.mask?.[0].name).toBe("mask.png")
	})

	it("sends several pictures as image[]", async () => {
		const { api, server } = await start()
		const png = { bytes: new Uint8Array(FAKE_PNG), name: "a.png", mediaType: "image/png" }
		await api.editImages({ model: "m", prompt: "p", images: [png, { ...png, name: "b.png" }] })
		expect(server.requests[0].files?.["image[]"]?.map((f) => f.name)).toEqual(["a.png", "b.png"])
	})

	it("makes speech, with the voice and format asked for", async () => {
		const { api, server } = await start()
		const file = await api.speech({ model: "made-up-speech", input: "hello", voice: "made-up-voice", format: "wav" })
		expect(file.mediaType).toBe("audio/wav")
		expect(Buffer.from(file.bytes).equals(fakeWav())).toBe(true)
		expect(server.requests[0].json).toEqual({
			model: "made-up-speech",
			input: "hello",
			voice: "made-up-voice",
			response_format: "wav",
			stream_format: "sse",
		})
		const mp3 = await api.speech({ model: "made-up-speech", input: "hi", voice: "v" })
		expect(mp3.mediaType).toBe("audio/mpeg")
		expect(server.requests[1].json?.response_format).toBe("mp3")
	})

	it("transcribes as multipart with the file", async () => {
		const { api, server } = await start()
		const wav = { bytes: new Uint8Array(fakeWav()), name: "talk.wav", mediaType: "audio/wav" }
		expect(await api.transcribe({ model: "made-up-stt", file: wav, language: "en" })).toBe("made-up transcript")
		expect(server.requests.map((r) => r.path)).toEqual(["/v1/audio/transcriptions"])
		expect(server.requests[0].fields).toEqual({
			model: "made-up-stt",
			response_format: "json",
			language: "en",
			stream: "true",
		})
		expect(server.requests[0].files?.file?.[0]).toEqual({ name: "talk.wav", type: "audio/wav", size: wav.bytes.length })
	})

	it("makes a video: creates it, asks until it is done, then downloads it", async () => {
		const { server } = await start({ videoPolls: 3 })
		const notes: string[] = []
		const api = new MediaApi({ baseUrl: server.baseUrl }, { pollMs: 5, onProgress: (note) => notes.push(note) })
		const png = { bytes: new Uint8Array(FAKE_PNG), name: "start.png", mediaType: "image/png" }
		const video = await api.generateVideo({
			model: "made-up-video",
			prompt: "waves",
			seconds: 4,
			size: "1280x720",
			image: png,
		})
		expect(video.id).toBe("video_1")
		expect(video.mediaType).toBe("video/mp4")
		expect(Buffer.from(video.bytes).equals(FAKE_MP4)).toBe(true)
		expect(server.requests.map((r) => `${r.method} ${r.path}`)).toEqual([
			"POST /v1/videos",
			"GET /v1/videos/video_1/events",
			"GET /v1/videos/video_1",
			"GET /v1/videos/video_1",
			"GET /v1/videos/video_1",
			"GET /v1/videos/video_1/content?variant=video",
			"DELETE /v1/videos/video_1",
		])
		expect(server.requests[0].json).toMatchObject({ model: "made-up-video", prompt: "waves", seconds: "4", size: "1280x720" })
		expect((server.requests[0].json?.input_reference as { image_url: string }).image_url).toMatch(/^data:image\/png;base64,/)
		expect(notes[0]).toBe("Video queued 0%, about 70 s left, loading the video model")
		expect(notes[1]).toBe("Video in_progress 50%, about 35 s left, 8 steps at ~2.1 s")
		expect(notes.at(-1)).toBe("Video completed 100%")
	})

	it("asks again after a quarter of the predicted wait, between 2 and 30 s", () => {
		expect(videoPollMs({ expected_seconds: 70 })).toBe(17_500)
		expect(videoPollMs({ expected_seconds: 4 })).toBe(2_000)
		expect(videoPollMs({ expected_seconds: 600 })).toBe(30_000)
		expect(videoPollMs({ expected_seconds: null })).toBe(5_000)
		expect(videoPollMs({})).toBe(5_000)
	})

	it("says why a video failed", async () => {
		const { api } = await start({ videoFails: true, videoPolls: 1 })
		await expect(api.generateVideo({ model: "m", prompt: "p" })).rejects.toThrow("The video failed: made-up failure")
	})

	it("gives up on a video that takes too long", async () => {
		server = await startFakeMediaServer({ videoPolls: 1000 })
		const api = new MediaApi({ baseUrl: server.baseUrl }, { pollMs: 5, maxWaitMs: 30 })
		await expect(api.generateVideo({ model: "m", prompt: "p" })).rejects.toThrow("wasn't done in time")
	})

	it("stops a video when the call is cancelled", async () => {
		server = await startFakeMediaServer({ videoPolls: 1000 })
		const controller = new AbortController()
		const api = new MediaApi({ baseUrl: server.baseUrl }, { pollMs: 20, signal: controller.signal })
		const made = api.generateVideo({ model: "m", prompt: "p" })
		setTimeout(() => controller.abort(new Error("cancelled")), 50)
		await expect(made).rejects.toThrow("cancelled")
		// The server is told to stop it.
		expect(server.requests.at(-1)).toMatchObject({ method: "DELETE", path: "/v1/videos/video_1" })
	})

	it("says what the server refused", async () => {
		const { api } = await start()
		const error = await api.editImages({ model: "m", prompt: "p", images: [] }).catch((e) => e)
		expect(error).toBeInstanceOf(MediaApiError)
		expect(error.status).toBe(400)
		expect(error.message).toContain("no image")
	})

	it("says when the server isn't there", async () => {
		const api = new MediaApi({ baseUrl: "http://127.0.0.1:1/v1" })
		await expect(api.listModels()).rejects.toThrow("The media server didn't answer")
	})

	it("knows files by their first bytes", () => {
		expect(sniffMediaType(new Uint8Array(FAKE_PNG))).toBe("image/png")
		expect(sniffMediaType(new Uint8Array(fakeWav()))).toBe("audio/wav")
		expect(sniffMediaType(new Uint8Array(FAKE_MP4))).toBe("video/mp4")
		expect(sniffMediaType(new Uint8Array([0xff, 0xd8, 0xff, 0xe0]))).toBe("image/jpeg")
		expect(sniffMediaType(new Uint8Array(Buffer.from("ID3abc")))).toBe("audio/mpeg")
		expect(sniffMediaType(new Uint8Array([1, 2, 3]))).toBeUndefined()
		expect(extensionFor("image/jpeg")).toBe("jpg")
		expect(extensionFor("audio/mpeg")).toBe("mp3")
		expect(extensionFor("video/mp4")).toBe("mp4")
	})
})
