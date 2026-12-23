// Fork: the Omni Server provider: its own address and key beside OpenAI Compatible's, its chat models for the picker,
// and the media tools on its server. Everything runs against made-up servers on this computer.
import * as fs from "node:fs"
import * as os from "node:os"
import * as path from "node:path"
import * as LlmsModels from "@cline/llms"
import type { AgentTool, AgentToolContext } from "@cline/shared"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { buildSessionConfig } from "./cline-session-factory"
import { type FakeMediaServer, type FakeMediaServerOptions, startFakeMediaServer } from "./fork-media-fake-server.test-util"
import {
	createMediaGenerationTools,
	forgetMediaCapabilities,
	type MediaGenerationSettings,
	mediaEndpointFor,
	serverMediaModels,
	withStoredProviderSettings,
} from "./fork-media-generate-tools"
import { createProviderCatalog } from "./model-catalog/catalog"
import type { ProviderModelsResult } from "./model-catalog/contracts"
import { parseProviderId } from "./model-catalog/provider-id"
import { createProviderConfigStore } from "./model-catalog/store"

const mocks = vi.hoisted(() => ({
	/** The tab's own settings (each tab has its provider and model). */
	tab: {} as Record<string, unknown>,
	settings: undefined as unknown,
}))

vi.mock("@/core/storage/StateManager", () => {
	const manager = {
		getApiConfiguration: () => ({ ...mocks.tab }),
		getGlobalSettingsKey: (key: string) => (key === "useAutoCondense" ? false : mocks.tab[key]),
		setGlobalState: (key: string, value: unknown) => {
			mocks.tab[key] = value
		},
		setGlobalStateBatch: (values: Record<string, unknown>) => Object.assign(mocks.tab, values),
		setSecret: (key: string, value: unknown) => {
			mocks.tab[key] = value
		},
	}
	return { StateManager: { get: () => manager } }
})
vi.mock("@/services/logging/distinctId", () => ({ getDistinctId: () => "made-up" }))
vi.mock("./provider-migration", () => ({ getProviderSettingsManager: () => mocks.settings }))
// The engine's own reading of the list, not the stub's.
vi.mock("@cline/core", async (importOriginal) => {
	const core = await importOriginal<Record<string, unknown>>()
	return { ...core, resolveProviderConfig: core.resolveProviderConfigFromSource }
})

const CHAT = "gate/made-up-chat"
const OMNI: FakeMediaServerOptions = {
	key: "omni-key",
	models: [CHAT, "gate/plain"],
	entries: {
		[CHAT]: { context_length: 48_000, architecture: { input_modalities: ["text", "image"] } },
	},
	media: {
		"gate/pictures": { endpoint: "images/generations" },
		"gate/speech": { endpoint: "audio/speech" },
	},
}
const NO_MEDIA_SETTINGS: MediaGenerationSettings = {
	imageModel: "",
	imageEditModel: "",
	speechModel: "",
	speechVoice: "",
	transcriptionModel: "",
	videoModel: "",
	outputFolder: "media",
	baseUrl: "",
}

const omni = parseProviderId("omni")
const compatible = parseProviderId("openai-compatible")

