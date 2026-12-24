/** Pictures, sound, videos and PDFs of a conversation, read from the disk when a request is made. */

import { open, readFile } from "node:fs/promises";
import { basename } from "node:path";
import type { ModelInfo, ModelMessage, ModelRequest, Thinking } from "../api";
import type { Json } from "./common";

export interface Medium {
	kind: ModelInfo["takes"][number];
	type: string; // Its media type.
	data: string; // Base64.
	path: string;
}
export type Media = (Medium | string)[]; // A text stands where the file itself can't.

type Results = Extract<ModelMessage, { role: "results" }>["results"];
export type Loaded =
	| { role: "user"; text: string; files: Media }
	| Extract<ModelMessage, { role: "model" }>
	| { role: "results"; results: (Omit<Results[number], "files"> & { files: Media })[] };

/** A request as the formats get it. `thinking` is "default" or a level the model knows. */
export type Ask = Omit<ModelRequest, "messages"> & { messages: Loaded[]; thinking: Thinking };

/** What a server takes in one request. Bytes are counted before base64, which makes them a third more. */
export interface Limits {
	all: number; // Bytes of all files together.
	picture: number; // Bytes of one picture.
	side: number; // Pixels of a picture's longer side.
	count: number; // Pictures and PDFs.
	few: number; fewSide: number; // With more than `few` of them, none may have more pixels than `fewSide`.
}

/** A file that can be sent, before it is read as a whole. */
interface Found { kind: Medium["kind"]; type: string; size: number; side: number }

/** The files of a conversation, the oldest first. */
const filesOf = (messages: ModelMessage[]): string[] => messages.flatMap((message) =>
	message.role === "user" ? message.files : message.role === "results" ? message.results.flatMap((result) => result.files) : []);

/**
 * A conversation with its files in it. When they are more than the server takes together, the oldest are left out until half of
 * that is free again: so what is left out changes seldom, and the server's cache stays good for many requests.
 */
export async function load(messages: ModelMessage[], takes: ModelInfo["takes"], limits: Limits): Promise<Loaded[]> {
	const paths = filesOf(messages);
	const found = await Promise.all(paths.map((path) => look(path, takes, limits)));
	const isCounted = (one: Found | string): one is Found => typeof one !== "string" && (one.kind === "image" || one.kind === "pdf");
	// Told by all of the conversation, also what is left out below: or it would change back when a large one is left out.
	const count = found.some((one) => isCounted(one) && one.side > limits.fewSide) ? Math.min(limits.few, limits.count)
		: limits.count;
	let [left, bytes, counted] = [0, 0, 0];
	const add = (one: Found | string, sign: 1 | -1) => {
		if (typeof one !== "string") bytes += sign * one.size;
		if (isCounted(one)) counted += sign;
	};
	found.forEach((one, at) => {
		add(one, 1);
		if (bytes > limits.all || counted > count) while ((bytes > limits.all / 2 || counted > Math.ceil(count / 2))
			&& left < at) add(found[left++], -1);
	});
	const media = await Promise.all(paths.map((path, at) => {
		const one = found[at];
		if (typeof one === "string") return one;
		return at < left ? `[The file ${basename(path)} was sent earlier and is left out now, as there are too many.]`
			: read(path, one);
	}));
	let next = 0;
	const take = (files: string[]): Media => files.map(() => media[next++]);
	return messages.map((message) =>
		message.role === "user" ? { ...message, files: take(message.files) }
		: message.role === "results" ? { role: "results", results: message.results.map((one) => ({ ...one, files: take(one.files) })) }
		: message);
}

const gone = (name: string) => `[The file ${name} is no longer there.]`;
const inMB = (bytes: number) => `${Math.round(bytes / 1e5) / 10} MB`;

/** Whether a file can be sent, by its first bytes, or the line that says why not. */
async function look(path: string, takes: ModelInfo["takes"], limits: Limits): Promise<Found | string> {
	const name = basename(path);
	const file = await open(path).catch(() => null);
	if (!file) return gone(name);
	try {
		const bytes = async (at: number, length: number) => (await file.read(Buffer.alloc(length), 0, length, at)).buffer;
		const head = await bytes(0, 32);
		const type = typeOf(head);
		if (!type) return `[The file ${name} is of a kind that can't be sent.]`;
		const kind = type.endsWith("pdf") ? "pdf" : (type.split("/")[0] as Medium["kind"]);
		if (!takes.includes(kind)) return notTaken(name, kind);
		const { size } = await file.stat();
		const most = kind === "image" ? Math.min(limits.picture, limits.all) : limits.all;
		const large = (has: string, most: string) =>
			`[The file ${name} is too large to be sent: it has ${has}, and ${most} is the most here.]`;
		if (size > most) return large(inMB(size), inMB(most));
		const side = kind === "image" ? await sideOf(type, head, bytes) : 0;
		if (side > limits.side) return large(`${side} pixels`, `${limits.side}`);
		return { kind, type, size, side };
	} catch {
		return gone(name);
	} finally {
		await file.close();
	}
}

