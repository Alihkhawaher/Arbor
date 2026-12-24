/** A made-up VS Code and a made-up program, for the tests of this folder. It has no tests of its own. */

import { mock } from "bun:test";
import { homedir } from "node:os";
import { join } from "node:path";
import type { Backend, Event, KnownProvider, NewSession, Project, Provider, Schedule, SessionInfo, ToPage } from "../api";
import { madeUpSession, tempFolder } from "../testing";
import type { Arbor } from "../program";

declare module "bun:test" {
	export const mock: { module(name: string, make: () => unknown): void };
}

/** The extension looks for Arbor's folder there: never the real one, whatever shell the tests are started in. */
export const home = tempFolder();
process.env.HOME = process.env.USERPROFILE = home;
if (homedir() !== home) throw new Error("The tests would run in the real home folder.");
/** These name the user's own folders, and so does the system, whatever the home folder is. */
for (const name of ["OneDrive", "OneDriveConsumer", "OneDriveCommercial"]) process.env[name] = join(home, name);
export const { documentFolders } = { ...(await import("./documents")) };
mock.module("./documents", () => ({ documentFolders: async () => [home, join(home, "Documents")] }));

type Hear = (value: never) => unknown;
class Emitter {
	private readonly hearing = new Set<Hear>();
	event = (hear: Hear) => {
		this.hearing.add(hear);
		return { dispose: () => void this.hearing.delete(hear) };
	};
	fire = (value?: unknown) => {
		for (const hear of [...this.hearing]) hear(value as never);
	};
	dispose() {}
}

export class Uri {
	constructor(readonly scheme: string, readonly path: string, readonly query = "") {}
	static file(path: string) {
		const plain = path.replaceAll("\\", "/");
		return new Uri("file", plain.startsWith("/") ? plain : `/${plain}`);
	}
	static joinPath(uri: Uri, ...more: string[]) {
		return new Uri(uri.scheme, [uri.path, ...more].join("/"), uri.query);
	}
	get fsPath() {
		return process.platform === "win32" ? this.path.slice(1).replaceAll("/", "\\") : this.path;
	}
	with({ scheme = this.scheme, query = this.query }) {
		return new Uri(scheme, this.path, query);
	}
	toString() {
		return `${this.scheme}://${this.path}${this.query && `?${this.query}`}`;
	}
}

/** One tab. The test is its page: `ask` asks as `connect` does, `got` is what came. */
export class Panel {
	title = "";
	iconPath: Uri | undefined;
	visible = true;
	viewColumn = 1;
	active = false;
	disposed = false;
	revealed = 0;
	readonly got: ToPage[] = [];
	private readonly state = new Emitter();
	private readonly gone = new Emitter();
	private readonly messages = new Emitter();
	readonly onDidChangeViewState = this.state.event;
	readonly onDidDispose = this.gone.event;
	readonly loads: string[] = [];
	readonly webview;
	private last = 0;

	constructor(readonly viewType: string) {
		const panel = this;
		this.webview = {
			options: {} as { localResourceRoots?: Uri[]; enableScripts?: boolean },
			cspSource: "https://made.up",
			onDidReceiveMessage: this.messages.event,
			asWebviewUri: (uri: Uri) => `https://made.up${uri.path}`,
			postMessage: async (message: ToPage) =>
				panel.visible && !panel.disposed && !!panel.got.push(JSON.parse(JSON.stringify(message))),
			set html(text: string) {
				panel.loads.push(text);
			},
		};
	}
	/** What the page keeps to tell which tab it is. */
	get id() {
		return /setState\("([^"]+)"\)/.exec(this.loads.at(-1) ?? "")![1];
	}
	show(visible: boolean, active = visible) {
		this.visible = visible;
		this.active = active;
		if (active) for (const other of code.panels) if (other !== this) other.active = false;
		this.state.fire({ webviewPanel: this });
	}
	reveal() {
		this.revealed++;
		this.show(true);
	}
	dispose() {
		if (this.disposed) return;
		this.disposed = true;
		this.gone.fire();
	}
	async ask(of: string, call: string, ...args: unknown[]): Promise<unknown> {
		const ask = ++this.last;
		this.messages.fire({ ask, of, call, args });
		for (let tries = 0; tries < 200; tries++) {
			const answer = this.got.find((message) => "answer" in message && message.answer === ask);
			if (answer) {
				if ("error" in answer) throw new Error(answer.error);
				return (answer as { value: unknown }).value;
			}
			await pause(1);
		}
		throw new Error(`No answer to ${of}.${call}`);
	}
	events = () => this.got.flatMap((message) => ("event" in message ? [message.event] : []));
}

