/**
 * Puts the parts of Arbor together: the only place that does, so the extension and the command line are the same program. A part
 * that can't be opened leaves a gap that says why; without the vault or the engine there is nothing to open.
 */

import { join } from "node:path";
import type { Accounts, Browser, Checkpoints, CommandRunner, Engine, Files, Host, Memory, Notices, Privacy, Program, Provider, Schedules, SessionInfo, ToolSource, Workspace } from "../api";
import { type Given as ConnectGiven, openConnect } from "../connect";
import { NEWS, openEngine, tellNews } from "../engine";
import { openExtras } from "../extras";
import { models } from "../models";
import { openTools } from "../tools";

export { GUIDE, NEWS } from "../engine";
export { oldFolder } from "./old";

export interface Given extends Omit<ConnectGiven, "files" | "version"> {
	/** Where the files are that a part brings along, by the part's name. */
	files(part: string): string;
	/** It ends after one turn or less, so the user's timers aren't its to take. */
	once?: boolean;
	/** The plain terminal: it shows only the sessions that are open in it, so it begins and wakes no others. */
	chat?: boolean;
}

export interface Arbor extends Omit<Program, "shell">, Pick<Engine, "adopt"> {
	/** What couldn't be opened, a sentence for the user each. */
	problems: string[];
	/** Ends every turn, then the parts, the vault last. All is on the disk when it is done. */
	close(): Promise<void>;
}

const PARTS = { models: (folder: string) => models(undefined, undefined, folder), openConnect, openTools, openExtras, openEngine };

/** `parts` is for tests. */
export async function openArbor({ data, files, openLink, old, once, chat }: Given, parts = PARTS): Promise<Arbor> {
	const problems: string[] = [];
	const tryTo = <T>(name: string, open: () => T): T | string => {
		try {
			return open();
		} catch (error) {
			const problem = failed(name, error);
			problems.push(problem);
			return problem;
		}
	};
	const need = async <T>(name: string, open: () => T | Promise<T>): Promise<T> => {
		try {
			return await open();
		} catch (error) {
			throw new Error(failed(name, error), { cause: error });
		}
	};

	const connect = await need("The vault", () => parts.openConnect({ data, files: files("connect"), openLink, old, version: NEWS[0].version }));
	const tools = tryTo("What works on files", () => parts.openTools({ data, files: files("tools"), servers: () => connect.servers() }));
	const extras = tryTo("The memory, the browser and the timers", () => parts.openExtras(data, old, once, chat));

	// A chat's tools begin with those that are always the same, so that a server's cache holds longest.
	const sources = [
		typeof tools !== "string" && guarded("What works on files", tools.source, problems),
		typeof extras !== "string" && guarded("The memory, the browser or the timers", extras.source, problems),
		// The others may still need a secret while they end, so the vault isn't the engine's to close.
		{ ...guarded("The vault, the MCP servers or the connectors", connect.source, problems), stop: undefined },
	].filter((source) => source !== false);
	const endConnect = () => connect.source.stop?.().catch((error) => console.error(`A part of Arbor didn't end well: ${reason(error)}`));

	const servers = parts.models(join(data, "accounts"));
	const { accounts } = servers;
	let engine: Engine;
	try {
		engine = await need("The engine", () => parts.openEngine({
			data, once, models: servers, secrets: connect.secrets, sources, checkpoints: typeof tools === "string" ? noCheckpoints(tools) : tools.checkpoints,
			commands: typeof tools === "string" ? gap<CommandRunner>(tools) : tools.commands,
			// Nothing goes to an adviser that couldn't be looked through.
			findPrivate: typeof tools === "string" ? () => Promise.reject(new Error(tools)) : tools.findPrivate,
		}));
	} catch (error) {
		await Promise.allSettled(sources.map((source) => source.stop?.()));
		await endConnect();
		throw error;
	}

	if (typeof extras !== "string") {
		const { heard, notices } = extras;
		engine.listen(heard);
		// Only a word to the user: Arbor runs without it. A script has nobody who would read it.
		if (!once) void engine.backend.sessions().then((all) => tellNews(data, all.length > 0, notices)).catch((error) => console.error(`What is new could not be told: ${reason(error)}`));
	}
	/** With a new sign-in, which ends when it ends: the page that began it may be gone by then. */
	const save = async (given: Provider, account: string) => {
		if (given.id && !(await engine.backend.providers()).some(({ id }) => id === given.id)) throw new Error("This provider was removed meanwhile.");
		return engine.backend.saveProvider({ ...given, account }, {});
	};
	let closed: Promise<void> | null = null;
	return {
		backend: engine.backend, accounts: accounts ? { ...accounts, start: (given) => accounts.start(given, (account) => save(given, account)) } : gap<Accounts>("There are no accounts here."), history: engine.history, listen: engine.listen, adopt: engine.adopt, problems,
		vault: connect.vault, vaultSync: connect.vaultSync, mcp: connect.mcp, connectors: connect.connectors, media: connect.media,
		workspace: typeof tools === "string" ? gap<Workspace>(tools) : tools.workspace,
		files: typeof tools === "string" ? gap<Files>(tools) : tools.files,
		privacy: typeof tools === "string" ? gap<Privacy>(tools) : tools.privacy,
		memory: typeof extras === "string" ? gap<Memory>(extras) : extras.memory,
		browser: typeof extras === "string" ? gap<Browser>(extras) : extras.browser,
		schedules: typeof extras === "string" ? gap<Schedules>(extras) : extras.schedules,
		notices: typeof extras === "string" ? gap<Notices>(extras) : extras.notices,
		close: () => (closed ??= engine.close().finally(endConnect)),
	};
}

