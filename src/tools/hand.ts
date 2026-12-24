/** The user's own hand on the files: the page "Files". No tool gets here. Nothing is written over, and nothing is deleted for good. */

import { randomUUID } from "node:crypto";
import { lstatSync, readlinkSync, renameSync, statSync, type Stats } from "node:fs";
import { copyFile, lstat, mkdir, readdir, rm, stat, symlink, utimes, writeFile } from "node:fs/promises";
import { homedir, userInfo } from "node:os";
import { basename, dirname, isAbsolute, join, parse, resolve } from "node:path";
import type { FileEntry, Files, GitMark, Moved } from "../api";
import { reason } from "./args";
import { isDevice, isInside, isStrange, itselfAt, onWindows, realPath, spelled } from "./files";
import { git, runProgram, SETTINGS, settingsOfGit } from "./git";
import { MAIN, SYSTEM } from "./delete";
import { sharedIn } from "./places";
import { said, system, type Trash } from "./trash";
import { fitting } from "./walk";

const LISTED = 10_000;
const FOUND = 500;
const AT_ONCE = 32; // Folders that a search reads side by side.

const at = (path: string): Stats | undefined => lstatSync(path, { throwIfNoEntry: false });
const nameOf = (path: string) => basename(path) || path.replace(/[\\/]+$/, "") || path;

/** The path as it is meant, or why it can't be one. */
function whole(path: string): string {
	if (!isAbsolute(path) || /^[\\/]{2}[.?][\\/]/.test(path)) throw new Error(`${path} is no whole path.`);
	const all = resolve(path);
	if (isDevice(all) || (onWindows && all.slice(2).includes(":"))) throw new Error(`${path} is no file or folder.`);
	return all;
}

