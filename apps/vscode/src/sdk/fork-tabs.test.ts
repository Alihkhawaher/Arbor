// Fork: a tab per session. What one tab must not see or change of another.
import * as fs from "node:fs"
import * as os from "node:os"
import * as path from "node:path"
import { closeStreamsOf, handleGrpcRequest, waitForStream } from "@core/controller/grpc-handler"
import { hasStateSubscribers, sendStateUpdate } from "@core/controller/state/subscribeToState"
import { sendPartialMessageEvent } from "@core/controller/ui/subscribeToPartialMessage"
import { sendSettingsButtonClickedEvent } from "@core/controller/ui/subscribeToSettingsButtonClicked"
import { StateManager } from "@core/storage/StateManager"
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest"
import { createStorageContext } from "@/shared/storage/storage-context"
import type { Controller } from "./SdkController"

vi.mock("@/services/logging/distinctId", () => ({ initializeDistinctId: async () => {} }))
vi.mock("@/services/telemetry", () => ({ telemetryService: { captureGrpcResponseSize: vi.fn() } }))

/** A tab's page: what its controller's streams were sent. */
async function openPage(name: string) {
	const controller = { name, getStateToPostToWebview: async () => ({ from: name }) } as unknown as Controller
	const received: string[] = []
	const listen = (service: string, method: string) =>
		handleGrpcRequest(
			controller,
			async (message) => {
				received.push(`${method}: ${JSON.stringify(message.grpc_response?.message)}`)
				return true
			},
			{ service, method, message: {}, request_id: `${name}-${method}`, is_streaming: true },
		)
	await listen("cline.StateService", "subscribeToState")
	await listen("cline.UiService", "subscribeToPartialMessage")
	await listen("cline.UiService", "subscribeToSettingsButtonClicked")
	received.length = 0
	return { controller, received, listen }
}

describe("events of one tab", () => {
	it("reach only that tab's page", async () => {
		const a = await openPage("a")
		const b = await openPage("b")

		await sendStateUpdate({ task: "made-up" } as never, a.controller)
		await sendPartialMessageEvent({ text: "made-up" } as never, a.controller)
		await sendSettingsButtonClickedEvent(a.controller)

		expect(a.received).toHaveLength(3)
		expect(b.received).toEqual([])
		closeStreamsOf(a.controller)
		closeStreamsOf(b.controller)
	})

	it("stop when the tab is closed, so a session without a tab builds no state", async () => {
		const { controller, received } = await openPage("closed")
		expect(hasStateSubscribers(controller)).toBe(true)
		closeStreamsOf(controller)
		expect(hasStateSubscribers(controller)).toBe(false)
		await sendStateUpdate({} as never, controller)
		expect(received).toEqual([])
	})

	it("can be waited for while the page loads", async () => {
		const { controller, listen } = await openPage("loading")
		expect(await waitForStream(controller, "subscribeToState")).toBe(true)
		expect(await waitForStream(controller, "subscribeToAddToInput", 20)).toBe(false)
		const waiting = waitForStream(controller, "subscribeToAddToInput", 5_000)
		await listen("cline.UiService", "subscribeToAddToInput")
		expect(await waiting).toBe(true)
		closeStreamsOf(controller)
	})
})

