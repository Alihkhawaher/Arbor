import { describe, expect, it, vi } from "vitest"
import { isClineManagedProvider } from "@/shared/utils/cline"
import { ClinePassGoneError } from "./cline-pass-gate"
import { Controller as SdkController } from "./SdkController"
import { createTaskProxy, type TaskProxy } from "./task-proxy"
import { resolveWorkspaceManagerPaths } from "./workspace-root"

vi.mock("@/services/telemetry", () => ({
	telemetryService: {},
}))

const { buildBaseStateMock } = vi.hoisted(() => ({
	buildBaseStateMock: vi.fn(async () => ({ taskHistory: [] })),
}))
vi.mock("@core/controller/state/getStateToPostToWebview", () => ({
	getStateToPostToWebview: buildBaseStateMock,
}))

const { isWorkspaceTrustedMock, trustWorkspaceMock, getWindowWorkspaceRootsMock } = vi.hoisted(() => ({
	isWorkspaceTrustedMock: vi.fn(() => true),
	trustWorkspaceMock: vi.fn(),
	getWindowWorkspaceRootsMock: vi.fn(async () => ["/workspace"]),
}))
vi.mock("@cline/shared/storage", async (importOriginal) => ({
	...(await importOriginal<typeof import("@cline/shared/storage")>()),
	isWorkspaceTrusted: isWorkspaceTrustedMock,
	trustWorkspace: trustWorkspaceMock,
}))
vi.mock("@/core/storage/disk", async (importOriginal) => ({
	...(await importOriginal<typeof import("@/core/storage/disk")>()),
	getWindowWorkspaceRoots: getWindowWorkspaceRootsMock,
}))
const getUntrustedWorkspacePath = SdkController.prototype["getUntrustedWorkspacePath"]

describe("isClineManagedProvider", () => {
	it("treats only the cline provider as Cline's service", () => {
		expect(isClineManagedProvider("cline")).toBe(true)
		expect(isClineManagedProvider("cline-pass")).toBe(false)
		expect(isClineManagedProvider("anthropic")).toBe(false)
		expect(isClineManagedProvider(undefined)).toBe(false)
	})
})

describe("Sessions view (Arbor)", () => {
	it("is told at once when another task, or none, is shown", () => {
		const controller = Object.assign(Object.create(SdkController.prototype), { sessionsChangedListeners: new Set() })
		const changed = vi.fn()
		controller.onSessionsChanged(changed)

		controller.task = { taskId: "task-1" }
		expect(changed).toHaveBeenCalledTimes(1)
		controller.task = { taskId: "task-1" }
		expect(changed).toHaveBeenCalledTimes(1)
		controller.task = { taskId: "task-2" }
		expect(changed).toHaveBeenCalledTimes(2)
		controller.task = undefined
		expect(changed).toHaveBeenCalledTimes(3)
		expect(controller.task).toBeUndefined()
	})
})

