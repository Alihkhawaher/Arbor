/**
 * What "don't ask again" is for after a command: the program and verb of each part (`npm test`). There is none where the words
 * don't tell what runs: code in quotes, a program that starts another, a file that is written, a folder outside the project.
 */

import type { Need } from "../api";
import { isFolder, isInside, isOwn, realPath, shown, slashes } from "./files";
import { optionsOf } from "./options";
import { isShower, readWords, withShown, type Known, type Shell } from "./reading";
import { asksToRead, type Where } from "./places";
import { filesOf, matching, type Step } from "./steps";
import { GOES, has, LANGUAGES, LAUNCHERS, NOWHERE, ofGit, programName, RUNS_OF, set, SHELLS, lists } from "./words";
import WORDS from "./words.json";

const { BY_PIPE, PLAIN, BUILDERS, FOLDERS, HARMLESS, MODULES, RUNS } = lists;

/** Variables that change which program runs, or what it loads. */
const STEERS = /^(?:PATH|PATHEXT|LD_|DYLD_|GIT_|NODE_OPTIONS|NODE_PATH|PYTHON|PERL|RUBY|BASH_ENV|ENV|IFS|PROMPT_COMMAND|EDITOR|VISUAL|PAGER|COMSPEC|SHELL|npm_config_)/i;

const verbs = new Map(Object.entries(WORDS.VERBS)
	.flatMap(([names, [none, longer]]) => names.split(" ").map((name) => [name, { none: set(none), longer: set(longer) }])));

const isWord = (word = "") => /^[\p{L}\p{N}][\p{L}\p{N}\-_:]*$/u.test(word);
const isPython = (name: string) => /^python[\d.]*$/.test(name);
const startsOthers = (word: string) => [LAUNCHERS, SHELLS, LANGUAGES].some((names) => names.has(programName(word)));
/** `s/a/b/e`, or `e program`, or `w file` in the code of sed. */
const SED_RUNS = /(?:^|[;{}\s\d$/])s(\W)(?:(?!\1)[^\\]|\\.)*\1(?:(?!\1)[^\\]|\\.)*\1[gpiImM\d]*[ew]|(?:^|[;{}\d$/])\s*[ew](?:\s|$)/;
const INSTALLED = /^(?:\/(?:usr\/(?:local\/)?)?s?bin\/[^/]+|[a-z]:[\\/](?:windows|program files(?: \(x86\))?)[\\/].*)$/i;

/** Says of each part behind `|` in PowerShell what comes to it. Of what nobody here knows it is text. */
export function followPipes(steps: Step[], where: Where): void {
	const before = new Map<number, Step>(); // By depth: a block's own commands stand between two of a line.
	for (const step of steps) {
		const { shell, command } = step;
		const last = before.get(command.depth);
		if (shell === "powershell" && command.before === "|") step.comes = (last && knownOf(last, where)?.hands) ?? "text";
		before.set(command.depth, step);
	}
}

/** `Import-Csv a.csv | Copy-Item -Destination b`: only what comes through `|` names the files. */
function isLed(step: Step): boolean {
	const { name, comes } = step;
	if (!comes || comes === "files" || !BY_PIPE.has(name)) return false;
	const own = optionsOf(step);
	return own.style === "cmdlet" && !own.plain.length && !own.of("path", "literalpath", "filepath").length;
}

