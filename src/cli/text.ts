/** Text on a terminal: how wide it is, where it breaks, how it is coloured, and what of it may go out at all. */

export type Style = "" | "strong" | "code" | "quiet" | "good" | "wait" | "bad";
export type Span = [style: Style, text: string];

/** The terminal's own sixteen colours, so that they fit its ground, light or dark. */
const CODES: Record<Style, string> = { "": "", strong: "1", code: "36", quiet: "2", good: "32", wait: "33", bad: "31" };
let colours = false;
export const useColours = (on: boolean) => void (colours = on);

export function paint(style: Style, text: string): string {
	return colours && style && text ? `\x1b[${CODES[style]}m${text}\x1b[0m` : text;
}
export const paintAll = (spans: Span[]) => spans.map(([style, text]) => paint(style, text)).join("");

/** Whole sequences first, then every control character but the line's end and the tab: no text may steer the terminal. */
const STEERING = /\x1b\[[0-?]*[ -/]*[@-~]|\x1b[\]P_^X][^\x07\x1b]*(?:\x07|\x1b\\)?|[\x00-\x08\x0b-\x1f\x7f-\x9f]/g;
export const clean = (text: string) => text.replace(/\r\n?/g, "\n").replace(STEERING, "").replaceAll("\t", "    ");

/** For what the user says yes to: characters that nobody sees, or that turn the order of the others around, are shown by number. */
export const honest = (text: string) =>
	clean(text).replace(/[\u00ad\u061c\u180e\u200b-\u200f\u2028-\u202e\u2060-\u206f\ufeff\u{e0000}-\u{e007f}]/gu, (hidden) =>
		`<U+${hidden.codePointAt(0)!.toString(16).toUpperCase().padStart(4, "0")}>`);

/** One line of it. */
export const oneLine = (text: string) => clean(text).replace(/\s+/g, " ").trim();

const segments = new Intl.Segmenter(undefined, { granularity: "grapheme" });
const PLAIN = /^[\x20-\x7e]*$/;
const WIDE = new RegExp(
	"[\\u1100-\\u115f\\u2e80-\\u303e\\u3041-\\ua4cf\\uac00-\\ud7a3\\uf900-\\ufaff\\ufe30-\\ufe6f\\uff00-\\uff60\\uffe0-\\uffe6\\u{20000}-\\u{3fffd}]" +
	"|\\p{Emoji_Presentation}|\\ufe0f", "u",
);

export const letters = (text: string): string[] => (PLAIN.test(text) ? text.split("") : Array.from(segments.segment(text), (part) => part.segment));

/** How many columns it takes. A letter with its marks counts as one; Arabic is left as it is, the terminal joins and turns it. */
export function columns(text: string): number {
	if (PLAIN.test(text)) return text.length;
	let sum = 0;
	for (const letter of letters(text)) sum += WIDE.test(letter) ? 2 : /^[\p{M}\p{Cf}\p{Cc}]+$/u.test(letter) ? 0 : 1;
	return sum;
}

/** Cut to so many columns, with "…" where something is missing. */
export function cut(spans: Span[], width: number): Span[] {
	let left = width;
	const kept: Span[] = [];
	for (const [at, [style, text]] of spans.entries()) {
		const wide = columns(text);
		if (wide <= left && (wide < left || spans.slice(at + 1).every(([, rest]) => !rest))) {
			kept.push([style, text]);
			left -= wide;
			continue;
		}
		let part = "";
		for (const letter of letters(text)) {
			const more = columns(letter);
			if (more > left - 1) break;
			part += letter;
			left -= more;
		}
		return [...kept, [style, `${part}${width > 0 ? "…" : ""}`]];
	}
	return kept;
}

