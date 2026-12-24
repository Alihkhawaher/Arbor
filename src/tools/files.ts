/** Paths as models write them, where they lead, and how they are shown. */

import { randomUUID } from "node:crypto";
import { chmodSync, existsSync, lstatSync, readFileSync, readlinkSync, realpathSync, renameSync, rmSync, statSync, type Stats, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { basename, dirname, isAbsolute, join, parse, relative, resolve, sep } from "node:path";

export const onWindows = process.platform === "win32";
const sameCase = process.platform === "linux";
export const spelled = (path: string) => (sameCase ? path : path.toLowerCase());

const CONTROL: Record<string, string> = { "\t": "\\t", "\n": "\\n", "\r": "\\r", "\b": "\\b", "\f": "\\f", "\v": "\\v" };

/** Without the long way to write `C:\work` and `\\host\share`: `\\?\C:\work`, or `\??\C:\work` as Windows keeps it in a link. */
const plain = (path: string) => path.replace(/^[\\/]\?\?(?=[\\/])/, "\\\\?")
	.replace(/^[\\/]{2}[?.][\\/](?:(?=[a-z]:[\\/])|unc[\\/])/i, (sign) => (sign.length > 4 ? "\\\\" : ""));

/** The whole path of a name in a folder. */
export function pathOf(folder: string, name: string): string {
	// In `C:\temp` a model may have written a tab; no file's name has one.
	let path = name.trim().replace(/[\t\n\r\b\f\v]/g, (sign) => CONTROL[sign]);
	if (/^~(?=$|[\\/])/.test(path)) path = homedir() + path.slice(1);
	if (onWindows) {
		path = plain(path);
		// `/c/work` of Git Bash.
		const drive = /^\/(?:mnt\/)?([a-z])(?=$|\/)/i.exec(path);
		if (drive && !existsSync(resolve(folder, path))) path = `${drive[1]}:\\${path.slice(drive[0].length + 1)}`;
	} else if (!path.includes("/")) {
		path = path.replaceAll("\\", "/");
	}
	return resolve(folder, path);
}

/**
 * The same as programs have it, which is not one: in `link/../a` those of Unix go up from where the link leads, those of Windows from where
 * it stands. Then both are given. Null: more than one link is in it, or `isKnown` says no of a folder that it goes up from.
 */
export function pathsFor(folder: string, name: string, own: string, isKnown: (path: string, found?: Stats) => boolean = () => true): string[] | null {
	const named = pathOf(folder, name);
	const [first, ...rest] = name.split(/(?:^|[\\/]+)\.\.(?=[\\/]|$)/);
	let up = rest.length ? pathOf(folder, first || (/^[\\/]/.test(name) ? "/" : ".")) : named;
	let links = 0;
	for (const one of rest) {
		const found = entryAt(up, own);
		if (!isKnown(up, found)) return null;
		if (found?.isSymbolicLink()) links++;
		up = resolve(join(dirname(found?.isSymbolicLink() ? realPath(up, own) : up), one));
	}
	return links > 1 ? null : links ? [named, up] : [named];
}

/** Whether `path` is `folder` or in it, by their names. */
export function isInside(folder: string, path: string): boolean {
	const between = relative(spelled(folder), spelled(path));
	return between === "" || (!/^\.\.(?=$|[\\/])/.test(between) && !isAbsolute(between));
}

/** The same by where links lead, too. */
export const isOwn = (folder: string, path: string) => isInside(folder, path) && isInside(realPath(folder), realPath(path, realPath(folder)));

export const slashes = (path: string) => (onWindows ? path.replaceAll("\\", "/") : path);

/** As the model and the user read it: from the folder on when it is in there. */
export const shown = (folder: string, path: string) => slashes(isInside(folder, path) ? relative(folder, path) || "." : path);

const isShare = (path: string) => onWindows && /^[\\/]{2}/.test(path);
export const isDevice = (path: string) => onWindows && /(^|[\\/])(con|prn|aux|nul|com[1-9]|lpt[1-9])(\.[^\\/]*)?$/i.test(path);
/** On another computer, or a device: even a look at it may send the user's sign-in there. */
export const isFar = (path: string) => isShare(path) || isDevice(path);

/** What stood where, for as long as one look goes on: a thousand files of a folder have the same folders above them. */
let known: { links: Map<string, string | null | undefined>; real: Map<string, string> } | null = null;

/** Looks each folder and link up once. `look` changes nothing, and doesn't wait: so nothing of Arbor's can change anything meanwhile. */
export function atOnce<Kind>(look: () => Kind extends Promise<unknown> ? never : Kind): Kind {
	if (known) return look();
	known = { links: new Map(), real: new Map() };
	try {
		return look();
	} finally {
		known = null;
	}
}

/** What a link says; null: it is none, or closed to us, and what is in it may not be. Undefined: nothing is there. */
function linkAt(path: string): string | null | undefined {
	if (known?.links.has(path)) return known.links.get(path);
	let link: string | null | undefined = null;
	try {
		const found = lstatSync(path, { throwIfNoEntry: false });
		link = !found ? undefined : found.isSymbolicLink() ? plain(readlinkSync(path)) : null;
	} catch {}
	known?.links.set(path, link);
	return link;
}

/** Where the first link after `base` leads, with what follows it; null without one. */
function ledTo(path: string, base: string): string | null {
	const names = relative(base, path).split(sep).filter(Boolean);
	let at = base;
	for (const [n, name] of names.entries()) {
		at = join(at, name);
		const link = linkAt(at);
		if (link === undefined) return null;
		if (link === null) continue;
		const to = [link, ...names.slice(n + 1)].join(sep);
		const whole = resolve(dirname(at), to);
		return isShare(to) && !isShare(whole) ? to : whole; // `\\host` alone would be `C:\host`.
	}
	return null;
}

/** The path without links. Each is looked at by itself: Windows would follow one to another computer, and sign in there. It follows no
 * more than 63. */
function followed(path: string, own: string, left = 64): string {
	const base = !isFar(path) ? parse(path).root : own && !isDevice(path) && isInside(own, path) ? own : null;
	const to = onWindows && base !== null && left ? ledTo(path, base) : null;
	return to === null ? path : followed(to, own, left - 1);
}

/** Whether it is on another computer or a device, by its name or by a link. */
export const leadsFar = (path: string) => onWindows && isFar(followed(path, ""));
/** The same, but for what is in `own`: a session's folder may be on another computer itself. */
export function isStrange(path: string, own: string): boolean {
	const real = followed(path, own);
	return isDevice(real) || (isShare(real) && !isInside(own, real));
}

/** Where it really is, after every link. What isn't there yet is added to what is. On another computer it looks only in `own`. */
export function realPath(name: string, own = ""): string {
	const path = followed(name, own);
	if (isFar(path)) return path;
	let real = known?.real.get(path);
	if (real !== undefined) return real;
	try {
		real = realpathSync.native(path);
	} catch {
		const folder = dirname(path);
		real = folder === path ? path : join(realPath(folder), basename(path));
	}
	known?.real.set(path, real);
	return real;
}

/** Where a file or link itself is: a link at the end isn't followed. */
export const itselfAt = (path: string) => (parse(path).root === path ? path : join(realPath(dirname(path)), basename(path)));

/** What stands there; a link is one, wherever it leads. */
export const entryAt = (path: string, own = "") => ((own && isInside(own, path) ? isStrange(dirname(path), own) : isFar(path) || leadsFar(dirname(path)))
	? undefined : lstatSync(path, { throwIfNoEntry: false }));
/** What it leads to, unless that is far. */
export const foundAt = (path: string) => (leadsFar(path) ? undefined : statSync(path, { throwIfNoEntry: false }));

export function isFolder(path: string): boolean {
	try {
		return !leadsFar(path) && statSync(path).isDirectory();
	} catch {
		return false;
	}
}

/** Whether a repository is in this very folder. One that a link has on another computer counts, without a look there. */
export function isTop(folder: string): boolean {
	const git = join(folder, ".git");
	return isStrange(git, folder) || existsSync(git);
}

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
