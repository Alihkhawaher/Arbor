/**
 * How full the model's window is, and what is done before it is too full: the older part of the conversation becomes a summary
 * for the model. The chat keeps every item.
 */

import { type ContextUse, ModelError, type ModelInfo, type ModelMessage } from "../api";
import { type Entry, idOf, INTERRUPTED, type Log, type MessageEntry } from "./log";
import type { Turn } from "./turn";

const ONE_MEDIA = 1_500;
const sizes = new WeakMap<Entry, number>();

/** Tokens, about: a third of the bytes. The server's own count of the last request says how far that is off. */
export const sizeOf = (text: string) => Math.ceil(Buffer.byteLength(text) / 3);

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
const headSize = ({ head }: Log) => (head ? sizeOf(head.system) + sizeOf(JSON.stringify(head.tools)) : 0);
export const chatSize = (log: Log) => headSize(log) + sizeOf(log.compacted?.text ?? "") + sum(log.entries);

/** The tokens of the next request. */
function used({ counted, chat, talk }: Turn): number {
	if (counted) return counted.tokens + sum(chat.entries.slice(counted.entries)) * talk.scale;
	return chatSize(chat) * talk.scale;
}

const limitOf = (turn: Turn, window: number) => (window * Number(turn.core.setting("chat.compactAt"))) / 100;

export const isFull = (turn: Turn, { context }: ModelInfo) => context > 0 && used(turn) > limitOf(turn, context);

export function contextUse(log: Log, scale: number, window: number, compactAt: number): ContextUse {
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
	return { window, compactAt: Math.round(compactAt), parts };
}

// ---- Making it shorter

export type CompactWhy = "asked" | "full" | "tooLong";

/** What stays word for word is read anew by the server: a quarter of the limit, and never more than this. */
const MOST_KEPT = 30_000;
const LONGEST_SUMMARY = 12_000;
const SHORTEST_SUMMARY = 1_500;
/** The user's own words beside the summary, in characters. */
const MOST_SAID = 16_000;
const MOST_SAID_ONCE = 4_000;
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

