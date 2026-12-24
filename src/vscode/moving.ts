/** What a move stands on: the list of what has come over, one window at a time, and copies that are whole or not there. */

import { randomUUID } from "node:crypto";
import { cp, mkdir, readdir, readFile, realpath, rename, rm, stat, writeFile } from "node:fs/promises";
import { dirname, join, relative } from "node:path";

/** A file that is there and is no JSON. It is as broken the next time; any other error may be gone by then. */
export class Broken extends Error {}

/** A JSON file, null when there is none. */
export async function readJson(file: string): Promise<unknown> {
	const content = await ifThere(readFile(file, "utf8"), null);
	if (content === null) return null;
	try {
		return JSON.parse(content);
	} catch {
		throw new Broken(`${file} is broken.`);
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

/** Copies a file or a folder by way of `half`, on the same disk: with a part of it a browser or a connector may not start. */
export async function copyWhole(from: string, to: string, half: string, wanted = (_file: string) => true): Promise<void> {
	try {
		await rm(half, { recursive: true, force: true });
		await mkdir(dirname(half), { recursive: true });
		await mkdir(dirname(to), { recursive: true });
		// What is behind a link is copied: the link would lead into a folder that isn't Arbor's.
		const real = await realpath(from);
		await cp(real, half, { recursive: true, filter: (file) => wanted(join(from, relative(real, file))) });
		await replace(half, to);
	} catch (error) {
		await rm(half, { recursive: true, force: true }).catch(() => {});
		throw error;
	}
}

/** Runs `work` in one window; null in the others meanwhile. A lock whose window is gone counts for nothing. */
export async function alone<T>(folder: string, work: () => Promise<T>): Promise<T | null> {
	const lock = join(folder, "moving");
	if (!(await take(lock)) && ((await held(lock)) || !(await takeOver(lock)))) return null;
	try {
		return await work();
	} finally {
		await rm(lock, { force: true });
	}
}

/** After a crash all windows come back at once and find the same old lock: the last one that took it has it. */
async function takeOver(lock: string): Promise<boolean> {
	const mine = `${process.pid} ${randomUUID()}`;
	const own = `${lock}.${mine.slice(-12)}`;
	await writeFile(own, mine);
	// Windows refuses it to one that comes while another one does the same.
	await rename(own, lock).catch(() => rm(own, { force: true }));
	await new Promise((done) => setTimeout(done, 300));
	return (await readFile(lock, "utf8").catch(() => "")) === mine;
}

async function take(lock: string): Promise<boolean> {
	try {
		await writeFile(lock, String(process.pid), { flag: "wx" });
		return true;
	} catch (error) {
		if ((error as { code?: string }).code === "EEXIST") return false;
		throw error;
	}
}

/** After an hour it isn't: the number of a program that is gone is given to another one. */
async function held(lock: string): Promise<boolean> {
	const age = Date.now() - ((await stat(lock).catch(() => null))?.mtimeMs ?? 0);
	if (age > 3_600_000) return false;
	const owner = Number.parseInt(await readFile(lock, "utf8").catch(() => ""));
	// Its window has made it and not written into it yet.
	if (!owner) return age < 10_000;
	try {
		process.kill(owner, 0);
		return true;
	} catch {
		return false;
	}
}
