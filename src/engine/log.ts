/**
 * A chat on the disk: `log.jsonl` in its session's folder. It only grows, a line for each thing that happened, so a crash costs
 * the line being written at most, and a long chat is never written again. What a line says to the model is settled when it is
 * written: a request made from the log is byte for byte what it was before, also after a restart.
 *
 * It is read from its end: a page gets its last items, a turn what the model still reads. Nothing of a chat is kept in memory
 * between turns.
 */

import { readFileSync } from "node:fs";
import type { Item, ModelAnswer, ModelMessage, Mode, Origin, ToolItem, ToolSpec } from "../api";
import { Lines, readBack } from "./disk";
import type { Way } from "./rules";

export type MessageEntry = {
	t: "message"; id: number; at: number; from: Origin;
	text: string; files: string[]; // As the page shows it.
	sent: string; media: string[]; // As the model reads it.
	mode: Mode; day: string;
	foreign?: true; // Words from elsewhere were in its turn.
	outside?: true; // As `ToolContext.outside`, when it was written.
	unsure?: true; // It says that it is the user's, but came through a file that any program could have written.
	own?: true; // The engine's own words to the model: no item.
	news?: string; // As in `Head`, from here on.
	blocked?: true; // The model never got it: a hook said no.
};
export type AnswerEntry = {
	t: "answer"; at: number; // When it began.
	answer: ModelAnswer;
	ids: { thinking: number | null; text: number | null; calls: number[] };
	took: number | null; // How long it thought.
	cut?: true; // Stopped or lost on the way.
};
/** `text` is what the model reads and the item shows. `whole`: files with all of what is cut in the item. */
export type ResultEntry = Omit<ToolItem, "type" | "ask" | "output" | "written" | "cut"> & {
	t: "result"; call: string; text: string; media: string[]; whole?: Whole; outside?: true;
};
export type Whole = { detail?: string; output?: string };
export type NoteEntry = { t: "note"; id: number; at: number; level: "info" | "error"; text: string; provider?: string; undo?: boolean } & Way; // `undo`: only as `walk` gives it.
/** One thing of what was put away, by its number. */
export type Row = { id: number; as: "summary" | "plan" | "report" | "told" | "file" | "answer" | "step"; text: string };
export type CompactedEntry = {
	t: "compacted"; id: number; at: number;
	from: number; // The first item that is still sent word for word.
	text: string; summary: string; // `text`: what the model reads in place of what came before, the summary in it.
	said: string[]; // The user's own words before `from`, for the next summary.
	given: string[]; // The files they gave.
	before: number; after: number;
	foreign?: true; // Words from elsewhere were in the turn before it, and may be in the summary.
	outside?: true;
	way?: "slide"; // Taken out: the model has a note of Arbor's, and no summary.
	/** For the next one: how many there were, the mode then, and what is carried on. Arbor before 5.0.11 wrote none of it. */
	cuts?: number; mode?: Mode; rows?: Row[];
};
/** What each request begins with. It stays until a compaction, whatever changes around it. */
export type Head = { system: string; rules: string; tools: ToolSpec[]; news?: string }; // `news`: what the tools name, see `ToolSource.news`.

export type Entry =
	| { t: "session"; info: object } // The first line: what the list knew of it then, in case the list is lost.
	| MessageEntry | AnswerEntry | ResultEntry | NoteEntry | CompactedEntry
	| ({ t: "head"; id: number } & Head)
	| { t: "left"; id: number; files: string[] } // Media that a provider refused: the model gets a line in their place.
	| { t: "bare"; id: number } // What providers sealed in the answers before it is not sent any more.
	/** Taken back to before this item; null: only the files. */
	| ({ t: "back"; to: number | null } & Turning)
	/**
	 * Takes the last `back` or `forth` before it back: the chat is as it was right before that one, without what came since. `again`: that
	 * one was a `forth`, so what it had taken back counts again. Without a `note` it is of Arbor before 5.0.13, and nothing had come since.
	 */
	| ({ t: "forth"; again?: boolean } & Turning);
/** `failed`: the last turn had failed until then. `rules`: the user's own, what they were until then and what they are since. `what`: `note` without its details. `note`: what the page shows of it; Arbor 5.0 wrote none. */
type Turning = { files?: boolean; failed?: boolean; rules?: [was: string, now: string]; what?: string; note?: { id: number; at: number; text: string } };
type Line = Entry & { next: number };
type Back = Extract<Line, { t: "back" }>;
/** Where the chat went back or forth. */
export type Turned = Extract<Line, { t: "back" | "forth" }>;

