/**
 * Which files the words of a delete stand for, as far as its line tells: by a variable, a loop, a pipe, or what another command lists. It may
 * be more than there will be, and is never less.
 */

import { basename, dirname, join, relative } from "node:path";
import { below, fitsOne, foundBy } from "./find";
import { entryAt, foundAt, isFar, isFolder, isInside, onWindows, pathOf, slashes } from "./files";
import { ask } from "./git";
import { globPattern } from "./ignore";
import type { Command, Piece } from "./line";
import { optionsOf } from "./options";
import type { Shell } from "./reading";
import { filesOf, type Step } from "./steps";
import { hasLetter, ofGit, programName } from "./words";

type Files = string[] | null; // Null: only the shell knows.

/** `{~,..}/*` of Bash is `~/*` and `../*`. */
export function spread(piece: Piece, shell: Shell): Piece[] {
	if (shell !== "bash" || piece.quoted || !/\{[^{}]*,/.test(piece.text)) return [piece];
	const all = [piece.text];
	for (let n = 0; n < all.length; n++) {
		for (;;) {
			const [, before, inner = "", after] = /^([^{}]*)\{([^{}]*)\}(.*)$/s.exec(all[n]) ?? [];
			// More than that nobody writes: there it stays something that only the shell knows.
			if (!inner.includes(",") || all.length > 50) break;
			const [first, ...rest] = inner.split(",", 50).map((one) => before + one + after);
			all[n] = first;
			all.push(...rest);
		}
	}
	return all.map((text) => ({ ...piece, text, open: /[$`{]|\(\)/.test(text) }));
}

/** What makes a file or folder of its own: nothing was there before. */
const MADE = String.raw`"?\$\(\s*mktemp\b[^()]*\)"?`;
const MADE_THERE = String.raw`\(?New-TemporaryFile\)?|\[(?:System\.)?IO\.Path\]::GetTempFileName\(\)`;
const GIVES = new RegExp(String.raw`(?:^|[;&|({\n]|\b(?:export|local|readonly|declare|do|then)[ \t])[ \t]*([a-z_]\w*)=(${MADE}|"[^"\`\\\n]*"|'[^'\n]*'|[^\s"'\`;&|()<>]*)(?=[ \t]*(?:[;\n&|)}]|$))`, "gi");
const GIVES_THERE = new RegExp(String.raw`\$(\w+)\s*=\s*(${MADE_THERE}|"[^"\`\n]*"|'[^'\n]*'|\$env:\w+(?:\\[\w.\\-]+)?)(?=[ \t]*(?:[;\n|)}]|$))`, "gi");

/** The line with the plain values that it gives its variables in their places: `d=old; cd "$d" && rm -rf x`. */
export function withValues(line: string, shell: Shell): string {
	if (shell === "cmd") return line;
	const isBash = shell === "bash";
	let text = isBash ? line : line.replace(/\(?\[(?:System\.)?IO\.Path\]::GetTempPath\(\)\)?/gi, () => "$env:TEMP");
	const gives = isBash ? GIVES : GIVES_THERE;
	gives.lastIndex = 0;
	for (let found = gives.exec(text); found; found = gives.exec(text)) {
		const [, name, given] = found;
		const again = new RegExp(isBash ? String.raw`(?<![\w-])${name}\+?=|\bfor\s+${name}\b|\bread\b[^;\n|]*\b${name}\b|\bunset\b[^;\n]*\b${name}\b`
			: String.raw`\$${name}\s*(?:[-+*/]?=(?!=)|\+\+|--)|\$${name}\s+in\b`, "gi");
		const isMade = new RegExp(`^(?:${isBash ? MADE : MADE_THERE})$`, "i").test(given);
		const value = isMade ? (isBash ? "/tmp/made-by-this-line" : "$env:TEMP\\made-by-this-line") : given.replace(/^(["'])(.*)\1$/s, "$2");
		if (/\$\(/.test(value) || text.match(again)?.length !== 1) continue;
		const uses = new RegExp(isBash ? String.raw`\$\{${name}(?::?[?-][^}]*)?\}|\$${name}\b` : String.raw`\$(?:\{${name}\}|${name}\b)(?:\.(?:FullName|Path)\b)?`, isBash ? "g" : "gi");
		const from = gives.lastIndex;
		const rest = text.slice(from);
		text = text.slice(0, from) + rest.replace(uses, (_, at: number) =>
			(isBash || (rest.slice(0, at).split('"').length % 2 === 0) ? value : `"${value}"`));
	}
	return text;
}

const LISTS = /^(?:get-childitem|gci|ls|dir|get-item|gi|resolve-path|rvpa)$/;
/** They hand on some of what they get. */
const PASSES_THERE = /^(?:where-object|where|\?|sort-object|sort|select-object|select|tee-object|tee)$/;
const isEach = ({ name }: Step) => /^(?:foreach-object|%|foreach)$/.test(name);
const plainOf = ({ pieces }: Step) => pieces.filter(({ text }) => !/^-./.test(text));

/** The same of bash: they write some of the lines they get, each as it is. */
function passes({ name, args, pieces }: Step): boolean {
	const plain = pieces.filter(({ text }) => !text.startsWith("-"));
	switch (name) {
		case "head": case "tail": return plain.every(({ text }) => /^\+?\d+$/.test(text));
		case "sort": case "uniq": return !hasLetter(args, "c") && !args.some((arg) => arg.startsWith("--count")) && plain.every(({ text }) => /^(?:[\d.,nr]+|\W)$/.test(text));
		case "tac": case "shuf": case "cat": return !plain.length;
		case "tr": return plain.length === 2 && /^(?:\\n|\\0|\\000)$/.test(plain[0].text) && /^(?:\\n|\\0|\\000)$/.test(plain[1].text);
		case "grep": case "egrep": case "fgrep": return !args.some((arg) => /^--(?!invert|line-regexp|extended|fixed|perl|ignore|word)|^-\w*[orRcnbfHlLABC]/.test(arg)) && plain.length === 1;
		case "awk": return args.length === 1 && /^\s*(?:NR|FNR)\s*[<>=!]+\s*\d+\s*$/.test(args[0]);
		case "sed": return /^(?:-n )?["']?[\d,$]+[pd]$/.test(args.join(" ")) && (args[0] === "-n") === args.join(" ").endsWith("p");
		default: return false;
	}
}

export class Names {
	/** What the line moves before: from where, and to where. */
	private readonly moved: [from: string, to: string][] = [];
	constructor(private readonly steps: Step[], private readonly line: string) {}

	/** The files of one word of the step at this place in the line. */
	async of(word: Piece, at: number): Promise<Files> {
		const all: string[] = [];
		for (const one of spread(word, this.steps[at].shell)) {
			const files = this.plain(one, at) ?? (await this.told(one, at));
			if (!files) return null;
			all.push(...files);
		}
		return [...new Set(all)];
	}

	private async all(words: Piece[], at: number): Promise<Files> {
		const all = [];
		for (const word of words) all.push(await this.of(word, at));
		return all.includes(null) ? null : all.flatMap((some) => some ?? []);
	}

	private plain(word: Piece, at: number): Files {
		const step = this.steps[at];
		const files = filesOf(word, step);
		if (!files || !this.moved.length) return files;
		const isPattern = /[*?[]/.test(word.text);
		const fits = isPattern ? step.at.map((folder) => fitsPath(slashes(pathOf(folder, word.text)))) : [];
		return [...files, ...this.moved.filter(([, to]) => fits.some((fit) => fit(slashes(to)))).map(([from]) => from), ...this.origins(files)];
	}

	indexOf = (step: Step) => this.steps.indexOf(step);
	/** What stands between the brackets of a method that this step calls. */
	inBrackets = (at: number, method: string) => this.steps.filter(({ command }) => command.in === this.steps[at].command && command.of?.toLowerCase() === method);
	/** Whether a variable among these words got such a value in the line. */
	gives = (words: Piece[], value: RegExp) => words.some(({ text }) => this.steps.some(({ command }) => command.sets !== "" && command.sets.toLowerCase() === text.toLowerCase()
		&& command.words.some((word) => value.test(word.text))));
	namesFiles = () => /\b(?:get-childitem|gci|get-item|gi|fileinfo|directoryinfo)\b/i.test(this.line);

	/** Where that lies now which the line moves to these places before. */
	private origins = (paths: string[]) => this.moved.flatMap(([from, to]) => paths.flatMap((path) =>
		(isInside(path, to) ? [from] : isInside(to, path) ? [join(from, relative(to, path))] : [])));

	/** Keeps where a step moves files to: `mv a b && rm b`. */
	async moves(at: number): Promise<void> {
		let step = this.steps[at];
		if (step.name === "git") {
			const [sub, args] = ofGit(step.args);
			if (sub !== "mv") return;
			step = { ...step, name: sub, args, pieces: step.pieces.slice(step.pieces.length - args.length) };
		}
		const isRename = step.shell !== "bash" && /^(?:ren|rni|rename|rename-item)$/.test(step.name);
		if (!isRename && !/^(?:mv|mi|move|move-item)$/.test(step.name)) return;
		const own = optionsOf(step);
		if (own.has("whatif") || own.has("n")) return;
		const lists = [...own.lists];
		const from = own.of("path", "literalpath");
		let [to] = own.of(own.style === "cmdlet" ? (isRename ? "newname" : "destination") : "t");
		const isFed = own.style === "cmdlet" && step.command.before === "|" && !from.length;
		if (!to && lists.length + (from.length || isFed ? 1 : 0) > 1) [to] = lists.pop() as Piece[];
		if (!to) return;
		const words = [...from, ...lists.flat()];
		const sources = (words.length ? await this.all(words, at) : await this.fed(at)) ?? [];
		for (const path of sources) {
			const goals = isRename ? [join(dirname(path), to.text)] : filesOf(to, step) ?? [];
			for (const goal of goals) {
				if (!isFolder(goal)) this.moved.push([path, goal]);
				if (!isRename && (isFar(goal) || !foundAt(goal)?.isFile())) this.moved.push([path, join(goal, basename(path))]);
			}
		}
	}

	/** Words that only the shell could tell, if the line didn't. */
	private async told(word: Piece, at: number): Promise<Files> {
		const step = this.steps[at];
		const { text } = word;
		if (step.shell === "powershell") return this.toldThere(word, at);
		const from = step.before.findIndex((one) => programName(one.text) === "xargs");
		const mark = from < 0 ? "{}" : /^-I(.+)$/.exec(step.before.find((one) => /^-I/.test(one.text))?.text ?? "")?.[1]
			?? step.before[step.before.findIndex((one) => one.text === "-I") + 1]?.text;
		if (step.given && text === mark) return this.fed(at);
		if (step.shell !== "bash") return this.ofEnvironment(word, at);
		if (text === "$()" || text === "``") return this.within(step.command, at);
		const [, rest] = /^(?:\$\(\)|``)(\/.*)$/s.exec(text) ?? [];
		if (rest) {
			const inner = this.steps.filter(({ command }) => command.in === step.command);
			const [folder] = inner[0]?.at ?? [];
			if (inner.length !== 1 || !folder || /[$`]/.test(rest)) return null;
			const top = inner[0].name === "pwd" ? folder : /^rev-parse --show-toplevel$/.test(inner[0].args.join(" ")) && (await ask(folder, "rev-parse", "--show-toplevel"))?.trim();
			return top ? this.plain({ ...word, open: false, text: slashes(top) + rest }, at) : inner[0].name === "mktemp" ? [] : null;
		}
		const [, name, more] = /^\$\{?(\w+)\}?(.*)$/s.exec(text) ?? [];
		return name ? this.behind(await this.byLoop(name, at), more, word, at) : this.ofEnvironment(word, at);
	}

	/** `$f/build`, where `$f` stands for these. */
	private async behind(files: Files, rest: string, word: Piece, at: number): Promise<Files> {
		if (!files) return this.ofEnvironment(word, at);
		if (!rest) return files;
		if (!/^[\\/]/.test(rest) || /[$`({]/.test(rest)) return null;
		const all = files.map((path) => this.plain({ ...word, open: false, text: slashes(path) + slashes(rest) }, at));
		return all.includes(null) ? null : all.flatMap((some) => some ?? []);
	}

	/** `$APPDATA/x`: as the shell gets it from Arbor, unless the line changes it. */
	private ofEnvironment(word: Piece, at: number): Files {
		const { shell } = this.steps[at];
		const [sign = "", ...names] = (shell === "bash" ? /^\$\{?(\w+)\}?/ : shell === "cmd" ? /^%(\w+)%/ : /^\$(?:env:(\w+)|\{env:(\w+)\})/i).exec(word.text) ?? [];
		const name = names.find(Boolean);
		const value = name && process.env[name];
		const rest = word.text.slice(sign.length);
		if (!value || /[$`%({]/.test(rest) || new RegExp(`\\b${name}\\b\\s*\\+?=|\\b(?:read|for|unset)\\b[^;\\n]*\\b${name}\\b`, "i").test(this.line)) return null;
		return this.plain({ ...word, open: false, text: value + rest }, at);
	}

	/** `for f in *.log`, `… | while read -r f`, `while read f; do …; done < <(…)`. */
	private async byLoop(name: string, at: number): Promise<Files> {
		const { depth } = this.steps[at].command;
		const from = this.steps.findLastIndex((step, n) => n < at && step.command.depth <= depth && (step.before.at(-1)?.text === "for" ? step.first?.text === name && step.args[0] === "in"
			: step.name === "read" && step.args.at(-1) === name));
		const step = this.steps[from];
		if (!step) return null;
		if (step.name !== "read") return this.all(step.pieces.slice(1), from);
		if (plainOf(step).filter(({ text }) => text && text !== "\\0").length !== 1) return null;
		if (step.command.before === "|") return this.fed(from);
		const end = this.steps.findIndex((one, n) => n > at && one.before[0]?.text === "done" && one.command.depth === step.command.depth);
		return end < 0 || !this.steps[end].command.fed ? null : this.within(this.steps[end].command, end);
	}

	/** Whether what it writes goes on into no other command of the line. */
	private isLast(at: number): boolean {
		const { command } = this.steps[at];
		const next = this.steps.slice(at + 1).find((step) => step.command.depth <= command.depth && step.from !== this.steps[at]);
		return !next || next.command.depth < command.depth || next.command.in !== command.in || next.command.before !== "|";
	}

	/** All that the commands in brackets of this one write. */
	private async within(command: Command, at: number): Promise<Files> {
		const all: Files[] = [];
		for (const [n, step] of this.steps.entries()) if (step.command.in === command && !step.command.of && this.isLast(n)) all.push(await this.listed(n));
		return !all.length || all.includes(null) ? null : this.apart(all.flatMap((some) => some ?? []), at);
	}

	/** Bash makes two words of a name with a space. */
	private apart(files: string[], at: number): string[] {
		const { shell, at: folders } = this.steps[at];
		return shell !== "bash" ? files : [...files, ...files.filter((path) => /\s/.test(path)).flatMap((path) => folders.flatMap((folder) =>
			[relative(folder, path), path].flatMap((name) => name.split(/\s+/)).filter(Boolean).map((name) => pathOf(folder, name))))];
	}

	/** What `find`, `xargs` or a pipe hands to this step. */
	async fed(at: number): Promise<Files> {
		const step = this.steps[at];
		if (step.from) return this.found(this.steps.indexOf(step.from));
		if (step.command.before !== "|" || step.before.some(({ text }) => /^(?:-a|--arg-file)/.test(text))) return null;
		for (let n = at - 1; n >= 0 && this.steps[n].command.depth >= step.command.depth; n--) {
			if (this.steps[n].command.depth > step.command.depth || this.steps[n].from) continue;
			const files = await this.listed(n);
			return files && this.apart(files, at);
		}
		return null;
	}

	/** The files whose names a step writes. */
	private async listed(at: number): Promise<Files> {
		const step = this.steps[at];
		const { name, args, pieces } = step;
		if (step.inner || step.command.writes.length) return null;
		if (step.shell === "powershell") return this.listedThere(at);
		if (passes(step)) return this.fed(at);
		if (name === "mktemp") return [];
		if (name === "find") return this.found(at);
		const plain = plainOf(step);
		if (name === "ls") {
			if (args.some((arg) => /^-(?!-(?:sort|time|color)=|[1tradAShcuUv]+$)/.test(arg))) return null;
			const isFed = step.given !== null;
			const files = isFed ? await this.fed(at) : await this.all(plain.length ? plain : [{ text: ".", open: false, quoted: false }], at);
			// Of a folder it writes what is in it, without saying where.
			const isShown = (one: string) => hasLetter(args, "a") || hasLetter(args, "A") || !one.startsWith(".");
			return files && files.flatMap((path) => (hasLetter(args, "d") || !isFolder(path) ? [path] : (below([path], () => true, 1) ?? [])
				.map((one) => basename(one)).filter(isShown).flatMap((one) => step.at.map((folder) => join(folder, one)))));
		}
		if (name === "echo" || name === "printf") return step.given ? this.fed(at) : this.all(plain.slice(name === "printf" && /%|\\/.test(plain[0]?.text ?? "") ? 1 : 0), at);
		if (name === "git") {
			const [sub, rest] = ofGit(args);
			if (sub !== "ls-files" || step.at.length !== 1 || args.length !== rest.length + 1 || pieces.some(({ open }) => open) || rest.some((arg) => /^-/.test(arg) && !/^(?:-[zcdomik]+|--(?:others|ignored|cached|modified|deleted|exclude-standard)?)$/.test(arg))) return null;
			// `ask` knows no patterns: with one it is all in there.
			const listed = await ask(step.at[0], sub, "-z", ...(rest.some((arg) => /[*?[]/.test(arg)) ? rest.filter((arg) => arg.startsWith("-")) : rest));
			return listed === null ? null : listed.split("\0").filter(Boolean).map((one) => join(step.at[0], one));
		}
		if (name === "fd" || name === "fdfind") {
			const ends = pieces.filter((_, n) => /^(?:-e|--extension)$/.test(args[n - 1] ?? "")).map(({ text }) => `*.${text}`);
			const folders = plain.filter(({ text }) => !ends.includes(`*.${text}`)).slice(1);
			return this.in(folders, at, ends);
		}
		const isNames = args.some((arg) => /^-[a-zA-Z]*[lL]|^--files(?:-with(?:out)?-match(?:es)?)?$/.test(arg));
		if (isNames && /^(?:e?grep|rg)$/.test(name)) {
			const only = args.flatMap((arg, n) => /^--include=(.+)$/.exec(arg)?.[1] ?? (args[n - 1] === "-g" ? [arg] : []));
			const folders = plain.filter(({ text }) => !only.includes(text)).slice(args.includes("--files") ? 0 : 1);
			return this.in(folders, at, only.some((one) => one.startsWith("!")) ? [] : only);
		}
		return null;
	}

	/** All files in these folders, by these patterns if there are some; or the folders themselves, when that is too much. */
	private async in(words: Piece[], at: number, patterns: string[]): Promise<Files> {
		const folders = words.length ? await this.all(words, at) : this.steps[at].at;
		if (!folders?.length) return folders && words.length ? folders : null;
		const fits = patterns.length ? fitsOne(patterns) : () => true;
		return [...folders.filter((path) => !isFolder(path)), ...below(folders.filter(isFolder), (one) => !one.isFolder && fits(one.name)) ?? folders];
	}

	/** What `find` finds, by the words of this step. */
	async found(at: number): Promise<Files> {
		const step = this.steps[at];
		if (step.name === "fd") return this.in(step.pieces.slice(0, step.args.findIndex((arg) => /^-(?:x|X|-exec)/.test(arg))).filter(({ text }) => !text.startsWith("-")).slice(1), at, []);
		const own = step.pieces.findIndex(({ text }) => /^(?:-(?!(?:[HLP]|O\d)$)|[(!]$)/.test(text));
		const words = own < 0 ? [] : step.pieces.slice(own);
		const named = (own < 0 ? step.pieces : step.pieces.slice(0, own)).filter(({ text }) => !text.startsWith("-"));
		const folders = named.length ? await this.all(named, at) : step.at;
		if (!folders || (!folders.length && !named.length)) return null;
		const files = foundBy(folders, words);
		return files && [...files, ...this.origins(folders)];
	}

	/** `$_`, `$f.FullName`, `(Join-Path a b)`: words of PowerShell. */
	private async toldThere(word: Piece, at: number): Promise<Files> {
		const step = this.steps[at];
		const { text } = word;
		const by = (files: Files, rest: string): Promise<Files> | Files => {
			if (/^(?:\.(?:FullName|Path|PSPath|ProviderPath))?$/i.test(rest)) return files;
			if (/^\.Name$/i.test(rest)) return files && files.flatMap((path) => step.at.map((folder) => join(folder, basename(path))));
			return this.behind(files, rest, word, at);
		};
		const [, brackets] = /^(?:@|\$)?\(\)(.*)$/s.exec(text) ?? [];
		if (brackets !== undefined) return by(await this.within(step.command, at), brackets);
		const [, given] = /^\$(?:_|PSItem)\b(.*)$/is.exec(text) ?? [];
		if (given !== undefined) {
			for (let one = step.command.in; one; one = one.in) {
				const around = this.steps.findIndex(({ command }) => command === one);
				if (around >= 0 && isEach(this.steps[around])) return by(await this.fed(around), given);
			}
			return null;
		}
		const [, name, rest] = /^\$\{?(\w+)\}?(?!:)(.*)$/s.exec(text) ?? [];
		if (!name) return this.ofEnvironment(word, at);
		const isIt = (one: string) => one.toLowerCase() === `$${name}`.toLowerCase();
		const from = this.steps.findLastIndex((one, n) => n < at && (isIt(one.command.sets) || (isIt(one.first?.text ?? "") && one.args[0]?.toLowerCase() === "in")));
		if (from < 0 || this.steps.slice(0, at).filter(({ command }) => isIt(command.sets)).length > 1) return null;
		let last = from;
		while (!this.isLast(last)) last = this.steps.findIndex((one, n) => n > last && one.command.depth === this.steps[from].command.depth && one.command.before === "|");
		return last < 0 ? null : by(await this.listed(last), rest);
	}

	private async listedThere(at: number): Promise<Files> {
		const step = this.steps[at];
		const { name, args, command, first, pieces } = step;
		if (command.calls.some((call) => /gettempfilename$/.test(call))) return [];
		if (command.value) {
			if (args[0]?.toLowerCase() !== "in" || !first?.text.startsWith("$")) return this.all(command.words, at);
			// `foreach ($f in Get-ChildItem *.log)` is read as one value.
			const lister = programName(pieces[1]?.text ?? "");
			return LISTS.test(lister) ? this.byLister({ ...step, name: lister, first: pieces[1], pieces: pieces.slice(2), args: args.slice(2), command: { ...command, value: false } }, at)
				: this.all(pieces.slice(1), at);
		}
		if (PASSES_THERE.test(name)) return this.fed(at);
		if (name === "new-temporaryfile") return [];
		if (isEach(step)) {
			const inner = this.steps.filter((one) => one.command.in === command);
			return inner.every(({ first, args, command }) => command.value && !args.length && /^\$_(?:\.FullName)?$/i.test(first?.text ?? "")) ? this.fed(at) : null;
		}
		if (name === "join-path") {
			const own = optionsOf(step);
			const [folder, child, ...more] = [...own.of("path"), ...own.of("childpath"), ...own.plain];
			return !folder || !child || more.length || child.open ? null : this.of({ text: `${folder.text}\\${child.text}`, open: folder.open, quoted: true }, at);
		}
		if (/^(?:get-location|gl|pwd)$/.test(name)) return step.at;
		return LISTS.test(name) ? this.byLister(step, at) : null;
	}

	private async byLister(step: Step, at: number): Promise<Files> {
		const own = optionsOf(step);
		const named = [...own.of("path"), ...own.of("literalpath")];
		const lists = [...own.lists];
		if (!named.length) named.push(...lists.shift() ?? []);
		const isOfItems = /^(?:get-item|gi|resolve-path|rvpa)$/.test(step.name);
		const patterns = [...own.of("filter"), ...own.of("include"), ...isOfItems ? [] : lists.flat()];
		const isDeep = own.has("recurse") || own.has("depth") || own.has("s");
		if (!named.length && step.command.before === "|") return this.fed(at);
		if (patterns.some(({ open }) => open)) return null;
		const all: string[] = [];
		for (const word of named.length ? named : [{ text: ".", open: false, quoted: false }]) {
			const [, folder = "", last] = /^(.*[\\/])?(.*)$/s.exec(word.text) ?? [];
			const isAll = /[*?]/.test(last);
			const only = patterns.length ? patterns.map(({ text }) => text) : isAll && isDeep ? [last] : [];
			const files = await this.of(isAll && only.length ? { ...word, text: folder || "." } : word, at);
			if (!files) return null;
			const [folders, others] = [files.filter(isFolder), files.filter((path) => !isFolder(path))];
			if (isOfItems || (isAll && !only.length)) all.push(...files);
			else {
				const fits = only.length ? fitsOne(only, true) : () => true;
				// It doesn't show what is hidden, as `.git` is.
				const found = below(folders, (one) => fits(one.name) && (own.has("force") || one.name !== ".git"), isDeep && only.length ? Infinity : 1);
				if (!found) return null;
				all.push(...others, ...found, ...this.origins(folders));
			}
		}
		return all;
	}
}

const fitsPath = (pattern: string): (path: string) => boolean => {
	try {
		const fits = new RegExp(`^${globPattern(pattern)}(?:/|$)`, onWindows ? "i" : "");
		return (path) => fits.test(path);
	} catch {
		return () => true;
	}
};
export const isThere = (path: string) => isFar(path) || entryAt(path) !== undefined;
