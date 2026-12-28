/**
 * What a command deletes for good: the one thing that asks in Bypass, and this is the one place that says what it is. What lands in the
 * recycle bin, and what git, a checkpoint or a copy has afterwards, isn't gone. Whatever is only written over, sent or can't be read isn't
 * looked at here: a question about a harmless line is a mistake of this file.
 */

import { existsSync, readdirSync } from "node:fs";
import { basename, dirname, join } from "node:path";
import type { Need } from "../api";
import { count, oneLine } from "./args";
import { below } from "./find";
import { atOnce, entryAt, foundAt, isFar, isFolder, isInside, isStrange, isTop, itselfAt, onWindows, realPath, shown, spelled, upFrom } from "./files";
import { ask } from "./git";
import { isRemade, tooMuch } from "./kept";
import type { Piece } from "./line";
import { isThere, Names, withValues } from "./listed";
import { type Copies, foldersOfGit, lossesOfGit, namedBy, shownStep, written } from "./losses";
import { optionsOf } from "./options";
import { isTemporary, type Where } from "./places";
import { known, pushOf, read } from "./push";
import { stepsOf, withStarted, type Step } from "./steps";
import type { Trash } from "./trash";
import { DELETERS, DEVICE, empties, FORGETS, has, hasLetter, isFinal, isForced, isOnlyTold, isSent, LANGUAGES, lists, names, ofGit, RUNNERS } from "./words";

export interface Gone {
	needs: Need[];
	held: string[]; // What a checkpoint has to have before it runs.
	own: string[]; // The files and folders to copy first, one by one: those that no checkpoint holds.
	undo: string[];
}
export type Bin = Pick<Trash, "refuses" | "lacks">;

/** `plain`: `delete_file` could do it. */
type Loss = { files: string[]; plain: boolean } | { why: string; plain: boolean } | { undo: string[] };

const SHELL_ONLY: Loss = { why: "only the shell knows which files that is", plain: true };
const IN_CODE: Loss = { why: "it deletes in code, which doesn't say plainly what", plain: false };
const NO_COPY: Loss = { why: "nothing brings that back", plain: false };
const ELSEWHERE: Loss = { why: "it isn't on this computer, so there is no copy", plain: false };
const DEEPEST = 4;
const NAMED = 3;
const MOST_NAMED = 20;

/** `line` as `withValues` gives it, and its steps with what they start. `sure`: all of it could be read. `isKept`: something else copies this first. */
export async function goneOf(line: string, steps: Step[], sure: boolean, where: Where, copies: Copies, bin: Bin | null, isKept: (path: string) => boolean = () => false): Promise<Gone> {
	const gone: Gone = { needs: [], held: [], own: [], undo: [] };
	const look: Look = { where, bin, found: [] };
	await stepsIn(line, steps, look, 0);
	if (!sure && !steps.some(isDeleter) && speaksOf(line)) look.found.push([oneLine(line, 80), { why: "the command can't be read for sure, and deletes something", plain: true }]);
	const why: { text: string; plain: boolean }[] = [];
	const add = (text: string, plain: boolean) => why.push({ text, plain });
	for (const [what, loss] of look.found) {
		if ("undo" in loss) gone.undo.push(...loss.undo);
		else if ("why" in loss) add(`\`${what}\` may delete something for good: ${loss.why}`, loss.plain);
		else {
			const { held, own, lost } = await keptOf(loss.files.filter((path) => isFar(path) || !isKept(path)), where, copies);
			gone.held.push(...held);
			gone.own.push(...own);
			if (!lost.length) continue;
			const named = lost.slice(0, MOST_NAMED).map(([path]) => shown(where.session.folder, path).replace(/[\r\n]+/g, " "));
			const rest = (most: number) => (lost.length > most ? [`and ${count(lost.length - most, "more", "more")}`] : []);
			const reasons = [...new Set(lost.map(([, reason]) => reason))].slice(0, 3).join("; ");
			const all = lost.length > NAMED ? `\n\n${[...named, ...rest(MOST_NAMED)].join(",\n")}` : "";
			add(`\`${what}\`: this would be gone for good: ${[named.slice(0, NAMED).join(", "), ...rest(NAMED)].join(" ")} (${reasons})${all}`, loss.plain);
		}
	}
	// All that it copies counts together.
	gone.own = outermost(gone.own);
	const much = tooMuch(gone.own);
	if (much) {
		add(`This would be gone for good: ${shown(where.session.folder, much.path)} (${much.why})`, look.found.every(([, loss]) => !("plain" in loss) || loss.plain));
		gone.own = [];
	}
	const isPlain = why.every(({ plain }) => plain);
	gone.needs = why.map(({ text }) => ({ why: text, always: true, ...(isPlain
		? { instead: "Use delete_file: it moves files to the recycle bin, where they can be got back." } : {}) }));
	return gone;
}

