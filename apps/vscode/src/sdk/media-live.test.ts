// The media tools against a real server, with a made-up task. Runs only with ARBOR_LIVE_MEDIA_URL (its /v1
// address; ARBOR_LIVE_MEDIA_KEY if it wants a key). What it makes stays in the folder ARBOR_LIVE_MEDIA_OUT. It loads the
// server's media models, so it can take many minutes: never run it against someone's server without asking.
// For a single test (`-t "changes it"`): ARBOR_LIVE_MEDIA_PICTURE and _SOUND, files to use in place of the ones made
// before it, and _MODEL, the model to use.
import * as fs from "node:fs"
import * as path from "node:path"
import type { AgentTool, AgentToolContext } from "@cline/shared"
import { beforeAll, describe, expect, it } from "vitest"
import { mediaFilesFromOutput } from "./media-display"
import { createMediaGenerationTools, type MediaGenerationSettings, serverMediaModels } from "./media-generate-tools"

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
	let picture = process.env.ARBOR_LIVE_MEDIA_PICTURE ?? ""
	let sound = process.env.ARBOR_LIVE_MEDIA_SOUND ?? ""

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
	/** As the agent would: a model the list says can do the job, a loaded one first, else the quickest to load. */
	const choose = async (kind: string, does: (says: Record<string, any>) => boolean = () => true) => {
		const models = (await run("list_media_models", {}))
			.split("\n")
			.map((line) => line.match(/^(\S+): (\{.*\})$/))
			.flatMap((found) => (found ? [{ id: found[1], says: JSON.parse(found[2]) }] : []))
			.filter(({ says }) => String(says.endpoint).includes(kind) && does(says))
		const named = models.find(({ id }) => id === process.env.ARBOR_LIVE_MEDIA_MODEL)
		if (named) return named.id
		const wait = (says: Record<string, any>) => (says.status?.value === "loaded" ? 0 : (says.seconds?.load ?? 1_000))
		models.sort((a, b) => wait(a.says) - wait(b.says))
		if (!models[0]) throw new Error(`the server's list has no model for ${kind}`)
		return models[0].id
	}
	const saved = (output: string) => {
		const [file] = mediaFilesFromOutput(output)
		expect(fs.statSync(file.path).size).toBeGreaterThan(500)
		return file.path
	}

	it("gives the server's error when no model is named", async () => {
		const said = await run("generate_image", { prompt: "A red paper kite" }).catch((error: Error) => error.message)
		console.log("no model named:", said)
		expect(said).toContain("model")
		expect(said).not.toContain("Saved:")
	}, 2_200_000)
	it("makes a picture", async () => {
		const model = await choose("images/generations")
		picture = saved(await run("generate_image", { model, prompt: "A red paper kite over a quiet lake, morning light" }))
	}, 2_200_000)
	it("changes it", async () => {
		const model = await choose("images/", (says) => says.edits !== false)
		saved(await run("edit_image", { model, prompt: "Make the kite blue", images: [picture] }))
	}, 2_200_000)
	it("makes speech", async () => {
		const model = await choose("audio/speech")
		sound = saved(await run("generate_speech", { model, text: SENTENCE }))
	}, 2_200_000)
	it("transcribes it", async () => {
		const model = await choose("audio/transcriptions")
		expect((await run("transcribe_audio", { model, path: sound })).toLowerCase()).toMatch(/kites?\b.*\blake/s)
	}, 2_200_000)
	it("makes a video", async () => {
		const model = await choose("videos")
		saved(await run("generate_video", { model, prompt: "A red paper kite drifts over a quiet lake", seconds: 2 }))
	}, 2_200_000)
})
