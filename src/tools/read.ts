/** The tool that reads a file or a folder. */

import { readdirSync, readFileSync, statSync } from "node:fs";
import { extname } from "node:path";
import type { Args, Need, Tool, ToolContext, ToolResult } from "../api";
import { count, neededText, numberOf, reason, schema } from "./args";
import type { Changes } from "./changes";
import { pathOf, shown, slashes } from "./files";
import { keptIn } from "./ignore";
import { officeText } from "./office";
import { pdfText } from "./pdf";
import { asksToRead } from "./places";
import { decode, linesOf } from "./text";

const MOST_LINES = 2_000;
const MOST_CHARS = 48_000;
const MOST_ENTRIES = 200;
const MOST_BYTES = 50 * 1024 * 1024;
const MOST_PICTURE = 10 * 1024 * 1024;
const PICTURES = /\.(?:png|jpe?g|gif|webp|bmp)$/i;
const MEDIA = /\.(?:mp3|wav|ogg|flac|m4a|mp4|webm|mov|mkv|avi)$/i;

/** The path in a call, when the session may see it at all. */
export function pathIn(args: Args, { session }: Pick<ToolContext, "session">, name = "file_path"): string {
	const path = pathOf(session.folder, neededText(args, name));
	if (keptIn(session.folder).has(path)) throw new Error(`The project keeps ${shown(session.folder, path)} from you by its .arborignore. Go on without it, or ask the user for what you need from it.`);
	return path;
}

export const needs = (need: Need | null) => (need ? [need] : []);

/** What is there instead of a name that isn't: the same name written otherwise, in that folder. */
export function notThere(path: string): Error {
	return new Error(`No file at ${slashes(path)}. Find the name with glob; don't guess another.`);
}

export const readTool = (changes: Changes): Tool => ({
	name: "read_file",
	about: "Gives the text of a file, without line numbers; of Word, Excel, PowerPoint and PDF files, too. Shows a picture. A folder gives its entries. A long file comes in parts: the note at the end names the offset to read on from.",
	schema: schema({
		file_path: ["string", "The file or folder: from the session's folder on, or a whole path."],
		"offset?": ["integer", "The first line, from 1."],
		"limit?": ["integer", `How many lines, ${MOST_LINES} when missing.`],
	}),
	kind: "read",
	also: ["read_files", "read", "view", "view_file", "read_many_files", "list_directory", "list_dir", "ls"],
	mostChars: MOST_CHARS + 2_000,
	check(args, context) {
		const path = pathIn(args, context);
		return { title: `Read ${shown(context.session.folder, path)}`, inPlan: true, changes: [],
			needs: needs(asksToRead(context, path)) };
	},
	async run(args, context) {
		const path = pathIn(args, context);
		const found = statSync(path, { throwIfNoEntry: false });
		if (!found) throw notThere(path);
		if (found.isDirectory()) return { ok: true, text: entries(path, context) };
		if (PICTURES.test(path) || MEDIA.test(path)) {
			if (PICTURES.test(path) && found.size > MOST_PICTURE) throw new Error(`${slashes(path)} has ${Math.round(found.size / 2 ** 20)} MB, more than a model takes. Make a smaller copy of it first.`);
			return { ok: true, text: `${slashes(path)} is shown to you.`, files: [path] };
		}
		const result = read(path, found.size, args);
		changes.saw(context.session.id, path);
		return result;
	},
});

function entries(folder: string, { session }: ToolContext): string {
	const kept = keptIn(session.folder);
	const all = readdirSync(folder, { withFileTypes: true }).filter((entry) => !kept.has(pathOf(folder, entry.name)));
	const names = all.map((entry) => (entry.isDirectory() ? `${entry.name}/` : entry.name)).sort();
	const rest = names.length > MOST_ENTRIES ? `\n[${MOST_ENTRIES} of ${names.length}. Find the others with glob.]` : "";
	return names.length ? names.slice(0, MOST_ENTRIES).join("\n") + rest : "[The folder is empty.]";
}

/** Fails with what the file is when it has no text. */
function textIn(path: string, size: number): { text: string; note: string } | null {
	const kind = extname(path).slice(1).toLowerCase();
	const isDocument = /^(?:docx|xlsx|pptx|pdf)$/.test(kind);
	if (size > MOST_BYTES) throw new Error(`${slashes(path)} has ${Math.round(size / 2 ** 20)} MB, too much to read whole. Take what you need from it with grep_search or a command.`);
	const bytes = readFileSync(path);
	if (isDocument) {
		try {
			const text = kind === "pdf" ? pdfText(bytes) : officeText(bytes, kind);
			if (text.trim()) return { text, note: `This is only the text of the ${kind} file.` };
			if (kind === "pdf") return null;
			return { text: "", note: `The ${kind} file has no text.` };
		} catch (error) {
			throw new Error(`The text of ${slashes(path)} can't be read: ${reason(error)}.`);
		}
	}
	const decoded = decode(bytes);
	if (!decoded) throw new Error(`${slashes(path)} isn't text (${count(size, "byte")}, beginning ${bytes.toString("hex", 0, 8)}). Use a program that knows such files.`);
	return { text: decoded.text, note: decoded.encoding === "UTF-8" ? "" : `The file is in ${decoded.encoding}.` };
}

function read(path: string, size: number, args: Args): ToolResult {
	const found = textIn(path, size);
	if (!found) return { ok: true, text: `${slashes(path)} has no text that can be read, so it is probably scanned. The file itself is attached.`, files: [path] };
	const lines = linesOf(found.text);
	const first = Math.max(numberOf(args, "offset") ?? 1, 1);
	const limit = Math.max(numberOf(args, "limit") ?? MOST_LINES, 1);
	const notes = found.note ? [found.note] : [];
	if (!lines.length) return { ok: true, text: `[${[...notes, "The file is empty."].join(" ")}]` };
	if (first > lines.length) return { ok: true,
		text: `[The offset ${first} is past the end: ${slashes(path)} has ${count(lines.length, "line")}.]` };
	const out: string[] = [];
	let length = 0;
	for (const line of lines.slice(first - 1, first - 1 + Math.min(limit, MOST_LINES))) {
		length += line.length + 1;
		if (length > MOST_CHARS && out.length) break;
		out.push(line.length > MOST_CHARS ? `${line.slice(0, MOST_CHARS)}` : line);
		if (line.length > MOST_CHARS) notes.push(`Line ${first} has ${line.length.toLocaleString("en-US")} characters; these are the first ${MOST_CHARS.toLocaleString("en-US")}. Search it with grep_search or a command.`);
	}
	const last = first + out.length - 1;
	if (last < lines.length) notes.push(`Lines ${first} to ${last} of ${lines.length}. Read on with offset ${last + 1}.`);
	return { ok: true, text: out.join("\n") + (notes.length ? `\n[${notes.join(" ")}]` : "") };
}
