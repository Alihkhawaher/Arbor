/** The Sessions view, the whole of Arbor's side bar. It is drawn from what the program tells, so it asks for nothing twice. */

import * as vscode from "vscode";
import type { Event, Program, Project, SessionInfo, State } from "../api";
import { ago, iconOf, inOrder, type Row, rowsOf } from "./rows";

const WORDS: Record<State, string> = {
	idle: "", working: "works", waitsForYou: "waits for you", waitsForOthers: "waits for others", failed: "failed",
};
/** Changes that come together draw the view once. */
const REST = 100;
/** How long VS Code may take from the top rows to asking for what is under the open ones. */
const FETCH = 300;
/**
 * VS Code takes a change at once, but one that comes within 200 ms of another only when there was none for so long. Told more often,
 * it would never draw the rows while sessions go on changing.
 */
const GATHERS = 250;
/** "5 min" gets older although nothing happens. */
const MINUTE = 60_000;

/** What a row shows of a session. A working one changes many times a second, and mostly in its numbers. */
const shown = ({ title, project, parent, state, model, asking, updated, jobs }: SessionInfo) =>
	JSON.stringify([title, project, parent, state, model, asking, Math.floor(updated / MINUTE), jobs]);

export class SessionTree implements vscode.TreeDataProvider<Row>, vscode.Disposable {
	readonly sessions = new Map<string, SessionInfo>();
	projects: Project[] = [];
	/** The icon of each provider, by its id. */
	private icons = new Map<string, string>();
	/** Why the projects or the providers can't be read now. What was read of them before counts on, and the sessions need neither. */
	private readonly broken = new Map<"projects" | "providers", string>();
	private rows: Row[] = [];
	private parents = new Map<string, Row>();
	private differ = false;
	private readonly changed = new vscode.EventEmitter<void>();
	readonly onDidChangeTreeData = this.changed.event;
	private readonly view: vscode.TreeView<Row>;
	private readonly clock: NodeJS.Timeout;
	private soon: NodeJS.Timeout | undefined;
	private leave = () => {};
	/** The session of the tab in front, which is marked in the view. */
	shown: string | null = null;
	/** Whether the first list is there. VS Code waits for it: told of a change now, it would throw away what it is just getting. */
	private listed = false;
	/** Whether VS Code was given the rows as they are now. Until then it can't find the one to be marked. */
	private given = false;
	/** Runs while VS Code is fetching, or was told just now. Told of a change while it fetches, it would forget the rows and then ask for
	 * what is under them. */
	private fetching: NodeJS.Timeout | undefined;
	/** It is to be told as soon as it is done. */
	private late = false;
	private told = Number.NEGATIVE_INFINITY;

	constructor(private readonly folder: vscode.Uri, private readonly program: Promise<Pick<Program, "backend" | "listen">>) {
		this.view = vscode.window.createTreeView("arbor.sessions", { treeDataProvider: this, showCollapseAll: true });
		this.clock = setInterval(() => this.view.visible && this.redraw(), MINUTE);
		this.view.onDidChangeVisibility(({ visible }) => visible && this.redraw());
		this.ready = this.begin();
		this.ready.catch(() => {});
	}

	/** Settled when the first list is there. */
	readonly ready: Promise<void>;

	private async begin(): Promise<void> {
		const { backend, listen } = await this.program;
		// Listening first: a session that changes while the list is on its way is newer than the list.
		const newer = new Set<string>();
		this.leave = listen((event) => {
			if (event.type === "session") newer.add(event.info.id);
			if (event.type === "sessionGone") newer.add(event.session);
			this.hear(event, backend);
		});
		const [sessions] = await Promise.all([backend.sessions(), this.ask("projects", backend), this.ask("providers", backend)]);
		for (const info of sessions) if (!newer.has(info.id)) this.sessions.set(info.id, info);
		this.draw();
		this.listed = true;
	}

	private hear(event: Event, backend: Program["backend"]): void {
		if (event.type === "session") {
			const before = this.sessions.get(event.info.id);
			this.sessions.set(event.info.id, event.info);
			if (before && shown(before) === shown(event.info)) return;
		} else if (event.type === "sessionGone") this.sessions.delete(event.session);
		else if (event.type !== "changed" || (event.what !== "projects" && event.what !== "providers")) return;
		// A file that is mended is a change too.
		else return void this.ask(event.what, backend).then(() => this.redraw());
		this.redraw();
	}

	/** Never fails: a broken file is named above the rows until it can be read again. */
	private async ask(what: "projects" | "providers", backend: Program["backend"]): Promise<void> {
		try {
			if (what === "projects") this.projects = await backend.projects();
			else {
				const [known, providers] = await Promise.all([backend.knownProviders(), backend.providers()]);
				this.icons = new Map(providers.map((one) => [one.id, iconOf(one, known.find(({ id }) => id === one.known))]));
			}
			this.broken.delete(what);
		} catch (error) {
			this.broken.set(what, error instanceof Error ? error.message : String(error));
		}
	}

	private redraw(): void {
		this.soon ??= setTimeout(() => this.draw(), REST);
	}

