/** Arbor's tabs: each is the one page, at a place of its own. */

import { randomUUID } from "node:crypto";
import * as vscode from "vscode";
import type { Message, Place, Program, Spelling } from "../api";
import { answer, BEFORE, begunAt, everywhere, type Half, html, isOurs, shellOf, TAB } from "./page";

/** VS Code's words for its groups of tabs, in its commands. */
const GROUPS = ["First", "Second", "Third", "Fourth", "Fifth", "Sixth", "Seventh", "Eighth"];
/** How long a tab that is looked at first may take to come back. */
const WAKES = 1000;

const TITLES: Record<Place["page"], string> = {
	chat: "New session", stats: "Use of models", settings: "Arbor Settings", vault: "Vault", memory: "Session Memory",
	connectors: "Connectors", schedules: "Schedules", sessions: "Sessions", browser: "Browser", history: "History", files: "Files", privacy: "Private things", notices: "Notifications", news: "What's New", guide: "Guide",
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
	/** The one that was in front last, as long as it is open: also while a file is looked at. */
	private front: Tab | undefined;
	private readonly rest: vscode.Disposable[];

	constructor(
		private readonly context: vscode.ExtensionContext,
		private readonly program: Promise<Omit<Program, "shell">>,
		/** Name and icon of a session, undefined when there is none. */
		private readonly look: (session: string) => { title: string; icon: vscode.Uri } | undefined,
		/** The tab in front shows this now; null when it was closed. */
		private readonly mark: (place: Place | null) => void,
		private readonly spelling: Spelling & { rest(): void },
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
					const { session, path, side } = JSON.parse(query) as Half;
					return (await (await program).workspace.change(session, path))[side] ?? "";
				},
			}),
		];
	}

	/** Shows a place: in the tab that has it already, else in a new one. */
	async open(place: Place, column = vscode.ViewColumn.Active): Promise<void> {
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
			this.fill(vscode.window.createWebviewPanel(TAB, "Arbor", column, options), place, randomUUID(), null);
			return;
		}
		if (JSON.stringify(there.place) !== JSON.stringify(place)) {
			this.shows(there, place);
			this.load(there);
		}
		there.panel.reveal();
	}

	/** One of ours is open. VS Code lists a new one a moment late, and one from before a restart is here only when it is back. */
	get some(): boolean {
		return this.tabs.size > 0 || vscode.window.tabGroups.all.some(({ tabs }) => tabs.some(isOurs));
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

	/** The session of the tab in front. */
	get session(): string | null {
		return this.front ? sessionOf(this.front.place) : null;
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
		tab.leave = answer(webview, this.program, {
			...shellOf(webview, this.program, () => sessionOf(tab.place)), ...this.spelling,
			begin: async () => begunAt(this.context, tab.place, tab.state),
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
			// The chat stays in sight beside the page that its agent works on.
			openPlace: async (to) => this.open(to, to.page === "browser" && tab.place.page === "chat" ? vscode.ViewColumn.Beside : undefined),
		});
		panel.onDidChangeViewState(() => {
			// VS Code throws a hidden page away and loads it again when it is shown.
			if (!panel.visible) tab.leave();
			this.lookAt(tab);
		});
		panel.onDidDispose(() => {
			tab.leave();
			this.tabs.delete(id);
			if (!this.tabs.size) this.spelling.rest();
			if (this.last === tab) this.last = undefined;
			if (this.front === tab) {
				this.front = undefined;
				this.mark(null);
			}
			void this.context.workspaceState.update(`tab ${id}`, undefined);
		});
		this.shows(tab, place);
		this.load(tab);
		this.lookAt(tab);
	}

	private lookAt(tab: Tab): void {
		if (!tab.panel.active) return;
		if (tab.place.page === "chat") this.last = tab;
		this.front = tab;
		this.mark(tab.place);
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

	/** The page anew. It keeps which tab it is, for the time after a restart. */
	private load({ id, panel: { webview } }: Tab): void {
		webview.html = html(webview, this.context.extensionUri, `{
	const code = acquireVsCodeApi();
	code.setState("${id}");
	globalThis.acquireVsCodeApi = () => code;
}`);
	}

	dispose(): void {
		for (const { leave } of this.tabs.values()) leave();
		for (const one of this.rest) one.dispose();
		this.spelling.rest();
	}
}

function sessionOf(place: Place): string | null {
	return place.page === "chat" || place.page === "stats" ? place.session : null;
}

/** Whether a tab at `one` is the tab for `other`. A new session never is: there can be several. */
function same(one: Place, other: Place): boolean {
	if (one.page !== other.page) return false;
	if (one.page === "chat") return sessionOf(one) !== null && sessionOf(one) === sessionOf(other);
	if (one.page === "browser" && other.page === "browser") return one.session || other.session ? one.session === other.session : one.id === other.id;
	return sessionOf(one) === sessionOf(other);
}
