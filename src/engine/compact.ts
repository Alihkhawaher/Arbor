/**
 * How full the model's window is, and what is done before it is too full: the older part of the conversation becomes a summary
 * for the model. The chat keeps every item.
 */

import { type ContextUse, ModelError, type ModelInfo, type ModelMessage, OWN } from "../api";
import type { Core } from "./engine";
import { type Entry, type Head, idOf, isGiven, type Log, type Row } from "./log";
import { minuteOf } from "./prompt";
import { clip, cutWord, facts, newest, quoted, rowsIn, saidIn, settled, sizeOf, slideNote } from "./slide";
import type { Talk } from "./talk";
import type { Turn } from "./turn";

const ONE_MEDIA = 1_500;
const sizes = new WeakMap<Entry, number>();

function entrySize(entry: Entry): number {
	let size = sizes.get(entry);
	if (size !== undefined) return size;
	size = 0;
	if (entry.t === "message") size = sizeOf(entry.sent) + entry.media.length * ONE_MEDIA;
	else if (entry.t === "result") size = sizeOf(entry.text) + entry.media.length * ONE_MEDIA;
	else if (entry.t === "answer") {
		const { text, thinking, calls } = entry.answer;
		size = sizeOf(text) + (entry.cut ? 0 : sizeOf(thinking));
		for (const { name, args } of calls) size += sizeOf(name) + sizeOf(args) + 8;
	}
	sizes.set(entry, size);
	return size;
}

const sum = (entries: Entry[]) => entries.reduce((all, entry) => all + entrySize(entry), 0);
const heads = new WeakMap<Head, number>();
function headSize({ head }: Log): number {
	if (!head) return 0;
	const size = heads.get(head) ?? sizeOf(head.system) + sizeOf(JSON.stringify(head.tools));
	heads.set(head, size);
	return size;
}
export const chatSize = (log: Log) => headSize(log) + sizeOf(log.compacted?.text ?? "") + sum(log.entries);

/** The tokens of the next request. */
function used({ counted, chat, talk }: Turn): number {
	if (counted) return counted.tokens + sum(chat.entries.slice(counted.entries)) * talk.scale;
	return chatSize(chat) * talk.scale;
}

/** Beside the head there has to be room for what is kept, for the summary, the user's own words, and for work until the next one. */
const LEAST_ROOM = 30_000;
/** Of the window, for a limit of the session's own. The rest is for the answer. */
const HIGHEST = 0.95;

/** From how many tokens on a chat is made shorter: the session's own limit, held where it can work, or the settings' share. `window`: 0 when unknown. */
function limits(core: Core, { id, scale }: Talk, log: Log, window: number): { limit: number; least: number } {
	const highest = window ? window * HIGHEST : Number.POSITIVE_INFINITY;
	const least = Math.ceil(headSize(log) * scale + LEAST_ROOM);
	const own = least < highest && core.store.session(id).limit;
	const share = window ? (window * Number(core.setting("chat.compactAt"))) / 100 : Number.POSITIVE_INFINITY;
	return { limit: own ? Math.min(highest, Math.max(own, least)) : share, least: least < highest ? least : 0 };
}

const limitOf = ({ core, talk, chat }: Turn, window: number) => limits(core, talk, chat, window).limit;
/** What there is for the chat itself, in tokens. */
const spaceIn = ({ talk, chat }: Turn, limit: number) => Math.max(0, limit - headSize(chat) * talk.scale);

export const isFull = (turn: Turn, { context }: ModelInfo) => used(turn) > limitOf(turn, context);

/** The most characters of all results of one answer. More couldn't stay when the older part is put away, before the model has read it. */
export const roomForResults = (turn: Turn, window: number) => (spaceIn(turn, limitOf(turn, window)) / 4) * 3;

