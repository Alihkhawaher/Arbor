/** What a move stands on: the list of what has come over, one window at a time, and copies that are whole or not there. */

import { randomUUID } from "node:crypto";
import { cp, lstat, mkdir, readdir, readFile, realpath, rename, rm, stat, utimes, writeFile } from "node:fs/promises";
import { dirname, isAbsolute, join, relative } from "node:path";

/** It fails the same way at each try, such as a file that was cut off. Any other error may be gone by the next one. */
export class Broken extends Error {}

/** A file that was written so shortly ago may be half of one that an old Arbor in another window still writes. */
const FRESH = 60_000;

/** A JSON file, null when there is none. */
export async function readJson(file: string): Promise<unknown> {
	const content = await ifThere(readFile(file, "utf8"), null);
	if (content === null) return null;
	try {
		return JSON.parse(content);
	} catch {
		const age = Date.now() - (await stat(file)).mtimeMs;
		throw new (Math.abs(age) < FRESH ? Error : Broken)(`${file} is broken.`);
	}
}

/** What is in a folder; nothing when there is none. */
export const entries = (folder: string) => ifThere(readdir(folder, { withFileTypes: true }), []);

export async function ifThere<T, U>(work: Promise<T>, other: U): Promise<T | U> {
	try {
		return await work;
	} catch (error) {
		if ((error as { code?: string }).code === "ENOENT") return other;
		throw error;
	}
}

/** The whole text, or the file stays as it was. */
export async function writeWhole(file: string, content: string): Promise<void> {
	const half = `${file}.arbor-new`;
	try {
		await writeFile(half, content);
		await replace(half, file);
	} catch (error) {
		await rm(half, { force: true }).catch(() => {});
		throw error;
	}
}

/** Windows refuses it while another program, such as a virus scanner, looks at one of them: that is over in a moment. */
export async function replace(from: string, to: string): Promise<void> {
	for (let wait = 50; ; wait *= 2) {
		try {
			return await rename(from, to);
		} catch (error) {
			if (wait > 800) throw error;
			await new Promise((done) => setTimeout(done, wait));
		}
	}
}

/**
 * Copies a file or a folder by way of `half`, on the same disk: with a part of it a browser or a connector may not start. What is
 * behind a link is copied, as the link would lead into a folder that isn't Arbor's. `wanted` hears of each file and folder.
 */
export async function copyWhole(
	from: string, to: string, half: string, wanted: (file: string) => boolean | Promise<boolean> = () => true,
): Promise<void> {
	try {
		await rm(half, { recursive: true, force: true });
		await mkdir(dirname(half), { recursive: true });
		await mkdir(dirname(to), { recursive: true });
		const real = await realpath(from);
		const filter = async (file: string) => (file === real || !(await leadsNowhere(file, real))) && wanted(join(from, relative(real, file)));
		await cp(real, half, { recursive: true, dereference: true, filter });
		await replace(half, to);
	} catch (error) {
		await rm(half, { recursive: true, force: true }).catch(() => {});
		throw error;
	}
}

/** A link to what isn't there, or back to a folder that it is in: a copy of that would never end. */
export async function leadsNowhere(link: string, top: string): Promise<boolean> {
	if (!(await lstat(link)).isSymbolicLink()) return false;
	const to = await realpath(link).catch(() => null);
	if (to === null) return true;
	for (let folder = dirname(link); ; folder = dirname(folder)) {
		const between = relative(to, await realpath(folder));
		if (!/^\.\.(?=$|[\\/])/.test(between) && !isAbsolute(between)) return true;
		if (folder === top || folder === dirname(folder)) return false;
	}
}

/** How often a window that moves shows that it lives, and how long one may be silent, in ms: a large chat keeps it busy for a while. */
export const SIGNS = { beat: 1_000, silent: 15_000 };

/** Runs `work` in one window; null in the others meanwhile. A lock whose window is gone counts for nothing. */
export async function alone<T>(folder: string, work: () => Promise<T>, { beat, silent } = SIGNS): Promise<T | null> {
	const lock = join(folder, "moving");
	const mine = `${process.pid} ${randomUUID()}`;
	if (!(await take(lock, mine)) && !(await takeOver(lock, mine, silent))) return null;
	const signs = setInterval(() => void utimes(lock, new Date(), new Date()).catch(() => {}), beat);
	try {
		return await work();
	} finally {
		clearInterval(signs);
		// Another window may have taken it for gone after all: then it is that one's.
		if ((await readFile(lock, "utf8").catch(() => "")) === mine) await rm(lock, { force: true });
	}
}

async function take(lock: string, mine: string): Promise<boolean> {
	try {
		await writeFile(lock, mine, { flag: "wx" });
		return true;
	} catch (error) {
		if ((error as { code?: string }).code === "EEXIST") return false;
		throw error;
	}
}

/** When its window showed last that it lives; 0 when there is no lock any more. */
const lastSign = async (lock: string) => (await stat(lock).catch(() => null))?.mtimeMs ?? 0;

/** After a crash all windows come back at once and find the same old lock: the last one that took it has it. */
async function takeOver(lock: string, mine: string, silent: number): Promise<boolean> {
	const seen = await lastSign(lock);
	if (await lives(lock, seen, silent)) return false;
	const own = `${lock}.${mine.slice(-12)}`;
	await writeFile(own, mine);
	// Right before it: it may have been too busy for a sign until now, or the computer slept.
	if ((await lastSign(lock)) !== seen) {
		await rm(own, { force: true });
		return false;
	}
	// Windows refuses it to one that comes while another one does the same.
	await rename(own, lock).catch(() => rm(own, { force: true }));
	await new Promise((done) => setTimeout(done, 300));
	return (await readFile(lock, "utf8").catch(() => "")) === mine;
}

/** Its number alone doesn't say that a window lives: that of a program that is gone is given to another one. */
async function lives(lock: string, seen: number, silent: number): Promise<boolean> {
	const owner = Number.parseInt(await readFile(lock, "utf8").catch(() => ""));
	try {
		// Without a number: its window has made it and not written into it yet.
		if (owner) process.kill(owner, 0);
	} catch {
		return false;
	}
	if (Math.abs(Date.now() - seen) < silent) return true;
	for (const until = Date.now() + silent; Date.now() < until;) {
		await new Promise((done) => setTimeout(done, silent / 15));
		if ((await lastSign(lock)) !== seen) return true;
	}
	return false;
}
