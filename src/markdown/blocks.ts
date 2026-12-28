/** Markdown in blocks: paragraphs, headings, lists, tables, quotes, code. A text that grows costs only its last block. */

import { directionOf, type Inline, parseInline } from "./inline";

export interface Item {
	/** For one with a box: is it ticked? */
	ticked?: boolean;
	blocks: Block[];
}
export type Align = "left" | "center" | "right" | undefined;
export type Direction = "rtl" | "ltr" | undefined;
export type Block =
	| { type: "paragraph"; inside: Inline[]; dir: Direction }
	| { type: "heading"; level: number; inside: Inline[]; dir: Direction }
	| { type: "code"; language: string; text: string }
	| { type: "quote"; blocks: Block[]; dir: Direction }
	| { type: "list"; start?: number; items: Item[]; dir: Direction }
	| { type: "table"; align: Align[]; head: Inline[][]; rows: Inline[][][]; dir: Direction }
	| { type: "rule" };

// No two parts of one of these can take the same letters in turn: a long line that nearly fits would freeze the page.
const FENCE = /^ {0,3}(`{3,}|~{3,}(?!~))([^`]*)$/;
const HEADING = /^ {0,3}(#{1,6})(?:\s(.*))?$/;
const RULE = /^ {0,3}([-*_])(?:\s*\1){2,}\s*$/;
const QUOTE = /^ {0,3}> ?/;
const ITEM = /^( *)([-*+]|(\d{1,9})[.)])(?:( +)(.*)|$)/;
const LINE = /^ {0,3}\|?\s*:?-+:?\s*(\|\s*:?-+:?\s*)*(\|\s*)?$/;
/** Deeper than this nobody can read it, and a message made to break us can't. */
const DEEP = 12;

const blank = (line: string | undefined) => line === undefined || !line.trim();
const indentOf = (line: string) => line.length - line.trimStart().length;

/** The cells of a row; a `|` in code or after a `\` belongs to its cell. */
function cellsOf(line: string): string[] {
	const cells = line
		.trim()
		.replace(/^\|/, "")
		.match(/(?:\\.|`[^`]*`|[^|])*(?:\||$)/g) ?? [""];
	return cells
		.filter((cell, at) => cell || at < cells.length - 1)
		.map((cell) => cell.replace(/(?<!\\)\|$/, "").replace(/\\\|/g, "|").trim());
}

const isTable = (line: string, next: string | undefined) =>
	next !== undefined && line.includes("|") && LINE.test(next) && next.includes("-") && cellsOf(next).length === cellsOf(line).length;

/** Does this line begin something of its own right under a paragraph? */
function interrupts(line: string): boolean {
	const item = ITEM.exec(line);
	return (
		FENCE.test(line) ||
		HEADING.test(line) ||
		RULE.test(line) ||
		QUOTE.test(line) ||
		Boolean(item && item[1].length < 4 && item[5] && (item[3] === undefined || item[3] === "1"))
	);
}

/** One block from line `at` on, and the line after it. */
function parseBlock(lines: string[], at: number, open: boolean, depth: number): [Block, number] {
	const line = lines[at];
	const isOpen = (end: number) => open && end >= lines.length;
	const fence = FENCE.exec(line);
	if (fence) {
		const [, ticks, language] = fence;
		const indent = indentOf(line);
		const ends = new RegExp(`^ {0,3}${ticks[0]}{${ticks.length},}\\s*$`);
		let end = at + 1;
		while (end < lines.length && !ends.test(lines[end])) {
			end++;
		}
		const inside = lines.slice(at + 1, end).map((each) => each.slice(Math.min(indent, indentOf(each))));
		// The first ticks of the end, while it is coming in.
		if (isOpen(end) && /^ {0,3}(`{1,2}|~{1,2})$/.test(inside.at(-1) ?? "")) {
			inside.pop();
		}
		return [{ type: "code", language: language.trim().split(/[\s,{]/)[0].toLowerCase(), text: inside.join("\n") }, end + 1];
	}
	const heading = HEADING.exec(line);
	if (heading) {
		// The signs at its end belong to it, and are not shown: "## Title ##".
		const words = (heading[2] ?? "").trim();
		let end = words.length;
		while (words[end - 1] === "#") {
			end--;
		}
		const inside = parseInline(end === 0 || /\s/.test(words[end - 1]) ? words.slice(0, end).trim() : words, isOpen(at + 1));
		return [{ type: "heading", level: heading[1].length, inside, dir: directionOf(inside) }, at + 1];
	}
	if (RULE.test(line)) {
		return [{ type: "rule" }, at + 1];
	}
	if (QUOTE.test(line) && depth < DEEP) {
		let end = at;
		const inside: string[] = [];
		while (end < lines.length && (QUOTE.test(lines[end]) || !(blank(lines[end]) || blank(inside.at(-1)) || interrupts(lines[end])))) {
			inside.push(lines[end++].replace(QUOTE, ""));
		}
		return [{ type: "quote", blocks: parseLines(inside, isOpen(end), depth + 1), dir: directionOf(inside.join(" ")) }, end];
	}
	if (ITEM.test(line) && depth < DEEP) {
		return parseList(lines, at, open, depth);
	}
	if (isTable(line, lines[at + 1])) {
		const align = cellsOf(lines[at + 1]).map((cell): Align => {
			const [left, right] = [cell.startsWith(":"), cell.endsWith(":")];
			return left && right ? "center" : right ? "right" : left ? "left" : undefined;
		});
		const row = (text: string, last = false) => {
			const cells = cellsOf(text);
			return align.map((_, index) => parseInline(cells[index] ?? "", last));
		};
		let end = at + 2;
		const rows: Inline[][][] = [];
		while (end < lines.length && !blank(lines[end]) && !interrupts(lines[end])) {
			rows.push(row(lines[end++], isOpen(end)));
		}
		return [{ type: "table", align, head: row(line), rows, dir: directionOf(line) }, end];
	}
	let end = at + 1;
	while (end < lines.length && !blank(lines[end]) && !interrupts(lines[end]) && !isTable(lines[end], lines[end + 1])) {
		end++;
	}
	// After an end of a line that counts, code that somebody pasted without a fence keeps its steps.
	const text = lines.slice(at, end).map((each) => (each.endsWith("  ") ? each : each.trimStart()));
	// The head of a table comes before the line that makes it one.
	const first = text[0].trim();
	if (isOpen(end) && text.length <= 2 && /^\|.*\|/.test(first) && /^[\s|:-]*$/.test(text[1] ?? "")) {
		return [{ type: "table", align: [], head: cellsOf(first).map((cell) => parseInline(cell, true)), rows: [], dir: directionOf(first) }, end];
	}
	const inside = parseInline(isOpen(end) && /^`{1,2}$/.test(first) ? "" : text.join("\n").trimEnd(), isOpen(end));
	return [{ type: "paragraph", inside, dir: directionOf(inside) }, end];
}

function parseList(lines: string[], at: number, open: boolean, depth: number): [Block, number] {
	const first = ITEM.exec(lines[at]) as RegExpExecArray;
	const sort = (item: RegExpExecArray) => (item[3] === undefined ? item[2] : item[2].at(-1));
	const items: Item[] = [];
	const indent = first[1].length;
	let end = at;
	while (end < lines.length) {
		const item = ITEM.exec(lines[end]);
		if (!item || sort(item) !== sort(first) || item[1].length > indent + 1 || RULE.test(lines[end])) {
			break;
		}
		const own = item[1].length + item[2].length + Math.min(4, item[4]?.length ?? 1);
		const inside = [item[5] ?? ""];
		end++;
		while (end < lines.length) {
			const line = lines[end];
			const deep = indentOf(line);
			// Models indent by two what belongs to "1. ", where the rule asks for three.
			const belongs = deep >= Math.min(own, item[1].length + 2);
			if (blank(line)) {
				let to = end + 1;
				while (to < lines.length && blank(lines[to])) {
					to++;
				}
				const next = lines[to];
				if (next === undefined || !(indentOf(next) >= Math.min(own, item[1].length + 2) || ITEM.test(next))) {
					break;
				}
				inside.push(...Array<string>(to - end).fill(""));
				end = to;
				continue;
			} else if (!belongs && (blank(lines[end - 1]) || interrupts(line) || ITEM.test(line))) {
				break;
			}
			inside.push(line.slice(Math.min(deep, own)));
			end++;
		}
		const tick = /^\[([ xX])\](?:\s+|$)/.exec(inside[0]);
		if (tick) {
			inside[0] = inside[0].slice(tick[0].length);
		}
		items.push({ ticked: tick ? tick[1] !== " " : undefined, blocks: parseLines(inside, open && end >= lines.length, depth + 1) });
	}
	const words = lines.slice(at, end).join(" ").replace(/`[^`]*`/g, " ").replace(/\[[ xX]\]/g, " ");
	return [{ type: "list", start: first[3] === undefined ? undefined : Number(first[3]), items, dir: directionOf(words) }, end];
}

