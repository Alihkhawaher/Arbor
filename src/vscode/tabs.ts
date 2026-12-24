/** Arbor's tabs: each is the one page, at a place of its own, and VS Code's side of it (`Shell`). */

import { randomBytes, randomUUID } from "node:crypto";
import { existsSync } from "node:fs";
import { stat } from "node:fs/promises";
import { homedir } from "node:os";
import { join, resolve } from "node:path";
import * as vscode from "vscode";
import { type Message, type Place, type Program, serve, type Shell, type ToProgram } from "../api";
import { isStrange } from "../net";
import { writeWhole } from "./moving";

export const TAB = "arbor.page";
/** VS Code's words for its groups of tabs, in its commands. */
const GROUPS = ["First", "Second", "Third", "Fourth", "Fifth", "Sixth", "Seventh", "Eighth"];
/** How long a tab that is looked at first may take to come back. */
const WAKES = 1000;
/** Before and after of a change: a text that is not a file. */
const BEFORE = "arbor-before";
type Side = { session: string; path: string; side: "before" | "after" };
const MEDIA = /\.(png|jpe?g|gif|webp|avif|bmp|svg|ico|mp3|wav|ogg|opus|flac|m4a|aac|mp4|m4v|webm|mov|mkv)$/i;

const TITLES: Record<Place["page"], string> = {
	chat: "New session", stats: "Use of models", settings: "Arbor Settings", vault: "Vault", memory: "Session Memory",
	connectors: "Connectors", schedules: "Schedules", sessions: "Sessions", browser: "Browser", history: "History", files: "Files",
};

/** What a tab keeps in VS Code's store of this window, to come back to after a restart. */
type Kept = { place: Place; state: unknown; title?: string };
interface Tab {
	id: string;
	place: Place;
	state: unknown;
	panel: vscode.WebviewPanel;
	/** For its message box, until the page fetches it. */
	brought: Message | null;
	leave(): void;
}

export class Tabs implements vscode.Disposable {
	private readonly tabs = new Map<string, Tab>();
	/** How often a place was asked for. Who is still looking for one when the next comes gives up. */
	private asked = 0;
	/** The chat that was in front last: what comes from the editor goes there. */
	private last: Tab | undefined;
	private readonly rest: vscode.Disposable[];

	constructor(
		private readonly context: vscode.ExtensionContext,
		private readonly program: Promise<Omit<Program, "shell">>,
		/** Name and icon of a session, undefined when there is none. */
		private readonly look: (session: string) => { title: string; icon: vscode.Uri } | undefined,
		/** The tab in front shows this session now, or none. */
		private readonly front: (session: string | null) => void,
	) {
		this.rest = [
			vscode.window.registerWebviewPanelSerializer(TAB, {
				deserializeWebviewPanel: async (panel, own) => {
					// A tab that was left before its page was there never said which it is. Its name tells, when no other can have it.
					const named = own ? [] : this.left().filter(([, { title = panel.title }]) => title === panel.title);
					const id = named.length === 1 && named[0][1].title ? named[0][0].slice(4) : own;
					const kept = typeof id === "string" ? context.workspaceState.get<Kept>(`tab ${id}`) : undefined;
					this.fill(panel, kept?.place ?? { page: "chat", session: null }, kept ? String(id) : randomUUID(), kept?.state);
				},
			}),
			vscode.window.tabGroups.onDidChangeTabs(({ closed }) => closed.length && this.forget(closed)),
			vscode.workspace.registerTextDocumentContentProvider(BEFORE, {
				provideTextDocumentContent: async ({ query }) => {
					const { session, path, side } = JSON.parse(query) as Side;
					return (await (await program).workspace.change(session, path))[side] ?? "";
				},
			}),
		];
	}

	/** Shows a place: in the tab that has it already, else in a new one. */
	async open(place: Place): Promise<void> {
		const mine = ++this.asked;
		let there = this.at(place);
		const names = there ? [] : this.asleep(place);
		if (names.length) {
			await this.wake(place, names, mine).catch(() => {});
			// The user is elsewhere by now: nothing comes in front of that.
			if (mine !== this.asked) return;
			// Also what another click opened meanwhile.
			there = this.at(place);
		}
		if (!there) {
			const options = { enableFindWidget: true };
			this.fill(vscode.window.createWebviewPanel(TAB, "Arbor", vscode.ViewColumn.Active, options), place, randomUUID(), null);
			return;
		}
		if (JSON.stringify(there.place) !== JSON.stringify(place)) {
			this.shows(there, place);
			this.load(there);
		}
		there.panel.reveal();
	}

	private at(place: Place): Tab | undefined {
		return [...this.tabs.values()].find((tab) => same(tab.place, place));
	}

