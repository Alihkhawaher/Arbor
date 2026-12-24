/**
 * The commands in a command line, each one of them: also those in brackets, blocks, texts and here-documents. Unlike `reading`
 * it takes any line, and says when it isn't sure. It goes through the line once, so its time grows with the length only.
 */

import type { Shell } from "./reading";

export interface Piece {
	text: string; // Without its quotes. A bracket is `()` in it, a block `{}`, a variable its name.
	open: boolean; // Something in it is only known when it runs.
	quoted: boolean; // It began with a quote.
	quote?: number; // How much of it stands before its first quote.
	listed?: boolean; // PowerShell: a comma stands before it.
	stars?: boolean; // A `*`, `?` or `[` outside of quotes is in it.
}

export interface Command {
	words: Piece[];
	writes: { name: Piece; adds: boolean }[]; // By `>` and `>>`.
	calls: string[]; // Methods it calls, in small letters: `[io.file]::delete`, `replace`.
	of?: string; // The method between whose brackets it stands.
	texts: string[]; // Here-documents it reads.
	reads: Piece[]; // Files that come to its input.
	/** Texts that come there with something filled in: `<<< "$x"`, a here-document, and PowerShell's `@"`, also among its words. */
	given: Piece[];
	fed: boolean; // It reads a file by `<`, or stands behind a pipe.
	fromInner?: boolean; // It gets what another command gives as a file: `<(...)`.
	from?: Command; // It gets what this one writes to it: `tee >(...)`.
	before: string; // The sign before it: "", ";", "|", "&&", "||", "&".
	depth: number;
	pipe: number; // The same of the sign before it: one less for the first in brackets.
	in?: Command; // It stands in this one: in its words, its texts, or in brackets that this one is around, as in `(...) < a`.
	value: boolean; // PowerShell: a value, not a command.
	sets: string; // PowerShell: the variable that gets what it gives.
}

class Unclear extends Error {}
const DEEPEST = 40; // Nobody writes more brackets within brackets to be understood.
const SPACE = /[ \t\u00A0]/;
/** After one of these a block ends the statement. */
const BLOCKS = /^(if|elseif|else|while|until|for|foreach|switch|do|try|catch|finally|trap|begin|process|end|function|filter|param|class|enum)$/i;

class Reader {
	at = 0;
	readonly commands: Command[] = [];
	private waiting: { end: string; plain: boolean; tabs: boolean; command: Command }[] = [];
	constructor(readonly text: string, readonly shell: Shell, private depth = 0) {}

	private match(pattern: RegExp): RegExpExecArray | null {
		pattern.lastIndex = this.at;
		return pattern.exec(this.text);
	}

	private until(end: string, from = this.at): string {
		const close = this.text.indexOf(end, from);
		if (close < 0) throw new Unclear();
		this.at = close + end.length;
		return this.text.slice(from, close);
	}

