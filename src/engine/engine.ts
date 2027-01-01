/** What the parts of the engine share: sessions and their states, the way of a message into one, and what tools may ask (`Host`). */

import { existsSync, mkdirSync, readdirSync, rmSync, statSync } from "node:fs";
import { basename, join, resolve } from "node:path";
import {
	type Checkpoints, type CommandRunner, covers, type Event, fits, type Host, type Item, type Job, type Message, type ModelAnswer,
	ModelError, type Models, type NewSession, type NoteItem, type Origin, OWN, type Secrets, type SessionInfo, type Setting,
	type SettingValue, type State, type ToolSource, type Usage,
} from "../api";
import type { EngineParts } from "./index";
import type { Advisers } from "./adviser";
import { Bypass } from "./bypass";
import { newId, parse, putAside, readText, reason, writeWhole } from "./disk";
import { baseOf, makeFolder } from "./folders";
import { History } from "./history";
import { Gate } from "./hooks";
import { allItems, hasSession, lastBack, lastWords, Log, LogFile, readItems } from "./log";
import { patience, pause, Servers } from "./servers";
import { Rules, type Way } from "./rules";
import { SessionTools } from "./sessions";
import { SETTINGS } from "./settings";
import { Rewinder } from "./rewind";
import { type Kept, Store } from "./store";
import { BETWEEN, COMMANDS, type Queued, Talk } from "./talk";
import { type How, Turn } from "./turn";

/** How often it looks for what other programs did on this folder. */
const FOLLOW = 2_000;
const PAGE = 200;
const LONGEST_REPORT = 8_000;

export const isFolder = (path: string) => statSync(path, { throwIfNoEntry: false })?.isDirectory() ?? false;

/** When it was sent, as its id says. */
const whenOf = ({ id }: Queued) => Number.parseInt(id.slice(0, -10), 36) || 0;
const isText = (value: unknown): value is string => typeof value === "string";
/** Whether a file in a session's folder is a message. Any program could have written it, and one that is odd would end every turn. */
function isQueued(value: object | null): value is Queued {
	const { id, message, from, lead } = (value ?? {}) as Partial<Queued>;
	if (!isText(id) || !/^[\w-]+$/.test(id) || !isText(lead) || !isText(message?.text) || !Array.isArray(message.files) || !message.files.every(isText)) return false;
	return from?.by === "session" ? isText(from.session) : from?.by === "schedule" || from?.by === "elsewhere" ? isText(from.name) : from?.by === "user" || from?.by === "itself";
}
/** Of all that want a file, one gets it. */
function isTaken(path: string): boolean {
	try {
		rmSync(path);
		return true;
	} catch {
		return false;
	}
}

/** Both are asked for in the contract. */
export type Source = ToolSource & {
	/** Before the tools of a turn are gathered: what is still unknown is looked up, for a moment at most. */
	ready?(session: SessionInfo): Promise<void>;
	/** The user, or another window, changed them. Returns at once. */
	changed?(what: "providers" | "settings"): void;
};

export class Core {
	readonly store: Store;
	readonly servers: Servers;
	readonly sources: Source[];
	readonly settings: Setting[];
	readonly checkpoints: Checkpoints;
	readonly commands: CommandRunner | undefined;
	/** Questions about hooks that wait, with their sessions: a yes to one may answer others, and Bypass those of its session. */
	readonly askingHooks = new Map<AbortController, string>();
	readonly gate = new Gate();
	readonly models: Models;
	readonly secrets: Secrets;
	readonly host: Host;
	readonly history: History;
	readonly rewinder: Rewinder;
	readonly rules: Rules;
	readonly once: boolean;
	readonly bypass = new Bypass(this);
	readonly advisers: Advisers;
	readonly #talks = new Map<string, Talk>();
	readonly #hearing = new Set<(event: Event) => void>();
	/** The state each session was last told with. */
	readonly #told = new Map<string, State>();
	/** Requests that aren't at their end, also those that were stopped. */
	readonly #sent = new Set<Promise<unknown>>();
	#isClosed = false;
	readonly #timer: NodeJS.Timeout;
	#seen: unknown[] = [];
	closing = false;

