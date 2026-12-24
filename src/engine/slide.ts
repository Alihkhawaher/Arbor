/**
 * What the model has in place of the older part of a chat when that was taken out without a summary: a note at the start with what
 * Arbor copied, each with its number, and a word at the end. Nothing here asks a model, so it costs no request.
 */

import { type Entry, INTERRUPTED, isGiven, type Log, type Row } from "./log";
import { minuteOf } from "./prompt";

/** Tokens, about: a third of the bytes. The server's own count of the last request says how far that is off. */
export const sizeOf = (text: string) => Math.ceil(Buffer.byteLength(text) / 3);

const CUT = "[…]";
/** At most so many characters and about so many tokens, then `mark`. */
export function clip(text: string, chars: number, tokens = Number.POSITIVE_INFINITY, mark = CUT): string {
	const most = Math.max(0, Math.floor(Math.min(chars, (tokens / Math.max(1, sizeOf(text))) * text.length)));
	return text.length > most ? `${text.slice(0, most).replace(/[\uD800-\uDBFF]$/, "")}\n${mark}` : text;
}
const oneLine = (text: string, most: number) => clip(text.replace(/\s+/g, " ").trim(), most).replace("\n", " ");

/** The user's own words, in characters; all of them get a quarter of the room at most, too. */
const MOST_SAID = 16_000;
const MOST_SAID_ONCE = 4_000;
const LONGEST_PLAN = 12_000;
/** The newest one, and each other. */
const LONGEST_REPORT = 8_000;
const SHORT_REPORT = 1_500;
/** How many of each are carried on from cut to cut. */
const MOST_ROWS: Record<Row["as"], number> = { summary: 3, plan: 1, report: 10, told: 20, file: 40, answer: 6, step: 30 };

/** What the user said in these, each with its number. */
export const saidIn = (entries: Entry[]) =>
	entries.flatMap((entry) => (entry.t === "message" && !entry.own && isGiven(entry) ? [clip(`[${entry.id}] ${entry.text}`, MOST_SAID_ONCE)] : []));

/** The first message, which says what it is all about, and the newest ones, in at most so many tokens. */
export function quoted(said: string[], most: number): string {
	if (!said.length) return "";
	// The first and the newest always have a place.
	const [first, ...others] = said.map((text) => clip(text, MOST_SAID_ONCE, most * 0.48));
	const part = (text: string) => Math.max(text.length / MOST_SAID, sizeOf(text) / most);
	let size = part(first);
	const newest = others.slice(others.findLastIndex((text) => (size += part(text)) > 1) + 1);
	const left = others.length - newest.length;
	const rows = [first, ...(left ? [`[${left} more are left out here]`] : []), ...newest];
	return `[The user's messages until then, in their own words:]\n\n${rows.join("\n\n---\n\n")}`;
}

/** What else of a chat is worth a line. `isChild`: whether a session is a sub session of this one, so that its message is a report. */
export function rowsIn({ entries, compacted }: Log, isChild: (session: string) => boolean): Row[] {
	let mode = compacted?.mode;
	return entries.flatMap((entry): Row[] => {
		if (entry.t === "message") {
			if (entry.blocked) return [];
			mode = entry.mode;
			if (entry.own || isGiven(entry)) return [];
			const isReport = entry.from.by === "session" && isChild(entry.from.session);
			return [{ id: entry.id, as: isReport ? "report" : "told", text: isReport ? clip(entry.sent, LONGEST_REPORT) : oneLine(entry.sent, 300) }];
		}
		if (entry.t === "result" && entry.call && entry.text !== INTERRUPTED) {
			const { id, kind, state, title } = entry;
			return [{ id, as: kind === "edit" && state === "done" ? "file" : "step", text: oneLine(title, 300) + (state === "done" ? "" : ` (${state})`) }];
		}
		if (entry.t !== "answer" || entry.ids.text === null || !entry.answer.text.trim()) return [];
		const isPlan = mode === "plan" && !entry.cut && !entry.answer.calls.length;
		return [{ id: entry.ids.text, as: isPlan ? "plan" : "answer", text: isPlan ? clip(entry.answer.text, LONGEST_PLAN) : oneLine(entry.answer.text, 500) }];
	});
}

