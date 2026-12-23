/** Paths as models write them, where they lead, and how they are shown. */

import { randomUUID } from "node:crypto";
import { chmodSync, existsSync, lstatSync, readFileSync, realpathSync, renameSync, rmSync, statSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { basename, dirname, isAbsolute, join, parse, relative, resolve } from "node:path";

export const onWindows = process.platform === "win32";
const sameCase = process.platform === "linux";
export const spelled = (path: string) => (sameCase ? path : path.toLowerCase());

const CONTROL: Record<string, string> = { "\t": "\\t", "\n": "\\n", "\r": "\\r", "\b": "\\b", "\f": "\\f", "\v": "\\v" };

/** The whole path of a name in a folder. */
export function pathOf(folder: string, name: string): string {
	// In `C:\temp` a model may have written a tab; no file's name has one.
	let path = name.trim().replace(/[\t\n\r\b\f\v]/g, (sign) => CONTROL[sign]);
	if (/^~(?=$|[\\/])/.test(path)) path = homedir() + path.slice(1);
	if (onWindows) {
		// `/c/work` of Git Bash.
		const drive = /^\/(?:mnt\/)?([a-z])(?=$|\/)/i.exec(path);
		if (drive && !existsSync(resolve(folder, path))) path = `${drive[1]}:\\${path.slice(drive[0].length + 1)}`;
	} else if (!path.includes("/")) {
		path = path.replaceAll("\\", "/");
	}
	return resolve(folder, path);
}

/** Whether `path` is `folder` or in it, by their names. */
export function isInside(folder: string, path: string): boolean {
	const between = relative(spelled(folder), spelled(path));
	return between === "" || (!/^\.\.(?=$|[\\/])/.test(between) && !isAbsolute(between));
}

export const slashes = (path: string) => (onWindows ? path.replaceAll("\\", "/") : path);

/** As the model and the user read it: from the folder on when it is in there. */
export const shown = (folder: string, path: string) => slashes(isInside(folder, path) ? relative(folder, path) || "." : path);

/** On another computer, or a device: even a look at it may send the user's sign-in there. */
export function isFar(path: string): boolean {
	return onWindows && (/^[\\/]{2}/.test(path) || /(^|[\\/])(con|prn|aux|nul|com[1-9]|lpt[1-9])(\.[^\\/]*)?$/i.test(path));
}

/** Where it really is, after every link. What isn't there yet is added to what is. */
export function realPath(path: string): string {
	if (isFar(path)) return path;
	try {
		return realpathSync.native(path);
	} catch {
		const folder = dirname(path);
		return folder === path ? path : join(realPath(folder), basename(path));
	}
}

/** Where a file or link itself is: a link at the end isn't followed. */
export const itselfAt = (path: string) => (parse(path).root === path ? path : join(realPath(dirname(path)), basename(path)));

/** What stands there; a link is one, wherever it leads. */
export const entryAt = (path: string) => (isFar(path) ? undefined : lstatSync(path, { throwIfNoEntry: false }));

/** The folder and those above it, the nearest first. */
export function upFrom(folder: string): string[] {
	const above = dirname(folder);
	return above === folder ? [folder] : [folder, ...upFrom(above)];
}

/** Writes a file beside its place and then moves it there, so that it is whole at any time, also when the disk is full. */
export function writeWhole(path: string, content: string | Buffer): void {
	const place = realPath(path);
	const found = statSync(place, { throwIfNoEntry: false });
	// A new file would be nobody's other name, and another user's no more.
	if (found && (found.nlink > 1 || (process.getuid && found.uid !== process.getuid()))) return writeFileSync(place, content);
	const beside = `${place}.${randomUUID().slice(0, 8)}.tmp`;
	try {
		writeFileSync(beside, content, { flag: "wx" });
		if (found) chmodSync(beside, found.mode);
		renameSync(beside, place);
	} catch (error) {
		rmSync(beside, { force: true });
		// The folder takes no new file, or a program has this one open: it may be written all the same.
		if (!found || !["EACCES", "EPERM", "EBUSY"].includes((error as NodeJS.ErrnoException).code ?? "")) throw error;
		writeFileSync(place, content);
	}
}

/** What a file of Arbor's own holds. One that is damaged is put aside: nothing may stop because of it. */
export function readOwn<Kind>(path: string, none: Kind): Kind {
	if (!existsSync(path)) return none;
	const text = readFileSync(path, "utf8");
	try {
		return (JSON.parse(text) as Kind | null) ?? none;
	} catch {
		renameSync(path, `${path}.damaged`);
		return none;
	}
}