	/** All commands up to this sign, or to the end when it is empty. */
	code(close: string, first = ""): void {
		if (++this.depth > DEEPEST) throw new Unclear();
		const { text, shell } = this;
		const isPower = shell === "powershell";
		let inner = this.commands.length;
		const blank = (before: string, pipe = this.depth): Command => ({
			words: [], writes: [], reads: [], calls: [], texts: [], given: [], fed: before === "|", before, depth: this.depth, pipe, value: false, sets: "",
		});
		let command = blank(first, this.depth - 1);
		let called = false;
		let listed = false;
		const end = (before: string) => {
			if (command.words.length || command.writes.length || command.reads.length || command.calls.length || command.sets) {
				for (const one of this.commands.slice(inner)) one.in ??= command;
				this.commands.push(command);
			}
			command = blank(before);
			inner = this.commands.length;
			called = false;
		};
		for (;;) {
			const c = text[this.at];
			if (c === undefined) {
				if (close) throw new Unclear();
				break;
			}
			if (c === close) {
				this.at++;
				break;
			}
			const next = text[this.at + 1];
			const starts = command.words.length === 0;
			if (SPACE.test(c) || (isPower && c === ",")) {
				listed ||= c === ",";
				this.at++;
			}
			else if ((c === "\\" && shell === "bash" && next === "\n") || (c === "`" && isPower && next === "\n")
				|| (c === "^" && shell === "cmd" && next === "\n")) this.at += 2;
			else if (c === "\n" || c === "\r") {
				this.at++;
				end(";");
				if (c === "\n") this.heredocs();
			} else if (c === "#" && shell !== "cmd") this.at = (text.indexOf("\n", this.at) + 1 || text.length + 1) - 1;
			else if (isPower && c === "<" && next === "#") this.until("#>");
			else if (this.redirect(command)) continue;
			else if (c === "&" && isPower && starts && next !== "&") {
				called = true;
				this.at++;
			} else if (";|&".includes(c)) {
				const sign = c !== ";" && next === c ? c + c : c;
				this.at += sign.length;
				end(sign);
			} else if (!isPower && "()".includes(c)) {
				const { before } = command;
				end(";");
				this.at++;
				if (c === "(" && shell === "bash") this.code(")", starts ? before : ""); // `cat a | (ssh host cat)`.
			} else if (isPower && ")}".includes(c)) throw new Unclear();
			else if (isPower && (starts || (command.words.length === 1 && (command.value || c === "=")))
				&& this.match(/(?:[-+*/%]|\?\?)?=(?!=)/y)) {
				// What is given to a variable is a command of its own.
				this.at = text.indexOf("=", this.at) + 1;
				command = { ...blank(command.before), sets: command.words[0]?.text ?? "" };
			} else {
				if (isPower && starts && !called && /[$("'@[\d+\-!]/.test(c)) command.value = true;
				const from = this.at;
				const word = this.word(command);
				if (this.at === from) throw new Unclear();
				if (shell === "bash" && word.text === "{" && !word.quoted) {
					end(command.before);
					continue;
				}
				if (listed) word.listed = true;
				listed = false;
				command.words.push(word);
				if (isPower && word.text === "--%") throw new Unclear();
				if (isPower && word.text.endsWith("{}") && BLOCKS.test(command.words[0].text)) end(";");
			}
		}
		end("");
		this.depth--;
	}

	/** `> file`, `2>&1`, `< file`, `<<END`. */
	private redirect(command: Command): boolean {
		const { shell } = this;
		const [sign] = this.match(shell === "bash" ? /(?:\d*|&)>(?:>|\||&)?|\d*<(?:<<|<-?|>)?/y : /[*\d]?>>?|</y) ?? [];
		if (!sign) return false;
		const inner = shell === "bash" && this.text[this.at + sign.length] === "(" && /^[<>]$/.test(sign);
		this.at += sign.length;
		if (inner) {
			this.at++;
			const from = this.commands.length;
			this.code(")");
			command.fromInner ||= sign === "<";
			if (sign === ">" && this.commands[from]) this.commands[from].from = command;
			return true;
		}
		const same = this.match(/&?[ ]?(?:\d+|-)(?=$|[\s;|&)}])/y);
		if (same && (sign.endsWith("&") || same[0].startsWith("&"))) {
			this.at += same[0].length;
			return true;
		}
		while (SPACE.test(this.text[this.at] ?? "")) this.at++;
		if (shell === "bash" && /^(?:\d*|&)[<>]$/.test(sign) && this.text.startsWith(`${sign.at(-1)}(`, this.at)) { // `done < <(find .)`, `make > >(tee a)`.
			this.at += 2;
			const from = this.commands.length;
			this.code(")");
			if (sign.endsWith("<")) command.fed = command.fromInner = true;
			else if (this.commands[from]) this.commands[from].from = command;
			return true;
		}
		const from = this.at;
		const name = this.word(command);
		if (this.at === from) throw new Unclear();
		if (/^\d*<<-?$/.test(sign)) this.waiting.push({ end: name.text, plain: !/['"\\]/.test(this.text.slice(from, this.at)),
			tabs: sign.endsWith("-"), command });
		else if (sign.includes("<") && !sign.endsWith(">")) {
			command.fed = true;
			(sign.endsWith("<<<") ? command.given : command.reads).push(name);
		}
		else {
			command.writes.push({ name, adds: sign.includes(">>") });
			if (sign.endsWith("<>")) command.reads.push(name); // Both.
		}
		return true;
	}

	/** The texts that were announced in the line before. */
	private heredocs(): void {
		for (const { end, plain, tabs, command } of this.waiting.splice(0)) {
			const lines: string[] = [];
			for (;;) {
				if (this.at >= this.text.length) break;
				const close = this.text.indexOf("\n", this.at);
				const line = this.text.slice(this.at, close < 0 ? undefined : close).replace(/\r$/, "");
				this.at = close < 0 ? this.text.length : close + 1;
				if ((tabs ? line.replace(/^\t+/, "") : line) === end) break;
				lines.push(line);
			}
			const text = lines.join("\n");
			command.texts.push(plain ? text.replace(/\\([$`])/g, "$1") : text);
			if (!plain) continue;
			// What is filled in runs before the command.
			const own = this.commands.splice(Math.max(this.commands.indexOf(command), 0));
			const from = this.commands.length;
			this.within(text, command);
			for (const one of this.commands.slice(from)) one.in ??= command;
			this.commands.push(...own);
		}
	}

	/** The code within a text whose variables are filled in. What has a `\` before it is for whoever gets the text. */
	private within(whole: string, command: Command): void {
		const text = whole.replace(this.shell === "bash" ? /\\[\\$]/g : /`[`$]/g, "  ");
		const inner = new Reader(text, this.shell, this.depth);
		for (;;) {
			const at = text.indexOf("$(", inner.at);
			if (at < 0) break;
			inner.at = at + 2;
			inner.code(")");
		}
		if (text.includes("$")) command.given.push({ text: text.replaceAll("$(", "$()("), open: true, quoted: true });
		if (this.shell === "bash" && text.includes("`")) throw new Unclear();
		this.commands.push(...inner.commands);
	}

	private word(command: Command): Piece {
		const { text, shell } = this;
		const isPower = shell === "powershell";
		const word: Piece = { text: "", open: false, quoted: "'\"".includes(text[this.at] ?? " ") };
		const open = (as: string) => {
			word.text += as;
			word.open = true;
		};
		for (;;) {
			const c = text[this.at];
			if (c === undefined || SPACE.test(c) || "\r\n;|&<>".includes(c)) break;
			if (isPower ? "),}".includes(c) : c === ")" || (c === "(" && shell !== "bash")) break;
			if (c === "(" && shell === "bash") {
				// `!(a)` among a command's words is a pattern.
				if (!command.words.length || !"!?*+@".includes(word.text.at(-1) ?? " ")) break;
				this.at++;
				this.code(")");
				open("()");
				continue;
			}
			if (isPower && command.value && word.text.startsWith("$") && this.match(/(?:[-+*/%]|\?\?)?=(?!=)/y)) break;
			const next = text[this.at + 1];
			if (isPower && c === "@" && "'\"".includes(next ?? " ") && /^\r?\n/.test(text.slice(this.at + 2, this.at + 4))) {
				const inside = this.until(`\n${next}@`, this.at + 2);
				word.text += inside.replace(/^\r?\n/, "");
				if (next === '"') this.within(inside, command);
			} else if (c === "'" && shell !== "cmd") {
				word.quote ??= word.text.length;
				this.at++;
				word.text += this.until("'");
				while (isPower && text[this.at] === "'") {
					this.at++;
					word.text += `'${this.until("'")}`;
				}
			} else if (c === '"') this.doubled(word, open);
			else if ((c === "\\" && shell === "bash") || (c === "`" && isPower) || (c === "^" && shell === "cmd")) {
				if (next !== "\n") word.text += next ?? "";
				this.at += 2;
			} else if (c === "`") this.backtick(open);
			else if (c === "$" && shell !== "cmd") this.variable(open);
			// `ri('a')` is `ri ('a')`.
			else if (isPower && c === "(" && !command.words.length && !command.value && /^[a-z][\w-]*$/i.test(word.text)) break;
			else if (isPower && "({".includes(c)) {
				const [, call] = c === "(" ? (/((?:\[[\w.]+\]::|(?<=\.|::))\w+)$/.exec(word.text.slice(-120)) ?? []) : [];
				if (call) command.calls.push(call.toLowerCase());
				this.at++;
				const inner = this.commands.length;
				this.code(c === "(" ? ")" : "}");
				if (call) for (const one of this.commands.slice(inner)) one.of ??= call;
				open(c === "(" ? "()" : "{}");
			} else {
				if (c === "%" && shell === "cmd") word.open = true;
				if ("*?[".includes(c)) word.stars = true;
				word.text += c;
				this.at++;
			}
		}
		if (shell === "bash" && /\{[^{}]*(?:,|\.\.)[^{}]*\}/.test(word.text.slice(0, 1_000))) word.open = true;
		return word;
	}

	private doubled(word: Piece, open: (as: string) => void): void {
		const { text, shell } = this;
		word.quote ??= word.text.length;
		this.at++;
		for (;;) {
			const c = text[this.at];
			const next = text[this.at + 1];
			if (c === undefined) throw new Unclear();
			if (c === '"') {
				this.at++;
				if (shell !== "powershell" || next !== '"') return;
				word.text += '"';
				this.at++;
			} else if (shell === "powershell" && c === "`") {
				word.text += next ?? "";
				this.at += 2;
			} else if (shell === "bash" && c === "\\" && '$`"\\\n'.includes(next ?? " ")) {
				if (next !== "\n") word.text += next;
				this.at += 2;
			} else if (shell === "bash" && c === "`") this.backtick(open);
			else if (shell !== "cmd" && c === "$") this.variable(open);
			else {
				if (c === "%" && shell === "cmd") word.open = true;
				word.text += c;
				this.at++;
			}
		}
	}

	private backtick(open: (as: string) => void): void {
		const from = this.at + 1;
		const [inside] = this.match(/`(?:[^`\\]|\\[^])*`/y) ?? [];
		if (!inside) throw new Unclear();
		this.at = from + inside.length - 1;
		const inner = new Reader(inside.slice(1, -1).replace(/\\([`\\$])/g, "$1"), this.shell, this.depth);
		inner.code("");
		this.commands.push(...inner.commands);
		open("$()");
	}

	private variable(open: (as: string) => void): void {
		const { text } = this;
		const next = text[this.at + 1];
		if (next === "(") {
			this.at += 2;
			this.code(")");
			open("$()");
		} else if (next === "{") {
			const inside = this.until("}", this.at + 2);
			if (/\$\(|`/.test(inside)) throw new Unclear();
			open(`\${${inside}}`);
		} else if (next === "'" && this.shell === "bash") {
			const [quoted] = this.match(/\$'(?:[^'\\]|\\[^])*'/y) ?? [];
			if (!quoted) throw new Unclear();
			this.at += quoted.length;
			open(quoted.slice(2, -1));
		} else {
			const [name] = this.match(this.shell === "bash" ? /\$(?:\w+|[?$!#@*-])?/y
				: /\$(?:[\p{L}\p{N}_]+(?::[\p{L}\p{N}_]+)*|[$?^])?/uy) ?? ["$"];
			this.at += name.length;
			if (name === "$") open("$");
			else open(name);
		}
	}
}

export interface Line {
	commands: Command[];
	sure: boolean; // False: it couldn't be read to its end, so there may be more in it.
}

export function commandsOf(text: string, shell: Shell): Line {
	// The quotes and dashes of a word processor are plain ones to PowerShell.
	const plain = shell === "powershell" ? text.replace(/[‘-‛]/g, "'").replace(/[“-„]/g, '"').replace(/[–-―]/g, "-") : text;
	const reader = new Reader(plain, shell);
	try {
		reader.code("");
		return { commands: reader.commands, sure: !text.includes("\0") };
	} catch (error) {
		if (error instanceof Unclear) return { commands: reader.commands, sure: false };
		throw error;
	}
}
