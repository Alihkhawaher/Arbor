/**
 * The files that the media tools read and write, and what asks about them. The keys of lasting answers are those of the file tools.
 */

import { existsSync, mkdirSync, realpathSync, statSync, writeFileSync } from "node:fs";
import { readFile } from "node:fs/promises";
import { homedir } from "node:os";
import { basename, dirname, extname, isAbsolute, join, parse, relative, resolve } from "node:path";
import type { Need, ToolContext } from "../../api";
import { say } from "../util";
import { endingOf, kindOf, sizeOf, typeByName, typeOf } from "./kinds";
import type { Medium } from "./server";

const LARGEST = 200 * 1024 * 1024;

/** On another computer, or a device: only to look at it may already send something out. */
const isFar = (path: string) => process.platform === "win32" && (
	/^[\\/]{2}/.test(path) || /(^|[\\/])(con|prn|aux|nul|com\d|lpt\d)(\.[^\\/]*)?$/i.test(path)
);

function realPath(path: string): string {
	if (isFar(path)) return path;
	try {
		return realpathSync.native(path);
	} catch {
		return dirname(path) === path ? path : join(realPath(dirname(path)), basename(path));
	}
}

function isInside(folder: string, path: string): boolean {
	const way = relative(folder, path);
	return !/^\.\.($|[\\/])/.test(way) && !isAbsolute(way);
}

export function pathOf({ session }: Pick<ToolContext, "session">, given: string): string {
	if (!given.trim()) throw new Error("Give the file's path.");
	return resolve(session.folder, given.trim());
}

const farAway = (path: string): Need => ({ why: `Reads from another computer or a device: ${path}`, always: true, beyond: true });

/** Why showing these to the user asks: the model reads none of them, so it is only for what isn't here. Secure keeps to what it may read. */
export function asksToShow(context: ToolContext, given: string[]): Need[] {
	const { session, host } = context;
	if (session.asking === "secure") return asksToRead(context, given);
	return given.map((one) => pathOf(context, one)).filter((path) => isFar(path) && !host.attached(session.id).includes(path)).map(farAway);
}

/** Why reading these asks. */
export function asksToRead(context: ToolContext, given: string[]): Need[] {
	const { session, host } = context;
	const attached = host.attached(session.id);
	return given.filter((path) => path.trim()).flatMap((one): Need[] => {
		const path = pathOf(context, one);
		if (attached.includes(path)) return [];
		if (isFar(path)) return [farAway(path)];
		const real = realPath(path);
		if (isInside(realPath(session.folder), real) || attached.some((file) => realPath(file) === real)) return [];
		const above: string[] = [];
		for (let folder = dirname(real); above.at(-1) !== folder; folder = dirname(folder)) above.push(folder);
		if (isInside(realPath(host.data), real)) {
			// What a session was given is in a folder with its name.
			return above.some((folder) => basename(folder) === session.id) ? [] : [
				{ why: `Reads one of Arbor's own files, which may hold what is private: ${path}`, always: true, beyond: true },
			];
		}
		if (session.asking !== "secure" && above.some((folder) => host.allowed(session.id, `read:${folder}`) || host.allowed(session.id, `edit:${folder}`)))
			return [];
		const [folder] = above;
		// A whole drive, or all that is the user's.
		const isWide = parse(folder).root === folder || isInside(folder, realPath(homedir()));
		return [{
			why: `Reads outside this session's folder: ${path}`, beyond: true,
			...(isWide ? {} : {
				again: { keys: [`read:${folder}`], label: `in ${folder}, until this session ends`, until: "session" },
			}),
		}];
	});
}

export const SAVING: Need = {
	why: "Saves a new file in this session's folder",
	again: { keys: ["edit"], label: "for changes to files in this folder, until this session ends", until: "session" },
};

/** A place in the session's folder, whatever links are on the way. */
function inside({ session, host }: ToolContext, given: string): string {
	const path = resolve(session.folder, given.trim());
	const [folder, real, data] = [session.folder, path, host.data].map(realPath);
	if (isFar(path) || !isInside(folder, real) || relative(folder, real).includes(":"))
		throw new Error(`${given} is outside of the session's folder, ${session.folder}. Save it in there.`);
	if (/(^|[\\/])\.git([\\/]|$)/i.test(real) || (isInside(data, real) && !isInside(data, folder)))
		throw new Error(`${given} is no place for this: programs keep their own files there.`);
	return path;
}

/** Where something new goes, without its ending. */
export function placeFor(context: ToolContext, usual: string, given: string, words: string, fallback: string): string {
	const plain = words.normalize("NFKD").replace(/\p{M}/gu, "").toLowerCase();
	const first = plain.split(/[^a-z0-9]+/).filter(Boolean).slice(0, 6).join("-").slice(0, 48);
	const now = new Date();
	const stamp = new Date(
		now.getTime() - now.getTimezoneOffset() * 60_000
	).toISOString().slice(0, 19).replace(/[-:]/g, "").replace("T", "-");
	const name = `${first.replace(/-$/, "") || fallback}-${stamp}`;
	if (!given.trim()) return join(inside(context, usual), name);
	const path = inside(context, given);
	if (statSync(path, { throwIfNoEntry: false })?.isDirectory()) return join(path, name); // "media" means in it.
	return typeByName(path) ? path.slice(0, -extname(path).length) : path;
}

/** Writes it beside whatever is there, never over it. Its ending says what it is. */
export function save(files: Medium[], place: string): string[] {
	mkdirSync(dirname(place), { recursive: true });
	return files.map(({ bytes, type }, at) => {
		const stem = files.length > 1 ? `${place}-${at + 1}` : place;
		for (let turn = 1; ; turn++) {
			const path = `${stem}${turn > 1 ? `-${turn}` : ""}.${endingOf(type)}`;
			if (existsSync(path)) continue;
			try {
				writeFileSync(path, bytes, { flag: "wx" });
				return path;
			} catch (error) {
				if ((error as NodeJS.ErrnoException).code !== "EEXIST") throw new Error(`${path} can't be written: ${say(error)}`);
			}
		}
	});
}

/** The file's kind by its name; an error when it isn't there or is none of `kinds`. */
export function look(path: string, kinds: string[]): { type: string; size: number } {
	const name = basename(path);
	const type = typeByName(name);
	if (!kinds.includes(kindOf(type))) throw new Error(`${name} is no ${kinds.join(", ").replace(/, (\w+)$/, " or $1")} file.`);
	const found = statSync(path, { throwIfNoEntry: false });
	if (!found?.isFile()) throw new Error(`There is no file ${path}.`);
	return { type, size: found.size };
}

/** A file to send to a media server. */
export async function load(path: string, kinds: string[]): Promise<Medium> {
	const { type, size } = look(path, kinds);
	if (size > LARGEST) throw new Error(`${basename(path)} is too large to be sent (${sizeOf(size)}).`);
	const bytes = await readFile(path);
	return { type: typeOf(bytes) || type, bytes, name: basename(path) };
}