export const INTERRUPTED =
	"This call was stopped before its end. What it did until then is not known: look before you do it again.";

/** The user's own words, also those that a schedule kept for them. */
export const isUsers = ({ by }: Origin) => by === "user" || by === "schedule";

/** What the page or the terminal gave, or a schedule. */
export const isGiven = (entry: MessageEntry) => isUsers(entry.from) && !entry.unsure && !entry.blocked;

/** The number of its first item. */
export function idOf(entry: Entry): number {
	if (entry.t === "answer")
		return Math.min(...[entry.ids.thinking, entry.ids.text, ...entry.ids.calls].filter((id) => id !== null));
	return "id" in entry ? entry.id : 0;
}

/**
 * The entries of a chat from the last one on, without what was taken back, until `take` returns true. A restore comes as its note, and
 * goes to `back` when it has none.
 */
function walk(path: string, take: (entry: Entry) => boolean | void, back?: (line: Back) => void) {
	let gone = Number.POSITIVE_INFINITY;
	let isOut = false; // All from here back to the last `back` or `forth` left the chat, and that one with it.
	let isUndone = false; // By a `forth` of an older Arbor: that `back` stays with its note.
	let isLast = true; // Only the last one can be taken back.
	let isNext = false; // Right before what left: a `forth` there is told of by the one that is back.
	readBack(path, (line: Line) => {
		const isTurn = line.t === "back" || line.t === "forth";
		if (isOut) {
			isOut = !(isNext = isTurn);
			return false;
		}
		const wasNext = isNext;
		isNext = false;
		if (!isTurn) return line.t !== "session" && idOf(line) < gone && take(line);
		const { note } = line;
		const undo = isLast && note !== undefined;
		isLast = false;
		const isShown = note && note.id < gone && !(wasNext && line.t === "forth");
		let text = note?.text;
		if (line.t === "forth") [isOut, isUndone] = [note !== undefined, !note];
		else {
			if (!note && !isUndone && line.next <= gone) back?.(line);
			if (isUndone) text = `Undone: ${text}`;
			else if (line.to !== null) gone = Math.min(gone, line.to);
			isUndone = false;
		}
		return isShown && take({ t: "note", level: "info", ...note, text: text!, undo });
	});
}

/** The last time the chat went back or forth, which can be taken back. */
export function lastBack(path: string): Turned | null {
	let last: Turned | null = null;
	readBack(path, (line: Line) => {
		if (line.t !== "back" && line.t !== "forth") return false;
		// An older Arbor's way forth ended it.
		if (line.t === "back" || line.note) last = line;
		return true;
	});
	return last;
}

/** Only to add to: it knows the next number, no more. */
export class LogFile {
	next = 1;
	readonly #lines: Lines;

	constructor(readonly path: string) {
		this.#lines = new Lines(path);
		readBack(path, (line: Line) => {
			this.next = line.next ?? 1;
			return true;
		});
	}

	add(entry: Entry) {
		this.#lines.add({ next: this.next, ...entry });
	}

	close() {
		this.#lines.close();
	}
}

/** What the model still reads of a chat, while a turn runs. */
export class Log extends LogFile {
	/** The last summary, then what came from its `from` on. */
	compacted: CompactedEntry | null = null;
	entries: Entry[] = [];
	head: (Head & { id: number }) | null = null;
	readonly leftOut = new Set<string>();
	/** Left out as well for the moment, to see whether these are what a provider refuses. */
	onTrial = new Set<string>();

	constructor(path: string) {
		super(path);
		let bare = false;
		walk(path, (entry) => {
			if (this.compacted && idOf(entry) < this.compacted.from) return true;
			if (entry.t === "compacted") this.compacted ??= entry;
			else if (entry.t === "head") this.head ??= entry;
			else if (entry.t === "bare") bare = true;
			else if (entry.t === "left") for (const file of entry.files) this.leftOut.add(file);
			else {
				if (bare && entry.t === "answer") entry.answer.sealed = null;
				this.entries.push(entry);
			}
			return false;
		});
		this.entries.reverse();
	}

