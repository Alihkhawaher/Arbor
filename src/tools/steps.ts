/** The commands of a line as programs that run: without what stands before them, with those in a shell's own text, and where. */

import { homedir } from "node:os";
import { readdirSync, type Stats } from "node:fs";
import { basename, join, parse, resolve } from "node:path";
import { entryAt, isFar, isFolder, isInside, leadsFar, onWindows, pathsFor, realPath } from "./files";
import { ofGitBash } from "./shells";
import { globPattern } from "./ignore";
import { commandsOf, type Command, type Piece } from "./line";
import type { Hands, Shell } from "./reading";
import { DELETERS, FETCHES, GOES, has, hasLetter, isKnown, LEADS, ofGit, OTHER_NAMES, programName, RESERVED, set, SHELLS, STARTERS } from "./words";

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
	comes?: Hands; // Behind `|` in PowerShell: what that gives it.
	inner: boolean; // It is a shell whose code was read, and its commands follow.
	blind: boolean; // It is a shell with code that can't be read here.
	by: Step | null; // The shell whose code this stands in: it may get what comes to that one.
	from?: Step; // The `find` that starts it for what it finds.
	goes: string[] | null; // Of a `cd`: the folders it may lead to, null when only the shell knows.
	changed: Set<string>; // Variables that have another value here than outside.
	home: string; // The session's folder, which may be on another computer.
	drift: Drift; // What the line did to git before.
	/** Folders that the line made before, and the names it gave to some that are elsewhere: links and drives. */
	dirs: string[];
	linked: string[];
	ran: boolean; // Something ran before that may have made a link that isn't seen.
}

/** Another branch may be open than now, or git may have other settings. */
export type Drift = "" | "branch" | "settings";
type Around = Pick<Step, "changed" | "home" | "drift" | "dirs" | "linked" | "ran">;
export interface Steps extends Around { steps: Step[]; sure: boolean; words: number }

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