/** Why it can't be a name. */
function checkName(name: string): string {
	const own = name.trim();
	if (!own || /^\.{1,2}$/.test(own)) throw new Error("It needs a name.");
	const [sign] = (onWindows ? /[\\/:*?"<>|\0-\x1f]/ : /[/\0]/).exec(own) ?? [];
	if (sign) throw new Error(`A name can't have ${sign < " " ? "a sign that nobody sees" : sign} in it.`);
	if (onWindows && own.endsWith(".")) throw new Error("A name can't end in a dot on Windows.");
	if (isDevice(own)) throw new Error(`Windows keeps the name ${own} for itself.`);
	return own;
}

/** Windows moves these, as to OneDrive, and says so only there. */
const MOVED = ["Desktop", "Personal", "My Pictures", "My Music", "My Video", "{374DE290-123F-4565-9164-39C4925E467B}"];
const PLAIN = ["Desktop", "Documents", "Pictures", "Music", onWindows ? "Videos" : "Movies", "Downloads"];
let mains: Promise<string[]> | null = null;
/** The user's main folders, by where they are now. */
const mainFolders = () => (mains ??= (async () => {
	const key = "HKCU\\Software\\Microsoft\\Windows\\CurrentVersion\\Explorer\\User Shell Folders";
	const text = onWindows ? await said("reg", "query", key).catch(() => "") : "";
	const places = MOVED.map((name) => text.split(/\r?\n/).map((line) => line.trim().split(/ {4}/)).find(([own]) => own === name)?.[2]
		?.replace(/%(\w+)%/g, (all, name) => process.env[name] ?? all));
	return PLAIN.map((name, n) => {
		const place = places[n];
		return place && isAbsolute(place) && !isStrange(place, "") && at(place) ? resolve(place) : join(homedir(), name);
	});
})());

async function drives(): Promise<string[]> {
	const user = userInfo().username;
	const all = onWindows ? [..."ABCDEFGHIJKLMNOPQRSTUVWXYZ"].map((letter) => `${letter}:\\`)
		: ["/", ...(await Promise.all(["/Volumes", `/media/${user}`, `/run/media/${user}`]
			.map((folder) => readdir(folder).then((names) => names.map((name) => join(folder, name)), () => [])))).flat()];
	// One of another computer that is off may take a minute to say so.
	const late = new Promise<false>((resolve) => void setTimeout(resolve, 2_000, false).unref());
	const there = await Promise.all(all.map((drive) => Promise.race([stat(drive).then(() => true, () => false), late])));
	return all.filter((_, n) => there[n]);
}

/** What Windows itself hides in a folder. Node doesn't say it, and `dir` takes the folder from where it runs. */
async function hiddenIn(folder: string): Promise<Set<string>> {
	if (!onWindows || /^\\\\/.test(folder)) return new Set();
	const answer = await runProgram(join(system, "cmd.exe"), ["/d", "/u", "/c", "dir /a:h /b"], folder, { seconds: 5 }).catch(() => null);
	return new Set(answer?.out.toString("utf16le").split("\r\n"));
}

async function entryOf(path: string, name: string, own: string, isHidden: boolean): Promise<FileEntry | null> {
	const found = await lstat(path).catch(() => null);
	if (!found) return null; // Gone meanwhile, or closed to us.
	const link = found.isSymbolicLink();
	// Where one leads to another computer it isn't looked at: that would send the user's name there.
	const there = link ? (isStrange(path, own) ? null : await stat(path).catch(() => null)) : found;
	const folder = there?.isDirectory() ?? false;
	return { path, name, folder, link, hidden: isHidden || name.startsWith("."), size: folder ? 0 : there?.size ?? 0, changed: found.mtimeMs };
}

/** What git says of each name in a folder. A repository may name programs that make its files ready: none is started. */
async function marksIn(folder: string): Promise<Record<string, GitMark>> {
	const ask = async (off: string[][], ...args: string[]) => {
		const answer = await git(folder, args, { env: settingsOfGit([...SETTINGS, ...off]), seconds: 30 }).catch(() => null);
		return answer?.ok ? answer.out.toString() : null;
	};
	const [prefix, filters] = await Promise.all([ask([], "rev-parse", "--show-prefix"), ask([], "config", "--name-only", "-z", "--get-regexp", "^filter\\..*\\.(clean|process|required)$")]);
	if (prefix === null) return {};
	const off = (filters ?? "").split("\0").filter(Boolean).map((key) => [key, /required$/i.test(key) ? "false" : ""]);
	const text = await ask(off, "status", "--porcelain", "-z", "--no-renames", "--untracked-files=normal", "--ignored=matching", "--ignore-submodules=dirty", "--", ".");
	const here = prefix.replace(/\n$/, "");
	const marks: Record<string, GitMark> = Object.create(null);
	let all: GitMark | null = null; // The folder is in one that git doesn't know, or leaves out.
	for (const row of (text ?? "").split("\0")) {
		const [state, path] = [row.slice(0, 2), row.slice(3)];
		if (!path) continue;
		const mark: GitMark = state === "??" ? "U" : state === "!!" ? "I" : state.includes("A") ? "A" : "M";
		if (path.endsWith("/") && here.startsWith(path)) all = mark;
		if (!path.startsWith(here) || path === here) continue;
		const [name, below] = path.slice(here.length).split(/\/(.*)/s);
		// Of what is deeper only a change says something of the folder.
		if (!below) marks[name] = mark;
		else if (mark !== "I") marks[name] = "M";
	}
	if (all) for (const name of await readdir(folder)) marks[name] ??= all;
	return marks;
}

export class Hand implements Files {
	private readonly under = new Map<string, AbortController>();

	constructor(private readonly data: string, private readonly trash: Trash) {}

	async places(): Promise<{ path: string; name: string; drive: boolean }[]> {
		const [folders, roots] = await Promise.all([mainFolders(), drives()]);
		return [...[homedir(), ...folders].filter((path) => at(path)).map((path) => ({ path, name: basename(path), drive: false })),
			...roots.map((path) => ({ path, name: nameOf(path), drive: true }))];
	}

	async list(name: string): Promise<{ found: FileEntry[]; more: boolean }> {
		const folder = whole(name);
		const [names, hidden] = await Promise.all([readdir(folder).catch((error) => {
			throw new Error(`${folder} can't be shown: ${reason(error)}.`);
		}), hiddenIn(folder)]);
		const found = await Promise.all(names.slice(0, LISTED).map((name) => entryOf(join(folder, name), name, folder, hidden.has(name))));
		return { found: found.filter((one) => one !== null), more: names.length > LISTED };
	}

	marks = async (folder: string) => marksIn(whole(folder));

	async search(name: string, words: string, work: string): Promise<{ found: FileEntry[]; more: boolean }> {
		return this.doing(`search ${work}`, async (signal) => {
			const top = whole(name);
			const fits = words.trim().split(/\s+/).filter(Boolean).map((word) => {
				const small = word.normalize().toLowerCase();
				return /[*?]/.test(word) ? fitting(word) : (name: string) => name.normalize().toLowerCase().includes(small);
			});
			const found: FileEntry[] = [];
			if (!fits.length) return { found, more: false };
			// The nearest first. Links aren't followed: they lead elsewhere, or around.
			for (let folders = [top]; folders.length && !signal.aborted && found.length <= FOUND; ) {
				const next: string[] = [];
				for (let n = 0; n < folders.length && !signal.aborted && found.length <= FOUND; n += AT_ONCE) {
					await Promise.all(folders.slice(n, n + AT_ONCE).map(async (folder) => {
						const entries = await readdir(folder, { withFileTypes: true }).catch(() => []);
						for (const entry of entries) if (entry.isDirectory()) next.push(join(folder, entry.name));
						const names = entries.map((entry) => entry.name).filter((name) => fits.every((fit) => fit(name))).slice(0, FOUND + 1);
						for (const one of await Promise.all(names.map((name) => entryOf(join(folder, name), name, top, false)))) if (one) found.push(one);
					}));
				}
				folders = next;
			}
			return { found: found.slice(0, FOUND), more: signal.aborted || found.length > FOUND };
		});
	}

	async make(folder: string, name: string, isFolder: boolean): Promise<string> {
		const path = join(this.into(folder), checkName(name));
		try {
			await (isFolder ? mkdir(path) : writeFile(path, "", { flag: "wx" }));
		} catch (error) {
			throw new Error((error as NodeJS.ErrnoException).code === "EEXIST" ? taken(path) : `${basename(path)} couldn't be made: ${reason(error)}.`);
		}
		return path;
	}

	async rename(name: string, to: string): Promise<string> {
		const path = await this.own(name);
		const next = join(dirname(path), checkName(to));
		if (next === path) return path;
		try {
			this.move(path, next);
		} catch (error) {
			throw new Error(`${basename(path)} still has its name. ${sentence(error)}`);
		}
		return next;
	}

	/** Looks and moves in one go, so that nothing of Arbor's comes between. The same name with other capitals is the thing itself. */
	private move(path: string, next: string): void {
		const [one, two] = [at(path), at(next)];
		if (two && !(spelled(path) === spelled(next) && one?.ino === two.ino)) throw new Error(taken(next));
		renameSync(path, next);
	}

	put = (paths: string[], folder: string, how: "copy" | "move", work: string): Promise<Moved> => this.each(paths, work, async (name, signal) => {
		const to = this.into(folder);
		const path = how === "move" ? await this.own(name) : itselfAt(whole(name));
		if (parse(path).root === path) throw new Error("It is a whole drive.");
		if (!at(path)) throw new Error("It isn't there any more.");
		if (isInside(realPath(path), realPath(to)) && !at(path)?.isSymbolicLink()) throw new Error("It can't go into itself.");
		const next = join(to, basename(path));
		if (how === "move") {
			if (at(next)) throw new Error(taken(next));
			try {
				this.move(path, next);
				return next;
			} catch (error) {
				if ((error as NodeJS.ErrnoException).code !== "EXDEV") throw error;
			}
			const why = await this.trash.refuses(path);
			if (why) throw new Error(`Only a copy can go to another drive, as the one here would be gone for good: ${why}.`);
		}
		// Beside its place under a name of its own, until it is whole.
		const beside = join(to, `.${randomUUID().slice(0, 8)}.part`);
		try {
			await copied(path, beside, signal);
			if (how === "move") await this.trash.take(path);
		} catch (error) {
			await rm(beside, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 }).catch(() => {});
			throw error;
		}
		const { name: stem, ext } = at(beside)?.isDirectory() ? { name: basename(path), ext: "" } : parse(path);
		for (let n = 1; ; n++) {
			const free = n === 1 ? next : join(to, `${stem} (${n})${ext}`);
			if (at(free)) continue;
			try {
				renameSync(beside, free);
			} catch (error) {
				throw new Error(`It is in ${to} as ${basename(beside)}, and couldn't get its name: ${reason(error)}.`);
			}
			return free;
		}
	});

	bin = (paths: string[], work: string): Promise<Moved> => this.each(paths, work, async (name) => {
		const path = await this.own(name);
		const why = await this.trash.refuses(path);
		if (why) throw new Error(`The recycle bin can't keep it, and Arbor deletes nothing for good: ${why}.`);
		await this.trash.take(path);
		return path;
	});

	async stop(work: string): Promise<void> {
		for (const name of [work, `search ${work}`]) this.under.get(name)?.abort();
	}

	/** One after the other. What is in a folder that is named as well goes with it. */
	private each(names: string[], work: string, one: (name: string, signal: AbortSignal) => Promise<string>): Promise<Moved> {
		return this.doing(work, async (signal) => {
			const all: Moved = { done: [], not: [] };
			const isWithin = (name: string) => names.some((other) => other !== name && spelled(other) !== spelled(name) && isInside(other, name));
			for (const name of new Set(names.filter((name) => !isWithin(name)))) {
				try {
					if (signal.aborted) throw new Error(STOPPED);
					all.done.push(await one(name, signal));
				} catch (error) {
					all.not.push({ path: name, why: sentence(error) });
				}
			}
			return all;
		});
	}

	private async doing<Kind>(work: string, run: (signal: AbortSignal) => Promise<Kind>): Promise<Kind> {
		const control = new AbortController();
		this.under.get(work)?.abort();
		this.under.set(work, control);
		try {
			return await run(control.signal);
		} finally {
			if (this.under.get(work) === control) this.under.delete(work);
		}
	}

	/** Why nothing is changed in there: it belongs to the system or to Arbor. */
	private closed(path: string): string | null {
		if (SYSTEM.some((folder) => isInside(folder, path))) return "it belongs to the system";
		return isInside(realPath(this.data), path) && !sharedIn(realPath(this.data)).some((shared) => isInside(shared, path)) ? "it is Arbor's own" : null;
	}

	/** A folder that something is put into. */
	private into(name: string): string {
		const folder = whole(name);
		const why = this.closed(realPath(folder));
		if (why) throw new Error(`Nothing is put into ${folder}: ${why}.`);
		if (!statSync(folder, { throwIfNoEntry: false })?.isDirectory()) throw new Error(`${folder} is no folder that is there.`);
		return folder;
	}

	/** Something that may be moved away or get another name. A link is meant itself, not what it leads to. */
	private async own(name: string): Promise<string> {
		const path = itselfAt(whole(name));
		const holds = (folder: string) => isInside(path, realPath(folder)) || isInside(path, folder);
		const mains = [...MAIN.map((name) => join(homedir(), name)), ...await mainFolders()];
		const why = parse(path).root === path ? "it is a whole drive" : holds(homedir()) ? "it is your own folder, or holds it"
			: mains.some(holds) ? "it is one of your main folders, or holds one" : [this.data, ...sharedIn(this.data)].some(holds) ? "Arbor's own data is in it"
			: SYSTEM.some(holds) ? "it belongs to the system" : this.closed(path);
		if (why) throw new Error(`Arbor leaves ${nameOf(path)} as it is: ${why}.`);
		if (!at(path)) throw new Error("It isn't there any more.");
		return path;
	}
}

/** What is said here is one already. */
function sentence(error: unknown): string {
	const why = reason(error);
	return why.endsWith(".") ? why : `${why[0].toUpperCase()}${why.slice(1)}.`;
}
const STOPPED = "You stopped it before.";
const taken = (path: string) => `${basename(path)} is there already.`;

/** Copies a file, a link or a folder to where nothing is. Fails as soon as it is stopped, after the file it is at. */
async function copied(from: string, to: string, signal: AbortSignal): Promise<void> {
	if (signal.aborted) throw new Error(STOPPED);
	const found = await lstat(from);
	if (found.isSymbolicLink()) {
		const isFolder = await stat(from).then((there) => there.isDirectory(), () => false);
		return symlink(readlinkSync(from), to, !isFolder ? "file" : isAbsolute(readlinkSync(from)) ? "junction" : "dir");
	}
	if (found.isDirectory()) {
		await mkdir(to, { mode: (found.mode & 0o777) | 0o700 });
		for (const name of await readdir(from)) await copied(join(from, name), join(to, name), signal);
	} else if (found.isFile()) await copyFile(from, to, 1); // 1: fails when something is there.
	else throw new Error(`${from} is no file or folder.`);
	await utimes(to, found.atime, found.mtime).catch(() => {}); // One that can't be written.
}