	/** The names of tabs from before a restart that had this place and aren't back. Some may have been closed since. */
	private asleep(place: Place): string[] {
		return this.left().filter(([, kept]) => same(kept.place, place)).map(([, { title }]) => title ?? "");
	}

	/** What is kept of tabs that aren't back. Older versions kept no name: then it is the one of now, if that is known. */
	private left(): [key: string, kept: Kept][] {
		const { workspaceState } = this.context;
		const keys = workspaceState.keys().filter((key) => key.startsWith("tab ") && !this.tabs.has(key.slice(4)));
		return keys.flatMap((key) => {
			const kept = workspaceState.get<Kept>(key);
			return kept ? [[key, { ...kept, title: kept.title ?? this.titleOf(kept.place) }]] : [];
		});
	}

	/**
	 * These were closed. Of one that wasn't back VS Code tells nothing else, so what is kept of it goes when no other tab has its name.
	 * One that is moved is opened there before it is closed here.
	 */
	private forget(closed: readonly vscode.Tab[]): void {
		const open = new Set(vscode.window.tabGroups.all.flatMap(({ tabs }) => tabs.filter(isOurs).map(({ label }) => label)));
		const gone = new Set(closed.filter(isOurs).map(({ label }) => label).filter((label) => !open.has(label)));
		for (const [key, { title }] of this.left()) if (title && gone.has(title)) void this.context.workspaceState.update(key, undefined);
	}

	/**
	 * After a restart VS Code gives a tab back only when it is looked at, and until then nothing but its name can be seen. So those
	 * with such a name are looked at, until one has the place.
	 */
	private async wake(place: Place, names: string[], mine: number): Promise<void> {
		for (const { tabs, viewColumn } of vscode.window.tabGroups.all) {
			for (const [index, tab] of tabs.entries()) {
				if (!isOurs(tab) || !names.includes(tab.label) || !GROUPS[viewColumn - 1]) continue;
				const named = tabs.filter((other) => isOurs(other) && other.label === tab.label).length;
				const panels = [...this.tabs.values()].map(({ panel }) => panel);
				const back = panels.filter((panel) => panel.viewColumn === viewColumn && panel.title === tab.label);
				// VS Code may tell late that the one in front no longer is: only another in front of it says something.
				const others = back.filter(({ visible }) => !visible);
				if (back.length >= named || (tab.isActive && others.length < back.length)) continue;
				const before = this.tabs.size;
				await vscode.commands.executeCommand(`workbench.action.focus${GROUPS[viewColumn - 1]}EditorGroup`);
				if (mine !== this.asked) return;
				await vscode.commands.executeCommand("workbench.action.openEditorAtIndex", index);
				// One that comes back with another place ends the waiting too, and so does one that was back already: the next may have it.
				const until = Date.now() + WAKES;
				do await new Promise((done) => setTimeout(done, 20));
				while (this.tabs.size === before && !others.some(({ active }) => active) && mine === this.asked && Date.now() < until);
				if (this.at(place) || mine !== this.asked) return;
			}
		}
	}

	/** Puts words or files into the message box of the chat that was in front last, or of a new one. */
	bring(message: Message): void {
		if (!this.last) void this.open({ page: "chat", session: null });
		const tab = this.last!;
		const { text, files } = tab.brought ?? { text: "", files: [] };
		tab.brought = { text: [text, message.text].filter(Boolean).join("\n\n"), files: [...files, ...message.files] };
		tab.panel.reveal();
		void tab.panel.webview.postMessage({ event: { type: "changed", what: "brought" } });
	}

	/** A session has another name or state. */
	redraw(session: string): void {
		for (const tab of this.tabs.values()) if (sessionOf(tab.place) === session) this.dress(tab);
	}

	/** A session is gone, and so are its tabs. */
	gone(session: string): void {
		for (const tab of [...this.tabs.values()]) if (sessionOf(tab.place) === session) tab.panel.dispose();
	}

	private fill(panel: vscode.WebviewPanel, place: Place, id: string, state: unknown): void {
		const tab: Tab = { id, panel, place, state: state ?? null, brought: null, leave: () => {} };
		this.tabs.set(id, tab);
		const { webview } = panel;
		webview.options = { enableScripts: true, localResourceRoots: [this.context.extensionUri, ...everywhere()] };
		const port = { send: (message: unknown) => void webview.postMessage(message), receive: async (_: ToProgram) => {} };
		const shell = this.shell(tab);
		webview.onDidReceiveMessage(async (message: ToProgram) => {
			try {
				const program = await this.program;
				// A page's first question: it is new here, and what an earlier one had open is no longer looked at.
				if (message.of === "shell" && message.call === "begin") {
					tab.leave();
					tab.leave = serve({ ...program, shell }, port);
				}
				await port.receive(message);
			} catch (error) {
				const why = error instanceof Error ? error.message : error;
				port.send({ answer: message.ask, error: `Arbor could not start: ${why}` });
			}
		});
		panel.onDidChangeViewState(() => {
			// VS Code throws a hidden page away and loads it again when it is shown.
			if (!panel.visible) tab.leave();
			this.lookAt(tab);
		});
		panel.onDidDispose(() => {
			tab.leave();
			this.tabs.delete(id);
			if (this.last === tab) this.last = undefined;
			void this.context.workspaceState.update(`tab ${id}`, undefined);
		});
		this.shows(tab, place);
		this.load(tab);
		this.lookAt(tab);
	}