describe("deleting a task at work (Arbor)", () => {
	const make = (parkedIn: Record<string, string[]>, going: string[] = [], shows: Record<string, string> = {}) => {
		const released: string[] = []
		const stopped: string[] = []
		const reread: string[] = []
		const controllers = Object.entries(parkedIn).map(([name, ids]) =>
			Object.assign(Object.create(SdkController.prototype), {
				sessionsChangedListeners: new Set(),
				background: {
					stop: async (id: string) => {
						if (ids.includes(id)) {
							stopped.push(`${name}:${id}`)
						}
						return ids.includes(id)
					},
				},
				liveTaskStatuses: () => new Map(ids.map((id) => [id, "running"])),
				task: shows[name] ? { taskId: shows[name] } : undefined,
				taskHistory: {
					idsToDelete: async () => going,
					deleteAllTaskHistory: async () => {
						stopped.push("deleted all")
						return going.length
					},
					deleteTaskFromState: async (id: string) => {
						stopped.push(`deleted:${id}`)
						return []
					},
					invalidateCache: () => reread.push(name),
				},
			}),
		)
		const [main, ...tabs] = controllers
		main.sessionRouter = { controllers: () => tabs, release: async (id: string) => released.push(id) }
		for (const tab of tabs) {
			tab.main = main
		}
		return { main, tabs, stopped, reread, released }
	}

	it("stops it first, also when its own chat just parked it, or another one did", async () => {
		const { tabs, stopped } = make({ main: ["m"], one: ["a"], two: ["b"] })
		for (const id of ["a", "b", "m"]) {
			await tabs[0].deleteTaskFromState(id)
		}
		expect(stopped).toEqual(["one:a", "deleted:a", "two:b", "deleted:b", "main:m", "deleted:m"])
	})

	it("leaves the lists of every tab, and the main one the Sessions view reads", async () => {
		const { tabs, reread } = make({ main: [], one: ["a"], two: [] })
		await tabs[0].deleteTaskFromState("a")
		expect(reread).toEqual(["main", "one", "two"])
	})

	it("delete all stops each task before its record goes, closes a tab that only shows one, and keeps the rest", async () => {
		const { tabs, stopped, reread, released } = make(
			{ main: [], one: ["a"], two: ["kept"], three: [] },
			["a", "read", "elsewhere"],
			{ three: "read" },
		)
		expect(await tabs[0].deleteTasks({ preserveFavorites: true })).toBe(3)
		expect(stopped).toEqual(["one:a", "deleted all"])
		expect(released).toEqual(["a", "read"])
		expect(reread).toEqual(["main", "one", "two", "three"])
	})

	it("a background session gets changed media tools when it is shown again, once", async () => {
		const rebuilt: string[] = []
		const session = { sessionId: "parked" }
		const controller = Object.assign(Object.create(SdkController.prototype), {
			sessionsChangedListeners: new Set(),
			staleMediaTools: new Set(),
			background: { list: () => [{ session }] },
			sessions: { adoptSession: async () => {} },
			sessionConfigChanges: { handleMediaModelsChanged: () => rebuilt.push("x") },
		})
		controller.sessionRouter = { controllers: () => [] }
		controller.mediaModelsChanged()
		expect(rebuilt).toHaveLength(1)
		await controller.adoptParkedSession({ session, waiting: [] })
		await controller.adoptParkedSession({ session, waiting: [] })
		expect(rebuilt).toHaveLength(2)
	})
})

