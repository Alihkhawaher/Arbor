/** Arbor's side bar: the one page at the place "sessions", and the number at Arbor's icon. */

import * as vscode from "vscode";
import { type Begun, type First, noSpelling, type Place, type Program } from "../api";
import type { Known } from "./known";
import { answer, begunAt, html, shellOf } from "./page";

export const SIDE = "arbor.sessions";
/** Never shown (`when` in package.json). VS Code has nothing to put a number on before a page was opened, but it takes one from this. */
const COUNT = "arbor.count";
/** What the page keeps in VS Code's store of this window: what was folded by hand. */
const KEPT = "side";

export class Side implements vscode.WebviewViewProvider, vscode.Disposable {
	private view: vscode.WebviewView | undefined;
	private leave = () => {};
	private front: Place | null = null;
	private readonly count = vscode.window.createTreeView(COUNT, {
		treeDataProvider: { getChildren: () => [], getTreeItem: () => new vscode.TreeItem("") },
	});
	private readonly offered: vscode.Disposable;

	constructor(
		private readonly context: vscode.ExtensionContext,
		private readonly program: Promise<Omit<Program, "shell">>,
		private readonly known: Known,
		private readonly open: (place: Place) => Promise<void>,
	) {
		// Kept while it is hidden: loaded anew it takes most of a second with some hundred sessions.
		const webviewOptions = { retainContextWhenHidden: true };
		this.offered = vscode.window.registerWebviewViewProvider(SIDE, this, { webviewOptions });
	}

	/** VS Code asks for it when it is shown first, and again after it was put into another place. */
	resolveWebviewView(view: vscode.WebviewView): void {
		this.leave();
		this.view = view;
		const { webview } = view;
		webview.options = { enableScripts: true, localResourceRoots: [this.context.extensionUri] };
		const leave = answer(webview, this.program, {
			...shellOf(webview, this.program, () => null), ...noSpelling,
			begin: async () => this.begun(),
			shows: async () => {},
			keep: async (state) => void (await this.context.workspaceState.update(KEPT, state ?? undefined)),
			brought: async () => null,
			openPlace: async (place) => this.open(place),
		});
		this.leave = leave;
		view.onDidDispose(() => {
			leave();
			if (this.view !== view) return;
			this.view = undefined;
			this.number();
		});
		webview.html = html(webview, this.context.extensionUri, this.first());
		this.number();
	}

	private begun(): Begun {
		return { ...begunAt(this.context, { page: "sessions" }, this.context.workspaceState.get(KEPT) ?? null), front: this.front };
	}

	/** The list goes into the page itself, so that it has something to draw before it has asked for anything. */
	private first(): string {
		const { listed, sessions, projects } = this.known;
		if (!listed) return "";
		const first: First = { begun: this.begun(), sessions: [...sessions.values()], projects };
		// Nothing in a name may end the script.
		return `globalThis.arborFirst = ${JSON.stringify(first).replaceAll("<", "\\u003c")};`;
	}

	/** The tab in front shows this now. */
	mark(front: Place | null): void {
		if (JSON.stringify(front) === JSON.stringify(this.front)) return;
		this.front = front;
		void this.view?.webview.postMessage({ event: { type: "front", place: front } });
	}

	/** Counts anew what waits for the user. Only one of the two views has the number: VS Code would add them up. */
	number(): void {
		const value = this.known.waiting();
		const tooltip = value === 1 ? "1 session waits for you" : `${value} sessions wait for you`;
		const [has, other] = this.view ? [this.view, this.count] : [this.count, undefined];
		if (other?.badge) other.badge = undefined;
		if ((has.badge?.value ?? 0) !== value) has.badge = value ? { value, tooltip } : undefined;
	}

	dispose(): void {
		this.leave();
		this.offered.dispose();
		this.count.dispose();
	}
}