	constructor(parts: EngineParts) {
		this.store = new Store(parts.data);
		this.rules = new Rules(this);
		this.once = parts.once === true;
		const sessions = new SessionTools(this, parts.findPrivate);
		this.advisers = sessions.advisers;
		this.sources = [sessions, ...parts.sources];
		this.settings = [...SETTINGS, ...parts.sources.flatMap((source) => source.settings ?? [])];
		this.checkpoints = parts.checkpoints;
		this.commands = parts.commands;
		this.models = parts.models;
		this.secrets = parts.secrets;
		this.servers = new Servers(
			this.store,
			parts.models,
			parts.secrets,
			(key) => this.setting(key),
			() => this.changed("providers"),
		);
		// The simplest view is for who begins with Arbor. Who has sessions already keeps what they know.
		try {
			if (this.store.setting("look.shows") === undefined) this.store.set("look.shows", this.store.sessions().length ? ["steps", "changes", "numbers"] : []);
		} catch {
			// The file is broken or the disk full, which is told where it matters more.
		}
		this.history = new History(this);
		this.rewinder = new Rewinder(this);
		this.host = this.#makeHost();
		this.#seen = this.#files();
		this.#timer = setInterval(() => this.follow(), FOLLOW);
		this.#timer.unref();
		for (const source of this.sources) {
			const own = new Set(source.settings?.map(({ key }) => key));
			source.start?.({ ...this.host, set: (key, value) => (own.has(key) ? this.set(key, value) : this.host.set(key, value)) });
		}
		this.bypass.follow();
		this.secrets.whenOpen(() => this.bypass.again());
		this.rewinder.mend();
	}

	// ---- Events

	listen(hear: (event: Event) => void): () => void {
		this.#hearing.add(hear);
		return () => void this.#hearing.delete(hear);
	}

	tell = (event: Event) => {
		for (const hear of this.#hearing) hear(event);
	};

	changed(what: Extract<Event, { type: "changed" }>["what"]) {
		this.#seen = this.#files();
		this.#tellChanged(what);
	}

	/** The parts hear it first, so that a page that asks at once gets what is new. */
	#tellChanged(what: Extract<Event, { type: "changed" }>["what"]) {
		for (const source of this.sources) {
			if (what !== "providers" && what !== "settings") break;
			try {
				source.changed?.(what);
			} catch (error) {
				console.error(`A part of Arbor failed at a change of the ${what}: ${reason(error)}`);
			}
		}
		this.tell({ type: "changed", what });
	}

