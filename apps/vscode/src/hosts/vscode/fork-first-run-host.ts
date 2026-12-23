import os from "node:os"
import { resolveHomeDir } from "@cline/shared/storage"
import * as vscode from "vscode"
import { copyClineFolderOnFirstRun, type FirstRunUi } from "@/sdk/fork-first-run"

const ui: FirstRunUi = {
	progress: async (title, work) =>
		vscode.window.withProgress({ location: vscode.ProgressLocation.Notification, title }, (progress) => {
			let shown = 0
			return work((percent) => {
				if (percent - shown >= 1) {
					progress.report({ increment: percent - shown, message: `${Math.floor(percent)}%` })
					shown = percent
				}
			})
		}),
	ask: async (message, detail, ...buttons) => vscode.window.showErrorMessage(message, { modal: true, detail }, ...buttons),
	tell: (message) => void vscode.window.showInformationMessage(message),
}

/** The extension and the SDK can find different home folders when HOME is set; both get their data. */
export function setUpArborFolder(): Promise<void> {
	return copyClineFolderOnFirstRun([os.homedir(), resolveHomeDir()], ui)
}