	override add(entry: Entry) {
		super.add(entry);
		if (entry.t === "head") this.head = entry;
		else if (entry.t === "left") for (const file of entry.files) this.leftOut.add(file);
		else if (entry.t === "compacted") {
			this.compacted = entry;
			this.entries = this.entries.filter((old) => idOf(old) >= entry.from);
		} else if (entry.t === "bare") {
			for (const old of this.entries) if (old.t === "answer") old.answer.sealed = null;
		} else this.entries.push(entry);
	}

	#lastWhere<T extends Entry["t"]>(t: T): Extract<Entry, { t: T }> | undefined {
		return this.entries.findLast((entry) => entry.t === t) as Extract<Entry, { t: T }> | undefined;
	}

	get lastMessage() {
		return this.#lastWhere("message");
	}

	/** The last one that the model has read. */
	get lastSent(): MessageEntry | undefined {
		return this.entries.findLast((entry): entry is MessageEntry => entry.t === "message" && !entry.blocked);
	}

	/** Whether the last turn had words from elsewhere in it, also when they are put away. */
	get foreign(): boolean {
		return (this.lastSent ?? this.compacted)?.foreign === true;
	}

	/** What the model knows of what its tools name. An Arbor before 5.0.13 kept none. */
	get news(): string | undefined {
		const { head } = this;
		const last = this.entries.findLast((entry) => entry.t === "message" && entry.news !== undefined && entry.id >= (head?.id ?? 0));
		return (last as MessageEntry | undefined)?.news ?? head?.news;
	}

	/** Whether something from outside came in since the user's last message, also when it is put away. */
	get outside(): boolean {
		const last = this.entries.findLast((entry) => (entry.t === "message" && !entry.blocked) || (entry.t === "result" && entry.outside));
		return ((last ?? this.compacted) as MessageEntry | undefined)?.outside === true;
	}

	/** Whether there is something that the model hasn't answered, or an answer of its that isn't at its end. */
	get isOpen(): boolean {
		const last = this.entries.findLast((entry) => entry.t === "answer" || (entry.t === "message" && !entry.blocked) || (entry.t === "result" && entry.call));
		if (last?.t !== "answer") return last !== undefined;
		const { text, calls, end } = last.answer;
		return last.cut === true || end !== "done" || calls.length > 0 || !text.trim();
	}

	get lastAnswer() {
		return this.#lastWhere("answer");
	}

	/** The calls of the last answer that have no result: without one no server takes the conversation. */
	openCalls(): { id: number; call: ModelAnswer["calls"][number] }[] {
		const at = this.entries.findLastIndex((entry) => entry.t === "answer");
		const last = this.entries[at];
		if (last?.t !== "answer") return [];
		const done = new Set(this.entries.slice(at).map((entry) => entry.t === "result" && entry.call));
		return last.answer.calls.map((call, n) => ({ id: last.ids.calls[n], call })).filter(({ call }) => !done.has(call.id));
	}

	/** Whether the last thing that happened is a finished plan. A later Arbor may have written lines that this one doesn't know. */
	restsOnPlan(): boolean {
		const last = this.entries.findLast(({ t }) => ["message", "answer", "result"].includes(t));
		return last?.t === "answer" && !last.cut && !last.answer.calls.length && (this.lastMessage ?? this.compacted)?.mode === "plan";
	}

	/** The files the user gave, also before the last summary. */
	given(): string[] {
		const files = this.entries.flatMap((entry) => (entry.t === "message" && isGiven(entry) ? entry.files : []));
		return [...(this.compacted?.given ?? []), ...files];
	}

	isOut(file: string): boolean {
		return this.leftOut.has(file) || this.onTrial.has(file);
	}

	#sendable(media: string[]): string[] {
		return media.filter((file) => !this.isOut(file));
	}

	#withoutLeft(text: string, media: string[]): string {
		return withoutLeft(text, media, (file) => this.isOut(file));
	}

	/** The conversation as the model gets it. Neighbouring messages are one: many servers want the roles to take turns. */
	messages(entries = this.entries): ModelMessage[] {
		const out: ModelMessage[] = [];
		const say = (text: string, files: string[]) => {
			const last = out.at(-1);
			if (last?.role === "user") {
				last.text += `\n\n${text}`;
				last.files.push(...files);
			} else out.push({ role: "user", text, files: [...files] });
		};
		const results = new Map<string, ResultEntry>();
		for (const entry of entries) if (entry.t === "result") results.set(entry.call, entry);
		if (this.compacted) say(this.compacted.text, []);
		for (const entry of entries) {
			if (entry.t === "message" && !entry.blocked) say(this.#withoutLeft(entry.sent, entry.media), this.#sendable(entry.media));
			if (entry.t !== "answer") continue;
			const { answer } = entry;
			// Stopped before it said anything: no message.
			if (!answer.text.trim() && !answer.calls.length) continue;
			out.push({ role: "model", answer: entry.cut ? { ...answer, thinking: "" } : answer });
			if (!answer.calls.length) continue;
			out.push({
				role: "results",
				results: answer.calls.map(({ id, name }) => {
					const result = results.get(id);
					return {
						id,
						name,
						ok: result?.state === "done",
						text: result ? this.#withoutLeft(result.text, result.media) : INTERRUPTED,
						files: this.#sendable(result?.media ?? []),
					};
				}),
			});
		}
		return out;
	}
}

