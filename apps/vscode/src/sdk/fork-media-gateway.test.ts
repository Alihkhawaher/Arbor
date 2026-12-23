// Fork: the media tools through a gateway that puts a prefix before each model's name. Runs only with
// ARBOR_TEST_GATEWAY, a command that starts one in front of the made-up media server on the port added to it, prints
// "PORT <n>" and stops when its input closes.
import { type ChildProcess, spawn } from "node:child_process"
import * as fs from "node:fs"
import * as os from "node:os"
import * as path from "node:path"
import type { AgentToolContext } from "@cline/shared"
import { afterAll, beforeAll, describe, expect, it } from "vitest"
import { mediaFilesFromOutput } from "./fork-media-display"
import { type FakeMediaServer, startFakeMediaServer } from "./fork-media-fake-server.test-util"
import {
	createMediaGenerationTools,
	forgetMediaCapabilities,
	type MediaGenerationSettings,
	serverMediaModels,
} from "./fork-media-generate-tools"

const COMMAND = process.env.ARBOR_TEST_GATEWAY

/** Nothing is set: each model is named from the list, as the agent does. */
const settings: MediaGenerationSettings = {
	imageModel: "",
	imageEditModel: "",
	speechModel: "",
	speechVoice: "",
	transcriptionModel: "",
	videoModel: "",
	outputFolder: "media",
	baseUrl: "",
}

describe.skipIf(!COMMAND)("media tools through a gateway", () => {
	for (const streaming of [false, true]) {
		describe(streaming ? "streamed" : "plain", () => {
			let dir: string
			let server: FakeMediaServer
			let gateway: ChildProcess
			let baseUrl: string

			beforeAll(async () => {
				forgetMediaCapabilities()
				dir = fs.mkdtempSync(path.join(os.tmpdir(), "arbor-media-gateway-"))
				server = await startFakeMediaServer({
					streaming,
					videoPolls: 2,
					models: ["made-up-chat"],
					media: {
						"made-up-image": { endpoint: "images/generations", edits: true, streaming },
						"made-up-speech": { endpoint: "audio/speech", voices: ["one"], default_voice: "one", streaming },
						"made-up-stt": { endpoint: "audio/transcriptions", streaming },
						"made-up-video": { endpoint: "videos", streaming },
					},
				})
				gateway = spawn(`${COMMAND} ${new URL(server.baseUrl).port}`, { shell: true, stdio: ["pipe", "pipe", "inherit"] })
				const port = await new Promise<string>((resolve, reject) => {
					let text = ""
					gateway.stdout?.on("data", (chunk) => {
						text += chunk
						const found = text.match(/PORT (\d+)/)
						if (found) resolve(found[1])
					})
					gateway.on("exit", (code) => reject(new Error(`the gateway stopped (${code}): ${text}`)))
				})
				baseUrl = `http://127.0.0.1:${port}/v1`
			}, 30_000)
			afterAll(async () => {
				gateway?.stdin?.end()
				await server?.close()
				fs.rmSync(dir, { recursive: true, force: true })
			}, 30_000)

			it("finds each model in the list, and every tool works", async () => {
				const session = { providerId: "openai", baseUrl, apiKey: "made-up-key", cwd: dir }
				const found = await serverMediaModels(session, settings)
				expect(found).toMatchObject({
					imageModel: expect.stringMatching(/:made-up-image$/),
					speechModel: expect.stringMatching(/:made-up-speech$/),
					transcriptionModel: expect.stringMatching(/:made-up-stt$/),
					videoModel: expect.stringMatching(/:made-up-video$/),
				})
				const tools = await createMediaGenerationTools({
					session,
					getSettings: () => settings,
					getWorkspaceRoot: async () => dir,
					videoPollMs: 5,
				})
				const run = async (name: string, input: unknown) => {
					const tool = tools.find((t) => t.name === name)
					if (!tool) throw new Error(`no ${name}`)
					return (await tool.execute(input as never, { agentId: "a", iteration: 1 } as AgentToolContext)) as string
				}
				const saved = (output: string) => {
					const [file] = mediaFilesFromOutput(output)
					expect(fs.statSync(file.path).size).toBeGreaterThan(0)
					return file.path
				}
				const picture = saved(await run("generate_image", { model: found.imageModel, prompt: "A made-up kite" }))
				saved(await run("edit_image", { model: found.imageEditModel, prompt: "Make it red", images: [picture] }))
				const sound = saved(await run("generate_speech", { model: found.speechModel, text: "Hello" }))
				expect(await run("transcribe_audio", { model: found.transcriptionModel, path: sound })).toContain(
					"made-up transcript",
				)
				saved(await run("generate_video", { model: found.videoModel, prompt: "Waves" }))

				const asked = server.requests.map((r) => [r.path, r.json?.model ?? r.fields?.model])
				// The server is asked for its own names, without the gateway's prefix.
				for (const [route, model] of [
					["/v1/images/generations", "made-up-image"],
					["/v1/images/edits", "made-up-image"],
					["/v1/audio/speech", "made-up-speech"],
					["/v1/audio/transcriptions", "made-up-stt"],
					["/v1/videos", "made-up-video"],
				]) {
					expect(asked).toContainEqual([route, model])
				}
			}, 30_000)
		})
	}
})