export function contextUse(core: Core, talk: Talk, log: Log, window: number): ContextUse {
	const { scale } = talk;
	const { limit, least } = limits(core, talk, log, window);
	const parts: ContextUse["parts"] = { system: 0, rules: 0, tools: 0, user: 0, answers: 0, results: 0, media: 0, summary: 0 };
	if (log.head) {
		parts.rules = sizeOf(log.head.rules);
		parts.system = Math.max(0, sizeOf(log.head.system) - parts.rules);
		parts.tools = sizeOf(JSON.stringify(log.head.tools));
	}
	parts.summary = sizeOf(log.compacted?.text ?? "");
	for (const entry of log.entries) {
		const media = entry.t === "message" || entry.t === "result" ? entry.media.length * ONE_MEDIA : 0;
		parts.media += media;
		if (entry.t === "message") parts.user += entrySize(entry) - media;
		else if (entry.t === "result") parts.results += entrySize(entry) - media;
		else parts.answers += entrySize(entry);
	}
	for (const key of Object.keys(parts) as (keyof typeof parts)[]) parts[key] = Math.round(parts[key] * scale);
	const { stays, most } = Number.isFinite(limit) ? staying(core, talk.id, Math.max(0, limit - headSize(log) * scale)) : { stays: 0, most: 0 };
	return { window, compactAt: Number.isFinite(limit) ? Math.round(limit) : 0, least, stays: Math.round(stays), mostStays: Math.round(most), parts };
}

/**
 * How much of the chat's end stays word for word when the older part is put away, and the most that can, in tokens. `space`: what there is
 * beside the head. The server reads anew what stays: without a wish of the user's it is what that one reads in half a minute, but never
 * less than 30,000 where a quarter of the room is as much, and never more than that quarter.
 */
function staying(core: Core, id: string, space: number): { stays: number; most: number } {
	const most = space / 2;
	const { model, stays } = core.store.session(id);
	const own = stays || Number(core.setting(OWN.stays));
	const speed = own || !model ? 0 : core.store.readSpeed(model, id);
	return { most, stays: own ? Math.min(own, most) : Math.min(Math.max(KEPT_AT_LEAST, speed * READ_FOR), space / 4) };
}

// ---- Making it shorter

export type CompactWhy = "asked" | "full" | "tooLong";

const KEPT_AT_LEAST = 30_000;
const READ_FOR = 30; // Seconds.
const LONGEST_SUMMARY = 12_000;
const SHORTEST_SUMMARY = 1_500;
/** Of a result, for a summary by a model that can't read all of it. */
const SHORT_RESULT = 600;

const ASK = `[The first part of this chat is about to be put away. Write what you need of it to go on. From then on you have this text, the user's messages and the newest part of the chat. Call no tool and write only the text, as short as it can be without losing what counts. Leave out a heading that has nothing under it.

## Goal
What the user wants in the end, and every wish, limit and correction that still holds.

## Done
What is finished, with the files it is in, and how it was shown to work.

## Open
What is begun and how far it is, what failed and why, and the very next step.

## Good to know
What took time to find out: names, paths, commands, numbers, errors with their causes, decisions with their reasons, and ways that don't work. Copy exact things exactly.]`;

const SHORTER = `

[You wrote this text once already, and it was cut off before its end. Make it half as long, with the headings "Goal" and "Open" first.]`;
const WAS_CUT = `

[This text was cut off here. Its end is missing, and with it perhaps what is still open: go by the lists here and the newest messages, and look at the files themselves.]`;

const TOO_FULL = "The chat is over its limit, and too little of it is old enough to be put away: what it begins with, your words and the newest step fill it. A higher limit gives it room, or a model with a larger context.";

type Summary = { text: string; cut: boolean };

export class Compactor {
	/** The chat's length when it was last tried: without more in it, it would find nothing more. */
	#tried = 0;

	constructor(private readonly turn: Turn) {}

