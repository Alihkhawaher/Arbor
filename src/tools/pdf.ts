/** The text of a PDF, as far as its own fonts say which letters its signs are. A scan has none. */

import { inflateSync } from "node:zlib";

const MOST = 64 * 1024 * 1024;
type Body = { head: string; stream: () => Buffer | null };
type Font = { wide: boolean; letters: Map<number, string> | null };

const FILTERS: Record<string, (data: Buffer) => Buffer> = {
	FlateDecode: (data) => inflateSync(data, { maxOutputLength: MOST, finishFlush: 2 }),
	ASCIIHexDecode: (data) => Buffer.from(data.toString("latin1").replace(/>[^]*|\s/g, ""), "hex"),
	ASCII85Decode: (data) => {
		const text = data.toString("latin1").replace(/~>[^]*|\s/g, "").replaceAll("z", "!!!!!");
		const out: number[] = [];
		for (let at = 0; at < text.length; at += 5) {
			const five = text.slice(at, at + 5);
			const number = [...five.padEnd(5, "u")].reduce((sum, sign) => sum * 85 + sign.charCodeAt(0) - 33, 0);
			out.push(...[24, 16, 8, 0].map((bits) => (number / 2 ** bits) & 255).slice(0, five.length - 1));
		}
		return Buffer.from(out);
	},
};

