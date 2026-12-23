// Settings saved by an earlier version, which signed in to Cline and had ClinePass: a task start says what to do, and
// nothing the user saved is thrown away. Real StateManager, session config and task start; the SDK's provider store is
// the in-memory one of the Vitest @cline/core stub. Everything is read from and written to a made-up folder.
import fs from "node:fs"
import os from "node:os"
import path from "node:path"
import type { ClineMessage } from "@shared/ExtensionMessage"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { StateManager } from "@/core/storage/StateManager"
import { createStorageContext } from "@/shared/storage/storage-context"
import { CLINE_API_KEY_NEEDED_MESSAGE, CLINE_PASS_GONE_MESSAGE } from "@/shared/utils/cline"
import { buildSessionConfig, buildStartSessionInput, createHistoryItemFromSession } from "./cline-session-factory"
import { getProviderSettingsManager } from "./provider-migration"
import { Controller as SdkController } from "./SdkController"
import { SdkTaskStartCoordinator, type SdkTaskStartCoordinatorOptions } from "./sdk-task-start-coordinator"
import type { TaskProxy } from "./task-proxy"

vi.mock("@/services/telemetry", () => ({
	telemetryService: new Proxy({}, { get: () => vi.fn() }),
}))

// The editor's side: only asked for its name and the open folders.
vi.mock("@/hosts/host-provider", () => ({
	HostProvider: {
		env: { getHostVersion: async () => ({ platform: "Editor", version: "1.0.0" }) },
		workspace: { getWorkspacePaths: async () => ({ paths: [] }) },
		window: { showMessage: vi.fn() },
	},
}))

vi.mock("@/shared/services/Logger", () => ({
	Logger: { debug: vi.fn(), error: vi.fn(), info: vi.fn(), log: vi.fn(), warn: vi.fn() },
}))

const ENV_KEYS = ["HOME", "USERPROFILE", "CLINE_DIR", "CLINE_DATA_DIR", "CLINE_GLOBAL_SETTINGS_PATH"] as const
const savedEnv = Object.fromEntries(ENV_KEYS.map((key) => [key, process.env[key]]))

let home: string
let dataDir: string

beforeEach(() => {
	home = fs.mkdtempSync(path.join(os.tmpdir(), "arbor-old-state-"))
	dataDir = path.join(home, "data")
	process.env.HOME = home
	process.env.USERPROFILE = home
	process.env.CLINE_DIR = home
	process.env.CLINE_DATA_DIR = dataDir
	process.env.CLINE_GLOBAL_SETTINGS_PATH = path.join(dataDir, "settings", "global-settings.json")
})

afterEach(() => {
	;(StateManager as unknown as { instance: StateManager | null }).instance = null
	for (const key of ENV_KEYS) {
		if (savedEnv[key] === undefined) {
			delete process.env[key]
		} else {
			process.env[key] = savedEnv[key]
		}
	}
	fs.rmSync(home, { recursive: true, force: true })
})

/** Writes the files an earlier version left, then loads them as a fresh start does. */
async function loadSavedState(globalState: Record<string, unknown>, secrets: Record<string, string>): Promise<StateManager> {
	fs.mkdirSync(dataDir, { recursive: true })
	fs.writeFileSync(path.join(dataDir, "globalState.json"), JSON.stringify(globalState))
	fs.writeFileSync(path.join(dataDir, "secrets.json"), JSON.stringify(secrets))
	return StateManager.initialize(createStorageContext({ clineDir: home, workspacePath: home }))
}

function readSaved(file: "globalState.json" | "secrets.json"): Record<string, unknown> {
	return JSON.parse(fs.readFileSync(path.join(dataDir, file), "utf8"))
}

/** The task start of the controller, with its real session config and its real "API key needed" chat rows. */
function makeTaskStart(stateManager: StateManager) {
	const chat: ClineMessage[] = []
	const messages = {
		appendAndEmit: vi.fn((rows: ClineMessage[]) => {
			chat.push(...rows)
		}),
		emitSessionEvents: vi.fn(),
		finalizeMessagesForSave: vi.fn(),
	}
	const controller = {
		task: undefined as TaskProxy | undefined,
		turnStateTracker: { set: vi.fn() },
		sessions: { getActiveSession: () => undefined },
		messages,
		postStateToWebview: vi.fn(async () => {}),
		getActiveProviderId: () => stateManager.getApiConfiguration().actModeApiProvider,
		captureProviderFailure: vi.fn(),
		emitClineAuthError: SdkController.prototype["emitClineAuthError"],
	}
	const startNewSession = vi.fn(async (input: { config: { sessionId?: string } }) => ({
		startResult: { sessionId: input.config.sessionId },
		sdkHost: {},
	}))
	const coordinator = new SdkTaskStartCoordinator({
		stateManager,
		sessions: {
			startNewSession,
			fireAndForgetSend: vi.fn(),
			trackSessionStart: (operation: () => Promise<unknown>) => operation(),
			setRunning: vi.fn(),
			getActiveSession: () => undefined,
			endActiveSession: vi.fn(),
		},
		messages,
		taskHistory: { updateTaskHistory: vi.fn(async () => []), updateTaskHistoryItem: vi.fn(), findHistoryItem: vi.fn() },
		sessionConfigBuilder: {
			build: (input: Parameters<typeof buildSessionConfig>[0]) => buildSessionConfig({ ...input, stateManager }),
		},
		buildStartSessionInput,
		createHistoryItemFromSession,
		clearTask: vi.fn(async () => {}),
		setTask: (task: TaskProxy) => {
			controller.task = task
		},
		onAskResponse: vi.fn(async () => {}),
		onCancelTask: vi.fn(async () => {}),
		getWorkspaceRoot: async () => home,
		createTempSessionHost: vi.fn(),
		loadInitialMessages: vi.fn(),
		resolveContextMentions: async (text: string) => text,
		isClineManagedProviderActive: () => stateManager.getApiConfiguration().actModeApiProvider === "cline",
		emitClineAuthError: (task?: string) =>
			SdkController.prototype["emitClineAuthErrorWithTelemetry"].call(controller as never, task),
		onStartBlocked: vi.fn(),
		captureProviderApiError: vi.fn(),
		postStateToWebview: controller.postStateToWebview,
	} as unknown as SdkTaskStartCoordinatorOptions)

	return { coordinator, chat, startNewSession }
}

