/**
 * A chat as Markdown, to keep outside of Arbor. What somebody wrote in it can't break out of its place there: none of its HTML counts, its
 * headings stand below the file's own, and a block of code ends where it ended in the chat.
 */

import { type Item, OUTPUT_KEPT, type ToolItem, type ToolState } from "../api";
import type { Core } from "./engine";
import { eachItem, isUsers } from "./log";
import { dayOf, minuteOf } from "./prompt";

const LONGEST_RESULT = 2_000;
const LONGEST_NAME = 80;

const STATES: Record<ToolState, string> = {
	done: "", failed: " (failed)", refused: " (refused)", stopped: " (stopped)", waits: " (waits for you)", running: " (still runs)", writing: " (still runs)",
};

const oneLine = (text: string) => text.replace(/\s+/g, " ").trim();
const html = (text: string) => oneLine(text).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
/** One line of words, without a meaning in Markdown. */
const plain = (text: string) => oneLine(text).replace(/[\\`*_~[\]<>#|!&$]/g, "\\$&");

/** Backticks, one more than there are in a row in the text. */
function ticks(text: string, least: number): string {
	let most = least - 1;
	for (const [run] of text.matchAll(/`+/g)) most = Math.max(most, run.length);
	return "`".repeat(most + 1);
}

function code(text: string): string {
	const line = text.replace(/[\r\n]+/g, " ");
	const [mark, room] = [ticks(line, 1), line.includes("`") ? " " : ""];
	return mark + room + line + room + mark;
}

function block(text: string, language = ""): string {
	const mark = ticks(text, 3);
	return `${mark}${language}\n${text}\n${mark}`;
}

// ---- Somebody's Markdown

