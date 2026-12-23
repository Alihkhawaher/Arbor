// Fork: the media tools, against a made-up server on this computer, saving into a made-up folder.
import * as fs from "node:fs"
import * as os from "node:os"
import * as path from "node:path"
import type { AgentTool, AgentToolContext } from "@cline/shared"
import { afterEach, beforeEach, describe, expect, it } from "vitest"
import { isMediaGenerationTool, mediaFilesFromOutput, mediaToolSayTool } from "./fork-media-display"
import { FAKE_MP4, FAKE_PNG, type FakeMediaServer, fakeWav, startFakeMediaServer } from "./fork-media-fake-server.test-util"
import {
	createMediaGenerationTools,
	forgetMediaCapabilities,
	type MediaGenerationSettings,
	type MediaSessionConfig,
	mediaEndpointFor,
	nameFromPrompt,
	serverMediaModels,
	withStoredProviderSettings,
} from "./fork-media-generate-tools"
import { isToolAutoApproved } from "./sdk-tool-policies"

const ALL_MODELS: MediaGenerationSettings = {
	imageModel: "made-up-image",
	imageEditModel: "",
	speechModel: "made-up-speech",
	speechVoice: "made-up-voice",
	transcriptionModel: "made-up-stt",
	videoModel: "made-up-video",
	outputFolder: "media",
	baseUrl: "",
}

