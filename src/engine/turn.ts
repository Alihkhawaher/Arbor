/** A turn: the waiting messages go in, the model answers, its calls run, and so on until it answers without a call. */

import { copyFileSync, mkdirSync, renameSync, statSync } from "node:fs";
import { basename, dirname, extname, join, resolve, sep } from "node:path";
import {
	type Item, type Live, type ModelAnswer, ModelError, type ModelInfo, type ModelMessage, type ModelRef, type NoteItem,
	type Piece, type Server, type Tool, type ToolItem, type ToolSpec, type Usage,
} from "../api";
import { CUT, isObject, readArgs } from "./args";
import { Calls } from "./calls";
import { chatSize, Compactor, isFull, roomForResults } from "./compact";
import { cutWord } from "./slide";
import { newId, reason } from "./disk";
import type { Core, Source } from "./engine";
import { ADVISES, GIVES } from "./adviser";
import { Hooks } from "./hooks";
import { type AnswerEntry, type Entry, INTERRUPTED, isUsers, itemsOf, Log } from "./log";
import { oldFiles, oldFilesNote } from "./oldnames";
import { dayOf, messageText, readRules, systemPrompt, titleOf } from "./prompt";
import type { Way } from "./rules";
import { pause, toModelError, waitFor } from "./servers";
import type { Queued, Talk } from "./talk";

/** Why a turn begins: for what waits, to make the chat shorter, or to go on with one that failed. */
export type How = "answer" | "compact" | "again";
/** `provider`: the one whose server or settings were the reason. */
export type Outcome = "done" | "stopped" | { failed: string; provider?: string };
/** Of these errors the provider's server or settings are the reason. A "refused" one can be anything. */
const ITS_FAULT: string[] = ["lost", "busy", "key", "credit"];
/** The user's stop, on its way up. */
export class Stopped extends Error {}

const GO_ON =
	"[Your answer reached the longest that is allowed and was cut there. Go on right after its last word. A long file goes in parts, one call for each.]";
const BROKE_OFF = "[Your last answer was cut off. Go on right after its last word.]";
const SAY_SOMETHING = "[That answer was empty. Go on with the work, or say how it ended.]";
/** So many messages of other sessions in a row, without a word of the user, are more than work needs. */
const MOST_HEARD = 200;
const GO = "Go on";
const MOST_CUT = 5;
const LIVE_EVERY = 200;
const WRITTEN_EVERY = 100;
/** Bigger ones go to no model. */
const LARGEST_MEDIA = 50 << 20;
/** Where a provider refuses one of several files and doesn't say which, so many are left out one after the other to find it. */
const MOST_TRIED = 8;
const MEDIA = /\.(png|jpe?g|gif|webp|bmp|wav|mp3|m4a|ogg|flac|mp4|webm|mov|pdf)$/i;

/** Settles as `work` does, or at once when it is stopped. */
export function untilStop<T>(work: Promise<T>, signal: AbortSignal): Promise<T> {
	return new Promise((done, fail) => {
		const stop = () => fail(new Stopped());
		if (signal.aborted) stop();
		signal.addEventListener("abort", stop, { once: true });
		work.then(done, fail).finally(() => signal.removeEventListener("abort", stop));
	});
}

/** Files that a provider may refuse, and what it said. */
interface Blamed { files: string[]; why: string }
/** For the file that a provider refuses. `left`: those still to be tried without, null before the first try. `out`: those that are to blame if a request passes. */
interface Search { left: string[] | null; out: Blamed[]; trial: Blamed | null }

export class Turn {
	done: Promise<void> = Promise.resolve();
	outcome: Outcome = "done";
	/** What came until its end is in the chat, so that whatever waits now is newer. */
	settled = false;
	/** Why it ends after these calls: a hook wants it. */
	halted: string | null = null;
	log: Log | null = null;
	/** The messages from before which it had the files kept. */
	readonly copies: number[] = [];
	/** The items it added, for whoever wants to know of a turn's end. */
	readonly items: Item[] = [];
	tools: Tool[] = [];
	readonly calls: Calls;
	readonly began = Date.now();
	readonly hooks: Hooks;
	/** Whether the server's count of the last request, with its answer, covers everything up to this entry. */
	counted: { tokens: number; entries: number } | null = null;
	#window = 0; // Of the model it asked last.
	#asks = ""; // The provider of the last try.
	/** Of the step that runs now: a stop ends it for good, and what goes in at once ends it for the next one. */
	#stopper = new AbortController();
	#stopped: Set<Queued> | null = null; // What waited when the user stopped it.
	#isWanted = false; // What waits is to go in at once.
	#isLoose = false; // An answer, calls or a hook at the end run, which may be broken off for it.
	readonly #compactor: Compactor;
	#server: { of: string; server: Server } | null = null;
	/** The note about a server that doesn't answer yet, and what it said last. */
	#retry: { id: number; said: string } | null = null;
	/** Notes that came while an answer was written: they stand behind it in the log. */
	#notes: { level: NoteItem["level"]; text: string; more: Way & { provider?: string } }[] | null = null;