/** The start of a block of code, with the mark of a list that it may stand behind. */
const FENCE = /^(\s*(?:(?:[-*+]|\d+[.)])\s+)?)(`{3,}(?=[^`]*$)|~{3,})[ \t]*([\w+#.-]*)[^]*$/;
/** A heading, with the marks of quotes and lists that it stands behind. */
const HEADING = /^((?:[ \t]*(?:>|(?:[-*+]|\d{1,9}[.)])(?=[ \t])))*[ \t]*)(#{1,6})(?=[ \t]|$)/;
const LISTED = /^[ \t>]*(?:[-*+]|\d{1,9}[.)])(?:[ \t]|$)/;
/** What Markdown takes for an empty line. Other signs that look empty are words to it. */
const isEmpty = (line = "") => !/[^ \t]/.test(line);
/** In a line: an escaped sign, a whole piece of code, backticks without a partner, the start of a picture, what could begin HTML. */
const SIGNS = /\\[\\`<]|(`+)(?!`)([^]*?[^`])\1(?!`)|`+|!(?=\[)|</g;

/**
 * Blocks of code are moved to the start of the line: only there it is sure, without all rules of Markdown, where they begin and end. In the
 * rest "<" is written so that it is no HTML, but for pieces of code that end in their own line. A picture becomes a link, so that
 * opening the file loads nothing. `breaks`: each end of a line counts, as in what the user typed.
 */
export function contained(text: string, breaks = false): string {
	const out: string[] = [];
	let fence = "";
	let indent = 0;
	/** Backticks before, in the same paragraph, may have their partner here: then what looks like code is none. */
	let open = false;
	let isList = false;
	for (const line of text.replace(/\r\n?/g, "\n").trimEnd().split("\n")) {
		if (fence) {
			const bare = line.trim();
			const ends = bare.length >= fence.length && !bare.replaceAll(fence[0], "");
			out.push(ends ? fence : line.slice(Math.min(indent, line.search(/\S|$/))));
			if (ends) fence = "";
			continue;
		}
		const begins = FENCE.exec(line);
		if (begins) {
			const [, before, mark, language] = begins;
			if (before.trim()) out.push("", before.trimEnd()); // Right below a line of words a "-" would make a heading of that.
			[fence, indent, open] = [mark, before.length, false];
			out.push(mark + language);
			continue;
		}
		if (isEmpty(line)) open = false;
		// With the line before it this would be a heading as high as the file's own.
		if (/^[\s>]*(=+|-+)\s*$/.test(line) && !isEmpty(out.at(-1))) {
			out.push("");
			open = false;
		}
		let sure = !open;
		const signs = line.replace(SIGNS, (sign, mark?: string, inside?: string) => {
			if (sign === "<") return "&lt;";
			if (sign === "!") return "";
			if (sign[0] !== "`") return sign;
			if (!mark) open = true;
			// In a table that is where a cell ends, before anything else counts.
			else if (inside?.includes("|")) sure = false;
			return sign;
		});
		const safe = sure ? signs : line.replace(/!(?=\[)/g, "").replaceAll("<", "&lt;");
		if (LISTED.test(line)) isList = true;
		else if (/^\S/.test(line)) isList = false;
		// So far in, it is a heading only within a list; elsewhere it is code.
		const lower = (all: string, room: string, marks: string) => (/^( {4}| *\t)/.test(room) && !isList ? all : `${room}${`##${marks}`.slice(0, 6)}`);
		out.push(safe.replace(HEADING, lower) + (breaks && !isEmpty(line) ? "  " : ""));
	}
	if (fence) out.push(fence);
	return out.join("\n");
}

// ---- The chat

interface Part { who: string; at: number; text: string }

function step({ title, state, detail, detailKind, output, files, cut }: ToolItem): string {
	const rows = [`<details>\n<summary>${html(title)}${STATES[state]}</summary>`];
	if (detail) rows.push(block(detail, detailKind === "diff" ? "diff" : ""));
	if (cut && detail.length >= OUTPUT_KEPT) rows.push("Cut here: it is longer than that.");
	if (output) rows.push(block(output.slice(0, LONGEST_RESULT).replace(/[\uD800-\uDBFF]$/, "")));
	if (output.length > LONGEST_RESULT) rows.push(`Cut here: only the first ${LONGEST_RESULT.toLocaleString("en")} characters of the result.`);
	return [...rows, ...named(files), "</details>"].join("\n\n");
}

const named = (files: string[]) => (files.length ? [files.map((file) => `- ${code(file)}`).join("\n")] : []);

/** Without a `who` it isn't anybody's word: it stands below what came before. */
function partOf(item: Item, titleOf: (session: string) => string): Part | null {
	const { at } = item;
	switch (item.type) {
		case "message": {
			const { from, files } = item;
			const who = from.by === "user" ? "User" : from.by === "session" ? `From the session "${plain(titleOf(from.session))}"`
				: from.by === "itself" ? "From this session's timer or command" : from.by === "schedule" ? `From the schedule "${plain(from.name)}"` : `From ${plain(from.name)}`;
			const words = contained(item.text, isUsers(from)).split("\n").map((line) => `> ${line}`).join("\n");
			return { who, at, text: [...(item.text.trim() ? [words] : []), ...named(files)].join("\n\n") };
		}
		case "text":
			return item.text.trim() ? { who: "Arbor", at, text: contained(item.text) } : null;
		case "tool":
			return { who: "Arbor", at, text: step(item) };
		case "note":
			return { who: "", at, text: `*${plain(item.text)}*` };
		case "compacted":
			return { who: "", at, text: "*From here on the model has a summary in place of the older part.*" };
		case "thinking":
			return null;
	}
}

/** One that every system takes: no sign with a meaning there, no name of a device, not hidden, and not too long. */
function fileName(title: string): string {
	const name = oneLine(title.replace(/[<>:"/\\|?*]/g, " ").replace(/[\p{Cc}\p{Cf}\p{Cs}]/gu, " "));
	const short = name.slice(0, LONGEST_NAME).replace(/[\uD800-\uDBFF]$/, "").replace(/^[. ]+|[. ]+$/g, "") || "Chat";
	return `${/^(con|prn|aux|nul|com\d|lpt\d|conin\$|conout\$)( *\.|$)/i.test(short) ? "Chat " : ""}${short}.md`;
}

/** Reads the chat once, from its end, and keeps of each entry only what goes into the file. */
export function chatFile(core: Core, id: string): { name: string; text: string } {
	const { store } = core;
	const talk = core.talk(id);
	talk.flush();
	const { title, folder, model, created, updated } = store.session(id);
	const titleOf = (session: string) => (store.has(session) ? store.session(session).title : session);
	const parts = new Map<number, Part | null>();
	const take = (item: Item) => void (parts.has(item.id) || parts.set(item.id, partOf(item, titleOf)));
	// What happens right now is newer than the disk.
	for (const item of talk.live.items) take(item);
	eachItem(store.log(id), { runs: !talk.turn && store.elsewhere.has(id) }, take, ({ next, to, files }) => {
		const what = to === null ? "the files were put" : `the chat${files ? " and the files were" : " was"} taken`;
		parts.set(next - 0.5, { who: "", at: 0, text: `*Here ${what} back to an earlier message.*` });
	});
	const days = [...new Set([dayOf(created), dayOf(updated)])].join(" to ");
	const rows = [`# ${plain(title) || "Chat"}`, [`- Folder: ${code(folder)}`, ...(model ? [`- Model: ${code(`${model.provider}/${model.model}`)}`] : []), `- Days: ${days}`].join("\n")];
	let last = "";
	for (const number of [...parts.keys()].sort((a, b) => a - b)) {
		const part = parts.get(number);
		if (!part) continue;
		const { who, at, text } = part;
		const heading = `${who}, ${dayOf(at)}`;
		if (who && (heading !== last || who !== "Arbor")) rows.push(`## ${who}, ${minuteOf(at)}`);
		if (who) last = heading;
		rows.push(text);
	}
	return { name: fileName(title), text: `${rows.join("\n\n")}\n` };
}
