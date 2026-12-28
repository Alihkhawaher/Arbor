/** One session while this program runs: the items that change right now, what waits, and what the user allowed. */

import {
	type Answer,
	applyChange,
	type Asking,
	type Ask,
	type Change,
	type Chat,
	type Event,
	findItem,
	type Item,
	type Job,
	type Message,
	type NoteItem,
	type Origin,
	type ToolItem,
} from "../api";
import type { LogFile } from "./log";
import type { Turn } from "./turn";

/** A streamed piece waits so long for the next ones, in ms. */
const GATHER = 30;
/** From one such note's number to the next. */
export const BETWEEN = 1e-6;
/** The key of a yes to any command (`SessionInfo.commands`), for which `src/tools` asks. */
export const COMMANDS = "commands";
/** Who may do more. No session starts or tells one that may do more than itself. */
export const RANK: Record<Asking, number> = { secure: 0, auto: 1, bypass: 2 };

export interface Queued {
	id: string; message: Message; from: Origin;
	foreign: boolean; // Words from elsewhere led to it.
	outside?: boolean; // The session it is from had read something from outside.
	lead: string; // For the model alone, before the message.
	rests?: boolean; // It begins no turn, and goes in with the next one.
}

export class Talk {
	/** The items that aren't in the log yet, or not for good. `rev` counts every change of the chat. */
	readonly live: Chat;
	turn: Turn | null = null;
	clock = 0; // When the turn began, moved on by all the time in which it waited for the user.
	readonly queue: Queued[] = [];
	readonly jobs = new Map<string, { job: Job; stop: () => void; allow?: () => Promise<void> }>();
	asking: Asking = "auto";
	/** Lasting answers until the session ends, and those of a foreign turn, until the user's next message. */
	readonly yes = new Set<string>();
	readonly foreignYes = new Set<string>();
	foreign = false;
	outside = false; // As `ToolContext.outside`.
	/** Whether what the user allowed doesn't count now. In Bypass nobody asks whose words a turn has. */
	get isStrict() {
		return this.foreign && this.asking !== "bypass";
	}
	/** The session that started this one waits for its report. */
	owes = false;
	/** That one was told only of a failure: if this session goes on after all, it hears how it ended. */
	owed = false;
	/** The server's tokens for one of ours. */
	scale = 1;
	/** Tools the user was told about: they came after this chat began. */
	readonly told = new Set<string>();
	/** What the user was told about hooks, and the files they said no to. */
	readonly toldOfHooks = new Set<string>();
	/** How often in a row a hook had the model go on at its end. A wake doesn't begin that anew, only the user's own message. */
	keptOn = 0;
	/** Files are written back, or the session is taken away: nothing may begin. */
	held = false;
	/** How many messages of other sessions it read since the user wrote, and whether the user wants no more of them until then. */
	heard = 0;
	resting = false;
	/** The user wrote: ends the question whether it should go on with them. */
	wrote: (() => void) | null = null;
	/** Messages that came into the chat at the end of a turn: the files aren't kept for them yet. */
	readonly uncopied: number[] = [];
	/** Those that lie in the session's folder, from another window or from before a start. They go in with the next turn. */
	left: Queued[] = [];
	/** Those of them that lay there when the chat was only to be made shorter: they go on waiting. */
	readonly stays = new Set<string>();
	/** Why the last turn couldn't be saved, until the next one begins. Beside the items, as the chat's file doesn't have it. */
	trouble: NoteItem | null = null;
	/** How many requests began, and the latest of them whose numbers the session shows. */
	asked = 0;
	shown = 0;
	/** The highest number of an item that a page may have, also of one that couldn't be saved. Below 0: no page has had this chat yet. */
	last = -1;
	readonly #waiting = new Map<number, { type: Ask["type"]; end: (answer: Answer) => void }>();
	#more: { id: number; text: string } | null = null;
	#timer: NodeJS.Timeout | null = null;

	constructor(readonly id: string, private readonly tell: (event: Event) => void) {
		this.live = { session: id, rev: 0, items: [], more: false };
	}

	// ---- Messages that wait

	isHeld({ from }: Queued): boolean {
		return this.resting && from.by === "session";
	}

	/** The one that goes in next. */
	get next(): Queued | undefined {
		return this.queue.find((one) => !this.isHeld(one));
	}