	/** False when there is nothing older that could go. */
	async run(why: CompactWhy): Promise<boolean> {
		const { turn } = this;
		const { chat, talk } = turn;
		if (why === "full" && this.#tried === chat.next) return false;
		const before = used(turn);
		const { context } = await turn.model();
		// A server that refuses the chat as too long shows how large its window really is. Until then one that nobody knows is large enough.
		const window = why === "tooLong" ? Math.min(context || before, before) : context || before * 2;
		const limit = Math.min(limitOf(turn, window), window);
		const space = Math.min(spaceIn(turn, limit), before);
		const share = space / 4;
		const { stays } = staying(turn.core, talk.id, space);
		const room = stays / talk.scale;
		const older = (than: number) => chat.entries.filter((entry) => idOf(entry) < than && entry.t !== "note");
		let from = cutAt(chat, room);
		let gone = older(from);
		this.#tried = chat.next;
		const slides = turn.info().whenFull === "slide" && !turn.info().adviser; // That one can't look anything up.
		const last = chat.lastSent;
		const end = last ? `[It is ${last.day}, and the mode is "${last.mode}".]` : "";
		const said = () => [...(chat.compacted?.said ?? []), ...saidIn(gone)];
		const rows = () => this.#rows(from);
		const cuts = (chat.compacted?.cuts ?? 0) + 1;
		const plan = !rowsIn(chat, () => false).some(({ as, id }) => as === "plan" && id >= from);
		// The note is a third of the room at most and what stays a quarter, or a half with a quarter for the note, so there is some left to work in.
		const note = slides ? slideNote(cuts, from, said(), rows(), { most: Math.min((share * 4) / 3, (space - stays) / 2) / talk.scale, share: share / talk.scale, plan, earlier: chat.compacted?.way ? null : chat.compacted, end }) : "";
		// A summary of a few words would be longer than they are, and a cut that frees little would soon be followed by the next.
		const frees = (sum(gone) + (slides ? sizeOf(chat.compacted?.text ?? "") - sizeOf(note) : 0)) * talk.scale;
		if (!gone.length || (slides && frees <= 0) || (why === "full" && frees < (slides ? Math.max(share * 0.6, 1) : limit / 10))) {
			if (why === "asked") turn.note("There is nothing older yet to make shorter.");
			// Once, until something could be put away.
			if (why === "full" && !chat.entries.some((entry) => entry.t === "note" && entry.text === TOO_FULL)) turn.note(TOO_FULL);
			return false;
		}
		const left = window * 0.98 - before - sizeOf(ASK);
		const longest = Math.min(LONGEST_SUMMARY, share);
		let made: Summary | null = null;
		try {
			if (!slides) made = await this.#ask(gone, longest, why === "tooLong" ? 0 : left, window);
		} catch (error) {
			turn.check();
			if (!(error instanceof ModelError)) throw error;
			// There is room left yet, so the work goes on, or ends with what the server says to it.
			if (why === "asked") turn.note(`The chat could not be made shorter: ${error.message}`, "error");
			if (why !== "tooLong") return false;
			// Without a key or credit nothing goes on anyway: the next turn asks for a real summary again.
			if (["key", "credit"].includes(error.kind)) throw error;
		}
		const most = longest / talk.scale;
		let summary = slides ? note : (made?.text ?? plainSummary(chat, rows(), most));
		if (made?.cut) {
			summary += `${WAS_CUT}\n\n${facts(rows(), most / 2)}`;
			// What is open may be missing in it: more of the newest part stays, if anything older is left then.
			const earlier = cutAt(chat, room * 2);
			if (older(earlier).length) [from, gone] = [earlier, older(earlier)];
		}
		const text = slides ? note : [
			// New words first: a server that knows a chat by its beginning mustn't take this one for the longer one it still has.
			`[${minuteOf(Date.now())}: the older part of this chat was put away. This is what you wrote down of it.]\n\n${summary}`,
			quoted(said(), share / talk.scale),
			end,
		].filter(Boolean).join("\n\n");
		const given = [...new Set(chat.given())];
		await turn.newHead();
		const entry = {
			t: "compacted" as const,
			id: turn.number(),
			at: Date.now(),
			from,
			text,
			summary,
			said: said(),
			given,
			rows: rows(),
			cuts,
			mode: last?.mode ?? chat.compacted?.mode ?? turn.info().mode,
			...(slides && { way: "slide" as const }),
			before: Math.round(before),
			after: 0,
			...(talk.foreign && { foreign: true as const }),
			...(talk.outside && { outside: true as const }),
		};
		const kept = chat.entries.filter((one) => idOf(one) >= from);
		entry.after = Math.round((headSize(chat) + sizeOf(text) + sum(kept)) * talk.scale);
		turn.counted = null;
		talk.told.clear();
		turn.add(entry);
		// At rest the next message says it. The mode and the day are those that the model knows, not what the user chose meanwhile.
		if (slides && !turn.isAside) turn.nudge(`[${cutWord(entry.at, from)}]`, last);
		this.#tried = chat.next;
		return true;
	}

	/** What is carried on beside the user's words, from the cuts before and from what goes now. */
	#rows(from: number): Row[] {
		const { chat, core, talk } = this.turn;
		const { compacted } = chat;
		const isChild = (id: string) => core.store.has(id) && core.store.session(id).parent === talk.id;
		const summary: Row[] = compacted && compacted.way !== "slide" ? [{ id: compacted.id, as: "summary", text: "What you wrote down then" }] : [];
		const all = newest([...(compacted?.rows ?? []), ...summary, ...rowsIn(chat, isChild).filter(({ id }) => id < from)]);
		// While others are awaited, their reports are needed for the end of the work.
		const waits = core.sessions().some(({ parent, state }) => parent === talk.id && !["idle", "failed"].includes(state));
		const lastSaid = chat.entries.findLast((entry) => entry.t === "message" && !entry.own && isGiven(entry));
		return waits || !lastSaid ? all : settled(all, idOf(lastSaid));
	}

