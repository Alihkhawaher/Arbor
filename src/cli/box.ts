/** The box a message is written in: its text, the cursor, and how it looks on so many columns. */

import type { Key } from "./keys";
import { clean, columns, letters, paint } from "./text";

const WORD_BEFORE = /[\p{L}\p{N}\p{M}_]+[^\p{L}\p{N}\p{M}_]*$|[^\p{L}\p{N}\p{M}_]+$/u;
const WORD_AFTER = /^[^\p{L}\p{N}\p{M}_]*[\p{L}\p{N}\p{M}_]*/u;
/** No more rows than this: of a longer text the part around the cursor. */
const MOST_ROWS = 10;

export class Box {
	text = "";
	at = 0;
	/** Earlier messages, the oldest first, for the arrow up. */
	history: string[] = [];
	#back = 0;
	#width = 80;
	constructor(private readonly secret = false) {}

	set(text: string): void {
		this.text = text;
		this.at = text.length;
	}

	/** Empties it and gives what was in it. */
	take(): string {
		const { text } = this;
		if (text.trim() && !this.secret && this.history.at(-1) !== text) this.history.push(text);
		this.#back = 0;
		this.set("");
		return text;
	}

	/** False when the key is none of the box's. */
	key({ name, text }: Key): boolean {
		const before = this.text.slice(0, this.at);
		const after = this.text.slice(this.at);
		// The letter beside the cursor may be several characters: only the text near it is looked at.
		const left = () => letters(before.slice(-40)).at(-1)?.length ?? 0;
		const right = () => letters(after.slice(0, 40))[0]?.length ?? 0;
		const wordLeft = () => WORD_BEFORE.exec(before)?.[0].length ?? 0;
		const wordRight = () => WORD_AFTER.exec(after)?.[0].length ?? 0;
		const lineStart = () => before.length - before.lastIndexOf("\n") - 1;
		const lineEnd = () => (after.includes("\n") ? after.indexOf("\n") : after.length);
		const remove = (back: number, on: number) => {
			this.text = before.slice(0, before.length - back) + after.slice(on);
			this.at -= back;
		};
		switch (name) {
			case "text": case "paste": case "newline": {
				const typed = name === "newline" ? "\n" : name === "paste" ? clean(text) : text;
				this.text = before + (this.secret ? typed.replaceAll("\n", "") : typed) + after;
				this.at = this.text.length - after.length;
				return true;
			}
			case "back": remove(left(), 0); return true;
			case "delete": case "endOfInput": remove(0, right()); return true;
			case "backWord": remove(wordLeft(), 0); return true;
			case "deleteWord": remove(0, wordRight()); return true;
			case "toStart": remove(lineStart(), 0); return true;
			case "toEnd": remove(0, lineEnd()); return true;
			case "left": this.at -= left(); return true;
			case "right": this.at += right(); return true;
			case "wordLeft": this.at -= wordLeft(); return true;
			case "wordRight": this.at += wordRight(); return true;
			case "home": this.at -= lineStart(); return true;
			case "end": this.at += lineEnd(); return true;
			case "up": case "down": return this.#vertical(name === "up" ? -1 : 1);
			default: return false;
		}
	}

	#vertical(by: number): boolean {
		const { rows, row, column } = this.#layout();
		const to = rows[row + by];
		if (to) {
			let wide = 0;
			this.at = to.from;
			for (const letter of letters(this.text.slice(to.from, to.to))) {
				if (wide >= column) break;
				wide += columns(letter);
				this.at += letter.length;
			}
			return true;
		}
		// Past the first or the last row the earlier messages come, as long as nothing else has been typed.
		const back = this.#back - by;
		const now = this.#back ? this.history.at(-this.#back) : "";
		if (this.secret || this.text !== now || back < 0 || back > this.history.length) return false;
		this.#back = back;
		this.set(back ? this.history.at(-back)! : "");
		return true;
	}

	#layout() {
		const rows: { from: number; to: number }[] = [];
		let from = 0;
		let wide = 0;
		let at = 0;
		for (const letter of letters(this.text)) {
			const more = this.secret ? 1 : columns(letter);
			if (letter === "\n" || wide + more > this.#width) {
				rows.push({ from, to: at });
				from = letter === "\n" ? at + 1 : at;
				wide = 0;
			}
			if (letter !== "\n") wide += more;
			at += letter.length;
		}
		rows.push({ from, to: at });
		const row = rows.findLastIndex((one) => one.from <= this.at);
		const part = this.text.slice(rows[row].from, this.at);
		return { rows, row, column: this.secret ? letters(part).length : columns(part) };
	}

	/** Its rows, after a mark of two columns, and where the cursor stands. `empty` is shown while nothing is written. */
	draw(width: number, empty = ""): { rows: string[]; cursor: [row: number, column: number] } {
		this.#width = Math.max(4, width - 3);
		const { rows, row, column } = this.#layout();
		const first = Math.max(0, Math.min(row - (MOST_ROWS >> 1), rows.length - MOST_ROWS));
		const shown = rows.slice(first, first + MOST_ROWS).map(({ from, to }, at) => {
			const text = this.text.slice(from, to);
			return (at || first ? "  " : `${paint("good", "›")} `) + (this.secret ? "•".repeat(letters(text).length) : text);
		});
		if (!this.text && empty) shown[0] += paint("quiet", letters(empty).slice(0, this.#width).join(""));
		return { rows: shown, cursor: [row - first, column + 2] };
	}
}
