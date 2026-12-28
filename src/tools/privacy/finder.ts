/** Finds what is private in a text or a file: by what the vault really holds, by the user's own words, and by its shape. */

import type { Secrets } from "../../api";
import { findKeys, findShapes, Hits } from "./shapes";

/** What was found, for Arbor alone: with its value, which no page, model or log may have. */
export interface Found {
	what: string; personal: boolean;
	line: number; // From 1.
	value: string;
	raw: string; // As it stands there: in Base64, in pieces.
}
type Inside = { from: number; to: number; what: string; personal: boolean; value: string };

const DEEPEST = 2; // Base64 of a Base64.
const BASE64 = /[A-Za-z0-9+/_-]{20,}={0,2}/g;
/** Between two pieces of one text in code: `"ab" + "cd"`. */
const JOINT = /"\s*(?:\+|\.{1,2}|&)\s*"|'\s*(?:\+|\.{1,2}|&)\s*'|["']\s*[+&]\s*["']/g;

/** Text with two bytes for each sign, as Windows writes it. Null: it is none. */
export function wide(bytes: Buffer): string | null {
	const [first, second] = bytes;
	const swapped = () => Buffer.from(bytes.subarray(0, bytes.length & ~1)).swap16();
	if (first === 0xff && second === 0xfe) return bytes.toString("utf16le", 2);
	if (first === 0xfe && second === 0xff) return swapped().toString("utf16le", 2);
	const some = bytes.subarray(0, 400);
	if (some.length < 4) return null;
	const zeros = [0, 1].map((from) => some.filter((byte, at) => at % 2 === from && !byte).length);
	if (!zeros[0] && zeros[1] * 5 >= some.length * 2) return bytes.toString("utf16le");
	return !zeros[1] && zeros[0] * 5 >= some.length * 2 ? swapped().toString("utf16le") : null;
}

/** What this Base64 says when it is a text. */
function decoded(text: string): string | null {
	// Most is a picture or a program, which its beginning tells.
	const begin = Buffer.from(text.slice(0, 44), "base64").subarray(0, 32);
	if (begin.filter((byte) => (byte > 0 && byte < 9) || (byte > 13 && byte < 32)).length > 1) return null;
	const bytes = Buffer.from(text, "base64");
	const said = wide(bytes) ?? bytes.toString();
	return /[\0-\x08\x0b\x0c\x0e-\x1f\x7f\ufffd]/.test(said) ? null : said;
}

export class Finder {
	private readonly words: RegExp | null;
	private isLocked = false;

	/** `words`: the user's own, by commas or lines. */
	constructor(private readonly secrets: Pick<Secrets, "standsIn">, words: string) {
		const all = words.split(/[,،;\n]/).map((word) => word.trim()).filter((word) => word.length > 1).sort((a, b) => b.length - a.length);
		this.words = all.length ? new RegExp(`(?<![\\p{L}\\p{N}_])(?:${all.map((word) => word.replace(/[\\^$.*+?()[\]{}|/]/g, "\\$&")).join("|")})(?![\\p{L}\\p{N}_])`, "giu") : null;
	}

	/** Where the vault can't be read, the shapes tell alone. */
	private async inVault(text: string, toSomebody: boolean) {
		if (this.isLocked) return [];
		return this.secrets.standsIn(text, toSomebody).catch(() => ((this.isLocked = true), []));
	}

	/** `toSomebody`: it is a message, no file. */
	async look(text: string, toSomebody = false): Promise<Found[]> {
		let [line, read] = [1, 0];
		return (await this.inside(text, toSomebody, 0)).sort((a, b) => a.from - b.from).map(({ from, to, what, personal, value }) => {
			for (let at = text.indexOf("\n", read); at >= 0 && at < from; at = text.indexOf("\n", at + 1)) line++;
			read = from;
			return { what, personal, line, value, raw: text.slice(from, to) };
		});
	}

	/** Of a whole file. In one that is no text only what the vault holds can be told from chance. */
	async lookIn(bytes: Buffer): Promise<Found[]> {
		const text = wide(bytes) ?? (bytes.subarray(0, 8_000).includes(0) ? null : bytes.toString());
		if (text !== null) return this.look(text);
		// Programs have their words with two bytes a sign, too.
		const plain = bytes.toString("latin1");
		const all = await Promise.all([plain, plain.replaceAll("\0", "")].map(async (text) => (await this.inVault(text, false)).map(({ from, to, what }) => ({ what, value: text.slice(from, to) }))));
		const each = new Map(all.flat().map(({ what, value }) => [`${what} ${value}`, { what, personal: false, line: 1, value, raw: value }]));
		return [...each.values()];
	}

	private async known(hits: Hits, toSomebody: boolean): Promise<void> {
		for (const { from, to, what } of await this.inVault(hits.text, toSomebody)) hits.add(from, to, what, what.startsWith("the user name") || what.startsWith("the holder"));
		if (this.words) for (const { 0: { length }, index } of hits.text.matchAll(this.words)) hits.add(index, index + length, "a word of your privacy list", true);
	}

	private async inside(text: string, toSomebody: boolean, depth: number): Promise<Inside[]> {
		const hits = new Hits(text);
		await this.known(hits, toSomebody);
		findShapes(hits, toSomebody);
		const all: Inside[] = hits.all.map((hit) => ({ ...hit, value: text.slice(hit.from, hit.to) }));
		const add = (one: Inside) => all.every(({ from, to }) => to <= one.from || one.to <= from) && all.push(one);
		if (depth < DEEPEST) for (const { 0: code, index } of text.matchAll(BASE64)) {
			const said = /[A-Z]/.test(code) ? decoded(code) : null;
			const [first] = said ? await this.inside(said, toSomebody, depth + 1) : [];
			if (first) add({ ...first, from: index, to: index + code.length, what: `${first.what.replace(/, written in Base64$/, "")}, written in Base64` });
		}
		await this.inPieces(text, toSomebody, add);
		return all;
	}

	/** What stands there only once the pieces are put together. */
	private async inPieces(text: string, toSomebody: boolean, add: (one: Inside) => unknown): Promise<void> {
		const cuts: { at: number; length: number }[] = []; // In the joined text, with how much was left out there.
		let [joined, from] = ["", 0];
		for (const { 0: { length }, index } of text.matchAll(JOINT)) {
			joined += text.slice(from, index);
			cuts.push({ at: joined.length, length });
			from = index + length;
		}
		if (!cuts.length) return;
		const hits = new Hits(joined + text.slice(from));
		await this.known(hits, toSomebody);
		findKeys(hits);
		const real = (place: number) => cuts.reduce((sum, { at, length }) => (at <= place ? sum + length : sum), place);
		for (const hit of hits.all) if (cuts.some(({ at }) => hit.from < at && at < hit.to)) {
			add({ ...hit, from: real(hit.from), to: real(hit.to - 1) + 1, what: `${hit.what}, in pieces`, value: hits.text.slice(hit.from, hit.to) });
		}
	}
}
