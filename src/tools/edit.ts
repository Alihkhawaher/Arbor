/** The tools that write a file and change a part of one. */

import { mkdirSync, readFileSync, statSync } from "node:fs";
import { dirname } from "node:path";
import type { Args, Check, Tool, ToolContext, ToolResult } from "../api";
import { count, isTrue, reason, schema, stopIfAsked, textOf } from "./args";
import type { Changes } from "./changes";
import { isStrange, realPath, shown, slashes, writeWhole } from "./files";
import { ofSkill } from "./kept";
import { asksToEdit } from "./places";
import { notThere, pathIn } from "./read";
import { compare, decode, diffOf, lineEnd, linesOf, sizeOf, withEnds } from "./text";

export const NOT_IN_PLAN = "Plan mode changes nothing. Put the change into the plan instead.";

interface Content { text: string; mark: boolean }
interface Change {
	path: string;
	before: Content | null; // Null: the file isn't there.
	after: string;
}

/** Null when it isn't there. Fails when it is no text that can be written back as it was. */
function contentOf(path: string): Content | null {
	const found = statSync(path, { throwIfNoEntry: false });
	if (!found) return null;
	if (!found.isFile()) throw new Error(`${slashes(path)} is a folder: nothing was changed.`);
	const decoded = decode(readFileSync(path));
	if (decoded?.encoding === "UTF-8") return decoded;
	throw new Error(`${slashes(path)} is ${decoded ? `in ${decoded.encoding}` : "no text"}, so nothing was changed. Change it with a command, or make it UTF-8 first.`);
}

/** `given`: what the call itself says of the old text and the new one. */
function tool(changes: Changes, given: (args: Args) => [old: string, now: string | undefined],
	plan: (args: Args, path: string, context: ToolContext) => Change,
	done: (change: Change, name: string) => string): Pick<Tool, "kind" | "check" | "run"> {
	return {
		kind: "edit",
		check(args, context): Check {
			const path = pathIn(args, context);
			const name = shown(context.session.folder, path);
			const same = { inPlan: NOT_IN_PLAN, changes: [path], needs: [asksToEdit(context, path)] };
			// Nothing on another computer is looked at before the user said yes.
			if (isStrange(path, realPath(context.session.folder))) {
				const [old, now = ""] = given(args);
				return { title: `Edit ${name}${isTrue(args, "replace_all") ? ", in every place" : ""}`, detail: diffOf(old, now), detailKind: "diff", ...same };
			}
			const { before, after } = plan(args, path, context);
			return { title: `${before ? "Edit" : "Make"} ${name}`, detail: diffOf(before?.text ?? "", after), detailKind: "diff",
				...same };
		},
		async run(args, context): Promise<ToolResult> {
			const path = pathIn(args, context);
			const change = plan(args, path, context);
			stopIfAsked(context);
			const { id } = context.session;
			try {
				changes.keep(id, path);
				mkdirSync(dirname(path), { recursive: true });
				writeWhole(path, `${change.before?.mark ? "\uFEFF" : ""}${change.after}`);
			} catch (error) {
				throw new Error(`${slashes(path)} can't be written: ${reason(error)}.`);
			}
			changes.saw(id, path);
			const [before, after] = [change.before?.text, change.after].map((text) => (text === undefined ? null : Buffer.from(text)));
			const changed = ofSkill(context, path, before, after, changes.wrote(id, path));
			if (changed.length) context.did({ changed });
			return { ok: true, text: done(change, shown(context.session.folder, path)) };
		},
	};
}

export const writeTool = (changes: Changes): Tool => ({
	name: "write_file",
	about: "Makes a file with this content, and the folders above it. An existing file is replaced only after you read it. To change a part of a file, use edit.",
	schema: schema({ file_path: ["string", "The file: from the session's folder on, or a whole path."],
		content: ["string", "All of its text."] }),
	also: ["write", "create", "create_file", "write_to_file"],
	...tool(changes, (args) => ["", textOf(args, "content")], (args, path, { session }) => {
		const content = textOf(args, "content");
		if (content === undefined) throw new Error('Nothing was written: "content" is missing.');
		const before = contentOf(path);
		if (before && !changes.knows(session.id, path)) {
			throw new Error(`${shown(session.folder, path)} is there already, and you haven't read it as it is now, so nothing was written. Read it first; to change a part of it, use edit.`);
		}
		return { path, before, after: before ? withEnds(content, lineEnd(before.text)) : content };
	}, ({ before, after }, name) => (before ? `Replaced ${name}: it had ${count(linesOf(before.text).length, "line")}, now ${linesOf(after).length}.` : `Made ${name} with ${count(linesOf(after).length, "line")}.`)),
});

