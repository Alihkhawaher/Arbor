/**
 * What a command would lose. What a checkpoint can hold is copied first and then it runs; what git still knows gets named; the
 * rest asks, in Bypass too.
 */

import { basename, join } from "node:path";
import { existsSync, readdirSync, statSync } from "node:fs";
import type { Need, SessionInfo } from "../api";
import { count, oneLine } from "./args";
import { entryAt, isFar, isInside, pathOf, shown } from "./files";
import { ask } from "./git";
import type { Piece } from "./line";
import { asksToEdit, isGuarded, isTemporary, isTemporaryFolder, type Where } from "./places";
import { branchesOf, defaultBranch, known, remoteOf } from "./push";
import { filesOf, isFolder, type Step } from "./steps";
import * as words from "./words";
import { has, hasLetter, NOWHERE } from "./words";

/** What `checkpoints` says of files that are about to be lost. */
export interface Copies {
	/** For each file or folder: why no copy of it can be made, or null when one can, or none is needed. */
	without(session: SessionInfo, paths: string[]): Promise<(string | null)[]>;
	/** Copies the project's files as they are now, and says how to get at them. Fails when one of these isn't in the copy. */
	now(session: SessionInfo, paths: string[], signal: AbortSignal): Promise<string>;
}

export interface Losses {
	needs: Need[];
	copy: string[]; // Files and folders that a checkpoint has to be made of before it runs.
	undo: string[]; // How to get back what git forgets the name of.
}

type Loss =
	| { files: string[]; plain?: boolean } // Those that are there are gone or written over. `plain`: `delete_file` could do it.
	| { over: string[] } // It may write over files in these folders; none: nobody knows where.
	| { unseen: string; plain?: boolean } // There is no copy, or nobody can say.
	| { undo: string[] }
	| "final"; // Nobody can call it back.

const SHELL_ONLY = "only the shell knows which files that is";
const HISTORY = "git forgets commits that nothing else names";

const isFile = (path: string) => !isFar(path) && (statSync(path, { throwIfNoEntry: false })?.isFile() ?? false);
const isThere = (path: string) => isFar(path) || entryAt(path) !== undefined;
/** What only adds to a file, or makes a new one, takes nothing away. */
const NONE = () => false;
const isFilled = (folder: string) => isFolder(folder) && readdirSync(folder).length > 0;

const MOST_NAMED = 20;

export const shownStep = ({ name, args }: Step) => oneLine([name, ...args].join(" "), 80);

