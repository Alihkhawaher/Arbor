// The sign-ins that remain: ChatGPT (OpenAI Codex), and OpenRouter, Requesty and Hicap, whose key comes back to the
// editor. The SDK's provider store is the in-memory one of the Vitest @cline/core stub, in a made-up data folder.
import fs from "node:fs"
import os from "node:os"
import path from "node:path"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { AuthService } from "./auth-service"
import { getProviderSettingsManager } from "./provider-migration"

const mocks = vi.hoisted(() => ({
	loginOpenAICodex: vi.fn(),
	fetch: vi.fn(),
	codexManager: { saveCredentials: vi.fn(), clearCredentials: vi.fn() },
	stateManager: {
		getApiConfiguration: vi.fn(() => ({ planModeApiProvider: "anthropic", actModeApiProvider: "anthropic" })),
		setApiConfiguration: vi.fn(),
	},
}))

vi.mock("@cline/core", async (importOriginal) => ({
	...(await importOriginal<object>()),
	loginOpenAICodex: mocks.loginOpenAICodex,
}))

vi.mock("@/integrations/openai-codex/oauth", () => ({ openAiCodexOAuthManager: mocks.codexManager }))
vi.mock("@/shared/net", () => ({ fetch: mocks.fetch }))
vi.mock("@/utils/env", () => ({ openExternal: vi.fn() }))
vi.mock("@/hosts/host-provider", () => ({ HostProvider: { window: { showMessage: vi.fn() } } }))
vi.mock("@/core/storage/StateManager", () => ({ StateManager: { get: () => mocks.stateManager } }))
vi.mock("@/shared/services/Logger", () => ({
	Logger: { debug: vi.fn(), error: vi.fn(), log: vi.fn(), warn: vi.fn() },
}))

const ENV_KEYS = ["HOME", "USERPROFILE", "CLINE_DATA_DIR"] as const
const savedEnv = Object.fromEntries(ENV_KEYS.map((key) => [key, process.env[key]]))
let dataDir: string

beforeEach(() => {
	vi.clearAllMocks()
	dataDir = fs.mkdtempSync(path.join(os.tmpdir(), "arbor-auth-service-"))
	for (const key of ENV_KEYS) {
		process.env[key] = dataDir
	}
})

afterEach(() => {
	for (const key of ENV_KEYS) {
		if (savedEnv[key] === undefined) {
			delete process.env[key]
		} else {
			process.env[key] = savedEnv[key]
		}
	}
	fs.rmSync(dataDir, { recursive: true, force: true })
})

const codexCredentials = {
	access: "codex-access",
	refresh: "codex-refresh",
	expires: 1_900_000_000_000,
	email: "user@example.com",
	accountId: "codex-account",
}

describe("AuthService", () => {
	it("saves a Codex sign-in to providers.json and the Codex manager", async () => {
		mocks.loginOpenAICodex.mockResolvedValue(codexCredentials)

		await new AuthService().openAiCodexLogin()

		expect(getProviderSettingsManager().getProviderSettings("openai-codex")).toMatchObject({
			provider: "openai-codex",
			auth: { accessToken: "codex-access", refreshToken: "codex-refresh", accountId: "codex-account" },
		})
		expect(mocks.codexManager.saveCredentials).toHaveBeenCalledWith({
			type: "openai-codex",
			access_token: "codex-access",
			refresh_token: "codex-refresh",
			expires: codexCredentials.expires,
			email: "user@example.com",
			accountId: "codex-account",
		})
	})

	it("clears the Codex credentials from both, keeping the provider's other settings", async () => {
		getProviderSettingsManager().saveProviderSettings({
			provider: "openai-codex",
			model: "gpt-model",
			auth: { accessToken: "codex-access", refreshToken: "codex-refresh" },
		})

		await new AuthService().clearCodexCredentials()

		expect(mocks.codexManager.clearCredentials).toHaveBeenCalledOnce()
		const settings = getProviderSettingsManager().getProviderSettings("openai-codex")
		expect(settings?.model).toBe("gpt-model")
		expect(settings?.auth).toBeUndefined()
	})

	it("exchanges the OpenRouter code for a key and selects OpenRouter", async () => {
		mocks.fetch.mockResolvedValue({ ok: true, json: async () => ({ key: "openrouter-key" }) })

		await new AuthService().handleOpenRouterCallback("the-code")

		expect(JSON.parse(mocks.fetch.mock.calls[0][1].body)).toEqual({ code: "the-code" })
		expect(mocks.stateManager.setApiConfiguration).toHaveBeenCalledWith({
			planModeApiProvider: "openrouter",
			actModeApiProvider: "openrouter",
			openRouterApiKey: "openrouter-key",
		})
	})

	it("changes nothing when OpenRouter refuses the code", async () => {
		mocks.fetch.mockResolvedValue({ ok: false, status: 403 })

		await expect(new AuthService().handleOpenRouterCallback("bad-code")).rejects.toThrow("403")
		expect(mocks.stateManager.setApiConfiguration).not.toHaveBeenCalled()
	})

	it.each([
		["requesty", "requestyApiKey", "handleRequestyCallback"],
		["hicap", "hicapApiKey", "handleHicapCallback"],
	] as const)("stores the %s key and selects the provider", async (provider, keyField, callback) => {
		await new AuthService()[callback]("callback-key")

		expect(mocks.stateManager.setApiConfiguration).toHaveBeenCalledWith({
			planModeApiProvider: provider,
			actModeApiProvider: provider,
			[keyField]: "callback-key",
		})
	})
})
