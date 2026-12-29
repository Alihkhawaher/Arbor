/** A folder outside of the project from before a command, and what the command made of it: for the skills that all sessions share. */

import { closeSync, existsSync, lstatSync, openSync, readdirSync, readFileSync, statSync } from "node:fs";
import { basename, join, relative } from "node:path";
import type { Changed, ToolContext } from "../api";
import { count, reason } from "./args";
import { LARGE, type Before, type Changes } from "./changes";
import { isFolder, isInside, itselfAt, realPath, shown, slashes, spelled } from "./files";
import { decode } from "./text";
import { told } from "./told";

const MOST_FILES = 2_000;
const MOST_BYTES = 50 * 2 ** 20;
const MOST_AFTER = 20_000; // A command may have put a whole package there.
const MOST_NAMED = 10;
/** Of what a command deletes for good in Bypass. */
const MOST_GONE = 500;
const MOST_GONE_BYTES = 300 * 2 ** 20;

/** `files`: by their spelling. `isShared`: a command of another session ran at the same time, so nobody knows whose a change is. */
export interface Kept { session: string; folders: string[]; isSkills: boolean; isGone?: boolean; files: Map<string, Before>; since: number; isShared: boolean }
/** Those of the commands that run now, of all sessions in this program. */
const open = new Set<Kept>();

/** What a project's tools put there and make again: `npm install`. */
const REMADE = /^(?:node_modules|\.venv|venv|__pycache__)$/;

/** `isSkills`: else what is made again is passed over. One of `folders` may be a file. */
function inFolders(folders: string[], most: number, isSkills: boolean) {
	const found = { files: folders.filter((path) => !isFolder(path) && existsSync(path)), links: [] as string[], bytes: 0 };
	for (const path of found.files) found.bytes += statSync(path).size;
	const left = folders.filter(isFolder);
	for (let at = left.pop(); at !== undefined && found.files.length <= most; at = left.pop()) for (const entry of readdirSync(at, { withFileTypes: true })) {
		const path = join(at, entry.name);
		if (entry.isDirectory()) isSkills || !REMADE.test(entry.name) ? left.push(path) : 0;
		else if (entry.isSymbolicLink()) found.links.push(path);
		else {
			found.files.push(path);
			found.bytes += statSync(path, { throwIfNoEntry: false })?.size ?? 0;
		}
	}
	return found;
}

const MADE_AGAIN = /^(?:node_modules|__pycache__|\.next|\.nuxt|\.svelte-kit|\.turbo|\.parcel-cache|\.gradle|\.(?:pytest|mypy|ruff)_cache|\.tox)$/i;
/** Whether a build or an install makes this folder again: by its name, or by what such a program puts into it. */
export const isRemade = (folder: string) => MADE_AGAIN.test(basename(folder)) || ["CACHEDIR.TAG", "pyvenv.cfg"].some((name) => existsSync(join(folder, name)));

/** All files in these files and folders, but for links and what is made again; or why they aren't copied before they are deleted. */
function toCopy(paths: string[]): string[] | { path: string; why: string } {
	const files = new Map<string, string>();
	let bytes = 0;
	for (const path of paths) {
		const left = [path];
		for (let at = left.pop(); at !== undefined; at = left.pop()) {
			const found = lstatSync(at, { throwIfNoEntry: false });
			if (!found || found.isSymbolicLink() || files.has(spelled(at))) continue;
			try {
				if (found.isDirectory()) {
					if (!isRemade(at)) left.push(...readdirSync(at).map((name) => join(at as string, name)));
					continue;
				}
				if (!found.isFile()) continue;
				bytes += found.size;
				files.set(spelled(at), at);
				if (bytes <= MOST_GONE_BYTES && files.size <= MOST_GONE) closeSync(openSync(at, "r")); // Fails when it can't be read.
			} catch (error) {
				return { path, why: `there is no copy of it: ${reason(error)}` };
			}
			if (bytes > MOST_GONE_BYTES) return { path, why: `more than ${MOST_GONE_BYTES / 2 ** 20} MB aren't copied first` };
			if (files.size > MOST_GONE) return { path, why: `more than ${count(MOST_GONE, "file")} aren't copied first` };
		}
	}
	return [...files.values()];
}
export const tooMuch = (paths: string[]) => {
	const files = toCopy(paths);
	return Array.isArray(files) ? null : files;
};

/** Why there can't be a copy of this folder, or file, that covers a change to these paths in it; null when there can. */
export function notKept(folder: string, touched: string[], isSkills = true): string | null {
	try {
		const { files, links, bytes } = inFolders([folder], MOST_FILES, isSkills);
		if (files.length > MOST_FILES) return `${slashes(folder)} has more than ${count(MOST_FILES, "file")}`;
		if (bytes > MOST_BYTES) return `${slashes(folder)} has more than ${MOST_BYTES / 2 ** 20} MB`;
		for (const path of files) {
			if (statSync(path).size > LARGE) return `${slashes(path)} is too large`;
			closeSync(openSync(path, "r")); // Fails when it can't be read.
		}
		const own = touched.map(itselfAt);
		const link = own.find((path) => spelled(realPath(path)) !== spelled(path)) ?? links.find((link) => own.some((path) => isInside(path, link)));
		return link === undefined ? null : `${slashes(link)} is a link`;
	} catch (error) {
		return reason(error);
	}
}