describe("settings of one tab", () => {
	let dir: string
	let shared: StateManager

	beforeAll(async () => {
		dir = fs.mkdtempSync(path.join(os.tmpdir(), "arbor-tabs-"))
		shared = await StateManager.initialize(createStorageContext({ clineDir: dir, workspacePath: dir }))
	})

	afterAll(async () => {
		await shared.flushPendingState()
		fs.rmSync(dir, { recursive: true, force: true })
	})

	const approving = (editFiles: boolean) => {
		const settings = structuredClone(shared.getGlobalSettingsKey("autoApprovalSettings"))
		return { ...settings, actions: { ...settings.actions, editFiles } }
	}

	it("keeps auto-approve and the mode to itself; a new tab starts with what was chosen last", () => {
		shared.setGlobalState("autoApprovalSettings", approving(false))
		shared.setGlobalState("mode", "act")
		const a = shared.forTab()
		const b = shared.forTab()

		a.setGlobalState("autoApprovalSettings", approving(true))
		a.setTaskSettings("task-a", "autoApprovalSettings", approving(true))
		a.setGlobalState("mode", "plan")

		expect(a.getGlobalSettingsKey("autoApprovalSettings").actions.editFiles).toBe(true)
		expect(a.getGlobalSettingsKey("mode")).toBe("plan")
		expect(b.getGlobalSettingsKey("autoApprovalSettings").actions.editFiles).toBe(false)
		expect(b.getGlobalSettingsKey("mode")).toBe("act")
		expect(shared.forTab().getGlobalSettingsKey("mode")).toBe("plan")
	})

	it("shares every other setting, and tells when one changed", () => {
		const changed = vi.fn()
		const a = shared.forTab(changed)
		const b = shared.forTab()
		a.setGlobalState("preferredLanguage", "Arabic")
		expect(b.getGlobalSettingsKey("preferredLanguage")).toBe("Arabic")
		expect(changed).toHaveBeenCalledTimes(1)
	})

	it("doesn't lose the tab's own choice when its task is cleared", async () => {
		const a = shared.forTab()
		a.setGlobalState("mode", "plan")
		a.setTaskSettings("task-b", "mode", "plan")
		shared.setGlobalState("mode", "act")
		await a.clearTaskSettings()
		expect(a.getGlobalSettingsKey("mode")).toBe("plan")
	})

	it("keeps the provider and model to the session's tab; a new tab starts with the shared ones", () => {
		shared.setGlobalStateBatch({ actModeApiProvider: "anthropic", actModeApiModelId: "made-up-claude" })
		const changed = vi.fn()
		const a = shared.forTab(changed)
		const b = shared.forTab()

		a.setGlobalStateBatch({ actModeApiProvider: "openrouter", actModeOpenRouterModelId: "made-up/router-model" })

		expect(a.getApiConfiguration().actModeApiProvider).toBe("openrouter")
		expect(a.getApiConfiguration().actModeOpenRouterModelId).toBe("made-up/router-model")
		expect(b.getApiConfiguration().actModeApiProvider).toBe("anthropic")
		expect(b.getGlobalSettingsKey("actModeApiProvider")).toBe("anthropic")
		expect(shared.getApiConfiguration().actModeApiProvider).toBe("anthropic")
		expect(shared.forTab().getApiConfiguration().actModeApiProvider).toBe("anthropic")
		expect(a.modelSelection()).toMatchObject({ actModeApiProvider: "openrouter" })
		// Nothing shared changed, so the other tabs aren't redrawn.
		expect(changed).not.toHaveBeenCalled()
		// A shared setting changed with it still is.
		a.setGlobalStateBatch({ actModeApiProvider: "openrouter", openAiBaseUrl: "http://made-up.invalid/v1" })
		expect(changed).toHaveBeenCalledTimes(1)
		expect(b.getApiConfiguration().openAiBaseUrl).toBe("http://made-up.invalid/v1")
	})

	it("keeps a provider set the way the settings page sets it (setApiConfiguration) to its tab", () => {
		shared.setGlobalStateBatch({ actModeApiProvider: "openai" })
		const a = shared.forTab()
		const b = shared.forTab()
		const settings = shared.forTab(undefined, () => false)
		a.setApiConfiguration({ actModeApiProvider: "anthropic" })
		expect(a.getApiConfiguration().actModeApiProvider).toBe("anthropic")
		expect(b.getApiConfiguration().actModeApiProvider).toBe("openai")
		settings.setApiConfiguration({ actModeApiProvider: "gemini" })
		expect(shared.getApiConfiguration().actModeApiProvider).toBe("gemini")
		expect(a.getApiConfiguration().actModeApiProvider).toBe("anthropic")
		expect(b.getApiConfiguration().actModeApiProvider).toBe("openai")
	})

	it("gives a tab the model a session was saved with", () => {
		shared.setGlobalStateBatch({ actModeApiProvider: "anthropic" })
		const a = shared.forTab()
		a.setModelSelection({ actModeApiProvider: "lmstudio", actModeLmStudioModelId: "made-up-local" })
		expect(a.getApiConfiguration().actModeApiProvider).toBe("lmstudio")
		expect(a.getApiConfiguration().actModeLmStudioModelId).toBe("made-up-local")
		expect(shared.getApiConfiguration().actModeApiProvider).toBe("anthropic")
	})

	it("shows and changes the shared model where the tab has none of its own (the Settings tab)", () => {
		const settings = shared.forTab(undefined, () => false)
		const chat = shared.forTab()
		settings.setGlobalStateBatch({ actModeApiProvider: "gemini" })
		expect(shared.getApiConfiguration().actModeApiProvider).toBe("gemini")
		expect(settings.getApiConfiguration().actModeApiProvider).toBe("gemini")
		expect(settings.modelSelection()).toEqual({})
		expect(chat.getApiConfiguration().actModeApiProvider).not.toBe("gemini")
	})

	it("answers StateManager.get() with the tab whose request runs, also after an await", async () => {
		const a = shared.forTab()
		a.setGlobalStateBatch({ actModeApiProvider: "openrouter" })
		shared.setGlobalStateBatch({ actModeApiProvider: "anthropic" })
		const seen = await StateManager.runIn(a, async () => {
			await new Promise((resolve) => setTimeout(resolve, 5))
			const inside = StateManager.get()
			inside.setGlobalStateBatch({ actModeOpenRouterModelId: "made-up/picked-in-tab" })
			// A tab asked for inside a tab's request is still made from the shared settings.
			const fresh = StateManager.get().forTab()
			return { provider: inside.getApiConfiguration().actModeApiProvider, fresh: fresh.getGlobalSettingsKey("mode") }
		})
		expect(seen.provider).toBe("openrouter")
		expect(seen.fresh).toBeDefined()
		expect(a.getApiConfiguration().actModeOpenRouterModelId).toBe("made-up/picked-in-tab")
		expect(StateManager.get()).toBe(shared)
	})

	it("saves what a tab changed", async () => {
		const a = shared.forTab()
		a.setGlobalState("preferredLanguage", "French")
		await a.flushPendingState()
		const saved = fs
			.readdirSync(dir, { recursive: true, encoding: "utf8" })
			.filter((file) => file.endsWith("globalState.json"))
			.map((file) => fs.readFileSync(path.join(dir, file), "utf8"))
			.join("")
		expect(saved).toContain("French")
	})
})
