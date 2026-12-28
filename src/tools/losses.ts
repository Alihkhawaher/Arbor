/**
 * What a command would lose. What a checkpoint can hold is copied first and then it runs; what git still knows gets named; the
 * rest asks, in Bypass too.
 */

import { basename, join } from "node:path";
import { readdirSync } from "node:fs";
import type { Need, SessionInfo } from "../api";
import { count, oneLine } from "./args";
import { atOnce, entryAt, foundAt, isDevice, isFar, isInside, isStrange, isFolder, isTop, leadsFar, pathOf, shown, slashes } from "./files";
import { ask } from "./git";
import type { Piece } from "./line";
import { type Options, optionsOf } from "./options";
import { asksToEdit, isGuarded, isTemporary, isTemporaryFolder, type Where } from "./places";
import { defaultBranch, known, pushOf, read } from "./push";
import { filesOf, leadsAstray, type Step } from "./steps";
import * as words from "./words";
import { has, hasLetter, NOWHERE } from "./words";

/** What `checkpoints` says of files that are about to be lost. */
export interface Copies {
	/** For each file or folder: why no copy of it can be made, or null when one can, or none is needed. */
	without(session: SessionInfo, paths: string[]): Promise<(string | null)[]>;
	/** Whether `now` can hold them. Without git a command's files are copied one by one, as `kept.ts` does it. Missing: it can. */
	hasGit?(session: SessionInfo): Promise<boolean>;
	/** Copies the project's files as they are now, and says how to get at them. Fails when one of these isn't in the copy. */
	now(session: SessionInfo, paths: string[], signal: AbortSignal): Promise<string>;
}

export interface Losses {
	needs: Need[];
	copy: string[]; // Files and folders that a checkpoint has to be made of before it runs.
	undo: string[]; // How to get back what git forgets the name of.
}

export type Loss =
	| { files: string[]; plain?: boolean } // Those that are there are gone or written over. `plain`: `delete_file` could do it.
	| { over: string[] } // It may write over files in these folders; none: nobody knows where.
	| { unseen: string; plain?: boolean } // There is no copy, or nobody can say.
	| { undo: string[] }
	| "final"; // Nobody can call it back.

const SHELL_ONLY = "only the shell knows which files that is";
const HISTORY = "git forgets commits that nothing else names";