/** Breaks between words into rows of so many columns. Rows after the first begin with `hang` spaces. */
export function wrap(spans: Span[], width: number, hang = 0): Span[][] {
	const rows: Span[][] = [[]];
	const indent = Math.min(hang, width >> 1);
	let used = 0;
	let word: Span[] = [];
	let wide = 0;
	let gap: Span | null = null;
	const put = ([style, text]: Span) => {
		const row = rows[rows.length - 1];
		const last = row[row.length - 1];
		if (last?.[0] === style) last[1] += text;
		else row.push([style, text]);
	};
	const newRow = () => {
		rows.push(indent ? [["", " ".repeat(indent)]] : []);
		used = indent;
	};
	const flush = () => {
		if (!word.length) return;
		const space = gap ? gap[1].length : 0;
		if (used + space + wide <= width) {
			if (gap) put(gap);
			used += space;
		} else if (used > indent || (rows.length === 1 && used > 0)) {
			newRow();
		}
		if (wide <= width - used) {
			for (const part of word) put(part);
			used += wide;
		} else {
			for (const [style, text] of word) {
				for (const letter of letters(text)) {
					const more = columns(letter);
					if (used + more > width) newRow();
					put([style, letter]);
					used += more;
				}
			}
		}
		word = [];
		wide = 0;
		gap = null;
	};
	for (const [style, text] of spans) {
		for (const part of text.split(/( +)/)) {
			if (!part) continue;
			if (part[0] === " ") {
				flush();
				gap = [style, (gap?.[1] ?? "") + part];
			} else {
				word.push([style, part]);
				wide += columns(part);
			}
		}
	}
	flush();
	return rows;
}

/** Bold and code within a line of Markdown. What is not closed holds until the line's end, so a row that is out stays right. */
function inline(line: string, base: Style): Span[] {
	const spans: Span[] = [];
	let bold = false;
	let code = false;
	let from = 0;
	const upTo = (at: number) => {
		if (at > from) spans.push([code ? "code" : bold ? "strong" : base, line.slice(from, at)]);
	};
	for (const mark of line.matchAll(/`|\*\*/g)) {
		const { index } = mark;
		if (mark[0] === "`") {
			upTo(index);
			code = !code;
		} else {
			const opens = /\S/.test(line[index + 2] ?? "") && !/[\p{L}\p{N}/]/u.test(line[index - 1] ?? "");
			if (code || (bold ? !/\S/.test(line[index - 1] ?? "") : !opens)) continue;
			upTo(index);
			bold = !bold;
		}
		from = index + mark[0].length;
	}
	upTo(line.length);
	return spans;
}

/** The model's Markdown while it comes: gives each row once, as soon as it can't change any more. */
export class Prose {
	#line = "";
	#given = 0;
	#width = 0;
	#fence = "";
	/** Empty rows are given only before another one: none stands at the end of a text. */
	#empty = 0;
	#begun = false;
	/** The row that still grows. */
	open: Span[] = [];

	add(text: string, width: number): string[] {
		const lines = (this.#line + clean(text)).split("\n");
		const out: string[] = [];
		for (const [at, line] of lines.entries()) {
			// A line keeps the width it began with: its first rows are out already.
			if (at > 0 || !this.#given) this.#width = width;
			this.#line = line;
			out.push(...this.#rows(at < lines.length - 1));
		}
		return out;
	}

	end(): string[] {
		const out = this.#line ? this.#rows(true) : [];
		this.#line = this.#fence = "";
		this.#empty = 0;
		this.#begun = false;
		return out;
	}

	#rows(whole: boolean): string[] {
		const fence = /^\s*(```|~~~)/.exec(this.#line)?.[1] ?? "";
		let rows: Span[][];
		if (this.#fence || fence || this.#line[0] === "|") {
			rows = [[[fence ? "quiet" : this.#fence ? "code" : "", this.#line]]];
			if (whole && fence && (!this.#fence || this.#fence === fence)) this.#fence = this.#fence ? "" : fence;
		} else {
			const line = whole ? this.#line : this.#line.replace(/\*+$/, "");
			const head = /^#{1,6} +/.exec(line)?.[0].length ?? 0;
			const hang = /^\s*(?:[-*+•>]|\d+[.)]) +/.exec(line)?.[0].length ?? 0;
			rows = wrap(inline(line.slice(head), head ? "strong" : ""), this.#width, hang);
		}
		const done = rows.slice(this.#given, whole ? undefined : -1).map(paintAll);
		this.#given = whole ? 0 : Math.max(this.#given, rows.length - 1);
		this.open = whole ? [] : rows[rows.length - 1];
		return done.flatMap((row) => {
			if (!row.trim()) return this.#empty++, [];
			const before = this.#begun ? Array<string>(this.#empty).fill("") : [];
			this.#empty = 0;
			this.#begun = true;
			return [...before, row];
		});
	}
}