const texts = (args: Args): [old: string, now: string | undefined] => [textOf(args, "old_string") ?? "", textOf(args, "new_string")];

export const editTool = (changes: Changes): Tool => ({
	name: "edit",
	about: "Replaces old_string by new_string in a file. old_string must be in the file exactly once: a few whole lines are enough. To put lines in, give a line next to them as old_string and repeat it in new_string.",
	schema: schema({
		file_path: ["string", "The file: from the session's folder on, or a whole path."],
		old_string: ["string", "What to replace, as it stands in the file."],
		new_string: ["string", "What to put there. Empty takes old_string out."],
		"replace_all?": ["boolean", "True: every place where old_string is."],
	}),
	also: ["editor", "replace", "search_replace", "str_replace", "str_replace_editor", "replace_in_file", "edit_file"],
	...tool(changes, texts, (args, path, { session }) => {
		const [old, now] = texts(args);
		const name = shown(session.folder, path);
		if (now === undefined) throw new Error('Nothing was changed: "new_string" is missing.');
		const before = contentOf(path);
		if (!before && old) throw notThere(path);
		if (!before) return { path, before, after: now };
		if (!old && before.text) throw new Error(`${name} is there already: give the lines to replace in old_string, or use write_file for the whole file.`);
		if (old === now) throw new Error("old_string and new_string are the same: there is nothing to change.");
		return { path, before, after: old ? replaced(before.text, old, now, isTrue(args, "replace_all"), name) : now };
	}, ({ before, after }, name) => {
		const edits = compare(linesOf(before?.text ?? ""), linesOf(after));
		const { added, removed } = sizeOf(edits);
		const where = edits.length === 1 ? `, at line ${edits[0].begin + 1}` : edits.length ? `, in ${edits.length} places` : "";
		return `Changed ${name}: ${count(added, "line")} new, ${removed} taken out${where}.`;
	}),
});

/** Line numbers as a reader shows them, copied along: `12: a`, `12\ta`, `12→a`. */
const NUMBERED = /^[ \t]*\d+(?::|\||\t|→)[ ]?/;
const isNumbered = (text: string) => text.split("\n").every((line) => !line.trim() || NUMBERED.test(line));
const unnumbered = (text: string) => text.split("\n").map((line) => line.replace(NUMBERED, "")).join("\n");
/** What models write in place of signs they were not given so. */
const simple = (line: string) => line.trim().replace(/[‘’‚‛]/g, "'").replace(/[“”„‟]/g, '"').replace(/[‐-―−]/g, "-")
	.replace(/[\u00A0\u2000-\u200A\u202F\u3000]/g, " ");
const indentOf = (line: string) => /^[ \t]*/.exec(line)?.[0] ?? "";