/** The rows that go on: the newest of each kind, one that says the same as a later one not at all. */
export function newest(rows: Row[]): Row[] {
	const counts: Partial<Record<Row["as"], number>> = {};
	const each = [...new Map(rows.map((row) => [`${row.as} ${row.text}`, row])).values()].sort((a, b) => b.id - a.id);
	return each.filter(({ as }) => (counts[as] = (counts[as] ?? 0) + 1) <= MOST_ROWS[as]).reverse();
}

/** A report that the user's next message came after is dealt with: a line of it is enough. */
export const settled = (rows: Row[], lastSaid: number) =>
	rows.map((row) => (row.as === "report" && row.id < lastSaid ? { ...row, text: oneLine(row.text, 300) } : row));

const LISTS: [Row["as"], string][] = [
	["summary", "Earlier summaries of what came before them"], ["file", "Files changed"], ["told", "Messages from others than the user"],
	["answer", "Your last answers"], ["step", "Other steps, the newest last"],
];

/** Lists of what happened, each with its newest rows, in at most so many tokens; what counts most has its place first. */
export function facts(rows: Row[], most: number): string {
	let left = most;
	return LISTS.map(([as, title]) => {
		const lines = rows.filter((row) => row.as === as).map(({ id, text }) => `- [${id}] ${text}`);
		let size = sizeOf(title) + 2;
		const some = lines.slice(lines.findLastIndex((line) => (size += sizeOf(line) + 1) > left) + 1);
		if (!some.length) return "";
		const list = `## ${title}\n${some.join("\n")}`;
		left -= sizeOf(list);
		return list;
	}).filter(Boolean).join("\n\n");
}

const whole = (id: number, why: string) => `[cut here: number ${id} has all of it, ${why}]`;

type NoteRoom = { most: number; share: number; plan: boolean; earlier: { id: number; summary: string } | null; end: string };
/**
 * The note at the start, in at most `most` tokens, a `share` of them for the user's words. `plan`: whether the newest one has left.
 * `earlier`: the summary that stood there until now, which stays for one cut.
 */
export function slideNote(cut: number, from: number, said: string[], rows: Row[], { most, share, plan, earlier, end }: NoteRoom): string {
	// New words first: a server that knows a chat by its beginning mustn't take this one for the longer one it still has.
	const start = `[Cut ${cut}, ${minuteOf(Date.now())}: numbers 1 to ${from - 1} of this chat were taken out. Nobody wrote a summary. Below is only what Arbor copied from them, with the number of each, and \`look_back\` gives all of a number.]`;
	let left = most - sizeOf(start) - sizeOf(end);
	const take = (text: string) => ((left -= sizeOf(text)), text);
	const newestPlan = plan && rows.find(({ as }) => as === "plan");
	// The user's first and newest message, and the plan, go before all else.
	const least = sizeOf(quoted(said.length > 2 ? [said[0], said[said.length - 1]] : said, share));
	const planned = newestPlan
		? take(`[The newest plan, number ${newestPlan.id}:]\n\n${clip(newestPlan.text, LONGEST_PLAN, left - least - 60, whole(newestPlan.id, "read it before you go on"))}`)
		: "";
	const words = take(quoted(said, Math.min(share, left)));
	const reports = rows.filter(({ as }) => as === "report").reverse().map(({ id, text }, n) =>
		take(`[${id}] ${left < 200 ? "look it up" : clip(text, n ? SHORT_REPORT : LONGEST_REPORT, left / 2 - 30, whole(id, "read it before you sum up"))}`));
	const reported = reports.length && `[Reports of your sub sessions, the newest first:]\n\n${reports.join("\n\n---\n\n")}`;
	const before = earlier && take(`[The summary that stood here until now, number ${earlier.id}:]\n\n${clip(earlier.summary, LONGEST_PLAN, left / 2 - 30, whole(earlier.id, "for when you need it"))}`);
	return [start, before, words, planned, reported, facts(rows, left - 20), end].filter(Boolean).join("\n\n");
}

/** The word at the end, where the model was when it happened. */
export const cutWord = (at: number, from: number) =>
	`The older part of this chat, up to number ${from - 1}, was taken out at ${minuteOf(at)}. The note at its start says what was kept.`;