describe("SDK controller state and task startup", () => {
	it("rebuilds the snapshot when the epoch moves while the state is being built", async () => {
		buildBaseStateMock.mockClear()
		const minter = { epoch: 1, nextSeq: () => 1 }
		const controller = {
			stateManager: {
				getGlobalSettingsKey: () => undefined,
				getGlobalStateKey: () => undefined,
				setGlobalState: vi.fn(),
			},
			backgroundCommandRunning: false,
			backgroundCommandTaskId: undefined,
			foregroundCommands: { isRunning: false },
			ensureWorkspaceManager: async () => undefined,
			taskHistory: {
				listHistory: async () => {
					// A conversation boundary (follow-up on an idle session) bumps the
					// epoch while this snapshot's transcript copy is already taken.
					minter.epoch = 2
					return []
				},
			},
			sessions: { getActiveSession: () => undefined },
			turnStateTracker: { get: () => undefined },
			messageTranslatorState: { getMinter: () => minter },
			getUntrustedWorkspacePath,
			getStateToPostToWebview: SdkController.prototype.getStateToPostToWebview,
		}

		const state = await SdkController.prototype.getStateToPostToWebview.call(controller as never)

		expect(buildBaseStateMock).toHaveBeenCalledTimes(2)
		expect(state.epoch).toBe(2)
	})

	it("does not start a task while any open folder is not trusted", async () => {
		getWindowWorkspaceRootsMock.mockResolvedValueOnce(["/first", "/second"])
		isWorkspaceTrustedMock.mockReturnValueOnce(true).mockReturnValueOnce(false)
		const initTask = vi.fn(async () => "task-id")
		const controller = { taskStart: { initTask }, getUntrustedWorkspacePath }

		await expect(SdkController.prototype.initTask.call(controller as never, "start")).resolves.toBeUndefined()
		expect(initTask).not.toHaveBeenCalled()
		expect(isWorkspaceTrustedMock).toHaveBeenLastCalledWith("/second")
	})

	it("only trusts the folder the trust view showed", async () => {
		const controller = { getUntrustedWorkspacePath, postStateToWebview: vi.fn() }
		const trust = (folder: string) => {
			getWindowWorkspaceRootsMock.mockResolvedValueOnce(["/first", "/second"])
			isWorkspaceTrustedMock.mockReturnValueOnce(true).mockReturnValueOnce(false)
			return SdkController.prototype.trustCurrentWorkspace.call(controller as never, folder)
		}

		// A second click sent while the view still showed the first folder.
		await trust("/first")
		expect(trustWorkspaceMock).not.toHaveBeenCalled()

		await trust("/second")
		expect(trustWorkspaceMock).toHaveBeenCalledWith("/second")
	})

	describe("after a missing Cline API key offers to retry a prompt", () => {
		function controllerShowingKeyError(options: { existingTask?: boolean } = {}) {
			const controller = {
				task: undefined as TaskProxy | undefined,
				turnStateTracker: { set: vi.fn(), get: () => ({ phase: "error" }) },
				messageTranslatorState: { clearTurnOutcome: vi.fn() },
				messages: { appendAndEmit: vi.fn() },
				sessions: { getActiveSession: () => undefined },
				postStateToWebview: vi.fn(async () => {}),
				initTask: vi.fn(async () => "task-id"),
				followups: { askResponse: vi.fn(async () => {}) },
				cancelTask: vi.fn(async () => {}),
				askResponse(prompt?: string, images?: string[], files?: string[]) {
					return SdkController.prototype.askResponse.call(controller as never, prompt, images, files)
				},
			}
			const openTask = (taskId: string) => {
				controller.task = createTaskProxy(taskId, controller.askResponse, controller.cancelTask)
				return controller.task
			}
			if (options.existingTask) {
				openTask("existing-task")
			}
			SdkController.prototype["emitClineAuthError"].call(controller as never, "original prompt")
			const errorTask = controller.task
			if (!errorTask) {
				throw new Error("The API key error did not leave a task to answer")
			}
			return { controller, errorTask, openTask }
		}

		it("restarts a new task with the original prompt when Retry is clicked", async () => {
			const { controller, errorTask } = controllerShowingKeyError()
			await errorTask.handleWebviewAskResponse("yesButtonClicked")
			expect(controller.initTask).toHaveBeenCalledWith("original prompt", undefined, undefined)
			expect(controller.followups.askResponse).not.toHaveBeenCalled()
		})

		it("restarts a new task with a revised prompt submitted from the composer", async () => {
			const { controller, errorTask } = controllerShowingKeyError()
			await errorTask.handleWebviewAskResponse("messageResponse", "revised prompt", ["img"])
			expect(controller.initTask).toHaveBeenCalledWith("revised prompt", ["img"], undefined)
			expect(controller.followups.askResponse).not.toHaveBeenCalled()
		})

		it("keeps the original prompt when the revised submission has attachments but no text", async () => {
			const { controller, errorTask } = controllerShowingKeyError()
			await errorTask.handleWebviewAskResponse("messageResponse", "  ", ["img"])
			expect(controller.initTask).toHaveBeenCalledWith("original prompt", ["img"], undefined)
		})

		it("continues an existing conversation with a message submitted from the composer", async () => {
			const { controller, errorTask } = controllerShowingKeyError({ existingTask: true })
			await errorTask.handleWebviewAskResponse("messageResponse", "follow-up")
			expect(controller.initTask).not.toHaveBeenCalled()
			expect(controller.task).toBe(errorTask)
			expect(controller.followups.askResponse).toHaveBeenCalledWith(
				"follow-up",
				undefined,
				undefined,
				"messageResponse",
				"error",
			)

			// The follow-up answered the error, so a later approval continues the conversation.
			await errorTask.handleWebviewAskResponse("yesButtonClicked")
			expect(controller.initTask).not.toHaveBeenCalled()
		})

		it("does not restart the failed prompt from a task opened afterwards", async () => {
			const { controller, openTask } = controllerShowingKeyError()
			const historyTask = openTask("history-task")
			await historyTask.handleWebviewAskResponse("yesButtonClicked", "resume here")
			expect(controller.initTask).not.toHaveBeenCalled()
			expect(controller.followups.askResponse).toHaveBeenCalledWith(
				"resume here",
				undefined,
				undefined,
				"yesButtonClicked",
				"error",
			)
		})
	})

	it("keeps the original attachments when Retry arrives with the webview's empty image list", async () => {
		const initTask = vi.fn(async () => "task-id")
		const controller = {
			task: undefined as TaskProxy | undefined,
			pendingStartRetry: undefined as unknown,
			followups: { askResponse: vi.fn(async () => {}) },
			initTask,
			askResponse(prompt?: string, images?: string[], files?: string[]) {
				return SdkController.prototype.askResponse.call(controller as never, prompt, images, files)
			},
		}
		const errorTask = createTaskProxy("blocked-start", controller.askResponse, vi.fn())
		controller.task = errorTask
		controller.pendingStartRetry = { task: errorTask, prompt: "original prompt", images: ["img"], hasConversation: false }

		// Protobuf decodes the Retry request's omitted repeated images field as an empty array.
		await errorTask.handleWebviewAskResponse("yesButtonClicked", "", [])

		expect(initTask).toHaveBeenCalledWith("original prompt", ["img"], undefined)
		expect(controller.followups.askResponse).not.toHaveBeenCalled()
	})
})