describe("media tools", () => {
	let dir: string
	let server: FakeMediaServer
	let settings: MediaGenerationSettings

	beforeEach(async () => {
		dir = fs.mkdtempSync(path.join(os.tmpdir(), "arbor-media-tools-"))
		server = await startFakeMediaServer({ videoPolls: 2 })
		settings = { ...ALL_MODELS }
		forgetMediaCapabilities()
	})
	afterEach(async () => {
		await server.close()
		fs.rmSync(dir, { recursive: true, force: true })
	})

	const session = (): MediaSessionConfig => ({ providerId: "openai", baseUrl: server.baseUrl, apiKey: "made-up-key", cwd: dir })
	const toolsFor = (config: MediaSessionConfig = session()) =>
		createMediaGenerationTools({
			session: config,
			getSettings: () => settings,
			getWorkspaceRoot: async () => dir,
			videoPollMs: 5,
		})
	/** The tools that make something; list_media_models comes with them. */
	const names = (tools: AgentTool[]) => tools.map((tool) => tool.name).filter((name) => name !== "list_media_models")
	const context = { agentId: "a", iteration: 1 } as AgentToolContext
	/** What was asked of the server, after the tools read its models. */
	const asked = () => server.requests.filter((request) => request.path !== "/v1/models")
	const run = async (name: string, input: unknown, given?: AgentTool[]) => {
		const tools = given ?? (await toolsFor())
		const tool = tools.find((t) => t.name === name)
		if (!tool) throw new Error(`no ${name}`)
		return (await tool.execute(input as never, context)) as string
	}
	const savedFiles = (output: string) => mediaFilesFromOutput(output).map((file) => file.path)

	it("offers every tool for an OpenAI Compatible session with its models set", async () => {
		expect(names(await toolsFor())).toEqual([
			"generate_image",
			"edit_image",
			"generate_speech",
			"transcribe_audio",
			"generate_video",
		])
		expect(names(await toolsFor({ ...session(), providerId: "openai-compatible" }))).toHaveLength(5)
	})

	it("offers a tool only when its model is set", async () => {
		settings = { ...settings, imageModel: "", videoModel: "", transcriptionModel: "" }
		expect(names(await toolsFor())).toEqual(["generate_speech"])
		settings = { ...settings, imageEditModel: "made-up-edit" }
		expect(names(await toolsFor())).toEqual(["edit_image", "generate_speech"])
	})

	it("offers none for another provider, unless a media server is set", async () => {
		const other = { ...session(), providerId: "anthropic" }
		expect(await toolsFor(other)).toEqual([])
		expect(await toolsFor({ ...session(), baseUrl: "" })).toEqual([])
		settings = { ...settings, baseUrl: server.baseUrl, apiKey: "media-key" }
		expect(names(await toolsFor(other))).toHaveLength(5)
		expect(mediaEndpointFor(other, settings)).toEqual({ baseUrl: server.baseUrl, apiKey: "media-key" })
	})

	it("takes the key, the address and the headers from the saved provider settings, as the chat does", () => {
		const bare: MediaSessionConfig = { providerId: "openai", baseUrl: "", cwd: "/w" }
		const stored = { apiKey: "stored-key", baseUrl: server.baseUrl, headers: { "X-Saved": "1", "X-Both": "saved" } }
		const merged = withStoredProviderSettings({ ...bare, headers: { "X-Both": "session" } }, stored)
		expect(mediaEndpointFor(merged, { baseUrl: "", apiKey: undefined })).toEqual({
			baseUrl: server.baseUrl,
			apiKey: "stored-key",
			headers: { "X-Saved": "1", "X-Both": "session" },
		})
		const own = withStoredProviderSettings({ ...bare, baseUrl: "http://own", apiKey: "own-key" }, stored)
		expect(own).toMatchObject({ baseUrl: "http://own", apiKey: "own-key" })
		expect(withStoredProviderSettings(bare, undefined)).toBe(bare)
	})

	it("sends the provider's key and headers to the media endpoints", async () => {
		const config = withStoredProviderSettings(
			{ providerId: "openai", baseUrl: server.baseUrl, cwd: dir },
			{ apiKey: "stored-key", headers: { "X-Saved": "yes" } },
		)
		await run("generate_speech", { text: "Hello" }, await toolsFor(config))
		expect(asked()[0].auth).toBe("Bearer stored-key")
		expect(asked()[0].headers?.["x-saved"]).toBe("yes")
		expect(server.requests[0]).toMatchObject({ path: "/v1/models", auth: "Bearer stored-key" })
	})

	it("generate_image saves the picture in the media folder and names it", async () => {
		const output = await run("generate_image", { prompt: "A red cat, sitting!" })
		const [file] = savedFiles(output)
		expect(path.dirname(file)).toBe(path.join(dir, "media"))
		expect(path.basename(file)).toMatch(/^a-red-cat-sitting-\d{8}-\d{6}\.png$/)
		expect(fs.readFileSync(file).equals(FAKE_PNG)).toBe(true)
		expect(output).toContain("(image/png, 70 B)")
		expect(asked()[0].auth).toBe("Bearer made-up-key")
		expect(asked()[0].json?.model).toBe("made-up-image")
	})

	it("never saves over a file that is there", async () => {
		fs.mkdirSync(path.join(dir, "out"))
		fs.writeFileSync(path.join(dir, "out", "cat.png"), "mine")
		const first = savedFiles(await run("generate_image", { prompt: "cat", path: "out/cat" }))
		const second = savedFiles(await run("generate_image", { prompt: "cat", path: "out/cat.jpg" }))
		expect(first).toEqual([path.join(dir, "out", "cat-2.png")])
		expect(second).toEqual([path.join(dir, "out", "cat-3.png")])
		expect(fs.readFileSync(path.join(dir, "out", "cat.png"), "utf8")).toBe("mine")
	})

	it("saves in a folder given as the path, named after the prompt", async () => {
		fs.mkdirSync(path.join(dir, "pictures"))
		const [inFolder] = savedFiles(await run("generate_image", { prompt: "A cat", path: "pictures" }))
		const [inSessionFolder] = savedFiles(await run("generate_image", { prompt: "A dog", path: "." }))
		expect(path.dirname(inFolder)).toBe(path.join(dir, "pictures"))
		expect(path.basename(inFolder)).toMatch(/^a-cat-\d{8}-\d{6}\.png$/)
		expect(path.dirname(inSessionFolder)).toBe(dir)
		expect(path.basename(inSessionFolder)).toMatch(/^a-dog-\d{8}-\d{6}\.png$/)
	})

	it("refuses to save outside the session's folder", async () => {
		await expect(run("generate_image", { prompt: "cat", path: "../elsewhere/cat" })).rejects.toThrow(
			"outside the session's folder",
		)
	})

	it("edit_image sends the pictures and saves the new one; the edit model is the image model unless set", async () => {
		fs.writeFileSync(path.join(dir, "in.png"), FAKE_PNG)
		const output = await run("edit_image", { prompt: "add a hat", images: ["in.png"], mask: "in.png" })
		expect(savedFiles(output)).toHaveLength(1)
		expect(asked()[0].fields?.model).toBe("made-up-image")
		expect(asked()[0].files?.image?.[0].name).toBe("in.png")
		await expect(run("edit_image", { prompt: "p", images: ["notes.txt"] })).rejects.toThrow("isn't image")
	})

	it("generate_speech saves the sound, in the voice set", async () => {
		const output = await run("generate_speech", { text: "Hello there", format: "wav" })
		const [file] = savedFiles(output)
		expect(file).toMatch(/hello-there-\d{8}-\d{6}\.wav$/)
		expect(fs.readFileSync(file).equals(fakeWav())).toBe(true)
		expect(asked()[0].json).toMatchObject({ model: "made-up-speech", voice: "made-up-voice", input: "Hello there" })
	})

	it("transcribe_audio gives the text back, and saves it when asked", async () => {
		fs.writeFileSync(path.join(dir, "talk.wav"), fakeWav())
		const output = await run("transcribe_audio", { path: "talk.wav", save_to: "talk.txt" })
		expect(output).toContain("Transcript of talk.wav with made-up-stt:\nmade-up transcript")
		expect(fs.readFileSync(path.join(dir, "talk.txt"), "utf8")).toBe("made-up transcript")
		const schema = (await toolsFor()).find((tool) => tool.name === "transcribe_audio")?.inputSchema as {
			properties: Record<string, unknown>
		}
		expect(schema.properties.translate).toBeUndefined()
	})

	it("generate_video waits for the video and saves it", async () => {
		const output = await run("generate_video", { prompt: "Waves at night", seconds: 4 })
		const [file] = savedFiles(output)
		expect(file).toMatch(/waves-at-night-\d{8}-\d{6}\.mp4$/)
		expect(fs.readFileSync(file).equals(FAKE_MP4)).toBe(true)
		expect(output).toContain("(video/mp4,")
	})

	it("says when the server is gone", async () => {
		const tools = await toolsFor({ ...session(), baseUrl: "http://127.0.0.1:1/v1" })
		await expect(run("generate_image", { prompt: "cat" }, tools)).rejects.toThrow("didn't answer")
	})

	it("generate_video deletes the job once the video is saved", async () => {
		await run("generate_video", { prompt: "Waves" })
		const paths = asked().map((request) => `${request.method} ${request.path}`)
		expect(paths.at(-1)).toBe("DELETE /v1/videos/video_1")
		expect(paths).toContain("GET /v1/videos/video_1/content?variant=video")
	})

	it("passes the server's own error on, with the field it names", async () => {
		await server.close()
		server = await startFakeMediaServer({ speechFormats: ["wav", "pcm"] })
		await expect(run("generate_speech", { text: "Hi", format: "mp3" })).rejects.toThrow(
			'The media server refused this (400, field response_format): response_format "mp3" isn\'t written by this server; it writes wav, pcm.',
		)
	})

	describe("with what the server says each model can do", () => {
		const schemaOf = async (name: string) =>
			((await toolsFor()).find((tool) => tool.name === name)?.inputSchema as { properties: Record<string, any> }).properties
		beforeEach(async () => {
			await server.close()
			server = await startFakeMediaServer({
				speechFormats: ["mp3", "wav", "pcm"],
				media: {
					"made-up-speech": {
						endpoint: "audio/speech",
						voices: ["made-up-voice", "other-voice"],
						default_voice: "made-up-voice",
						response_formats: ["mp3", "wav", "pcm"],
						extra_params: ["language", "dialect", "steps"],
						dialects: ["gulf", "najdi"],
					},
					"made-up-video": {
						endpoint: "videos",
						input_reference: false,
						max_seconds: 5,
						extra_params: ["negative_prompt", "fps", "seed"],
					},
				},
			})
		})

		it("needs no settings: the agent chooses from the server's list, and Arbor fills nothing in", async () => {
			await server.close()
			server = await startFakeMediaServer({
				media: {
					"a-chat-model": {},
					"their-picture": { endpoint: "/v1/images/generations", edits: false },
					"their-edit": { endpoint: "images/edits" },
					"their-video": { endpoint: "videos" },
				},
			})
			settings = {
				...settings,
				imageModel: "",
				imageEditModel: "",
				speechModel: "",
				transcriptionModel: "",
				videoModel: "",
			}
			const tools = await toolsFor()
			expect(names(tools)).toEqual(["generate_image", "edit_image", "generate_video"])
			await run("generate_image", { prompt: "A hat" }, tools)
			expect(asked()[0].json).not.toHaveProperty("model")
			await run("generate_image", { prompt: "A hat", model: "their-picture" }, tools)
			expect(asked()[1].json).toMatchObject({ model: "their-picture" })
			expect(await serverMediaModels(session(), settings)).toEqual({
				imageModel: "their-picture",
				imageEditModel: "their-edit",
				videoModel: "their-video",
			})
			settings = { ...settings, imageModel: "my-own" }
			await run("generate_image", { prompt: "A hat" }, tools)
			expect(asked()[2].json).toMatchObject({ model: "my-own" })
			settings = { ...settings, imageModel: "", autoModels: false }
			expect(names(await toolsFor())).toEqual([])
		})

		it("offers only the speech options it lists, and its formats and voices", async () => {
			const speech = await schemaOf("generate_speech")
			expect(speech.format.enum).toEqual(["mp3", "wav", "pcm"])
			expect(speech.voice.description).toContain("Voices: made-up-voice, other-voice.")
			expect(speech.dialect.description).toContain("Dialects: gulf, najdi.")
			expect(speech.language).toBeDefined()
			expect(speech.speed).toBeUndefined()
			expect(speech.instructions).toBeUndefined()
			expect(Object.keys(speech.options.properties)).toEqual(["steps"])
		})

		it("sends language, dialect and listed options as top-level fields, and always a format", async () => {
			await run("generate_speech", {
				text: "Hi",
				language: "ar-SA",
				dialect: "gulf",
				speed: 2,
				options: { steps: 8, unknown: 1 },
			})
			expect(asked()[0].json).toEqual({
				model: "made-up-speech",
				input: "Hi",
				voice: "made-up-voice",
				response_format: "mp3",
				language: "ar-SA",
				dialect: "gulf",
				steps: 8,
				stream_format: "sse",
			})
		})

		it("follows a speech model changed in the settings after the tools were made", async () => {
			await server.close()
			server = await startFakeMediaServer({
				media: {
					"made-up-speech": { voices: ["made-up-voice"], default_voice: "made-up-voice", response_formats: ["mp3"] },
					"arabic-speech": { voices: ["default"], default_voice: "default", response_formats: ["wav"] },
				},
			})
			const tools = await toolsFor()
			settings = { ...settings, speechModel: "arabic-speech" }
			await run("generate_speech", { text: "مرحبا" }, tools)
			expect(asked()[0].json).toMatchObject({ model: "arabic-speech", voice: "default", response_format: "wav" })
		})

		it("offers what any speech model takes, and sends it only to a model that takes it", async () => {
			await server.close()
			server = await startFakeMediaServer({
				media: {
					"made-up-speech": { endpoint: "audio/speech", voices: ["made-up-voice"], extra_params: [] },
					"gulf-speech": {
						endpoint: "audio/speech",
						voices: ["Najdi"],
						default_voice: "Najdi",
						extra_params: ["dialect", "keep_harakat"],
						dialects: ["SAU"],
					},
				},
			})
			const tools = await toolsFor()
			const speech = (
				tools.find((tool) => tool.name === "generate_speech")?.inputSchema as { properties: Record<string, any> }
			).properties
			expect(speech.dialect.description).toBe("The model's own dialect code. Dialects: SAU. Optional.")
			expect(speech.voice.description).toBe(
				"The voice. Default made-up-voice. Voices: made-up-voice (made-up-speech); Najdi (gulf-speech).",
			)
			expect(Object.keys(speech.options.properties)).toEqual(["keep_harakat"])
			await run("generate_speech", { text: "Hi", dialect: "SAU", options: { keep_harakat: true } }, tools)
			expect(asked()[0].json).not.toHaveProperty("dialect")
			expect(asked()[0].json).not.toHaveProperty("keep_harakat")
			settings = { ...settings, speechModel: "gulf-speech", speechVoice: "" }
			await run("generate_speech", { text: "هلا", dialect: "SAU", options: { keep_harakat: true } }, tools)
			expect(asked()[1].json).toMatchObject({ model: "gulf-speech", voice: "Najdi", dialect: "SAU", keep_harakat: true })
		})

		it("asks the first of mp3, flac, wav the model writes", async () => {
			await server.close()
			server = await startFakeMediaServer({
				speechFormats: ["wav", "pcm"],
				media: { "made-up-speech": { response_formats: ["pcm", "wav"] } },
			})
			await run("generate_speech", { text: "Hi" })
			expect(asked()[0].json?.response_format).toBe("wav")
		})

		it("offers no start picture to a video model without one, and sends its listed options", async () => {
			const video = await schemaOf("generate_video")
			expect(video.image).toBeUndefined()
			expect(video.seconds.description).toContain("At most 5.")
			await run("generate_video", { prompt: "Waves", options: { seed: 7, fps: 24, steps: 3 } })
			expect(asked()[0].json).toEqual({ model: "made-up-video", prompt: "Waves", seed: 7, fps: 24 })
		})

		it("offers OpenAI's fields when the server says nothing", async () => {
			forgetMediaCapabilities()
			await server.close()
			server = await startFakeMediaServer()
			const speech = await schemaOf("generate_speech")
			expect(speech.speed).toBeDefined()
			expect(speech.language).toBeUndefined()
			expect(speech.options).toBeUndefined()
			expect((await schemaOf("generate_video")).image).toBeDefined()
		})
	})

	it("names files after the prompt", () => {
		expect(nameFromPrompt("  Ünïcode café — at noon! ", "x")).toBe("unicode-cafe-at-noon")
		expect(nameFromPrompt("!!!", "image")).toBe("image")
	})

	describe("the agent's choice of model", () => {
		const media = {
			"quick-image": {
				kind: "image",
				endpoint: "images/generations",
				edits: false,
				can: ["generate"],
				good_for: "quick drafts",
				status: { value: "loaded" },
				seconds: { load: 6, run: 3 },
				extra_params: ["seed"],
			},
			"fine-image": {
				kind: "image",
				endpoint: "images/generations",
				edits: true,
				can: ["generate", "edit", "reference"],
				good_for: "text and references",
				status: { value: "unloaded" },
				seconds: { load: 40, run: 25 },
				extra_params: ["steps"],
			},
			"plain-video": { kind: "video", endpoint: "videos", input_reference: false },
		}
		beforeEach(async () => {
			await server.close()
			server = await startFakeMediaServer({ media, models: ["made-up-chat"] })
			settings = { ...ALL_MODELS, imageModel: "", speechModel: "", transcriptionModel: "", videoModel: "" }
		})

		it("lists what the server has now, with what is loaded and the times, as the server says it", async () => {
			const tools = await toolsFor()
			const list = await run("list_media_models", {}, tools)
			expect(list.split("\n")).toEqual(Object.entries(media).map(([id, says]) => `${id}: ${JSON.stringify(says)}`))
			media["fine-image"].status.value = "loaded"
			expect(await run("list_media_models", {}, tools)).toMatch(/fine-image: .*"status":\{"value":"loaded"\}/)
			media["fine-image"].status.value = "unloaded"
		})

		it("sends the model named, with the options asked for, and says which ran", async () => {
			const output = await run("generate_image", { prompt: "A hat", model: "quick-image", options: { seed: 7, steps: 9 } })
			expect(asked()[0].json).toMatchObject({ model: "quick-image", seed: 7, steps: 9 })
			expect(output).toContain("Model: quick-image")
		})

		it("sends none when the agent names none and the user set none, and gives the server's answer as it is", async () => {
			await server.close()
			const said = '"model" is needed; these can: quick-image (loaded), fine-image.'
			server = await startFakeMediaServer({ media, refuseModel: { undefined: said } })
			const tools = await toolsFor()
			await expect(run("generate_image", { prompt: "A hat" }, tools)).rejects.toThrow(said)
			expect(asked()).toHaveLength(1)
			const schema = tools.find((tool) => tool.name === "generate_image")?.inputSchema as Record<string, any>
			expect(schema.required).toEqual(["prompt", "model"])
			expect(Object.keys(schema.properties.options.properties)).toEqual(["seed", "steps"])
		})

		it("uses the model the user set when the agent names none, with what that model takes", async () => {
			settings = { ...settings, imageModel: "fine-image" }
			const tools = await toolsFor()
			const schema = tools.find((tool) => tool.name === "generate_image")?.inputSchema as Record<string, any>
			expect(schema.required).toEqual(["prompt"])
			expect(schema.properties.model.description).toContain("fine-image, which the user set")
			await run("generate_image", { prompt: "A hat", options: { seed: 7, steps: 9 } }, tools)
			expect(asked()[0].json).toMatchObject({ model: "fine-image", steps: 9 })
			expect(asked()[0].json).not.toHaveProperty("seed")
		})

		it("passes on the count and the format as asked, for a model named", async () => {
			await server.close()
			server = await startFakeMediaServer({
				media: {
					...media,
					"quick-image": { ...media["quick-image"], max_n: 1 },
					"plain-speech": {
						endpoint: "audio/speech",
						can: ["speak"],
						response_formats: ["wav"],
						extra_params: [],
					},
				},
			})
			await run("generate_image", { prompt: "Hats", model: "quick-image", n: 6 })
			expect(asked()[0].json).toMatchObject({ n: 6 })
			await run("generate_speech", { text: "Hi", model: "plain-speech", format: "mp3" })
			expect(asked()[1].json).toMatchObject({ response_format: "mp3" })
			// None named, none set: the dialect goes along too, not lost.
			await run("generate_speech", { text: "Hi", dialect: "SAU" })
			expect(asked()[2].json).toMatchObject({ dialect: "SAU" })
			expect(asked()[2].json).not.toHaveProperty("model")
		})

		it("puts no other model in place of one that can't, and gives the server's error as it is", async () => {
			await server.close()
			const said = "quick-image can't edit a picture; fine-image can."
			server = await startFakeMediaServer({ media, refuseModel: { "quick-image": said } })
			fs.writeFileSync(path.join(dir, "hat.png"), FAKE_PNG)
			await expect(run("edit_image", { prompt: "Red", images: ["hat.png"], model: "quick-image" })).rejects.toThrow(said)
			expect(asked()).toHaveLength(1)
		})
	})

	it("ask like edits; transcripts like reads", () => {
		const settingsWith = (editFiles: boolean, readFiles: boolean) =>
			({ actions: { editFiles, readFiles } }) as Parameters<typeof isToolAutoApproved>[1]
		expect(isToolAutoApproved("generate_image", settingsWith(false, true))).toBe(false)
		expect(isToolAutoApproved("generate_video", settingsWith(true, false))).toBe(true)
		expect(isToolAutoApproved("transcribe_audio", settingsWith(false, true))).toBe(true)
	})
})

