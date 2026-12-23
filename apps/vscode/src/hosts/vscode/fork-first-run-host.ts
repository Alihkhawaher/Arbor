import os from "node:os"
import path from "node:path"
import { resolveHomeDir } from "@cline/shared/storage"
import * as vscode from "vscode"
import { copyClineFolderOnFirstRun, type FirstRunUi } from "@/sdk/fork-first-run"
import { copyInOwnProcess } from "@/sdk/fork-first-run-process"

const ui: FirstRunUi = {
	progress: async (title, work) =>
		vscode.window.withProgress(
			{ location: vscode.ProgressLocation.Notification, title, cancellable: true },
			async (progress, token) => {
				const cancel = new AbortController()
				token.onCancellationRequested(() => cancel.abort())
				let shown = 0
				return await work((percent, text) => {
					progress.report({ increment: Math.max(0, percent - shown), message: text })
					shown = Math.max(shown, percent)
				}, cancel.signal)
			},
		),
	ask: async (message, detail, ...buttons) => vscode.window.showErrorMessage(message, { modal: true, detail }, ...buttons),
	tell: (message) => void vscode.window.showInformationMessage(message),
}

/** The extension and the SDK can find different home folders when HOME is set; both get their data. */
export function setUpArborFolder(extensionPath: string): Promise<void> {
	const script = path.join(extensionPath, "dist", "fork-first-run.js")
	return copyClineFolderOnFirstRun([os.homedir(), resolveHomeDir()], ui, (request) => copyInOwnProcess(script, request))
}