[This text was cut off here. Its end is missing, and with it perhaps what is still open: go by the newest messages below, and look at the files themselves.]`;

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
		// A server that refuses the chat as too long shows how large its window really is.
		const window = why === "tooLong" ? Math.min(context || before, before) : context || before;
		const limit = Math.min(limitOf(turn, window), why === "asked" ? before : window);
		const room = Math.min(MOST_KEPT, limit / 4, why === "asked" ? before / 4 : limit) / talk.scale;
		const older = (than: number) => chat.entries.filter((entry) => idOf(entry) < than && entry.t !== "note");
		let from = cutAt(chat, room);
		let gone = older(from);
		this.#tried = chat.next;
		// A summary of a few words would be longer than they are.
		if (!gone.length || (why === "full" && sum(gone) * talk.scale < limit / 10)) {
			if (why === "asked") turn.note("There is nothing older yet to make shorter.");
			return false;
		}
		const left = window * 0.98 - before - sizeOf(ASK);
		const made = await this.#ask(gone, Math.min(LONGEST_SUMMARY, limit / 4), why === "tooLong" ? 0 : left, window);
		const summary = made ? made.text + (made.cut ? WAS_CUT : "") : plainSummary(chat, gone);
		if (made?.cut) {
			// What is open may be missing in it: more of the newest part stays, if anything older is left then.
			const earlier = cutAt(chat, room * 2);
			if (older(earlier).length) [from, gone] = [earlier, older(earlier)];
		}
		const said = [
			...(chat.compacted?.said ?? []),
			...gone.flatMap((entry) => (isSaid(entry) ? [shorten(entry.text, MOST_SAID_ONCE)] : [])),
		];
		const last = chat.lastMessage;
		const text = [
			`[The older part of this chat is put away. This is what you wrote down of it.]\n\n${summary}`,
			quoted(said, Math.min(MOST_SAID, limit)),
			last ? `[It is ${last.day}, and the mode is "${last.mode}".]` : "",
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
			said,
			given,
			before: Math.round(before),
			after: 0,
		};
		const kept = chat.entries.filter((one) => idOf(one) >= from);
		entry.after = Math.round((headSize(chat) + sizeOf(text) + sum(kept)) * talk.scale);
		turn.counted = null;
		talk.told.clear();
		turn.add(entry);
		this.#tried = chat.next;
		return true;
	}

	/** Null when no model could write it. `cut`: the shorter one, too, was longer than allowed and has no end. */
	async #ask(gone: Entry[], longest: number, left: number, window: number): Promise<{ text: string; cut: boolean } | null> {
		const { turn } = this;
		const { chat, talk } = turn;
		// First all of it, which the server's cache still has; then what of it a smaller window can hold.
		const fits = left >= SHORTEST_SUMMARY;
		const part = () => chat.messages(within(gone, (window * 0.6) / talk.scale - headSize(chat)));
		for (const all of fits ? [true, false] : [false]) {
			try {
				const room = all ? left : window * 0.35;
				const ask = (words: string, most: number) => {
					const make = () => asking(all ? chat.messages() : part(), words);
					return turn.request(make, Math.round(Math.min(most, room)), () => {}, () => {});
				};
				let answer = await ask(ASK, longest);
				// Thinking counts in that length too, so the shorter one gets more room where there is some.
				if (answer.end === "length") answer = await ask(ASK + SHORTER, longest * 2);
				const text = answer.text.trim();
				if (text && answer.end !== "refused") return { text, cut: answer.end === "length" };
			} catch (error) {
				turn.check();
				if (!(error instanceof ModelError) || error.kind !== "tooLong") throw error;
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

const isSaid = (entry: Entry): entry is MessageEntry => entry.t === "message" && !entry.own && entry.from.by === "user";
const shorten = (text: string, most: number) => (text.length > most ? `${text.slice(0, most)}\n[…]` : text);

/** The number from which on all stays: at most `room` tokens, no call without its results, and all that nobody has answered. */
function cutAt({ entries, next }: Log, room: number): number {
	let from = next;
	let size = 0;
	let open = entries.findLast((entry) => entry.t !== "note")?.t === "message";
	for (const entry of entries.toReversed()) {
		if (entry.t === "note") continue;
		size += entrySize(entry);
		if (entry.t === "result") open = false;
		if (entry.t === "answer") open = false;
		if (!open && size > room) break;
		if (entry.t !== "result") from = idOf(entry);
	}
	return from;
}

/** The newest of these entries that fit, with their results made short. */
function within(entries: Entry[], room: number): Entry[] {
	const short = entries.map((entry) =>
		entry.t === "result" ? { ...entry, text: shorten(entry.text, SHORT_RESULT), media: [] } : entry,
	);
	let size = 0;
	const first = short.findLastIndex((entry) => (size += entrySize(entry)) > room);
	const rest = short.slice(first + 1);
	return rest.slice(Math.max(0, rest.findIndex((entry) => entry.t !== "result")));
}

/** The first message, which says what it is all about, and the newest ones. */
function quoted(said: string[], most: number): string {
	if (!said.length) return "";
	const [first, ...others] = said;
	let size = first.length;
	const newest = others.slice(others.findLastIndex((text) => (size += text.length) > most) + 1);
	const left = others.length - newest.length;
	const rows = [first, ...(left ? [`[${left} more are left out here]`] : []), ...newest];
	return `[The user's messages until then, in their own words:]\n\n${rows.join("\n\n---\n\n")}`;
}

/** Without a model: what the entries say by themselves. */
function plainSummary(chat: Log, gone: Entry[]): string {
	const lines = [chat.compacted?.summary ?? "", "(The model could not write a summary. This was taken from the chat as it is.)"];
	const list = (title: string, rows: string[], most: number) => {
		if (rows.length)
			lines.push(
				`## ${title}\n${[...new Set(rows)]
					.slice(-most)
					.map((row) => `- ${row.slice(0, 500)}`)
					.join("\n")}`,
			);
	};
	const results = gone.filter((entry) => entry.t === "result");
	list(
		"Your last answers",
		gone.flatMap((entry) => (entry.t === "answer" && entry.answer.text.trim() ? [entry.answer.text.trim()] : [])),
		6,
	);
	list(
		"Files changed",
		results.filter(({ kind, state }) => kind === "edit" && state === "done").map(({ title }) => title),
		40,
	);
	list(
		"Other steps, the newest last",
		results.filter(({ kind, text }) => kind !== "edit" && text !== INTERRUPTED).map(({ title }) => title),
		30,
	);
	return lines.filter(Boolean).join("\n\n");
}
