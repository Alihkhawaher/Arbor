/** Whether a command line is known to only read, by the rules in `reading/README.md`. What isn't on the list isn't known. */

import { homedir } from "node:os";
import { normalize, resolve } from "node:path";
import { isInside, pathsFor } from "./files";
import { ofGitBash } from "./shells";
import list from "./reading/commands.json";

export type Shell = "powershell" | "bash" | "cmd";
/** "reaches": asks another computer. "runs": runs the project's code, such as a build or a test. */
export type Does = "reads" | "reaches" | "runs";

export interface Known {
	does: Does;
	paths: string[]; // Every file and folder it names, and what may be one.
	starts: string | null; // "npx tsc", of a program that is known only for what it starts.
	hands: Hands;
}
/** What the last command hands on through `|`: files that it was told to look at, text, or what may name any file. */
export type Hands = "files" | "text" | "any";

/** What only a look at the disk tells: whether a folder is there, and whether it is in the project, also by where links lead. */
export interface Disk { isFolder(path: string): boolean; isOwn(path: string): boolean }

/** What in a line isn't known, in words for the model. */
export class Unknown extends Error {}

type Raw = Record<string, unknown>;
type Kind = { name: string; fits: RegExp | null; bars?: RegExp };
type Takes = { value: "none" | "attached" | "needed" | "maybe" | "two"; kind?: Kind };

interface Entry {
	cmdlet: boolean;
	does: Does;
	options: Map<string, Takes>;
	alone: string[]; instead: string[]; named: string[]; needs: string[]; starts: string[];
	joined: boolean; numbers: boolean; slash: boolean; stars: boolean;
	words: { kind: Kind; many: boolean }[];
	after: Entry | null;
	block: string; pipe: string;
	commands: { phrase: string[]; entry: Entry }[] | null;
}

interface Program {
	names: string[];
	shell: string; // Only that one has it; empty: every one.
	is: string;
	entry: Entry;
}

/** A word of a line. In `more` is what stands after commas in PowerShell, `loose` when with spaces or quotes. */
export interface Word {
	text: string;
	quoted: boolean;
	stars?: boolean; // A `*`, `?` or `[` outside of quotes: a POSIX shell puts any number of files in its place.
	more?: string[]; loose?: boolean;
	blocks?: string[]; // It is a block, its text in `text`, and has the form of these.
}

const split = (text: unknown) => String(text ?? "").split(" ").filter(Boolean);
const filled = (pattern: string): string =>
	pattern.replace(/<([a-z]+)>/g, (_, name) => `(?:${filled((list.parts as Record<string, string>)[name])})`);

const patterns = new Map<string, RegExp>();
function kindOf(name: string, anyCase: boolean): Kind {
	const pattern = (list.kinds as Record<string, string>)[name];
	const not = (list.not as Record<string, string>)[name];
	if (!pattern) return { name, fits: null, bars: not ? new RegExp(not) : undefined };
	const key = `${name} ${anyCase}`;
	if (!patterns.has(key)) patterns.set(key, new RegExp(`^(?:${filled(pattern)})$`, anyCase ? "i" : ""));
	return { name, fits: patterns.get(key) as RegExp };
}

/** An entry, and the groups it is put together with. */
const together = (of: Raw): Raw[] => [of,
	...split(of.with).flatMap((name) => together((list.groups as Record<string, Raw>)[name]))];