export async function lossesOf(steps: Step[], text: string, where: Where, copies: Copies): Promise<Losses> {
	const found: [Step, Loss][] = [];
	const result: Losses = { needs: [], copy: [], undo: [] };
	const add = (why: string, plain = false) =>
		result.needs.push({ why, always: true, ...(plain
			? { instead: "Use delete_file: it moves files to the recycle bin, where they can be got back." } : {}) });
	let added = ""; // What `git add` before it in the line makes git know, a `reset` after it takes away: -f also what it ignores.
	for (const [at, step] of steps.entries()) {
		for (const loss of await lossesIn(step, steps[at - 1], text, where, added)) found.push([step, loss]);
		const [sub, args] = step.name === "git" ? words.ofGit(step.args) : ["", []];
		if (/^(?:add|stage)$/.test(sub)) added = added === "--ignored" || hasLetter(args, "f") || args.includes("--force") ? "--ignored" : "-uall";
	}
	for (const [step, loss] of found) {
		const what = `\`${shownStep(step) || oneLine(step.command.writes.map(({ name }) => `> ${name.text}`).join(" "), 80)}\``;
		if (loss === "final") add(`${what} can't be called back`);
		else if ("undo" in loss) result.undo.push(...loss.undo);
		else if ("unseen" in loss) add(`What ${what} takes away may be gone for good: ${loss.unseen}`, loss.plain);
		else if ("over" in loss) {
			const folders = loss.over.length ? loss.over : [where.session.folder];
			const guarded = folders.find((path) => isGuarded(where, path));
			const [why] = (await copies.without(where.session, folders)).filter((why) => why !== null);
			if (guarded) add(asksToEdit(where, guarded).why);
			else if (why) add(`${what} may write over files that have no copy: ${why}`);
			else result.copy.push(...folders);
		} else {
			const files = [...new Set(loss.files)].filter((path) => !isTemporary(where, path));
			const guarded = files.find((path) => isGuarded(where, path));
			if (guarded) {
				add(asksToEdit(where, guarded).why);
				continue;
			}
			const why = await copies.without(where.session, files);
			// Checkpoints are built on what is in there.
			for (const [at, path] of files.entries()) if (!isFar(path) && existsSync(join(path, ".git"))) why[at] = "a git repository is in it";
			const gone = files.filter((_, at) => why[at] !== null).sort();
			result.copy.push(...files.filter((_, at) => why[at] === null));
			if (!gone.length) continue;
			const names = gone.slice(0, MOST_NAMED).map((path) => shown(where.session.folder, path).replace(/[\r\n]+/g, " "));
			const rest = (most: number) => (gone.length > most ? [`and ${count(gone.length - most, "more", "more")}`] : []);
			const first = `${names.slice(0, 3).join(", ")}${rest(3).map((more) => ` ${more}`).join("")}`;
			// The user has to see what the yes is for. With commas, as a screen may make one line of them.
			const all = gone.length > 3 ? `\n\n${[...names, ...rest(MOST_NAMED)].join(",\n")}` : "";
			add(`${what}: this would be gone for good: ${first} (${[...new Set(why.filter(Boolean))].slice(0, 3).join("; ")})${all}`, loss.plain);
		}
	}
	return result;
}

type Files = (names: (Piece | string)[], plain?: boolean, only?: (path: string) => boolean) => void;

async function lossesIn(step: Step, last: Step | undefined, text: string, where: Where, added: string): Promise<Loss[]> {
	const losses: Loss[] = [];
	const files: Files = (names, plain, only = isThere) => {
		if (names.some((name) => words.DEVICE.test(typeof name === "string" ? name : name.text))) losses.push("final");
		const all = names.map((name) => filesOf(name, step));
		if (all.includes(null) && only !== NONE) losses.push({ unseen: SHELL_ONLY, plain });
		// A new file of git's own counts, too: it may start a program.
		const found = all.flatMap((some) => some ?? []).filter((path) => only(path) || isGuarded(where, path));
		if (found.length) losses.push({ files: found, plain });
	};
	const { command, name, args } = step;
	for (const isAdded of [false, true]) {
		files(command.writes.filter(({ name, adds }) => adds === isAdded && !NOWHERE.test(name.text)).map(({ name }) => name), false,
			isAdded ? NONE : (path) => isFar(path) || isFile(path));
	}
	for (const whole of command.calls) {
		const [type, call] = whole.includes("::") ? whole.split("::") : ["", whole];
		if (/^(?:delete\w*|unlink\w*|remove\w*dir\w*)$/.test(call)) losses.push({ unseen: "it deletes in code" });
		else if (/^writeall/.test(call)) {
			// Its first word is the name, and was read as a command of its own.
			const [name] = last && last.command.depth > command.depth ? last.command.words : [];
			if (name && !name.open) files([name], false, isFile);
			else losses.push({ over: [] });
		// `$text.Replace(…)` is no file's.
		} else if (/\bio\.|\.filesystem\]/.test(type) && /^(?:copy|move|replace|openwrite|create(?:text)?$|extracttodirectory)/.test(call)) losses.push({ over: [] });
	}
	if (!name || words.SHELLS.has(name)) return losses;
	if (!has(args, "-WhatIf -whatif")) losses.push(...written(step, files));
	if (words.DELETERS.has(name)) losses.push(...deleted(step));
	else if (words.EMPTIERS.has(name)) {
		const named = step.pieces.filter((piece) => !piece.text.startsWith("-"));
		if (!named.length || step.given) losses.push({ unseen: SHELL_ONLY });
		else files(named);
	} else if (name === "git") losses.push(...(await ofGit(step, added)));
	else losses.push(...ofProgram(step, text, files), ...unpacked(step));
	return losses;
}

