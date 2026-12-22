// Fork: the media endpoints' streams (spec section 10), against a made-up server on this computer.
import { afterEach, describe, expect, it } from "vitest"
import { MediaApi, type MediaFile } from "./fork-media-api"
import { FAKE_MP4, FAKE_PNG, type FakeMediaServer, fakeWav, startFakeMediaServer } from "./fork-media-fake-server.test-util"
import { progressNote, readEvents } from "./fork-media-stream"

describe("media streams", () => {
	let server: FakeMediaServer | undefined
	const notes: { note: string; preview?: MediaFile }[] = []
	const start = async (options: Parameters<typeof startFakeMediaServer>[0]) => {
		server = await startFakeMediaServer(options)
		notes.length = 0
		return new MediaApi(
			{ baseUrl: server.baseUrl },
			{ pollMs: 5, onProgress: (note, preview) => notes.push({ note, ...(preview ? { preview } : {}) }) },
		)
	}
	const wav = { bytes: new Uint8Array(fakeWav()), name: "talk.wav", mediaType: "audio/wav" }
	const png = { bytes: new Uint8Array(FAKE_PNG), name: "in.png", mediaType: "image/png" }
	afterEach(async () => {
		await server?.close()
		server = undefined
	})

	it("shows each partial picture and the server's progress, then keeps the final one", async () => {
		const api = await start({ streaming: true })
		const files = await api.generateImages({ model: "m", prompt: "a cat" })
		expect(files).toHaveLength(1)
		expect(Buffer.from(files[0].bytes).equals(FAKE_PNG)).toBe(true)
		expect(notes.map((n) => n.note)).toEqual([
			"Picture: draft 1",
			"Picture: sampling, step 4 of 8, 50%, about 3 s left",
			"Picture: draft 2",
		])
		expect(notes[0].preview?.mediaType).toBe("image/png")
		expect(server?.requests[0].json).toMatchObject({ stream: true, partial_images: 2 })
	})

	it("streams a changed picture too", async () => {
		const api = await start({ streaming: true })
		const files = await api.editImages({ model: "m", prompt: "a hat", images: [png] })
		expect(files).toHaveLength(1)
		expect(notes.filter((n) => n.preview)).toHaveLength(2)
	})

	it("joins the streamed speech and says how much has come", async () => {
		const api = await start({ streaming: true })
		const file = await api.speech({ model: "m", input: "hello", voice: "v", format: "wav" })
		expect(Buffer.from(file.bytes).equals(fakeWav())).toBe(true)
		expect(file.mediaType).toBe("audio/wav")
		expect(notes.map((n) => n.note)).toEqual(["Speech: 1 KB received", "Speech: 1 KB received"])
	})

	it("shows the transcript as it is heard", async () => {
		const api = await start({ streaming: true })
		expect(await api.transcribe({ model: "m", file: wav })).toBe("made-up transcript")
		expect(notes.map((n) => n.note)).toEqual(["Heard so far: made-up", "Heard so far: made-up transcript"])
	})

	it("follows a video through its events, with the phase and a preview frame", async () => {
		const api = await start({ streaming: true })
		const video = await api.generateVideo({ model: "m", prompt: "waves" })
		expect(Buffer.from(video.bytes).equals(FAKE_MP4)).toBe(true)
		expect(server?.requests.map((r) => `${r.method} ${r.path}`)).toEqual([
			"POST /v1/videos",
			"GET /v1/videos/video_1/events",
			"GET /v1/videos/video_1/content?variant=video",
			"DELETE /v1/videos/video_1",
		])
		expect(notes.map((n) => n.note)).toEqual([
			"Video queued 0%, about 70 s left, loading the video model",
			"Video in_progress 50%, sampling, about 20 s left",
			"Video completed 100%",
		])
		expect(notes[1].preview?.mediaType).toBe("image/png")
	})

	it("says why a streamed video failed", async () => {
		const api = await start({ streaming: true, videoFails: true })
		await expect(api.generateVideo({ model: "m", prompt: "waves" })).rejects.toThrow("The video failed: made-up failure")
	})

	it("asks again without streaming when the server refuses it", async () => {
		const api = await start({ streaming: "refuse" })
		expect(await api.generateImages({ model: "m", prompt: "a cat" })).toHaveLength(1)
		expect(await api.editImages({ model: "m", prompt: "a hat", images: [png] })).toHaveLength(1)
		expect((await api.speech({ model: "m", input: "hi", voice: "v", format: "wav" })).mediaType).toBe("audio/wav")
		expect(await api.transcribe({ model: "m", file: wav })).toBe("made-up transcript")
		const asked = server?.requests ?? []
		expect(asked.map((r) => r.path)).toEqual([
			"/v1/images/generations",
			"/v1/images/generations",
			"/v1/images/edits",
			"/v1/images/edits",
			"/v1/audio/speech",
			"/v1/audio/speech",
			"/v1/audio/transcriptions",
			"/v1/audio/transcriptions",
		])
		expect(asked[1].json).not.toHaveProperty("stream")
		expect(asked[3].fields).not.toHaveProperty("stream")
		expect(asked[5].json).not.toHaveProperty("stream_format")
		expect(asked[7].fields).not.toHaveProperty("stream")
	})

	it("passes on an error event's message", async () => {
		const api = await start({ streaming: "error" })
		await expect(api.generateImages({ model: "m", prompt: "a cat" })).rejects.toThrow(
			"The media server failed: made-up stream failure",
		)
		await expect(api.transcribe({ model: "m", file: wav })).rejects.toThrow("made-up stream failure")
	})

	it("reads events split anywhere, named or typed, and skips what isn't JSON", async () => {
		const text =
			'event: a\ndata: {"x":1}\n\ndata: {"type":"b"}\r\n\r\ndata: [DONE]\n\ndata: not json\n\n: comment\n\ndata: {"y":'
		const parts = [text.slice(0, 7), text.slice(7, 30), text.slice(30), "2}\n\n"]
		const body = new ReadableStream({
			start(controller) {
				for (const part of parts) controller.enqueue(new TextEncoder().encode(part))
				controller.close()
			},
		})
		const events = []
		for await (const event of readEvents(new Response(body, { headers: { "Content-Type": "text/event-stream" } }))) {
			events.push(event)
		}
		expect(events).toEqual([
			{ type: "a", data: { x: 1 } },
			{ type: "b", data: { type: "b" } },
			{ type: "message", data: { y: 2 } },
		])
	})

	it("ignores an event of a kind it doesn't know", () => {
		expect(progressNote("Picture", { something: "else" })).toBeUndefined()
		expect(progressNote("Picture", { phase: "loading", progress: 12.4 })).toBe("Picture: loading, 12%")
		expect(progressNote("Picture", { phase: "sampling", step: 4, steps: 8, percent: 50, expected_seconds: 3 })).toBe(
			"Picture: sampling, step 4 of 8, 50%, about 3 s left",
		)
	})
})