export function entryOf(of: Raw, cmdlet: boolean, does: Does): Entry {
	const all = together(of);
	const first = (key: string) => all.find((one) => key in one)?.[key];
	const anyCase = cmdlet || first("slash") === true;
	const words = (key: string) => all.flatMap((one) => split(one[key])).map((word) => (anyCase ? word.toLowerCase() : word));
	const options = new Map<string, Takes>();
	for (const option of words("flags")) options.set(option, { value: "none" });
	for (const option of words("attached")) options.set(option, { value: "attached" });
	for (const [key, value] of [["values", "needed"], ["optional", "maybe"], ["pairs", "two"]] as const) {
		for (const one of all) {
			for (const [name, text] of Object.entries((one[key] ?? {}) as Raw)) {
				for (const option of split(text)) options.set(anyCase ? option.toLowerCase() : option,
					{ value, kind: kindOf(name, cmdlet) });
			}
		}
	}
	const own = (first("does") as Does | undefined) ?? does;
	const commands = first("commands") as Record<string, Raw> | undefined;
	const after = first("after") as Raw | undefined;
	return {
		cmdlet, does: own, options, alone: words("alone"), instead: words("instead"), named: words("named"), needs: words("needs"),
		starts: words("starts"), joined: first("joined") === true, numbers: first("numbers") === true, slash: first("slash") === true,
		stars: first("stars") === true,
		words: split(first("words")).map((name) => ({ kind: kindOf(name.replace("…", ""), cmdlet), many: name.endsWith("…") })),
		after: after ? entryOf(after, cmdlet, own) : null,
		block: String(first("block") ?? ""), pipe: String(first("pipe") ?? ""),
		commands: commands
			? Object.entries(commands).flatMap(([names, sub]) => {
					const entry = entryOf(sub, cmdlet, own);
					return names.split("|").map((name) => ({ phrase: name.split(" "), entry }));
				})
			: null,
	};
}

let made: { programs: Map<string, Program[]>; blocks: [string, RegExp][] } | null = null;
function known() {
	if (made) return made;
	const programs = new Map<string, Program[]>();
	for (const of of list.programs as Raw[]) {
		const names = [...String(of.name).split(" "), ...split(of.also)];
		const program = { names, shell: String(of.shell ?? ""), is: String(of.is ?? ""),
			entry: entryOf(of, of.is === "cmdlet", "reads") };
		for (const name of names) programs.set(name.toLowerCase(), [...(programs.get(name.toLowerCase()) ?? []), program]);
	}
	const blocks = Object.entries(list.blocks).map(([name, text]): [string, RegExp] => [name, new RegExp(filled(text), "iy")]);
	made = { programs, blocks };
	return made;
}

function programOf(name: string, shell: Shell): Program | undefined {
	const [, base, end] = /^(.*?)(\.exe|\.cmd)?$/.exec(name.toLowerCase()) as RegExpExecArray;
	const fits = (known().programs.get(base) ?? []).filter(
		({ is }) => (end !== ".exe" || is !== "cmdlet") && (end !== ".cmd" || is === "batch"),
	);
	const own = shell === "powershell" ? "powershell" : "posix";
	return fits.find((program) => program.shell === own) ?? fits.find((program) => !program.shell);
}

const quoted = (word: string) => `\`${word.length > 60 ? `${word.slice(0, 59)}…` : word}\``;