	private lookAt(tab: Tab): void {
		if (!tab.panel.active) return;
		if (tab.place.page === "chat") this.last = tab;
		this.front(sessionOf(tab.place));
	}

	private shows(tab: Tab, place: Place): void {
		tab.place = place;
		this.dress(tab);
		this.keep(tab);
		this.lookAt(tab);
	}

	private keep({ id, place, state, panel: { title } }: Tab): void {
		void this.context.workspaceState.update(`tab ${id}`, { place, state, title } satisfies Kept);
	}

	private dress(tab: Tab): void {
		const { panel, place } = tab;
		const title = this.titleOf(place);
		// Not known yet: a tab that came back keeps the name it had.
		if (title === undefined) return;
		if (panel.title !== title) {
			panel.title = title;
			this.keep(tab);
		}
		const icon = place.page === "chat" && place.session !== null ? this.look(place.session)?.icon : undefined;
		panel.iconPath = icon ?? vscode.Uri.joinPath(this.context.extensionUri, "icons", "idle.svg");
	}

	/** Undefined for a session that isn't known. */
	private titleOf(place: Place): string | undefined {
		const session = sessionOf(place);
		const look = session === null ? undefined : this.look(session);
		if (session !== null && !look) return undefined;
		return place.page === "chat" ? (look?.title ?? TITLES.chat) : [TITLES[place.page], look?.title].filter(Boolean).join(": ");
	}

	/** (Re)loads the page. Nothing from the internet gets in, and no code but Arbor's own runs. */
	private load({ id, panel: { webview } }: Tab): void {
		const file = (name: string) => webview.asWebviewUri(vscode.Uri.joinPath(this.context.extensionUri, "dist", name));
		const nonce = randomBytes(16).toString("base64");
		const own = webview.cspSource;
		const policy = [
			"default-src 'none'", `script-src 'nonce-${nonce}'`, `style-src ${own}`, `font-src ${own}`,
			`img-src ${own} data: blob:`, `media-src ${own} blob:`,
		].join("; ");
		webview.html = `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta http-equiv="Content-Security-Policy" content="${policy}">
<meta name="viewport" content="width=device-width">
<link rel="stylesheet" href="${file("page.css")}">
</head>
<body>
<script nonce="${nonce}">{
	const code = acquireVsCodeApi();
	code.setState("${id}");
	globalThis.acquireVsCodeApi = () => code;
}</script>
<script nonce="${nonce}" src="${file("page.js")}"></script>
</body>
</html>`;
	}

