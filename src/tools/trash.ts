/** The recycle bin (the trash): files are moved there, never past it, and only when it can take them. */

import { randomInt } from "node:crypto";
import { existsSync, lstatSync, mkdirSync, readdirSync, readFileSync, renameSync, rmSync, statfsSync, statSync, writeFileSync } from "node:fs";
import { lstat, readdir } from "node:fs/promises";
import { homedir } from "node:os";
import { basename, dirname, extname, join, parse } from "node:path";
import { reason } from "./args";
import { onWindows, spelled } from "./files";
import { runProgram } from "./git";

export interface Trash {
	/** Why it can't take this; null when it can. Fails when that can't be found out. */
	refuses(path: string): Promise<string | null>;
	/** The same of all that is on its drive, whatever its size. */
	lacks(path: string): Promise<string | null>;
	/** Moves it there, or fails and leaves it where it is. */
	take(path: string): Promise<void>;
	/** The last thing that came from there since then. What this gives puts it back, or fails when something is in its place. Null: there is none. */
	find(path: string, since: number): Promise<(() => void) | null>;
}

/** Back to its place, and what the bin wrote of it goes. */
const putBack = (from: string, path: string, note: string) => () => {
	if (lstatSync(path, { throwIfNoEntry: false })) throw new Error(`something else is at ${path} now`);
	mkdirSync(dirname(path), { recursive: true });
	renameSync(from, path);
	rmSync(note, { force: true });
};

/** The size of a file, or of all in a folder. Links count as themselves. */
async function sizeOf(path: string): Promise<number> {
	const found = await lstat(path);
	if (!found.isDirectory()) return found.size;
	const all = await Promise.all((await readdir(path)).map((name) => sizeOf(join(path, name)).catch(() => 0)));
	return all.reduce((sum, size) => sum + size, 0);
}

export const system = join(process.env.SystemRoot ?? "C:\\Windows", "System32");
export const said = async (program: string, ...args: string[]): Promise<string> => {
	const answer = await runProgram(join(system, `${program}.exe`), args, system, { seconds: 10 });
	return answer.ok ? answer.out.toString() : "";
};
const CURRENT = "Software\\Microsoft\\Windows\\CurrentVersion";
/** A number in a key of the registry; undefined when it isn't there. */
async function setting(key: string, name: string): Promise<number | undefined> {
	const found = new RegExp(`^\\s+${name}\\s+REG_DWORD\\s+0x([0-9a-f]+)`, "im").exec(await said("reg", "query", key, "/v", name));
	return found ? parseInt(found[1], 16) : undefined;
}

let user = ""; // Whose bin it is, by Windows' own number.
/** The user's bin on a drive. Null: that drive has none. */
async function binOn(root: string): Promise<string | null> {
	if (!/^[a-z]:\\$/i.test(root) || !existsSync(join(root, "$Recycle.Bin"))) return null;
	user ||= /S-1-[\d-]+/.exec(await said("whoami", "/user", "/fo", "csv", "/nh"))?.[0] ?? "";
	return user ? join(root, "$Recycle.Bin", user) : null;
}

const volumes = new Map<string, string>(); // By drive: Windows' own name of it.
const SMALL = 10 * 2 ** 20;
const TICKS = 116_444_736_000_000_000n; // Between 1601 and 1970, in Windows' steps of 100 ns.
/** One that is cut off, or that nobody may read, counts for nothing. */
const sizeIn = (record: string): number => {
	try {
		return Number(readFileSync(record).readBigUInt64LE(8));
	} catch {
		return 0;
	}
};
const holds = (bin: string) => (existsSync(bin) ? readdirSync(bin) : []).filter((name) => name.startsWith("$I"))
	.reduce((sum, name) => sum + sizeIn(join(bin, name)), 0);