	/** The chat is to be made shorter at the next step. */
	compact: boolean;
	/** It only makes the chat shorter: a turn that failed before it can go on as before. */
	isAside: boolean;

	constructor(readonly core: Core, readonly talk: Talk, readonly how: How, readonly afterFailure: boolean) {
		this.compact = this.isAside = how === "compact";
		this.calls = new Calls(this);
		this.hooks = new Hooks(this);
		this.#compactor = new Compactor(this);
	}

	get signal() {
		return this.#stopper.signal;
	}

	get folder() {
		return this.core.store.folder(this.talk.id);
	}

	get chat(): Log {
		if (!this.log) throw new Error("The chat isn't open.");
		return this.log;
	}

	info() {
		return this.core.info(this.talk.id);
	}

	stop() {
		if (!this.#stopped) {
			try {
				this.core.collect(this.talk);
			} catch {
				// It comes with the next turn.
			}
			this.#stopped = new Set(this.talk.queue);
		}
		this.#stopper.abort();
	}

	/** What waits goes in at once. What runs is broken off for it, as by a stop, but the turn goes on. */
	sendNow() {
		this.#isWanted = true;
		if (this.#isLoose) this.#stopper.abort();
	}

	/** This may be broken off for what is to go in at once. */
	async #loose<T>(work: () => Promise<T>): Promise<T> {
		this.#isLoose = true;
		try {
			return await work();
		} finally {
			this.#isLoose = false;
		}
	}

	check() {
		if (this.signal.aborted) throw new Stopped();
	}

	// ---- The log and the page

	/** Adds to the log, and to the page what isn't there yet. */
	add(entry: Entry) {
		this.chat.add(entry);
		for (const item of itemsOf(entry)) {
			this.talk.show(item);
			this.items.push(item);
		}
	}