/** What the strict reader knows of this part; null when it doesn't know it. */
function knownOf(step: Step, { session }: Where): Known | null {
	const { command, before, pieces, first, shell, at } = step;
	const writes = command.writes.some(({ name }) => !NOWHERE.test(name.text));
	if (before.length || !first || writes || command.calls.length || at.length !== 1) return null;
	// `echo "exit $?"`.
	const words = shell !== "cmd" && isShower(first.text, shell) ? pieces.map((piece) => {
		const text = piece.open ? withShown(piece.text, shell) : piece.text;
		return { ...piece, text, open: piece.open && /[$`(){}]/.test(text) };
	}) : pieces;
	if ([first, ...words].some((piece) => piece.open)) return null;
	try {
		return readWords([first, ...words], shell, session.folder, at[0], { isOwn: (path) => isOwn(session.folder, path) }, step.comes ?? null);
	} catch {
		return null;
	}
}

/** Whether this part is known to only read, and only what may be read without a question. */
export function onlyReads(step: Step, where: Where): boolean {
	const known = knownOf(step, where);
	return known?.does === "reads" && !asksOf([...known.paths, step.at[0]], step.shell, where).length;
}

/** Why reading these asks, for a pattern also what it finds behind a link: its name doesn't show where that leads. */
export function asksOf(paths: string[], shell: Shell, where: Where): Need[] {
	return [...new Set(paths)].flatMap((path) => {
		const links: string[] = [];
		const from = path.search(/[^\\/]*[*?[]/);
		const found = from < 0 ? [] : matching(path, shell, links);
		const needs = [path, ...links].flatMap((one) => asksToRead(where, one) ?? []);
		if (needs.length || (found && shell !== "bash")) return needs;
		const option = found?.find((one) => one[from] === "-");
		if (option) return { why: `Reads what fits ${path}, and a program may take a file's name there for an option: ${option.slice(from)}` };
		return found ? [] : { why: `Reads what fits ${path}, and Arbor can't look through that` };
	});
}

/** A file or folder of the project by its name in it; null when it is elsewhere, or only the shell knows. */
function inside(name: string, step: Step, { session }: Where): string | null {
	if (!name || step.at.length !== 1 || /^~|[$%*?({]|^.[^:]+:|:.*:/.test(name)) return null;
	const [path, other] = filesOf(name, step) ?? [];
	if (!path || other) return null;
	return isOwn(session.folder, path) ? slashes(shown(session.folder, path)) : null;
}

/** The names of all parts that don't only read; null when one of them can't have one. */
export function namesOf(steps: Step[], where: Where): string[] | null {
	const all = steps.map((step) => (step.args.length === 1 ? byOption(step, where) : null) ?? named(step, where) ?? byOption(step, where));
	return all.includes(null) ? null : [...new Set(all.flatMap((some) => some ?? []))];
}

/** `cargo fmt --check`, `mvn -v`: the project says what runs then, but the strict reader knows it. */
function byOption(step: Step, where: Where): string[] | null {
	const end = step.args.findIndex((arg) => arg.startsWith("-"));
	const known = end >= 0 ? knownOf(step, where) : null;
	return known?.does === "runs" && known.paths.every((path) => isOwn(where.session.folder, path))
		? [[step.name, ...step.args.filter((arg, at) => at < end || arg.startsWith("-"))].join(" ")] : null;
}

function named(step: Step, where: Where): string[] | null {
	const { name, first, args, pieces, command, before } = step;
	// `$env:NODE_OPTIONS = 'x'`.
	const [isEnv = "", variable = ""] = /^\$\{?env:(.*)$/i.exec(command.sets) ?? [];
	if (isEnv && STEERS.test(variable)) return null;
	if (command.writes.some(({ name }) => !NOWHERE.test(name.text)) || command.calls.length) return null;
	if (isLed(step)) return null;
	// An expression, or a variable that is set.
	if (!first || command.value) return before.some((word) => STEERS.test(word.text)) ? null : [];
	if (first.open || before.some(({ text }) => /^(?:sudo|doas|xargs)$/.test(programName(text))
		|| /^(?:-S|--split-string|-C|--chdir)/.test(text) || STEERS.test(text))) return null;
	if (GOES.has(name)) {
		return step.goes?.every((path) => isFolder(path) && isInside(realPath(where.session.folder), realPath(path))) && step.at.length
			? [] : null;
	}
	const isOpen = pieces.some((piece) => piece.open);
	if (step.inner) return isOpen ? null : []; // Its code was read as parts of its own.
	if (onlyReads(step, where)) return [];
	const starts = knownOf(step, where)?.starts;
	if (starts) return [starts];
	const ofProject = /[\\/]/.test(first.text) && !(INSTALLED.test(first.text) && !first.text.includes(".."));
	const path = ofProject ? inside(first.text, step, where) : null;
	const label = ofProject ? `./${path}` : name;
	const fed = command.fed || command.texts.length > 0;
	const leadsOut = args.some((arg, at) => {
		const [flag, value = args[at + 1] ?? ""] = arg.split("=");
		return FOLDERS.has(flag) && inside(value, step, where) === null;
	});
	if (!/^[\p{L}\p{N}][\p{L}\p{N}_\-.+]*$/u.test(name) || (ofProject && path === null)
		|| (fed && name !== "git" && !PLAIN.has(name)) || leadsOut || runsCode(name, args)) return null;
	// An option may be in it; not in a text of more words, as a message is one.
	const unclear = pieces.some((piece) => piece.open && !piece.text.includes(" "));
	if (BUILDERS.has(name)) return unclear ? null : targets(label, args);
	if (ofProject) return [label]; // Its arguments are its own, as those of `python tools/make.py` are.
	const one = isPython(name) || LANGUAGES.has(name) && !verbs.has(name) ? ofLanguage(name, args, step, where)
		: byWords(name, args, unclear || (name === "sed" && isOpen), step, where);
	return one === null ? null : [one];
}

function byWords(name: string, args: string[], unclear: boolean, step: Step, where: Where): string | null {
	const known = verbs.get(name);
	if (!known && startsOthers(name)) return null;
	if (PLAIN.has(name) && args.some((arg) => /^env:/i.test(arg))) return null;
	if (PLAIN.has(name)) return name === "sed" && (unclear || args.some((arg) => SED_RUNS.test(arg))) ? null : name;
	if (unclear) return null;
	if (!known) return withAllWords(name, args);
	let at = 0;
	while (/^[-+]/.test(args[at] ?? "")) {
		if (FOLDERS.has(args[at])) at += 2;
		else if (HARMLESS.has(args[at]) || args[at].startsWith("+") || FOLDERS.has(args[at].split("=")[0])) at++;
		else return null;
	}
	const [verb, ...rest] = args.slice(at);
	if (verb === undefined) return name;
	// `yarn tsx a.ts` runs a program of that name.
	if (!isWord(verb) || known.none.has(verb) || (/^(?:npm|pnpm|yarn|bun)$/.test(name) && startsOthers(verb))) return null;
	const whole = `${name} ${verb}`;
	if (!known.longer.has(verb)) return whole;
	if (verb === "run" && /^(?:go|deno)$/.test(name)) return ofLanguage(whole, rest, step, where);
	if (rest.every((arg) => arg.startsWith("-"))) return whole;
	const what = rest.find((arg) => !HARMLESS.has(arg)) ?? "";
	return !known.none.has(what) && what.split(".").every(isWord) ? `${whole} ${what}` : null;
}

/** `python tools/make.py`, `node build.js`, `python -m build`; not code in the command. */
function ofLanguage(name: string, args: string[], step: Step, where: Where): string | null {
	const flags = set("-u -B -O -A --allow-all --allow-read --watch --no-warnings -race");
	const at = args.findIndex((arg) => !flags.has(arg));
	const [what = "", module = "", verb = ""] = at < 0 ? [] : args.slice(at);
	if (what === "-m" && (isPython(name) || name === "py")) {
		if (!module || module.startsWith("-") || MODULES.has(module)) return null;
		return module !== "pip" ? `${name} -m ${module}` : isWord(verb) ? `${name} -m pip ${verb}` : null;
	}
	// `go run example.com/x`.
	if (!what || what.startsWith("-") || (name === "go run" && !/^\.|\.go$/.test(what))) return null;
	const file = inside(what, step, where);
	return file && `${name} ${file}`;
}

/** Of a program nobody here knows, all words before its first option, file or text. */
function withAllWords(name: string, args: string[]): string | null {
	const count = args.findIndex((arg) => !isWord(arg));
	const own = count < 0 ? args : args.slice(0, count);
	const next = args[own.length] ?? "";
	// `x --yes deploy`: the verb may come after an option.
	const isHidden = /^[-/]/.test(next) && (!own.length || args.slice(own.length).some(isWord));
	return isHidden || next.includes(" ") || args.some(startsOthers) ? null : [name, ...own].join(" ");
}

/** `make clean install`: each target by itself. */
function targets(name: string, args: string[]): string[] | null {
	const flags = set("-k -s -B -q -i --silent --quiet --no-daemon --stacktrace --offline -DskipTests");
	const wanted = args.filter((arg) => !flags.has(arg) && !/^(?:-j)?\d*$/.test(arg));
	if (!wanted.every((arg) => arg.split(".").every((part) => isWord(part.replace(/^:+/, ""))))) return null;
	return wanted.length ? wanted.map((arg) => `${name} ${arg}`) : [name];
}

function runsCode(name: string, args: string[]): boolean {
	const own = RUNS_OF[name === "git" ? `git ${ofGit(args)[0]}` : name] ?? "";
	// `gh auth status -t` shows the token, as `gh auth token` does.
	if (name === "gh" && args[0] === "auth" && (args[1] === "token" || args.some((arg) => /^-\w*t|^--show-t/.test(arg)))) return true;
	return has(args, own) || args.some((arg) => {
		const [flag] = arg.split("=");
		return flag.length > 4 && [...RUNS].some((whole) => whole.startsWith(flag));
	});
}