describe("hasWorkspaceCheckpointForMessage", () => {
	const messages = [
		{ ts: 1, type: "say", say: "task", text: "start" },
		{ ts: 2, type: "say", say: "text", text: "done" },
		{ ts: 3, type: "say", say: "user_feedback", text: "continue" },
	]
	const sdkMessages = [
		{ role: "user", content: "start" },
		{ role: "assistant", content: "done" },
		{ role: "user", content: "continue" },
	]

	it("reads the live conversation of the active session", async () => {
		const readLiveMessages = vi.fn().mockResolvedValue(sdkMessages)
		const readMessages = vi.fn().mockResolvedValue([])
		const controller = {
			task: { taskId: "task-a", messageStateHandler: { getClineMessages: () => messages } },
			sessions: {
				getActiveSession: () => ({
					sessionId: "task-a",
					sdkHost: {
						get: async () => ({
							metadata: { checkpoint: { history: [{ ref: "checkpoint-b", createdAt: 1, runCount: 2 }] } },
						}),
						readLiveMessages,
						readMessages,
					},
				}),
			},
		}

		await expect(SdkController.prototype.hasWorkspaceCheckpointForMessage.call(controller as never, 3)).resolves.toBe(true)
		await expect(SdkController.prototype.hasWorkspaceCheckpointForMessage.call(controller as never, 1)).resolves.toBe(false)
		expect(readLiveMessages).toHaveBeenCalledWith("task-a")
		expect(readMessages).not.toHaveBeenCalled()
	})

	it("agrees with editMessageAndRegenerate on which messages exist while the transcript lags", async () => {
		// The persisted transcript is written after Core reports the turn done,
		// so it can still lack the newest user message while its checkpoint exists.
		const readLiveMessages = vi.fn().mockResolvedValue(sdkMessages)
		const readMessages = vi.fn().mockResolvedValue(sdkMessages.slice(0, 2))
		const restore = vi.fn().mockRejectedValue(new Error("stop at restore"))
		// The prototype supplies the private implementation the public method delegates to.
		const controller = Object.assign(Object.create(SdkController.prototype), {
			task: { taskId: "task-a", messageStateHandler: { getClineMessages: () => messages } },
			sessions: {
				trackSessionStart: (operation: () => Promise<unknown>) => operation(),
				getActiveSession: () => ({
					sessionId: "task-a",
					isRunning: false,
					sdkHost: {
						get: async () => ({
							cwd: "C:/work",
							metadata: { checkpoint: { history: [{ ref: "checkpoint-b", createdAt: 1, runCount: 2 }] } },
						}),
						readLiveMessages,
						readMessages,
						restore,
					},
				}),
			},
			taskHistory: { findHistoryItem: async () => undefined },
			getWorkspaceRoot: async () => "C:/work",
			stateManager: { getGlobalSettingsKey: () => "act" },
			sessionConfigBuilder: { build: async () => ({ providerId: "anthropic", apiKey: "key", modelId: "model" }) },
			resolveContextMentions: async (text: string) => text,
		})

		await expect(SdkController.prototype.hasWorkspaceCheckpointForMessage.call(controller as never, 3)).resolves.toBe(true)
		await expect(
			SdkController.prototype.editMessageAndRegenerate.call(controller as never, {
				messageTs: 3,
				text: "continue, edited",
				restoreWorkspace: true,
			}),
		).rejects.toThrow("stop at restore")
		expect(restore).toHaveBeenCalledWith(expect.objectContaining({ sessionId: "task-a", checkpointRunCount: 2 }))
		expect(readMessages).not.toHaveBeenCalled()
	})

	it("runs message edits and checkpoint restores inside a tracked session start", async () => {
		// Both read the mode setting and swap the session outside the rebuild
		// lock, so a mode toggle must be able to wait for them to finish.
		let tracking = false
		const trackedRestores: boolean[] = []
		const restore = vi.fn(async () => {
			trackedRestores.push(tracking)
			throw new Error("stop at restore")
		})
		const restoreActiveSession = vi.fn(async () => {
			trackedRestores.push(tracking)
			return {}
		})
		const controller = Object.assign(Object.create(SdkController.prototype), {
			task: { taskId: "task-a", messageStateHandler: { getClineMessages: () => messages } },
			sessions: {
				trackSessionStart: async (operation: () => Promise<unknown>) => {
					tracking = true
					try {
						return await operation()
					} finally {
						tracking = false
					}
				},
				restoreActiveSession,
				getActiveSession: () => ({
					sessionId: "task-a",
					isRunning: false,
					sdkHost: {
						get: async () => ({
							cwd: "C:/work",
							metadata: { checkpoint: { history: [{ ref: "checkpoint-b", createdAt: 1, runCount: 2 }] } },
						}),
						readLiveMessages: vi.fn().mockResolvedValue(sdkMessages),
						readMessages: vi.fn().mockResolvedValue(sdkMessages),
						restore,
					},
				}),
			},
			taskHistory: { findHistoryItem: async () => undefined },
			getWorkspaceRoot: async () => "C:/work",
			stateManager: { getGlobalSettingsKey: () => "act" },
			sessionConfigBuilder: { build: async () => ({ providerId: "anthropic", apiKey: "key", modelId: "model" }) },
			resolveContextMentions: async (text: string) => text,
			postStateToWebview: async () => undefined,
		})

		await expect(
			SdkController.prototype.editMessageAndRegenerate.call(controller as never, {
				messageTs: 3,
				text: "continue, edited",
				restoreWorkspace: true,
			}),
		).rejects.toThrow("stop at restore")
		await SdkController.prototype.restoreCheckpoint.call(controller as never, {
			checkpointRunCount: 2,
			restoreType: "workspace",
		})

		expect(trackedRestores).toEqual([true, true])
	})

	it("uses and disposes a temporary host for a history task", async () => {
		const tempHost = {
			get: vi.fn().mockResolvedValue({
				metadata: { checkpoint: { history: [{ ref: "checkpoint-a", createdAt: 1, runCount: 1 }] } },
			}),
			readMessages: vi.fn().mockResolvedValue(sdkMessages),
			dispose: vi.fn().mockRejectedValue(new Error("cleanup failed")),
		}
		const controller = {
			task: { taskId: "task-a", messageStateHandler: { getClineMessages: () => messages } },
			sessions: { getActiveSession: () => undefined },
			createSessionHost: vi.fn().mockResolvedValue(tempHost),
		}

		await expect(SdkController.prototype.hasWorkspaceCheckpointForMessage.call(controller as never, 1)).resolves.toBe(true)
		expect(tempHost.get).toHaveBeenCalledWith("task-a")
		expect(tempHost.dispose).toHaveBeenCalledWith("workspaceCheckpointForMessage")
	})

	it("reports no checkpoint when the host cannot be read", async () => {
		const controller = {
			task: { taskId: "task-a", messageStateHandler: { getClineMessages: () => messages } },
			sessions: { getActiveSession: () => undefined },
			createSessionHost: vi.fn().mockRejectedValue(new Error("host unavailable")),
		}

		await expect(SdkController.prototype.hasWorkspaceCheckpointForMessage.call(controller as never, 1)).resolves.toBe(false)
	})

	it("reports no checkpoint for messages that did not start a run", async () => {
		const answerMessages = [
			{ ts: 1, type: "say", say: "task", text: "start" },
			{ ts: 2, type: "ask", ask: "followup", text: "which file?" },
			{ ts: 3, type: "say", say: "user_feedback", text: "src/index.ts" },
		]
		const createSessionHost = vi.fn()
		const controller = {
			task: { taskId: "task-a", messageStateHandler: { getClineMessages: () => answerMessages } },
			sessions: { getActiveSession: () => undefined },
			createSessionHost,
		}

		await expect(SdkController.prototype.hasWorkspaceCheckpointForMessage.call(controller as never, 3)).resolves.toBe(false)
		expect(createSessionHost).not.toHaveBeenCalled()
	})
})

