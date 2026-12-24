/**
 * Takes a line of Bash apart into plain commands, one a line, for the reader of `reading.ts`: what stands in `if`, `for`, `[ ]`, `<( )`,
 * `"$( )"`, `find -exec`. It only leaves out what does nothing by itself, and gives up at each sign that isn't known here. Whether the
 * commands only read is for the reader to say.
 */

import { readLine, SHOWS, STRANGE, Unknown, type Disk, type Known } from "./reading";

/** `bare`: it stood without quotes, so a pattern in it stands for files. `lost`: a part of its text isn't known. */
interface Word { head: string; text: string; bare: boolean; lost?: boolean }
/** What a word may have of a variable whose value isn't known, or of a command: nothing, that alone, or all as nothing but a text to show. */
type Loose = "no" | "unknown" | "all";

const MOST = 300; // Commands: more than that come only of loops in loops.
const DEEPEST = 20;
const BARE = /^(?:[\w\-./:=+^%~@#*?[\],]|[^\0-\x7F])+$/;
const PLAIN = /^[\w./-]+$/;
const STARS = /[*?[]/;
/** Names that no program and no shell goes by. `for PATH in .` says which `grep` runs. */
const FREE = /^(?:[a-z]\d?|files?|dirs?|names?|items?|lines?|words?|pkg|ext|part|each|count|total|num|res|result|found|first|last)$/;
const ENDS = /(?=[ \t\n;)]|\|(?!&)|&&|$)/y;
const NOWHERE = /(?:2>&1|[2&]?>[ \t]*\/dev\/null)(?=[ \t\n;|&)]|$)/y;
const FILTERS = /^-(?:i?name|i?path|wholename|i?regex)$/;

const word = (text: string, bare = true): Word => ({ head: "", text, bare });
const whole = ({ head, text }: Word) => head + text;

class Unfold {
	private readonly out: string[] = [];
	private at = 0;
	private seen = 0; // Commands, also those that say nothing.
	private depth = 0; // Within something, a `cd` is none that surely happens.
	private readonly values = new Map<string, Word | null>(); // Null: not known here.
	private isFed = false; // The command has a `<`: without that file it doesn't run.
	private last: Word[] = []; // The command before.

	constructor(private readonly text: string) {}

	all(): string {
		this.list([""]);
		return this.out.join("\n") || "true";
	}

	private fail(): never {
		throw new Unknown(`the sign ${JSON.stringify(this.text[this.at] ?? "at the end")} here`);
	}

	private eat(pattern: RegExp): RegExpExecArray | null {
		pattern.lastIndex = this.at;
		const found = pattern.exec(this.text);
		if (found) this.at += found[0].length;
		return found;
	}

	private space = () => this.eat(/(?:[ \t]|\\\n)*(?:(?<![^ \t\n;|&(])#[^\n]*)?/y);

	private say(words: Word[]): void {
		if (this.out.length >= MOST || words.some(({ lost, bare }) => lost && bare)) this.fail();
		this.out.push(words.map(({ head, text, bare }) => {
			if (bare) return BARE.test(head + text) ? head + text : this.fail();
			if (!text) return head ? `${head}""` : '"."'; // The reader knows no empty word: this one is as harmless.
			return head + (!text.includes("'") ? `'${text}'` : /["$`\\]/.test(text) ? this.fail() : `"${text}"`);
		}).join(" "));
	}

	/** Commands up to one of these words, which is the answer. */
	private list(ends: string[]): string {
		for (let before = ";"; ; ) {
			while (this.space() && this.eat(/\n/y));
			const end = this.at >= this.text.length ? "" : this.eat(/\)|(?:then|elif|else|fi|do|done|\})(?=[ \t\n;|&)]|$)/y)?.[0];
			if (end !== undefined) return ends.includes(end) && !/[&|]/.test(before) ? end : this.fail();
			if (!before) this.fail();
			this.statement(before);
			while (this.space() && this.eat(NOWHERE));
			before = this.eat(/\n|;|&&|\|\||\|(?!&)/y)?.[0] ?? "";
		}
	}

	private within(...ends: string[]): string {
		if (++this.depth > DEEPEST) this.fail();
		const end = this.list(ends);
		this.depth--;
		this.last = [];
		return end;
	}

	private statement(before: string): void {
		if (++this.seen > 5 * MOST) this.fail();
		const key = this.eat(/\((?!\()|(?:if|for|!|\{|\[\[?|test)(?=[ \t\n])/y)?.[0];
		if (!key) return this.command(before);
		if (key === "!") {
			this.space();
			return this.statement(before === "|" ? ";" : before);
		}
		if (key === "(") this.within(")");
		else if (key === "{") this.within("}");
		else if (key === "for") this.loop();
		else if (key === "if") {
			for (let end = "elif"; end !== "fi"; ) {
				if (end === "elif") this.within("then");
				end = end === "elif" ? this.within("elif", "else", "fi") : this.within("fi");
			}
		} else this.test(key);
		this.last = [];
	}

	/** `for f in a b; do …; done`: what is in it once for each word, and for a pattern once with that in the place of `"$f"`. */
	private loop(): void {
		this.space();
		const name = this.eat(/([a-z]\w*)[ \t]+in(?=[ \t])/y)?.[1] ?? "";
		if (!FREE.test(name)) this.fail();
		const words = this.words(() => "no");
		if (!words.length || !this.eat(/[;\n]/y)) this.fail();
		while (this.space() && this.eat(/\n/y));
		if (!this.eat(/do(?=[ \t\n])/y)) this.fail();
		const start = this.at;
		for (const value of words) {
			this.at = start;
			// The names that it finds are looked at, whatever becomes of them.
			if (value.bare && STARS.test(value.text)) this.say([word("echo"), value]);
			this.values.set(name, value);
			this.within("done");
		}
		this.values.set(name, null);
	}

	/** `[ -f a ]`, `[ "$x" = b ]`. Not `-v`, nor sums in `[[ ]]`: these run what stands in a text. */
	private test(key: string): void {
		const close = { "[": /\](?=[ \t\n;|&)]|$)/y, "[[": /\]\](?=[ \t\n;|&)]|$)/y, test: null }[key];
		const words = this.words(() => "unknown", close);
		if (words[0]?.bare && words[0].text === "!") words.shift();
		const [first, second] = words;
		if (words.length === 2 && first.bare && /^-[fdesrwxhL]$/.test(first.text)) this.say([word("cat"), second.lost ? this.fail() : second]);
		else if (!(words.length === 1 || (words.length === 2 && first.bare && /^-[nz]$/.test(first.text))
			|| (words.length === 3 && second.bare && (key === "[[" ? /^[!=]?=$/ : /^(?:[!=]?=|-(?:eq|ne|gt|ge|lt|le))$/).test(second.text)))) this.fail();
	}

	/** The words up to the end of a command, or to this sign. `loose` says how the next one may be, by those before it. */
	private words(loose: (words: Word[]) => Loose, close?: RegExp | null): Word[] {
		const words: Word[] = [];
		for (;;) {
			this.space();
			if (close && this.eat(close)) return words;
			ENDS.lastIndex = this.at;
			if (ENDS.test(this.text)) return close ? this.fail() : words;
			if (close === undefined && this.eat(NOWHERE)) continue;
			if (close === undefined && this.eat(/<\(/y)) {
				this.within(")");
				words.push(word(".")); // A file that nobody else has: any that may be read is as good.
			} else if (close === undefined && this.eat(/<(?![<&>(])/y)) {
				this.space();
				this.isFed = true;
				this.say([word("cat"), ...this.word("no")]);
			} else words.push(...this.word(loose(words)));
			ENDS.lastIndex = this.at;
			if (!ENDS.test(this.text)) this.fail();
		}
	}

	private command(before: string): void {
		const own = this.eat(/([a-z]\w*)=(?="?\$\((?!\())/y)?.[1];
		if (own) {
			if (!FREE.test(own)) this.fail();
			const isQuoted = this.eat(/"/y);
			this.eat(/\$\(/y);
			this.within(")");
			if (isQuoted && !this.eat(/"/y)) this.fail();
			this.values.set(own, null);
			ENDS.lastIndex = this.at;
			if (!ENDS.test(this.text)) this.fail();
			this.last = [];
			return;
		}
		this.isFed = false;
		// `printf "$x"` may set a variable (`-v`), its other words are only shown.
		const words = this.words((words) => (words[0]?.bare && (words[0].text === "echo" || (words[0].text === "printf" && words.length > 1)) ? "all" : "no"));
		if (!words.length) this.fail();
		if (words.length > 1 && words[0].text === "time") words.shift();
		if (words.length > 2 && words[0].text === "timeout" && /^\d+[sm]?$/.test(words[1].text)) {
			words.splice(0, 2);
			if (/^(?:cd|set)$/.test(words[0].text)) this.fail(); // A program of its own: the shell stays as it is.
		}
		const [name, ...rest] = words.map(whole);
		const last = this.last;
		this.last = words;
		if (name === "cd") this.goes(words, before);
		else if (/^(?:break|continue|exit)$/.test(name) && rest.every((one) => /^\d+$/.test(one))) return;
		else if (name === "set" && /^-(?:[eux]+|[eux]*o pipefail)$/.test(rest.join(" "))) return;
		// Whatever it shows, `---` too. Only a pattern finds something.
		else if (name === "echo") this.say(words.map((one, at) => (at && !(one.bare && STARS.test(one.text)) ? word("x") : one)));
		else if (name === "find" && rest.includes("-exec")) this.starts(words);
		else if (name === "xargs") this.takes(words, before === "|" ? last : []);
		else this.say(words);
	}

	private goes(words: Word[], before: string): void {
		const rest = this.text.slice(this.at);
		if (this.depth || this.isFed || /^[ \t]*\|/.test(rest)) this.fail();
		// `cd a && ls && cd .. && ls`: where it isn't reached, nor is what follows it.
		if (/^[;\n]$/.test(before) || (before === "&&" && !/[;\n]|\|\|/.test(rest.trimEnd()))) this.say(words);
		else this.fail();
	}

	/** What stands for the files that `find` finds, when these are files for sure and no links: their names begin with the folder's, so none is
	 * an option. */
	private found(words: Word[]): Word[] {
		const end = words.findIndex((one, at) => at > 0 && /^[-!]/.test(whole(one)));
		const folders = words.slice(1, Math.max(end, 1));
		let isFile = false;
		for (let at = end; at < words.length; at++) {
			const [test, next, value] = words.slice(at, at + 3).map(whole);
			if (test === "-type" && next === "f") isFile = true;
			else if (/^(?:-not|!)$/.test(test) && FILTERS.test(next) && value !== undefined) at++;
			else if (!(FILTERS.test(test) || /^-(?:size|[ma](?:time|min)|m(?:ax|in)depth|newer)$/.test(test)) || next === undefined) this.fail();
			at++;
		}
		if (end < 0 || !isFile || !folders.length || folders.some((one) => !one.bare || STARS.test(one.text))) this.fail();
		return folders.map(({ text }) => word(`${text.replace(/\/+$/, "")}/*`));
	}

	/** `find . -type f -exec grep x {} +`. */
	private starts(words: Word[]): void {
		const at = words.findIndex((one) => whole(one) === "-exec");
		const [end, own] = [words.at(-1) as Word, words.slice(at + 1, -1)];
		const files = own.findIndex(({ text }) => text === "{}");
		if (!own.length || !(end.text === ";" && !end.bare) && !(end.text === "+" && files === own.length - 1)) this.fail();
		// `find` puts the name also into a word, and may do more after the first command.
		if (own.some((one, n) => n !== files && /^[;+]$|\{\}/.test(whole(one)))) this.fail();
		const found = this.found(words.slice(0, at));
		this.say(words.slice(0, at).map((one) => (one.text === "!" ? word("-not") : one)));
		this.say(own.flatMap((one, n) => (n === files ? found : [one])));
	}

	/** `find . -type f -print0 | xargs -0 grep x`. Without the two zeros a name with a space in it is two. */
	private takes(words: Word[], from: Word[]): void {
		if (from[0]?.text !== "find" || from.at(-1)?.text !== "-print0") this.fail();
		let [at, isWhole] = [1, false];
		for (; words[at]?.text.startsWith("-"); at++) {
			const { text } = words[at];
			if (/^(?:-0|--null)$/.test(text)) isWhole = true;
			else if (/^-[nP]$/.test(text) && /^\d+$/.test(words[at + 1]?.text ?? "")) at++;
			else if (!/^-(?:r|[nP]\d+)$/.test(text)) this.fail();
		}
		if (!isWhole || at >= words.length) this.fail();
		this.say([...words.slice(at), ...this.found(from.slice(0, -1))]);
	}

	/** One word; several where it has `{a,b}`. */
	private word(loose: Loose): Word[] {
		const sign = this.eat(/\\;|\{\}|!=?(?=[ \t])/y)?.[0];
		if (sign) return [word(sign.replace("\\", ""), sign !== "\\;")];
		if (/['"]/.test(this.text[this.at])) return [this.inQuotes(loose)];
		const made = { text: "", lost: false };
		for (;;) {
			const plain = this.eat(/(?:[\w\-./:=+^%~@#*?[\],]|[^\0-\x7F])+|\{[\w.\-*+@/]*(?:,[\w.\-*+@/]*)+\}/y)?.[0];
			if (plain) made.text += plain;
			else if (this.text[this.at] === "$") this.dollar(made, loose, false);
			else break;
		}
		if (!made.text) this.fail();
		if (made.lost) return STARS.test(made.text) || made.text.includes("{") ? this.fail() : [{ ...word(made.text, false), lost: true }];
		if (/^--[A-Za-z][A-Za-z-]*=$/.test(made.text) && /['"]/.test(this.text[this.at])) return [{ ...this.inQuotes(loose), head: made.text }];
		const all = [made.text];
		for (let n = 0; n < all.length; ) {
			const [, before, inner, after] = /^([^{]*)\{([^}]*)\}(.*)$/.exec(all[n]) ?? [];
			if (inner === undefined) n++;
			else all.splice(n, 1, ...inner.split(",").map((one) => before + one + after));
			if (all.length > MOST) this.fail();
		}
		return all.filter(Boolean).map((text) => word(text));
	}

	private inQuotes(loose: Loose): Word {
		const single = this.eat(/'([^'\n]*)'/y);
		if (single) return word(single[1], false);
		if (!this.eat(/"/y)) this.fail();
		const made = { text: "", lost: false, stars: false, own: "" };
		while (!this.eat(/"/y)) {
			const plain = this.eat(/[^"\\$`\n]+|\\(?=[^"\\$`\n])/y)?.[0] ?? this.eat(/\\(["\\$`])/y)?.[1] ?? this.eat(/\$(?=["|) ])/y)?.[0];
			if (plain === undefined) this.dollar(made, loose, true);
			else [made.text, made.own] = [made.text + plain, made.own + plain];
		}
		// `"src/$f"` for each `f` that fits a pattern is `src/` and the pattern.
		if (made.stars && !/^[\w\-./:=+,@%]*$/.test(made.own)) this.fail();
		return { ...word(made.text, made.stars), lost: made.lost };
	}

	/** A variable of the line, or a command whose result is only shown. */
	private dollar(made: { text: string; lost: boolean; stars?: boolean }, loose: Loose, isQuoted: boolean): void {
		const name = this.eat(/\$(?:([a-z]\w*)|\{([a-z]\w*)\})/y)?.slice(1).find(Boolean);
		const value = name ? this.values.get(name) : null;
		if (name && value === undefined) this.fail();
		if (value && !isQuoted && !PLAIN.test(value.text)) this.fail(); // It may be several words, or a pattern.
		if (value && (loose !== "all" || !isQuoted)) {
			if (value.head || (made.text && value.text.startsWith("~"))) this.fail();
			made.text += value.text;
			made.stars ||= value.bare && STARS.test(value.text);
			return;
		}
		const isShown = !name && loose === "all" && this.eat(new RegExp(SHOWS.bash.all.source, "y"));
		if (!isShown && (!isQuoted || loose === "no")) this.fail();
		if (!isShown && !name) {
			if (!this.eat(/\$\((?!\()/y)) this.fail();
			this.within(")");
		}
		made.text += "x";
		made.lost = true;
	}
}

/** What a line of Bash with more than plain commands does, when all of these only read. Else it fails with an `Unknown`. */
export function readUnfolded(line: string, root: string, disk: Disk): Known {
	if (line.length > 20_000 || STRANGE.test(line.replaceAll("\r\n", "\n"))) throw new Unknown("this line");
	const known = readLine(new Unfold(line.replaceAll("\r\n", "\n")).all(), "bash", root, disk);
	if (known.does !== "reads") throw new Unknown("a build or a test in such a line");
	return known;
}