function withoutLeft(text: string, media: string[], isOut: (file: string) => boolean): string {
	return [text, ...media.filter(isOut).map((file) => `[Left out, as the provider refused it: ${file}]`)].join("\n");
}

/**
 * What the model was sent under this number, on the line of the chat that still stands. Null: nothing, as it was taken back, a hook
 * kept it from the model, or only the page has it.
 */
export function sentAs(path: string, id: number): { text: string; files: string[] } | null {
	const out = new Set<string>();
	let result: ResultEntry | undefined;
	let sent: { text: string; files: string[] } | null = null;
	const give = (text: string, media: string[] = []) => {
		sent = { text: withoutLeft(text, media, (file) => out.has(file)), files: media.filter((file) => !out.has(file)) };
		return true;
	};
	walk(path, (entry) => {
		if (entry.t === "left") for (const file of entry.files) out.add(file);
		else if (entry.t === "result" && entry.id === id && entry.call) result = entry;
		else if (entry.t === "message" && entry.id === id) return entry.blocked || give(entry.sent, entry.media);
		else if (entry.t === "compacted" && entry.id === id) return give(entry.text);
		else if (entry.t === "answer") {
			const { answer, ids } = entry;
			const call = answer.calls[ids.calls.indexOf(id)];
			if (call) return give(`You called ${call.name} with ${call.args}\n\nIt gave:\n${result?.text ?? INTERRUPTED}`, result?.media);
			const calls = answer.calls.map(({ name, args }, n) => `[${ids.calls[n]}] ${name} ${args.slice(0, 200)}`);
			if ([ids.text, ids.thinking].includes(id)) return give([answer.text, ...calls].join("\n"));
		}
		return entry.t !== "result" && entry.t !== "note" && idOf(entry) < id;
	});
	return sent;
}

function toolItem({ id, at, tool, kind, state, title, detail, detailKind, text, files, session, took, whole, to, left, show, refusedBy }: ResultEntry): ToolItem {
	const shown = { id, at, tool, kind, state, title, detail, detailKind, files, session, took, ...(to && { to }), ...(left && { left }), ...(show && { show }), ...(refusedBy && { refusedBy }) };
	return { type: "tool", ...shown, written: 0, ask: null, output: text, cut: whole !== undefined };
}

/** The item of a result with all of it. */
function wholeItem(entry: ResultEntry): ToolItem {
	const item = toolItem(entry);
	try {
		const all = (file: string | undefined, short: string) => (file ? readFileSync(file, "utf8") : short);
		return { ...item, detail: all(entry.whole?.detail, item.detail), output: all(entry.whole?.output, item.output), cut: false };
	} catch {
		return item; // Somebody deleted the file: what is here still counts.
	}
}

/** A call that a crash left without a result. */
const brokenOff = (id: number, at: number, name: string): ToolItem => ({
	type: "tool", id, at, tool: name, kind: "read", state: "stopped", title: name, detail: "", detailKind: "text", written: 0,
	ask: null, output: INTERRUPTED, files: [], session: null, took: null, cut: false,
});