/** Why no copy of a file or folder can be made before it is deleted; null when one can, or none is needed. */
export const notCopied = (path: string, where: Where): string | null => neverCopied(path, where) ?? tooMuch([itselfAt(path)])?.why ?? null;
function neverCopied(path: string, { session, host }: Where): string | null {
	if (isStrange(path, realPath(session.folder)) || isFar(path)) return "it is on another computer, or a device";
	const own = itselfAt(path);
	const store = realPath(join(host.data, "checkpoints", session.id));
	return isInside(own, store) || isInside(store, own) ? "Arbor's own copies are in it" : null;
}

/** Whether a build or an install makes it again. */
function isMadeAgain(path: string, folder: string): boolean {
	return upFrom(path).some((one) => !isInside(one, folder) && isFolder(one) && isRemade(one));
}

async function keptOf(paths: string[], where: Where, copies: Copies): Promise<Pick<Gone, "held" | "own"> & { lost: [path: string, why: string][] }> {
	const { session } = where;
	const home = realPath(session.folder);
	const kept = { held: [] as string[], own: [] as string[], lost: [] as [string, string][] };
	const there = atOnce(() => outermost(paths.filter((path) => isStrange(path, home) || (isThere(path) && !isTemporary(where, path) && !isMadeAgain(path, home)))));
	const all: string[] = [];
	for (const path of there) all.push(...isStrange(path, home) ? [path] : await uncommitted(path));
	const hasGit = await copies.hasGit?.(session) ?? true;
	const split = async (some: string[]): Promise<string[]> => {
		// Git's own folder is in no checkpoint.
		const asks = some.filter((path) => !isStrange(path, home) && !isTop(path) && !/(?:^|[\\/])\.git(?:[\\/]|$)/i.test(path));
		const reasons = hasGit && asks.length ? await copies.without(session, asks) : asks.map(() => "");
		kept.held.push(...asks.filter((_, at) => reasons[at] === null));
		return some.filter((path) => reasons[asks.indexOf(path)] !== null);
	};
	for (const path of await split(all)) {
		let left = [path];
		const never = neverCopied(path, where);
		let why = never ?? tooMuch(left)?.why;
		// Too much as a whole, but of most of it a checkpoint may have all.
		while (why && !never && hasGit && isInside(home, path) && left.length < 1_000) {
			const inner = left.flatMap((one) => (entryAt(one)?.isDirectory() && !isRemade(one) ? readdirSync(one).map((name) => join(one, name)) : [one]));
			if (inner.length === left.length && inner.every((one, at) => one === left[at])) break;
			left = await split(inner);
			why = tooMuch(left)?.why;
		}
		if (why) kept.lost.push([path, why]);
		else kept.own.push(...left);
	}
	return kept;
}

/** Without what is in another one of them. */
function outermost(paths: string[]): string[] {
	const all = new Map(paths.map((path) => [spelled(path), path]));
	return [...all.values()].filter((path) => !upFrom(dirname(path)).some((above) => above !== path && all.has(spelled(above))));
}

