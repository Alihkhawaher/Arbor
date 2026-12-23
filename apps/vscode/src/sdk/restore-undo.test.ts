import { beforeEach, describe, expect, it, vi } from "vitest"

const core = vi.hoisted(() => ({ readWorktreeRestoreUndo: vi.fn(), undoWorktreeRestore: vi.fn() }))
vi.mock("@cline/core", () => core)
const showMessage = vi.hoisted(() => vi.fn())
vi.mock("@/hosts/host-provider", () => ({ HostProvider: { window: { showMessage } } }))

import { offerRestoreUndo, undoLastRestore } from "./restore-undo"

const worktree = { cwd: "/made/up", head: "a", snapshot: "b" }
const messages = () => showMessage.mock.calls.map(([request]) => request.message as string)

describe("the undo of a restore", () => {
	beforeEach(() => {
		vi.clearAllMocks()
		core.readWorktreeRestoreUndo.mockResolvedValue(worktree)
		core.undoWorktreeRestore.mockResolvedValue(undefined)
		showMessage.mockResolvedValue({})
	})

	it("puts files and chat back when the user asks for it, once", async () => {
		showMessage.mockResolvedValueOnce({ selectedOption: "Undo" })
		const openChatBefore = vi.fn(async () => undefined)
		await offerRestoreUndo({ files: { cwd: "/made/up" }, openChatBefore, isWorking: () => false })

		expect(messages()).toEqual(["Arbor: the chat and files are back as before that message."])
		expect(core.undoWorktreeRestore).toHaveBeenCalledWith(worktree)
		expect(openChatBefore).toHaveBeenCalledTimes(1)

		await undoLastRestore()
		expect(core.undoWorktreeRestore).toHaveBeenCalledTimes(1)
		expect(messages()[1]).toContain("no restore to undo")
	})

	it("can be undone later by the command, but not while the session works", async () => {
		let working = true
		const openChatBefore = vi.fn(async () => undefined)
		await offerRestoreUndo({ openChatBefore, isWorking: () => working })
		expect(core.readWorktreeRestoreUndo).not.toHaveBeenCalled()

		await undoLastRestore()
		expect(openChatBefore).not.toHaveBeenCalled()
		expect(messages()[1]).toContain("Stop it first")

		working = false
		await undoLastRestore()
		expect(openChatBefore).toHaveBeenCalledTimes(1)
		expect(core.undoWorktreeRestore).not.toHaveBeenCalled()
	})

	it("says why it can't be undone, and leaves the chat", async () => {
		core.undoWorktreeRestore.mockRejectedValueOnce(new Error("the branch has moved since"))
		const openChatBefore = vi.fn(async () => undefined)
		await offerRestoreUndo({ files: { cwd: "/made/up" }, openChatBefore, isWorking: () => false })
		await undoLastRestore()

		expect(openChatBefore).not.toHaveBeenCalled()
		expect(messages()[1]).toBe("Arbor: the branch has moved since")
	})
})
