/** The extension: Arbor in VS Code. What is slow begins after the side bar is there. */

import { existsSync, readdirSync } from "node:fs";
import { homedir } from "node:os";
import { basename, join } from "node:path";
import * as vscode from "vscode";
import type { Message, Place, Project, SessionInfo } from "../api";
import { type Arbor, oldFolder, openArbor } from "../program";
import { fixes, ofEditor, ofTerminal } from "./bring";
import { documentFolders } from "./documents";
import { Known } from "./known";
import { moveOver } from "./move";
import { openLink } from "./page";
import { Side } from "./side";
import { openSpelling } from "./spelling";
import { Tabs } from "./tabs";
import { tell } from "./told";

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

	const known = new Known(extensionUri, program, (event) => {
		if (event.type === "session") tabs.redraw(event.info.id);
		if (event.type === "sessionGone") tabs.gone(event.session);
		if (event.type === "session" || event.type === "sessionGone") side.number();
	});
	const look = (id: string) => {
		const info = known.sessions.get(id);
		return info && { title: known.title(info), icon: known.icon(info) };
	};
	const tabs = new Tabs(context, program, look, (place) => side.mark(place), openSpelling(join(files("vscode"), "spelling.cs")));
	const side = new Side(context, program, known, (place) => tabs.open(place));
	subscriptions.push(known, side, tabs, vscode.languages.registerCodeActionsProvider({ scheme: "file" }, fixes));
	for (const [name, run] of Object.entries(commands(program, known, tabs))) {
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
			await known.ready;
			side.number();
			for (const id of known.sessions.keys()) tabs.redraw(id);
			// The user's own only: a folder that is opened brings settings too.
			const setting = (key: string) => vscode.workspace.getConfiguration("arbor").inspect(key)?.globalValue;
			const move = () => moveOver({ data, old: from, storage, setting, documents: () => documentFolders(), parts });
			void tell(move, () => tabs.open({ page: "schedules" }))
				.catch((error) => vscode.window.showErrorMessage(`Arbor could not move your old data over: ${words(error)}`))
				.then(() => welcome(context, known, tabs));
		})
		.catch((error) => vscode.window.showErrorMessage(`Arbor could not start: ${words(error)}`));
}

/** VS Code waits for this at its end, for a few seconds. */
export async function deactivate(): Promise<void> {
	await (await parts?.catch(() => undefined))?.close();
}

const words = (error: unknown) => (error instanceof Error ? error.message : String(error));

/** Once, for a new user: the example. On a slow computer a page may be open by now: nothing comes in front of it, and not at the next start either. */
async function welcome({ globalState, extension }: vscode.ExtensionContext, known: Known, tabs: Tabs): Promise<void> {
	if (globalState.get("welcomed")) return;
	await globalState.update("welcomed", true);
	if (known.sessions.size || tabs.some) return;
	await vscode.commands.executeCommand("workbench.action.openWalkthrough", `${extension.id}#example`);
}

/** What `package.json` offers, by its name without "arbor.". What is for one session is for the one whose tab is in front. */
function commands(program: Promise<Arbor>, known: Known, tabs: Tabs) {
	const backend = async () => (await program).backend;
	const page = (place: Place) => async () => tabs.open(place);
	const chat = (session: string | null) => tabs.open({ page: "chat", session });
	const inFront = (): SessionInfo => {
		const info = known.sessions.get(tabs.session ?? "");
		if (!info) throw new Error("No session is open in front.");
		return info;
	};
	const step = async (by: number) => {
		await known.ready;
		const list = known.list();
		const now = list.findIndex(({ id }) => id === tabs.session);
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
		next: () => step(1),
		previous: () => step(-1),
		settings: page({ page: "settings", at: "" }),
		vault: page({ page: "vault" }),
		memory: page({ page: "memory" }),
		connectors: page({ page: "connectors" }),
		schedules: page({ page: "schedules" }),
		browser: page({ page: "browser", id: null }),
		stats: page({ page: "stats", session: null }),
		notices: page({ page: "notices" }),
		news: page({ page: "news" }),
		guide: page({ page: "guide" }),
		lookAtExample: () => example(true),
		runExample: () => example(false),
		newProject,

		async find() {
			await known.ready;
			const items = known.list().map((info) => ({ label: known.title(info), description: info.folder, id: info.id }));
			const picked = await vscode.window.showQuickPick(items, { placeHolder: "Go to a session", matchOnDescription: true });
			if (picked) await chat(picked.id);
		},

		async rename() {
			const { id, title: old } = inFront();
			const title = await askName("The name of this session", old);
			if (title) await (await backend()).change(id, { title });
		},

		async move() {
			const info = inFront();
			type Go = () => Promise<Project | null | undefined>;
			const items: { label: string; description: string; go: Go }[] = [
				...known.projects.map((one) => ({ label: one.name, description: one.folder, go: async () => one })),
				{ label: "$(add) New Project...", description: "", go: newProject },
				...(info.project ? [{ label: "$(close) No Project", description: "", go: async () => null }] : []),
			];
			const picked = await vscode.window.showQuickPick(items, { placeHolder: `Move "${known.title(info)}" to` });
			const to = await picked?.go();
			if (to !== undefined) await (await backend()).change(info.id, { project: to?.id ?? null });
		},

		async delete() {
			const info = inFront();
			const more = [...known.sessions.values()].some(({ parent }) => parent === info.id) ? "Its sub sessions too. " : "";
			const detail = `${more}What is deleted stays in the folder "trash" of Arbor's folder.`;
			const answer = await vscode.window.showWarningMessage(`Delete "${known.title(info)}"?`, { modal: true, detail }, "Delete");
			if (answer === "Delete") await (await backend()).remove(info.id);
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