	#files() {
		const { settings, projects, providers } = this.store;
		return [settings, projects, providers].map((file) => (file.get() && file.problem) || file.get()); // The look finds the problem.
	}

	/** What other programs on this folder changed. */
	follow() {
		try {
			for (const id of this.store.follow()) {
				if (!this.store.has(id)) {
					this.gone(id);
					continue;
				}
				const talk = this.#talks.get(id);
				if (talk) this.#look(talk);
				this.tell({ type: "session", info: this.info(id) });
				if (talk && !talk.turn) talk.anew();
			}
			const before = this.#seen;
			const files = (this.#seen = this.#files());
			(["settings", "projects", "providers"] as const).forEach((what, n) => {
				if (files[n] !== before[n]) this.#tellChanged(what);
			});
			this.bypass.follow();
			this.rewinder.mend();
		} catch {
			// The disk is busy or gone for a moment: the next look finds it.
		}
	}

	// ---- Settings

	setting(key: string): SettingValue {
		const setting = this.settings.find((one) => one.key === key);
		if (!setting) throw new Error(`There is no setting "${key}".`);
		const value = this.store.setting(key);
		return fits(setting, value) ? value : setting.default;
	}

	set(key: string, value: SettingValue) {
		const setting = this.settings.find((one) => one.key === key);
		if (!setting || !fits(setting, value)) throw new Error(`"${setting?.label ?? key}" can't have this value.`);
		this.store.set(key, value);
		this.changed("settings");
		this.lookAgain();
	}

	// ---- Sessions

	talk(id: string): Talk {
		this.store.session(id);
		let talk = this.#talks.get(id);
		if (!talk) this.#talks.set(id, (talk = new Talk(id, this.tell)));
		return talk;
	}

	/** The sessions that something will wake which another session does. */
	#waiting(): Set<string> {
		const waiting = new Set<string>();
		const climb = (id: string) => {
			for (
				let at = this.store.has(id) ? this.store.session(id).parent : null;
				at && this.store.has(at) && !waiting.has(at);
			) {
				waiting.add(at);
				if (!this.#talks.get(at)?.owes) return;
				at = this.store.session(at).parent;
			}
		};
		for (const [id, talk] of this.#talks) if (talk.owes && (talk.turn || talk.jobs.size)) climb(id);
		return waiting;
	}

	#state(id: string, waiting: Set<string>): State {
		const talk = this.#talks.get(id);
		if (talk?.turn) return talk.waits ? "waitsForYou" : "working";
		const elsewhere = this.store.elsewhere.get(id);
		if (elsewhere) return elsewhere;
		if (talk?.jobs.size || waiting.has(id)) return "waitsForOthers";
		return this.store.failed.has(id) ? "failed" : "idle";
	}

	info(id: string, waiting = this.#waiting()): SessionInfo {
		const talk = this.#talks.get(id);
		const kept = this.store.session(id);
		const asking = kept.asking ?? talk?.asking ?? "auto";
		return {
			...kept,
			limit: kept.limit ?? null, // One of an older Arbor says nothing of it.
			stays: kept.stays ?? null,
			whenFull: kept.whenFull ?? "summary",
			state: this.#state(id, waiting),
			web: kept.web ?? true,
			browser: kept.browser ?? true,
			asking,
			...(asking === "auto" && this.bypass.unread(id) && { keptBypass: this.bypass.unread(id) }),
			commands: talk?.yes.has(COMMANDS) ?? false,
			now: talk?.turn ? (talk.turn.calls.now ?? { asks: null, title: "", since: talk.turn.began }) : null,
			jobs: [...(talk?.jobs.values() ?? [])].map(({ job }) => job),
			queued: [...(talk?.queue ?? []), ...(talk?.left ?? [])].map(({ id, message, from }) => ({ id, text: message.text, ...(from.by !== "user" && { by: from.by }) })),
		};
	}

	sessions(): SessionInfo[] {
		const waiting = this.#waiting();
		return this.store.sessions().map(({ id }) => this.info(id, waiting)).sort((a, b) => b.updated - a.updated);
	}

	/** Changes what is kept of a session, and tells of it. */
	update(id: string, fields: Partial<Kept>) {
		this.follow();
		if (!this.store.has(id)) return;
		const info = this.info(id);
		this.store.keep({ ...this.store.session(id), ...fields }, info.state);
		this.#told.set(id, info.state);
		this.tell({ type: "session", info: this.info(id) });
	}

	/** A request, with what it used in the sums. One that is stopped or breaks is paid for too, and its numbers come a moment later. */
	counted(session: string, sent: Promise<ModelAnswer>): Promise<ModelAnswer> {
		const talk = this.talk(session);
		const nth = ++talk.asked;
		const count = (usage: Usage | null) => {
			if (!usage || this.#isClosed) return;
			this.store.count(session, usage);
			if (nth < talk.shown) return; // A newer request has shown its own.
			talk.shown = nth;
			this.update(session, { usage });
		};
		const done = sent.then((answer) => (count(answer.usage), answer), (error) => {
			if (error instanceof ModelError) count(error.usage);
			throw error;
		});
		this.#sent.add(done);
		done.catch(() => {}).finally(() => this.#sent.delete(done));
		return done;
	}

	/** Something of a session changed that isn't kept: its state, what it runs, what waits. */
	touch(id: string) {
		if (!this.store.has(id)) return;
		let info = this.info(id);
		if ((this.#told.get(id) ?? "idle") !== info.state) {
			// All of it is written: what another window changed must be in it.
			this.follow();
			if (!this.store.has(id)) return;
			info = this.info(id);
			this.#told.set(id, info.state);
			this.store.keep(this.store.session(id), info.state);
		}
		this.tell({ type: "session", info });
		const { parent } = info;
		if (parent && this.store.has(parent) && this.info(parent).state !== (this.#told.get(parent) ?? "idle")) this.touch(parent);
	}

	/** As `create`; one that nothing gives a folder has one of its own from here on. */
	async make(given: NewSession, origin: Origin): Promise<SessionInfo> {
		if (given.folder || given.parent || given.project) return this.create(given, origin);
		const folder = makeFolder(baseOf(String(this.setting(OWN.folder))), given.first ?? "");
		try {
			await this.checkpoints.begin?.(folder).catch((error) => console.error(`A new session's folder has no git: ${reason(error)}`));
			if (this.closing) throw new Error("Arbor is closing.");
			return this.create({ ...given, folder }, origin, { own: true });
		} catch (error) {
			await this.checkpoints.clear?.(folder).catch(() => {});
			throw error;
		}
	}

	/** `own`: Arbor made its folder, for it alone. */
	create(given: NewSession, origin: Origin, more: Pick<Kept, "own" | "adviser"> = {}): SessionInfo {
		const parent = given.parent ? this.info(given.parent) : null;
		const projectId = given.project === undefined ? (parent?.project ?? null) : given.project;
		const project = this.store.projects.get().find(({ id }) => id === projectId);
		const folder = given.folder || parent?.folder || project?.folder;
		if (!folder) throw new Error(given.project ? "This project is not there any more." : "Choose the folder that the session works in.");
		if (!isFolder(folder)) throw new Error(`There is no folder ${folder}.`);
		// A page can still have one whose provider was removed in another window: that is no reason to have no session.
		const wanted = given.model ?? parent?.model;
		const model = [wanted, parent?.model].find((ref) => ref && this.servers.has(ref.provider)) ?? this.servers.usual();
		const now = Date.now();
		const sameModel = JSON.stringify(parent?.model) === JSON.stringify(model);
		const kept: Kept = {
			id: newId(),
			title: given.title?.trim() ?? "",
			folder: resolve(folder),
			...more,
			project: project?.id ?? null,
			origin,
			parent: parent?.id ?? null,
			model,
			thinking: given.thinking ?? (parent && sameModel ? parent.thinking : "default"),
			limit: given.limit !== undefined ? given.limit : parent && sameModel ? parent.limit : null,
			stays: given.stays !== undefined ? given.stays : parent && sameModel ? parent.stays : null,
			whenFull: given.whenFull ?? (parent && sameModel ? parent.whenFull : "summary"),
			mode: given.mode ?? parent?.mode ?? "act",
			web: given.web ?? parent?.web ?? true,
			browser: given.browser ?? parent?.browser ?? true,
			...((given.asking ?? parent?.asking) === "secure" && { asking: "secure" }),
			created: now,
			updated: now,
			usage: null,
			recorded: false,
		};
		this.store.add(kept);
		const talk = this.talk(kept.id);
		talk.asking = given.asking === "bypass" ? "bypass" : "auto";
		talk.owes = parent !== null;
		const info = this.info(kept.id);
		this.tell({ type: "session", info });
		if (wanted && model !== wanted)
			this.note(kept.id, `The provider "${wanted.provider}" is not set up any more. ${model ? `So this session has the model ${model.model} of "${model.provider}".` : "Add one in the settings, or choose a model below the message box."}`);
		return info;
	}

	// ---- Messages

	/** Whether a session may act on another one's words as on its user's: a sub session and the one that started it, and two in Bypass. */
	#trusts(session: string, from: string): boolean {
		if (!this.store.has(from) || this.talk(from).foreign) return false;
		return this.store.session(from).parent === session || this.store.session(session).parent === from
			|| [session, from].every((id) => this.info(id).asking === "bypass");
	}

	send(session: string, message: Message, from: Origin, lead = "") {
		if (this.store.session(session).recorded) throw new Error("This session is a recording, only to look at.");
		if (this.closing) throw new Error("Arbor is closing.");
		const foreign = from.by === "elsewhere" || (from.by === "session" && !this.#trusts(session, from.session));
		const talk = this.talk(session);
		const parent = this.store.session(session).parent;
		if (from.by === "session" && from.session === parent) talk.owes = true;
		if (!lead && talk.owes && parent && (from.by === "user" || (from.by === "session" && from.session === parent))) {
			const name = from.by === "user" ? `This is a sub session of "${this.store.session(parent).title}" (${parent}). ` : "";
			lead = `${name}When your work is done, your last answer goes to that session by itself.`;
		}
		if (this.store.session(session).adviser) lead = ""; // It answers by its answer alone, and hears nothing of the user's sessions.
		else if (!lead && from.by === "session") lead = "Answer it with send_to_session if it needs an answer.";
		if (from.by === "user") {
			[talk.heard, talk.resting] = [0, false];
			talk.wrote?.();
			if (!this.once) this.rules.tell(session);
		}
		const outside = from.by === "session" && this.store.has(from.session) && this.talk(from.session).outside;
		talk.queue.push({ id: newId(), message, from, foreign, lead, ...(outside && { outside }) });
		if (talk.turn || talk.held || !talk.isDue) this.touch(session);
		else this.begin(talk);
	}

	/** All that waits goes in at once, also what other sessions sent and the user didn't want for now. */
	sendNow(id: string) {
		this.follow();
		const talk = this.talk(id);
		if (!talk.turn && this.store.elsewhere.has(id)) throw new Error("This session works in another window of Arbor. Send it there.");
		this.collect(talk);
		if (!talk.queue.length) return;
		[talk.heard, talk.resting] = [0, false];
		for (const queued of talk.queue) queued.rests = false;
		talk.wrote?.();
		if (talk.turn) talk.turn.sendNow();
		else this.begin(talk);
		this.touch(id);
	}

	/** Goes on with a turn that failed, without a new message. */
	again(id: string) {
		this.follow();
		const talk = this.talk(id);
		if (this.info(id).state !== "failed") throw new Error("There is no failed turn here any more: the session has gone on already.");
		if (!talk.next && !talk.left.length && !new Log(this.store.log(id)).isOpen)
			throw new Error("There is nothing to go on with: the model got no message that it hasn't answered. Write to it.");
		if (!this.begin(talk, "again")) throw new Error("This session is busy right now, here or in another window of Arbor.");
	}

	/** A turn for what waits; `compact`: to make the chat shorter; `again`: for what a failed one left. False: none began. */
	begin(talk: Talk, how: How = "answer"): boolean {
		if (talk.turn || talk.held || this.closing) return false;
		const folder = this.store.folder(talk.id);
		if (!this.store.programs.claim(folder)) {
			// It works in another window, which takes them at its next step.
			for (const queued of talk.queue.splice(0)) this.#leave(folder, queued);
			if (!this.store.programs.claim(folder)) {
				this.#look(talk);
				this.touch(talk.id);
				return false;
			}
		}
		// What the program wrote that had it before.
		this.follow();
		this.bypass.again();
		const { elsewhere, failed } = this.store;
		// Another window was quicker.
		if (how === "again" && !failed.has(talk.id)) {
			this.store.programs.release(folder);
			return false;
		}
		elsewhere.delete(talk.id);
		if (how === "again") talk.owes ||= talk.owed;
		if (how !== "compact") talk.owed = false;
		talk.trouble = null;
		talk.stays.clear();
		const turn = new Turn(this, talk, how, failed.delete(talk.id));
		talk.turn = turn;
		talk.clock = Date.now();
		this.touch(talk.id);
		turn.done = turn
			.run()
			.then(() => this.#ended(talk, turn))
			.catch((error) => console.error(`A turn didn't end well: ${reason(error)}`));
		return true;
	}

	#leave(folder: string, queued: Queued) {
		const inbox = join(folder, "inbox");
		mkdirSync(inbox, { recursive: true });
		writeWhole(join(inbox, `${queued.id}.json`), JSON.stringify(queued));
	}

	/** What lies in a session's folder, the oldest first. Null for one that is no message. */
	#inbox(id: string): { path: string; queued: Queued | null }[] {
		const inbox = join(this.store.folder(id), "inbox");
		const names = existsSync(inbox) ? readdirSync(inbox).filter((name) => name.endsWith(".json")).sort() : [];
		return names.flatMap((name) => {
			const path = join(inbox, name);
			try {
				const queued = parse(readText(path) ?? "");
				return [{ path, queued: isQueued(queued) ? queued : null }];
			} catch {
				return []; // Another program holds it for a moment: it stays there for the next look.
			}
		});
	}

	/** Shows what lies there as waiting. A turn takes it by itself. */
	#look(talk: Talk) {
		talk.left = talk.turn ? [] : this.#inbox(talk.id).flatMap(({ queued }) => queued ?? []);
	}

	/** The chat is only made shorter: what lies there now goes on waiting. */
	letStay(talk: Talk) {
		for (const { queued } of this.#inbox(talk.id)) if (queued) talk.stays.add(queued.id);
	}

	/**
	 * Takes what other programs left for a session, or this one when it ended. Any program could have written such a file, so none can
	 * speak for the user, and nothing they allowed counts for it.
	 */
	collect(talk: Talk) {
		talk.left = talk.left.filter(({ id }) => talk.stays.has(id));
		for (const { path, queued } of this.#inbox(talk.id)) {
			if (queued && talk.stays.has(queued.id)) continue;
			if (queued && isTaken(path)) talk.queue.push({ ...queued, foreign: true, rests: false });
			if (!queued) try {
				const folder = join(this.store.folder(talk.id), "inbox.odd");
				putAside(path, folder, basename(path));
				this.note(talk.id, `A file that was left for this session isn't a message as Arbor writes them. It was put aside: ${join(folder, basename(path))}`);
			} catch {
				// Another program was quicker, or holds it.
			}
		}
		talk.queue.sort((a, b) => whenOf(a) - whenOf(b));
	}

	/** Back to the user. Null: it went in already. */
	unqueue(id: string, queued: string): Message | null {
		const talk = this.talk(id);
		const at = talk.queue.findIndex((one) => one.id === queued);
		const left = at < 0 ? this.#inbox(id).find((one) => one.queued?.id === queued) : null;
		const message = at >= 0 ? talk.queue.splice(at, 1)[0].message : left?.queued && isTaken(left.path) ? left.queued.message : null;
		this.#look(talk);
		this.touch(id);
		return message;
	}

	#ended(talk: Talk, turn: Turn) {
		talk.turn = null;
		const folder = this.store.folder(talk.id);
		this.store.programs.release(folder);
		if (!this.store.has(talk.id)) return;
		if (turn.isAside ? turn.afterFailure : typeof turn.outcome === "object") this.store.failed.add(talk.id);
		talk.ended = turn.outcome;
		if (typeof turn.outcome === "object" && !turn.settled) {
			// The chat's file is the trouble, so it can't say so: this lasts until the page is loaded again after the next turn.
			if (turn.log) talk.last = Math.max(talk.last, turn.log.next - 1);
			talk.unsaved(turn.outcome.failed);
		}
		const waited = talk.queue.length;
		try {
			this.collect(talk);
			this.#look(talk);
		} catch {
			// They stay in the folder for the next turn.
		}
		if (!turn.isAside && turn.items.length) this.update(talk.id, { turn: Date.now() - talk.clock, ended: Date.now() });
		this.touch(talk.id);
		// What the crash of an earlier turn left open comes before the message, but not for them.
		const first = turn.items.findIndex(({ type }) => type === "message");
		if (first > 0 && turn.how !== "again") turn.items.unshift(...turn.items.splice(first, 1));
		for (const source of turn.items.length ? this.sources : []) {
			try {
				source.turnEnded?.(this.info(talk.id), turn.items);
			} catch (error) {
				console.error(`A part of Arbor failed at a turn's end: ${reason(error)}`);
			}
		}
		if (turn.items.some(({ type }) => type === "tool")) this.history.turnEnded(talk.id, new Set([...turn.copies, turn.message]));
		this.#report(talk);
		// With a disk that fails, what waits would begin turns without end.
		if (turn.settled ? talk.isDue : talk.queue.length > waited) this.begin(talk);
	}

	/** A sub session is at its end: the one that started it waits for its last words. */
	#report(talk: Talk) {
		const outcome = talk.ended;
		const { id, title, parent, adviser } = this.store.session(talk.id);
		if (!talk.owes || this.closing || talk.isDue || this.info(id).state === "waitsForOthers") return;
		if (parent && this.store.has(parent) && this.#isForgotten(parent, id)) return;
		talk.owes = false;
		talk.owed = typeof outcome === "object";
		if (!parent || !this.store.has(parent)) return;
		const last = lastWords(this.store.log(id), 1)[0] ?? "";
		const words =
			last.length > LONGEST_REPORT ? `${last.slice(0, LONGEST_REPORT)}\n[cut here; read_session gives all of it]` : last;
		const how = outcome === "done" ? "" : outcome === "stopped" ? "The user stopped it." : `It failed: ${outcome.failed}`;
		const text = [how, words].filter(Boolean).join("\n\n") || "It ended without a word.";
		const lead = adviser ? `This is your adviser's answer (session ${id}). It knows only what you wrote: hold it against what you can see yourself. You can ask on there.`
			: `Your sub session "${title}" is at its end, and this is its report.`;
		this.send(parent, { text, files: [] }, { by: "session", session: id }, lead);
	}

	/** Whether the chat went back to before it started this one: it knows nothing of it, and gets the report only when it goes forth again. */
	#isForgotten(parent: string, id: string): boolean {
		const log = this.store.log(parent);
		return !hasSession(log, id) && (lastBack(log)?.note?.at ?? 0) > this.store.session(id).created;
	}

	/** This chat went forth again, and may know sessions once more whose reports it hasn't got. */
	reportTo(parent: string) {
		for (const { id } of this.store.sessions().filter((one) => one.parent === parent)) {
			const talk = this.#talks.get(id);
			if (talk?.owes && !talk.turn && !talk.jobs.size) this.#report(talk);
		}
	}

	/** A line for the user. */
	note(id: string, text: string, level: NoteItem["level"] = "info", way: Way = {}) {
		const talk = this.talk(id);
		if (talk.turn) return talk.turn.note(text, level, way);
		this.write(talk, (log) => {
			const note = { id: log.next++, at: Date.now(), level, text, ...way };
			log.add({ t: "note", ...note });
			talk.show({ type: "note", ...note });
		});
	}

	/** Adds to the chat of a session that rests. */
	write<T>(talk: Talk, work: (log: LogFile) => T): T {
		const folder = this.store.folder(talk.id);
		const held = this.store.programs.holds(folder);
		if (!held && !this.store.programs.claim(folder))
			throw new Error("This session works in another window of Arbor right now.");
		const log = new LogFile(this.store.log(talk.id));
		talk.goesOn(log);
		try {
			return work(log);
		} finally {
			log.close();
			if (!held) this.store.programs.release(folder);
		}
	}

	// ---- The chat as a page has it

	open(id: string) {
		const talk = this.talk(id);
		talk.flush();
		// Calls without a result aren't broken off when another program works on it: they run there.
		const runs = !talk.turn && this.store.elsewhere.has(id);
		const { items, more } = readItems(this.store.log(id), Number.POSITIVE_INFINITY, PAGE, { runs });
		const all = new Map<number, Item>(items.map((item) => [item.id, item]));
		for (const item of talk.live.items) all.set(item.id, item);
		if (talk.trouble) {
			// No page has it yet, as none had the chat. From here on its number stays.
			if (talk.trouble.id < 0) talk.trouble = { ...talk.trouble, id: (items.at(-1)?.id ?? 0) + BETWEEN };
			all.set(talk.trouble.id, talk.trouble);
		}
		const sorted = [...all.values()].sort((a, b) => a.id - b.id);
		talk.last = Math.max(talk.last, sorted.at(-1)?.id ?? 0);
		const before = talk.left;
		this.#look(talk);
		if (before.length || talk.left.length) this.tell({ type: "session", info: this.info(id) });
		return { session: id, rev: talk.live.rev, items: sorted.slice(-PAGE), more: more || sorted.length > PAGE };
	}

	older(id: string, before: number) {
		return readItems(this.store.log(this.store.session(id).id), before, PAGE);
	}

	// ---- What parts may ask

	isAllowed(session: string, key: string): boolean {
		const talk = this.talk(session);
		if (key === COMMANDS) return !talk.isStrict && talk.yes.has(key); // Whatever stands in the file of lasting answers.
		if (talk.isStrict) return talk.foreignYes.has(key);
		return talk.yes.has(key) || this.store.isAllowed(key, this.store.session(session).folder);
	}

	/** Something is allowed now that wasn't: calls that wait for a yes, in any session, may need none any more. */
	lookAgain() {
		for (const talk of this.#talks.values()) talk.again();
	}

	addJob(session: string, job: Job, stop: () => void, allow?: () => Promise<void>): () => void {
		const talk = this.talk(session);
		talk.jobs.set(job.id, { job, stop, allow });
		this.touch(session);
		return () => {
			if (talk.jobs.get(job.id)?.job !== job) return;
			talk.jobs.delete(job.id);
			this.touch(session);
			// What it was to send came before this, or never will.
			if (!talk.turn && talk.owes && !talk.isDue) this.#reportLater(talk);
		};
	}

	/** A job that ends sends its message right after, as a rule: then the turn it begins makes the report. */
	#reportLater(talk: Talk) {
		setTimeout(() => {
			if (!talk.turn && talk.owes && this.store.has(talk.id)) this.#report(talk);
		}, 1_000).unref();
	}

	/**
	 * A session that no page starts. It may do the same as the one that starts it, or less when that is asked for, and one of a schedule has none
	 * above it. Its first turn needs a model: without one there is no session.
	 */
	async start(given: NewSession, message: Message, from: Origin): Promise<SessionInfo> {
		const parent = given.parent && from.by !== "schedule" ? this.info(given.parent) : null;
		const model = given.model ?? parent?.model ?? (await this.servers.find());
		if (!model) throw new Error("No model is set up yet. Add a provider in the settings.");
		this.servers.provider(model.provider); // Fails when it is gone.
		if (this.closing) throw new Error("Arbor is closing.");
		const most = parent && (from.by !== "elsewhere" || parent.asking === "secure") ? parent.asking : "auto";
		const asking = parent && given.asking && covers(most, given.asking) ? given.asking : most;
		const info = await this.make(
			{ first: message.text, ...given, parent: parent?.id, model, asking, mode: parent?.mode === "plan" ? "plan" : given.mode },
			from,
		);
		this.send(info.id, message, from);
		return this.info(info.id);
	}

	#makeHost(): Host {
		const core = this;
		return {
			data: this.store.data,
			secrets: this.secrets,
			setting: (key) => core.setting(key),
			set: (key) => {
				throw new Error(`"${key}" is no setting of this part's.`);
			},
			sessions: () => core.sessions(),
			projects: () => core.store.projects.get(),
			items: async (session) => allItems(core.store.log(core.store.session(session).id)),
			send: async (session, message, from) => core.send(session, message, from),
			start: (session, message, from) => core.start(session, message, from),
			addJob: (session, job, stop, allow) => core.addJob(session, job, stop, allow),
			note: (session, text) => core.note(session, text),
			userDid: (what, changed) => core.history.own(what, changed),
			allowed: (session, key) => core.isAllowed(session, key),
			attached: (session) => core.attached(session),
			async complete(model, message, signal, session) {
				const ref = model ?? (session ? core.store.session(session).model : null) ?? core.servers.usual();
				if (!ref) throw new Error("No model is set up yet.");
				return core.servers.complete(ref, message, signal, (usage) => core.store.count(session ?? null, usage));
			},
			providers: () => core.store.providers.get(),
			server: async (provider) =>
				core.store.providers.get().some(({ id }) => id === provider) ? core.servers.server(provider) : null,
			models: (provider) => core.servers.models(provider, false),
			keyed: () => core.servers.keyed(),
			setKey: (...given) => core.servers.setKey(...given),
			tell: (event) => core.tell(event),
		};
	}

	attached(session: string): string[] {
		const turn = this.talk(session).turn;
		return turn?.log?.given() ?? [];
	}

	// ---- The end

	/** Works on the files or the chat of a session that rests; what comes meanwhile waits. */
	async whileAtRest<T>(id: string, work: () => Promise<T>): Promise<T> {
		const talk = this.talk(id);
		if (talk.turn || talk.held) throw new Error("The session is working. Stop it first.");
		const folder = this.store.folder(id);
		if (!this.store.programs.claim(folder)) throw new Error("This session works in another window of Arbor right now.");
		talk.held = true;
		try {
			return await work();
		} finally {
			talk.held = false;
			this.store.programs.release(folder);
			if (talk.isDue) this.begin(talk);
		}
	}

	/** Stops a session's work and keeps it from beginning anew, until `free`. */
	async hold(talk: Talk) {
		talk.held = true;
		talk.queue.length = 0;
		talk.turn?.stop();
		await talk.turn?.done;
	}

	async close() {
		if (this.closing) return;
		this.closing = true;
		clearInterval(this.#timer);
		const turns = [...this.#talks.values()].map(({ turn }) => turn).filter((turn) => turn !== null);
		for (const turn of turns) turn.stop();
		await Promise.all(turns.map(({ done }) => done));
		await Promise.all(
			this.sources.map(async (source) => {
				try {
					await source.stop?.();
				} catch (error) {
					console.error(`A part of Arbor didn't end well: ${reason(error)}`);
				}
			}),
		);
		await Promise.race([Promise.allSettled([...this.#sent, this.bypass.settled()]), pause(patience.stop, new AbortController().signal)]);
		for (const talk of this.#talks.values()) talk.flush();
		await this.models.close?.();
		await this.history.close();
		this.store.close();
		this.#isClosed = true;
		// What still waits is there for whoever opens the session next. Last, as a full disk fails here.
		for (const talk of this.#talks.values()) for (const queued of talk.queue.splice(0)) this.#leave(this.store.folder(talk.id), queued);
	}

	/** Stops what a session left running in this program. */
	endJobs(id: string) {
		const jobs = this.#talks.get(id)?.jobs;
		const all = [...(jobs?.values() ?? [])];
		jobs?.clear();
		for (const { stop } of all) this.#safely(stop);
	}

	/** A session was deleted, here or by another program: what it runs in this one ends, and every part hears of it, then the pages. */
	gone(id: string) {
		this.endJobs(id);
		this.#talks.delete(id);
		this.#told.delete(id);
		for (const source of this.sources) this.#safely(() => source.sessionGone?.(id));
		this.tell({ type: "sessionGone", session: id });
	}

	switched(id: string) {
		if (this.info(id).asking === "bypass") for (const [look, session] of this.askingHooks) if (session === id) look.abort();
		for (const source of this.sources) this.#safely(() => source.switched?.(this.info(id)));
	}

	/** One part that fails keeps none of the others from it. */
	#safely(work: () => void) {
		try {
			work();
		} catch (error) {
			console.error(`A part of Arbor failed at the end of a session: ${reason(error)}`);
		}
	}
}
