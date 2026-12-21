// Fork: choosing the folder a new session works in. What the list offers (no VS Code types here).
import * as path from "node:path"

export interface FolderChoice {
	folder: string
	kind: "window" | "recent"
	current: boolean
}

const MAX_RECENT = 12

const keyOf = (folder: string): string => {
	const full = path.resolve(folder)
	return process.platform === "win32" ? full.toLowerCase() : full
}

export const isSameFolder = (a: string, b: string): boolean => keyOf(a) === keyOf(b)

/** The window's folders, then the folders of recent sessions (newest first), each once. */
export function folderChoices(input: {
	current?: string
	windowFolders: readonly string[]
	/** Folders of the saved sessions, newest first. */
	sessionFolders: readonly (string | undefined)[]
	isUsable: (folder: string) => boolean
}): FolderChoice[] {
	const seen = new Set<string>()
	const choices: FolderChoice[] = []
	const add = (folder: string | undefined, kind: FolderChoice["kind"]) => {
		if (!folder?.trim() || seen.has(keyOf(folder))) {
			return false
		}
		seen.add(keyOf(folder))
		if (kind === "recent" && !input.isUsable(folder)) {
			return false
		}
		choices.push({ folder: path.resolve(folder), kind, current: !!input.current && isSameFolder(folder, input.current) })
		return true
	}
	for (const folder of input.windowFolders) {
		add(folder, "window")
	}
	// The one in use stays in the list, wherever it came from.
	add(input.current, "recent")
	let recent = 0
	for (const folder of input.sessionFolders) {
		if (recent >= MAX_RECENT) {
			break
		}
		if (add(folder, "recent")) {
			recent++
		}
	}
	return choices
}

/** The folders the "@" search looks in: the session's first; only it when it isn't one of the window's. */
export function searchFolders(workingFolder: string | undefined, windowFolders: readonly string[]): string[] {
	if (!workingFolder) {
		return [...windowFolders]
	}
	const others = windowFolders.filter((folder) => !isSameFolder(folder, workingFolder))
	return others.length < windowFolders.length ? [workingFolder, ...others] : [workingFolder]
}