// PowerShell takes some of the others for quotes and dashes, and Windows turns some into them on the way to a program.
export const STRANGE = /[^\t\n -~\p{L}\p{M}\p{N}]|[\u02B0-\u036F\uFF00-\uFFEF]/u;
const NOWHERE = { powershell: /(?:2>&1|[2*]?> *\$null)(?=$|[ \t\n;|&])/iy, bash: /(?:2>&1|[2&]?> *\/dev\/null)(?=$|[ \t\n;|&])/y };
const BARE = { powershell: /(?:[\w\-./\\:=+^%~@#*?[\]]|[^\0-\x7F])+/y, bash: /(?:[\w\-./:=+^%~@#*?[\],]|[^\0-\x7F])+/y };
const NAME_OF_VALUE = /^(?:--[A-Za-z][A-Za-z-]*=(?:[A-Za-z]+:)?|\/[A-Za-z]:)$/;
const NOT_FOR_CMD = /[\0-\x1F!"#$%&'()+;<>^`{|}\x7F]/;

const STARS = /[*?[]/;

/** What `echo` may show of where it runs, up to a sign that ends it or begins something else. Another variable may hold a secret. */
export const SHOWS = {
	bash: { by: /^(?:echo|printf)$/, upTo: /^[^;&|<>\n'`\\]*/,
		all: /\$(?:\?|(?:PATH|HOME|PWD|SHELL|USER|OSTYPE|LANG)(?!\w)|\{(?:PATH|HOME|PWD|SHELL|USER|OSTYPE|LANG|PIPESTATUS\[[\d@*]\])\})/g },
	powershell: { by: /^(?:echo|write-output|write-host)$/i, upTo: /^[^;&|\n'`(){}]*/,
		all: /\$(?:\?|(?:LASTEXITCODE|PWD|HOME|env:(?:PATH|USERNAME|COMPUTERNAME|OS|PROCESSOR_ARCHITECTURE))(?!\w))/gi },
};
/** PowerShell shows these without `echo`, too. */
const SHOWN_ALONE = /\$(?:\?|LASTEXITCODE|HOME|PWD(?:\.Path)?|PSVersionTable(?:\.PSVersion)?|env:(?:PATH(?: -split ';')?|USERNAME|COMPUTERNAME|OS|PROCESSOR_ARCHITECTURE))(?=[ \t]*(?:[;|\n]|$))/iy;

/** What follows `echo`, with a plain word in the place of each of these. */
export function withShown(text: string, shell: Plain): string {
	const { upTo, all } = SHOWS[shell];
	const [own] = upTo.exec(text) as RegExpExecArray;
	const plain = own.replace(all, "x");
	// `echo $HOME/*` shows what is in there.
	return shell === "bash" && STARS.test(plain) ? text : plain + text.slice(own.length);
}
export const isShower = (name: string, shell: Plain) => SHOWS[shell].by.test(name);

type Part = { before: string; words: Word[]; after: string };
type Plain = "powershell" | "bash";

/** The commands of a line in the plain form. */
function partsOf(line: string, shell: Plain): Part[] {
	let text = line.replaceAll("\r\n", "\n");
	const strange = STRANGE.exec(text);
	if (strange) throw new Unknown(`the sign ${JSON.stringify(strange[0])}`);
	const parts: Part[] = [];
	let words: Word[] = [];
	let [before, at, inList] = ["\n", 0, false];
	const ends = (at: number) => at >= text.length || " \t\n;|&".includes(text[at]);
	const sticky = (pattern: RegExp) => {
		pattern.lastIndex = at;
		return pattern.exec(text)?.[0];
	};
	for (;;) {
		const sign = at >= text.length ? "" : ["&&", "||", "|", ";", "\n"].find((sign) => text.startsWith(sign, at));
		if (sign !== undefined) {
			if (inList) throw new Unknown("a comma without a word after it");
			if (words.length) {
				parts.push({ before, words, after: sign || "\n" });
				[words, before] = [[], sign || "\n"];
			} else if (sign && sign !== "\n") throw new Unknown(`nothing before \`${sign}\``);
			if (!sign) break;
			at += sign.length;
			continue;
		}
		const c = text[at];
		const last = words.at(-1);
		const spaced = at === 0 || " \t".includes(text[at - 1]);
		if (c === " " || c === "\t") {
			at++;
		} else if (c === "#") {
			if (at > 0 && !ends(at - 1)) throw new Unknown("the sign `#` here");
			const end = text.indexOf("\n", at);
			at = end < 0 ? text.length : end;
		} else if (c === "," && shell === "powershell" && !inList && last && !last.blocks) {
			// After one dash PowerShell knows no list.
			last.loose ||= /^-(?!-)/.test(last.text) || spaced || " \t".includes(text[at + 1] ?? "");
			at++;
			inList = true;
		} else if (c === "{" && shell === "powershell" && !inList) {
			const found = known().blocks.map(([name, block]) => ({ name, long: sticky(block)?.length ?? 0 }));
			const long = Math.max(...found.map((one) => (ends(at + one.long) ? one.long : 0)));
			if (!long) throw new Unknown("a `{ }` with more than a comparison in it");
			words.push({ text: text.slice(at, at + long), quoted: false, blocks: found.filter((one) => one.long === long).map((one) => one.name) });
			at += long;
		} else {
			const nothing = spaced && sticky(NOWHERE[shell]);
			if (nothing) {
				at += nothing.length;
				continue;
			}
			const shown = shell === "powershell" && !words.length && "\n;".includes(before) && sticky(SHOWN_ALONE);
			if (shown) {
				words.push({ text: "echo", quoted: false }, { text: "x", quoted: false });
				at += shown.length;
				continue;
			}
			const word = wordAt(text, at, shell, ends);
			if (inList && last) {
				last.loose ||= word.inQuotes;
				(last.more ??= []).push(word.text);
			} else words.push({ text: word.text, quoted: "'\"".includes(c), stars: word.stars, loose: word.inQuotes });
			at = word.end;
			inList = false;
			// Each time all of the line is copied: not for one that nobody wrote.
			if (words.length === 1 && text.length < 20_000 && !word.inQuotes && isShower(word.text, shell)) text = text.slice(0, at) + withShown(text.slice(at), shell);
		}
	}
	if (["|", "&&", "||"].includes(before)) throw new Unknown("a line that goes on");
	if (!parts.length) throw new Unknown("an empty command");
	return parts;
}

type Ends = (at: number) => boolean;
function wordAt(text: string, at: number, shell: Plain, ends: Ends): { text: string; end: number; inQuotes: boolean; stars?: boolean } {
	if ("'\"".includes(text[at])) {
		const word = inQuotes(text, at, shell, ends);
		if (!word.text) throw new Unknown("a word of nothing but quotes");
		return { ...word, inQuotes: true };
	}
	const bare = BARE[shell];
	bare.lastIndex = at;
	const word = bare.exec(text)?.[0] ?? "";
	const end = at + word.length;
	const next = text[end] ?? "";
	if (next && "'\"".includes(next) && NAME_OF_VALUE.test(word)) {
		const value = inQuotes(text, end, shell, ends);
		return { text: word + value.text, end: value.end, inQuotes: true, stars: STARS.test(word) };
	}
	if (word.endsWith("@") && next === "{") throw new Unknown(`\`${word}{…}\` without quotes`);
	if (!word || !(ends(end) || (shell === "powershell" && ",{".includes(next)))) throw new Unknown(`the sign \`${next}\` here`);
	if (word.startsWith("@")) throw new Unknown(quoted(word));
	return { text: word, end, inQuotes: false, stars: STARS.test(word) };
}

function inQuotes(text: string, at: number, shell: Plain, ends: Ends): { text: string; end: number } {
	const quote = text[at];
	const close = text.indexOf(quote, at + 1);
	if (close < 0) throw new Unknown("a quote that doesn't close");
	const inside = text.slice(at + 1, close);
	const open = quote === '"' && (/[$`]/.test(inside) || (shell === "bash" && /\\\\|\\$/.test(inside)));
	// A program takes the quote after such a `\` for a sign.
	if (open || (inside.endsWith("\\") && /[ \t]/.test(inside))
		|| inside.includes("\n")) throw new Unknown(quoted(text.slice(at, close + 1)));
	const next = close + 1;
	if (!ends(next) && !(shell === "powershell" && text[next] === ",")) {
		throw new Unknown(`the quotes in ${quoted(/^[^ \t\n;|&]*/.exec(text.slice(at, at + 200))?.[0] ?? "")}`);
	}
	return { text: inside, end: next };
}

const isNumber = (word: string) => /^-[0-9]+$/.test(word);
const isAlone = (entry: Entry, words: Word[]) =>
	words.length === 1 && !words[0].blocks && !words[0].more && entry.alone.includes(words[0].text);
/** To a cmdlet a word in quotes is never the name of an option. */
const isDashed = (entry: Entry, word: Word) => word.text.startsWith("-") && !(entry.cmdlet && word.quoted);
const isOption = (entry: Entry, word: Word) =>
	!word.blocks && ((isDashed(entry, word) && word.text.length > 1) || (entry.slash && word.text.startsWith("/")));

function hasNeeded(entry: Entry, seen: string[], name: string): void {
	if (!entry.needs.length || entry.needs.some((option) => seen.includes(option))) return;
	throw new Unknown(`\`${name}\` without \`${entry.needs.join("` or `")}\``);
}

/** Goes through the commands of a line, and knows in which folder they run. */
class Walk {
	readonly known: Known = { does: "reads", paths: [], starts: null, hands: "any" };
	private own = new Set<string>(); // Folders that are known to be in the project.
	/** `comes`: what the next command gets through `|`. */
	constructor(readonly root: string, public at: string, readonly shell: Shell, readonly disk: Pick<Disk, "isOwn">, public comes: Hands | null = null) {}

	/** `cd`, to a folder that is there: else the shell stays where it is, and goes on. One outside the project is a path that is read. */
	goes({ words, before, after }: Part, isFolder: Disk["isFolder"]): void {
		const [, to] = words;
		if (words.length !== 2) throw new Unknown("a `cd` with more or less than a folder");
		if (!["\n", ";"].includes(before) || ["|", "||"].includes(after) || to.more || to.blocks || to.text.startsWith("-")) {
			throw new Unknown(`\`cd ${to.text}\` here`);
		}
		const [path, other] = this.pathsOf(to.text, false);
		if (other || !isFolder(path)) throw new Unknown(`${quoted(to.text)}, no folder that is there,`);
		this.known.paths.push(path);
		this.at = path;
	}

	program(given: Word[]): void {
		const [first] = given;
		const program = first && !first.more && !first.blocks ? programOf(first.text, this.shell) : undefined;
		if (!program) throw new Unknown(quoted(first?.text ?? ""));
		const { entry, is, names } = program;
		const [comes, before] = [this.comes, this.known.paths.length];
		// PowerShell hands `10,20` on in one piece, and a quote without what it means; cmd reads the words of a script again.
		const words = given.slice(1).map((word) => {
			if (entry.cmdlet) return word;
			const one = word.more && !word.loose ? { text: [word.text, ...word.more].join(","), quoted: false } : word;
			const unclear = one.more || (is !== "exe" && NOT_FOR_CMD.test(one.text))
				|| (this.shell === "powershell" && one.text.includes('"'))
				// Git Bash makes a path of `/s`. And a file that `*` stands for may have the name of an option.
				|| (this.shell === "bash" && ((entry.slash && one.text.startsWith("/")) || (one.stars && !entry.stars && STARS.test(one.text[0]))));
			if (unclear) throw new Unknown(`${quoted(one.text)} for \`${names[0]}\``);
			return one;
		});
		let does = this.command(entry, words, names[0]);
		if (names[0] === "curl" && asksHere(words)) does = "reads";
		// Git goes by the settings of the folder it is in, and so may a program that is asked for its version: they may name programs.
		if (does !== "reads" || names[0] === "git" || isAlone(entry, words)) {
			const folders = [this.at];
			for (let at = 0; names[0] === "git" && words[at]?.text.startsWith("-"); at++) {
				if (words[at].text === "-C") folders.push(...this.pathsOf(words[at + 1].text, false, folders.at(-1)));
				if (/^-c$/i.test(words[at].text)) at++;
			}
			if (!folders.every((folder) => this.own.has(folder) || (this.disk.isOwn(folder) && this.own.add(folder)))) throw new Unknown(`\`${names[0]}\` outside the project`);
		}
		const order: Does[] = ["reads", "reaches", "runs"];
		if (order.indexOf(does) > order.indexOf(this.known.does)) this.known.does = does;
		const takesPath = [...entry.words, ...entry.options.values()].some(({ kind }) => kind?.name === "path");
		const isGiven = comes === "files" || entry.pipe === "cut" || (comes === "text" && entry.pipe === "search");
		// `Import-Csv a.csv | Get-Content` reads what the column `Path` names.
		if (entry.cmdlet && comes && takesPath && !isGiven && this.known.paths.length === before) {
			throw new Unknown(`\`${names[0]}\` with files that only \`|\` names`);
		}
		this.known.hands = entry.cmdlet ? handsOn(entry.pipe, comes, words, this.known.paths.length > before) : "text";
	}

	/** What follows a program's name. */
	private command(entry: Entry, words: Word[], name: string): Does {
		if (!entry.commands && !entry.starts.length) return this.words(entry, words, name, []);
		if (isAlone(entry, words)) return "reads";
		const seen: string[] = [];
		for (let at = 0; at < words.length; ) {
			const fits = (entry.commands ?? []).filter(({ phrase }) => phrase.every((word, n) => words[at + n]?.text === word));
			if (fits.length) {
				const { phrase, entry: sub } = fits.reduce((best, one) => (one.phrase.length > best.phrase.length ? one : best));
				const [whole, rest] = [`${name} ${phrase.join(" ")}`, words.slice(at + phrase.length)];
				return sub.starts.length ? this.start(sub, rest, whole) : this.words(sub, rest, whole, []);
			}
			if (!isOption(entry, words[at])) {
				hasNeeded(entry, seen, name);
				return this.start(entry, words.slice(at), name);
			}
			at = this.option(entry, words, at, name, seen);
		}
		throw new Unknown(`\`${name}\` with nothing after it`);
	}

	/** `npx tsc`: a program that this one starts, which starts no other. */
	private start(entry: Entry, words: Word[], name: string): Does {
		const first = words[0]?.text.toLowerCase() ?? "";
		if (!entry.starts.includes(first)) throw new Unknown(quoted(`${name} ${first}`.trim()));
		this.program(words);
		this.known.starts = `${name} ${first}`;
		return entry.does;
	}

	/** The options and other words of a program or a subcommand. `all` gets the options. */
	private words(entry: Entry, words: Word[], name: string, all: string[]): Does {
		if (isAlone(entry, words)) return "reads";
		const [seen, behind, plain]: [string[], string[], Word[]] = [[], [], []];
		for (let at = 0; at < words.length; ) {
			const word = words[at];
			if (word.blocks) {
				if (!word.blocks.includes(entry.block)) throw new Unknown(`such a \`{ }\` for \`${name}\``);
				at++;
			} else if (word.text === "--" && !entry.cmdlet) {
				at++;
				if (entry.after) {
					this.words(entry.after, words.slice(at), name, behind);
					break;
				}
			} else if (isOption(entry, word)) at = this.option(entry, words, at, name, seen);
			else {
				plain.push(word);
				at++;
			}
		}
		const hasOne = (of: string[]) => of.some((option) => seen.includes(option));
		const kinds = !entry.named.length || hasOne(entry.named) ? entry.words.slice(hasOne(entry.instead) ? 1 : 0) : [];
		let next = 0;
		for (const word of plain) {
			const kind = kinds[next];
			if (!kind) throw new Unknown(`${quoted(word.text)} after \`${name}\``);
			this.value(entry, kind.kind, word, name, kind.many);
			if (!kind.many) next++;
		}
		all.push(...seen, ...behind);
		hasNeeded(entry, all, name);
		return entry.does;
	}

	/** The option at this place, with its value. Where the next word is. */
	private option(entry: Entry, words: Word[], at: number, name: string, seen: string[]): number {
		const word = words[at];
		const own = entry.cmdlet || entry.slash ? word.text.toLowerCase() : word.text;
		const unknown = new Unknown(`${quoted(word.text)} of \`${name}\``);
		if (word.more) throw unknown;
		const sign = own.startsWith("/") ? ":" : "=";
		const cut = entry.cmdlet || entry.options.has(own) ? -1 : own.indexOf(sign);
		const option = cut < 0 ? own : own.slice(0, cut);
		const value = cut < 0 ? null : word.text.slice(cut + 1);
		const takes = entry.options.get(option);
		const next = at + 1;
		if (takes) {
			seen.push(option);
			if (value !== null) {
				if (takes.value === "none" || (!value && takes.kind?.name !== "text")) throw unknown;
				if (takes.kind) this.is(takes.kind, value, name);
				return next;
			}
			if (!takes.kind) return next;
			const following = words[next];
			const isValue = following && !following.blocks
				&& (!isDashed(entry, following) || (takes.kind.name === "number" && isNumber(following.text)));
			if (isValue) {
				this.value(entry, takes.kind, following, name);
				if (takes.value !== "two") return next + 1;
				const second = words[next + 1];
				if (!second || second.blocks || isDashed(entry, second)) throw new Unknown(`${quoted(word.text)} without two values`);
				this.value(entry, takes.kind, second, name);
				return next + 2;
			}
			if (takes.value === "maybe") return next;
			throw new Unknown(`${quoted(word.text)} without a value`);
		}
		if (entry.numbers && isNumber(own)) return next;
		if (value !== null || !own.startsWith("-")) throw unknown;
		const letters = [...own.slice(1)].map((letter) => `-${letter}`);
		// `-A3`.
		const kind = entry.options.get(letters[0])?.kind;
		if (kind && ["number", "key", "file-type"].includes(kind.name) && kind.fits?.test(own.slice(2))) seen.push(letters[0]);
		else if (entry.joined && letters.every((letter) => entry.options.get(letter)?.value === "none")) seen.push(...letters);
		else throw unknown;
		return next;
	}

	private value(entry: Entry, kind: Kind, word: Word, name: string, many = false): void {
		// `uniq src/*` writes the second file. The programs of Git for Windows look for the files themselves, in quotes too.
		const isMany = this.shell === "powershell"
			? !entry.cmdlet && ["path", "object", "inside"].includes(kind.name) && STARS.test(word.text) : word.stars;
		if (isMany && !many) throw new Unknown(`${quoted(word.text)} for \`${name}\``);
		this.is(kind, word.text, name);
		// `echo ~/.ssh/*`: names of files come in its place, whatever it is.
		if (this.shell === "bash" && word.stars && !["path", "object"].includes(kind.name) && !word.text.includes("://")) {
			this.known.paths.push(...this.pathsOf(word.text, false));
		}
		for (const more of word.more ?? []) {
			if (more.startsWith("-")) throw new Unknown(`${quoted(more)} in a list`);
			this.is(kind, more, name);
		}
	}

	private is(kind: Kind, word: string, name: string): void {
		if (this.shell === "bash" && word === "/dev/null" && kind.name === "path") return; // `grep a b /dev/null`: nothing is in it.
		if (kind.name === "path" || kind.name === "object") this.known.paths.push(...this.pathsOf(word, kind.name === "object"));
		else if (kind.name === "inside") {
			if (this.pathsOf(word.split("::")[0], false).some((path) => !isInside(this.root, path))) throw new Unknown(`${quoted(word)}, outside the project,`);
		} else if ((kind.fits && !kind.fits.test(word)) || kind.bars?.test(word)) throw new Unknown(`${quoted(word)} for \`${name}\``);
	}

	private pathsOf(word: string, isObject: boolean, from = this.at): string[] {
		const home = /^~(?=$|[\\/])/.test(word);
		const afterDrive = /^[A-Za-z]:[\\/]/.test(word) ? word.slice(2) : word;
		// What is before a `..` may be a link.
		const climbs = /^(?:\.{1,2}[\\/]+)*(?!\.{1,2}(?:[\\/]|$))[^\\/]*[\\/](?:.*[\\/])?\.\.(?:[\\/]|$)/.test(word);
		if ((word.startsWith("~") && !home) || /^[\\/]{2}/.test(word) || (!isObject && afterDrive.includes(":")) || climbs) {
			throw new Unknown(`the name ${quoted(word)}`);
		}
		// `/c/work` of Git Bash is `C:\work`.
		if (this.shell !== "bash" && !/^\.\./.test(word)) return [normalize(home ? homedir() + word.slice(1) : resolve(from, word))];
		// Of Git Bash's own folders only this one: a project's drive may have the others.
		const paths = pathsFor(from, this.shell === "bash" && /^\/tmp(?:\/|$)/.test(word) ? ofGitBash(word) : word, this.root);
		if (!paths) throw new Unknown(`the name ${quoted(word)}`);
		return paths.map(normalize);
	}
}

/** The parts of a file, or of what was found in one, that name the same file. Not its bare name: a folder `~` or `K:` leads elsewhere. */
const SAME_FILE = /^(?:(?:FullName|Path|PSPath)|\{ *\$_(?:\.(?:FullName|Path|PSPath))? *\})$/i;

/** What a cmdlet hands on of what it got. Another part of a file may be the folder it is in: that nobody looked at. */
function handsOn(pipe: string, comes: Hands | null, words: Word[], isNamed: boolean): Hands {
	const after = (option: RegExp) => words.findIndex(({ text }) => option.test(text)) + 1;
	if (pipe === "files") return after(/^-n/i) ? "text" : "files";
	if (pipe === "text" || pipe === "cut") return "text";
	if (pipe === "search") return (comes === "files" || isNamed) && !after(/^-raw$/i) ? "files" : "text";
	if (!pipe || !comes || comes === "any") return "any";
	const part = pipe === "part" ? words[0] : words[after(/^-expandproperty$/i) || words.length];
	return part && (part.more || !SAME_FILE.test(part.text)) ? "text" : comes;
}

/** Whether `curl` asks only this computer. A server may send it on to another one, and with `-L` it goes there. */
function asksHere(words: Word[]): boolean {
	const servers = words.flatMap(({ text }) => /:\/\/([^/?]*)/.exec(text)?.[1] ?? []);
	return servers.length > 0 && servers.every((server) => /^(?:(?:[a-z0-9-]+\.)*localhost|127\.[0-9.]+)(?::[0-9]+)?$/i.test(server))
		&& !words.some(({ text }) => /^(?:--location|-[^-]*L)/.test(text));
}

const COUNTED = /^[ \t\n]*\(([^\n]*)\)\.(?:Count|Length|Sum|Average|Maximum|Minimum|Lines|Words|Name|FullName|LastWriteTime|CreationTime|Source|Path|Version|Status)(?: ?\/ ?1[KMG]B)?[ \t\n]*$/i;

/** What a whole line does. Fails with an `Unknown`. */
export function readLine(whole: string, shell: Plain, root: string, disk: Disk): Known {
	// `(Get-Content a).Count`: no other bracket passes, so what is between these two is one line.
	const line = (shell === "powershell" && COUNTED.exec(whole)?.[1]) || whole;
	const walk = new Walk(normalize(root), normalize(root), shell, disk);
	const goes = shell === "powershell" ? ["cd", "chdir", "set-location", "sl"] : ["cd"];
	for (const part of partsOf(line, shell)) {
		const [first] = part.words;
		// PowerShell shows a text that stands alone: `"---"; git status`.
		if (first.quoted && shell === "powershell" && part.words.length === 1 && !first.more && part.before !== "|") {
			walk.known.hands = "text";
			continue;
		}
		if (first.quoted) throw new Unknown(`${quoted(first.text)} in quotes`);
		if (!first.blocks && goes.includes(first.text.toLowerCase())) walk.goes(part, disk.isFolder);
		else {
			walk.comes = part.before === "|" ? walk.known.hands : null;
			walk.program(part.words);
		}
	}
	return walk.known;
}

/** One command out of a longer line, in this folder. */
export function readWords(words: Word[], shell: Shell, root: string, at: string, disk: Pick<Disk, "isOwn">, comes: Hands | null): Known {
	const walk = new Walk(normalize(root), at, shell, disk, comes);
	walk.program(words);
	return walk.known;
}
