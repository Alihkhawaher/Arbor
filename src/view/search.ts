/**
 * Finds what was meant from what was typed: the words in any order, their letters with others between them ("op46" for
 * "claude-opus-4-6"), and a slip of the finger in a longer word. The best come first, equal ones in the order given.
 */

/** From and to, both included. */
export type Range = [from: number, to: number];

export interface Found<T> {
	item: T;
	score: number;
	matches: { key?: string; value: string; indices: Range[] }[];
}

const starts = (text: string, at: number) =>
	at === 0 || !/[\p{L}\p{N}]/u.test(text[at - 1]) || (/\d/.test(text[at]) && !/\d/.test(text[at - 1]));

/** What a place further back costs, in a long text no more than in a short one: a longer name is no better find. */
const later = (at: number) => at / (at + 20) / 2;

/** The word as it stands: best at the start of a word of the text. */
function whole(text: string, word: string): { score: number; ranges: Range[] } | null {
	let first = -1;
	for (let at = text.indexOf(word); at >= 0; at = text.indexOf(word, at + 1)) {
		if (starts(text, at)) {
			return {
				score: 4 - later(at),
				ranges: [[at, at + word.length - 1]],
			};
		}
		if (first < 0) {
			first = at;
		}
	}
	return first < 0
		? null
		: {
				score: 3 - later(first),
				ranges: [[first, first + word.length - 1]],
			};
}

/** Its letters in order: each goes on from the one before, or starts a word. */
function letters(text: string, word: string): { score: number; ranges: Range[] } | null {
	const failed = new Set<number>();
	const from = (at: number, letter: number, before: number): number[] | null => {
		if (letter === word.length) {
			return [];
		}
		if (failed.has(at * 64 + letter)) {
			return null;
		}
		for (let next = text.indexOf(word[letter], at); next >= 0; next = text.indexOf(word[letter], next + 1)) {
			if (next === before + 1 || starts(text, next)) {
				const rest = from(next + 1, letter + 1, next);
				if (rest) {
					return [next, ...rest];
				}
			}
		}
		failed.add(at * 64 + letter);
		return null;
	};
	// For names and paths; in a long text any few letters are found somewhere.
	if (word.length < 2 || word.length > 40 || text.length > 300) {
		return null;
	}
	const places = from(0, 0, -2);
	if (!places) {
		return null;
	}
	const ranges: Range[] = [];
	for (const place of places) {
		const last = ranges.at(-1);
		if (last && last[1] === place - 1) {
			last[1] = place;
		} else {
			ranges.push([place, place]);
		}
	}
	return { score: 2 + 1 / (ranges.length + 1), ranges };
}

/** With a letter wrong, missing, too many or two swapped: one in 4 letters or more, two in 8 or more. */
function nearly(text: string, word: string): { score: number; ranges: Range[] } | null {
	const allowed = word.length >= 8 ? 2 : word.length >= 4 ? 1 : 0;
	if (allowed === 0 || word.length > 40) {
		return null;
	}
	// A row for each place in the text: how many mistakes when the word so far ends there, and where it began.
	let twice: [number, number][] = [];
	let last: [number, number][] = Array.from({ length: word.length + 1 }, (_, row) => [row, 0]);
	let best: { mistakes: number; range: Range } | undefined;
	for (let at = 1; at <= text.length; at++) {
		const now: [number, number][] = [[0, at]];
		for (let row = 1; row <= word.length; row++) {
			const options: [number, number][] = [
				[last[row - 1][0] + (text[at - 1] === word[row - 1] ? 0 : 1), last[row - 1][1]],
				[last[row][0] + 1, last[row][1]],
				[now[row - 1][0] + 1, now[row - 1][1]],
			];
			if (row > 1 && at > 1 && text[at - 1] === word[row - 2] && text[at - 2] === word[row - 1]) {
				options.push([twice[row - 2][0] + 1, twice[row - 2][1]]);
			}
			now.push(options.reduce((a, b) => (b[0] < a[0] ? b : a)));
		}
		const [mistakes, begun] = now[word.length];
		if (mistakes <= allowed && begun < at && starts(text, begun) && (!best || mistakes < best.mistakes)) {
			best = { mistakes, range: [begun, at - 1] };
		}
		twice = last;
		last = now;
	}
	return best ? { score: 1 - best.mistakes / 4, ranges: [best.range] } : null;
}

function join(ranges: Range[]): Range[] {
	const joined: Range[] = [];
	for (const [from, to] of [...ranges].sort((a, b) => a[0] - b[0])) {
		const last = joined.at(-1);
		if (last && from <= last[1] + 1) {
			last[1] = Math.max(last[1], to);
		} else {
			joined.push([from, to]);
		}
	}
	return joined;
}

/** Searches `items`: in their `keys`, or in themselves when they are texts, or in what `textOf` gives. */
export class Finder<T> {
	private readonly texts: { key?: string; value: string; low: string }[][];

	constructor(
		private readonly items: readonly T[],
		of?: string[] | ((item: T) => string),
	) {
		this.texts = items.map((item) =>
			(Array.isArray(of) ? of.map((key) => [key, (item as any)[key]]) : [[undefined, of ? of(item) : item]])
				.filter(([, value]) => typeof value === "string")
				.map(([key, value]) => ({ key, value, low: value.toLowerCase() })),
		);
	}

	search(typed: string): Found<T>[] {
		const words = typed.toLowerCase().split(/\s+/).filter(Boolean);
		if (words.length === 0) {
			return [];
		}
		const found: Found<T>[] = [];
		for (let index = 0; index < this.items.length; index++) {
			const texts = this.texts[index];
			const ranges = texts.map((): Range[] => []);
			let score = 0;
			const all = words.every((word) => {
				let best: { at: number; score: number; ranges: Range[] } | undefined;
				for (const way of [whole, letters, nearly]) {
					for (let at = 0; at < texts.length; at++) {
						const hit = way(texts[at].low, word);
						if (hit && (!best || hit.score > best.score)) {
							best = { ...hit, at };
						}
					}
					if (best) {
						score += best.score;
						ranges[best.at].push(...best.ranges);
						return true;
					}
				}
				return false;
			});
			if (all) {
				const length = texts.reduce((sum, { value }) => sum + value.length, 0);
				found.push({
					item: this.items[index],
					// Of two that fit as well, the shorter one: less of it was left untyped.
					score: score / words.length + typed.length / (length + typed.length) / 4,
					matches: texts
						.map(({ key, value }, at) => ({
							key,
							value,
							indices: join(ranges[at]),
						}))
						.filter(({ indices }) => indices.length > 0),
				});
			}
		}
		return found.sort((a, b) => b.score - a.score);
	}
}

const SIGNS: Record<string, string> = {
	"&": "&amp;",
	"<": "&lt;",
	">": "&gt;",
	'"': "&quot;",
};
const escape = (text: string) => text.replace(/[&<>"]/g, (sign) => SIGNS[sign]);

/** The items found, each text with what was found in it marked, as HTML. */
export function marked<T>(found: Found<T>[], className: string): T[] {
	return found.map(({ item, matches }) => {
		const copy: any = { ...item };
		for (const { key, value, indices } of matches) {
			if (key) {
				let html = "";
				let at = 0;
				for (const [from, to] of indices) {
					html += `${escape(value.slice(at, from))}<span class="${className}">${escape(value.slice(from, to + 1))}</span>`;
					at = to + 1;
				}
				copy[key] = html + escape(value.slice(at));
			}
		}
		return copy;
	});
}