async function copiesOf(changes: Changes, session: string, paths: Iterable<string>, stores: boolean, isAll = false): Promise<Map<string, Before>> {
	const files = new Map<string, Before>();
	for (const path of paths) {
		if (files.size % 50 === 49) await new Promise((resolve) => setImmediate(resolve)); // Other sessions go on meanwhile.
		const isLarge = !isAll && (statSync(path, { throwIfNoEntry: false })?.size ?? 0) > LARGE;
		files.set(spelled(path), isLarge ? { turn: 0, path, copy: "?" } : changes.copyOf(session, 0, path, stores));
	}
	return files;
}

/** Fails when it can't: then nothing may be changed. */
export async function keepFolder(changes: Changes, session: string, folder: string): Promise<Kept> {
	return keep(changes, session, [folder], true);
}
/** Files and folders of a project without git, as `keepFolder` does it. */
export const keepOwn = (changes: Changes, session: string, folders: string[]) => keep(changes, session, [...new Set(folders.map(itselfAt))], false);

/** What a command, or `delete_file` past the recycle bin, deletes for good. */
export const keepGone = (changes: Changes, session: string, paths: string[]) => keep(changes, session, paths.map(itselfAt), false, true);

async function keep(changes: Changes, session: string, folders: string[], isSkills: boolean, isGone = false): Promise<Kept> {
	for (const folder of isGone ? [] : folders) {
		const why = notKept(folder, [], isSkills);
		if (why) throw new Error(why);
	}
	const files = isGone ? toCopy(folders) : null;
	if (files && !Array.isArray(files)) throw new Error(files.why);
	const kept: Kept = { session, folders, isSkills, isGone, files: new Map(), since: Date.now(), isShared: false };
	for (const other of open) if (other.session !== session && other.folders.some((one) => folders.some((folder) => isInside(one, folder) || isInside(folder, one)))) kept.isShared = other.isShared = true;
	open.add(kept);
	try {
		kept.files = await copiesOf(changes, session, files ?? inFolders(folders, MOST_FILES, isSkills).files, true, isGone);
	} catch (error) {
		open.delete(kept);
		throw error;
	}
	return kept;
}

type Bytes = Buffer | null;
/** The file as it is; null when it isn't there. */
function bytesOf(path: string): Bytes {
	const found = statSync(path, { throwIfNoEntry: false });
	return found?.isFile() ? (found.size > LARGE ? Buffer.alloc(1) : readFileSync(path)) : null;
}

const textOf = (bytes: Bytes) => bytes && (decode(bytes)?.text ?? "");

/** Writes down what changed there since, tells the user, and says it for the model. `goesOn`: the command still runs, and this is asked again at its end. */
export async function settle(changes: Changes, kept: Kept, context: ToolContext, goesOn = false): Promise<string> {
	const { session, folders, isSkills, isGone } = kept;
	const [folder] = folders;
	try {
		const start = Date.now();
		const paths = new Map((isGone ? [] : inFolders(folders, MOST_AFTER, isSkills).files).map((path) => [spelled(path), path]));
		for (const [key, { path }] of kept.files) if (!paths.has(key)) paths.set(key, path);
		const now = await copiesOf(changes, session, paths.values(), goesOn);
		const names: string[] = [];
		const changed: Changed[] = [];
		for (const [key, path] of paths) {
			const was = kept.files.get(key) ?? { turn: 0, path, copy: null };
			const is = now.get(key)?.copy ?? null;
			const written = was.copy !== is && was.copy !== "?" && changes.did(session, was, kept.since, kept.isShared);
			if (!written) continue;
			const [before, after] = [was.copy === null ? null : changes.content(session, was.copy), bytesOf(path)].map(textOf);
			changed.push(told(path, context.session, context.host.data, before, after, !written.mixed));
			if (isGone && is === null && was.copy) names.push(`${shown(context.session.folder, path)} as ${slashes(changes.placeOf(session, was.copy))}`);
			if (!isGone) names.push(`${slashes(relative(folder, path))}${was.copy === null ? " (new)" : is === null ? " (gone)" : ""}`);
		}
		if (names.length || changed.length) changes.add(session, []);
		if (changed.length) context.did({ changed });
		if (goesOn) [kept.files, kept.since] = [now, start];
		const more = names.length > MOST_NAMED ? ` and ${count(names.length - MOST_NAMED, "more", "more")}` : "";
		if (names.length && isGone) return `What it deleted has a copy: ${names.sort().slice(0, MOST_NAMED).join(", ")}${more}.`;
		return names.length && isSkills ? `It changed the user's skills in ${slashes(folder)}: ${names.sort().slice(0, MOST_NAMED).join(", ")}${more}.` : "";
	} catch (error) {
		return `What it changed in ${slashes(folder)} couldn't be looked at: ${reason(error)}.`;
	} finally {
		if (!goesOn) open.delete(kept);
	}
}