export const pause = (ms: number) => new Promise((done) => setTimeout(done, ms));
export async function until(what: () => unknown): Promise<void> {
	for (let tries = 0; !what(); tries++) {
		if (tries > 400) throw new Error(`It never came: ${what}`);
		await pause(5);
	}
}

/** What VS Code did, and what the user answers. */
export const code = {
	panels: [] as Panel[],
	ran: [] as unknown[][],
	said: [] as string[],
	/** What the box for saving a file was given. */
	saves: [] as object[],
	/** Texts that were opened. */
	shown: [] as string[],
	/** The answers to the next boxes and lists, in order. */
	answers: [] as unknown[],
	commands: new Map<string, (...args: unknown[]) => unknown>(),
	serializer: null as null | { deserializeWebviewPanel(panel: Panel, state: unknown): Promise<void> },
	texts: new Map<string, { provideTextDocumentContent(uri: Uri): Promise<string> }>(),
	view: null as null | {
		treeDataProvider: any; badge?: { value: number }; message?: string; visible: boolean; selection: { id: string }[];
		has: { id: string; info?: { title: string } }[]; lost: number
	},
	/** How many ms it takes from the top rows to what is under them. */
	fetches: 90,
	editor: undefined as unknown,
	clipboard: "",
	selectedInTerminal: "",
	settings: {} as Record<string, unknown>,
	/** From the opened folder's own .vscode/settings.json. */
	folderSettings: {} as Record<string, unknown>,
	groups: [] as unknown[],
	/** Told `{ closed }` when tabs were closed. */
	closing: new Emitter(),
	/** What VS Code's own commands do, where a test needs it. */
	does: {} as Record<string, (...args: never[]) => unknown>,
	run: (name: string, ...args: unknown[]) => Promise.resolve(code.commands.get(name)?.(...args)),
};