describe("media tools in the chat", () => {
	it("reads the files a result names", () => {
		const output =
			"Made 2 pictures:\nSaved: C:\\w\\media\\a b-1.png (image/png, 1.2 KB)\nSaved: /w/media/a-2.png (image/png, 70 B)"
		expect(mediaFilesFromOutput(output)).toEqual([
			{ path: "C:\\w\\media\\a b-1.png", mediaType: "image/png", size: "1.2 KB" },
			{ path: "/w/media/a-2.png", mediaType: "image/png", size: "70 B" },
		])
		expect(mediaFilesFromOutput("Transcript of x:\nSaved: nothing")).toEqual([])
	})

	it("makes the row: what was asked, then the files", () => {
		expect(isMediaGenerationTool("generate_video")).toBe(true)
		expect(isMediaGenerationTool("read_media")).toBe(false)
		expect(mediaToolSayTool("generate_image", { prompt: "a cat" })).toEqual({
			tool: "forkMedia",
			mediaTool: "generate_image",
			path: undefined,
			content: "a cat",
		})
		const done = mediaToolSayTool("generate_speech", { text: "hi" }, "Made the speech:\nSaved: /w/hi.mp3 (audio/mpeg, 67 B)")
		expect(done.mediaFiles).toEqual([{ path: "/w/hi.mp3", mediaType: "audio/mpeg", size: "67 B" }])
		const heard = mediaToolSayTool("transcribe_audio", { path: "talk.wav" }, "Transcript of talk.wav:\nhello")
		expect(heard).toMatchObject({ path: "talk.wav", transcript: "Transcript of talk.wav:\nhello" })
		expect(mediaToolSayTool("edit_image", { prompt: "hat", images: ["in.png"] }).path).toBe("in.png")
	})
})
