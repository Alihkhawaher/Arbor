import { afterEach, describe, expect, it, vi } from "vitest"
import * as vscode from "vscode"
import { CHAT_VIEW_TYPE } from "./fork-chat-column"
import { VscodeEditPreview } from "./VscodeEditPreview"

describe("VscodeEditPreview", () => {
	afterEach(() => {
		vi.restoreAllMocks()
	})

	it("opens edit previews without taking keyboard focus", async () => {
		const executeCommand = vi.spyOn(vscode.commands, "executeCommand").mockResolvedValue(undefined)
		const preview = new VscodeEditPreview()

		await preview.open({
			title: "example.ts: Original ↔ Cline's Changes (Preview)",
			absolutePath: "/workspace/example.ts",
			displayPath: "example.ts",
			leftContent: "before",
			rightContent: "after",
		})

		expect(executeCommand).toHaveBeenCalledWith(
			"vscode.diff",
			expect.any(vscode.Uri),
			expect.any(vscode.Uri),
			"example.ts: Original ↔ Cline's Changes (Preview)",
			{ preview: false, preserveFocus: true },
		)

		await preview.close()
	})

	// Fork: a tab per session. A diff must not cover the chat that asks for its approval.
	it.each([
		["the active group when no chat is in front", { chatInFront: false, fileBeside: true }, undefined],
		["the group that shows a file", { chatInFront: true, fileBeside: true }, 2],
		["a new group when every group shows a chat", { chatInFront: true, fileBeside: false }, vscode.ViewColumn.Beside],
	])("opens in %s", async (_where, { chatInFront, fileBeside }, expected) => {
		const executeCommand = vi.spyOn(vscode.commands, "executeCommand").mockResolvedValue(undefined)
		const chat = { activeTab: { input: new vscode.TabInputWebview(`mainThreadWebview-${CHAT_VIEW_TYPE}`) }, viewColumn: 1 }
		const file = { activeTab: { input: undefined }, viewColumn: 2 }
		const groups = vscode.window.tabGroups as unknown as { all: unknown[]; activeTabGroup: unknown }
		const before = { ...groups }
		groups.all = fileBeside ? [chat, file] : [chat]
		groups.activeTabGroup = chatInFront ? chat : file
		const preview = new VscodeEditPreview()
		try {
			await preview.open({
				title: "t",
				absolutePath: "/workspace/example.ts",
				displayPath: "example.ts",
				leftContent: "before",
				rightContent: "after",
			})
			expect(executeCommand.mock.lastCall?.at(-1)).toMatchObject({ preserveFocus: true, viewColumn: expected })
		} finally {
			Object.assign(groups, before)
			await preview.close()
		}
	})
})