describe("resolveWorkspaceManagerPaths", () => {
	it("returns the host's workspace folder paths, dropping blank entries", () => {
		expect(resolveWorkspaceManagerPaths(["/workspace", "  ", "/other"], "/Users/tester/Desktop")).toEqual([
			"/workspace",
			"/other",
		])
	})

	it("falls back to a single root when no workspace folder is open", () => {
		// Legacy-parity: an empty VS Code window must still yield a usable root
		// so @-mention file search doesn't fail with workspace_unavailable.
		expect(resolveWorkspaceManagerPaths([], "/Users/tester/Desktop")).toEqual(["/Users/tester/Desktop"])
		expect(resolveWorkspaceManagerPaths(undefined, "/Users/tester/Desktop")).toEqual(["/Users/tester/Desktop"])
		expect(resolveWorkspaceManagerPaths(["", "   "], "/Users/tester/Desktop")).toEqual(["/Users/tester/Desktop"])
	})

	it("prefers real workspace folders over the fallback", () => {
		expect(resolveWorkspaceManagerPaths(["/workspace"], "/Users/tester/Desktop")).toEqual(["/workspace"])
	})

	it("returns no roots when the fallback is also unavailable", () => {
		expect(resolveWorkspaceManagerPaths([], undefined)).toEqual([])
		expect(resolveWorkspaceManagerPaths([], "  ")).toEqual([])
	})
})

