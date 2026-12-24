/** Small files that several programs share. */

import { existsSync, readdirSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";

const codeOf = (error: unknown) => (error as NodeJS.ErrnoException).code ?? "";

/** Windows refuses to open, replace or take away what another program has open, or takes away, at that moment. Bun calls the last EFAULT. */
function patiently<T>(work: () => T): T {
	for (let tries = 0; ; tries++) {
		try {
			return work();
		} catch (error) {
			if (tries === 20 || !["EPERM", "EACCES", "EBUSY", "EFAULT"].includes(codeOf(error))) throw error;
			Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 10);
		}
	}
}

/** None when the folder isn't there yet. */
export const namesIn = (folder: string): string[] => (existsSync(folder) ? readdirSync(folder) : []);

export const remove = (path: string): void => patiently(() => rmSync(path, { force: true }));

/** Null when there is none. */
export function readText(path: string): string | null {
	try {
		return patiently(() => readFileSync(path, "utf8"));
	} catch (error) {
		if (codeOf(error) === "ENOENT") return null;
		throw error;
	}
}

/** Whole or not at all. */
export function writeWhole(path: string, text: string): void {
	const part = `${path}.${process.pid}.new`;
	try {
		writeFileSync(part, text);
		patiently(() => renameSync(part, path));
	} catch (error) {
		rmSync(part, { force: true });
		throw error;
	}
}

/**
 * True for the one program that makes this file, and for no other. Moving a file to a name of one's own doesn't tell: on Windows two
 * that move the same file at the same moment both succeed. Fails when nobody could make it.
 */
export function claim(path: string): boolean {
	try {
		patiently(() => writeFileSync(path, "", { flag: "wx" }));
		return true;
	} catch (error) {
		if (codeOf(error) === "EEXIST") return false;
		throw error;
	}
}
