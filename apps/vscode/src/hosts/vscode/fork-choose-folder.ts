// Fork: the list that asks for a new session's working folder.
import * as fs from "node:fs/promises"
import * as path from "node:path"
import { isWorkspaceTrusted, resolveClineDataDir, resolveClineDir, trustWorkspace } from "@cline/shared/storage"
import * as vscode from "vscode"
import type { Controller } from "@/core/controller"
import { HookDiscoveryCache } from "@/core/hooks/HookDiscoveryCache"
import { type FolderChoice, folderChoices } from "@/sdk/fork-working-folder"

type Item = vscode.QuickPickItem & { folder?: string; browse?: boolean }

/** How long a folder may take to answer: one on a drive that is gone can take very long. */
const ANSWER_MS = 1_000
/** How many of the last folders are looked at. */
const MAX_LOOKED_AT = 40

function isInside(root: string, folder: string): boolean {
	const relative = path.relative(root, folder)
	return !relative.startsWith("..") && !path.isAbsolute(relative)
}

/** Those that are still there, without Cline's own (the chat workspace, worktrees). */
async function usableFolders(folders: readonly (string | undefined)[]): Promise<Set<string>> {
	const own = [resolveClineDir(), resolveClineDataDir()]
	const distinct = [...new Set(folders)]
		.filter((folder): folder is string => !!folder?.trim() && !own.some((root) => isInside(root, folder)))
		.slice(0, MAX_LOOKED_AT)
	const usable = new Set<string>()
	const look = async (folder: string) => {
		const stats = await fs.stat(folder).catch(() => undefined)
		if (stats?.isDirectory()) {
			usable.add(folder)
		}
	}
	let timer: ReturnType<typeof setTimeout> | undefined
	const late = new Promise<void>((resolve) => {
		timer = setTimeout(resolve, ANSWER_MS)
	})
	await Promise.race([Promise.all(distinct.map(look)), late])
	clearTimeout(timer)
	return usable
}

function itemsFor(choices: FolderChoice[]): Item[] {
	const item = (choice: FolderChoice): Item => ({
		label: `$(folder) ${path.basename(choice.folder) || choice.folder}`,
		description: choice.current ? "in use" : undefined,
		detail: choice.folder,
		folder: choice.folder,
	})
	const group = (label: string, kind: FolderChoice["kind"]): Item[] => {
		const items = choices.filter((choice) => choice.kind === kind).map(item)
		return items.length > 0 ? [{ label, kind: vscode.QuickPickItemKind.Separator }, ...items] : []
	}
	return [
		{ label: "$(folder-opened) Browse…", browse: true, alwaysShow: true },
		...group("This window", "window"),
		...group("Recent sessions", "recent"),
	]
}

async function pickFolder(controller: Controller): Promise<string | undefined> {
	const windowFolders = (vscode.workspace.workspaceFolders ?? []).map((folder) => folder.uri.fsPath)
	const current = controller.chosenFolder ?? windowFolders[0]
	const items = controller.listTasks().then(async (tasks) => {
		const sessionFolders = tasks.map((task) => task.cwd)
		const usable = await usableFolders([current, ...sessionFolders])
		return itemsFor(folderChoices({ current, windowFolders, sessionFolders, isUsable: (folder) => usable.has(folder) }))
	})
	const picked = await vscode.window.showQuickPick<Item>(items, {
		title: "Working folder of this session",
		placeHolder: "Where the session reads, edits and runs commands",
		matchOnDetail: true,
	})
	if (!picked?.browse) {
		return picked?.folder
	}
	const chosen = await vscode.window.showOpenDialog({
		title: "Working folder of this session",
		openLabel: "Work here",
		canSelectFiles: false,
		canSelectFolders: true,
		canSelectMany: false,
		defaultUri: current ? vscode.Uri.file(current) : undefined,
	})
	return chosen?.[0]?.fsPath
}

/** Asks for the folder and gives it to the session, which must not have started. */
export async function chooseWorkingFolder(controller: Controller): Promise<void> {
	if (controller.task) {
		return
	}
	const folder = await pickFolder(controller)
	if (!folder) {
		return
	}
	// As for the window's own folder: what it carries is loaded without asking again.
	if (!isWorkspaceTrusted(folder)) {
		const answer = await vscode.window.showWarningMessage(
			`Do you trust the files in "${folder}"?`,
			{
				modal: true,
				detail: "Arbor loads rules, skills, hooks and plugins from this folder, and can read, edit and run its files.",
			},
			"Trust and work here",
		)
		if (answer !== "Trust and work here") {
			return
		}
		trustWorkspace(folder)
		HookDiscoveryCache.getInstance().invalidateAll()
	}
	if (controller.task) {
		void vscode.window.showInformationMessage("Arbor: the session has already started, so it keeps its folder.")
		return
	}
	await controller.setWorkingFolder(folder)
}
