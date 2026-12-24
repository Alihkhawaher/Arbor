/**
 * The words of a command that lead to another computer. Windows signs in there as the user before anything is read, so also what only
 * reads asks. It goes by the look alone: nothing is touched. `//a/b` is also how an XPath or a remark begins, and a path in a container: in
 * quotes it counts only where a path is taken, without them not when `a` is a folder that every Linux has.
 */

import { isFar, isStrange, onWindows, pathOf } from "./files";
import type { Piece } from "./line";
import type { Step } from "./steps";
import { DELETERS, EMPTIERS, GOES, LANGUAGES, lists, ofGit, set, SHELLS } from "./words";

const { SAYS, PATTERNS, GIT_PLACES, LABELS } = lists;
/** What follows this word is run elsewhere: in a container, on a phone. */
const WITHIN: Record<string, string> = { adb: "shell", docker: "exec", podman: "exec", "docker-compose": "exec", kubectl: "exec" };
const TAKERS = [DELETERS, EMPTIERS, GOES, PATTERNS, lists.COPIES, lists.WRITES, lists.FILES];
const ROOTS = set("bin sbin usr etc opt var home root tmp dev proc sys run srv mnt boot lib lib64 app workspace");
/** `//host/share/a`, `\\?\UNC\host\share`, `\\$server\share`; not `\\.\pipe`. */
const SHARE = /^[\\/]{2,}(?:[?.][\\/]+unc[\\/]+)?(?!\.+[\\/])([\w.$%{}@-]+)(?:[\\/]+([^\\/\s*]*).*|\s*)$/is;
/** What may stand before it in one word: `--file=`, `/g:`, `-I`, `@`, `FileSystem::`. */
const LEAD = /^(?:[-/]{0,2}[\w.\\-]*[=:]{1,2}|-[a-z]|@)(?=[\\/]{2})/i;
/** An option whose value is a file or folder, whatever the program is. */
const OF_PATH = /^--?(?!xpath)(?:[a-z]+-?)?(?:path|file|dir|directory|folder|destination)(?:[=:]|$)|^@$/i;
/** An address of the web, or `C:\\work`. */
const SCHEME = /^[a-z][\w+.-]*:$/i;
/** In code: `'\\\\h\\s'` anywhere, `//h/s` in a call that opens or lists files. */
const IN_CODE = /(?:(?<=["'`])\\{2}[\\/]*|(?<=(?:open|read|write|exists|stat|(?<!x)path|list|scan|copy|move|rename|remove|unlink|mkdir|rmtree|require|import|chdir|connect)\w{0,20}\(\s{0,5}[rbu]{0,2}["'`])\/{2,})(?!\.+[\\/])[\w.$@-]{2,}[\\/]+[\w$%{][^"'`]*/gi;
const FILE = /\bfile:(?:[\\/]{2}(?!localhost[\\/]|127\.0\.0\.1[\\/])|[\\/]{4,})(\w[\w.-]*[\\/][^\s"'`]*)/gi;
/** PowerShell's calls that take a file: `[IO.File]::ReadAllText(`, `New-Object IO.StreamReader(`. */
const OPENS = /^\[(?:system\.)?(?:io|reflection|diagnostics)\.|(?:reader|writer|stream|fileinfo|directoryinfo)$/i;
/** PowerShell's operators for text. */
const COMPARES = /^-[ci]?(?:not)?(?:match|like|replace|split|join|eq|ne|contains|in)$/i;
/** Whether this word is compared with another one, or takes its place: `$a -replace '//', '/'`. */
export const isCompared = ({ args, pieces, shell }: Pick<Step, "args" | "pieces" | "shell">, at: number) => shell === "powershell" &&
	[args[at - 1], args[at + 1], pieces[at]?.listed ? args[at - 2] : ""].some((arg) => COMPARES.test(arg ?? ""));

/** `isTaken`: a path is taken here. */
function shareIn({ text, stars, quote = text.length }: Piece, { shell, name }: Step, isTaken: boolean): string | null {
	const lead = LEAD.exec(text)?.[0] ?? "";
	const rest = text.slice(lead.length);
	const [, host, share] = SHARE.exec(rest) ?? [];
	if (!host || SCHEME.test(lead)) return null;
	// What Bash finds by a pattern it looks for itself.
	if (rest[0] === "/" && !isTaken && !OF_PATH.test(lead) && !(stars && shell === "bash") && (quote <= lead.length || ROOTS.has(host))) return null;
	if (share) return shell === "bash" && host.length === 1 ? null : rest; // Git Bash: `//c/work` for docker, `//e/y` for `/e/y`.
	// Alone it is rather an option in Git Bash (`cmd //c`), or a remark: `//nolint`.
	return rest[0] === "\\" || GOES.has(name) || /^(?:ls|dir|gci|get-childitem|find|tree|explorer|start)$/.test(name) ? rest : null;
}

/** `isRead`: what it shows names files for a command behind its `|`. */
function farIn(step: Step, isRead: boolean): string[] {
	const { name, first, pieces, before, command, args } = step;
	const isCode = LANGUAGES.has(name);
	const [sub, rest] = name === "git" ? ofGit(args) : ["", []];
	const found: string[] = [];
	const look = (piece: Piece, isTaken: boolean) => {
		const share = shareIn(piece, step, isTaken);
		if (share) found.push(share);
		for (const [, rest] of piece.text.matchAll(FILE)) found.push(`//${rest}`);
	};
	const isSearch = PATTERNS.has(name);
	const isTaker = TAKERS.some((names) => names.has(name));
	// The first word of `grep` is what it looks for, unless an option says it. After an option of `find` stands no file.
	let skips = isSearch && !args.some((arg) => /^(?:-[a-z]*[ef]$|--(?:regexp|file)|-pattern)/i.test(arg));
	const files = name === "find" ? args.findIndex((arg) => /^[-(!]/.test(arg)) : -1;
	const isOpened = OPENS.test(command.of ?? "");
	if (first && !COMPARES.test(args[0] ?? "")) look(first, !command.value || isOpened);
	const within = Object.hasOwn(WITHIN, name) ? args.indexOf(WITHIN[name]) : -1;
	for (const [at, piece] of pieces.entries()) {
		// `bazel build //src/app:all`; what Bash finds by a pattern it looks for itself, whatever the program.
		if (piece.text.startsWith("//") && !piece.stars && ((within >= 0 && at > within) || (LABELS.has(name) && !/^\/+[^/:]*\./.test(piece.text)))) continue;
		const last = args[at - 1] ?? "";
		const isOption = /^-|^\/{1,2}[a-z]+(?::|$)/i.test(piece.text);
		if (isCode) found.push(...piece.text.match(IN_CODE) ?? []);
		if (skips && !isOption && !/^(?:-pat|-lit|-lp|-inp|--[\w-]*(?:from|file|dir)$)/i.test(last)) skips = false;
		else if (isSearch && /^(?:-[a-z]*e|--regexp|-pattern)$/i.test(last)) continue;
		else if (isCompared(step, at) || (piece.quoted && ((SAYS.has(name) && !isRead) || (/^(?:git|gh)$/.test(name) && /^(?:-[a-z]*m|--message|--body|--title|-b|-t)$/.test(last))))) continue;
		else look(piece, name === "git" ? last === "-C" || (GIT_PLACES.has(sub) && at >= args.length - rest.length) : isOpened || OF_PATH.test(last) || (isTaker && (files < 0 || at < files)) || (at === 0 && (isCode || SHELLS.has(name))));
	}
	for (const piece of before) look(piece, false);
	for (const piece of [...command.reads, ...command.writes.map(({ name }) => name)]) look(piece, true);
	if (isCode) for (const text of command.texts) {
		found.push(...text.match(IN_CODE) ?? []);
		for (const [, rest] of text.matchAll(FILE)) found.push(`//${rest}`);
	}
	return found;
}

/** Each of them once. What is in the session's own folder is none, wherever that is. */
export function farPaths(steps: Step[]): string[] {
	if (!onWindows) return [];
	const isLed = ({ name, given, command }: Step) => given !== null && command.before === "|" && [lists.BY_PIPE, DELETERS, EMPTIERS].some((names) => names.has(name));
	const last = steps.findLastIndex(isLed);
	const all = steps.flatMap((step, at) => farIn(step, at < last).filter((name) => {
		const path = pathOf(step.home, name.replace(/^[\\/]+/, "\\\\"));
		return !isFar(path) || isStrange(path, step.home); // Without a share it is no path yet.
	}));
	return [...new Set(all)];
}