function parseLines(lines: string[], open: boolean, depth: number, ranges?: [start: number, end: number][]): Block[] {
	const blocks: Block[] = [];
	let at = 0;
	while (at < lines.length) {
		if (blank(lines[at])) {
			at++;
		} else {
			const [block, end] = parseBlock(lines, at, open, depth);
			blocks.push(block);
			ranges?.push([at, end]);
			at = end;
		}
	}
	return blocks;
}

const linesOf = (text: string) => text.split(/\r?\n/).map((line) => line.replace(/^[ \t]+/, (space) => space.replace(/\t/g, "    ")));

export const parse = (text: string, open = false): Block[] => parseLines(linesOf(text), open, 0);

/** Reads a text that grows. Blocks that are finished stay the same objects, so nothing draws them again. */
export class Reader {
	private text = "";
	private open = false;
	private blocks: Block[] = [];
	/** Where in the text the last block begins that could still change, and how many are before it. */
	private from = 0;
	private kept = 0;
	/** What the blocks from there on were read from. */
	private sources: string[] = [];

	read(text: string, open: boolean): Block[] {
		if (text === this.text && open === this.open) {
			return this.blocks;
		}
		if (!text.startsWith(this.text)) {
			this.from = 0;
			this.kept = 0;
			this.sources = [];
		}
		const rest = text.slice(this.from);
		const lines = linesOf(rest);
		const ranges: [number, number][] = [];
		const read = parseLines(lines, open, 0, ranges);
		const sources = ranges.map(([start, end]) => lines.slice(start, end).join("\n"));
		// One that has others after it, then and now, and the same words, is the same.
		for (let index = 0; index < Math.min(read.length, this.sources.length) - 1; index++) {
			if (sources[index] === this.sources[index]) {
				read[index] = this.blocks[this.kept + index];
			}
		}
		this.blocks = [...this.blocks.slice(0, this.kept), ...read];
		this.text = text;
		this.open = open;
		// A block whose first line is not whole yet may still turn out to be part of the one before it.
		let last = ranges.length - 1;
		if (last > 0 && ranges[last][0] === lines.length - 1) {
			last--;
		}
		this.sources = sources.slice(Math.max(0, last));
		if (last > 0) {
			let at = 0;
			for (let line = 0; line < ranges[last][0]; line++) {
				at = rest.indexOf("\n", at) + 1;
			}
			this.from += at;
			this.kept += last;
		}
		return this.blocks;
	}
}
