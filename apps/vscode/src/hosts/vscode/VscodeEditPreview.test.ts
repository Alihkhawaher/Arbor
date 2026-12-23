import { afterEach, describe, expect, it, vi } from "vitest"
import * as vscode from "vscode"
import { CHAT_VIEW_TYPE, EDIT_PREVIEW_URI_SCHEME } from "./fork-chat-column"
import { VscodeEditPreview } from "./VscodeEditPreview"

describe("VscodeEditPreview", () => {
	afterEach(() => {
		vi.restoreAllMocks()
	})

	it("opens edit previews without taking keyboard focus", async () => {
		const executeCommand = vi.spyOn(vscode.commands, "executeCommand").mockResolvedValue(undefined)
		const preview = new VscodeEditPreview()

		await preview.open({
			title: "example.ts: Original ↔ Arbor's Changes (Preview)",
			absolutePath: "/workspace/example.ts",
			displayPath: "example.ts",
			leftContent: "before",
			rightContent: "after",
		})

		expect(executeCommand).toHaveBeenCalledWith(
			"vscode.diff",
			expect.any(vscode.Uri),
			expect.any(vscode.Uri),
			"example.ts: Original ↔ Arbor's Changes (Preview)",
			{ preview: false, preserveFocus: true },
		)

		await preview.close()
	})

	// Fork: a tab per session. A diff must not cover the chat that asks for its approval.
	it.each([
		["the active group when it is empty", { chatInFront: false, fileBeside: true }, {}],
		["the group that shows a file", { chatInFront: true, fileBeside: true, file: true }, { viewColumn: 2 }],
		["a new group when every group shows a chat", { chatInFront: true }, { viewColumn: vscode.ViewColumn.Beside }],
		["the background when the user is in a file", { fileBeside: true, file: true }, { background: true }],
		["the active group over another edit's diff", { fileBeside: true, diff: true }, {}],
	] as Array<
		[string, { chatInFront?: boolean; fileBeside?: boolean; file?: boolean; diff?: boolean }, object]
	>)("opens in %s", async (_where, { chatInFront, fileBeside, file: inFile, diff }, expected) => {
		const executeCommand = vi.spyOn(vscode.commands, "executeCommand").mockResolvedValue(undefined)
		const chat = { activeTab: { input: new vscode.TabInputWebview(`mainThreadWebview-${CHAT_VIEW_TYPE}`) }, viewColumn: 1 }
		const uri = vscode.Uri.file("/workspace/other.ts")
		const preview1 = vscode.Uri.parse(`${EDIT_PREVIEW_URI_SCHEME}:other.ts`)
		const input = inFile ? new vscode.TabInputText(uri) : diff ? new vscode.TabInputTextDiff(preview1, preview1) : undefined
		const file = { activeTab: { input }, viewColumn: 2 }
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
			expect(executeCommand.mock.lastCall?.at(-1)).toEqual({ preview: false, preserveFocus: true, ...expected })
		} finally {
			Object.assign(groups, before)
			await preview.close()
		}
	})
})
