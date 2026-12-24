/** A folder outside of the project from before a command, and what the command made of it: for the skills that all sessions share. */

import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative } from "node:path";
import type { Changed, ToolContext } from "../api";
import { count, reason } from "./args";
import { LARGE, type Before, type Changes } from "./changes";
import { isFar, isFolder, isInside, itselfAt, realPath, slashes, spelled } from "./files";
import { isSkill, skillsIn } from "./places";
import { compare, decode, linesOf, sizeOf } from "./text";

const MOST_FILES = 2_000;
const MOST_BYTES = 50 * 2 ** 20;
const MOST_AFTER = 20_000; // A command may have put a whole package there.
const MOST_NAMED = 10;

/** `files`: by their spelling. `isShared`: a command of another session ran at the same time, so nobody knows whose a change is. */
export interface Kept { session: string; folder: string; files: Map<string, Before>; since: number; isShared: boolean }
/** Those of the commands that run now, of all sessions in this program. */
const open = new Set<Kept>();

function inFolder(folder: string, most: number) {
	const found = { files: [] as string[], links: [] as string[], bytes: 0 };
	const left = isFolder(folder) ? [folder] : [];
	for (let at = left.pop(); at !== undefined && found.files.length <= most; at = left.pop()) for (const entry of readdirSync(at, { withFileTypes: true })) {
		const path = join(at, entry.name);
		if (entry.isDirectory()) left.push(path);
		else if (entry.isSymbolicLink()) found.links.push(path);
		else {
			found.files.push(path);
			found.bytes += statSync(path, { throwIfNoEntry: false })?.size ?? 0;
		}
	}
	return found;
}

/** Why there can't be a copy of this folder that covers a change to these paths in it; null when there can. */
export function notKept(folder: string, touched: string[]): string | null {
	try {
		const { files, links, bytes } = inFolder(folder, MOST_FILES);
		if (files.length > MOST_FILES) return `${slashes(folder)} has more than ${count(MOST_FILES, "file")}`;
		if (bytes > MOST_BYTES) return `${slashes(folder)} has more than ${MOST_BYTES / 2 ** 20} MB`;
		const own = touched.map(itselfAt);
		const link = own.find((path) => spelled(realPath(path)) !== spelled(path)) ?? links.find((link) => own.some((path) => isInside(path, link)));
		return link === undefined ? null : `${slashes(link)} is a link`;
	} catch (error) {
		return reason(error);
	}
}

async function copiesOf(changes: Changes, session: string, paths: Iterable<string>, stores: boolean): Promise<Map<string, Before>> {
	const files = new Map<string, Before>();
	for (const path of paths) {
		if (files.size % 50 === 49) await new Promise((resolve) => setImmediate(resolve)); // Other sessions go on meanwhile.
		const isLarge = (statSync(path, { throwIfNoEntry: false })?.size ?? 0) > LARGE;
		files.set(spelled(path), isLarge ? { turn: 0, path, copy: "?" } : changes.copyOf(session, 0, path, stores));
	}
	return files;
}

/** Fails when it can't: then nothing may be changed. */
export async function keepFolder(changes: Changes, session: string, folder: string): Promise<Kept> {
	const why = notKept(folder, []);
	if (why) throw new Error(why);
	const kept: Kept = { session, folder, files: new Map(), since: Date.now(), isShared: false };
	for (const other of open) if (other.session !== session && (isInside(other.folder, folder) || isInside(folder, other.folder))) kept.isShared = other.isShared = true;
	open.add(kept);
	try {
		kept.files = await copiesOf(changes, session, inFolder(folder, MOST_FILES).files, true);
	} catch (error) {
		open.delete(kept);
		throw error;
	}
	return kept;
}

type Bytes = Buffer | null;
/** The file as it is; null when it isn't there. */
export function bytesOf(path: string): Bytes {
	const found = statSync(path, { throwIfNoEntry: false });
	return found?.isFile() ? (found.size > LARGE ? Buffer.alloc(1) : readFileSync(path)) : null;
}

/** One file of the shared skills that a session changed, for the user, who is told of each; none for a file that is elsewhere. */
export function ofSkill(where: ToolContext, path: string, before: Bytes, after: Bytes, kept: boolean): Changed[] {
	if (isFar(path) || !isSkill(where, path) || (before && after ? before.equals(after) : before === after)) return [];
	const [name] = slashes(relative(skillsIn(where), realPath(path))).split("/");
	const [old, now] = [before, after].map((bytes) => linesOf(bytes ? decode(bytes)?.text ?? "" : ""));
	return [{ kind: "skill", name, path, state: before ? (after ? "changed" : "gone") : "new", ...sizeOf(compare(old, now)), kept }];
}

/** Writes down what changed there since, tells the user, and says it for the model. `goesOn`: the command still runs, and this is asked again at its end. */
export async function settle(changes: Changes, kept: Kept, context: ToolContext, goesOn = false): Promise<string> {
	const { session, folder } = kept;
	try {
		const start = Date.now();
		const paths = new Map(inFolder(folder, MOST_AFTER).files.map((path) => [spelled(path), path]));
		for (const [key, { path }] of kept.files) if (!paths.has(key)) paths.set(key, path);
		const now = await copiesOf(changes, session, paths.values(), goesOn);
		const names: string[] = [];
		const changed: Changed[] = [];
		for (const [key, path] of paths) {
			const was = kept.files.get(key) ?? { turn: 0, path, copy: null };
			const is = now.get(key)?.copy ?? null;
			const written = was.copy !== is && was.copy !== "?" && changes.did(session, was, kept.since, kept.isShared);
			if (!written) continue;
			changed.push(...ofSkill(context, path, was.copy === null ? null : changes.content(session, was.copy), bytesOf(path), !written.mixed));
			names.push(`${slashes(relative(folder, path))}${was.copy === null ? " (new)" : is === null ? " (gone)" : ""}`);
		}
		if (names.length) changes.add(session, []);
		if (changed.length) context.did({ changed });
		if (goesOn) [kept.files, kept.since] = [now, start];
		const more = names.length > MOST_NAMED ? ` and ${count(names.length - MOST_NAMED, "more", "more")}` : "";
		return names.length ? `It changed the user's skills in ${slashes(folder)}: ${names.sort().slice(0, MOST_NAMED).join(", ")}${more}.` : "";
	} catch (error) {
		return `What it changed in ${slashes(folder)} couldn't be looked at: ${reason(error)}.`;
	} finally {
		if (!goesOn) open.delete(kept);
	}
}