	/** The most characters of the next result. Those of one answer share the room: what one doesn't need, the others get. */
	get roomForResult(): number {
		const { chat } = this;
		const all = roomForResults(this, this.#window);
		const got = chat.entries.slice(chat.entries.findLastIndex(({ t }) => t === "answer"));
		const taken = got.reduce((sum, entry) => sum + (entry.t === "result" ? entry.text.length : 0), 0);
		return Math.max(2_000, (all - taken) / Math.max(1, chat.openCalls().length));
	}

	number(): number {
		return this.chat.next++;
	}

	note(text: string, level: NoteItem["level"] = "info", more: Way & { provider?: string } = {}) {
		if (this.#notes || !this.log) (this.#notes ??= []).push({ level, text, more });
		else this.add({ t: "note", id: this.number(), at: Date.now(), level, text, ...more });
	}

	#tellNotes() {
		const notes = this.#notes ?? [];
		this.#notes = null;
		for (const { text, level, more } of notes) this.note(text, level, more);
	}

	// ---- The turn

	async run() {
		try {
			this.log = new Log(this.core.store.log(this.talk.id));
			this.talk.goesOn(this.log);
			this.#tellNotes();
			await this.#work();
		} catch (error) {
			if (this.signal.aborted) this.outcome = "stopped";
			else this.outcome = { failed: reason(error), ...(error instanceof ModelError && ITS_FAULT.includes(error.kind) && { provider: this.#asks }) };
		}
		try {
			this.#settle();
		} catch (error) {
			this.outcome = { failed: `The chat can't be saved: ${reason(error)}` };
		}
		for (const { id } of [...this.talk.live.items]) this.talk.settled(id);
		this.log?.close();
	}

	/** However it ended, the conversation can go on: each call has a result, and what was said meanwhile stays said. */
	#settle() {
		if (!this.log) return;
		this.#tellNotes();
		this.calls.close(INTERRUPTED);
		const { outcome } = this;
		if (outcome === "done") {
			this.settled = true;
			return;
		}
		if (this.#retry) this.#retried(this.#retry.said);
		// What came for the turn that ended: without a new turn it would wait unseen. What the user sent after the stop gets one.
		if (!this.#stopped) this.core.collect(this.talk);
		for (const queued of this.talk.queue.filter((one) => !this.#stopped || this.#stopped.has(one))) {
			// A hook has to look at it first, so it waits for the next turn.
			queued.rests ||= this.talk.isHeld(queued) || !this.hooks.loaded || this.hooks.has("UserPromptSubmit");
			if (!queued.rests) this.talk.uncopied.push(this.#enter(queued));
		}
		if (outcome === "stopped") this.note("Stopped.");
		else this.note(outcome.failed, "error", outcome.provider ? { provider: outcome.provider } : {});
		this.settled = true;
	}

	async #work() {
		// Of a crash: without them no server takes the conversation.
		this.calls.close(INTERRUPTED);
		const { talk } = this;
		const { how, chat } = this;
		// What no answer has dealt with yet is in this turn, too: words from elsewhere, and what came from outside.
		const isLeft = this.afterFailure && chat.isOpen;
		// Only the user's own message ends that: neither a wake nor a compaction, which puts the foreign words into its summary.
		const isAnew = how === "answer" && talk.queue.some(({ from, foreign }) => from.by === "user" && !foreign);
		if (isAnew && !(isLeft && chat.foreign)) {
			talk.foreign = false;
			talk.foreignYes.clear();
		} else talk.foreign ||= chat.foreign;
		talk.outside = isAnew && !(isLeft && chat.outside) ? false : talk.outside || chat.outside;
		if (how === "compact") this.core.letStay(talk);
		else if (how === "again") {
			await this.hooks.load();
			if (!(await this.#take())) {
				if (!chat.isOpen) return;
				// What it changes from here on can be taken back, too. The message keeps the copy it has.
				await this.#copy(this.number());
			}
		}
		// Nothing to answer: it was taken back, for example.
		else if (!(await this.#take(true))) return;
		// The session was made before there was a model.
		const first = this.info().model ? null : await untilStop(this.core.servers.find(), this.signal);
		if (first) this.core.update(talk.id, { model: first });
		await this.#prepare();
		if (how === "again") this.#goOn();
		if (how === "compact") {
			this.compact = false;
			await this.#compactor.run("asked");
			// Only what came meanwhile has the session go on, and takes along what lay there.
			this.core.collect(talk);
			if (!talk.isDue) return;
			talk.stays.clear();
			this.isAside = false;
			if (!(await this.#take())) return;
		}
		let cut = 0;
		let empty = 0;
		const step = async (): Promise<boolean> => {
			this.check();
			if (this.#isWanted) await this.#take();
			if (this.compact) {
				this.compact = false;
				await this.#compactor.run("asked");
			} else if (isFull(this, await this.model())) await this.#compactor.run("full");
			const answer = await this.#loose(() => this.#answer());
			if (answer.end === "refused") {
				this.calls.close("Nothing was done: the answer was refused before its end.");
				throw new Error("The model, or its provider's filter, declined to answer.");
			} else if (answer.calls.length) {
				[cut, empty] = [0, 0];
				await this.#loose(() => this.calls.run(answer));
				this.check();
				if (this.halted) throw new Error(this.halted);
			} else if (answer.end === "length") {
				if (++cut > MOST_CUT) throw new Error("The answer reached the longest that is allowed again and again.");
				this.nudge(GO_ON);
			} else if (!answer.text.trim()) {
				if (++empty > 1) throw new Error("The model gave no answer.");
				this.nudge(SAY_SOMETHING);
			} else {
				if (await this.#take()) return true;
				const why = await this.#loose(() => this.hooks.end());
				if (why !== null) this.nudge(`[A hook says that the work isn't at its end: ${why}]`);
				else return this.#take();
				return true;
			}
			await this.#take();
			return true;
		};
		for (;;) {
			try {
				if (!(await step())) return;
			} catch (error) {
				if (!this.#isWanted || !this.signal.aborted || this.#stopped) throw error;
				[cut, empty] = [0, 0];
				if (this.#retry) this.#retried(this.#retry.said);
				this.calls.close(INTERRUPTED);
				// Taken back meanwhile: the model goes on where it was.
				if (!(await this.#take())) this.#goOn();
			}
		}
	}

	/** The model hears what is another day or mode by now, and that its answer isn't at its end. Not that a request failed. */
	#goOn() {
		const { chat } = this;
		const now = { mode: this.info().mode, day: dayOf(Date.now()) };
		const isBroken = chat.messages().at(-1)?.role === "model";
		if (this.info().adviser) return isBroken ? this.nudge(BROKE_OFF, now) : undefined;
		const text = messageText(isBroken ? BROKE_OFF : "", [], { ...now, before: chat.lastSent ?? null, from: { by: "user" }, title: "", lead: this.#cutAtRest() });
		if (text) this.nudge(text, now);
	}

	/** What the model hears of a cut that no message came after: a word of its own would stand behind a plan that the chat rests on. */
	#cutAtRest(): string {
		const { compacted, entries } = this.chat;
		if (compacted?.way !== "slide" || entries.some((entry) => entry.t === "message" && !entry.blocked && entry.id > compacted.id)) return "";
		return cutWord(compacted.at, compacted.from);
	}

	/** A word of the engine's own to the model. The page doesn't show it. */
	nudge(text: string, { mode, day } = this.chat.lastSent ?? { mode: this.info().mode, day: dayOf(Date.now()) }, news?: string) {
		this.chat.add({
			t: "message",
			id: this.number(),
			at: Date.now(),
			from: { by: "itself" },
			text,
			files: [],
			sent: text,
			media: [],
			mode,
			day,
			own: true,
			...(news !== undefined && { news }),
			...(this.talk.foreign && { foreign: true }),
			...(this.talk.outside && { outside: true }),
		});
	}

	/** A question of Arbor's own, as a row of the chat. The page knows it by `tool`. */
	question(tool: string, title: string, detail = ""): ToolItem {
		return this.row({ tool, kind: "question", state: "running", title, detail });
	}

	row(fields: Pick<ToolItem, "tool" | "kind" | "state" | "title"> & { detail?: string }): ToolItem {
		const item: ToolItem = {
			type: "tool", id: this.number(), at: Date.now(), detail: "", detailKind: "text", written: 0, ask: null, output: "", files: [],
			session: null, took: null, cut: false, ...fields,
		};
		this.talk.change({ type: "add", item });
		return item;
	}

	/** No call of the model's: it doesn't read this. */
	answered({ type, ask, output, written, cut, ...shown }: ToolItem, yes: boolean, text: string) {
		const state = yes ? "done" : this.signal.aborted ? "stopped" : "refused";
		this.add({ ...shown, t: "result", call: "", state, text, media: [] });
		this.check();
	}

	/** Sessions wrote to this one again and again, and the user never did: whether it goes on. What the user writes meanwhile is a yes. */
	async #goesOn() {
		const { talk } = this;
		const item = this.question("messages", `${talk.heard} messages from other sessions`);
		const wrote = new AbortController();
		talk.wrote = () => wrote.abort();
		const question = `Since you last wrote here, ${talk.heard} messages came from other sessions, and each one costs a turn. Should this session go on with them?`;
		const answer = await this.calls.wait(item.id, { type: "question", question, options: [GO, "Not now"] }, AbortSignal.any([this.signal, wrote.signal]));
		const yes = wrote.signal.aborted || (answer?.type === "question" && answer.text.trim() === GO);
		if (yes) talk.heard = 0;
		else talk.resting = !this.signal.aborted;
		this.answered(item, yes, yes ? "It goes on." : "What other sessions send waits until you write here.");
	}

	/**
	 * What waits goes into the conversation, and the files are kept as they are now. False when the model gets nothing of it. With
	 * `first`, at the beginning, that ends the turn.
	 */
	async #take(first = false): Promise<boolean> {
		const { talk } = this;
		let got = false;
		this.#isWanted = false;
		if (this.signal.aborted && !this.#stopped) this.#stopper = new AbortController();
		this.core.collect(talk);
		for (const item of talk.uncopied.splice(0)) await this.#copy(item);
		if (talk.next) await this.hooks.load();
		for (let queued = talk.next; queued; queued = talk.next) {
			const { message, from, foreign } = queued;
			if (from.by === "session" && talk.heard >= MOST_HEARD) {
				await this.#goesOn();
				continue;
			}
			const { no, more } = await this.hooks.submit(message.text);
			// Taken back meanwhile: what the hook said was about this one only.
			if (!talk.queue.includes(queued)) continue;
			const item = this.#enter(queued, { blocked: no !== null, more });
			if (no !== null) {
				const text = `A hook stopped this message, and the model doesn't get it: ${no}`;
				if (first && !got && !talk.next) throw new Error(text);
				this.note(text);
				continue;
			}
			got = true;
			if (from.by === "user" && !foreign) talk.keptOn = 0;
			await this.#copy(item);
		}
		return got;
	}

	/** The message that it works on. */
	get message(): number {
		return this.copies.at(-1) ?? this.chat.entries.findLast((entry) => entry.t === "message")?.id ?? 0;
	}

	/** Keeps the files as they are now, for the way back to this message. */
	async #copy(item: number) {
		this.copies.push(item);
		if (this.info().adviser) return; // It changes none.
		const said = await untilStop(this.core.checkpoints.make(this.info(), item, this.signal), this.signal).catch((error) => {
			this.check();
			return `The files as they are now could not be kept: ${reason(error)}`;
		});
		if (said) this.note(said);
	}

	/** One that waited. Gives its number. `more`: what a hook adds for the model. */
	#enter(queued: Queued, { blocked = false, more = "" } = {}): number {
		const { talk, core } = this;
		const { message, from, foreign, lead } = queued;
		const info = this.info();
		const { files, media, missed } = this.#keep(message.files);
		const before = this.chat.lastSent ?? null;
		const day = dayOf(Date.now());
		const title = from.by === "session" && core.store.has(from.session) ? core.store.session(from.session).title : "";
		talk.foreign ||= foreign && !blocked;
		talk.outside ||= queued.outside === true && !blocked;
		const { head } = this.chat;
		const ofAdviser = isUsers(from) && !foreign ? core.advisers.lead(message.text, !head || head.tools.some(({ name }) => name === GIVES)) : "";
		// An adviser gets the words and the day: no name of a session, no path.
		const sent = info.adviser ? messageText(message.text, files.map((file) => basename(file)), { day, mode: info.mode, before: { day: "", ...before, mode: info.mode }, from: { by: "user" }, title: "", lead: "" })
			: messageText(message.text, files, { day, mode: info.mode, before, from, title, lead: [this.#cutAtRest(), lead, ofAdviser].filter(Boolean).join(" ") });
		const id = this.number();
		this.add({
			t: "message",
			id,
			at: Date.now(),
			from,
			text: message.text,
			files,
			media: blocked ? [] : media,
			mode: info.mode,
			day,
			sent: blocked ? "" : more ? `${sent}\n\n[Added by a hook: ${more}]` : sent,
			...(blocked && { blocked: true }),
			...(talk.foreign && { foreign: true }),
			...(talk.outside && { outside: true }),
			...(foreign && isUsers(from) && { unsure: true }),
		});
		talk.queue.splice(talk.queue.indexOf(queued), 1);
		if (from.by === "session") talk.heard++;
		if (missed.length) this.note(`The model gets only the path of what can't be read right now: ${missed.join(", ")}`);
		core.update(talk.id, { updated: Date.now(), ...(!info.title && !blocked && { title: titleOf(message.text, files) }) });
		return id;
	}

	/** Media stay as they were when they were sent, in the session's own folder; what was pasted moves there. */
	#keep(files: string[]): { files: string[]; media: string[]; missed: string[] } {
		const pasted = join(this.core.store.data, "pasted") + sep;
		const kept: string[] = [];
		const media: string[] = [];
		const missed: string[] = [];
		for (const file of files) {
			const path = resolve(file);
			let mine: string | null = null;
			try {
				mine = this.keepMedia(path, path.startsWith(pasted));
			} catch {
				// Another program has it open. The message counts all the same.
				missed.push(path);
			}
			kept.push(path.startsWith(pasted) && mine ? mine : path);
			if (mine && MEDIA.test(path)) media.push(mine);
		}
		return { files: kept, media, missed };
	}

	/** A copy of a file for the model; null when it is none for it. */
	keepMedia(path: string, move = false): string | null {
		const size = statSync(path, { throwIfNoEntry: false })?.size;
		if (size === undefined || (!move && (!MEDIA.test(path) || size > LARGEST_MEDIA))) return null;
		const folder = join(this.folder, "files");
		if (dirname(path) === folder) return path;
		mkdirSync(folder, { recursive: true });
		const to = join(folder, move ? `${newId()}-${basename(path)}` : newId() + extname(path).toLowerCase());
		if (move) renameSync(path, to);
		else copyFileSync(path, to);
		return to;
	}

	/** One that fails here only lacks tools. */
	async #ready(source: Source) {
		try {
			await source.ready?.(this.info());
		} catch (error) {
			console.error(`A part of Arbor could not get ready: ${reason(error)}`);
		}
	}

	/** The tools there are now, and what every request begins with, if the chat has nothing yet. */
	async #prepare() {
		if (this.info().adviser) return this.chat.head ? undefined : this.newHead();
		await untilStop(Promise.all(this.core.sources.map((source) => this.#ready(source))), this.signal);
		const info = this.info();
		const names = new Set<string>();
		this.tools = this.core.sources
			.flatMap((source) => source.tools(info))
			.filter(({ name }) => !names.has(name) && names.add(name));
		if (!this.chat.head) {
			await this.newHead();
			if (!info.parent) this.#tellOldNames(info.folder);
			return;
		}
		const told = this.chat.news;
		const news = told === undefined || this.how === "compact" ? null : this.#news(told);
		if (news) this.nudge(`[${news.says}]`, undefined, news.now);
		const known = new Set(this.chat.head.tools.map(({ name }) => name));
		const late = this.tools.filter(({ name }) => !known.has(name) && !this.talk.told.has(name)).map(({ name }) => name);
		if (!late.length) return;
		for (const name of late) this.talk.told.add(name);
		this.note(
			`New since this chat began: ${late.join(", ")}. This chat can use them after it is made shorter; a new one has them.`,
		);
	}

	#news(told: string | null) {
		return this.core.sources.find((source) => source.news)?.news?.(this.info(), told) ?? null;
	}

	#tellOldNames(folder: string) {
		try {
			const { oldNames } = this.core.store;
			const files = oldFiles(folder).filter(({ path }) => !oldNames.get().includes(path));
			if (!files.length) return;
			this.note(oldFilesNote(files));
			oldNames.change((all) => [...new Set([...all, ...files.map(({ path }) => path)])]);
		} catch {
			// The disk is busy: the next session tells it.
		}
	}

	async newHead() {
		const info = this.info();
		this.talk.advised = false; // What it read of that is in the part that goes.
		if (info.adviser) return this.chat.add({ t: "head", id: this.chat.next, system: ADVISES, rules: "", tools: [] });
		const rules = readRules(String(this.core.setting("rules.own")), info.folder);
		const asked = this.core.sources.map(async (source) => (await source.prompt?.(info)) ?? "");
		const more = await untilStop(Promise.all(asked), this.signal);
		const news = this.#news(null)?.now;
		const tools: ToolSpec[] = this.tools.map(({ name, about, schema }) => ({ name, about, schema }));
		this.chat.add({ t: "head", id: this.chat.next, system: systemPrompt(info.folder, String(this.core.setting("rules.prompt")), rules, more), rules, tools, ...(news && { news }) });
	}

	// ---- A request

	ref(): ModelRef {
		const { model } = this.core.store.session(this.talk.id);
		if (!model)
			throw new Error("No model is set up yet. Add a provider in the settings, then choose a model below the message box.");
		return model;
	}

	async model(): Promise<ModelInfo> {
		return untilStop(this.core.servers.info(this.ref(), this.signal), this.signal);
	}

	/** One answer; when the conversation is too long for the model, after it was made shorter. */
	async #answer(): Promise<ModelAnswer> {
		for (let shorter = 0; ; shorter++) {
			try {
				return await this.#ask();
			} catch (error) {
				if (!(error instanceof ModelError) || error.kind !== "tooLong") throw error;
				if (shorter === 2 || !(await this.#compactor.run("tooLong"))) {
					throw new Error(
						`${error.message}\n\nEven without its older part this chat is too long for the model. Begin a new session, or choose a model with a larger context.`,
					);
				}
			}
		}
	}

	async #ask(): Promise<ModelAnswer> {
		const ref = this.ref();
		const last = this.chat.lastAnswer?.answer.usage.model;
		if (last && (last.model !== ref.model || last.provider !== ref.provider)) {
			const told = this.chat.entries.findLast((entry) => entry.t === "note")?.text;
			const text = `From here on the model is ${ref.model}.`;
			if (told !== text) this.note(text);
		}
		const writer = new Writer(this);
		this.#notes = [];
		try {
			const estimate = chatSize(this.chat);
			const answer = await this.request(() => this.chat.messages(), null, (piece) => writer.take(piece), () => writer.drop());
			this.measure(answer.usage, estimate);
			writer.finish(answer);
			return answer;
		} catch (error) {
			writer.breakOff();
			throw error;
		} finally {
			this.#tellNotes();
		}
	}

	/** Sends what `make` gives, again where that may help. `drop`: what came until now is void. */
	async request(
		make: () => ModelMessage[],
		maxOutput: number | null,
		take: (piece: Piece) => void,
		drop: () => void,
	): Promise<ModelAnswer> {
		const { core, talk } = this;
		const head = this.chat.head;
		if (!head) throw new Error("The chat has no beginning.");
		let tries = 0;
		const search: Search = { left: null, out: [], trial: null };
		this.chat.onTrial.clear();
		for (;;) {
			this.check();
			// Asked anew each time: the user may have chosen another model while a server was down.
			const ref = this.ref();
			this.#asks = ref.provider;
			const model = await this.model();
			if (this.#server?.of !== ref.provider)
				this.#server = { of: ref.provider, server: await untilStop(core.servers.server(ref.provider), this.signal) };
			this.#window = model.context;
			const { thinking } = this.info();
			const messages = make();
			const wanted = maxOutput ?? (Number(core.setting("models.longestAnswer")) || null);
			const request = {
				model, system: head.system, tools: head.tools, messages, session: talk.id, folder: this.info().folder,
				maxOutput: wanted && model.maxOutput ? Math.min(wanted, model.maxOutput) : wanted,
				thinking, // One that the model doesn't have becomes the nearest there.
			};
			let over = false;
			let told = 0;
			let phase: Live["phase"] | null = null;
			const hear = (piece: Piece) => {
				if (over) return;
				if (piece.type === "level") {
					core.servers.lost(ref, piece.left);
					// The user may have chosen another one meanwhile.
					if (this.info().thinking === thinking) core.update(talk.id, { thinking: piece.now });
					return this.note(piece.text);
				}
				if (piece.type !== "live") return take(piece);
				if (piece.live.phase === phase && Date.now() - told < LIVE_EVERY) return;
				[phase, told] = [piece.live.phase, Date.now()];
				core.tell({ type: "live", session: talk.id, live: piece.live });
			};
			try {
				const answer = await untilStop(core.counted(talk.id, core.models.send(this.#server.server, request, this.signal, hear)), this.signal);
				for (const blamed of [...search.out, search.trial]) if (blamed) this.#leave(blamed);
				this.chat.onTrial.clear();
				this.#retried("The model's server is back.");
				return answer;
			} catch (thrown) {
				this.check();
				const error = toModelError(thrown);
				// What a provider sealed can lose its worth, e.g. with another key.
				const sealed = messages.some((message) => message.role === "model" && message.answer.sealed);
				if (error.kind === "refused" && sealed && /thinking|signature|reasoning|encrypted/i.test(error.message)) {
					this.chat.add({ t: "bare", id: this.chat.next });
					drop();
					continue;
				}
				if (error.kind === "refused" && this.#blame(error, search)) {
					drop();
					continue;
				}
				const wait = waitFor(error, tries);
				if (wait === null) {
					this.#retried(`It was tried ${tries + 1} times.`);
					throw error;
				}
				drop();
				if (!error.loads) tries++;
				const next = error.loads ? "The server still loads its model. Arbor waits for it, and Stop ends the waiting." : `Trying again in ${Math.ceil(wait / 1000)} s.`;
				const text = `${error.message}\n${next}`;
				if (this.#retry) talk.change({ type: "set", id: this.#retry.id, fields: { text } });
				else talk.change({ type: "add", item: { type: "note", id: this.number(), at: Date.now(), level: "info", text } });
				this.#retry = { id: this.#retry?.id ?? this.chat.next - 1, said: error.message };
				await pause(wait, this.signal);
			} finally {
				over = true;
				core.tell({ type: "live", session: talk.id, live: null });
			}
		}
	}

	/**
	 * A picture that is refused would make every later request fail as well, so the model doesn't get it any more. When it may be one of
	 * several, each is left out in turn. The request that passes tells: when none does, the files weren't to blame, and all are back in the
	 * next one. False when it isn't about a file.
	 */
	#blame({ files: named, message }: ModelError, search: Search): boolean {
		const { chat } = this;
		const files = named.filter((file) => !chat.isOut(file));
		if (!files.length) return false;
		search.trial = null;
		if (files.length === 1) {
			search.left = null;
			search.out.push({ files, why: message });
		} else {
			search.left ??= files.slice(0, MOST_TRIED);
			const next = search.left.shift();
			const all = next ? [] : this.#suspects(search);
			if (next) search.trial = { files: [next], why: message };
			else if (all.length) search.out.push({ files: all, why: `${message}\nIt didn't say which one it means.` });
			else return false;
		}
		chat.onTrial = new Set([...search.out, search.trial].flatMap((blamed) => blamed?.files ?? []));
		return true;
	}

	/** Nobody knows which: first those go that no answer has covered yet, then all. */
	#suspects({ out }: Search): string[] {
		const { chat } = this;
		const gone = out.flatMap(({ files }) => files);
		const media = (from: number) => {
			const all = chat.entries.slice(from).flatMap((entry) => (entry.t === "message" || entry.t === "result" ? entry.media : []));
			return [...new Set(all)].filter((file) => !chat.leftOut.has(file) && !gone.includes(file));
		};
		// The results of an answer stand behind it.
		const newest = media(chat.entries.findLastIndex((entry) => entry.t === "answer") + 1);
		return newest.length ? newest : media(0);
	}

	/** For good. The page keeps them. */
	#leave({ files, why }: Blamed) {
		const { chat } = this;
		chat.add({ t: "left", id: chat.next, files });
		const [what, them] = files.length === 1 ? ["a picture or file", "it"] : [`${files.length} pictures or files`, "them"];
		this.note(`The provider refused ${what} of this chat, so the model doesn't get ${them}: ${why}`);
	}

	#retried(text: string) {
		if (this.#retry) this.add({ t: "note", id: this.#retry.id, at: Date.now(), level: "info", text });
		this.#retry = null;
	}

	/** Remembers how many of the server's tokens one of ours is. */
	measure(usage: Usage, estimate: number) {
		if (usage.prompt > 0 && estimate > 0) this.talk.scale = Math.min(4, Math.max(0.2, usage.prompt / estimate));
	}
}

/** Shows an answer while it is written, and puts it into the log at its end. */
class Writer {
	#ids: AnswerEntry["ids"] = { thinking: null, text: null, calls: [] };
	#text = { thinking: "", text: "" };
	#began = 0;
	#thinksSince = 0;
	#took: number | null = null;
	/** By the id its server gave it. */
	#calls = new Map<string, { id: number; written: number; told: number }>();

	constructor(private readonly turn: Turn) {}

	#first(): number | null {
		const ids = [this.#ids.thinking, this.#ids.text, ...[...this.#calls.values()].map(({ id }) => id)].filter(
			(id) => id !== null,
		);
		return ids.length ? Math.min(...ids) : null;
	}

	#part(type: "thinking" | "text", text: string) {
		const { talk } = this.turn;
		if (type === "thinking" && this.#took === null) this.#thinksSince ||= Date.now();
		let id = this.#ids[type];
		if (id === null) {
			id = this.#ids[type] = this.turn.number();
			const base = { id, at: (this.#began ||= Date.now()), text: "" };
			talk.change({ type: "add", item: type === "text" ? { type, ...base } : { type, ...base, took: null } });
		}
		this.#text[type] += text;
		talk.more(id, text);
	}

	#thought() {
		if (this.#ids.thinking === null || this.#took !== null) return;
		this.#took = Date.now() - this.#thinksSince;
		this.turn.talk.change({ type: "set", id: this.#ids.thinking, fields: { took: this.#took } });
	}

	#call(name: string): number {
		const tool = this.turn.calls.toolOf(name) ?? { name, kind: "read" as const };
		return this.turn.row({ tool: tool.name, kind: tool.kind, state: "writing", title: tool.name }).id;
	}

	take(piece: Piece) {
		if (piece.type === "live") return;
		if (piece.type !== "thinking") this.#thought();
		if (piece.type === "thinking" || piece.type === "text") {
			if (piece.text) this.#part(piece.type, piece.text);
		} else if (piece.type === "call") this.#calls.set(piece.id, { id: this.#call(piece.name), written: 0, told: 0 });
		else if (piece.type === "args") {
			const call = this.#calls.get(piece.id);
			if (!call) return;
			call.written += piece.text.length;
			if (Date.now() - call.told < WRITTEN_EVERY) return;
			call.told = Date.now();
			this.turn.talk.change({ type: "set", id: call.id, fields: { written: call.written } });
		}
	}

	/** The whole answer, in place of its pieces. */
	finish(answer: ModelAnswer) {
		const { turn } = this;
		this.#thought();
		for (const type of ["thinking", "text"] as const) {
			const missing = answer[type].startsWith(this.#text[type]) ? answer[type].slice(this.#text[type].length) : "";
			if (missing.trim() || (missing && this.#ids[type] !== null)) this.#part(type, missing);
			else if (this.#ids[type] !== null && !answer[type].startsWith(this.#text[type])) {
				turn.talk.change({ type: "set", id: this.#ids[type], fields: { text: answer[type] } });
			}
		}
		const last = answer.calls.at(-1);
		const taken = new Set(
			turn.chat.entries.flatMap((entry) => (entry.t === "answer" ? entry.answer.calls.map(({ id }) => id) : [])),
		);
		for (const call of answer.calls) {
			const shown = this.#calls.get(call.id)?.id ?? this.#call(call.name);
			this.#ids.calls.push(shown);
			// Some servers number the calls of each answer anew: a result would go to the wrong one.
			if (!call.id || taken.has(call.id)) {
				call.id = `call-${newId()}`;
				answer.sealed = null; // It has the old ids in it.
			}
			taken.add(call.id);
			// Cut at the longest length: what is there may look whole and mean something else.
			const cut = answer.end === "length" && call === last && !isObject(call.args);
			call.args = this.#sound(call.id, call.args, cut);
		}
		if (this.#first() === null && !this.#ids.calls.length) return;
		this.#log({ t: "answer", at: this.#began || Date.now(), answer, ids: this.#ids, took: this.#took });
		turn.counted =
			answer.usage.prompt > 0
				? { tokens: answer.usage.prompt + answer.usage.written, entries: turn.chat.entries.length }
				: null;
	}

	#log(entry: AnswerEntry) {
		const { chat, talk, items } = this.turn;
		talk.flush();
		chat.add(entry);
		for (const item of itemsOf(entry)) {
			talk.settled(item.id);
			items.push(item);
		}
	}

	/** Another try begins: nothing of this one stays. */
	drop() {
		const first = this.#first();
		if (first !== null) this.turn.talk.change({ type: "cut", from: first });
		this.#ids = { thinking: null, text: null, calls: [] };
		this.#text = { thinking: "", text: "" };
		this.#took = null;
		this.#began = this.#thinksSince = 0;
		this.#calls.clear();
	}

	/** Stopped or lost: what is there stays, but for calls that nobody will run. */
	breakOff() {
		const { talk } = this.turn;
		this.#thought();
		const calls = [...this.#calls.values()].map(({ id }) => id);
		if (calls.length) talk.change({ type: "cut", from: Math.min(...calls) });
		const { thinking, text } = this.#text;
		const ids = { ...this.#ids, calls: [] };
		if (ids.thinking === null && ids.text === null) return;
		const usage: Usage = {
			model: this.turn.ref(), at: Date.now(), prompt: 0, cached: 0, written: 0, readSpeed: 0, writeSpeed: 0, measured: true,
			firstPiece: 0, time: 0, drafted: 0, draftsKept: 0, cost: null,
		};
		this.#log({
			t: "answer",
			at: this.#began,
			answer: { text, thinking, calls: [], sealed: null, end: "done", usage },
			ids,
			took: this.#took,
			cut: true,
		});
	}

	/** The arguments as they go back to the model: many servers fail on what is no JSON object. */
	#sound(id: string, args: string, cut: boolean): string {
		try {
			if (cut) throw new Error(CUT);
			const read = readArgs(args);
			return isObject(args) ? args : JSON.stringify(read);
		} catch (error) {
			this.turn.calls.broken.set(id, reason(error));
			return "{}";
		}
	}
}
