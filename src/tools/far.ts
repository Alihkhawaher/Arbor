/**
 * The words of a command that lead to another computer. Windows signs in there as the user before anything is read, so also what only
 * reads asks. It goes by the look alone: nothing is touched.
 */

import { isFar, isStrange, onWindows, pathOf } from "./files";
import type { Piece } from "./line";
import type { Step } from "./steps";
import { GOES, LANGUAGES, lists } from "./words";

const { LABELS, PATTERNS, SAYS } = lists;
/** `//host/share/a`, `\\?\UNC\host\share`, `\\$server\share`; not `\\.\pipe`. */
const SHARE = /^[\\/]{2,}(?:[?.][\\/]+unc[\\/]+)?(?!\.+[\\/])([\w.$%{}@-]+)(?:[\\/]+([^\\/\s*]*).*|\s*)$/is;
/** What may stand before it in one word: `--file=`, `/g:`, `-I`, `@`, `FileSystem::`. */
const LEAD = /^(?:[-/]{0,2}[\w.\\-]*[=:]{1,2}|-[a-z]|@)(?=[\\/]{2})/i;
/** An address of the web, or `C:\\work`. */
const SCHEME = /^[a-z][\w+.-]*:$/i;
const IN_CODE = /(?<=["'`])[\\/]{2,}(?!\.+[\\/])[\w.$@-]{2,}[\\/]+[\w$%{][^"'`]*/g;
const FILE = /\bfile:(?:[\\/]{2}(?!localhost[\\/]|127\.0\.0\.1[\\/])|[\\/]{4,})(\w[\w.-]*[\\/][^\s"'`]*)/gi;
/** PowerShell's operators for text. */
const COMPARES = /^-[ci]?(?:not)?(?:match|like|replace|split|join|eq|ne|contains|in)$/i;

function shareIn(text: string, step: Step): string | null {
	const lead = LEAD.exec(text)?.[0] ?? "";
	const rest = text.slice(lead.length);
	const [, host, share] = SHARE.exec(rest) ?? [];
	if (!host || SCHEME.test(lead)) return null;
	if (share) return step.shell === "bash" && host.length === 1 ? null : rest; // Git Bash: `//c/work` for docker, `//e/y` for `/e/y`.
	// Alone it is rather an option in Git Bash (`cmd //c`), or a remark: `//nolint`.
	return rest[0] === "\\" || GOES.has(step.name) || /^(?:ls|dir|gci|get-childitem|find|tree|explorer|start)$/.test(step.name) ? rest : null;
}

function farIn(step: Step): string[] {
	const { name, first, pieces, before, command, args } = step;
	const isCode = LANGUAGES.has(name);
	const found: string[] = [];
	const look = (piece: Piece) => {
		const share = shareIn(piece.text, step);
		if (share) found.push(share);
		for (const [, rest] of piece.text.matchAll(FILE)) found.push(`//${rest}`);
	};
	const isSearch = PATTERNS.has(name);
	// The first word of `grep` is what it looks for, unless an option says it.
	let skips = isSearch && !args.some((arg) => /^(?:-[a-z]*[ef]$|--(?:regexp|file)|-pattern)/i.test(arg));
	for (const [at, piece] of [...(first ? [first] : []), ...pieces].entries()) {
		const last = at > 1 ? args[at - 2] : first && at ? first.text : "";
		const isOption = /^-|^\/{1,2}[a-z]+(?::|$)/i.test(piece.text);
		if (at && skips && !isOption && !/^(?:-pat|-lit|-lp|-inp|--[\w-]*(?:from|file|dir)$)/i.test(last)) skips = false;
		else if (at && isSearch && /^(?:-[a-z]*e|--regexp|-pattern)$/i.test(last)) continue;
		else if (at && piece.quoted && (SAYS.has(name) || (/^(?:git|gh)$/.test(name) && /^(?:-[a-z]*m|--message|--body|--title|-b|-t)$/.test(last)))) continue;
		else if (COMPARES.test(last) || (piece.listed && COMPARES.test(args[at - 3] ?? "")) || LABELS.has(name)) continue;
		else look(piece);
		if (isCode) found.push(...piece.text.match(IN_CODE) ?? []);
	}
	for (const piece of [...before, ...command.reads, ...command.writes.map(({ name }) => name)]) look(piece);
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
