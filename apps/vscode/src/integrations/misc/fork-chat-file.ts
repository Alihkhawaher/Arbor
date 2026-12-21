// Fork: the file that a name in the chat means, and the line it points at (file.ts:12, file.ts#L12).
import * as fs from "node:fs"
import * as os from "node:os"
import * as path from "node:path"
import { getWorkspacePath } from "@utils/path"
import { HostProvider } from "@/hosts/host-provider"
import { findChatFile } from "./open-file"

const LINE = /(?::(\d+)(?:[-:]\d+)?|#L(\d+)(?:-L?\d+)?)$/

export interface ChatFile {
	path: string
	/** One-based. */
	line?: number
	exists: boolean
}

const isFile = (file: string): boolean => {
	try {
		return fs.statSync(file).isFile()
	} catch {
		return false
	}
}

/** A path on another computer. Looking at one signs in there, so text in a chat must not cause it. */
export const isNetworkPath = (value: string): boolean => /^[\\/]{2}/.test(value)

/** Where a name in the chat is: `roots.chat` (the session's folder) first. Undefined without any folder. */
export function findNamedFile(
	value: string,
	roots: { chat?: string; workspace?: string; workspaceFolders?: readonly string[] },
): ChatFile | undefined {
	const base = roots.workspace || roots.chat
	if (!value || !base) {
		return undefined
	}
	const find = (name: string) => {
		const full = /^~[\\/]/.test(name) ? path.join(os.homedir(), name.slice(2)) : name
		return findChatFile(full, roots.chat, path.resolve(base, full), roots.workspaceFolders ?? [])
	}
	const asWritten = find(value)
	const line = value.match(LINE)
	// A file may really be called that, so the line is only taken off when there is none.
	if (!line || isFile(asWritten)) {
		return { path: asWritten, exists: isFile(asWritten) }
	}
	const file = find(value.slice(0, line.index))
	return { path: file, line: Number(line[1] ?? line[2]) || undefined, exists: isFile(file) }
}

export async function locateChatFile(chatRoot: string | undefined, value: string): Promise<ChatFile | undefined> {
	const workspace = await getWorkspacePath().catch(() => undefined)
	let workspaceFolders: string[] = []
	try {
		workspaceFolders = (await HostProvider.workspace.getWorkspacePaths({})).paths
	} catch {
		// Only the other folders are missed.
	}
	return findNamedFile(value, { chat: chatRoot, workspace, workspaceFolders })
}