	/** Null when no model could write it. `cut`: the shorter one, too, was longer than allowed and has no end. */
	async #ask(gone: Entry[], longest: number, left: number, window: number): Promise<Summary | null> {
		const { turn } = this;
		const { chat, talk } = turn;
		// First all of it, which the server's cache still has; then what of it a smaller window can hold.
		const fits = left >= SHORTEST_SUMMARY;
		const some = within(gone, (window * 0.6) / talk.scale - headSize(chat));
		for (const all of [true, false]) {
			if (all ? !fits : !some.length) continue;
			try {
				const room = all ? left : window * 0.35;
				const ask = (words: string, most: number) => {
					const make = () => asking(chat.messages(all ? undefined : some), words);
					return turn.request(make, Math.round(Math.min(most, room)), () => {}, () => {});
				};
				let answer = await ask(ASK, longest);
				// Thinking counts in that length too, so the shorter one gets more room where there is some.
				if (answer.end === "length") answer = await ask(ASK + SHORTER, longest * 2);
				const text = answer.text.trim();
				// With a call or a refusal at its end, a text is no summary, but a word on the way to one.
				if (text && ["done", "length"].includes(answer.end)) return { text, cut: answer.end === "length" };
			} catch (error) {
				turn.check();
				if (!(error instanceof ModelError) || !["tooLong", "refused"].includes(error.kind)) throw error;
			}
		}
		return null;
	}
}

function asking(messages: ModelMessage[], words: string): ModelMessage[] {
	const last = messages.at(-1);
	if (last?.role === "user") last.text += `\n\n${words}`;
	else messages.push({ role: "user", text: words, files: [] });
	return messages;
}

/**
 * The number from which on all stays: at most `room` tokens, no call without its results, and all that nobody has answered. The newest step
 * may take twice as much, as the model may not have read its results yet.
 */
function cutAt({ entries, next }: Log, room: number): number {
	let from = next;
	let size = 0;
	let open = entries.findLast((entry) => entry.t !== "note")?.t === "message";
	let most = room * 2;
	for (const entry of entries.toReversed()) {
		if (entry.t === "note") continue;
		size += entrySize(entry);
		if (entry.t === "result") open = false;
		if (entry.t === "answer") open = false;
		if (!open && size > most) break;
		if (entry.t !== "result") from = idOf(entry);
		if (entry.t === "answer") most = room;
	}
	return from;
}

/** The newest of these entries that fit, with their results made short. */
function within(entries: Entry[], room: number): Entry[] {
	const short = entries.map((entry) =>
		entry.t === "result" ? { ...entry, text: clip(entry.text, SHORT_RESULT), media: [] } : entry,
	);
	let size = 0;
	const first = short.findLastIndex((entry) => (size += entrySize(entry)) > room);
	const rest = short.slice(first + 1);
	return rest.slice(Math.max(0, rest.findIndex((entry) => entry.t !== "result")));
}

/** Without a model: what the entries say by themselves, in at most about so many tokens. */
const plainSummary = (chat: Log, rows: Row[], most: number) =>
	[clip(chat.compacted?.summary ?? "", most * 1.5), "(The model could not write a summary. This was taken from the chat as it is.)", facts(rows, most / 2)].filter(Boolean).join("\n\n");