	private shell(tab: Tab): Shell {
		const pick = async (options: vscode.OpenDialogOptions) =>
			((await vscode.window.showOpenDialog(options)) ?? []).map(({ fsPath }) => fsPath);
		const strange = async (path: string, session = sessionOf(tab.place)) => isStrange(path, await this.program, session, openFolders());
		/** What the user pressed may lead to another computer, once they have seen to which. */
		const mayOpen = async (path: string, session?: string) => {
			if (!(await strange(path, session))) return true;
			const detail = "Windows may sign in there with your name. Open it only if you know that computer.";
			return (await vscode.window.showWarningMessage(`${path} is on another computer.`, { modal: true, detail }, "Open")) === "Open";
		};
		return {
			begin: async () => ({
				where: "vscode",
				version: String(this.context.extension.packageJSON.version),
				place: tab.place,
				kept: tab.state,
				folders: openFolders(),
			}),
			shows: async (place) => this.shows(tab, place),
			keep: async (state) => {
				tab.state = state;
				this.keep(tab);
			},
			brought: async () => {
				const { brought } = tab;
				tab.brought = null;
				return brought;
			},
			openPlace: async (place) => this.open(place),
			openFile: async (path, line) => {
				if (!(await mayOpen(path))) return;
				const what = await stat(path).catch(() => null);
				if (!what) throw new Error(`There is no ${path}.`);
				if (what.isDirectory()) return void (await vscode.commands.executeCommand("revealFileInOS", vscode.Uri.file(path)));
				const at = line === null ? undefined : new vscode.Position(Math.max(0, line - 1), 0);
				const options = { viewColumn: beside(), selection: at && new vscode.Range(at, at) };
				await vscode.commands.executeCommand("vscode.open", vscode.Uri.file(path), options);
			},
			showFile: async (path) => {
				if (await mayOpen(path)) await vscode.commands.executeCommand("revealFileInOS", vscode.Uri.file(path));
			},
			openChange: async (session, name) => {
				// The page has it as it is shown: from the session's folder on.
				const { folder = "" } = (await (await this.program).backend.sessions()).find(({ id }) => id === session) ?? {};
				const path = resolve(folder, name);
				if (!(await mayOpen(path, session))) return;
				const side = (side: "before" | "after") =>
					vscode.Uri.file(path).with({ scheme: BEFORE, query: JSON.stringify({ session, path, side }) });
				// The file itself on the right, so that it can be edited there.
				const after = existsSync(path) ? vscode.Uri.file(path) : side("after");
				const title = `${vscode.workspace.asRelativePath(path)} (before and after)`;
				await vscode.commands.executeCommand("vscode.diff", side("before"), after, title, { viewColumn: beside() });
			},
			openLink,
			pickFolder: async () =>
				(await pick({ canSelectFolders: true, canSelectFiles: false, openLabel: "Work Here" }))[0] ?? null,
			pickFiles: () => pick({ canSelectMany: true, openLabel: "Add" }),
			fileUrl: async (path) => {
				if (!MEDIA.test(path)) throw new Error("Only pictures, sound and video are shown here.");
				// The page asks by itself for every picture that a chat names.
				if (await strange(path)) throw new Error("This file is on another computer: it is only opened by a click.");
				return String(tab.panel.webview.asWebviewUri(vscode.Uri.file(path)));
			},
			saveChat: async (session) => {
				const { name, text } = await (await this.program).backend.chatFile(session);
				const folder = vscode.workspace.workspaceFolders?.[0]?.uri.fsPath ?? homedir();
				const defaultUri = vscode.Uri.file(join(folder, name));
				const to = await vscode.window.showSaveDialog({ title: "Save the Chat", defaultUri, filters: { Markdown: ["md"] } });
				if (!to) return null;
				await writeWhole(to.fsPath, text).catch((error) => {
					throw new Error(`The chat could not be saved: ${error.message}`, { cause: error });
				});
				// The page doesn't wait until it is read.
				void vscode.window.showInformationMessage(`The chat is saved in ${to.fsPath}.`, "Open").then((picked) =>
					picked && vscode.commands.executeCommand("vscode.open", to, { viewColumn: beside() }),
				);
				return null;
			},
		};
	}

	dispose(): void {
		for (const { leave } of this.tabs.values()) leave();
		for (const one of this.rest) one.dispose();
	}
}

export async function openLink(url: string): Promise<void> {
	if (!URL.canParse(url) || !/^https?:$/.test(new URL(url).protocol)) throw new Error("Only http and https links are opened.");
	// As text: VS Code writes the signs of a `Uri` anew, which breaks the addresses of sign-ins.
	await vscode.commands.executeCommand("vscode.open", url);
}

const openFolders = () => (vscode.workspace.workspaceFolders ?? []).map(({ uri }) => uri.fsPath);

function sessionOf(place: Place): string | null {
	return place.page === "chat" || place.page === "stats" ? place.session : null;
}

/** Whether a tab at `one` is the tab for `other`. A new session never is: there can be several. */
function same(one: Place, other: Place): boolean {
	if (one.page !== other.page) return false;
	if (one.page === "chat") return sessionOf(one) !== null && sessionOf(one) === sessionOf(other);
	if (one.page === "browser" && other.page === "browser") return one.id === other.id;
	return sessionOf(one) === sessionOf(other);
}

/** VS Code puts something of its own before the name. */
const isOurs = ({ input }: vscode.Tab) => input instanceof vscode.TabInputWebview && input.viewType.endsWith(TAB);

/** Where a file opens so that it doesn't cover the chat that names it: in a group that shows no page of ours, else in a new one. */
function beside(): vscode.ViewColumn {
	return vscode.window.tabGroups.all.find(({ activeTab }) => !activeTab || !isOurs(activeTab))?.viewColumn ?? vscode.ViewColumn.Beside;
}

/**
 * A page shows the pictures of any folder a session works in or a user picks from, and VS Code asks for the folders before
 * the page is loaded. It can only show them: the page's policy lets it send nothing out.
 */
function everywhere(): vscode.Uri[] {
	if (process.platform !== "win32") return [vscode.Uri.file("/")];
	return [..."abcdefghijklmnopqrstuvwxyz"].map((letter) => vscode.Uri.file(`${letter}:/`));
}