describe("state saved by an earlier version", () => {
	it("says ClinePass is gone, and keeps the saved provider and token", async () => {
		const stateManager = await loadSavedState(
			{ mode: "act", planModeApiProvider: "cline-pass", actModeApiProvider: "cline-pass" },
			{ clineApiKey: "workos:old" },
		)
		const { coordinator, chat, startNewSession } = makeTaskStart(stateManager)

		await expect(coordinator.initTask("do something")).resolves.toBeUndefined()

		expect(chat).toContainEqual(expect.objectContaining({ say: "error", text: CLINE_PASS_GONE_MESSAGE }))
		expect(startNewSession).not.toHaveBeenCalled()

		await stateManager.flushPendingState()
		expect(readSaved("globalState.json")).toMatchObject({
			planModeApiProvider: "cline-pass",
			actModeApiProvider: "cline-pass",
		})
		expect(readSaved("secrets.json")).toMatchObject({ clineApiKey: "workos:old" })
	})

	it("asks for an API key when only an old sign-in token is saved, and uses the key once there is one", async () => {
		const stateManager = await loadSavedState(
			{ mode: "act", planModeApiProvider: "cline", actModeApiProvider: "cline" },
			{ clineApiKey: "workos:old" },
		)
		getProviderSettingsManager().saveProviderSettings({
			provider: "cline",
			auth: { accessToken: "workos:old", refreshToken: "old-refresh" },
		})

		const config = await buildSessionConfig({ cwd: home, stateManager })
		expect(config.providerId).toBe("cline")
		expect(config.apiKey).toBeFalsy()

		const { coordinator, chat, startNewSession } = makeTaskStart(stateManager)
		await expect(coordinator.initTask("do something")).resolves.toBeUndefined()

		expect(startNewSession).not.toHaveBeenCalled()
		const failedRequest = chat.find((message) => message.ask === "api_req_failed")
		expect(JSON.parse(failedRequest?.text ?? "{}").message).toBe(CLINE_API_KEY_NEEDED_MESSAGE)

		await stateManager.flushPendingState()
		expect(readSaved("secrets.json")).toMatchObject({ clineApiKey: "workos:old" })
		expect(getProviderSettingsManager().getProviderSettings("cline")?.auth).toMatchObject({ accessToken: "workos:old" })

		stateManager.setSecret("clineApiKey", "plain-api-key")
		expect((await buildSessionConfig({ cwd: home, stateManager })).apiKey).toBe("plain-api-key")
		await coordinator.initTask("again")
		expect(startNewSession).toHaveBeenCalledWith(
			expect.objectContaining({ config: expect.objectContaining({ providerId: "cline", apiKey: "plain-api-key" }) }),
		)
	})

	it("takes the default provider and does not crash when nothing is saved", async () => {
		// The session config's own default, for a configuration that names no provider, is Cline.
		const stateManager = await loadSavedState({}, {})
		const config = await buildSessionConfig({
			cwd: home,
			stateManager: { getApiConfiguration: () => ({}), getGlobalSettingsKey: () => undefined } as unknown as StateManager,
		})
		expect(config.providerId).toBe("cline")
		expect(config.apiKey).toBeFalsy()

		// StateManager fills in a provider of its own (shared/api.ts DEFAULT_API_PROVIDER) for a state without one, so
		// a start from nothing runs on that one and does not ask for a Cline key.
		expect(stateManager.getApiConfiguration().actModeApiProvider).toBe("openrouter")
		const { coordinator, chat, startNewSession } = makeTaskStart(stateManager)
		await coordinator.initTask("do something")

		expect(startNewSession).toHaveBeenCalledWith(
			expect.objectContaining({ config: expect.objectContaining({ providerId: "openrouter" }) }),
		)
		expect(chat).not.toContainEqual(expect.objectContaining({ ask: "api_req_failed" }))
	})
})
