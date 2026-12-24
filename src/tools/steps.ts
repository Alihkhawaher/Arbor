/** The commands of a line as programs that run: without what stands before them, with those in a shell's own text, and where. */

import { homedir } from "node:os";
import { readdirSync, statSync } from "node:fs";
import { join, parse, resolve } from "node:path";
import { entryAt, isFar, leadsFar, onWindows, pathFor, realPath } from "./files";
import { ofGitBash } from "./shells";
import { globPattern } from "./ignore";
import { commandsOf, type Command, type Piece } from "./line";
import type { Shell } from "./reading";
import { FETCHES, GOES, has, hasLetter, isKnown, LEADS, ofGit, OTHER_NAMES, programName, RESERVED, set, SHELLS, STARTERS } from "./words";

export interface Step {
	name: string; // The program, as `programName` gives it. Empty: only something is written.
	first: Piece | null;
	pieces: Piece[]; // What follows it.
	args: string[]; // The same as texts.
	before: Piece[]; // `sudo`, `A=1`: what stood before it.
	command: Command;
	shell: Shell;
	at: string[]; // The folders it may run in. None: only the shell knows.
	/** Something else gives it more files, as `xargs` and `find` do: the folders they are in, none when only the shell knows. */
	given: string[] | null;
	inner: boolean; // It is a shell whose code was read, and its commands follow.
	blind: boolean; // It is a shell with code that can't be read here.
	goes: string[] | null; // Of a `cd`: the folders it may lead to, null when only the shell knows.
	changed: Set<string>; // Variables that have another value here than outside.
	home: string; // The session's folder, which may be on another computer.
	drift: Drift; // What the line did to git before.
}

/** Another branch may be open than now, or git may have other settings. */
export type Drift = "" | "branch" | "settings";
export interface Steps { steps: Step[]; sure: boolean; words: number; changed: Set<string>; home: string; drift: Drift }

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