/** What stands after a name in a dictionary: a number, a reference, a name, or all within its brackets. */
function valueOf(head: string, name: string): string {
	const found = new RegExp(`/${name.replace(/[^\w]/g, "\\$&")}(?![A-Za-z0-9+-])\\s*`).exec(head);
	if (!found) return "";
	const from = found.index + found[0].length;
	const open = /^(?:<<|\[)/.exec(head.slice(from, from + 2))?.[0];
	if (!open) return /^(?:\d+ \d+ R|\/?[^\s/<>[\]()]+)/.exec(head.slice(from, from + 200))?.[0] ?? "";
	const signs = open === "[" ? /[[\]]/g : /<<|>>/g;
	signs.lastIndex = from;
	let depth = 0;
	for (let sign = signs.exec(head); sign; sign = signs.exec(head)) {
		depth += sign[0] === open ? 1 : -1;
		if (!depth) return head.slice(from, signs.lastIndex);
	}
	return "";
}

class Pdf {
	private readonly bodies = new Map<number, Body>();
	private readonly fonts = new Map<string, Font>();

	constructor(bytes: Buffer) {
		const text = bytes.toString("latin1");
		if (/\/Encrypt\s+\d+ \d+ R/.test(text)) throw new Error("it is locked with a password");
		/** The next one from a place on. The places only grow, so nothing is gone through twice. */
		const seeker = (what: RegExp) => {
			let found: RegExpExecArray | null | undefined;
			return (from: number) => {
				if (found === undefined || (found && found.index < from)) {
					what.lastIndex = from;
					found = what.exec(text);
				}
				return found;
			};
		};
		const [endFrom, streamFrom] = [seeker(/endobj/g), seeker(/\bstream\r?\n/g)];
		const all = [...text.matchAll(/(?:^|\s)(\d+) \d+ obj\b/g)];
		for (const [n, found] of all.entries()) {
			const from = found.index + found[0].length;
			const end = Math.min(endFrom(from)?.index ?? text.length, all[n + 1]?.index ?? text.length);
			const stream = streamFrom(from);
			if (!stream || stream.index > end) {
				this.bodies.set(Number(found[1]), { head: text.slice(from, end), stream: () => null });
				continue;
			}
			const head = text.slice(from, stream.index);
			const at = stream.index + stream[0].length;
			this.bodies.set(Number(found[1]), { head, stream: () => {
				const length = Number(/^\d+$/.test(valueOf(head, "Length")) ? valueOf(head, "Length")
					: (this.at(valueOf(head, "Length"))?.head ?? 0));
				const raw = bytes.subarray(at, length > 0 ? at + length : text.indexOf("endstream", at));
				const filters = [...valueOf(head, "Filter").matchAll(/\/(\w+)/g)].map(([, name]) => name);
				try {
					// A filter that isn't known is of a picture.
					return filters.reduce((data, name) => FILTERS[name](data), raw);
				} catch {
					return null; // Damaged: the rest may be readable.
				}
			} });
		}
		// Objects that are packed together in a stream.
		for (const body of [...this.bodies.values()].filter(({ head }) => /\/Type\s*\/ObjStm/.test(head))) {
			const all = body.stream()?.toString("latin1") ?? "";
			const first = Number(valueOf(body.head, "First"));
			const numbers = all.slice(0, first).trim().split(/\s+/).map(Number);
			for (let n = 0; n + 1 < numbers.length; n += 2) {
				this.bodies.set(numbers[n], { head: all.slice(first + numbers[n + 1], n + 3 < numbers.length ? first + numbers[n + 3]
					: undefined), stream: () => null });
			}
		}
	}

	private at = (reference: string) => this.bodies.get(Number(/^(\d+) \d+ R/.exec(reference)?.[1] ?? -1));
	/** A dictionary itself, or where a reference leads. */
	private headOf = (value: string) => this.at(value)?.head ?? value;

	/** The pages in their order, with what they take from the nodes above them. */
	private *pages(reference: string, resources: string, seen: Set<string>): Generator<{ head: string; resources: string }> {
		const head = this.at(reference)?.head;
		if (!head || seen.has(reference)) return;
		seen.add(reference);
		const own = valueOf(head, "Resources") || resources;
		const kids = this.headOf(valueOf(head, "Kids"));
		if (!kids) yield { head, resources: own };
		else for (const [kid] of kids.matchAll(/\d+ \d+ R/g)) yield* this.pages(kid, own, seen);
	}

	text(): string {
		const root = [...this.bodies.values()].find(({ head }) => /\/Type\s*\/Catalog/.test(head));
		const pages = root ? [...this.pages(valueOf(root.head, "Pages"), "", new Set())] : [];
		return pages.map(({ head, resources }) => {
			const contents = valueOf(head, "Contents");
			const all = contents.startsWith("[") ? contents : /^\[/.test(this.headOf(contents).trim()) ? this.headOf(contents)
				: `[${contents}]`;
			const code = [...all.matchAll(/\d+ \d+ R/g)].map(([one]) => this.at(one)?.stream()?.toString("latin1") ?? "").join("\n");
			const fonts = this.headOf(valueOf(this.headOf(resources), "Font"));
			return this.shown(code, (name) => this.font(valueOf(fonts, name)));
		}).join("\n\n").split("\n").map((line) => line.trimEnd()).join("\n").replace(/\n{3,}/g, "\n\n").trim();
	}

	private font(reference: string): Font {
		let font = this.fonts.get(reference);
		if (font) return font;
		const head = this.headOf(reference);
		const map = this.at(valueOf(head, "ToUnicode"))?.stream()?.toString("latin1");
		font = { wide: /\/Type0/.test(head), letters: map ? lettersOf(map) : null };
		this.fonts.set(reference, font);
		return font;
	}

	/** What the drawing of a page writes, line by line. */
	private shown(code: string, fontOf: (name: string) => Font): string {
		let font: Font = { wide: false, letters: null };
		const out: string[] = [];
		let [last, y] = ["\n", 0]; // The last sign that was written.
		const add = (text: string) => {
			if (text) out.push(text);
			last = text.at(-1) ?? last;
		};
		const before: string[] = [];
		const decode = (word: string) => {
			const bytes = word.startsWith("<") ? Buffer.from(word.slice(1, -1).replace(/\s/g, ""), "hex")
				: Buffer.from(unescaped(word.slice(1, -1)), "latin1");
			let text = "";
			for (let at = 0; at < bytes.length; at += font.wide ? 2 : 1) {
				const sign = font.wide && at + 1 < bytes.length ? bytes.readUInt16BE(at) : bytes[at];
				text += font.letters ? (font.letters.get(sign) ?? "") : font.wide ? "" : WINDOWS.decode(bytes.subarray(at, at + 1));
			}
			return text;
		};
		const line = () => add(last === "\n" ? "" : "\n");
		const space = () => add(/\s/.test(last) ? "" : " ");
		const words = /\(|<[\da-fA-F\s]*>|\[|\]|\/[^\s/<>[\]()]+|[-+.\d]+|[A-Za-z'"*]+/g;
		for (let found = words.exec(code); found; found = words.exec(code)) {
			let [word] = found;
			if (word === "(") {
				words.lastIndex = endOfText(code, found.index);
				word = code.slice(found.index, words.lastIndex);
			}
			if (!/^[A-Za-z'"*]/.test(word)) {
				before.push(word);
				continue;
			}
			const numbers = before.filter((one) => /^[-+.\d]/.test(one)).map(Number);
			if (word === "Tf") font = fontOf(before.findLast((one) => one.startsWith("/"))?.slice(1) ?? "");
			else if (word === "Td" || word === "TD") {
				if (numbers.at(-1)) line();
				else space();
			} else if (word === "Tm") {
				if (numbers.at(-1) !== y) line();
				else space();
				y = numbers.at(-1) ?? 0;
			} else if (word === "T*" || word === "ET") line();
			else if (["Tj", "TJ", "'", '"'].includes(word)) {
				if (word.length === 1) line();
				// A wide step back between two pieces is a space.
				for (const one of before) add(/^[(<]/.test(one) ? decode(one) : Number(one) < -180 && last !== " " ? " " : "");
			}
			before.length = 0;
		}
		return out.join("");
	}
}

const WINDOWS = new TextDecoder("windows-1252");
/** Behind the bracket that closes the one here, or the end when there is none. */
function endOfText(code: string, from: number): number {
	let depth = 0;
	for (let at = from; at < code.length; at++) {
		if (code[at] === "\\") at++;
		else if (code[at] === "(") depth++;
		else if (code[at] === ")" && !--depth) return at + 1;
	}
	return code.length;
}

const ESCAPED: Record<string, string> = { n: "\n", r: "\r", t: "\t", b: "\b", f: "\f", "\n": "" };
const unescaped = (text: string) => text.replace(/\\([0-7]{1,3}|[^])/g, (_, one: string) =>
	(/^[0-7]/.test(one) ? String.fromCharCode(parseInt(one, 8) & 255) : (ESCAPED[one] ?? one)));

/** The table in a font that says which letters its signs are. */
function lettersOf(map: string): Map<number, string> {
	const letters = new Map<number, string>();
	const even = (hex: string) => hex.padStart(Math.ceil(hex.length / 4) * 4, "0");
	const text = (hex: string) => Buffer.from(even(hex.replace(/\s/g, "")), "hex").swap16().toString("utf16le");
	const lists = (what: string) => map.split(`begin${what}`).slice(1).map((part) => part.split(`end${what}`)[0]);
	for (const list of lists("bfchar")) {
		for (const [, from, to] of list.matchAll(/<([\da-fA-F]+)>\s*<([\da-fA-F\s]+)>/g)) letters.set(parseInt(from, 16), text(to));
	}
	let most = 1_000_000; // Ranges over ranges are no font's.
	for (const list of lists("bfrange")) {
		for (const [, from, to, one, many] of list.matchAll(/<([\da-fA-F]+)>\s*<([\da-fA-F]+)>\s*(?:<([\da-fA-F]+)>|\[([^[\]]*)\])/g)) {
			const start = parseInt(from, 16);
			const each = many !== undefined ? [...many.matchAll(/<([\da-fA-F]+)>/g)].map(([, hex]) => text(hex)) : null;
			for (let n = 0; n <= Math.min(parseInt(to, 16) - start, 0xffff) && most-- > 0; n++) {
				const letter = each ? each[n] : one.length <= 4 ? String.fromCharCode(parseInt(one, 16) + n) : text(one);
				if (letter) letters.set(start + n, letter);
			}
		}
	}
	return letters;
}

/** Empty when it has none that can be read. Fails when it is locked. */
export const pdfText = (bytes: Buffer) => new Pdf(bytes).text();