class TreeItem {
	constructor(public label: string, public collapsibleState: number) {}
}
const nothing = { dispose() {} };
const answer = async () => code.answers.shift();
mock.module("vscode", () => ({
	Uri, TreeItem, EventEmitter: Emitter,
	ThemeIcon: class { constructor(readonly id: string) {} },
	Position: class { constructor(readonly line: number, readonly character: number) {} },
	Range: class { constructor(readonly start: unknown, readonly end: unknown) {} },
	TabInputWebview: class { constructor(readonly viewType: string) {} },
	CodeAction: class { constructor(readonly title: string, readonly kind: unknown) {} },
	CodeActionKind: { QuickFix: "quickfix" },
	TreeItemCollapsibleState: { None: 0, Collapsed: 1, Expanded: 2 },
	ViewColumn: { Active: -1, Beside: -2 },
	window: {
		/**
		 * As VS Code does it: the first change counts at once, and those within 200 ms of another when none has come for so long. It
		 * throws away the rows, fetches the top ones a little later and then what is under the open ones, and it marks only one that
		 * it has. `lost`: how often it was asked for one that was thrown away.
		 */
		createTreeView: (_: string, options: { treeDataProvider: any }) => {
			const { treeDataProvider: rows } = options;
			const under = async (row: unknown): Promise<void> => {
				if (rows.getTreeItem(row).collapsibleState !== 2) return;
				if (!view.has.includes(row)) return void view.lost++;
				const more = await rows.getChildren(row);
				view.has.push(...more);
				await Promise.all(more.map(under));
			};
			const fetch = async () => {
				const top = (view.has = [...(await rows.getChildren())]);
				await pause(code.fetches);
				await Promise.all(top.map(under));
			};
			let quiet: NodeJS.Timeout | undefined;
			let more = false;
			const anew = () => {
				view.has = [];
				setTimeout(fetch, 20);
			};
			rows.onDidChangeTreeData(() => {
				if (quiet) more = true;
				else anew();
				clearTimeout(quiet);
				quiet = setTimeout(() => {
					quiet = undefined;
					if (more) anew();
					more = false;
				}, 200);
			});
			const view = {
				...options, visible: true, has: [] as unknown[], selection: [] as unknown[], lost: 0,
				onDidChangeVisibility: new Emitter().event, dispose() {},
				async reveal(row: unknown) {
					let top = row;
					for (let over = row; over; over = rows.getParent(over)) top = over;
					if (view.has.includes(top)) return void (view.selection = [row]);
					view.lost++;
					throw new Error("Cannot resolve tree item");
				},
			};
			setTimeout(() => fetch().catch(() => {}));
			return (code.view = view as never);
		},
		createWebviewPanel: (type: string) => {
			const panel = new Panel(type);
			code.panels.push(panel);
			panel.show(true);
			return panel;
		},
		registerWebviewPanelSerializer: (_: string, serializer: never) => ((code.serializer = serializer), nothing),
		showErrorMessage: async (words: string) => void code.said.push(words),
		showInformationMessage: async (words: string, ...buttons: string[]) =>
			(code.said.push(words), buttons.length ? answer() : undefined),
		showTextDocument: async ({ content }: { content: string }) => void code.shown.push(content),
		showWarningMessage: async (words: string) => (code.said.push(words), answer()),
		showInputBox: answer,
		showQuickPick: async (items: { label: string }[]) => {
			const wanted = await answer();
			return items.find(({ label }) => label === wanted);
		},
		showOpenDialog: async () => ((picked) => picked && [Uri.file(String(picked))])(await answer()),
		showSaveDialog: async (options: object) => (code.saves.push(options), ((picked) => picked && Uri.file(String(picked)))(await answer())),
		get activeTextEditor() { return code.editor; },
		tabGroups: { get all() { return code.groups; }, onDidChangeTabs: code.closing.event },
	},
	workspace: {
		workspaceFolders: [{ uri: Uri.file("/work") }],
		registerTextDocumentContentProvider: (scheme: string, provider: never) => (code.texts.set(scheme, provider), nothing),
		asRelativePath: (path: string) => path,
		openTextDocument: async (what: object) => what,
		getConfiguration: () => ({
			get: (key: string) => code.settings[key] ?? code.folderSettings[key],
			inspect: (key: string) => ({ globalValue: code.settings[key], workspaceValue: code.folderSettings[key] }),
		}),
	},
	languages: { registerCodeActionsProvider: () => nothing },
	commands: {
		registerCommand: (name: string, run: never) => (code.commands.set(name, run), nothing),
		executeCommand: async (...all: unknown[]) => {
			code.ran.push(all);
			await code.does[String(all[0])]?.(...(all.slice(1) as never[]));
			if (all[0] === "workbench.action.terminal.copySelection") code.clipboard = code.selectedInTerminal;
		},
	},
	env: { clipboard: { readText: async () => code.clipboard, writeText: async (words: string) => void (code.clipboard = words) } },
}));

/** What outlives a window: VS Code's stores. */
export function memento(kept = new Map<string, string>()) {
	return {
		kept,
		keys: () => [...kept.keys()],
		get: (key: string) => (kept.has(key) ? JSON.parse(kept.get(key)!) : undefined),
		update: async (key: string, value: unknown) =>
			void (value === undefined ? kept.delete(key) : kept.set(key, JSON.stringify(value))),
	};
}
export function madeUpContext(workspaceState = memento(), globalState = memento()) {
	return {
		subscriptions: [] as { dispose(): void }[], workspaceState, globalState, extensionUri: Uri.file("/extension"),
		globalStorageUri: Uri.file(tempFolder()), extension: { id: "arbor.arbor", packageJSON: { version: "9.9.9" } },
		secrets: { get: async () => undefined, store: async () => {} },
	} as never;
}

export const KNOWN: KnownProvider[] = [
	{ id: "custom", name: "Own", about: "", local: true, keyPage: "", fields: [field("url", true), field("key", false, true)] },
	{ id: "anthropic", name: "Anthropic", about: "", local: false, keyPage: "", fields: [field("key", true, true)] },
	{
		id: "bedrock", name: "Bedrock", about: "", local: false, keyPage: "",
		fields: [field("region", true), field("token", false, true)],
	},
];
function field(key: string, required: boolean, secret = false) {
	return { key, label: key, help: "", default: "", required, secret, choices: [] };
}

