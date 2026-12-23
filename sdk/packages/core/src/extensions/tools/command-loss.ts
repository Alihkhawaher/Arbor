/**
 * Whether a command does what can't be taken back: a delete, something written over what is there, work thrown away in
 * git, a database emptied, or a package or release published. Such a command asks the user also when commands are
 * approved without a question. A list, not a shell: it rather asks once too often.
 */

import { statSync } from "node:fs";
import path from "node:path";
import {
	COMMAND_READINGS,
	commandParts,
	isAllowedRedirectTarget,
	MAX_CODE_DEPTH,
} from "./command-guard";
import {
	handedOn,
	programName,
	type Reading,
	unwrapped,
} from "./command-words";

type Command = string | { command: string; args?: string[] };

const words = (text: string) => new Set(text.split(" "));

const DELETES = words(
	"rm rmdir unlink shred del erase rd ri clear-content clc clear-recyclebin clear-disk clear-item format-volume " +
		"diskpart rimraf trash truncate dropdb prune -delete --delete /mir /purge -encodedcommand -enc -ec",
);
/** `Remove-` cmdlets that only forget something of the shell's own. */
const FORGETS = words(
	"remove-variable remove-module remove-job remove-alias remove-event remove-typedata",
);
const DELETE_CALL =
	/(?:\.|::)(?:delete\w*|rm(?:sync|tree|dir\w*)?|unlink\w*|remove_(?:file|dir\w*)|removedirs)\s*\(|\bos\.remove\b|\bdrop\s+(?:table|database)\b|\bdelete\s+from\b|\bflush(?:all|db)\b|\bmigrate[\s:]reset\b|\bdb:(?:drop|reset)\b/i;
/** What the world gets to see: a program and the words after it. */
const PUBLISHES: readonly string[][] = [
	["npm", "publish"],
	["npm", "unpublish"],
	["pnpm", "publish"],
	["yarn", "publish"],
	["bun", "publish"],
	["cargo", "publish"],
	["cargo", "yank"],
	["vsce", "publish"],
	["ovsx", "publish"],
	["twine", "upload"],
	["gem", "push"],
	["nuget", "push"],
	["docker", "push"],
	["gh", "release", "create"],
	["gh", "pr", "merge"],
	["gh", "repo", "delete"],
	["gh", "release", "delete"],
];
/** Those that put a file where the last name says. */
const COPIES = words("cp mv copy move cpi mi copy-item move-item");
/** Those that replace what is in a file. */
const WRITES = words("tee tee-object set-content out-file");
const CHANGES_FOLDER = words("cd chdir pushd sl set-location push-location");

/** The words by which a run_commands call does what can't be taken back, for a session that works in `folder`. */
export function findRunCommandsLoss(
	input: unknown,
	folder: string,
	readings: readonly Reading[] = COMMAND_READINGS,
): string | undefined {
	for (const command of commandsOf(input)) {
		const found =
			deletes(command) ?? overwrites(command, folder, readings, 0, new Set());
		if (found) {
			return found;
		}
	}
	return undefined;
}

/** The commands of the tool's input, in each form it takes. */
function commandsOf(input: unknown): Command[] {
	if (typeof input === "string") {
		return [input];
	}
	if (Array.isArray(input)) {
		return input.flatMap(commandsOf);
	}
	if (!input || typeof input !== "object") {
		return [];
	}
	const { commands, command, cmd, args } = input as Record<string, unknown>;
	if (commands !== undefined) {
		return commandsOf(commands);
	}
	if (typeof command === "string" && Array.isArray(args)) {
		return [{ command, args: args.map(String) }];
	}
	return commandsOf(command ?? cmd);
}

function deletes(command: Command): string | undefined {
	const raw =
		typeof command === "string"
			? command
			: [command.command, ...(command.args ?? [])].join(" ");
	const call = raw.match(DELETE_CALL);
	if (call) {
		return call[0].replace(/\s*\($/, "");
	}
	// A backtick or caret within a word is an escape; around one it runs a command.
	for (const text of [raw.replace(/[`^]/g, ""), raw.replace(/`/g, " ")]) {
		const found = text
			.split(/[\s;|&(){}<>"'`,=[\]@]+/)
			.filter(Boolean)
			.map((word) =>
				/^[-/]/.test(word) ? word.toLowerCase() : programName(word),
			);
		const deleting = found.find((word) => {
			const name = word.startsWith("/") ? programName(word) : word;
			return (
				DELETES.has(word) ||
				DELETES.has(name) ||
				(name.startsWith("remove-") && !FORGETS.has(name))
			);
		});
		const lost = deleting ?? lostInGit(found) ?? published(found);
		if (lost) {
			return lost;
		}
	}
	return undefined;
}

function published(found: string[]): string | undefined {
	if (found.includes("--dry-run")) {
		return undefined;
	}
	const words = found.filter((word) => !word.startsWith("-"));
	return PUBLISHES.find(([program, ...rest]) =>
		words.some((word, at) => {
			// One word may stand between, as in `npm run publish`.
			const next = words.slice(at + 1, at + 1 + rest.length + 1);
			return word === program && rest.every((name) => next.includes(name));
		}),
	)?.join(" ");
}

function lostInGit(found: string[]): string | undefined {
	for (let start = 0; start < found.length; start += 1) {
		if (found[start] !== "git") {
			continue;
		}
		let at = start + 1;
		while (found[at]?.startsWith("-")) {
			at += found[at] === "-c" ? 2 : 1;
		}
		const args = found.slice(at + 1);
		const any = (flags: string) => args.some((arg) => words(flags).has(arg));
		const loses: Record<string, () => boolean> = {
			clean: () => true,
			"filter-branch": () => true,
			"filter-repo": () => true,
			restore: () => true,
			reset: () => any("--hard"),
			stash: () => any("drop clear"),
			branch: () => any("-d --delete"),
			tag: () => any("-d --delete"),
			worktree: () => any("remove"),
			checkout: () => any("-- . -f --force --discard-changes"),
			switch: () => any("-- . -f --force --discard-changes"),
			push: () => any("-f --force --force-with-lease -d --mirror"),
		};
		if (Object.hasOwn(loses, found[at] ?? "") && loses[found[at]]()) {
			return `git ${found[at]}`;
		}
	}
	return undefined;
}

/** `folder`: undefined after a `cd` that leads nobody knows where. `seen`: the code already found harmless. */
function overwrites(
	command: Command,
	folder: string | undefined,
	readings: readonly Reading[],
	depth: number,
	seen: Set<string>,
): string | undefined {
	for (const reading of readings) {
		let here = folder;
		const within = (code: string) => {
			if (depth >= MAX_CODE_DEPTH) {
				return code.trim().split(/\s+/)[0] || undefined;
			}
			// Each reading finds mostly the same code: looked at each time, a few dozen shells in each other take hours.
			const look = JSON.stringify([depth, here, code]);
			if (seen.has(look)) {
				return undefined;
			}
			seen.add(look);
			return overwrites(code, here, readings, depth + 1, seen);
		};
		const { parts, inner } = commandParts(command, reading);
		for (const part of parts) {
			const replaced = part.into.find(
				(file) => !isAllowedRedirectTarget(file) && mayBeThere(here, file),
			);
			if (replaced !== undefined) {
				return `> ${replaced}`;
			}
			const [first, ...args] = unwrapped(part.words);
			const name = programName(first ?? "");
			if (CHANGES_FOLDER.has(name)) {
				const to = args
					.filter((arg) => !arg.startsWith("-") && !/^\/d$/i.test(arg))
					.pop();
				here =
					here !== undefined && to !== undefined && !isOpen(to)
						? resolveName(here, to)
						: undefined;
			} else if (
				(name === "git" && isCheckedOutOver(args, here)) ||
				isWrittenOver(name, args, here)
			) {
				return name === "git" ? "git checkout" : name;
			}
			for (const code of handedOn(part)) {
				const found = code.kind === "shell" ? within(code.code) : undefined;
				if (found) {
					return found;
				}
			}
		}
		for (const code of inner) {
			const found = within(code);
			if (found) {
				return found;
			}
		}
	}
	return undefined;
}

function isWrittenOver(
	name: string,
	args: string[],
	folder: string | undefined,
): boolean {
	const names = args.filter(
		(arg) => !arg.startsWith("-") && !/^\/[a-z]$/i.test(arg),
	);
	if (WRITES.has(name)) {
		const adds = args.some((arg) => /^(-a|--append|-append)$/i.test(arg));
		return (
			!adds &&
			names.some(
				(file) => !isAllowedRedirectTarget(file) && isFile(folder, file),
			)
		);
	}
	if (!COPIES.has(name) || names.length < 2) {
		return false;
	}
	if (args.some((arg) => arg === "-n" || arg === "--no-clobber")) {
		return false;
	}
	const to = names[names.length - 1];
	return (
		mayBeThere(folder, to) ||
		names
			.slice(0, -1)
			.some((from) => isFile(folder, `${to}/${from.split(/[/\\]/).pop()}`))
	);
}

/** `git checkout <ref> <file>` and `git checkout <file>` write over the file as it is. */
function isCheckedOutOver(args: string[], folder: string | undefined): boolean {
	let at = 0;
	let here = folder;
	while (args[at]?.startsWith("-")) {
		if (args[at] === "-C" && here !== undefined && args[at + 1]) {
			here = resolveName(here, args[at + 1]);
		}
		at += /^-[cC]$/.test(args[at]) ? 2 : 1;
	}
	const subcommand = args[at]?.toLowerCase();
	const rest = args.slice(at + 1);
	if (subcommand === "checkout-index") {
		return true;
	}
	if (
		subcommand !== "checkout" ||
		rest.some((arg) => ["-b", "-B", "--orphan"].includes(arg))
	) {
		return false;
	}
	const names = rest.filter((arg) => !arg.startsWith("-"));
	return (
		names.length > 1 ||
		rest.some(
			(arg) =>
				arg === "--ours" ||
				arg === "--theirs" ||
				arg.startsWith("--pathspec-from-file"),
		) ||
		(names[0] !== undefined && mayBeThere(here, names[0], true))
	);
}

/** A name that only the shell knows the meaning of. */
function isOpen(name: string): boolean {
	return name.startsWith("~") || /[$%*?]/.test(name);
}

function resolveName(folder: string, name: string): string {
	// `/c/work/a.ts`, as Git Bash writes it.
	const drive =
		process.platform === "win32" ? name.match(/^\/([a-z])(\/.*)?$/i) : null;
	return path.resolve(folder, drive ? `${drive[1]}:${drive[2] ?? "/"}` : name);
}

/** Whether a file, or also a folder, is at this name; also when that can't be told. */
function mayBeThere(
	folder: string | undefined,
	name: string,
	alsoFolder = false,
): boolean {
	if (isOpen(name) || (folder === undefined && !path.isAbsolute(name))) {
		return true;
	}
	return isAt(resolveName(folder ?? "", name), alsoFolder);
}

function isFile(folder: string | undefined, name: string): boolean {
	return (
		!isOpen(name) &&
		(folder !== undefined || path.isAbsolute(name)) &&
		isAt(resolveName(folder ?? "", name), false)
	);
}

function isAt(file: string, alsoFolder: boolean): boolean {
	// A look at another computer may take long: ask.
	if (/^[\\/]{2}/.test(file)) {
		return true;
	}
	try {
		const stats = statSync(file);
		return alsoFolder || stats.isFile();
	} catch {
		return false;
	}
}