/** What a program with these words takes away, if it isn't a plain delete and not git. */
function ofProgram(step: Step, text: string, files: Files): Loss[] {
	const { name, args, command } = step;
	if (words.isFinal(name, args) || words.empties(name, args, text)) return ["final"];
	if (words.isGone(name, args)) return [{ unseen: "no checkpoint holds that" }];
	if (step.inner) return []; // The commands in it follow.
	const all = [...args, ...command.texts];
	// What it starts follows as a command of its own.
	if (name === "find" || name === "fd") return args.includes("-delete") ? [{ unseen: SHELL_ONLY, plain: true }] : [];
	if (name === "robocopy" && args.some((arg) => /^\/(?:mir|purge)$/i.test(arg))) files(args.slice(1, 2));
	if (name === "rsync" && args.some((arg) => arg.startsWith("--delete"))) {
		const to = args.findLast((arg) => !arg.startsWith("-")) ?? "";
		if (/^[^/\\]{2,}:/.test(to)) return [{ unseen: "it is on another computer" }];
		files([to]);
	} else if (name === "rsync" && !hasLetter(args, "n") && !has(args, "--dry-run --ignore-existing")) {
		const named = step.pieces.filter(({ text }) => !text.startsWith("-"));
		const goal = named.length > 1 && !/^[^/\\]{2,}:/.test(named.at(-1)?.text ?? "") ? filesOf(named.pop() as Piece, step) : [];
		if (!goal) return [{ unseen: SHELL_ONLY }];
		if (goal.some(isFolder)) return copied(step, named, goal, files, isThere, (text) => text.endsWith("/"));
		files(goal.map((path) => ({ text: path, open: false, quoted: true })), false, isFile);
	}
	if (/^(?:ssh|docker|podman|docker-compose|kubectl)$/.test(name)) {
		const runs = name === "ssh" || args.includes("exec");
		return runs && words.DELETE_CALL.test(args.join(" ")) ? [{ unseen: "no checkpoint holds that" }] : [];
	}
	const isCode = words.LANGUAGES.has(name)
		&& (command.fed || command.texts.length > 0 || args.some((arg) => /^(?:--eval|--print|eval|-[a-z]*[cepr])$/i.test(arg)));
	if (!isCode && !words.RUNNERS.has(name)) return [];
	if (all.some((one) => words.DELETE_CALL.test(one))) return [{ unseen: "it deletes in code" }];
	return isCode && all.some((one) => words.WRITE_CALL.test(one)) ? [{ over: [] }] : [];
}

/** Of a cmdlet's parameters, those with a value that names no file it changes. PowerShell takes the start of a name for it. */
const VALUES = "-include -filter -exclude -erroraction -ea -stream -credential -value -encoding -inputobject -variable -width -delimiter -fromsession -tosession -m --mode -S --suffix -s".split(" ");
const isPart = (arg: string, whole: string, least = 3) => arg.length >= least && whole.startsWith(arg.toLowerCase());