export function itemsOf(entry: Entry): Item[] {
	if (entry.t === "message" && !entry.own) {
		const { id, at, from, text, files } = entry;
		return [{ type: "message", id, at, from, text, files }];
	}
	if (entry.t === "answer") {
		const { at, answer, ids, took } = entry;
		const items: Item[] = [];
		if (ids.thinking !== null) items.push({ type: "thinking", id: ids.thinking, at, text: answer.thinking, took: took ?? 0 }); // Null is a thought that goes on.
		if (ids.text !== null) items.push({ type: "text", id: ids.text, at, text: answer.text });
		return items;
	}
	if (entry.t === "result") return [toolItem(entry)];
	if (entry.t === "note") {
		const { t, next, ...note } = entry as typeof entry & { next?: number };
		return [{ type: "note", ...note }];
	}
	if (entry.t === "compacted") {
		const { id, at, before, after, summary, way } = entry;
		return [{ type: "compacted", id, at, before, after, summary, ...(way && { way }) }];
	}
	return [];
}

/** What an entry has for the page, with a row for each call of an answer: the one of its result, if it has any, came before. */
function rowsOf(entry: Entry, whole: boolean, runs: boolean): Item[] {
	const items = whole && entry.t === "result" ? [wholeItem(entry)] : itemsOf(entry);
	if (entry.t === "answer") {
		const now = runs && ({ state: "running", output: "" } as const);
		entry.answer.calls.forEach((call, n) => items.push({ ...brokenOff(entry.ids.calls[n], entry.at, call.name), ...now }));
	}
	return items;
}

/** Every item from the last one on, one at a time; of those with the same number the first counts. `back`: as in `walk`. */
export function eachItem(path: string, { runs }: { runs: boolean }, take: (item: Item) => void, back: (line: Back) => void) {
	walk(path, (entry) => rowsOf(entry, false, runs).forEach(take), back);
}

/** Every item of a chat, whole, the oldest first. */
export function allItems(path: string): Item[] {
	return readItems(path, Number.POSITIVE_INFINITY, Number.POSITIVE_INFINITY, { whole: true }).items;
}

/** The last items before number `before`, `most` of them, the oldest first. `runs`: its last calls have no result yet. */
export function readItems(
	path: string,
	before: number,
	most: number,
	{ whole = false, runs = false } = {},
): { items: Item[]; more: boolean } {
	const items = new Map<number, Item>();
	walk(path, (entry) => {
		for (const item of rowsOf(entry, whole, runs)) if (item.id < before && !items.has(item.id)) items.set(item.id, item);
		// The results of an answer stand behind it, each with a smaller number than what may have come between them.
		return (entry.t === "answer" || entry.t === "message") && items.size > most;
	});
	const all = [...items.values()].sort((a, b) => a.id - b.id);
	return { items: all.slice(-most), more: all.length > most };
}

/** The items from this number on, the oldest first. */
export function itemsSince(path: string, from: number): Item[] {
	const items = new Map<number, Item>();
	walk(path, (entry) => {
		for (const item of rowsOf(entry, false, false)) if (item.id >= from && !items.has(item.id)) items.set(item.id, item);
		return (entry.t === "answer" || entry.t === "message") && idOf(entry) < from;
	});
	return [...items.values()].sort((a, b) => a.id - b.id);
}

/** Whether a call that started this session, or wrote to it, still is in the chat. */
export function hasSession(path: string, session: string): boolean {
	let has = false;
	walk(path, (entry) => (has = entry.t === "result" && entry.session === session));
	return has;
}

/** One item with all of it. */
export function readItem(path: string, id: number): Item | null {
	let found: Item | null = null;
	walk(path, (entry) => {
		const items = entry.t === "result" && entry.id === id ? [wholeItem(entry)] : itemsOf(entry);
		found = items.find((item) => item.id === id) ?? null;
		return found !== null || (entry.t !== "result" && entry.t !== "note" && idOf(entry) < id);
	});
	return found;
}

/** The words of the last answers, the newest last, for whoever asks what a session said. */
export function lastWords(path: string, most: number): string[] {
	const words: string[] = [];
	walk(path, (entry) => {
		if (entry.t === "answer" && entry.answer.text.trim()) words.push(entry.answer.text.trim());
		return words.length >= most;
	});
	return words.reverse();
}

/** The message with this number, when it is one of the chat. */
export function findMessage(path: string, id: number): MessageEntry | null {
	let found: MessageEntry | null = null;
	walk(path, (entry) => {
		if (entry.t === "message" && entry.id === id && !entry.own) found = entry;
		return entry.t === "message" && entry.id <= id;
	});
	return found;
}