	private draw(): void {
		clearTimeout(this.soon);
		this.soon = undefined;
		const all = [...this.sessions.values()];
		const waiting = all.filter(({ state }) => state === "waitsForYou").length;
		const tooltip = waiting === 1 ? "1 session waits for you" : `${waiting} sessions wait for you`;
		this.view.message = [...this.broken.values()].join("\n") || undefined;
		this.view.badge = waiting ? { value: waiting, tooltip } : undefined;
		this.differ = new Set(all.map((info) => this.icons.get(info.model?.provider ?? "")).filter(Boolean)).size > 1;
		this.rows = rowsOf(all, this.projects);
		this.parents.clear();
		const note = (row: Row) => row.rows.forEach((under) => {
			this.parents.set(under.id, row);
			note(under);
		});
		this.rows.forEach(note);
		this.given = false;
		if (this.listed) this.tell();
	}

	private tell(): void {
		this.late = this.fetching !== undefined;
		if (this.late) return;
		this.told = performance.now();
		this.rest(GATHERS);
		this.changed.fire();
	}

	/** VS Code is told of nothing for this time: it was given rows and may ask for more, or it was told just now. */
	private rest(time: number): void {
		clearTimeout(this.fetching);
		this.fetching = setTimeout(() => {
			this.fetching = undefined;
			if (this.late) this.tell();
			else this.mark(this.shown);
		}, Math.max(time, this.told + GATHERS - performance.now()));
	}

	/** Marks the row of the session whose tab is in front, once VS Code has it; the keyboard stays where it is. */
	mark(session: string | null): void {
		this.shown = session;
		const row = session === null ? undefined : this.row(session);
		if (!row || !this.given || this.fetching || !this.view.visible || this.view.selection[0]?.id === row.id) return;
		this.view.reveal(row, { select: true, focus: false }).then(undefined, () => {});
	}

	private row(session: string, rows = this.rows): Row | undefined {
		for (const row of rows) {
			const found = row.type === "session" && row.info.id === session ? row : this.row(session, row.rows);
			if (found) return found;
		}
		return undefined;
	}

	get selected(): Row | undefined {
		return this.view.selection[0];
	}

	/** Every session, from the top of the view down. */
	list(): SessionInfo[] {
		return inOrder(this.rows);
	}

	/** How many sub sessions a row has, all the way down. */
	under(row: Row): number {
		return inOrder(row.rows).length;
	}

	/** Its name for people. */
	title(info: SessionInfo): string {
		return info.title || "New session";
	}

	/** The mark of what it does; at rest its provider's, when the sessions run on more than one. */
	icon({ state, model }: SessionInfo): vscode.Uri {
		const provider = this.differ ? this.icons.get(model?.provider ?? "") : undefined;
		return vscode.Uri.joinPath(this.folder, "icons", `${state === "idle" && provider ? provider : state}.svg`);
	}

	async getChildren(row?: Row): Promise<Row[]> {
		if (!row) await this.ready;
		this.rest(row ? REST : FETCH);
		if (row) return row.rows;
		this.given = true;
		this.late = false;
		return this.rows;
	}

	getParent(row: Row): Row | undefined {
		return this.parents.get(row.id);
	}

	getTreeItem(row: Row): vscode.TreeItem {
		const { None, Collapsed, Expanded } = vscode.TreeItemCollapsibleState;
		const item = new vscode.TreeItem("", row.rows.length ? Expanded : None);
		item.id = row.id;
		if (row.type === "group") {
			item.label = row.name;
			if (row.name === "Older") item.collapsibleState = Collapsed;
		} else if (row.type === "project") {
			item.label = row.project.name;
			item.iconPath = new vscode.ThemeIcon("root-folder");
			item.tooltip = row.project.folder;
			// Without it a screen reader reads the tooltip in place of the row.
			item.accessibilityInformation = { label: row.project.name };
			item.contextValue = "project";
		} else if (row.type === "job") {
			const { kind, title, since, until, log } = row.job;
			item.label = title;
			item.iconPath = new vscode.ThemeIcon(kind === "timer" ? "watch" : "terminal");
			item.description = until ? new Date(until).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" }) : ago(since);
			item.contextValue = "job";
			if (log) item.command = { command: "vscode.open", title: "Open its output", arguments: [vscode.Uri.file(log)] };
		} else {
			const { info } = row;
			const model = info.model?.model;
			const words = [WORDS[info.state], this.differ && model, info.asking === "bypass" && "bypass", ago(info.updated)];
			const used = `Last used ${new Date(info.updated).toLocaleString()}`;
			if (info.state === "idle" && row.rows.length) item.collapsibleState = Collapsed;
			item.label = this.title(info);
			item.description = words.filter(Boolean).join(" · ");
			item.tooltip = [this.title(info), info.folder, model, used].filter(Boolean).join("\n");
			item.accessibilityInformation = { label: [item.label, ...words].filter(Boolean).join(", ") };
			item.iconPath = this.icon(info);
			item.contextValue = `session.${info.recorded ? "recorded" : info.state === "working" ? "working" : "rests"}`;
			item.command = { command: "arbor.open", title: "Open", arguments: [row] };
		}
		return item;
	}

	dispose(): void {
		this.leave();
		clearInterval(this.clock);
		clearTimeout(this.soon);
		clearTimeout(this.fetching);
		this.view.dispose();
		this.changed.dispose();
	}
}