/** Windows' own: next to each thing (`$R…`) is a small file (`$I…`) with its size, its time and where it was. `folder`: for tests. */
export function windowsTrash(folder?: string): Trash {
	const binFor = async (path: string) => folder ?? (await binOn(parse(path).root));
	const look = async (path: string): Promise<{ bin: string; why: string | null; most?: number }> => {
		const { root } = parse(path);
		const bin = await binFor(path);
		if (!bin) return { bin: "", why: `${root} has no recycle bin` };
		const volume = volumes.get(root) ?? /Volume(\{[^}]+\})/.exec(await said("mountvol", root, "/L"))?.[1] ?? "";
		volumes.set(root, volume);
		const key = `HKCU\\${CURRENT}\\Explorer\\BitBucket\\Volume\\${volume}`;
		const [off, most, ...policies] = await Promise.all([
			setting(key, "NukeOnDelete"), setting(key, "MaxCapacity"),
			...["HKCU", "HKLM"].map((of) => setting(`${of}\\${CURRENT}\\Policies\\Explorer`, "NoRecycleFiles")),
		]);
		return { bin, most, why: off || policies.some(Boolean) ? `the recycle bin of ${root} is switched off` : null };
	};
	return {
		lacks: async (path) => (await look(path)).why,
		async refuses(path) {
			const { root } = parse(path);
			const { bin, why, most } = await look(path);
			if (why) return why;
			const size = await sizeOf(path);
			if (size < SMALL) return null; // Adding up what is in there takes long.
			// Without a size of its own it takes about this part of the drive.
			const disk = statfsSync(root);
			const room = (most === undefined ? disk.bsize * disk.blocks * 0.05 : most * 2 ** 20) - holds(bin);
			return size > room ? `it has ${Math.ceil(size / 2 ** 20)} MB, more than the recycle bin of ${root} has room for` : null;
		},
		async take(path) {
			const bin = await binFor(path);
			if (!bin) throw new Error("there is no recycle bin");
			mkdirSync(bin, { recursive: true });
			const name = `${Array.from({ length: 6 }, () => "ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789"[randomInt(36)]).join("")}${extname(path)}`;
			const record = Buffer.alloc(28 + 2 * (path.length + 1));
			record.writeBigUInt64LE(2n, 0);
			record.writeBigUInt64LE(BigInt(await sizeOf(path)), 8);
			record.writeBigUInt64LE(BigInt(Date.now()) * 10_000n + TICKS, 16);
			record.writeUInt32LE(path.length + 1, 24);
			record.write(path, 28, "utf16le");
			writeFileSync(join(bin, `$I${name}`), record, { flag: "wx" });
			try {
				renameSync(path, join(bin, `$R${name}`));
			} catch (error) {
				rmSync(join(bin, `$I${name}`));
				throw error;
			}
		},
		async find(path, since) {
			const bin = await binFor(path);
			let last: { at: number; name: string } | null = null;
			for (const name of bin && existsSync(bin) ? readdirSync(bin) : []) {
				if (!name.startsWith("$I") || !bin) continue;
				let bytes = Buffer.alloc(0);
				try {
					bytes = readFileSync(join(bin, name));
				} catch {}
				// 2: as `take` writes it. Older Windows had no length of the path.
				if (bytes.length < 28) continue;
				const own = bytes.toString("utf16le", bytes[0] === 2 ? 28 : 24).split("\0")[0];
				const at = Number((bytes.readBigUInt64LE(16) - TICKS) / 10_000n);
				if (spelled(own) === spelled(path) && at >= since && at >= (last?.at ?? 0) && lstatSync(join(bin, `$R${name.slice(2)}`), { throwIfNoEntry: false })) last = { at, name };
			}
			return last && bin ? putBack(join(bin, `$R${last.name.slice(2)}`), path, join(bin, last.name)) : null;
		},
	};
}

/** macOS has a folder; on Linux each thing has a note beside it that says where it was (freedesktop.org's trash). */
export function plainTrash(folder?: string): Trash {
	const isMac = process.platform === "darwin";
	const own = folder ?? (isMac ? join(homedir(), ".Trash")
		: join(process.env.XDG_DATA_HOME ?? join(homedir(), ".local", "share"), "Trash"));
	const files = isMac ? own : join(own, "files");
	const lacks = async (path: string) => {
		mkdirSync(files, { recursive: true });
		return statSync(dirname(path)).dev === statSync(files).dev ? null : "it is on another disk than the trash";
	};
	return {
		lacks, refuses: lacks,
		async take(path) {
			const { name, ext } = parse(path);
			let free = basename(path);
			for (let n = 2; existsSync(join(files, free)); n++) free = `${name} ${n}${ext}`;
			mkdirSync(files, { recursive: true });
			const note = join(own, "info", `${free}.trashinfo`);
			if (!isMac) {
				mkdirSync(dirname(note), { recursive: true });
				const now = new Date(Date.now() - new Date().getTimezoneOffset() * 60_000).toISOString().slice(0, 19);
				writeFileSync(note, `[Trash Info]\nPath=${encodeURI(path)}\nDeletionDate=${now}\n`, { flag: "wx" });
			}
			try {
				renameSync(path, join(files, free));
			} catch (error) {
				if (!isMac) rmSync(note);
				throw error;
			}
		},
		async find(path, since) {
			const notes = join(own, "info");
			// macOS writes down no place.
			const all = (!isMac && existsSync(notes) ? readdirSync(notes) : []).filter((name) => name.endsWith(".trashinfo")).flatMap((name) => {
				const [, from = "", date = ""] = /^Path=(.*)$[^]*^DeletionDate=(.*)$/m.exec(readFileSync(join(notes, name), "utf8")) ?? [];
				const file = join(files, name.slice(0, -".trashinfo".length));
				// Its time has no parts of a second.
				return from === encodeURI(path) && Date.parse(date) >= since - 1000 && lstatSync(file, { throwIfNoEntry: false }) ? [{ at: date, file, note: join(notes, name) }] : [];
			});
			const last = all.sort((a, b) => (a.at < b.at ? 1 : -1))[0];
			return last ? putBack(last.file, path, last.note) : null;
		},
	};
}

export const ownTrash = (): Trash => (onWindows ? windowsTrash() : plainTrash());

/** The words for a move that failed. */
export const stuck = (path: string, error: unknown) =>
	`${path} couldn't be moved to the recycle bin, so it is still there: ${reason(error)}.`;
