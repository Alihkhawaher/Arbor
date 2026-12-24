/** The extension: Arbor in VS Code. What is slow begins after the side bar is there. */

import { existsSync, readdirSync } from "node:fs";
import { homedir } from "node:os";
import { basename, join } from "node:path";
import * as vscode from "vscode";
import type { Message, Place, Project } from "../api";
import { type Arbor, oldFolder, openArbor } from "../program";
import { fixes, ofEditor, ofTerminal } from "./bring";
import { documentFolders } from "./documents";
import { moveOver } from "./move";
import type { Row } from "./rows";
import { openLink, Tabs } from "./tabs";
import { tell } from "./told";
import { SessionTree } from "./tree";

let parts: Promise<Arbor> | undefined;

export function activate(context: vscode.ExtensionContext, open = openArbor): void {
	const { extensionUri, secrets, subscriptions } = context;
	const data = join(homedir(), ".arbor");
	const storage = context.globalStorageUri.fsPath;
	// Only an Arbor before this one put something there.
	const from = oldFolder(homedir(), existsSync(storage) && readdirSync(storage).length > 0);
	const old = from ? { folder: from, vaultKey: async () => secrets.get("arbor.vault.key") } : undefined;
	const files = (part: string) => join(extensionUri.fsPath, "dist", "files", part);
	const program = new Promise<void>((begin) => setImmediate(begin)).then(() => open({ data, old, files, openLink }));
	parts = program;

	const tree = new SessionTree(extensionUri, program);
	const look = (id: string) => {
		const info = tree.sessions.get(id);
		return info && { title: tree.title(info), icon: tree.icon(info) };
	};
	const tabs = new Tabs(context, program, look, (session) => tree.mark(session));
	subscriptions.push(tree, tabs, vscode.languages.registerCodeActionsProvider({ scheme: "file" }, fixes));
	for (const [name, run] of Object.entries(commands(program, tree, tabs))) {
		const guarded = async (...args: unknown[]) => {
			try {
				await run(...(args as [never, never]));
			} catch (error) {
				void vscode.window.showErrorMessage(`Arbor: ${words(error)}`);
			}
		};
		subscriptions.push(vscode.commands.registerCommand(`arbor.${name}`, guarded));
	}

	void program
		.then(async (parts) => {
			for (const problem of parts.problems) void vscode.window.showWarningMessage(`Arbor: ${problem}`);
			subscriptions.push({
				dispose: parts.listen((event) => {
					if (event.type === "session") tabs.redraw(event.info.id);
					if (event.type === "sessionGone") tabs.gone(event.session);
				}),
			});
			await tree.ready;
			for (const id of tree.sessions.keys()) tabs.redraw(id);
			// The user's own only: a folder that is opened brings settings too.
			const setting = (key: string) => vscode.workspace.getConfiguration("arbor").inspect(key)?.globalValue;
			const move = () => moveOver({ data, old: from, storage, setting, documents: () => documentFolders(), parts });
			void tell(move, () => tabs.open({ page: "schedules" }))
				.catch((error) => vscode.window.showErrorMessage(`Arbor could not move your old data over: ${words(error)}`))
				.then(() => welcome(context, tree));
		})
		.catch((error) => vscode.window.showErrorMessage(`Arbor could not start: ${words(error)}`));
}

/** VS Code waits for this at its end, for a few seconds. */
export async function deactivate(): Promise<void> {
	await (await parts?.catch(() => undefined))?.close();
}

const words = (error: unknown) => (error instanceof Error ? error.message : String(error));

/** Once, for a new user: the example. */
async function welcome({ globalState, extension }: vscode.ExtensionContext, tree: SessionTree): Promise<void> {
	if (globalState.get("welcomed")) return;
	await globalState.update("welcomed", true);
	if (tree.sessions.size) return;
	await vscode.commands.executeCommand("workbench.action.openWalkthrough", `${extension.id}#example`);
}