/** Whether a shell gets code that isn't in the line: from a pipe, out of another command, or packed up. It is the last of these steps. */
function isBlind({ name, args, pieces, command, shell }: Step, code: string | undefined, steps: Step[]): boolean {
	const earlier = () => steps.slice(0, -1); // Without itself.
	// `& ([scriptblock]::Create((irm ...)))`, `bash <(curl ...)`.
	if (command.calls.includes("[scriptblock]::create") && fetches(earlier(), command.depth)) return true;
	if (command.fromInner && (SHELLS.has(name) || /^(?:source|\.)$/.test(name)) && fetches(earlier(), command.depth)) return true;
	const isPower = name === "powershell" || name === "pwsh";
	const runs = name === "iex" || name === "invoke-expression";
	if (!SHELLS.has(name) && !runs && name !== "eval") return false;
	if (isPower && args.some((arg) => /^[-/]e(?:nc?|c|nco\w*)?$/i.test(arg))) return true;
	const isPiped = command.fed && !command.reads.length && !command.texts.length;
	if (code === undefined || code === "-") return isPiped && (runs || code === "-" || !args.some((arg) => !/^[-/+]/.test(arg)) || (!isPower && hasLetter(args, "s")));
	if (!pieces.some(({ open }) => open)) return false;
	if (runs) return /^\s*["'&.{]*\s*[$(@]|\$?\(\)/.test(code);
	// `eval "$(ssh-agent)"` is how a program sets itself up.
	if (shell !== "cmd" && code.includes("$()") && fetches(earlier(), command.depth)) return true;
	// `x=$(curl ...); eval "$x"`.
	return [...code.matchAll(/\$\{?(\w+)/g)].some(([, name]) => steps.some((step, n) =>
		step.before.some(({ text, open }) => open && text.startsWith(`${name}=`)) && fetches(steps.slice(0, n), step.command.depth)));
}

/** Options of every cmdlet that have a value: `-ErrorAction Stop`, `-ea 0`; and `-StackName`. */
const OF_CMDLET = /^-(?:e(?:a|v|rror\w*)|w(?:a|v|arning\w*)|i(?:nfa|v|nformation\w*)|o(?:v|b|ut\w*)|p(?:v|ipeline\w*)|st\w*)$/i;
/** Where a `cd` or `popd` leads. `been`: the folders the line was in before. */
function goesTo(step: Step, been: string[]): string[] | null {
	const { shell, pieces, args, at, name, first } = step;
	const back = been.length ? [...new Set([...been, ...at])] : null;
	if (name.startsWith("pop")) return back ?? at;
	const to = pieces.findLast((piece, n) => !/^-.|^\/d$/i.test(piece.text) && !(shell === "powershell" && OF_CMDLET.test(args[n - 1] ?? "")));
	if (args.some((arg) => /^(?:[-+]|[-+]\d+)$/.test(arg)) && shell !== "cmd") return back;
	if (!to && name.startsWith("push")) return shell === "bash" ? back : at;
	// In quotes `cd` is none of cmd's own: it stays where it is.
	if (shell === "cmd" && (!to || first?.quoted)) return at;
	// Windows PowerShell stays, PowerShell 7 goes home.
	const there = filesOf(to ?? "~", step);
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
	return Object.assign(command, { words: [...words.map((text): Piece => ({ text, open: false, quoted: false })), ...rest] }); // Others stand in this one.
}

export function stepsOf(line: string, shell: Shell, folder: string): Steps {
	const all: Steps = { steps: [], sure: true, words: 0, changed: changedIn(line, shell), home: realPath(folder), drift: "", dirs: [], linked: [], ran: false };
	read(line, shell, [folder], 0, all, null);
	return all;
}

function read(line: string, shell: Shell, folders: string[], depth: number, all: Steps, given: Step["given"], by: Step | null = null): void {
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
		step.by = by;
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
	const inner = step.name === "git" && ofGit(step.args)[0] === "push" ? within(all.steps, command.depth) : [];
	if (inner.length && inner.every(({ name, args }) => name === "git" && ASKS_BRANCH.test(args.join(" ")))) {
		step.pieces = step.pieces.map((piece) => (/^(?:HEAD:)?\$\(\)$/.test(piece.text) ? { ...piece, open: false, text: piece.text.replace("$()", () => OPEN_BRANCH) } : piece));
		step.args = step.pieces.map(({ text }) => text);
	}
	all.steps.push(step);
	all.drift = driftOf(step);
	const [sub, rest] = step.name === "git" ? ofGit(step.args) : ["", []];
	const cloned = sub === "clone" ? [basename(rest.at(-1) ?? "", ".git")] : [];
	const made = /^(?:mkdir|md)$/.test(step.name) ? step.pieces : cloned;
	all.dirs = [...all.dirs, ...made.flatMap((piece) => filesOf(piece, step) ?? [])];
	all.linked = [...all.linked, ...namesMadeBy(step, all.steps.some(({ name }) => DELETERS.has(name)))];
	all.ran ||= !!step.first && !GOES.has(step.name) && !MAKES_NONE.test(step.name);
	return step;
}

const MAKES_NONE = /^(?:echo|printf|mkdir|md|touch|rm|rmdir|rd|del|cat|ls|dir|pwd|test|true|sleep|export|set|grep|rg|head|tail|wc)$/;
/** `isFree`: something was deleted before, so that a link may take the place of a folder that is there now. */
function namesMadeBy(step: Step, isFree: boolean): string[] {
	const { name, args, pieces, at } = step;
	const isLink = /^(?:new-item|ni)$/.test(name) && args.some((arg) => /^(?:junction|symboliclink)$/i.test(arg));
	if (!isLink && !/^(?:ln|mklink|subst|new-psdrive|ndr|mount)$/.test(name) && !(name === "net" && args[0] === "use")) return [];
	const named = pieces.flatMap((piece) => filesOf(piece, step) ?? []);
	const paths = [...named, ...[...at, ...named.filter(isFolder)].flatMap((folder) => pieces.map(({ text }) => join(folder, basename(text))))]
		.filter((path) => !at.some((folder) => isInside(path, folder)));
	const drives = (/^(?:subst|new-psdrive|ndr|net|mount)$/.test(name) ? args : []).flatMap((arg) => /^([a-z]):?$/i.exec(arg)?.[1] ?? []).map((letter) => `${letter}:\\`);
	return [...drives, ...paths.filter((path) => isFree || entryAt(path)?.isSymbolicLink() !== false)];
}

const SETS = /^(?:push|remote|branch|url|include\w*|core\.(?:worktree|bare|sshcommand))\b/i;
/** What git's settings and the open branch are after this step. */
export function driftOf({ name, args, before, pieces, command, drift }: Step): Drift {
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

function stepOf(command: Command, shell: Shell, at: string[], { changed, home, drift, dirs, linked, ran }: Around, given: Step["given"]): Step {
	const program = programIn(command.words, shell);
	const [first = null, ...pieces] = command.words.slice(program);
	const before = command.words.slice(0, program);
	// `env -C web rm a`, `sudo -D web rm a`.
	const isEnv = before.some(({ text }) => programName(text) === "env");
	const to = before.findIndex(({ text }) => /^--chdir(?:=|$)/.test(text) || text === (isEnv ? "-C" : "-D"));
	const [option, folder] = [before[to], before[to + 1]];
	if (option) at = filesOf(option.text.includes("=") ? { ...option, text: option.text.slice(8) } : folder ?? "", { changed, home, dirs, linked, ran, at, shell }) ?? [];
	const isFed = before.some((word) => programName(word.text) === "xargs") || (command.fed && shell === "powershell");
	return {
		name: first && !command.value ? nameOf(first.text, shell) : "", first, pieces, args: pieces.map((piece) => piece.text), before,
		command, shell, at, given: given ?? (isFed ? at : null), inner: false, blind: false, by: null, goes: null, changed, home, drift, dirs, linked, ran,
	};
}

const alone = (command: Command, words: Piece[]): Command => ({ ...command, words, writes: [], reads: [], calls: [], texts: [], given: [], fed: false });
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
	for (const text of texts) read(...text, at, depth + 1, all, step.given, step);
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
		const started = add(alone(command, words), shell, at, all, lookedIn(step));
		started.from = step;
		readInside(started, depth, all);
		from = end < 0 ? -1 : args.findIndex((arg, n) => n > end && isExec(arg));
	}
}

/** The open branch, by its own command: `git push origin "$(git branch --show-current)"`. It stands in a step as this, not as something unknown. */
export const OPEN_BRANCH = "$(git branch --show-current)";
const ASKS_BRANCH = /^(?:branch --show-current|rev-parse --abbrev-ref (?:HEAD|@)|symbolic-ref (?:-q |--quiet )?--short (?:-q |--quiet )?HEAD)$/;

/** The commands whose results stand in the words of the next one. */
function within(steps: Step[], depth: number): Step[] {
	const from = steps.findLastIndex(({ command }) => command.depth <= depth);
	return steps.slice(from + 1);
}
const fetches = (steps: Step[], depth: number) => within(steps, depth).some(({ name }) => FETCHES.has(name));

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

/** The files that a word may mean, by a pattern those that are there. Null: only the shell knows. */
export function filesOf(word: Piece | string, step: Omit<Around, "drift"> & Pick<Step, "at" | "shell">): string[] | null {
	const { at, shell, dirs, linked, ran, home } = step;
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
	// What a pattern finds may be a link.
	if (!isText && /[*?[].*[\\/]\.\.(?:[\\/]|$)/s.test(name)) return null;
	const isPattern = (/[*?]/.test(name) && !(isText && !onWindows)) || (shell !== "cmd" && !isText && /\[.+\]/.test(name));
	// `{}` of `xargs` and `find`, and `~ana`: something else is meant, unless there is such a file.
	const isOther = shell !== "cmd" && /\{\}|^~/.test(name);
	const all = new Set<string>();
	/** Up from a folder it goes by the name only when that is an ordinary one now, which nothing before in the line can have put a link in place
	 * of. The one that the shell is in already can't be gone. */
	const isKnownFrom = (folder: string) => (path: string, found?: Stats) => !linked.some((one) => isInside(one, path)) && (shell !== "bash"
		|| ((!ran || isInside(path, folder)) && (found?.isDirectory() || found?.isSymbolicLink() || dirs.some((one) => isInside(path, one)))));
	const paths = (at.length ? at : [homedir()]).map((folder) => pathsFor(folder, name, home, isKnownFrom(folder)));
	if (paths.includes(null)) return null;
	for (const path of paths.flatMap((some) => some ?? [])) {
		const found = isPattern ? matching(path, shell) : [path];
		if (!found || (isOther && !isFar(path) && !entryAt(path))) return null;
		// What a pattern with brackets doesn't fit, the shell takes as it stands: `app/[id]/new.ts`.
		for (const one of found.length || !name.includes("[") ? found : [path]) all.add(one);
	}
	return [...all];
}

const MOST = 2_000;
/** Git Bash shows these as other signs: a folder `K` with U+F03A is `K:` to it, the drive. And Windows leaves out a dot or a space at the end. */
const TURNED = /[\uF000-\uF0FF]|[. ]$/;
/** Whether a name in this folder, given to a program of Git Bash, may lead elsewhere. Further down in a path it doesn't. */
export function leadsAstray(folder: string): boolean {
	try {
		return onWindows && !isFar(folder) && readdirSync(folder).some((name) => TURNED.test(name));
	} catch {
		return false; // It isn't there, or can't be read: nor by the shell.
	}
}

/** What is there by a pattern. Null when it is too much to look through, can't be read, or has names that Git Bash takes for others.
 * `links` gets those that it goes through or ends at, and the folder above where an older shell takes `.*` for `..`, too: for a look at
 * what is read, which may be much more. */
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
		const next = part.includes("[") ? found.map((folder) => join(folder, part)).filter((one) => entryAt(one)) : [];
		const isShown = (name: string) => shell !== "bash" || part.startsWith(".") || !name.startsWith(".");
		for (const folder of found) {
			if (leadsFar(folder)) {
				links?.push(folder);
				return null;
			}
			try {
				for (const entry of readdirSync(folder, { withFileTypes: true })) {
					if (onWindows && shell === "bash" && TURNED.test(entry.name)) return null;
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