export function madeUpProgram(sessions: Partial<SessionInfo>[] = []) {
	const hearing = new Set<(event: Event) => void>();
	const made = {
		sessions: new Map(sessions.map((one) => [one.id!, madeUpSession({ state: "idle", ...one })])),
		projects: [] as Project[],
		providers: [] as Provider[],
		secrets: {} as Record<string, unknown>,
		set: {} as Record<string, unknown>,
		mcp: {} as Record<string, unknown>,
		adopted: [] as Parameters<Arbor["adopt"]>[0][],
		files: [] as string[],
		schedules: [] as Schedule[],
		open: [] as string[],
		called: [] as unknown[][],
		closed: false,
		/** The system's keychain. */
		locked: false,
		tell: (event: Event) => hearing.forEach((hear) => hear(event)),
		change(id: string, fields: Partial<SessionInfo>) {
			const info = { ...made.sessions.get(id)!, ...fields };
			made.sessions.set(id, info);
			made.tell({ type: "session", info });
		},
	};
	const timed = (one: Schedule) => ({ ...one, words: `By ${one.when}`, next: null, last: null });
	const backend = {
		sessions: async () => [...made.sessions.values()],
		projects: async () => made.projects,
		knownProviders: async () => KNOWN,
		providers: async () => made.providers,
		create: async (_: NewSession) => madeUpSession(),
		change: async (id: string, change: object) => made.change(id, change),
		remove: async (id: string) => {
			made.sessions.delete(id);
			made.tell({ type: "sessionGone", session: id });
		},
		open: async (session: string) => (made.open.push(session), { session, rev: 0, items: [], more: false }),
		close: async (session: string) => void made.open.splice(made.open.indexOf(session), 1),
		stop: async (id: string) => void made.called.push(["stop", id]),
		stopJob: async (...args: unknown[]) => void made.called.push(["stopJob", ...args]),
		saveProject: async (project: Project) => {
			if (project.folder.includes("gone")) throw new Error(`There is no folder ${project.folder}.`);
			const saved = { ...project, id: project.id || `p${made.projects.length + 1}` };
			made.projects = [...made.projects.filter(({ id }) => id !== saved.id), saved];
			made.tell({ type: "changed", what: "projects" });
			return saved;
		},
		removeProject: async (id: string) => {
			made.projects = made.projects.filter((one) => one.id !== id);
			made.tell({ type: "changed", what: "projects" });
		},
		saveProvider: async (provider: Provider, secrets: object) => {
			if (made.locked) throw new Error("The keychain is locked.");
			made.providers.push(provider);
			made.secrets[provider.id] = secrets;
			return provider;
		},
		settings: async () => ({
			table: [
				{ key: "models.default", page: "", label: "", help: "", kind: { type: "model" }, default: "" },
				{ key: "media.ffmpeg", page: "", label: "", help: "", kind: { type: "text", lines: false }, default: "" },
				{ key: "rules.own", page: "", label: "", help: "", kind: { type: "text", lines: true }, default: "" },
			],
			values: { "models.default": "", "media.ffmpeg": "", "rules.own": "", ...made.set },
		}),
		set: async (key: string, value: unknown) => void (made.set[key] = value),
		keepFile: async (name: string) => (made.files.push(name), `/kept/${made.files.length}-${name}`),
		chatFile: async (id: string) => {
			if (!made.sessions.has(id)) throw new Error("This session is gone.");
			return { name: "Hats, 24 December.md", text: `# Hats\n\n${"Green. قبعة\n".repeat(3)}` };
		},
		templates: async () => [{ id: "shop", title: "", about: "", recorded: true }],
		useTemplate: async (id: string, look: boolean) =>
			(made.called.push(["useTemplate", id, look]), madeUpSession({ id: "example" })),
	} as unknown as Backend;
	const program = {
		backend, problems: [], listen: (hear: (event: Event) => void) => (hearing.add(hear), () => void hearing.delete(hear)),
		workspace: { change: async (_: string, path: string) => ({ before: `before ${path}`, after: null }) },
		mcp: {
			list: async () => Object.keys(made.mcp).map((name) => ({ name })),
			save: async (name: string, config: unknown) => void (made.mcp[name] = config),
		},
		schedules: {
			list: async () => made.schedules.map(timed),
			read: async (when: Schedule["when"]) => {
				if (typeof when === "string" && !/^([\d*/,-]+ ){4}[\d*/,-]+$/.test(when)) throw new Error("Five fields are needed.");
				return timed({ when } as Schedule);
			},
			save: async (schedule: Schedule) => {
				if (made.locked) throw new Error("The disk is full.");
				made.schedules.push(schedule);
				return timed(schedule);
			},
		},
		adopt: async (past: never) => void made.adopted.push(past),
		close: async () => void (made.closed = true),
	} as unknown as Arbor;
	return { made, hearing, program };
}