describe("ClinePass in saved settings", () => {
	it("blocks a checkpoint restore before cancelling the running task", async () => {
		const cancelTask = vi.fn()
		const controller = {
			sessions: { getActiveSession: () => ({ sessionId: "s1", isRunning: true }) },
			task: { taskId: "s1" },
			cancelTask,
			getActiveProviderId: () => "cline-pass",
		}

		await expect(
			SdkController.prototype["performRestoreCheckpoint"].call(controller as never, {
				checkpointRunCount: 1,
				restoreType: "task",
			}),
		).rejects.toBeInstanceOf(ClinePassGoneError)
		expect(cancelTask).not.toHaveBeenCalled()
	})

	it("blocks edit-and-regenerate before the API key check", async () => {
		const emitClineAuthErrorWithTelemetry = vi.fn()
		const readMessages = vi.fn().mockResolvedValue([{ role: "user", content: "old prompt" }])
		const controller = {
			sessions: {
				getActiveSession: () => ({
					sessionId: "s1",
					sdkHost: { readMessages, get: vi.fn().mockResolvedValue(undefined) },
				}),
			},
			task: {
				taskId: "s1",
				messageStateHandler: { getClineMessages: () => [{ ts: 1, type: "say", say: "task", text: "old prompt" }] },
			},
			getWorkspaceRoot: async () => "/workspace",
			taskHistory: { findHistoryItem: async () => undefined },
			stateManager: { getGlobalSettingsKey: () => "act" },
			// No API key: the ClinePass notice comes first, not the request for a Cline API key.
			sessionConfigBuilder: { build: async () => ({ providerId: "cline-pass", modelId: "m", apiKey: "" }) },
			emitClineAuthErrorWithTelemetry,
		}

		const error = await SdkController.prototype["performEditMessageAndRegenerate"]
			.call(controller as never, { messageTs: 1, text: "new prompt" })
			.catch((e: unknown) => e)
		expect(error).toBeInstanceOf(ClinePassGoneError)
		expect(emitClineAuthErrorWithTelemetry).not.toHaveBeenCalled()
	})
})