const reason = (error: unknown) => (error instanceof Error ? error.message : String(error));
const failed = (name: string, error: unknown) => `${name} could not be opened: ${reason(error)}`;

/** Stands in for what isn't there: every call fails with the reason. */
const gap = <T extends object>(problem: string) =>
	new Proxy({} as T, {
		// Whoever waits for a promise that gives this looks for `then`.
		get: (_, call) => (typeof call === "symbol" || call === "then" ? undefined : () => Promise.reject(new Error(problem))),
	});

/** A turn goes on without a copy of the files, and the chat says so. */
const noCheckpoints = (problem: string): Checkpoints => ({
	make: async () => `No checkpoint was made. ${problem}`,
	restore: () => Promise.reject(new Error(problem)),
	undo: () => Promise.reject(new Error(problem)),
	look: () => Promise.reject(new Error(problem)),
	forget: async () => {},
	changedIn: async () => null,
	bringBack: async () => ({ can: false, says: problem, change: "" }),
});

/** A part that fails later on takes neither the engine nor a turn along: it has no tools then, and the chat says why, once. */
function guarded(name: string, source: ToolSource, problems: string[]): ToolSource {
	let host: Host | null = null;
	const said = new Set<string>();
	const say = ({ id }: SessionInfo, error: unknown) => {
		const text = `${name} can't be used: ${reason(error)}`;
		if (!said.has(`${id} ${text}`)) host?.note(id, text);
		said.add(`${id} ${text}`);
	};
	/** Where there is no chat that could say it. The other parts hear of it all the same. */
	const quietly = (tell: () => void) => {
		try {
			if (host) tell();
		} catch (error) {
			console.error(`${name} failed: ${reason(error)}`);
		}
	};
	return {
		settings: source.settings,
		start(given) {
			try {
				source.start?.(given);
				host = given;
			} catch (error) {
				problems.push(failed(name, error));
			}
		},
		async ready(session) {
			try {
				if (host) await source.ready?.(session);
			} catch (error) {
				say(session, error);
			}
		},
		tools(session) {
			try {
				return host ? source.tools(session) : [];
			} catch (error) {
				say(session, error);
				return [];
			}
		},
		async prompt(session) {
			try {
				return (host && (await source.prompt?.(session))) || "";
			} catch (error) {
				say(session, error);
				return "";
			}
		},
		turnEnded(session, items) {
			try {
				if (host) source.turnEnded?.(session, items);
			} catch (error) {
				say(session, error);
			}
		},
		sessionGone: (session) => quietly(() => source.sessionGone?.(session)),
		switched: (session) => quietly(() => source.switched?.(session)),
		changed: (what) => quietly(() => source.changed?.(what)),
		stop: async () => source.stop?.(),
	};
}