async function read(path: string, { kind, type }: Found): Promise<Medium | string> {
	const bytes = await readFile(path).catch(() => null);
	return bytes ? { kind, type, data: bytes.toString("base64"), path } : gone(basename(path));
}

/**
 * Which files a refusal may be about, the likeliest first. Some servers name the place in the request, as in
 * "messages.2.content.0.image.source.base64" or "input[2].content[1]"; else it is any of them. `sure`: the server reads the
 * request as it is. A gateway may count in one of its own, so what it names is only tried first.
 */
export function suspects(sent: Loaded[], body: Json, why: string, ofSize: boolean, sure: boolean): string[] {
	const media = sent.flatMap((message): Media =>
		message.role === "user" ? message.files : message.role === "results" ? message.results.flatMap(({ files }) => files) : [])
		.filter((one) => typeof one !== "string").reverse();
	if (ofSize) media.sort((a, b) => b.data.length - a.data.length);
	const [place = ""] = /\b(messages|input|contents)[.[]+\d[\w.[\]]*/.exec(why) ?? [];
	// The words between, such as "image", are the server's own.
	const there = place.split(/[.[\]]+/).reduce((value, step) =>
		typeof value === "object" && value && Object.hasOwn(value, step) ? value[step] : /^\d/.test(step) ? null : value, body);
	const text = place && there ? JSON.stringify(there) : "";
	const named = media.filter(({ data }) => text.includes(data));
	return [...new Set((named.length && sure ? named : [...named, ...media]).map(({ path }) => path))];
}

/** The pixels of a picture's longer side, as its first bytes tell them; 0 when they don't. */
async function sideOf(type: string, head: Buffer, bytes: (at: number, length: number) => Promise<Buffer>): Promise<number> {
	if (type === "image/png") return Math.max(head.readUInt32BE(16), head.readUInt32BE(20));
	if (type === "image/gif") return Math.max(head.readUInt16LE(6), head.readUInt16LE(8));
	if (type === "image/webp") {
		const way = head.toString("latin1", 12, 16);
		if (way === "VP8X") return Math.max(head.readUIntLE(24, 3), head.readUIntLE(27, 3)) + 1;
		if (way === "VP8L") return Math.max(head.readUInt32LE(21) & 0x3fff, (head.readUInt32LE(21) >>> 14) & 0x3fff) + 1;
		return Math.max(head.readUInt16LE(26) & 0x3fff, head.readUInt16LE(28) & 0x3fff);
	}
	// A JPEG is a row of blocks, each with its length; one of them has the size. Before it, a camera may put a lot.
	for (let at = 2, blocks = 0; blocks < 500; blocks++) {
		const block = await bytes(at, 9);
		const mark = block[1];
		if (block[0] !== 0xff || mark === 0xda) return 0;
		if (mark === 0xff) at += 1;
		else if (mark >= 0xc0 && mark <= 0xcf && ![0xc4, 0xc8, 0xcc].includes(mark)) return Math.max(block.readUInt16BE(5),
			block.readUInt16BE(7));
		else at += 2 + block.readUInt16BE(2);
	}
	return 0;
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
	// Pictures of phones and AVIF come in the same box as a video.
	if (start.slice(4, 8) === "ftyp") return /^(hei|hev|mif|msf|avi)/.test(inside) ? ""
		: { "M4A ": "audio/mp4", "qt  ": "video/quicktime" }[inside] ?? "video/mp4";
	return "";
}

/** What a message says and shows, part by part. `place` gives a medium's part, or null when the format has none for its kind. */
export function parts<T>(text: string, files: Media, words: (text: string) => T, place: (medium: Medium) => T | null): T[] {
	const made = files.map((file) =>
		typeof file === "string" ? words(file) : (place(file) ?? words(notTaken(basename(file.path), file.kind))));
	return text.trim() ? [words(text), ...made] : made;
}
