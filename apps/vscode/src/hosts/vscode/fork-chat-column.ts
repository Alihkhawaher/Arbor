// Fork: a tab per session. Where a diff opens so it doesn't cover the chat that asks for its approval.
import * as vscode from "vscode"
import { ExtensionRegistryInfo } from "@/registry"

/** The view type of a session's tab. */
export const CHAT_VIEW_TYPE = `${ExtensionRegistryInfo.prefix}.chat`
/** The view type of the Settings tab. */
export const SETTINGS_VIEW_TYPE = `${ExtensionRegistryInfo.prefix}.settings`

/** The scheme of the diffs shown for an edit (VscodeEditPreview.ts). */
export const EDIT_PREVIEW_URI_SCHEME = "cline-edit-preview"

/**
 * Where an edit's diff opens. From a chat: in a group that shows no chat, else in a new one beside it. When the user
 * is in a file (or another page) instead: as a tab behind it, as a diff on top would swallow what they type.
 */
export function placeForDiff(): { viewColumn?: vscode.ViewColumn; background?: boolean } {
	// VS Code puts its own prefix before a webview tab's view type.
	const isChat = (group: vscode.TabGroup) => {
		const input = group.activeTab?.input
		return input instanceof vscode.TabInputWebview && input.viewType.endsWith(CHAT_VIEW_TYPE)
	}
	const active = vscode.window.tabGroups.activeTabGroup
	if (!isChat(active)) {
		const inFront = active?.activeTab?.input
		const isDiff = inFront instanceof vscode.TabInputTextDiff && inFront.modified.scheme === EDIT_PREVIEW_URI_SCHEME
		return inFront && !isDiff ? { background: true } : {}
	}
	const beside = vscode.window.tabGroups.all.find((group) => !isChat(group))
	return { viewColumn: beside?.viewColumn ?? vscode.ViewColumn.Beside }
}