/** The text with `old` replaced. Exactly, else without what models get wrong: then only one single place counts. Fails with what to do. */
export function replaced(text: string, old: string, now: string, all: boolean, name: string): string {
	const end = lineEnd(text);
	// Looked for with plain line ends; `places` says where each of them is in the text itself.
	const plain = text.replaceAll("\r\n", "\n");
	const own = plain.length === text.length ? null : positions(text);
	const at = (place: number) => (own ? own[place] : place);
	const put = (places: [from: number, to: number, now: string][]) => {
		let [out, last] = ["", 0];
		for (const [from, to, now] of places) {
			out += text.slice(last, at(from)) + withEnds(now, end);
			last = at(to);
		}
		return out + text.slice(last);
	};
	const tries: [string, string][] = [[old.replaceAll("\r\n", "\n"), now.replaceAll("\r\n", "\n")]];
	if (isNumbered(old)) tries.push([unnumbered(old), isNumbered(now) ? unnumbered(now) : now]
		.map((one) => one.replaceAll("\r\n", "\n")) as [string, string]);
	for (const [old, now] of tries) {
		const places: number[] = [];
		// "aa" is in "aaa" twice: nobody knows which one is meant.
		const step = all ? old.length : 1;
		for (let place = plain.indexOf(old); place >= 0 && old && (all || places.length < 1_000); place = plain.indexOf(old, place + step)) places.push(place);
		if (places.length === 1 || (places.length && all)) return put(places.map((place) => [place, place + old.length, now]));
		if (places.length) throw new Error(`old_string is in ${name} ${places.length} times, so nothing was changed. Add lines around it until it is there once, or set replace_all.`);
	}
	const lines = plain.split("\n");
	const starts: number[] = [];
	let sum = 0;
	for (const line of lines) {
		starts.push(sum);
		sum += line.length + 1;
	}
	for (const [old, now] of tries) {
		const wanted = old.replace(/\n$/, "").split("\n");
		const news = old.endsWith("\n") ? now.replace(/\n$/, "") : now;
		for (const same of [(line: string) => line.trimEnd(), simple]) {
			const found = windows(lines, wanted, same);
			if (found.length > 1) throw new Error(`old_string is in ${name} ${found.length} times but for its spaces, so nothing was changed. Copy it exactly, with more lines around it.`);
			if (!found.length) continue;
			const [first, last] = [found[0], found[0] + wanted.length - 1];
			const own = wanted.findIndex((line) => line.trim());
			const [theirs, ours] = [indentOf(wanted[own] ?? ""), indentOf(lines[first + own] ?? "")];
			const moved = news.split("\n").map((line) =>
				(line.trim() && theirs !== ours && line.startsWith(theirs) ? ours + line.slice(theirs.length) : line)).join("\n");
			// Nothing is left of the lines that go: their end goes, too.
			const to = starts[last] + lines[last].length;
			return put([[starts[first], news === "" ? Math.min(to + 1, plain.length) : to, moved]]);
		}
	}
	throw new Error(`old_string isn't in ${name}, so nothing was changed. ${nearest(lines, tries[0][0])}`);
}

/** Where each sign of the text with plain line ends is in the text itself. */
function positions(text: string): number[] {
	const places: number[] = [];
	for (let at = 0; at < text.length; at++) {
		places.push(at);
		if (text[at] === "\r" && text[at + 1] === "\n") at++;
	}
	return [...places, text.length];
}

function windows(lines: string[], wanted: string[], same: (line: string) => string): number[] {
	const own = wanted.map(same);
	if (!own.some(Boolean)) return [];
	const all = lines.map(same);
	const found: number[] = [];
	for (let at = 0; at + own.length <= all.length; at++) if (own.every((line, n) => all[at + n] === line)) found.push(at);
	return found;
}

/** The lines that are most like those that were looked for, to copy from. */
function nearest(lines: string[], old: string): string {
	const wanted = new Set(old.split("\n").map(simple).filter((line) => line.length > 2));
	const words = new Set(old.match(/[\p{L}\p{N}_]{3,}/gu) ?? []);
	const scores = lines.map((line) => (wanted.has(simple(line)) ? 10 : 0)
		+ Math.min((line.match(/[\p{L}\p{N}_]{3,}/gu) ?? []).filter((word) => words.has(word)).length, 5));
	const size = Math.min(old.split("\n").length + 2, 15);
	let [best, first, sum] = [0, 0, 0];
	for (let at = 0; at < lines.length; at++) {
		sum += scores[at] - (at >= size ? scores[at - size] : 0);
		if (sum > best) [best, first] = [sum, Math.max(at - size + 1, 0)];
	}
	if (!best) return "Nothing there is like it: read the file, and copy the lines from it.";
	const last = Math.min(first + size, lines.length);
	return `Lines ${first + 1} to ${last} are the nearest. Copy from them exactly:\n${lines.slice(first, last).map((line) => line.slice(0, 300)).join("\n")}`;
}