/** What `package.json` offers, by its name without "arbor.". A row comes from the view's menus; else the selected one counts. */
function commands(program: Promise<Arbor>, tree: SessionTree, tabs: Tabs) {
	const backend = async () => (await program).backend;
	const page = (place: Place) => async () => tabs.open(place);
	const chat = (session: string | null, under?: Extract<Place, { page: "chat" }>["under"]) =>
		tabs.open({ page: "chat", session, under });
	const at = (row: Row | undefined) => row ?? tree.selected;
	const project = (row: Row | undefined) => (row?.type === "project" ? row.project : undefined);
	const step = async (by: number) => {
		await tree.ready;
		const list = tree.list();
		const now = list.findIndex(({ id }) => id === tree.shown);
		const next = list.at(now < 0 ? 0 : (now + by) % list.length);
		if (next) await chat(next.id);
	};
	const example = async (look: boolean) => {
		const engine = await backend();
		const found = (await engine.templates()).find(({ recorded }) => recorded);
		if (!found) throw new Error("The example is not there.");
		await chat((await engine.useTemplate(found.id, look)).id);
	};
	const askFolder = async (title: string) => {
		const options = { title, canSelectFolders: true, canSelectFiles: false, openLabel: "Use This Folder" };
		return (await vscode.window.showOpenDialog(options))?.[0]?.fsPath;
	};
	const askName = async (title: string, value: string) => (await vscode.window.showInputBox({ title, value }))?.trim();
	const newProject = async (): Promise<Project | undefined> => {
		const folder = await askFolder("The folder of the new project");
		const name = folder && (await askName("The name of the new project", basename(folder)));
		return name ? (await backend()).saveProject({ id: "", name, folder }) : undefined;
	};

	return {
		new: async () => chat(null),
		open: async (row: Row) => row.type === "session" && chat(row.info.id),
		newSub: async (row: Row) => row.type === "session" && chat(null, { parent: row.info.id }),
		newIn: async (row: Row) => chat(null, { project: project(row)?.id }),
		next: () => step(1),
		previous: () => step(-1),
		settings: page({ page: "settings", at: "" }),
		vault: page({ page: "vault" }),
		memory: page({ page: "memory" }),
		connectors: page({ page: "connectors" }),
		schedules: page({ page: "schedules" }),
		browser: page({ page: "browser", id: null }),
		stats: page({ page: "stats", session: null }),
		lookAtExample: () => example(true),
		runExample: () => example(false),
		newProject,

		async find() {
			await tree.ready;
			const items = tree.list().map((info) => ({ label: tree.title(info), description: info.folder, id: info.id }));
			const picked = await vscode.window.showQuickPick(items, { placeHolder: "Go to a session", matchOnDescription: true });
			if (picked) await chat(picked.id);
		},

		async rename(given?: Row) {
			const row = at(given);
			if (row?.type === "session") {
				const title = await askName("The name of this session", row.info.title);
				if (title) await (await backend()).change(row.info.id, { title });
			} else if (row?.type === "project") {
				const name = await askName("The name of this project", row.project.name);
				if (name) await (await backend()).saveProject({ ...row.project, name });
			}
		},

		async projectFolder(row: Row) {
			const old = project(row);
			const folder = old && (await askFolder(`The folder of "${old.name}", for its new sessions`));
			if (folder) await (await backend()).saveProject({ ...old, folder });
		},

		async move(given?: Row) {
			const row = at(given);
			if (row?.type !== "session") return;
			type Go = () => Promise<Project | null | undefined>;
			const items: { label: string; description: string; go: Go }[] = [
				...tree.projects.map((one) => ({ label: one.name, description: one.folder, go: async () => one })),
				{ label: "$(add) New Project...", description: "", go: newProject },
				...(row.info.project ? [{ label: "$(close) No Project", description: "", go: async () => null }] : []),
			];
			const picked = await vscode.window.showQuickPick(items, { placeHolder: `Move "${tree.title(row.info)}" to` });
			const to = await picked?.go();
			if (to !== undefined) await (await backend()).change(row.info.id, { project: to?.id ?? null });
		},

		async delete(given?: Row) {
			const row = at(given);
			if (row?.type === "session") {
				const under = tree.under(row);
				const more = under ? `Its ${under} sub session${under === 1 ? "" : "s"} too. ` : "";
				const detail = `${more}What is deleted stays in the folder "trash" of Arbor's folder.`;
				if (await sure(`Delete "${tree.title(row.info)}"?`, detail, "Delete")) await (await backend()).remove(row.info.id);
			} else if (row?.type === "project") {
				if (await sure(`Remove the project "${row.project.name}"?`, "Its sessions and its folder stay.", "Remove")) {
					await (await backend()).removeProject(row.project.id);
				}
			}
		},

		async stop(row: Row) {
			if (row.type === "session") await (await backend()).stop(row.info.id);
		},
		async stopJob(row: Row) {
			if (row.type === "job") await (await backend()).stopJob(row.session, row.job.id);
		},

		bring: async (message: Message) => tabs.bring(message),
		async add() {
			const editor = vscode.window.activeTextEditor;
			if (!editor) throw new Error("No file is open in the editor.");
			tabs.bring(ofEditor(editor));
		},
		addFiles: async (one: vscode.Uri, all = [one]) => tabs.bring({ text: "", files: all.map(({ fsPath }) => fsPath) }),
		addTerminal: async () => tabs.bring(await ofTerminal()),
	};
}

async function sure(question: string, detail: string, yes: string): Promise<boolean> {
	return (await vscode.window.showWarningMessage(question, { modal: true, detail }, yes)) === yes;
}
