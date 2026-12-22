// Fork: Arbor's example (the extension's `example` folder): a made-up shop with bugs, copied into Arbor's storage as
// the project "Arbor example", with two recorded tasks to open (example/tasks). Run, a session there uses the
// browser pane, starts a reviewer session that messages it back, and asks a connector. The walkthrough "Try Arbor's
// example" is opened once, on a fresh install.
import * as fs from "node:fs"
import * as path from "node:path"
import { isWorkspaceTrusted, trustWorkspace } from "@cline/shared/storage"
import * as vscode from "vscode"
import { HostProvider } from "@/hosts/host-provider"
import { ExtensionRegistryInfo } from "@/registry"
import { seedExampleTasks } from "@/sdk/fork-example-tasks"
import { projects } from "@/sdk/fork-projects"
import { subtaskLinks } from "@/sdk/fork-subtasks"
import { Logger } from "@/shared/services/Logger"
import type { ChatTabs } from "./fork-chat-tabs"

export const EXAMPLE_PROJECT = "Arbor example"
const WALKTHROUGH = "ArborExample"

export const EXAMPLE_PROMPT = [
	"This is Arbor's example: a made-up hat shop in shop/ (see README.md). Show me what Arbor can do, step by step:",
	"1. Open shop/index.html in the browser pane (browser_open with its full path). Add a hat to the cart and read what goes wrong. Fix shop/app.js, reload, and add two hats until the cart shows the right count and total, with no errors.",
	"2. Start a second session with start_session to review your fix with fresh eyes. Call list_models first: if another provider or model is set up, give the reviewer that one, else yours. Tell it which file you changed and why, and to send its verdict back to you with send_to_session. Then end your turn and wait for its message.",
	"3. When the verdict comes, ask the quick-checks connector for the time now (connectors_find, then connectors_read), and tell me in a few lines: what was broken, what you changed, what the reviewer said and on which model, and the time.",
].join("\n")

function exampleFolder(): string {
	return path.join(HostProvider.get().globalStorageFsPath, "fork", "example")
}

function bundled(): string {
	return path.join(HostProvider.get().extensionFsPath, "example")
}

/** A fresh copy of the example; an earlier one (perhaps fixed by an earlier run) is kept aside, not deleted. */
function freshCopy(): string {
	const folder = exampleFolder()
	if (fs.existsSync(folder)) {
		const aside = path.join(path.dirname(folder), "example-earlier", new Date().toISOString().replace(/[:.]/g, "-"))
		fs.mkdirSync(path.dirname(aside), { recursive: true })
		fs.renameSync(folder, aside)
	}
	// The recorded tasks (tasks/) are Arbor's, not the shop's.
	const recorded = path.join(bundled(), "tasks")
	fs.cpSync(bundled(), folder, { recursive: true, filter: (source) => path.resolve(source) !== path.resolve(recorded) })
	return folder
}

/** The example's folder (copied when missing) and its project. */
function ensureExample(fresh: boolean): { folder: string; projectId: string } {
	const folder = fresh || !fs.existsSync(exampleFolder()) ? freshCopy() : exampleFolder()
	// Arbor made this folder from its own files, in its own storage: sessions may work in it.
	if (!isWorkspaceTrusted(folder)) {
		trustWorkspace(folder)
	}
	const list = projects()
	const project =
		list.list().find((p) => path.resolve(p.folder).toLowerCase() === path.resolve(folder).toLowerCase()) ??
		list.create(EXAMPLE_PROJECT, folder)
	// Two recorded tasks to open before any model runs: the shop fixed, and the reviewer task that messaged back.
	try {
		seedExampleTasks({
			recordedFile: path.join(bundled(), "tasks", "recorded.json"),
			storageDir: HostProvider.get().globalStorageFsPath,
			folder,
			link: (taskId, parentId) => subtaskLinks().link(taskId, parentId),
			assign: (taskId) => list.assign(taskId, project.id),
		})
	} catch (error) {
		Logger.warn(`[Arbor example] The recorded tasks weren't added: ${error}`)
	}
	return { folder, projectId: project.id }
}

export function registerExample(context: vscode.ExtensionContext, chatTabs: ChatTabs, reloadSavedTasks: () => void): void {
	const prefix = ExtensionRegistryInfo.prefix
	const run = (name: string, work: () => Promise<void>) =>
		vscode.commands.registerCommand(`${prefix}.example.${name}`, async () => {
			try {
				await work()
			} catch (error) {
				Logger.error(`[Arbor example] ${name}:`, error)
				void vscode.window.showErrorMessage(`Arbor's example: ${error instanceof Error ? error.message : String(error)}`)
			}
		})
	context.subscriptions.push(
		run("open", async () => {
			const { folder } = ensureExample(false)
			await vscode.commands.executeCommand("workbench.view.extension.arbor-ActivityBar").then(undefined, () => {})
			// The project and its recorded tasks show at once: the list of saved tasks is cached for some seconds, and an
			// idle Sessions view reloads only once a minute.
			reloadSavedTasks()
			await vscode.window.showTextDocument(vscode.Uri.file(path.join(folder, "README.md")), { preview: true })
		}),
		run("run", async () => {
			const { folder, projectId } = ensureExample(true)
			await chatTabs.startSession({ prompt: EXAMPLE_PROMPT, folder, projectId, title: "Arbor's example", show: true })
		}),
	)
	// Once, on a fresh install: the walkthrough that sets up and runs the example.
	const config = vscode.workspace.getConfiguration(`${prefix}.example`)
	// A file in Arbor's storage says it was shown, so it opens once per install (and profile).
	const shown = path.join(HostProvider.get().globalStorageFsPath, "fork", "example-walkthrough-shown")
	if (config.get<boolean>("showOnInstall", true) && !fs.existsSync(shown)) {
		try {
			fs.mkdirSync(path.dirname(shown), { recursive: true })
			fs.writeFileSync(shown, new Date().toISOString())
		} catch (error) {
			Logger.warn(`[Arbor example] Could not note the walkthrough as shown: ${error}`)
		}
		setTimeout(() => {
			void vscode.commands
				.executeCommand("workbench.action.openWalkthrough", `${context.extension.id}#${WALKTHROUGH}`, false)
				.then(undefined, (error) => Logger.warn(`[Arbor example] The walkthrough didn't open: ${error}`))
		}, 3000)
	}
}