/** Of a work tree of git's, whose commits stay in the repository: only what no commit has. */
async function uncommitted(path: string): Promise<string[]> {
	if (!isFolder(path) || !foundAt(join(path, ".git"))?.isFile()) return [path];
	const [named, status] = await Promise.all([ask(path, "for-each-ref", "--count=1", "--contains", "HEAD"),
		ask(path, "status", "--porcelain=v1", "-z", "-uall", "--ignored=matching", "--no-renames")]);
	return named?.trim() && status !== null ? status.split("\0").filter(Boolean).map((row) => join(path, row.slice(3))).filter(isThere) : [path];
}

interface Look { where: Where; bin: Bin | null; found: [what: string, loss: Loss][] }

async function stepsIn(line: string, steps: Step[], look: Look, depth: number): Promise<void> {
	if (depth > DEEPEST) return;
	const files = new Names(steps, line);
	for (const [at, step] of steps.entries()) {
		const losses = await ofStep(step, at, files, line, look, depth);
		const what = shownStep(step) || oneLine([...step.command.writes.map(({ name }) => `> ${name.text}`), ...step.command.calls].join(" "), 80);
		look.found.push(...losses.map((loss): [string, Loss] => [what, loss]));
		await files.moves(at);
	}
}

/** A line of a shell within another one's code. */
async function lineIn(code: string, step: Step, look: Look, depth: number): Promise<void> {
	const line = withValues(code, "bash");
	const { steps } = stepsOf(line, "bash", step.at[0] ?? look.where.session.folder);
	await stepsIn(line, steps.flatMap(withStarted), look, depth + 1);
}

/** Git Bash's `rmdir` takes only what is empty. */
const isDeleter = ({ name, shell }: Step) => (DELETERS.has(name) && !lists.BINNERS.has(name) && !(name === "rmdir" && shell === "bash")) || name === "shred";
const isBinner = ({ name, args }: Step) => lists.BINNERS.has(name) || (name === "gio" && args[0] === "trash");

