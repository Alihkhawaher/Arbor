/** What VS Code itself has to know of the sessions, also while no page is open: the tabs' names and marks, the number at the icon, the lists. */

import * as vscode from "vscode";
import { type Event, inOrder, type KnownProvider, type Program, type Project, type Provider, type SessionInfo } from "../api";
import { nearby } from "../net";

export class Known {
	readonly sessions = new Map<string, SessionInfo>();
	projects: Project[] = [];
	/** Whether the first list is there. */
	listed = false;
	/** Settled when it is. */
	readonly ready: Promise<void>;
	/** The icon of each provider, by its id. */
	private icons = new Map<string, string>();
	private leave = () => {};

	/** `heard` comes after each event, when this knows it already. */
	constructor(
		private readonly folder: vscode.Uri,
		private readonly program: Promise<Pick<Program, "backend" | "listen">>,
		private readonly heard: (event: Event) => void,
	) {
		this.ready = this.begin();
		this.ready.catch(() => {});
	}

	private async begin(): Promise<void> {
		const { backend, listen } = await this.program;
		// Listening first: a session that changes while the list is on its way is newer than the list.
		const newer = new Set<string>();
		this.leave = listen((event) => {
			if (event.type === "session") {
				newer.add(event.info.id);
				this.sessions.set(event.info.id, event.info);
			} else if (event.type === "sessionGone") {
				newer.add(event.session);
				this.sessions.delete(event.session);
			} else if (event.type === "changed" && (event.what === "projects" || event.what === "providers")) void this.ask(event.what, backend);
			this.heard(event);
		});
		const [sessions] = await Promise.all([backend.sessions(), this.ask("projects", backend), this.ask("providers", backend)]);
		for (const info of sessions) if (!newer.has(info.id)) this.sessions.set(info.id, info);
		this.listed = true;
	}

	/** Never fails: of a broken file counts what was read before, and the side bar says what is wrong with it. */
	private async ask(what: "projects" | "providers", backend: Program["backend"]): Promise<void> {
		try {
			if (what === "projects") this.projects = await backend.projects();
			else {
				const [known, providers] = await Promise.all([backend.knownProviders(), backend.providers()]);
				this.icons = new Map(providers.map((one) => [one.id, iconOf(one, known.find(({ id }) => id === one.known))]));
			}
		} catch {}
	}

	/** Every session, in the order of the side bar. */
	list(): SessionInfo[] {
		return inOrder([...this.sessions.values()], this.projects);
	}

	/** How many wait for the user. */
	waiting(): number {
		let count = 0;
		for (const { state } of this.sessions.values()) if (state === "waitsForYou") count++;
		return count;
	}

	/** Its name for people. */
	title(info: SessionInfo): string {
		return info.title || "New session";
	}

	/** The mark of what it does; at rest its provider's, when the sessions run on more than one. */
	icon({ state, model }: SessionInfo): vscode.Uri {
		const own = state === "idle" ? this.icons.get(model?.provider ?? "") : undefined;
		const differ = own && [...this.sessions.values()].some((info) => (this.icons.get(info.model?.provider ?? "") ?? own) !== own);
		return vscode.Uri.joinPath(this.folder, "icons", `${differ ? own : state}.svg`);
	}

	dispose(): void {
		this.leave();
	}
}

const FAMILIES: [RegExp, string][] = [
	[/omni/, "omni"], [/anthropic|claude/, "claude"], [/openrouter/, "openrouter"], [/openai|azure/, "openai"],
	[/google|gemini|vertex/, "gemini"],
];

/** The icon a provider is shown with: `icons/<name>.svg`. */
export function iconOf(provider: Provider, known: KnownProvider | undefined): string {
	const family = FAMILIES.find(([words]) => words.test(provider.known))?.[1];
	if (family) return family;
	return known?.local || nearby(provider.values.url ?? "") ? "local" : "cloud";
}