/** What `Set-Content`, `cp`, `curl -o` and their kin write over. */
function written(step: Step, files: Files): Loss[] {
	const { name, args, pieces } = step;
	const after = (is: (arg: string) => boolean) => [
		...pieces.filter((_, at) => at > 0 && is(args[at - 1])),
		...args.filter((arg) => arg.includes("=") && is(arg.split("=")[0])).map((arg) => arg.slice(arg.indexOf("=") + 1)),
	];
	const out: Record<string, (arg: string) => boolean> = {
		curl: (arg) => /^(?:--output|-[a-zA-Z]*o)$/.test(arg), wget: (arg) => /^(?:-O|--output-document)$/.test(arg),
		sort: (arg) => /^(?:-o|--output)$/.test(arg), dd: (arg) => arg === "of", find: (arg) => /^-f(?:print[0f]?|ls)$/.test(arg),
	};
	if (/^(?:iwr|irm|invoke-webrequest|invoke-restmethod)$/.test(name)) files(after((arg) => /^-outf/i.test(arg)), false, isFile);
	if (Object.hasOwn(out, name)) files(after(out[name])
		.filter((file) => !NOWHERE.test(typeof file === "string" ? file : file.text)), false, isFile);
	// `curl -LO https://example.com/a.txt`. A name that only the shell knows is most often a new one: here, and of archives.
	if (name === "curl" && args.some((arg) => /^(?:-[fgijklnpqsvLNRSZ#]*O|--remote-name(?:-all)?$)/.test(arg))) files(args
		.filter((arg) => !arg.startsWith("-") && /[^/]\/[^/]/.test(arg)).map((arg) => arg.replace(/[?#].*$/, "").split("/").at(-1) as string)
		.filter((name) => name && !/[$`]/.test(name)), false, isFile);
	if (/^(?:new-item|ni)$/.test(name)) files(pieces.filter((piece) => !piece.text.startsWith("-")), false,
		args.some((arg) => /^-fo/i.test(arg)) ? isFile : NONE);
	// What is moved away is lost where it starts something.
	if (/^(?:mv|mi|move|move-item|ren|rni|rename|rename-item)$/.test(name)) files(pieces.filter(({ text }) => !text.startsWith("-")), false, NONE);
	const copies = words.COPIES.has(name);
	if (!copies && !words.WRITES.has(name)) return [];
	const [from, named]: [Piece[], Piece[]] = [[], []];
	let isAdded = /^(?:add-content|ac)$/.test(name);
	let to: Piece | undefined;
	for (let at = 0; at < pieces.length; at++) {
		const arg = args[at];
		if (copies && (isPart(arg, "-destination", 4) || arg === "-t" || arg === "--target-directory")) to = pieces[++at];
		else if (["-path", "-literalpath", "-filepath", "-lp"]
			.some((whole) => isPart(arg, whole))) from.push(...pieces.slice(++at, at + 1));
		else if (VALUES.some((whole) => isPart(arg, whole, whole.length < 3 ? 2 : 3) && arg.length > 1)) at++;
		else if (copies ? /^(?:-n|--no-clobber)$/.test(arg) : isPart(arg, "-append", 2) || isPart(arg, "-noclobber", 4)
			|| arg === "--append") isAdded = true;
		else if (!arg.startsWith("-") && !(step.shell === "cmd" && /^\/./.test(arg))) named.push(pieces[at]);
	}
	// The text may be the second one.
	const only = isAdded ? NONE : isFile;
	if (!copies) files(name === "tee" ? named : [...from, ...named].slice(0, 1), false, only);
	else to ??= named.length + from.length > 1 ? named.pop() : undefined;
	if (!to) return [];
	const goal = filesOf(to, step);
	if (!goal?.some(isFolder)) {
		files([to], false, only);
		return [];
	}
	const isWhole = args.includes("--no-target-directory") || (step.shell === "bash" && hasLetter(args, "T")) || (name === "copy" && step.shell === "cmd");
	return copied(step, [...from, ...named], goal, files, isAdded ? NONE : isThere,
		(text) => isWhole || (process.platform === "darwin" && text.endsWith("/")));
}

/** What copies write over in these folders. `isWhole`: of a folder with this name only what is in it is copied, as of `web/.`. */
function copied(step: Step, sources: Piece[], goal: string[], files: Files, only: (path: string) => boolean, isWhole: (text: string) => boolean): Loss[] {
	const all = sources.map((source) => {
		const isAll = isWhole(source.text) || /(?:^|[\\/])\.{1,2}[\\/]?$/.test(source.text);
		return filesOf(source, step)?.flatMap((path) => (isAll && isFolder(path) ? readdirSync(path) : [basename(path)])) ?? null;
	});
	// `cp $x web` may write over any file in there.
	if (step.given || all.includes(null)) return only === NONE || !goal.some(isFilled) ? [] : [{ over: goal.filter(isFilled) }];
	const names = all.flatMap((some) => some ?? []);
	files(goal.flatMap((folder) => names.map((name) => ({ text: join(folder, name), open: false, quoted: true }))), false, only);
	return [];
}

function deleted(step: Step): Loss[] {
	const { args, pieces, shell, name } = step;
	const named: Piece[] = [];
	for (let at = 0; at < pieces.length; at++) {
		const arg = args[at];
		const isFlag = arg.startsWith("-") && !pieces[at].quoted;
		if (shell === "powershell" && isFlag) {
			if (isPart(arg, "-whatif")) return [];
			if (["-path", "-literalpath", "-lp"].some((whole) => isPart(arg, whole))) named.push(...pieces.slice(++at, at + 1));
			else if (VALUES.some((whole) => isPart(arg, whole))) at++;
		// In all folders below, too.
		} else if (shell === "cmd" && /^\/s$/i.test(arg) && /^(?:del|erase)$/.test(name)) return [{ unseen: SHELL_ONLY, plain: true }];
		else if (!isFlag && !(shell === "cmd" && arg.startsWith("/"))) named.push(pieces[at]);
	}
	if (named.some(({ text }) => /^(?:hklm|hkcu|registry)::?/i.test(text))) return [{ unseen: "no checkpoint holds that" }];
	const real = named.filter(({ text }) => !/^(?:env|variable|function|alias):/i.test(text));
	if (named.length && !real.length) return [];
	// All that is in the temporary folder is as much as the folder.
	const all = real.map((name) => {
		const folder = /(?:^|[\\/])\*(?:\.\*)?$/.test(name.text) ? filesOf({ ...name, text: name.text.replace(/[\\/]?\*(?:\.\*)?$/, "") || "." }, step) : null;
		return folder?.some(isTemporaryFolder) ? folder : filesOf(name, step);
	});
	if (!all.length || step.given || all.includes(null)) return [{ unseen: SHELL_ONLY, plain: true }];
	const files = all.flatMap((some) => some ?? []).filter(isThere);
	return files.length ? [{ files, plain: true }] : [];
}

/** What changes files in place, and what unpacks or copies many into a folder. */
function unpacked(step: Step): Loss[] {
	const { name, args, pieces } = step;
	const value = (...flags: string[]) => {
		const at = args.findIndex((arg) => flags.includes(arg.toLowerCase()));
		return at >= 0 ? pieces[at + 1] : args.find((arg) => flags.some((flag) => arg.startsWith(`${flag}=`)))?.replace(/^[^=]*=/, "");
	};
	const plain = pieces.filter(({ text }) => !/^[-/]/.test(text));
	if (/^(?:g?sed|perl|ruby)$/.test(name)) return edited(step);
	if (/^(?:tar|bsdtar)$/.test(name)) {
		const unpacks = args.some((arg, at) => (at === 0 && /^-?[a-zA-Z]*x/.test(arg)) || /^-[a-zA-Z]*x/.test(arg)
			|| arg === "--extract");
		if (!unpacks && args.some((arg, at) => /^-[a-zA-Z]*c|^--create$/.test(arg) || (at === 0 && /^[a-zA-Z]*c/.test(arg)))) {
			const at = args.findIndex((arg, at) => /^-[a-zA-Z]*f$/.test(arg) || (at === 0 && /^[a-zA-Z]*f/.test(arg)));
			return archive(step, at < 0 ? value("--file") : pieces[at + 1]);
		}
		if (!unpacks || has(args, "-k --keep-old-files --skip-old-files --to-stdout -O")) return [];
		const at = args.lastIndexOf("-C");
		return into(step, at >= 0 ? pieces[at + 1] : value("--directory"));
	}
	if (name === "unzip" && args.includes("-o")) return into(step, value("-d"));
	if (/^7z[az]?$/.test(name) && /^[xe]$/.test(args[0] ?? "")) return into(step, args.find((arg) => /^-o./.test(arg))?.slice(2));
	// It makes a folder by the archive's name, which may be there.
	if (name === "expand-archive" && args.some((arg) => /^-fo/i.test(arg))) return into(step,
		value("-destinationpath", "-destination") ?? plain[1] ?? ".");
	if (name === "compress-archive" && args.some((arg) => /^-fo/i.test(arg))) return archive(step,
		value("-destinationpath", "-destination") ?? plain[1]);
	if (name === "robocopy" && !args.some((arg) => /^\/l$/i.test(arg))) return plain[1] ? into(step, plain[1]) : [];
	if (name === "xcopy" && args.some((arg) => /^\/y$/i.test(arg)) && !args.some((arg) => /^\/l$/i.test(arg))) return plain[1]
		? into(step, plain[1]) : [];
	return [];
}

/** An archive that is made takes the place of one with its name. */
const archive = (step: Step, to: Piece | string | undefined): Loss[] => {
	const there = (to === undefined ? null : filesOf(to, step))?.filter(isFile);
	return there?.length ? [{ files: there }] : [];
};

function into(step: Step, to: Piece | string | undefined): Loss[] {
	const found = to === undefined ? step.at : filesOf(to, step);
	if (!found?.length) return [{ over: [] }];
	const files = found.filter(isFile);
	if (files.length) return [{ files }];
	const folders = found.filter((path) => isFar(path) || isFilled(path));
	return folders.length ? [{ over: folders }] : [];
}

/** The files of `sed -i`, `perl -pi -e` and `ruby -i`. */
function edited(step: Step): Loss[] {
	const ofValue = step.name.endsWith("sed") ? "efl" : "eEIMmrFx0";
	let [inPlace, hasCode] = [false, false];
	const named: Piece[] = [];
	for (let at = 0; at < step.args.length; at++) {
		const arg = step.args[at];
		if (!arg.startsWith("-") || arg === "-") named.push(step.pieces[at]);
		else if (arg.startsWith("--")) {
			inPlace ||= arg.startsWith("--in-place");
			hasCode ||= /^--(?:expression|file)/.test(arg);
			if (/^--(?:expression|file)$/.test(arg)) at++;
		} else {
			// The rest of a word after one of these letters belongs to it.
			const own = [...arg].findIndex((letter, n) => n > 0 && (letter === "i" || ofValue.includes(letter)));
			const letter = arg[own];
			if (letter === "i") inPlace = true;
			else if (own > 0) {
				hasCode ||= "eEf".includes(letter);
				if (own === arg.length - 1 && "eEfl".includes(letter)) at++;
			}
		}
	}
	if (!inPlace) return [];
	const files = named.slice(hasCode ? 0 : 1).map((name) => filesOf(name, step));
	if (step.given) return step.given.length ? [{ over: step.given }] : [{ unseen: SHELL_ONLY }];
	if (!files.length || files.includes(null)) return [{ over: [] }];
	const there = files.flatMap((some) => some ?? []).filter(isFile);
	return there.length ? [{ files: there }] : [];
}

/** Where git works: `-C` leads it elsewhere. */
export function foldersOfGit({ args, at }: Pick<Step, "args" | "at">): string[] {
	for (let n = 0; args[n]?.startsWith("-"); n += /^-[cC]$/.test(args[n]) ? 2 : 1) {
		if (args[n] === "-C") at = /[$%`]/.test(args[n + 1] ?? "$") ? [] : at.map((folder) => pathOf(folder, args[n + 1]));
	}
	return at;
}

async function ofGit(step: Step, added: string): Promise<Loss[]> {
	const [sub, args] = words.ofGit(step.args);
	const folders = foldersOfGit(step);
	const at = folders.length === 1 ? folders[0] : null; // One folder it surely runs in.
	const here = <T>(of: (at: string) => Promise<T | null>) => (at === null ? null : of(at));
	const named = args.filter((arg) => !arg.startsWith("-"));
	const any = (options: string) => has(args, options);
	const letter = (one: string) => hasLetter(args, one);
	const isForced = letter("f") || any("--force");
	const deletes = letter("d") || any("--delete");
	const history: Loss[] = [{ unseen: HISTORY }];
	const unclear: Loss[] = [{ unseen: "it isn't known what git would throw away" }];
	const ofOthers: Loss[] = [{ unseen: "no checkpoint holds the files of a submodule" }];
	const open = async (names: string[] = []) => some(await here((at) => changed(at, names, added)));
	const some = (files: string[] | null): Loss[] => (files ? (files.length ? [{ files }] : []) : unclear);
	// Else git names the commit itself.
	const undo = (all: string[] | null): Loss[] => (all ? [{ undo: all }] : letter("q") || any("--quiet") ? history : []);
	switch (sub) {
		case "clean": return letter("n") || any("--dry-run") ? [] : some(await here((at) => cleaned(at, args)));
		// What is only taken out of the next commit stays in the file.
		case "restore": return (any("--staged") || letter("S")) && !(any("--worktree") || letter("W")) ? []
			: open(named);
		case "reset": return !any("--hard --merge") ? [] : any("--recurse-submodules") ? ofOthers : open();
		case "merge": case "cherry-pick": case "am": case "revert": return any("--abort --skip") ? open() : [];
		case "checkout-index": return open();
		case "checkout": case "switch": {
			if (isForced || any("--discard-changes")) return any("--recurse-submodules") ? ofOthers : open();
			if (sub === "switch" || any("-b -B --orphan")) return [];
			const ofFiles = named.length > 1 || any("-- --ours --theirs") || args.some((arg) => arg.startsWith("--pathspec-from-file")) ||
				(named.length === 1 && (filesOf(named[0], { ...step, at: folders })?.some(isThere) ?? true));
			return ofFiles ? open(named) : [];
		}
		case "rm": return isForced && !any("--cached") ? open(named) : [];
		case "worktree": return named[0] === "remove" && isForced
			? some(folders.map((folder) => pathOf(folder, named[1] ?? ".")).filter(isThere)) : [];
		case "stash": {
			if (named[0] === "clear") return at ? [{ undo: (await stashes(at, null)) ?? [] }] : history;
			return named[0] === "drop" ? undo(await here((at) => stashes(at, named[1] ?? "stash@{0}"))) : [];
		}
		// It refuses `-d` of what is merged nowhere.
		case "branch": return letter("D") || (deletes && isForced) ? undo(await here((at) => refs(at, named, "branch", "refs/heads/")))
			: [];
		case "tag": return deletes ? undo(await here((at) => refs(at, named, "tag", "refs/tags/"))) : [];
		case "reflog": return /^(?:expire|delete|drop)$/.test(named[0] ?? "") ? history : [];
		case "gc": return args.some((arg) => arg.startsWith("--prune")) ? history : [];
		case "prune": case "filter-branch": case "filter-repo": return history;
		case "update-ref": return deletes ? history : [];
		case "push": {
			if (letter("n") || any("--dry-run")) return [];
			if (words.isForced(args)) return ["final"];
			if (!args.some((arg) => arg.startsWith("--force-with-lease"))) return [];
			const leased = at && (await leasedTo(at, args));
			return leased ? [{ undo: leased }] : ["final"];
		}
		// `git rebase -x 'rm a'`.
		case "submodule": return /^(?:update|deinit)$/.test(named[0] ?? "") && isForced ? ofOthers : []; // What `foreach` runs follows.
		case "rebase": case "bisect": return sub === "rebase" && any("--abort --skip") ? open() : args.some((arg) => words.DELETE_CALL.test(arg))
			? [{ unseen: "it deletes in code" }] : [];
		default: return [];
	}
}

/** The files with changes that no commit has, under these names; without names, or with some that git spells its own way, all.
 * `more`: also those that git doesn't know, or even ignores. */
async function changed(at: string, names: string[], more: string): Promise<string[] | null> {
	const top = await ask(at, "rev-parse", "--show-toplevel");
	const answer = await ask(at, "status", "--porcelain=v1", "-z", "--no-renames", more ? "-uall" : "-uno",
		...(more === "--ignored" ? [more] : []));
	if (top === null || answer === null) return null;
	const isOpen = names.some((name) => /[$%*?[:~]/.test(name));
	const within = names.map((name) => pathOf(at, name));
	const files = answer.split("\0").filter(Boolean).map((line) => pathOf(top.trim(), line.slice(3)));
	return files.filter((path) => (isOpen || !names.length || within.some((name) => isInside(name, path)))
		&& (more ? isThere : isFile)(path));
}

/** What `git clean` says it would remove. */
async function cleaned(at: string, args: string[]): Promise<string[] | null> {
	if (args.some((arg) => /[$%`]|^--(?:no|i)|^-[a-z]*i/.test(arg))) return null;
	const own = args.filter((arg) => arg !== "--quiet").map((arg) => (/^-[dfxXq]+$/.test(arg) ? arg.replaceAll("q", "") : arg))
		.filter((arg) => arg !== "-");
	const answer = await ask(at, "-c", "core.quotePath=false", "clean", "--dry-run", ...own);
	return answer?.split("\n").filter((line) => line.startsWith("Would remove "))
		.map((line) => pathOf(at, line.slice(13).replace(/^"|"$/g, ""))) ?? null;
}

async function stashes(at: string, one: string | null): Promise<string[] | null> {
	const name = one && /^\d+$/.test(one) ? `stash@{${one}}` : one;
	const answer = await ask(at, "stash", "list", "--format=%gd %H");
	if (answer === null || name?.includes("$")) return null;
	const all = answer.split("\n").filter(Boolean).map((line) => line.split(" "));
	return all.filter(([stash]) => !name || stash === name)
		.map(([stash, commit]) => `${stash} was ${commit}; \`git stash store ${commit}\` brings it back.`);
}

async function refs(at: string, names: string[], what: string, folder: string): Promise<string[] | null> {
	if (!names.length || names.some((name) => /[$%]/.test(name))) return null;
	const all = await Promise.all(names.map(async (name) => {
		const commit = (await ask(at, "rev-parse", "--verify", "--quiet", `${folder}${name}`))?.trim();
		return commit ? [`The ${what} ${name} was at ${commit}; \`git ${what} ${name} ${commit}\` brings it back.`] : [];
	}));
	return all.flat();
}

/** With a lease, and not to the branch others start from, what was there still has a name. */
async function leasedTo(at: string, args: string[]): Promise<string[] | null> {
	const remote = await remoteOf(at, args);
	const branches = remote && (await branchesOf(at, args, remote));
	const main = remote && (await defaultBranch(at, remote));
	if (!remote || !branches || !main || branches.includes(main)) return null;
	const all = await Promise.all(branches.map(async (branch) => {
		const commit = await known(at, remote, branch);
		return commit ? [`${branch} on ${remote} was at ${commit}; \`git push --force-with-lease ${remote} ${commit}:refs/heads/${branch}\` brings it back.`] : [];
	}));
	return all.flat();
}
