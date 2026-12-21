// Fork: a tab per session. Where a diff opens so it doesn't cover the chat that asks for its approval.
import * as vscode from "vscode"
import { ExtensionRegistryInfo } from "@/registry"

/** The view type of a session's tab. */
export const CHAT_VIEW_TYPE = `${ExtensionRegistryInfo.prefix}.chat`
/** The view type of the Settings tab. */
export const SETTINGS_VIEW_TYPE = `${ExtensionRegistryInfo.prefix}.settings`

/**
 * The editor group to open a file in: undefined (the active one) unless a chat is in front there; then a group
 * that shows no chat, else a new one beside it.
 */
export function columnBesideChat(): vscode.ViewColumn | undefined {
	// VS Code puts its own prefix before a webview tab's view type.
	const isChat = (group: vscode.TabGroup) => {
		const input = group.activeTab?.input
		return input instanceof vscode.TabInputWebview && input.viewType.endsWith(CHAT_VIEW_TYPE)
	}
	if (!isChat(vscode.window.tabGroups.activeTabGroup)) {
		return undefined
	}
	return vscode.window.tabGroups.all.find((group) => !isChat(group))?.viewColumn ?? vscode.ViewColumn.Beside
}
