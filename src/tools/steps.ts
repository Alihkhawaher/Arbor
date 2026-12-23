/** The commands of a line as programs that run: without what stands before them, with those in a shell's own text, and where. */

import { homedir, tmpdir } from "node:os";
import { readdirSync, statSync } from "node:fs";
import { join, parse, resolve } from "node:path";
import { isFar, onWindows, pathOf } from "./files";
import { commandsOf, type Command, type Piece } from "./line";
import type { Shell } from "./reading";
import { GOES, programName, RESERVED, set, SHELLS, STARTERS } from "./words";

export interface Step {
	name: string; // The program, as `programName` gives it. Empty: only something is written.
	first: Piece | null;
	pieces: Piece[]; // What follows it.
	args: string[]; // The same as texts.
	before: Piece[]; // `sudo`, `A=1`: what stood before it.
	command: Command;
	shell: Shell;
	at: string[]; // The folders it may run in. None: only the shell knows.
	more: boolean; // Something else gives it more words.
	inner: boolean; // It is a shell whose code was read, and its commands follow.
}

export interface Steps { steps: Step[]; sure: boolean; words: number }

const DEEPEST = 5; // Code within code within code.
/** More than that nobody writes, and Arbor doesn't look through: it asks. */
export const MOST_WORDS = 4_000;
const MOST_FOLDERS = 8;
const isSetting = (word: string) => /^[A-Za-z_]\w*\+?=/.test(word);

/** Where the program is in these words. */
function programIn(words: Piece[], shell: Shell): number {
	let at = 0;
	while (at < words.length) {
		const word = words[at].text;
		if (shell === "cmd" && /^@?if$/i.test(word)) {
			// `if not exist a del a`, `if a==b del a`, `if a equ b del a`.
			for (at++; /^(?:not|\/i)$/i.test(words[at]?.text ?? ""); ) at++;
			const what = words[at]?.text ?? "";
			at += /^(?:exist|defined|errorlevel)$/i.test(what) ? 2 : /==./.test(what) ? 1 : 3;
			continue;
		}
		const starter = STARTERS[programName(word)];
		if (starter) {
			const values = set(starter[0]);
			let own = starter[1];
			for (at++; at < words.length; at++) {
				const { text } = words[at];
				if (values.has(text)) at++;
				else if (!text.startsWith("-") && !isSetting(text) && own-- <= 0) break;
			}
		} else if (RESERVED.has(word) || isSetting(word)) at++;
		else break;
	}
	return Math.min(at, words.length);
}

/** cmd takes `@` before a command for "don't show it". */
const nameOf = (word: string, shell: Shell) => programName(shell === "cmd" ? word.replace(/^@/, "") : word);