	/** Whether one is there that begins a turn. */
	get isDue(): boolean {
		return this.queue.some((one) => !one.rests && !this.isHeld(one));
	}

	// ---- Items

	/** The chat's file is open. Its next numbers come after all that a page may have. */
	goesOn(log: LogFile) {
		log.next = Math.max(log.next, Math.floor(this.last) + 1);
	}

	/** An error that the chat's file can't take. Its number is one that no other item ever gets, and the next whole one stays free. */
	unsaved(text: string) {
		this.trouble = { type: "note", id: this.last + BETWEEN, at: Date.now(), level: "error", text };
		this.change({ type: "add", item: this.trouble });
		this.settled(this.trouble.id);
	}

	#say(change: Change) {
		if (change.type === "add") this.last = Math.max(this.last, change.item.id);
		if (change.type === "cut" && this.trouble && this.trouble.id >= change.from) this.trouble = null;
		applyChange(this.live, this.live.rev + 1, change);
		this.tell({ type: "chat", session: this.id, rev: this.live.rev, change });
	}

	change(change: Change) {
		this.flush();
		this.#say(change);
	}

	isLive(id: number): boolean {
		return findItem(this.live.items, id) >= 0;
	}

	/** An item that is in the log already. A call is on the page before its result, also when a crash was between them. */
	show(item: Item) {
		this.flush();
		if (item.type === "tool" || this.isLive(item.id)) {
			const { id, type, ...fields } = item;
			this.#say({ type: "set", id, fields });
			this.settled(id);
			return;
		}
		this.#say({ type: "add", item });
		this.settled(item.id);
	}

	/** From here on the log has it. */
	settled(id: number) {
		const at = findItem(this.live.items, id);
		if (at >= 0) this.live.items.splice(at, 1);
	}

	/** More of an item's text or output; gathered, as a quick model gives hundreds of pieces a second. */
	more(id: number, text: string) {
		if (!text) return;
		if (this.#more && this.#more.id !== id) this.flush();
		if (this.#more) this.#more.text += text;
		else this.#more = { id, text };
		this.#timer ??= setTimeout(() => this.flush(), GATHER);
	}

	flush() {
		if (this.#timer) clearTimeout(this.#timer);
		this.#timer = null;
		const more = this.#more;
		this.#more = null;
		if (more) this.#say({ type: "more", ...more });
	}

	item(id: number): Item | null {
		this.flush();
		return this.live.items[findItem(this.live.items, id)] ?? null;
	}

	/** The chat is another one now: whoever shows it finds a change missing and opens it again. */
	anew() {
		this.flush();
		this.live.rev++;
		this.#say({ type: "more", id: 0, text: "" });
	}

	// ---- What waits for the user

	get waits(): boolean {
		return this.#waiting.size > 0;
	}

	/** Shows the question on the call's row and waits. Null: stopped, or `again` was called, to look once more whether it must ask. */
	wait(id: number, ask: Ask, signal: AbortSignal): Promise<Answer | null> {
		const before = (this.item(id) as ToolItem | null)?.state ?? "running";
		return new Promise((done) => {
			const end = (answer: Answer | null) => {
				signal.removeEventListener("abort", stop);
				this.#waiting.delete(id);
				if (!this.waits) this.clock += Date.now();
				this.#again.delete(id);
				this.change({ type: "set", id, fields: { ask: null, state: before } });
				done(answer);
			};
			const stop = () => end(null);
			if (signal.aborted) return done(null);
			signal.addEventListener("abort", stop, { once: true });
			if (!this.waits) this.clock -= Date.now();
			this.#waiting.set(id, { type: ask.type, end });
			if (ask.type === "approval") this.#again.set(id, stop);
			this.change({ type: "set", id, fields: { ask, state: "waits" } });
		});
	}
	readonly #again = new Map<number, () => void>();

	/** The user allowed something: what waits for a yes looks again. */
	again() {
		for (const look of [...this.#again.values()]) look();
	}

	answer(id: number, answer: Answer) {
		const waiting = this.#waiting.get(id);
		if (waiting?.type !== answer.type) throw new Error("Nothing waits for this answer any more: there was one already, or the turn is over.");
		waiting.end(answer);
	}
}