/** Whether a shell gets code that isn't in the line: from a pipe, out of another command, or packed up. */
function isBlind({ name, args, pieces, command, shell }: Step, code: string | undefined, earlier: Step[]): boolean {
	const isPower = name === "powershell" || name === "pwsh";
	const runs = name === "iex" || name === "invoke-expression";
	if (!SHELLS.has(name) && !runs && name !== "eval") return false;
	if (isPower && args.some((arg) => /^[-/]e(?:nc?|c|nco\w*)?$/i.test(arg))) return true;
	const isPiped = command.fed && !command.reads.length && !command.texts.length;
	if (code === undefined || code === "-") return isPiped && (runs || code === "-" || !args.some((arg) => !/^[-/+]./.test(arg)) || (!isPower && hasLetter(args, "s")));
	if (!pieces.some(({ open }) => open)) return false;
	if (runs) return /^\s*["'&.{]*\s*[$(@]|\$?\(\)/.test(code);
	// `eval "$(ssh-agent)"` is how a program sets itself up.
	return shell !== "cmd" && code.includes("$()") && earlier.some((step) => step.command.depth > command.depth && FETCHES.has(step.name));
}

/** Where a `cd` or `popd` leads. `been`: the folders the line was in before. */
function goesTo(step: Step, been: string[]): string[] | null {
	const { shell, pieces, args, at, name, first } = step;
	const back = been.length ? [...new Set([...been, ...at])] : null;
	if (name.startsWith("pop")) return back ?? at;
	const to = pieces.findLast((piece) => !/^-.|^\/d$/i.test(piece.text));
	if (args.some((arg) => /^(?:[-+]|[-+]\d+)$/.test(arg)) && shell !== "cmd") return back;
	if (!to && name.startsWith("push")) return shell === "bash" ? back : at;
	// In quotes `cd` is none of cmd's own: it stays where it is.
	if (shell === "cmd" && (!to || first?.quoted)) return at;
	// Windows PowerShell stays, PowerShell 7 goes home.
	const there = filesOf(to ?? "~", step, true);
	const mayStay = (shell === "powershell" && !to) || (shell === "cmd" && /^[a-z]:/i.test(to?.text ?? "") && !has(args, "/d /D"));
	return there && mayStay ? [...new Set([...there, ...at])] : there;
}

/** `$c = 'Remove-Item'; & $c a`: the words of a variable that got them in the same line. */
function saidBefore(command: Command, shell: Shell, steps: Step[]): Command {
	const [word, ...rest] = command.words;
	const [, name] = /^\$\{?(\w+)\}?$/.exec(word?.text ?? "") ?? [];
	if (!name || command.value || shell === "cmd") return command;
	const value = steps.flatMap(({ command: { sets, words }, before }) => (shell === "bash"
		? before.filter(({ text }) => text.startsWith(`${name}=`)).map((one) => ({ ...one, text: one.text.slice(name.length + 1) }))
		: sets.toLowerCase() === `$${name}`.toLowerCase() && words.length === 1 ? words : [])).at(-1);
	if (!value || value.open) return command;
	const words = shell === "bash" ? value.text.split(/\s+/) : [value.text];
	return { ...command, words: [...words.map((text): Piece => ({ text, open: false, quoted: false })), ...rest] };
}

export function stepsOf(line: string, shell: Shell, folder: string): Steps {
	const all: Steps = { steps: [], sure: true, words: 0, changed: changedIn(line, shell), home: realPath(folder), drift: "" };
	read(line, shell, [folder], 0, all, null);
	return all;
}

function read(line: string, shell: Shell, folders: string[], depth: number, all: Steps, given: Step["given"]): void {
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
	const been = new Set<string>();
	for (const command of commands) {
		// After `cd a && ` it is there; after `;` it may have stayed.
		if (gone) at = command.before === "&&" ? gone.to : [...new Set([...gone.to, ...gone.before])];
		if (at.length > MOST_FOLDERS) at = [];
		gone = null;
		const step = add(saidBefore(command, shell, all.steps), shell, at, all, given);
		if (GOES.has(step.name)) {
			const there = step.goes = goesTo(step, [...been]);
			const sure = there?.length === 1 && command.depth === 1 && ["", ";"].includes(command.before) && isFolder(there[0]);
			gone = !there ? { to: [], before: [] } : { to: there, before: sure ? [] : at };
			for (const folder of at) been.add(folder);
			if (!there) at = [];
			continue;
		}
		readInside(step, depth, all);
	}
}

function add(command: Command, shell: Shell, at: string[], all: Steps, given: Step["given"]): Step {
	const step = stepOf(command, shell, at, all, given);
	all.steps.push(step);
	all.drift = driftOf(step);
	return step;
}

const SETS = /^(?:push|remote|branch|url|include\w*|core\.(?:worktree|bare|sshcommand))\b/i;
/** What git's settings and the open branch are after this step. */
function driftOf({ name, args, before, pieces, command, drift }: Step): Drift {
	if (drift === "settings" || command.sets.toLowerCase().startsWith("$env:git_")
		|| (/^(?:|export|set|env)$/.test(name) && [...before, ...pieces].some(({ text }) => /^GIT_\w+=/.test(text)))) return "settings";
	if (name === "gh") return /\b(?:checkout|clone|fork)\b/.test(args.slice(0, 2).join(" ")) ? "branch" : drift;
	if (name !== "git") return drift;
	const [sub, rest] = ofGit(args);
	const names = rest.filter((arg) => !arg.startsWith("-"));
	const reads = has(rest, "--get --get-all --get-regexp --list -l") || /^(?:get|list)$/.test(names[0] ?? "");
	if (sub === "config" && !reads && (names.some((one) => SETS.test(one)) || has(rest, "-e --edit"))) return "settings";
	if ((sub === "branch" && rest.some((arg) => /^(?:-u|--set-up|--unset-up|--edit)/.test(arg))) || (sub === "remote" && names[0] === "rename")) return "settings";
	const moves = sub === "branch" ? rest.some((arg) => /^(?:-[a-z]*[mf]|--move|--force)/i.test(arg))
		: /^(?:checkout|switch|symbolic-ref|init|clone|bisect)$/.test(sub) || (sub === "stash" && names[0] === "branch");
	return moves ? "branch" : drift;
}

type Around = Pick<Step, "changed" | "home" | "drift">;
function stepOf(command: Command, shell: Shell, at: string[], { changed, home, drift }: Around, given: Step["given"]): Step {
	const program = programIn(command.words, shell);
	const [first = null, ...pieces] = command.words.slice(program);
	const before = command.words.slice(0, program);
	const isFed = before.some((word) => programName(word.text) === "xargs") || (command.fed && shell === "powershell");
	return {
		name: first && !command.value ? nameOf(first.text, shell) : "", first, pieces, args: pieces.map((piece) => piece.text), before,
		command, shell, at, given: given ?? (isFed ? at : null), inner: false, blind: false, goes: null, changed, home, drift,
	};
}

const alone = (command: Command, words: Piece[]): Command => ({ ...command, words, writes: [], reads: [], calls: [], texts: [], fed: false });
const OF_VALUE = set("-p --package --from --with --python --filter -F --cwd --dir -C --prefix -w --workspace workspace -e");

/** A step with what `npx`, `pnpm exec` and their kin start, as a step of its own: `npx prisma migrate reset`. */
export function withStarted(step: Step): Step[] {
	const all = [step];
	for (let last = step; LEADS[last.name] && !last.inner; last = all.at(-1) as Step) {
		const { args, pieces, command, shell, name } = last;
		const verbs = LEADS[name];
		let [at, isSure] = [0, !verbs.size];
		for (; at < args.length; at++) {
			if (verbs.has(args[at])) isSure = true;
			else if (OF_VALUE.has(args[at])) at++;
			else if (!args[at].startsWith("-") && args[at] !== "run") break;
		}
		if (at >= args.length) break;
		// `npx -c 'vsce publish'`, `prisma@5`, `@vscode/vsce@latest`.
		const [first, ...more] = /^(?:-c|--call)$/.test(args[at - 1]) ? args[at].split(" ") : [args[at]];
		const plain = first.replace(/(?<=.)@[^/\\]*$/, "");
		const text = OTHER_NAMES[plain] ?? plain;
		// `yarn install` is yarn's own, `yarn vercel` isn't.
		if (!isSure && !isKnown(programName(text))) break;
		all.push(stepOf(alone(command, [text, ...more].map((text) => ({ ...pieces[at], text })).concat(pieces.slice(at + 1))), shell, last.at, last, last.given));
	}
	return all;
}

/** The commands within a command: the code of a shell, and what `find` starts for the files it finds. */
function readInside(step: Step, depth: number, all: Steps): void {
	const { name, command, shell, at, args, pieces } = step;
	const code = codeOf(step);
	const texts = code ? [code] : SHELLS.has(name) ? command.texts.map((text): [string, Shell] => [text, "bash"]) : [];
	step.inner = texts.length > 0;
	step.blind = isBlind(step, code?.[0], all.steps);
	for (const text of texts) read(...text, at, depth + 1, all, step.given);
	if (name === "git") {
		const [sub, rest] = ofGit(args);
		const code = /^(?:(?:-q|--quiet) )?foreach (?:(?:-q|--quiet|--recursive) )*(.+)$/s.exec(rest.join(" "));
		// In a folder of each submodule: no checkpoint holds what is in there.
		if (sub === "submodule" && code) read(code[1], "bash", [], depth + 1, all, null);
	}
	if (name !== "find" && name !== "fd") return;
	for (let from = args.findIndex(isExec); from >= 0; ) {
		const end = args.findIndex((arg, n) => n > from && /^[;+]$/.test(arg));
		const words = pieces.slice(from + 1, end < 0 ? undefined : end);
		readInside(add(alone(command, words), shell, at, all, lookedIn(step)), depth, all);
		from = end < 0 ? -1 : args.findIndex((arg, n) => n > end && isExec(arg));
	}
}

const isExec = (arg: string) => /^(?:-exec|-execdir|-ok|-okdir|-x|-X|--exec|--exec-batch)$/.test(arg);

/** Where `find` looks. None: only the shell knows. */
function lookedIn(step: Step): string[] {
	const { name, args, pieces } = step;
	const options = name === "fd" ? args.findIndex(isExec) : args.findIndex((arg) => /^(?:-(?![HLP]$)|[(!])/.test(arg));
	const named = pieces.slice(0, options).filter(({ text }) => !text.startsWith("-")).map((piece) => filesOf(piece, step));
	if (named.includes(null)) return [];
	const there = named.flatMap((some) => some ?? []).filter((path) => isFar(path) || entryAt(path));
	return there.length ? there : step.at;
}

export function isFolder(path: string): boolean {
	try {
		return !leadsFar(path) && statSync(path).isDirectory();
	} catch {
		return false;
	}
}

/** Variables whose value is known before the command runs. */
const KNOWN = ["HOME", "USERPROFILE", "TMPDIR", "TEMP", "TMP", "PWD", "CD"];
const USED = new RegExp("(?:\\$(?:env:)?<>\\b|\\$\\{(?:env:)?<>\\}|%<>%)(?!(?:\\s*,\\s*\\$[\\w:]+){0,5}\\s*(?:[-+*/%]|\\?\\?)?=(?!=)|\\s+in\\b)"
	.replaceAll("<>", `(?:${KNOWN.join("|")})`), "gi");

/** What may give any variable a value: a file that runs in the same shell, and a name that isn't written out, as when `.env` is read. */
const SETS_ANY = [
	/(?:^|[;&|({\n])[ \t]*(?:source|\.|call)[ \t]/i, /\.(?:ps1|psm1|bat|cmd)\b/i, /\benv[ \t]+-i\b/,
	/\b(?:export|declare|typeset|readonly|local|read|unset|eval|mapfile|readarray|printf[ \t]+-v)\b(?:[ \t]+[^\s;&|=$`"']+(?:=(?:"[^"]*"|'[^']*'|[^\s"';&|]*))?){0,50}[ \t]+["']?[^\s=;&|]*[$`]/,
	/(?<!\$\{?)\benv:[\\/]?(?=["'\s;)]|$|\w*[$*?`({])/i, /SetEnvironmentVariable\(\s*(?!["']\w+["']\s*,)/i, /\bset\s+"?[^\s=&|]*[%!]/i,
];

/** Those of them that a line may change: it names them where it doesn't read them, also in quotes or with signs that say nothing there. */
function changedIn(line: string, shell: Shell): Set<string> {
	if (SETS_ANY.some((sets) => sets.test(line))) return new Set(KNOWN);
	const rest = line.replace(USED, " ");
	const bare = rest.replace(/[\\`^]\r?\n|[\\`^'"]/g, "");
	return new Set(KNOWN.filter((name) => [rest, bare].some((text) => new RegExp(`\\b${name}\\b`, shell === "bash" ? "" : "i").test(text))));
}

/** What a variable at a word's beginning stands for. Null: only the shell knows, or it is empty. */
function valueOf(sign: string, { shell, changed }: Pick<Step, "shell" | "changed">): string | null {
	const isEnv = /^\$\{?env:/i.test(sign);
	const written = sign.replace(/^\$\{?(?:env:)?|[%}]/gi, "");
	const name = shell === "bash" ? written : written.toUpperCase();
	if (!KNOWN.includes(name) || changed.has(name) || (sign[0] === "%") !== (shell === "cmd") || (isEnv && shell !== "powershell")) return null;
	if (shell === "powershell" && !isEnv) return name === "HOME" ? homedir() : name === "PWD" ? "." : null;
	if (name === (shell === "cmd" ? "CD" : "PWD")) return isEnv ? null : ".";
	// Git Bash gives itself one.
	return process.env[name] || (name === "HOME" && shell === "bash" && onWindows ? homedir() : null);
}

const LONGEST = 4_000; // No path is longer.

/** The files that a word may mean, by a pattern those that are there. Null: only the shell knows. `goes`: it is for `cd`, which goes back
 * from a link to where that stands. */
export function filesOf(word: Piece | string, step: Pick<Step, "at" | "shell" | "changed">, goes = false): string[] | null {
	const { at, shell } = step;
	const piece = typeof word === "string" ? { text: word, open: /[$`]|%\w+%/.test(word), quoted: false } : word;
	let name = piece.text;
	if (name.length > LONGEST) return null;
	const isText = shell === "bash" && piece.quoted;
	if (piece.open) {
		const [sign = ""] = /^(?:\$(?:env:)?\w+|\$\{(?:env:)?\w+\}|%\w+%)(?=$|[\\/])/i.exec(name) ?? [];
		const value = sign && valueOf(sign, step);
		const rest = name.slice(sign.length);
		// Without quotes bash makes two words of one with a space.
		if (value === null || /[$%`{(]/.test(rest) || (shell === "bash" && !isText && /\s/.test(value))) return null;
		name = value + rest;
	}
	name = name.replace(/^(?:Microsoft\.PowerShell\.Core\\)?FileSystem::/i, "");
	if (shell === "bash") name = ofGitBash(name);
	if (/^~(?=$|[\\/])/.test(name)) {
		if (step.changed.has("HOME")) return null;
		name = homedir() + name.slice(1);
	}
	if (!at.length && !parse(name).root) return null;
	// What a pattern finds may be a link, and Bash goes up from where that leads.
	const [, folders, rest] = (shell === "bash" && !isText && /^(.*?[*?[].*?)[\\/]+(\.\.(?:[\\/].*)?)$/s.exec(name)) || [];
	if (rest) {
		const there = filesOf({ ...piece, open: false, text: folders }, step);
		return there && filesOf({ ...piece, open: false, text: rest }, { ...step, at: there });
	}
	const isPattern = (/[*?]/.test(name) && !(isText && !onWindows)) || (shell !== "cmd" && !isText && /\[.+\]/.test(name));
	// `{}` of `xargs` and `find`, and `~ana`: something else is meant, unless there is such a file.
	const isOther = shell !== "cmd" && /\{\}|^~/.test(name);
	const all = new Set<string>();
	for (const folder of at.length ? at : [homedir()]) {
		const path = pathFor(goes ? "" : shell, folder, name);
		const found = isPattern ? matching(path, shell) : [path];
		if (!found || (isOther && !isFar(path) && !entryAt(path))) return null;
		// What a pattern with brackets doesn't fit, the shell takes as it stands: `app/[id]/new.ts`.
		for (const one of found.length || !name.includes("[") ? found : [path]) all.add(one);
	}
	return [...all];
}

const MOST = 2_000;
/** What is there by a pattern. Null when it is too much to look through, or can't be read. `links` gets those that it goes through or ends
 * at, and the folder above where an older shell takes `.*` for `..`, too: for a look at what is read, which may be much more. */
export function matching(path: string, shell: Shell, links?: string[]): string[] | null {
	if (isFar(path)) return [path];
	const { root } = parse(path);
	let found = [root];
	for (const part of path.slice(root.length).split(/[\\/]/).filter(Boolean)) {
		if (part === "**" && !links) return null;
		if (!(shell === "cmd" ? /[*?]/ : /[*?]|\[.+\]/).test(part)) {
			found = found.map((folder) => join(folder, part));
			continue;
		}
		let fits: RegExp;
		try {
			fits = new RegExp(`^${globPattern(shell === "bash" ? part : part.replace(/\.\*$/, "*"))}$`, onWindows ? "is" : "s");
		} catch {
			return null;
		}
		if (/\[\[[:.=]/.test(part)) return null; // `[[:digit:]]`.
		// A folder's own name may have brackets.
		const next = part.includes("[") ? found.map((folder) => join(folder, part)).filter(entryAt) : [];
		const isShown = (name: string) => shell !== "bash" || part.startsWith(".") || !name.startsWith(".");
		for (const folder of found) {
			if (leadsFar(folder)) return null;
			try {
				for (const entry of readdirSync(folder, { withFileTypes: true })) {
					if (!isShown(entry.name) || !fits.test(entry.name)) continue;
					next.push(resolve(folder, entry.name));
					if (entry.isSymbolicLink()) links?.push(resolve(folder, entry.name));
				}
			} catch {} // It isn't there, or can't be read: the shell finds nothing there either.
			if (links && shell === "bash" && part.startsWith(".") && fits.test("..")) links.push(resolve(folder, ".."));
			if (next.length > (links ? 25 * MOST : MOST)) return null;
		}
		found = next;
	}
	return found;
}
