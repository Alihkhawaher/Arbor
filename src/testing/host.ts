import type { Event, Host, Item, Job, Message, NewSession, Origin, Secrets, SessionInfo, SettingValue, ToolContext } from "../api";
import { tempFolder } from "./folder";
import { MODEL, PROVIDER } from "./models";

export function madeUpSession(fields: Partial<SessionInfo> = {}): SessionInfo {
	return {
		id: "one", title: "One", folder: "", project: null, state: "working", origin: { by: "user" }, parent: null,
		model: { provider: PROVIDER.id, model: MODEL.id }, thinking: "default", mode: "act", asking: "auto", web: true, browser: true, limit: null, stays: null, whenFull: "summary", commands: false, created: 0, updated: 0,
		usage: null, now: null, jobs: [], queued: [], recorded: false, ...fields,
	};
}

export interface MadeUpHost extends Host {
	/** To change while a test runs. */
	settings: Record<string, SettingValue>;
	vault: Map<string, string>;
	list: SessionInfo[];
	/** What `items` gives, by the session. */
	chats: Record<string, Item[]>;
	/** Lasting answers, as "session key". */
	yes: Set<string>;
	files: string[];
	/** What `complete` answers, one after the other. */
	answers: string[];
	/** What was asked of it, in order. */
	sent: { session: string; message: Message; from: Origin }[];
	started: { session: NewSession; message: Message; from: Origin }[];
	jobs: { session: string; job: Job; stop(): void; allow?(): Promise<void> }[];
	notes: string[];
	told: Event[];
}

/** What a vault does besides its secrets: texts that open only by the name they were sealed with, and what is done once. */
export function madeUpSeals(): Pick<Secrets, "sealed" | "unsealed" | "once"> {
	const done = new Map<string, number>();
	return {
		sealed: async (name, value) => `sealed ${JSON.stringify([name, value])}`,
		unsealed: async (name, sealed) => {
			const [of, value] = sealed.startsWith("sealed ") ? JSON.parse(sealed.slice(7)) : [];
			return of === name ? value : null;
		},
		async once(name, work) {
			if (!done.has(name)) await work();
			done.set(name, done.get(name) ?? Date.now());
			return done.get(name)!;
		},
	};
}

/** A vault that asks nothing. A key stands under its name, another field as "name field". */
export const madeUpSecrets = (vault: Map<string, string>): Secrets => ({
	get: async (name) => vault.get(name) ?? null,
	set: async (name, value) => void (value === null ? vault.delete(name) : vault.set(name, value)),
	names: async () => [...vault.keys()],
	hide: async (text) => [...vault.values()].reduce((left, value) => left.replaceAll(value, "[secret]"), text),
	standsIn: async (text) => [...vault].flatMap(([name, value]) => (value && text.includes(value) ? [{ from: text.indexOf(value), to: text.indexOf(value) + value.length, what: `the key “${name}”` }] : [])),
	...madeUpSeals(),
	whenOpen: () => {},
	fits: async () => [],
	signIn: async () => "new",
	take: async (_context, { name, fields }) =>
		Object.fromEntries(fields.flatMap((field) => {
			const value = vault.get(field === "value" ? name : `${name} ${field}`);
			return value === undefined ? [] : [[field, value]];
		})),
});

/** An engine for tests of one part: it keeps what is asked of it and does nothing else. */
export function madeUpHost(given: Partial<Pick<MadeUpHost, "settings" | "list" | "answers" | "data">> = {}): MadeUpHost {
	const vault = new Map<string, string>();
	const host: MadeUpHost = {
		data: given.data ?? tempFolder(),
		settings: given.settings ?? {},
		list: given.list ?? [madeUpSession()],
		answers: given.answers ?? [],
		vault,
		chats: {},
		yes: new Set(),
		files: [],
		sent: [],
		started: [],
		jobs: [],
		notes: [],
		told: [],
		secrets: madeUpSecrets(vault),
		setting(key) {
			if (!(key in host.settings)) throw new Error(`The test gives no setting "${key}".`);
			return host.settings[key];
		},
		set: (key, value) => void (host.settings[key] = value),
		sessions: () => host.list,
		projects: () => [],
		items: async (session) => structuredClone(host.chats[session] ?? []),
		send: async (session, message, from) => void host.sent.push({ session, message, from }),
		async start(session, message, from) {
			host.started.push({ session, message, from });
			const made = madeUpSession({ ...session, id: `started-${host.started.length}`, origin: from });
			host.list.push(made);
			return made;
		},
		addJob(session, job, stop, allow) {
			const entry = { session, job, stop, allow };
			host.jobs.push(entry);
			return () => void (host.jobs = host.jobs.filter((other) => other !== entry));
		},
		note: (_session, text) => void host.notes.push(text),
		userDid: () => {},
		allowed: (session, key) => host.yes.has(`${session} ${key}`),
		attached: () => host.files,
		async complete() {
			const answer = host.answers.shift();
			if (answer === undefined) throw new Error("The test gives no more answers of a model.");
			return answer;
		},
		providers: () => [PROVIDER],
		server: async (provider) => (provider === PROVIDER.id ? { provider: PROVIDER, secrets: {} } : null),
		models: async () => [MODEL],
		keyed: async () => [],
		setKey: async (_id, _address, _has, write) => write(),
		tell: (event) => void host.told.push(event),
	};
	return host;
}

export interface MadeUpContext extends ToolContext {
	host: MadeUpHost;
	/** What the tool showed while it ran. */
	shown: string;
	/** What it asked the user. */
	asked: string[];
	/** The user's answers, one after the other; none left: the turn was stopped. */
	replies: string[];
	/** What it told the history, in order. */
	told: Parameters<ToolContext["did"]>[0][];
	stop(): void;
}

/** For one call of a tool, in a new empty folder when none is given. */
export function madeUpContext(session: Partial<SessionInfo> = {}, host = madeUpHost()): MadeUpContext {
	const stopper = new AbortController();
	const reply = (question: string) => {
		context.asked.push(question);
		return context.replies.shift() ?? null;
	};
	const context: MadeUpContext = {
		session: madeUpSession({ ...session, folder: session.folder ?? tempFolder() }),
		foreign: false,
		outside: false,
		signal: stopper.signal,
		host,
		shown: "",
		asked: [],
		replies: [],
		told: [],
		stop: () => stopper.abort(),
		output: (text) => void (context.shown += text),
		ask: async (question) => reply(question),
		async askSecret(name, why) {
			const value = reply(why);
			if (value !== null) host.vault.set(name, value);
			return value !== null;
		},
		askUse: async ({ label }) => reply(label) === "yes",
		did: (what) => void context.told.push(what),
	};
	return context;
}
