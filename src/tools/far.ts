/**
 * The words of a command that lead to another computer. Windows signs in there as the user before anything is read, so also what only
 * reads asks. It goes by the look alone: nothing is touched. `//a/b` is also how an XPath, a remark or a path in a container begins, so
 * it counts only where a path is taken.
 */

import { isFar, isStrange, onWindows, pathOf } from "./files";
import type { Piece } from "./line";
import type { Step } from "./steps";
import { DELETERS, EMPTIERS, GOES, LANGUAGES, lists, ofGit, SHELLS } from "./words";

const { SAYS, PATTERNS, GIT_PLACES } = lists;
const TAKERS = [DELETERS, EMPTIERS, GOES, PATTERNS, lists.COPIES, lists.WRITES, lists.FILES];
/** `//host/share/a`, `\\?\UNC\host\share`, `\\$server\share`; not `\\.\pipe`. */
const SHARE = /^[\\/]{2,}(?:[?.][\\/]+unc[\\/]+)?(?!\.+[\\/])([\w.$%{}@-]+)(?:[\\/]+([^\\/\s*]*).*|\s*)$/is;
/** What may stand before it in one word: `--file=`, `/g:`, `-I`, `@`, `FileSystem::`. */
const LEAD = /^(?:[-/]{0,2}[\w.\\-]*[=:]{1,2}|-[a-z]|@)(?=[\\/]{2})/i;
/** An option whose value is a file or folder, whatever the program is. */
const OF_PATH = /^--?(?!xpath)(?:[a-z]+-?)?(?:path|file|dir|directory|folder|destination)(?:[=:]|$)|^@$/i;
/** An address of the web, or `C:\\work`. */
const SCHEME = /^[a-z][\w+.-]*:$/i;
/** In code: `'\\\\h\\s'` anywhere, `//h/s` in a call that opens or lists files. */
const IN_CODE = /(?:(?<=["'`])\\{2}[\\/]*|(?<=(?:open|read|write|exists|stat|(?<!x)path|list|scan|copy|move|rename|remove|unlink|mkdir|rmtree|require)\w{0,20}\(\s{0,5}[rbu]{0,2}["'`])\/{2,})(?!\.+[\\/])[\w.$@-]{2,}[\\/]+[\w$%{][^"'`]*/gi;
const FILE = /\bfile:(?:[\\/]{2}(?!localhost[\\/]|127\.0\.0\.1[\\/])|[\\/]{4,})(\w[\w.-]*[\\/][^\s"'`]*)/gi;
/** PowerShell's operators for text. */
const COMPARES = /^-[ci]?(?:not)?(?:match|like|replace|split|join|eq|ne|contains|in)$/i;
/** Whether this word is compared with another one, or takes its place: `$a -replace '//', '/'`. */
export const isCompared = ({ args, pieces }: Pick<Step, "args" | "pieces">, at: number) =>
	[args[at - 1], args[at + 1], pieces[at]?.listed ? args[at - 2] : ""].some((arg) => COMPARES.test(arg ?? ""));

/** `isTaken`: a path is taken here. Else only backslashes tell that it is one. */
function shareIn({ text, stars }: Piece, { shell, name }: Step, isTaken: boolean): string | null {
	const lead = LEAD.exec(text)?.[0] ?? "";
	const rest = text.slice(lead.length);
	const [, host, share] = SHARE.exec(rest) ?? [];
	if (!host || SCHEME.test(lead)) return null;
	// What Bash finds by a pattern it looks for itself.
	if (rest[0] === "/" && !isTaken && !OF_PATH.test(lead) && !(stars && shell === "bash")) return null;
	if (share) return shell === "bash" && host.length === 1 ? null : rest; // Git Bash: `//c/work` for docker, `//e/y` for `/e/y`.
	// Alone it is rather an option in Git Bash (`cmd //c`), or a remark: `//nolint`.
	return rest[0] === "\\" || GOES.has(name) || /^(?:ls|dir|gci|get-childitem|find|tree|explorer|start)$/.test(name) ? rest : null;
}

function farIn(step: Step): string[] {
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
	if (first && !COMPARES.test(args[0] ?? "")) look(first, !command.value);
	for (const [at, piece] of pieces.entries()) {
		const last = args[at - 1] ?? "";
		const isOption = /^-|^\/{1,2}[a-z]+(?::|$)/i.test(piece.text);
		if (isCode) found.push(...piece.text.match(IN_CODE) ?? []);
		if (skips && !isOption && !/^(?:-pat|-lit|-lp|-inp|--[\w-]*(?:from|file|dir)$)/i.test(last)) skips = false;
		else if (isSearch && /^(?:-[a-z]*e|--regexp|-pattern)$/i.test(last)) continue;
		else if (isCompared(step, at) || (piece.quoted && (SAYS.has(name) || (/^(?:git|gh)$/.test(name) && /^(?:-[a-z]*m|--message|--body|--title|-b|-t)$/.test(last))))) continue;
		else if (name === "git") {
			if (last === "-C" || (GIT_PLACES.has(sub) && at >= args.length - rest.length)) look(piece, true);
		} else look(piece, OF_PATH.test(last) || (isTaker && (files < 0 || at < files)) || (at === 0 && (isCode || SHELLS.has(name))));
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
	const all = steps.flatMap((step) => farIn(step).filter((name) => {
		const path = pathOf(step.home, name.replace(/^[\\/]+/, "\\\\"));
		return !isFar(path) || isStrange(path, step.home); // Without a share it is no path yet.
	}));
	return [...new Set(all)];
}