const spoken = (text: string) => (/[\s"&|<>()]/.test(text) || !text ? `"${text}"` : text);

/** The code that a shell gets in its words, and the shell that reads it. */
function codeOf({ name, args, shell, pieces }: Step): [code: string, shell: Shell] | null {
	const from = (at: number) => args.slice(at).join(" ");
	if (name === "eval" || ((name === "iex" || name === "invoke-expression") && args.length)) return [from(/^-c/i.test(args[0]) ? 1
		: 0), shell];
	if (name === "cmd") {
		const at = args.findIndex((arg) => /^\/{1,2}[ckr]/i.test(arg));
		if (at < 0) return null;
		const rest = pieces.slice(at + 1).map(({ text, quoted }) =>
			(args.length - at === 2 ? text : quoted ? `"${text}"` : spoken(text)));
		return [[args[at].replace(/^\/{1,2}[ckr]/i, ""), ...rest].join(" "), "cmd"];
	}
	if (name === "powershell" || name === "pwsh") {
		const at = args.findIndex((arg) => /^[-/]c(?:o|$)/i.test(arg));
		if (at >= 0) return [from(at + 1), "powershell"];
		const values = /^-(?:ex|ep|ou|of|in|if|w|wd|wo|v|ve|se|cu|p)/i;
		for (let at = 0; at < args.length; at++) {
			if (!args[at].startsWith("-")) return name === "powershell" ? [from(at), "powershell"] : null;
			if (/^-f/i.test(args[at])) return null;
			if (values.test(args[at])) at++;
		}
		return null;
	}
	if (!SHELLS.has(name)) return null;
	const at = args.findIndex((arg) => /^-[a-z]*c[a-z]*$/i.test(arg));
	const code = at < 0 ? undefined : args.slice(at + 1).find((arg) => !/^[-+]/.test(arg));
	return code === undefined ? null : [code, "bash"];
}

export function stepsOf(line: string, shell: Shell, folder: string): Steps {
	const all: Steps = { steps: [], sure: true, words: 0 };
	read(line, shell, [folder], 0, all);
	return all;
}

function read(line: string, shell: Shell, folders: string[], depth: number, all: Steps): void {
	if (depth > DEEPEST) {
		all.sure = false;
		return;
	}
	const { commands, sure } = commandsOf(line, shell);
	all.sure &&= sure;
	all.words += commands.reduce((sum, command) => sum + command.words.length, 0);
	if (all.words > MOST_WORDS) return;
	let at = folders;
	let gone: { to: string[]; before: string[] } | null = null;
	for (const command of commands) {
		// After `cd a && ` it is there; after `;` it may have stayed.
		if (gone) at = command.before === "&&" ? gone.to : [...new Set([...gone.to, ...gone.before])];
		if (at.length > MOST_FOLDERS) at = [];
		gone = null;
		const program = programIn(command.words, shell);
		const [first = null, ...pieces] = command.words.slice(program);
		const before = command.words.slice(0, program);
		const step: Step = {
			name: first && !command.value ? nameOf(first.text, shell) : "", first, pieces, args: pieces.map((piece) => piece.text),
				before, command, shell, at, inner: false,
			more: before.some((word) => programName(word.text) === "xargs") || (command.fed && shell === "powershell"),
		};
		all.steps.push(step);
		// In quotes `cd` is none of cmd's own: it stays where it is.
		if (GOES.has(step.name) && !(shell === "cmd" && first?.quoted)) {
			const to = pieces.findLast((piece) => !/^-|^\/d$/i.test(piece.text));
			const there = to ? filesOf(to, step) : [];
			const sure = there?.length === 1 && command.depth === 1 && ["", ";"].includes(command.before) && isFolder(there[0]);
			gone = !there ? { to: [], before: [] } : { to: there.length ? there : at, before: sure ? [] : at };
			if (!there) at = [];
			continue;
		}
		if (/^pop(d|-location)$/.test(step.name)) at = [...new Set([...at, ...folders])];
		const code = codeOf(step);
		const texts = code ? [code] : SHELLS.has(step.name) ? command.texts.map((text): [string, Shell] => [text, "bash"]) : [];
		step.inner = texts.length > 0;
		for (const text of texts) read(...text, at, depth + 1, all);
	}
}

export function isFolder(path: string): boolean {
	try {
		return !isFar(path) && statSync(path).isDirectory();
	} catch {
		return false;
	}
}

const HOME = /^(?:~|\$HOME|\$\{HOME\}|\$env:USERPROFILE|\$\{env:USERPROFILE\}|%USERPROFILE%)(?=$|[\\/])/i;
const TEMP = /^(?:\$\{?(?:env:)?(?:TMPDIR|TEMP|TMP)\}?|%TE?MP%)(?=$|[\\/])/i;
const HERE = /^(?:\$\{?PWD\}?|%CD%)(?=$|[\\/])/i;

/** The files that a word may mean, with `*` those that are there. Null: only the shell knows. */
export function filesOf(word: Piece | string, { at, shell }: Pick<Step, "at" | "shell">): string[] | null {
	const piece = typeof word === "string" ? { text: word, open: false, quoted: false } : word;
	let name = piece.text.replace(HERE, ".");
	if (piece.open || name.startsWith("~")) name = name.replace(HOME, () => homedir()).replace(TEMP, () => tmpdir());
	if (piece.open && /[$%`{(]/.test(name)) return null;
	name = name.replace(/^(?:Microsoft\.PowerShell\.Core\\)?FileSystem::/i, "");
	if (!at.length && !parse(name).root) return null;
	const isPattern = /[*?]/.test(name) && !(shell === "bash" && piece.quoted && !onWindows);
	const all = new Set<string>();
	for (const folder of at.length ? at : [homedir()]) {
		const path = pathOf(folder, name);
		if (!isPattern) all.add(path);
		else {
			const found = matching(path);
			if (!found) return null;
			for (const one of found) all.add(one);
		}
	}
	return [...all];
}

const MOST = 2_000;
/** What is there by a name with `*`. Null when it is too much to look through. */
function matching(path: string): string[] | null {
	if (isFar(path)) return [path];
	const { root } = parse(path);
	let found = [root];
	for (const part of path.slice(root.length).split(/[\\/]/).filter(Boolean)) {
		if (part === "**") return null;
		if (!/[*?]/.test(part)) {
			found = found.map((folder) => join(folder, part));
			continue;
		}
		const text = part.replace(/\.\*$/, "*").replace(/[.+^${}()|[\]\\]/g, "\\$&").replaceAll("?", ".").replace(/\*+/g, ".*");
		const fits = new RegExp(`^${text}$`, onWindows ? "is" : "s");
		const next: string[] = [];
		for (const folder of found) {
			try {
				for (const name of readdirSync(folder)) if (fits.test(name)) next.push(resolve(folder, name));
			} catch {} // It isn't there, or can't be read: the shell finds nothing there either.
			if (next.length > MOST) return null;
		}
		found = next;
	}
	return found;
}
