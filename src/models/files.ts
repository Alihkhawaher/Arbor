/** Pictures, sound, videos and PDFs of a conversation, read from the disk when a request is made. */

import { readFile, stat } from "node:fs/promises";
import { basename } from "node:path";
import type { ModelInfo, ModelMessage, ModelRequest, Thinking } from "../api";

export interface Medium {
	kind: ModelInfo["takes"][number];
	type: string; // Its media type.
	data: string; // Base64.
	name: string;
}
export type Media = (Medium | string)[]; // A text stands where the file itself can't.

type Results = Extract<ModelMessage, { role: "results" }>["results"];
export type Loaded =
	| { role: "user"; text: string; files: Media }
	| Extract<ModelMessage, { role: "model" }>
	| { role: "results"; results: (Omit<Results[number], "files"> & { files: Media })[] };

/** A request as the formats get it. `thinking` is "default" or a level the model knows. */
export type Ask = Omit<ModelRequest, "messages"> & { messages: Loaded[]; thinking: Thinking };

/**
 * A conversation with its files in it. When they are more than `most` bytes together, the oldest are left out until half of that
 * is free again: so what is left out changes seldom, and the server's cache stays good for many requests.
 */
export async function load(messages: ModelMessage[], takes: ModelInfo["takes"], most: number): Promise<Loaded[]> {
	const paths = messages.flatMap((message) =>
		message.role === "user" ? message.files : message.role === "results" ? message.results.flatMap((result) => result.files) : []);
	const sizes = await Promise.all(paths.map((path) => stat(path).then((found) => found.size, () => 0)));
	let [left, sum] = [0, 0];
	sizes.forEach((size, at) => {
		sum += size;
		if (sum > most) while (sum > most / 2 && left < at) sum -= sizes[left++];
	});
	const media = await Promise.all(paths.map((path, at) =>
		at < left ? `[The file ${basename(path)} was sent earlier and is left out now, as there are too many.]`
		: sizes[at] > most ? `[The file ${basename(path)} is too large to be sent.]`
		: read(path, takes)));
	let next = 0;
	const take = (files: string[]): Media => files.map(() => media[next++]);
	return messages.map((message) =>
		message.role === "user" ? { ...message, files: take(message.files) }
		: message.role === "results" ? { role: "results", results: message.results.map((one) => ({ ...one, files: take(one.files) })) }
		: message);
}

async function read(path: string, takes: ModelInfo["takes"]): Promise<Medium | string> {
	const name = basename(path);
	const bytes = await readFile(path).catch(() => null);
	if (!bytes) return `[The file ${name} is no longer there.]`;
	const type = typeOf(bytes);
	if (!type) return `[The file ${name} is of a kind that can't be sent.]`;
	const kind = type.endsWith("pdf") ? "pdf" : (type.split("/")[0] as Medium["kind"]);
	return takes.includes(kind) ? { kind, type, data: bytes.toString("base64"), name } : notTaken(name, kind);
}

const WORDS = { image: "pictures", audio: "sound", video: "videos", pdf: "PDFs" };
export const notTaken = (name: string, kind: Medium["kind"]) =>
	`[The file ${name} isn't sent: this model takes no ${WORDS[kind]}.]`;

/** By the first bytes, as a name can say anything. */
function typeOf(bytes: Buffer): string {
	const start = bytes.toString("latin1", 0, 16);
	const inside = start.slice(8, 12);
	if (start.startsWith("\x89PNG")) return "image/png";
	if (start.startsWith("\xff\xd8\xff")) return "image/jpeg";
	if (start.startsWith("GIF8")) return "image/gif";
	if (start.startsWith("RIFF")) return { WEBP: "image/webp", WAVE: "audio/wav" }[inside] ?? "";
	if (start.startsWith("%PDF")) return "application/pdf";
	if (start.startsWith("ID3") || /^\xff[\xe2-\xfb]/.test(start)) return "audio/mpeg";
	if (start.startsWith("OggS")) return "audio/ogg";
	if (start.startsWith("fLaC")) return "audio/flac";
	if (start.startsWith("\x1aE\xdf\xa3")) return "video/webm";
	if (start.slice(4, 8) === "ftyp") return { "M4A ": "audio/mp4", "qt  ": "video/quicktime" }[inside] ?? "video/mp4";
	return "";
}

/** What a message says and shows, part by part. `place` gives a medium's part, or null when the format has none for its kind. */
export function parts<T>(text: string, files: Media, words: (text: string) => T, place: (medium: Medium) => T | null): T[] {
	const made = files.map((file) => 
		typeof file === "string" ? words(file) : (place(file) ?? words(notTaken(file.name, file.kind))));
	return text.trim() ? [words(text), ...made] : made;
}