describe("the Omni Server provider", () => {
	let dir: string
	let server: FakeMediaServer
	const previous = { data: process.env.CLINE_DATA_DIR, settings: process.env.CLINE_GLOBAL_SETTINGS_PATH }

	/** Opens the saved provider settings, as a window does when it starts. */
	const open = async () => {
		const { ProviderSettingsManager } = await import("../../node_modules/@cline/core/dist/index.js")
		mocks.settings = new ProviderSettingsManager({ filePath: path.join(dir, "settings", "providers.json") })
	}
	const listed = (result: ProviderModelsResult) => (result.ok ? [...result.models.keys()] : result.error.message)

	beforeEach(async () => {
		dir = fs.mkdtempSync(path.join(os.tmpdir(), "arbor-omni-"))
		process.env.CLINE_DATA_DIR = dir
		process.env.CLINE_GLOBAL_SETTINGS_PATH = path.join(dir, "global-settings.json")
		LlmsModels.resetRegistry()
		forgetMediaCapabilities()
		mocks.tab = { actModeApiProvider: "omni", planModeApiProvider: "omni" }
		await open()
		server = await startFakeMediaServer(OMNI)
	})
	afterEach(async () => {
		await server.close()
		process.env.CLINE_DATA_DIR = previous.data
		process.env.CLINE_GLOBAL_SETTINGS_PATH = previous.settings
		fs.rmSync(dir, { recursive: true, force: true })
	})

	describe("its model list", () => {
		it("has the chat models, by their ids as listed, and no media models", async () => {
			const store = createProviderConfigStore()
			store.write(omni, { baseUrl: server.baseUrl, apiKey: "omni-key" })
			const result = await createProviderCatalog(store).resolveModels(omni)
			expect(listed(result)).toEqual([CHAT, "gate/plain"])
			if (!result.ok) throw new Error("no list")
			expect(result.models.get(CHAT)).toMatchObject({ contextWindow: 48_000, supportsImages: true })
			// The list says nothing of this one: the usual defaults.
			expect(result.models.get("gate/plain")).toMatchObject({ contextWindow: 128_000, supportsImages: true })
		})

		it("reads a server that gives no media fields", async () => {
			await server.close()
			server = await startFakeMediaServer({ models: ["one", "two"] })
			const store = createProviderConfigStore()
			store.write(omni, { baseUrl: server.baseUrl })
			expect(listed(await createProviderCatalog(store).resolveModels(omni))).toEqual(["one", "two"])
		})

		it("says plainly that the server is off, or refuses the key", async () => {
			const store = createProviderConfigStore()
			const catalog = createProviderCatalog(store)
			store.write(omni, { baseUrl: server.baseUrl })
			expect(listed(await catalog.resolveModels(omni))).toMatch(/asks for an API key/)
			store.write(omni, { apiKey: "wrong-key" })
			const refused = listed(await catalog.resolveModels(omni))
			expect(refused).toMatch(/refused the API key/)
			expect(refused).not.toContain("wrong-key")

			const gone = await startFakeMediaServer()
			await gone.close()
			store.write(omni, { baseUrl: gone.baseUrl })
			expect(listed(await catalog.resolveModels(omni))).toMatch(/No answer from .*Is the server running/)
		})
	})

	describe("a session", () => {
		it("has its own address and key, beside one on OpenAI Compatible at another, after a reload too", async () => {
			const gateway = "http://127.0.0.1:9/v1"
			const store = createProviderConfigStore()
			store.write(omni, { baseUrl: server.baseUrl, apiKey: "omni-key" })
			store.write(compatible, { baseUrl: gateway, apiKey: "gateway-key" })
			const omniTab = { actModeApiProvider: "omni", actModeApiModelId: CHAT }
			const gatewayTab = { ...mocks.tab, actModeApiProvider: "openai", actModeOpenAiModelId: "gate/other" }

			for (const reloaded of [false, true]) {
				if (reloaded) await open()
				mocks.tab = { ...omniTab }
				expect(await buildSessionConfig({ cwd: dir })).toMatchObject({
					providerId: "omni",
					modelId: CHAT,
					baseUrl: server.baseUrl,
					apiKey: "omni-key",
					providerConfig: { providerId: "omni", baseUrl: server.baseUrl, apiKey: "omni-key" },
				})
				mocks.tab = { ...gatewayTab }
				expect(await buildSessionConfig({ cwd: dir })).toMatchObject({
					providerId: "openai-compatible",
					modelId: "gate/other",
					baseUrl: gateway,
					apiKey: "gateway-key",
				})
			}
		})

		it("takes the context size from the list, unless the user set another", async () => {
			const store = createProviderConfigStore()
			store.write(omni, { baseUrl: server.baseUrl, apiKey: "omni-key" })
			mocks.tab.actModeApiModelId = CHAT
			const known = async () =>
				(await buildSessionConfig({ cwd: dir })).knownModels?.[mocks.tab.actModeApiModelId as string]
			const fromList = await known()
			expect(fromList).toMatchObject({ contextWindow: 48_000, modalities: { input: ["text", "image"] } })
			expect(fromList?.capabilities).toEqual(expect.arrayContaining(["tools", "images"]))

			store.commitSelection(omni, "act", {
				providerId: omni,
				modelId: CHAT,
				overrides: { contextWindow: 16_000, supportsVision: false },
			})
			expect(await known()).toMatchObject({ contextWindow: 16_000, modalities: { input: ["text"] } })

			// Nothing is said of this one, so nothing is made up.
			mocks.tab.actModeApiModelId = "gate/plain"
			expect(await known()).toBeUndefined()
		})

		it("shows the list's context size in the chat, with the user's own values over it", async () => {
			const { resolveModelInfo } = await import("../core/controller/models/resolveModelInfo")
			const store = createProviderConfigStore()
			const catalog = createProviderCatalog(store)
			store.write(omni, { baseUrl: server.baseUrl, apiKey: "omni-key" })
			mocks.tab.actModeApiModelId = CHAT
			const shown = async () => {
				const controller = { getProviderConfigStore: () => store, getProviderCatalog: () => catalog }
				return (await resolveModelInfo(controller as never, { providerId: "omni", modelId: CHAT } as never)).modelInfo
			}
			expect(await shown()).toMatchObject({ contextWindow: 48_000, supportsImages: true })
			store.commitSelection(omni, "act", { providerId: omni, modelId: CHAT, overrides: { supportsVision: false } })
			expect(await shown()).toMatchObject({ contextWindow: 48_000, supportsImages: false })
		})

		it("starts when the server is off, and is at the default address when none is set", async () => {
			mocks.tab.actModeApiModelId = CHAT
			await server.close()
			createProviderConfigStore().write(omni, { baseUrl: server.baseUrl })
			expect(await buildSessionConfig({ cwd: dir })).toMatchObject({ modelId: CHAT, baseUrl: server.baseUrl })
			server = await startFakeMediaServer(OMNI)
		})

		it("keeps the model its tab chose when another tab chooses another", () => {
			const store = createProviderConfigStore()
			const first = mocks.tab
			store.commitSelection(omni, "act", { providerId: omni, modelId: CHAT })
			mocks.tab = { ...first }
			store.commitSelection(omni, "act", { providerId: omni, modelId: "gate/plain" })
			expect(store.readSelection(omni, "act")?.modelId).toBe("gate/plain")
			mocks.tab = first
			expect(store.readSelection(omni, "act")?.modelId).toBe(CHAT)
		})
	})

	describe("its address without /v1", () => {
		const context = { agentId: "a", iteration: 1 } as AgentToolContext
		for (const end of ["", "/"]) {
			it(`works for the list, the chat and the media${end ? ", with a slash at its end" : ""}`, async () => {
				const typed = `${new URL(server.baseUrl).origin}${end}`
				const store = createProviderConfigStore()
				store.write(omni, { baseUrl: typed, apiKey: "omni-key" })
				mocks.tab.actModeApiModelId = CHAT
				expect(listed(await createProviderCatalog(store).resolveModels(omni))).toEqual([CHAT, "gate/plain"])

				const { providerId, baseUrl, apiKey, providerConfig } = await buildSessionConfig({ cwd: dir })
				expect([baseUrl, providerConfig?.baseUrl]).toEqual([server.baseUrl, server.baseUrl])
				// The made-up server has no chat; the path it was asked for is what counts.
				const chat = LlmsModels.createHandler({ ...providerConfig, providerId, modelId: CHAT, apiKey } as never)
				await (async () => {
					for await (const _ of chat.createMessage("", [{ role: "user", content: "Hi" }])) {
					}
				})().catch(() => {})

				const stored = { baseUrl: typed, apiKey: "omni-key" }
				// The session's own address, one as it was typed, and the saved settings' alone.
				for (const from of [baseUrl, typed, undefined]) {
					const tools = await createMediaGenerationTools({
						session: withStoredProviderSettings({ providerId, baseUrl: from, cwd: dir }, stored),
						getSettings: () => NO_MEDIA_SETTINGS,
						getWorkspaceRoot: async () => dir,
					})
					const draw = tools.find((tool) => tool.name === "generate_image")
					await draw?.execute({ prompt: "A made-up hat", model: "gate/pictures" } as never, context)
				}
				const paths = server.requests.map((request) => request.path)
				expect(new Set(paths)).toEqual(new Set(["/v1/models", "/v1/chat/completions", "/v1/images/generations"]))
				expect(paths.filter((path) => path === "/v1/images/generations")).toHaveLength(3)
			})
		}

		it("is left as it is when it has a path of its own", async () => {
			mocks.tab.actModeApiModelId = CHAT
			createProviderConfigStore().write(omni, { baseUrl: "http://127.0.0.1:9/gate/api" })
			expect((await buildSessionConfig({ cwd: dir })).baseUrl).toBe("http://127.0.0.1:9/gate/api")
			const at = (providerId: string, baseUrl: string) =>
				mediaEndpointFor({ providerId, baseUrl, cwd: dir }, NO_MEDIA_SETTINGS)?.baseUrl
			expect(at("omni", "http://127.0.0.1:9/gate/api")).toBe("http://127.0.0.1:9/gate/api")
			expect(at("openai-compatible", "http://127.0.0.1:9")).toBe("http://127.0.0.1:9")
		})
	})

	describe("its media tools", () => {
		const context = { agentId: "a", iteration: 1 } as AgentToolContext
		const mediaSession = async () => {
			const { providerId, baseUrl, apiKey } = await buildSessionConfig({ cwd: dir })
			return withStoredProviderSettings({ providerId, baseUrl, apiKey, cwd: dir }, undefined)
		}
		const toolsWith = async (settings: MediaGenerationSettings) =>
			createMediaGenerationTools({
				session: await mediaSession(),
				getSettings: () => settings,
				getWorkspaceRoot: async () => dir,
			})
		const draw = (tools: AgentTool[], input: object) =>
			tools.find((tool) => tool.name === "generate_image")?.execute(input as never, context)
		beforeEach(() => {
			createProviderConfigStore().write(omni, { baseUrl: server.baseUrl, apiKey: "omni-key" })
			mocks.tab.actModeApiModelId = CHAT
		})

		const REFUSED = "made-up refusal: name one of gate/pictures"
		const asked = () =>
			server.requests
				.filter((r) => r.path === "/v1/images/generations")
				.map((r) => ({ auth: r.auth, model: r.json?.model }))
		const again = async (options: FakeMediaServerOptions) => {
			await server.close()
			server = await startFakeMediaServer({ ...OMNI, ...options })
			createProviderConfigStore().write(omni, { baseUrl: server.baseUrl })
		}

		it("use its address and key, for the jobs its list has models for", async () => {
			const tools = await toolsWith(NO_MEDIA_SETTINGS)
			expect(tools.map((tool) => tool.name)).toEqual([
				"list_media_models",
				"generate_image",
				"edit_image",
				"generate_speech",
			])
			await draw(tools, { prompt: "A made-up hat", model: "gate/pictures" })
			expect(asked()).toEqual([{ auth: "Bearer omni-key", model: "gate/pictures" }])
		})

		it("fill in no model of its own when the agent names none: its error comes back", async () => {
			await again({ refuseModel: { undefined: REFUSED } })
			const tools = await toolsWith(NO_MEDIA_SETTINGS)
			const schema = tools.find((tool) => tool.name === "generate_image")?.inputSchema as { required?: string[] }
			expect(schema.required).toContain("model")
			await expect(draw(tools, { prompt: "A made-up hat" })).rejects.toThrow(REFUSED)
			expect(asked()).toEqual([{ auth: "Bearer omni-key", model: undefined }])
		})

		it("send a model set by hand that its list doesn't have as it is, and no other after its error", async () => {
			await again({ refuseModel: { "elsewhere-pictures": REFUSED } })
			const settings = { ...NO_MEDIA_SETTINGS, imageModel: "elsewhere-pictures" }
			const tools = await toolsWith(settings)
			await expect(draw(tools, { prompt: "A made-up hat" })).rejects.toThrow(REFUSED)
			// The model the agent names comes before it.
			await draw(tools, { prompt: "A made-up hat", model: "gate/pictures" })
			expect(asked().map((request) => request.model)).toEqual(["elsewhere-pictures", "gate/pictures"])
			expect(await serverMediaModels(await mediaSession(), settings)).toEqual({ speechModel: "gate/speech" })
		})
	})
})
