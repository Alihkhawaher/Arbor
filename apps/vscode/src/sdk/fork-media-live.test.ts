// Fork: the media tools against a real server, with a made-up task. Runs only with ARBOR_LIVE_MEDIA_URL (its /v1
// address; ARBOR_LIVE_MEDIA_KEY if it wants a key). What it makes stays in the folder ARBOR_LIVE_MEDIA_OUT. It loads the
// server's media models, so it can take many minutes: never run it against someone's server without asking.
import * as fs from "node:fs"
import * as path from "node:path"
import type { AgentTool, AgentToolContext } from "@cline/shared"
import { beforeAll, describe, expect, it } from "vitest"
import { mediaFilesFromOutput } from "./fork-media-display"
import { createMediaGenerationTools, type MediaGenerationSettings, serverMediaModels } from "./fork-media-generate-tools"

const url = process.env.ARBOR_LIVE_MEDIA_URL ?? ""
const out = path.resolve(process.env.ARBOR_LIVE_MEDIA_OUT ?? "live-media")
const SENTENCE = "Seven red kites fly over the quiet lake."
const settings: MediaGenerationSettings = {
	imageModel: "",
	imageEditModel: "",
	speechModel: "",
	speechVoice: "",
	transcriptionModel: "",
	videoModel: "",
	outputFolder: ".",
	baseUrl: "",
}

describe.skipIf(!url)("media tools on a live server", () => {
	const session = { providerId: "openai", baseUrl: url, apiKey: process.env.ARBOR_LIVE_MEDIA_KEY, cwd: out }
	let tools: AgentTool[]
	let picture = ""
	let sound = ""

	beforeAll(async () => {
		fs.mkdirSync(out, { recursive: true })
		console.log("found:", JSON.stringify(await serverMediaModels(session, settings)))
		tools = await createMediaGenerationTools({ session, getSettings: () => settings, getWorkspaceRoot: async () => out })
		console.log("offered:", tools.map((tool) => tool.name).join(", "))
	}, 30_000)

	const run = async (name: string, input: unknown) => {
		const tool = tools.find((t) => t.name === name)
		if (!tool) throw new Error(`${name} isn't offered: the server's list names no model for it`)
		const started = Date.now()
		const answer = (await tool.execute(input as never, { agentId: "a", iteration: 1 } as AgentToolContext)) as string
		console.log(`${name} (${((Date.now() - started) / 1000).toFixed(1)} s): ${answer}`)
		return answer
	}
	const saved = (output: string) => {
		const [file] = mediaFilesFromOutput(output)
		expect(fs.statSync(file.path).size).toBeGreaterThan(500)
		return file.path
	}

	it("makes a picture", async () => {
		picture = saved(await run("generate_image", { prompt: "A red paper kite over a quiet lake, morning light" }))
	}, 700_000)
	it("changes it", async () => {
		saved(await run("edit_image", { prompt: "Make the kite blue", images: [picture] }))
	}, 700_000)
	it("makes speech", async () => {
		sound = saved(await run("generate_speech", { text: SENTENCE }))
	}, 700_000)
	it("transcribes it", async () => {
		expect((await run("transcribe_audio", { path: sound })).toLowerCase()).toMatch(/kites?\b.*\blake/s)
	}, 700_000)
	it("makes a video", async () => {
		saved(await run("generate_video", { prompt: "A red paper kite drifts over a quiet lake", seconds: 2 }))
	}, 2_200_000)
})