const isFile = (path: string) => foundAt(path)?.isFile() ?? false;
const isThere = (path: string) => leadsFar(path) || entryAt(path) !== undefined;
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
		if (isIn(step)) found.push([step, { unseen: "the line itself gives that folder its name first", plain: true }]);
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
			// `grep -rl a | xargs sed -i s/a/b/`, where a name may be that of a drive.
			if (step.shell === "bash" && step.at.some(leadsAstray)) {
				add(`${what} may write over files outside the project: a name in this folder is another one to Git Bash`);
				continue;
			}
			const folders = loss.over.length ? loss.over : [where.session.folder];
			const guarded = folders.find((path) => isGuarded(where, path));
			const [why] = (await copies.without(where.session, folders)).filter((why) => why !== null);
			if (guarded) add(asksToEdit(where, guarded).why);
			else if (why) add(`${what} may write over files that have no copy: ${why}`);
			else result.copy.push(...folders);
		} else {
			const files = atOnce(() => [...new Set(loss.files)].filter((path) => !isTemporary(where, path)));
			const guarded = atOnce(() => files.find((path) => isGuarded(where, path)));
			if (guarded) {
				add(asksToEdit(where, guarded).why);
				continue;
			}
			const why = await copies.without(where.session, files);
			// Checkpoints are built on what is in there.
			atOnce(() => files.forEach((path, at) => {
				if (!leadsFar(path) && isTop(path)) why[at] = "a git repository is in it";
			}));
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

/** Whether it deletes by a name that the line itself gave a folder: it isn't there yet at the look. */
const isIn = (step: Step) => step.linked.length > 0 && (words.DELETERS.has(step.name) || words.EMPTIERS.has(step.name))
	&& step.pieces.filter(({ text }) => !text.startsWith("-")).flatMap((piece) => filesOf({ ...piece, text: piece.text.replace(/[*?[].*/s, "") || "." }, step) ?? [])
		.some((path) => step.linked.some((one) => isInside(one, path)));

export type Files = (names: (Piece | string)[], plain?: boolean, only?: (path: string) => boolean) => void;

async function lossesIn(step: Step, last: Step | undefined, text: string, where: Where, added: string): Promise<Loss[]> {
	const losses: Loss[] = [];
	const files: Files = (names, plain, only = isThere) => {
		if (names.some((name) => words.DEVICE.test(typeof name === "string" ? name : name.text))) losses.push("final");
		const all = names.map((name) => filesOf(name, step));
		if (all.includes(null) && only !== NONE) losses.push({ unseen: SHELL_ONLY, plain });
		// A new file of git's own counts, too: it may start a program.
		const found = atOnce(() => all.flatMap((some) => some ?? []).filter((path) => only(path) || isGuarded(where, path)));
		if (found.length) losses.push({ files: found, plain });
	};
	const { command, name, args } = step;
	for (const isAdded of [false, true]) {
		files(command.writes.filter(({ name, adds }) => adds === isAdded && !NOWHERE.test(name.text)).map(({ name }) => name), false,
			isAdded ? NONE : (path) => leadsFar(path) || isFile(path));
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
	if (words.DELETERS.has(name)) losses.push(...atOnce(() => deleted(step)));
	else if (words.EMPTIERS.has(name)) {
		const named = step.pieces.filter((piece) => !piece.text.startsWith("-"));
		if (!named.length || step.given) losses.push({ unseen: SHELL_ONLY });
		else files(named);
	} else if (name === "git") losses.push(...(await lossesOfGit(step, added)));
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
	if (name === "rsync") {
		const own = optionsOf(step);
		const named = [...own.plain];
		const to = named.length > 1 ? named.pop() : undefined;
		if (!to || own.has("n")) return [];
		const isElsewhere = /^[^/\\]{2,}:/.test(to.text);
		if (args.some((arg) => /^--del/.test(arg))) {
			if (isElsewhere) return [{ unseen: "it is on another computer" }];
			files([to]);
		} else if (!isElsewhere && !own.has("ignore-existing")) {
			const goal = filesOf(to, step);
			if (!goal) return [{ unseen: SHELL_ONLY }];
			if (goal.some(isFolder)) return copied(step, named, goal, files, isThere, (text) => text.endsWith("/"));
			files([to], false, isFile);
		}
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

const joined = (folder: Piece | undefined, name: Piece): Piece =>
	folder ? { text: join(folder.text, name.text), open: folder.open || name.open, quoted: name.quoted } : name;

/** What `Set-Content`, `cp`, `curl -o` and their kin write over. */
/** The folders of other computers (`//server/share`) that a step writes to, by its words alone: nothing is looked at there. */
export function sharesOf(step: Step): string[] {
	const { name, command } = step;
	const found: string[] = [];
	const files = (names: (Piece | string)[]) => names.forEach((name) => found.push(...filesOf(name, step) ?? []));
	files(command.writes.map(({ name }) => name));
	// Of what is moved away this names the source, too.
	written(step, (names, _, only) => (only === NONE && /^(?:mv|mi|move|move-item)$/.test(name) ? undefined : files(names)));
	// `/E` and, in Git Bash, `//E` are options.
	const plain = /^(?:robocopy|xcopy|rsync)$/.test(name) ? step.pieces.filter(({ text }) => !/^(?:-|\/{1,2}[^\\/]*$)/.test(text)) : [];
	if (plain.length > 1) files([name === "rsync" ? plain.at(-1) as Piece : plain[1]]);
	return found.filter((path) => isFar(path) && !isDevice(path) && isStrange(path, step.home))
		.map((path) => /^\/\/[^/]+(?:\/[^/]+)?/.exec(slashes(path))?.[0] ?? slashes(path));
}

export function written(step: Step, files: Files): Loss[] {
	const { name, args, pieces } = step;
	const own = optionsOf(step);
	const isNoFile = ({ text }: Piece) => text === "-" || NOWHERE.test(text);
	const write = (named: Piece[], isAdded = false) => files(named.filter((piece) => !isNoFile(piece)), false, isAdded ? NONE : isFile);
	if (name === "dd") files(args.filter((arg) => arg.startsWith("of=")).map((arg) => arg.slice(3)).filter((file) => !NOWHERE.test(file)), false, isFile);
	if (name === "find") write(pieces.filter((_, at) => /^-f(?:print[0f]?|ls)$/.test(args[at - 1] ?? "")));
	if (/^(?:iwr|irm|invoke-webrequest|invoke-restmethod|curl|wget)$/.test(name)) write(own.of("outfile"));
	if (name === "sort") write(own.of("o"));
	if (name === "uniq") write(pieces.filter(({ text }, at) => (!text.startsWith("-") || text === "-") && !/^-[fsw]$/.test(args[at - 1] ?? "")).slice(1));
	if (name === "wget") write([...own.of("O"), ...own.of("o")]);
	if (name === "curl") {
		const folder = own.of("output-dir").at(-1);
		// `curl -LO https://example.com/a.txt`. A name that only the shell knows is most often a new one: here, and of archives.
		const named = own.has("O") || own.has("remote-name-all") ? own.plain.filter(({ text }) => /[^/]\/[^/]/.test(text))
			.map((piece) => ({ ...piece, text: piece.text.replace(/[?#].*$/, "").split("/").at(-1) as string })) : [];
		write([...own.of("o").filter((piece) => !isNoFile(piece)), ...named.filter(({ text }) => text && !/[$`]/.test(text))]
			.map((piece) => joined(folder, piece)));
		write([...own.of("c"), ...own.of("D")]);
	}
	if (/^(?:new-item|ni)$/.test(name)) {
		const folders = own.of("path").length ? own.of("path") : own.plain;
		const [called] = own.of("name");
		write(called ? (folders.length ? folders : [undefined]).map((folder) => joined(folder, called)) : folders, !own.has("force"));
	}
	// What is moved away is lost where it starts something.
	if (/^(?:mv|mi|move|move-item|ren|rni|rename|rename-item)$/.test(name)) files(own.all, false, NONE);
	const isAdded = /^(?:add-content|ac)$/.test(name) || (name === "tee" && own.has("a"))
		|| ["append", "noclobber", "nooverwrite"].some(own.has) || own.isAfter("n", "f");
	if (words.WRITES.has(name)) {
		const named = own.of("filepath", "path", "literalpath");
		// `gci src | Set-Content -Value x` writes into each of them.
		if (/^(?:set-content|sc)$/.test(name) && step.given && !named.length && !own.lists.length) return [{ unseen: SHELL_ONLY }];
		write(own.style !== "cmdlet" ? own.plain : named.length ? named : own.lists[0] ?? [], isAdded);
	}
	return words.COPIES.has(name) ? overwritten(step, own, files, isAdded) : [];
}

/** What a copy or a move writes over. */
function overwritten(step: Step, own: Options, files: Files, isAdded: boolean): Loss[] {
	const { name } = step;
	const [isCmdlet, isCmd] = [own.style === "cmdlet", own.style === "slash"];
	const from = own.of("path", "literalpath");
	const lists = [...own.lists];
	let [to] = own.of(isCmdlet ? "destination" : "t");
	const isInto = to !== undefined;
	if (!to && lists.length + (from.length ? 1 : 0) > 1) [to] = lists.pop() as Piece[];
	// `copy a+b` in cmd puts both into the first.
	const sources = [...from, ...lists.flat()].flatMap((piece) =>
		(isCmd && name === "copy" && !piece.quoted ? piece.text.split("+").filter(Boolean).map((text) => ({ ...piece, text })) : [piece]));
	if (!to && isCmd && sources.length > 1) [to] = sources;
	const only = isAdded ? NONE : isFile;
	let goal: string[] | null;
	if (to) goal = filesOf(to, step);
	else {
		const isUnknown = sources.some(({ text, open, quoted }) => (isCmdlet ? /^@\w/.test(text) && !quoted : open));
		// All its words may be in that one.
		if (isUnknown && !isCmd) return isAdded ? [] : [{ over: [] }];
		if (!sources.length || !(isCmdlet || isCmd) || name === "mklink") return [];
		goal = step.at;
		if (!goal.length) return [{ over: [] }];
	}
	if (to && !goal?.some(isFolder)) {
		files([to], false, only);
		return [];
	}
	const isWhole = (own.has("T") && !isCmdlet && !isInto) || (name === "copy" && isCmd);
	return copied(step, sources, goal ?? [], files, isAdded ? NONE : isThere,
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

/** The words of a delete that name files. Null: it takes none, as with `-WhatIf` or of a variable. `isOther`: it takes a key of the registry. */
export function namedBy(step: Step): { files: Piece[]; isOther: boolean } | null {
	const { pieces, shell } = step;
	const own = shell === "powershell" ? optionsOf(step) : null;
	if (own?.has("whatif")) return null;
	const named = own?.style === "cmdlet" ? [...own.of("path"), ...own.of("literalpath"), ...own.plain]
		: pieces.filter(({ text, quoted }) => !(text.startsWith("-") && !quoted) && !(shell === "cmd" && text.startsWith("/")));
	const files = named.filter(({ text }) => !/^(?:env|variable|function|alias):/i.test(text));
	return named.length && !files.length ? null : { files, isOther: named.some(({ text }) => /^(?:hklm|hkcu|registry)::?/i.test(text)) };
}

function deleted(step: Step): Loss[] {
	const { args, shell, name } = step;
	// In all folders below, too.
	if (shell === "cmd" && /^(?:del|erase)$/.test(name) && args.some((arg) => /^\/s$/i.test(arg))) return [{ unseen: SHELL_ONLY, plain: true }];
	const named = namedBy(step);
	if (!named) return [];
	if (named.isOther) return [{ unseen: "no checkpoint holds that" }];
	const real = named.files;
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
	const own = optionsOf(step);
	const value = (flag: string) => {
		const at = args.indexOf(flag);
		return at >= 0 ? pieces[at + 1] : args.find((arg) => arg.startsWith(`${flag}=`))?.slice(flag.length + 1);
	};
	if (/^(?:g?sed|perl|ruby)$/.test(name)) return edited(step);
	if (/^(?:tar|bsdtar)$/.test(name)) {
		const unpacks = args.some((arg, at) => (at === 0 && /^-?[a-zA-Z]*x/.test(arg)) || /^-[a-zA-Z]*x/.test(arg)
			|| arg === "--extract");
		if (!unpacks && args.some((arg, at) => /^-[a-zA-Z]*c|^--create$/.test(arg) || (at === 0 && /^[a-zA-Z]*c/.test(arg)))) {
			const at = args.findIndex((arg, at) => /^-[a-zA-Z]*f$/.test(arg) || (at === 0 && /^[a-zA-Z]*f/.test(arg)));
			return archive(step, at < 0 ? value("--file") : pieces[at + 1]);
		}
		if (!unpacks || has(args, "-k --keep-old-files --skip-old-files --to-stdout -O")) return [];
		const at = args.findLastIndex((arg) => /^-C/.test(arg));
		return into(step, at < 0 ? value("--directory") : args[at] === "-C" ? pieces[at + 1] : { ...pieces[at], text: args[at].slice(2) });
	}
	if (name === "unzip" && own.has("o")) return into(step, own.of("d")[0]);
	if (/^7z[az]?$/.test(name) && /^[xe]$/.test(args[0] ?? "")) return into(step, args.find((arg) => /^-o./.test(arg))?.slice(2));
	if (/^(?:expand|compress)-archive$/.test(name) && own.has("force")) {
		const to = own.of("destinationpath")[0] ?? own.lists[own.of("path", "literalpath").length ? 0 : 1]?.[0];
		// Without a target it makes a folder by the archive's name, which may be there.
		return name === "compress-archive" ? archive(step, to) : into(step, to ?? ".");
	}
	if (/^(?:robocopy|xcopy)$/.test(name) && !own.has("l")) {
		const [from, to] = own.plain;
		if (name === "xcopy") return from && own.has("y") ? into(step, to) : [];
		const there = ["log", "unilog"].flatMap((log) => own.of(log)).flatMap((log) => filesOf(log, step) ?? []).filter(isFile);
		const gone = to && (own.has("mir") || own.has("purge")) ? filesOf(to, step)?.filter(isThere) ?? [] : [];
		return [...(to ? into(step, to) : []), ...(there.length + gone.length ? [{ files: [...there, ...gone] }] : [])];
	}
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
	const folders = found.filter((path) => leadsFar(path) || isFilled(path));
	return folders.length ? [{ over: folders }] : [];
}

/** The files of `sed -i`, `perl -pi -e` and `ruby -i`. */
function edited(step: Step): Loss[] {
	const isSed = step.name.endsWith("sed");
	const ofValue = isSed ? "efl" : "eEIMmrFx0";
	let [inPlace, hasCode] = [false, false];
	const named: Piece[] = [];
	for (let at = 0; at < step.args.length; at++) {
		const arg = step.args[at];
		if (!arg.startsWith("-") || arg === "-") named.push(step.pieces[at]);
		else if (arg.startsWith("--")) {
			inPlace ||= arg.startsWith("--i");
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
	// `w file` in the code, up to its line's end.
	const kept = isSed ? step.args.flatMap((arg) => [...arg.matchAll(/(?:^|[;{}\s\d$/gpI])w[ \t]+(\S.*)$/gm)].flatMap(([, name]) => filesOf(name, step) ?? [])).filter(isFile) : [];
	if (!inPlace) return kept.length ? [{ files: kept }] : [];
	const files = named.slice(hasCode ? 0 : 1).map((name) => filesOf(name, step));
	if (step.given) return step.given.length ? [{ over: step.given }] : [{ unseen: SHELL_ONLY }];
	if (!files.length || files.includes(null)) return [{ over: [] }];
	const there = [...files.flatMap((some) => some ?? []).filter(isFile), ...kept];
	return there.length ? [{ files: there }] : [];
}

/** Where git works. None: only the shell knows, or it is on another computer, where nothing is looked at without a yes. */
export function foldersOfGit(step: Step): string[] {
	const { args, home } = step;
	let { at } = step;
	for (let n = 0; args[n]?.startsWith("-"); n += /^-[cC]$/.test(args[n]) ? 2 : 1) {
		if (args[n] === "-C") at = /[$%`]/.test(args[n + 1] ?? "$") ? [] : filesOf({ text: args[n + 1], open: false, quoted: true }, { ...step, at }) ?? [];
	}
	return at.some((folder) => isStrange(folder, home)) ? [] : at;
}

export async function lossesOfGit(step: Step, added: string): Promise<Loss[]> {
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
			if (read(args).dry) return [];
			if (words.isForced(args)) return ["final"];
			if (!args.some((arg) => arg.startsWith("--force-with-lease"))) return [];
			const leased = at && (await leasedTo(at, args, step));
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
async function leasedTo(at: string, args: string[], step: Step): Promise<string[] | null> {
	const { remote, branches } = await pushOf(at, args, step);
	const main = remote && (await defaultBranch(at, remote));
	if (!remote || !branches || !main || branches.includes(main)) return null;
	const all = await Promise.all(branches.map(async (branch) => {
		const commit = await known(at, remote, branch);
		return commit ? [`${branch} on ${remote} was at ${commit}; \`git push --force-with-lease ${remote} ${commit}:refs/heads/${branch}\` brings it back.`] : [];
	}));
	return all.flat();
}