/** Whether a delete stands in a line where a command does, and not in a text. */
const speaksOf = (line: string) => new RegExp(`(?:^|[;&|({\\n]|\\b(?:then|do|else|xargs|sudo|exec|time)[ \\t])[ \\t]*(?:${[...DELETERS].filter((name) => !lists.BINNERS.has(name)).join("|")})[ \\t]`, "im")
	.test(line.replace(/"[^"]*"|'[^']*'/g, "''"));

async function ofStep(step: Step, at: number, files: Names, line: string, look: Look, depth: number): Promise<Loss[]> {
	const { name, args, command, shell } = step;
	const found: Loss[] = [];
	if (command.calls.length) found.push(...await byCall(step, at, files, look));
	if (command.writes.some(({ name }) => DEVICE.test(name.text))) return [NO_COPY];
	if (!name || (shell === "powershell" && args.some((arg) => /^-wh(?:a(?:t(?:if?)?)?)?$/i.test(arg)))) return found;
	if (name === "git") return [...found, ...await ofGitStep(step, look, depth)];
	if (isBinner(step)) return [...found, ...await toBin(await deleted(name === "gio" ? { ...step, args: args.slice(1), pieces: step.pieces.slice(1) } : step, at, files), step, look)];
	if (isDeleter(step)) return [...found, ...await deleted(step, at, files)];
	if (/^(?:ssh|wsl|docker|podman|docker-compose|kubectl)$/.test(name) && deletesElsewhere(step)) return [ELSEWHERE];
	if (isLost(step, line)) return [NO_COPY];
	if (name === "find" && args.includes("-delete")) {
		const some = await files.found(at);
		return [some ? { files: some, plain: true } : SHELL_ONLY];
	}
	if (name === "rsync" || name === "robocopy") return mirrored(step, at, files);
	if (name === "trap" && args[0] && shell === "bash") await lineIn(args[0], step, look, depth);
	let isDisk = false;
	written(step, (named) => void (isDisk ||= named.some((one) => DEVICE.test(typeof one === "string" ? one : one.text))));
	if (isDisk) return [NO_COPY];
	return [...found, ...await byCode(step, look, depth)];
}

async function deleted(step: Step, at: number, files: Names): Promise<Loss[]> {
	const { shell, args, name } = step;
	const words = namedBy(step);
	if (!words) return [];
	if (words.isOther) return [NO_COPY];
	const all: string[] = [];
	// In all folders below, too.
	const isBelow = shell === "cmd" && /^(?:del|erase)$/.test(name) && args.some((arg) => /^\/s$/i.test(arg));
	for (const word of words.files) {
		const some = isBelow ? await belowOf(word, at, files) : await files.of(word, at);
		if (!some) return [SHELL_ONLY];
		all.push(...some);
	}
	const isFed = !step.from && (shell === "powershell" ? !words.files.length && step.command.before === "|" : step.given !== null && !step.before.some(({ text }) => /^-I/.test(text)));
	if (isFed) {
		const some = await files.fed(at);
		if (!some) return [SHELL_ONLY];
		all.push(...some);
	}
	return all.length ? [{ files: all, plain: true }] : [];
}

async function belowOf(word: Piece, at: number, files: Names): Promise<string[] | null> {
	const folders = await files.of({ ...word, text: dirname(word.text) }, at);
	const own = basename(word.text).toLowerCase();
	const pattern = own === "*.*" ? /^/ : new RegExp(`^${own.replace(/[$()+.[\\\]^{|}]/g, "\\$&").replaceAll("*", ".*").replaceAll("?", ".")}$`);
	return folders && below(folders, (one) => !one.isFolder && pattern.test(one.name.toLowerCase()));
}

/** What goes into the recycle bin is gone only where that can't take it: then it is a delete like any other. */
async function toBin(losses: Loss[], step: Pick<Step, "at">, { bin, where }: Look): Promise<Loss[]> {
	const all: Loss[] = [];
	for (const loss of bin ? losses : []) {
		if (!("files" in loss)) {
			if (!("undo" in loss) && await bin?.lacks(step.at[0] ?? where.session.folder).catch(() => "") !== null) all.push(loss);
			continue;
		}
		const left: string[] = [];
		for (const path of loss.files) if (isFar(path) || (isThere(path) && await bin?.refuses(path).catch(() => "") !== null)) left.push(path);
		if (left.length) all.push({ ...loss, files: left });
	}
	return all;
}

/** What no copy brings back: a database, a volume, a disk, a release, something in a cloud. */
function isLost({ name, args }: Step, line: string): boolean {
	const text = line.replace(/(?<=\s(?:-m|--message|--body|--title)[ =])(?:"[^"]*"|'[^']*')/g, "''");
	const isSpoken = lists.SAYS.has(name) || lists.PATTERNS.has(name);
	return (isFinal(name, args) && !isSent(name, args)) || (!isSpoken && empties(name, args, text)) || /^(?:git-filter-repo|clear-recyclebin)$/.test(name)
		|| (name === "reg" && args[0]?.toLowerCase() === "delete")
		|| (name.startsWith("remove-") && !DELETERS.has(name) && !FORGETS.has(name) && !lists.LETS_GO.has(name)) || takesVolumes(name, args);
}

/** Containers and images are made again from what they were made of; what is in a volume isn't. */
function takesVolumes(name: string, args: string[]): boolean {
	const words = names(args);
	const [one, two] = words;
	const has = args.some((arg) => /^--volumes(?:=true)?$/.test(arg) || /^-[a-z]*v[a-z]*$/.test(arg));
	if (name === "docker-compose") return has && words.some((word) => /^(?:down|rm)$/.test(word));
	if (!/^(?:docker|podman)$/.test(name) || isOnlyTold(args)) return false;
	return one === "volume" ? /^(?:rm|remove|prune)$/.test(two) : one === "compose" ? has && words.some((word) => /^(?:down|rm)$/.test(word))
		: has && (one === "rm" || (one === "container" && two === "rm") || (one === "system" && two === "prune"));
}

/** `ssh box 'rm -rf /srv/a'`, `docker exec db psql -c 'drop table a'`. */
function deletesElsewhere(step: Step): boolean {
	const { name, args, command } = step;
	const from = name === "ssh" || name === "wsl" ? 0 : args.indexOf("exec") + 1;
	if (!from && !/^(?:ssh|wsl)$/.test(name)) return false;
	const valued = name === "ssh" ? /^-[bcDEeFIiJLlmOopQRSWw]$/ : name === "wsl" ? /^(?:-[du]|--(?:distribution|user|cd))$/ : /^(?:-[denuw]|--(?:env|env-file|user|workdir|index|container|namespace))$/;
	let at = from;
	while (args[at]?.startsWith("-") && args[at] !== "--") at += valued.test(args[at]) ? 2 : 1;
	const words = name === "wsl" ? args.slice(at) : args.slice(at + 1).filter((arg, n) => n > 0 || arg !== "--");
	// A shell there puts what `ssh` gets together again; the others give each word as it is.
	const code = [words.map((word) => (name === "ssh" || !/[\s"$&|;<>()]/.test(word) ? word : `'${word.replaceAll("'", "'\\''")}'`)).join(" "), ...command.texts].join("\n");
	const line = withValues(code, "bash");
	const isPassing = (text: string) => /^\/(?:var\/)?tmp\/./.test(text);
	return stepsOf(line, "bash", step.home).steps.flatMap(withStarted).some((one) => (isDeleter(one) ? one.given !== null || one.pieces.some(({ text }) => !text.startsWith("-") && !isPassing(text))
		: one.name === "find" ? one.args.includes("-delete") && !one.args.includes("-empty") && !isPassing(one.args[0] ?? "") : isLost(one, line)));
}

/** `robocopy a b /mir`, `rsync -a --delete a/ b/`: what is only in the second folder goes. */
async function mirrored(step: Step, at: number, files: Names): Promise<Loss[]> {
	const { name, args } = step;
	const own = optionsOf(step);
	const isOne = name === "rsync" ? args.some((arg) => /^--del/.test(arg)) && !own.has("n") && !args.includes("--list-only") : (own.has("mir") || own.has("purge")) && !own.has("l");
	const named = name === "rsync" ? own.plain : own.plain.slice(0, 2);
	const to = named.at(-1);
	if (!isOne || !to || named.length < 2) return [];
	const isRemote = ({ text }: Piece) => /^[^/\\]{2,}:/.test(text);
	if (isRemote(to)) return [ELSEWHERE];
	const goals = await files.of(to, at);
	if (!goals) return [{ ...SHELL_ONLY, plain: false }];
	const [source, other] = isRemote(named[0]) || named.length > 2 ? [] : await files.of(named[0], at) ?? [];
	if (!source || other || goals.length !== 1 || isFar(source) || isFar(goals[0])) return [{ files: goals, plain: false }];
	// Without the `/` rsync makes the folder itself in the other one.
	const goal = name === "rsync" && !/[/.]$/.test(named[0].text) ? join(goals[0], basename(source)) : goals[0];
	const gone = below([goal], ({ path }) => !existsSync(source + path.slice(goal.length)));
	return [{ files: gone ? outermost(gone) : [goal], plain: false }];
}

/** Of git only what takes away changes that no commit has, commits that nothing else names, and what others have. */
async function ofGitStep(step: Step, look: Look, depth: number): Promise<Loss[]> {
	const [sub, args] = ofGit(step.args);
	if (sub === "push") return pushed(step, args);
	if (/^(?:rebase|bisect)$/.test(sub)) {
		const code = sub === "bisect" ? args.slice(args.indexOf("run") + 1 || args.length).join(" ") : args.flatMap((arg, n) => (/^(?:-x|--exec)$/.test(args[n - 1] ?? "") ? [arg] : [])).join("\n");
		if (code) await lineIn(code, step, look, depth);
		return [];
	}
	const isSure = /^(?:clean|rm|reflog|prune|filter-repo)$/.test(sub) ? !hasLetter(args, "n") && !args.includes("--dry-run")
		: sub === "gc" ? has(args, "--prune=now --prune=all") : sub === "submodule" && args.includes("deinit");
	const isOfFiles = /^(?:clean|rm|worktree|reset|checkout|switch|restore|checkout-index)$/.test(sub);
	const folders = foldersOfGit(step);
	const all: Loss[] = [];
	for (const at of folders.length ? folders.map((folder) => [folder]) : [[]]) {
		// `-C` has led there already.
		const one = { ...step, at, args: [sub, ...args], pieces: [{ text: sub, open: false, quoted: false }, ...step.pieces.slice(step.pieces.length - args.length)] };
		for (const loss of await lossesOfGit(one, "")) {
			if (typeof loss === "string") continue;
			if ("files" in loss && isOfFiles) all.push({ files: loss.files, plain: false });
			else if ("unseen" in loss && isSure) all.push({ why: loss.unseen, plain: false });
		}
	}
	return all;
}

/** A push that deletes, or is forced over what is there: gone are only commits that this repository doesn't have. */
async function pushed(step: Step, args: string[]): Promise<Loss[]> {
	const deletes = read(args).deletes || args.some((arg) => /^:./.test(arg)) || has(args, "--mirror --prune");
	if (read(args).dry || !isForced(args)) return [];
	const unknown: Loss[] = deletes ? [{ why: "nobody here knows which commits are there", plain: false }] : [];
	const folders = foldersOfGit(step);
	const [at] = folders;
	if (folders.length !== 1) return unknown;
	const named = args.map((arg) => arg.replace(/^\+?:(?=.)/, ""));
	const { remote, branches } = await pushOf(at, deletes ? named : args, step);
	if (!remote) return unknown;
	const isOne = (ref: string) => !branches || branches.some((name) => ref === `refs/heads/${name}` || ref === `refs/tags/${name.replace(/^tag /, "")}` || ref === name);
	const told = await ask(at, "-c", "credential.interactive=false", "ls-remote", "--heads", "--tags", remote);
	let there = told?.split("\n").map((row) => row.split("\t")).filter(([, ref]) => ref && !ref.endsWith("^{}") && isOne(ref)) ?? null;
	if (!there) {
		// It can't be reached now, and most likely the push can't either.
		if (!deletes) return [];
		const last = await Promise.all((branches ?? [""]).map(async (name) => [name && (await known(at, remote, name)) || "", `refs/heads/${name}`]));
		if (last.some(([commit]) => !commit)) return unknown;
		there = last;
	}
	if (!there.length) return [];
	if (await ask(at, "rev-list", "--no-walk", "--quiet", ...there.map(([commit]) => commit)) === null) return [{ why: "there are commits of others that this repository doesn't have", plain: false }];
	return [{ undo: there.map(([commit, ref]) => `Before the push ${ref.replace(/^refs\/(?:heads|tags)\//, "")} of ${remote} was ${commit}: git push --force ${remote} ${commit}:${ref}`) }];
}

/** `[IO.File]::Delete('a.txt')`, and Windows' own ways into the recycle bin. */
async function byCall(step: Step, at: number, files: Names, look: Look): Promise<Loss[]> {
	const all: Loss[] = [];
	for (const call of step.command.calls) {
		const given = files.inBrackets(at, call);
		const words = given.flatMap(({ command }) => command.words);
		const [type, method] = call.includes("::") ? call.split("::") : ["", call];
		const isOfFiles = /^\[(?:system\.)?(?:io\.(?:file|directory)|microsoft\.visualbasic\.fileio\.filesystem)\]$/.test(type);
		if (isOfFiles && /^delete/.test(method)) {
			const some = words[0] ? await files.of(words[0], files.indexOf(given[0])) : null;
			const losses: Loss[] = some ? [{ files: some, plain: false }] : [IN_CODE];
			all.push(...words.some(({ text }) => /SendToRecycleBin/i.test(text)) || files.gives(words, /SendToRecycleBin/i) ? await toBin(losses, step, look) : losses);
		} else if (!type && method === "delete" && step.shell === "powershell" && files.namesFiles()) all.push(IN_CODE);
		else if (method === "movehere" || (method === "invokeverb" && /^delete$/i.test(words[0]?.text ?? ""))) {
			const items = method === "movehere" ? given : files.inBrackets(at, "parsename");
			const [word] = items.flatMap(({ command }) => command.words);
			const some = word ? await files.of(word, files.indexOf(items[0])) : null;
			if (some) all.push(...await toBin([{ files: some, plain: false }], step, look));
		}
	}
	return all;
}

/** How Python, JavaScript, Ruby, Perl and PHP delete files. What only takes an empty folder isn't among them. */
const CALLS = /(?:\bos\.(?:remove|unlink)|(?:\bshutil\.|\b)rmtree|\b(?:fs|fsp|promises|fsPromises)\.(?:rm|unlink|remove)|\b(?:rm|unlink|remove)Sync|\bDeno\.remove(?:Sync)?|\bFile\.(?:delete|unlink)|\bFileUtils\.(?:rm\w*|remove\w*)|\bawait\s+(?:rm|unlink)|\bunlink)(?:\s*\(|(?=\s+['"$]))/g;
const TEXT = String.raw`(?:[rb]?"([^"\n]*)"|[rb]?'([^'\n]*)')`;
const PATH = String.raw`(?:(?:\w+\.)*(?:Path|str)\(\s*)?`;
const ARGUMENT = new RegExp(String.raw`^${PATH}(?:${TEXT}|[$@]?([A-Za-z_]\w*))\s*\)?\s*(?:[,);\n]|$)`);
const RECEIVER = new RegExp(String.raw`(?:\bPath\(\s*${TEXT}\s*\)|\b([A-Za-z_]\w*))\.$`);
const OF_BIN = /\bsend2trash\s*\(/g;
const MAKES_OWN = /\btempfile\b|\bmkdtemp|\bmkstemp|\btmpdir\(|\bgettempdir\(|\bmktmpdir/;
const LINES = /\b(?:os\.(?:system|popen)|subprocess\.\w+|exec(?:Sync|File|FileSync)?|spawn(?:Sync)?|system)\s*\(\s*(?:(["'`])((?:(?!\1)[^\\]|\\.)*)\1\s*(?:,\s*\[([^\]]*)\])?|\[([^\]]*)\])/gs;

async function byCode(step: Step, look: Look, depth: number): Promise<Loss[]> {
	const { name, args, command } = step;
	const at = args.findIndex((arg) => /^(?:--eval|--print|eval|-[a-z]*[cepr])$/i.test(arg));
	if (step.inner || !(LANGUAGES.has(name) || RUNNERS.has(name))) return [];
	const codes = [...LANGUAGES.has(name) ? (at < 0 ? [] : args.slice(at + 1)) : args.filter((arg) => /\(|\bunlink\b/.test(arg)), ...command.texts];
	const all: Loss[] = [];
	for (const code of codes) {
		for (const [pattern, isBinned] of [[CALLS, false], [OF_BIN, true]] as const) for (const call of code.matchAll(pattern)) {
			const files = await namedIn(code, call.index, call[0], step);
			const losses: Loss[] = files ? [{ files, plain: false }] : [IN_CODE];
			all.push(...isBinned ? await toBin(losses, step, look) : losses);
		}
		for (const [, , first, rest, list] of code.matchAll(LINES)) {
			const more = [...(rest ?? list ?? "").matchAll(/(["'`])(.*?)\1/g)].map(([, , text]) => (/^[\w./:=-]+$/.test(text) ? text : `'${text}'`));
			await lineIn([...first === undefined ? [] : [first], ...more].join(" "), step, look, depth);
		}
	}
	return all;
}

/** The files that a call takes away; null when the code doesn't say it plainly. */
async function namedIn(code: string, start: number, call: string, step: Step): Promise<string[] | null> {
	const rest = code.slice(start + call.length).trimStart();
	// `Path('a').unlink()`, and not `require('fs').unlinkSync('a')`.
	const [, double, single, variable] = (/^(?:\)|missing_ok)/.test(rest) ? RECEIVER.exec(code.slice(0, start)) : ARGUMENT.exec(rest)) ?? [];
	const text = double ?? single;
	if (text !== undefined) return filesIn(text, step);
	if (!variable) return null;
	const given = [...code.matchAll(new RegExp(String.raw`(?<![\w.])${variable}\s*=\s*([^=\n;][^\n;]*)|\bas\s+${variable}\b`, "g"))];
	if (given.length > 1) return null;
	if (given.length) {
		const [, value] = given[0];
		if (MAKES_OWN.test(value ?? code)) return [];
		const [, one, other] = new RegExp(String.raw`^${PATH}${TEXT}\s*\)?\s*$`).exec(value ?? "") ?? [];
		return (one ?? other) === undefined ? null : filesIn(one ?? other, step);
	}
	const each = String.raw`\bfor\s*\(?\s*(?:const\s+|let\s+|var\s+)?${variable}\s+(?:in|of)\s+(?:(?:sorted|list|set)\(\s*)?`;
	const [, list] = new RegExp(String.raw`${each}[[(]([^\])]*)[\])]`).exec(code) ?? [];
	if (list !== undefined && /^\s*(?:"[^"]*"|'[^']*')(?:\s*,\s*(?:"[^"]*"|'[^']*'))*\s*,?\s*$/.test(list)) {
		const all = await Promise.all([...list.matchAll(/(["'])(.*?)\1/g)].map(([, , text]) => filesIn(text, step)));
		return all.includes(null) ? null : all.flatMap((some) => some ?? []);
	}
	const [, one, other] = new RegExp(String.raw`${each}(?:glob\.)?i?glob\(\s*${TEXT}`).exec(code) ?? [];
	if ((one ?? other) !== undefined) return filesIn(one ?? other, step);
	const [, folder, folder2, deep, own, own2] = new RegExp(String.raw`${each}(?:\w+\.)*Path\(\s*${TEXT}?\s*\)\.(r?)glob\(\s*${TEXT}`).exec(code) ?? [];
	const pattern = own ?? own2;
	return pattern === undefined ? null : filesIn(`${folder ?? folder2 ?? "."}/${deep && !pattern.startsWith("**/") ? "**/" : ""}${pattern}`, step);
}

/** By a name in a program's code, which goes from its folder and may have `**` in it. */
async function filesIn(text: string, step: Step): Promise<string[] | null> {
	if (/[$`{}]/.test(text)) return null;
	const names = new Names([{ ...step, shell: onWindows ? "cmd" : "bash", given: null }], "");
	const word = (text: string): Piece => ({ text, open: false, quoted: !onWindows && !/[*?]/.test(text) });
	const [, folder, own] = /^(.*?)\*\*\/(.*)$/s.exec(text.replaceAll("\\", "/")) ?? [];
	if (own === undefined) return names.of(word(text), 0);
	const folders = await names.of(word(folder || "."), 0);
	if (!folders || own.includes("/")) return folders;
	const pattern = new RegExp(`^${own.replace(/[$()+.[\\\]^{|}]/g, "\\$&").replaceAll("*", ".*").replaceAll("?", ".")}$`, onWindows ? "i" : "");
	return below(folders, (one) => pattern.test(one.name));
}
