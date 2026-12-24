/**
 * Files that several programs use at once: every window of VS Code and the command line have an engine of their own on the
 * same folder. Four rules keep them from harming each other:
 * - A small JSON file is read again and written whole under a lock, by a rename (`Shared`).
 * - A file of lines only grows, each line in one write (`Lines`). What a crash left of a line is passed over when it is read.
 * - Only the program that has claimed a session writes to its folder (`Programs.claim`).
 * - A program that is gone holds nothing: each one shows in `running/` that it lives.
 */

import { randomBytes } from "node:crypto";
import {
	closeSync,
	existsSync,
	fstatSync,
	mkdirSync,
	openSync,
	readdirSync,
	readFileSync,
	readSync,
	renameSync,
	rmSync,
	statSync,
	utimesSync,
	writeFileSync,
	writeSync,
} from "node:fs";
import { join } from "node:path";

/** Later ones sort behind earlier ones. */
export const newId = () => Date.now().toString(36) + randomBytes(5).toString("hex");

const codeOf = (error: unknown) => (error as NodeJS.ErrnoException).code ?? "";
export const reason = (error: unknown) => (error instanceof Error ? error.message : String(error));

function rest(ms: number) {
	Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);
}

/** Windows refuses to move or open what a virus scanner or another program holds for a moment. */
function patiently<T>(work: () => T): T {
	for (let tries = 0; ; tries++) {
		try {
			return work();
		} catch (error) {
			if (tries === 10 || !["EPERM", "EACCES", "EBUSY"].includes(codeOf(error))) throw error;
			rest(10);
		}
	}
}

export const move = (from: string, to: string) => patiently(() => renameSync(from, to));

/** Whole or not at all. */
export function writeWhole(path: string, content: string | Uint8Array) {
	const part = `${path}.${newId()}.part`;
	try {
		writeFileSync(part, content);
		move(part, path);
	} catch (error) {
		rmSync(part, { force: true });
		throw error;
	}
}

/** Moves it into a folder of things put aside, beside what is there. */
export function putAside(path: string, folder: string, name: string) {
	mkdirSync(folder, { recursive: true });
	const to = join(folder, name);
	move(path, existsSync(to) ? `${to}-${newId()}` : to);
}

export function readText(path: string): string | null {
	try {
		return patiently(() => readFileSync(path, "utf8"));
	} catch (error) {
		if (codeOf(error) === "ENOENT") return null;
		throw error;
	}
}

// ---- A small JSON file

/** So long another program's change may go unseen, in ms. */
const LOOK_AGAIN = 500;
const LOCK_IS_OLD = 5_000;

/** While it works no other program works on this file, as long as all of them ask here. */
export function locked<T>(path: string, work: () => T): T {
	const lock = `${path}.lock`;
	const until = Date.now() + LOCK_IS_OLD * 2;
	for (;;) {
		try {
			closeSync(openSync(lock, "wx"));
			break;
		} catch (error) {
			if (!["EEXIST", "EPERM", "EACCES", "EBUSY"].includes(codeOf(error)) || Date.now() > until) throw error;
			const made = statSync(lock, { throwIfNoEntry: false })?.mtimeMs;
			if (made !== undefined && Date.now() - made > LOCK_IS_OLD) rmSync(lock, { force: true });
			else rest(5);
		}
	}
	try {
		return work();
	} finally {
		rmSync(lock, { force: true });
	}
}

export class Shared<T> {
	#value: T;
	#mark = "";
	#looked = 0;

	/** Why nothing can be read from it: a slip of the hand, for example. What was there before counts on. */
	problem = "";

	/** `isOurs`: Arbor can find out again what is in it, so a broken one gives way to a new one. */
	constructor(readonly path: string, private readonly empty: T, private readonly isOurs = false) {
		this.#value = empty;
		this.#glance();
	}

	/** Not to be changed by whoever gets it. */
	get(): T {
		if (Date.now() - this.#looked >= LOOK_AGAIN) this.#glance();
		return this.#value;
	}

	/** As the file is right now. Fails when it can't be read. */
	fresh(): T {
		this.#load();
		return this.#value;
	}

	/** The same as `get` for whoever shows it: fails when the file is broken. */
	whole(): T {
		const value = this.get();
		if (this.problem) throw new Error(this.problem);
		return value;
	}

	change(change: (value: T) => T): T {
		return locked(this.path, () => {
			this.#mark = "";
			if (!this.#load()) {
				if (!this.isOurs) throw new Error(this.problem);
				putAside(this.path, `${this.path}.broken`, newId());
			}
			const value = change(structuredClone(this.#value));
			writeWhole(this.path, `${JSON.stringify(value, null, "\t")}\n`);
			this.#value = value;
			this.problem = "";
			this.#look();
			return value;
		});
	}

	#look() {
		const now = statSync(this.path, { throwIfNoEntry: false });
		this.#looked = Date.now();
		return now ? `${now.mtimeMs} ${now.size} ${now.ino}` : "none";
	}

	/** When it can't be read now, what was there before counts on. */
	#glance() {
		try {
			this.#load();
		} catch {
			// Busy: the next look finds it.
		}
	}

	/** False when what is in it is no JSON, or not of its kind. Throws when it can't be read: then nothing is known of it. */
	#load(): boolean {
		const mark = this.#look();
		if (mark === this.#mark) return true;
		try {
			const text = readText(this.path);
			const value: unknown = text === null ? this.empty : JSON.parse(text.replace(/^\uFEFF/, ""));
			const isList = Array.isArray(this.empty);
			if (typeof value !== "object" || !value || Array.isArray(value) !== isList || (Array.isArray(value) && value.includes(null)))
				throw new SyntaxError(`it must be ${isList ? "a list: [ … ]" : "an object: { … }"}`);
			this.#value = value as T;
			this.#mark = mark;
			this.problem = "";
			return true;
		} catch (error) {
			if (!(error instanceof SyntaxError)) throw error;
			this.problem = `Arbor can't read ${this.path}: ${error.message}. Mend it, or move it away. Until then nothing of it counts that wasn't read before, and Arbor changes nothing in it.`;
			return false;
		}
	}
}

// ---- Files of JSON lines

export class Lines {
	#file: number | null = null;

	constructor(readonly path: string) {}

	add(...lines: object[]) {
		let text = "";
		for (const line of lines) text += `${JSON.stringify(line)}\n`;
		if (this.#file === null) {
			this.#file = openSync(this.path, "a+");
			const { size } = fstatSync(this.#file);
			const last = Buffer.alloc(1);
			// A crash left a line without its end.
			if (size > 0 && readSync(this.#file, last, 0, 1, size - 1) === 1 && last[0] !== 10) text = `\n${text}`;
		}
		const bytes = Buffer.from(text);
		let written = 0;
		while (written < bytes.length) written += writeSync(this.#file, bytes, written);
	}

	close() {
		if (this.#file !== null) closeSync(this.#file);
		this.#file = null;
	}
}

export function parse(line: Buffer | string): object | null {
	try {
		const value = line.length ? JSON.parse(line.toString()) : null;
		return typeof value === "object" ? value : null;
	} catch {
		return null;
	}
}

/** Reads a file of lines from its end, the last one first, until `take` returns true. */
export function readBack(path: string, take: (line: any) => boolean | void) {
	let file: number;
	try {
		file = openSync(path, "r");
	} catch (error) {
		if (codeOf(error) === "ENOENT") return;
		throw error;
	}
	try {
		const give = (bytes: Buffer) => {
			const line = parse(bytes);
			return line !== null && take(line) === true;
		};
		let left = fstatSync(file).size;
		let begun: Buffer = Buffer.alloc(0); // The end of a line whose start is not read yet.
		for (let size = 1 << 16; left > 0; size = Math.min(size * 2, 1 << 23)) {
			const chunk = Buffer.allocUnsafe(Math.min(size, left));
			left -= chunk.length;
			for (let got = 0; got < chunk.length; ) {
				const more = readSync(file, chunk, got, chunk.length - got, left + got);
				if (more === 0) return;
				got += more;
			}
			const block = begun.length ? Buffer.concat([chunk, begun]) : chunk;
			let end = block.length;
			while (end > 0) {
				const at = block.lastIndexOf(10, end - 1);
				if (at < 0) break;
				if (give(block.subarray(at + 1, end))) return;
				end = at;
			}
			begun = block.subarray(0, end);
		}
		give(begun);
	} finally {
		closeSync(file);
	}
}

/** The whole lines from byte `from` on, and where the next one will begin. */
export function readOn(path: string, from: number): { lines: any[]; end: number } {
	const size = statSync(path, { throwIfNoEntry: false })?.size ?? 0;
	if (size <= from) return { lines: [], end: from };
	const file = openSync(path, "r");
	try {
		const bytes = Buffer.alloc(size - from);
		const got = readSync(file, bytes, 0, bytes.length, from);
		const end = bytes.subarray(0, got).lastIndexOf(10) + 1;
		const lines = bytes.toString("utf8", 0, end).split("\n");
		return { lines: lines.map(parse).filter((line) => line !== null), end: from + end };
	} finally {
		closeSync(file);
	}
}

/** The first line of a file, however long the file is. */
export function firstLine(path: string): any {
	let file: number;
	try {
		file = openSync(path, "r");
	} catch {
		return null;
	}
	const bytes = Buffer.alloc(1 << 16);
	const got = readSync(file, bytes, 0, bytes.length, 0);
	closeSync(file);
	const end = bytes.subarray(0, got).indexOf(10);
	return end < 0 ? null : parse(bytes.subarray(0, end));
}

// ---- The programs on this folder

const SHOWS_LIFE = 20_000;
const IS_DEAD = 90_000;

export class Programs {
	readonly id = newId();
	readonly #folder: string;
	readonly #timer: NodeJS.Timeout;
	#shown = 0;
	#woke = 0;

	constructor(data: string) {
		this.#folder = join(data, "running");
		mkdirSync(this.#folder, { recursive: true });
		this.#show();
		for (const id of readdirSync(this.#folder)) if (!this.lives(id)) rmSync(join(this.#folder, id), { force: true });
		this.#timer = setInterval(() => this.#show(), SHOWS_LIFE);
		this.#timer.unref();
	}

	#show() {
		const mine = join(this.#folder, this.id);
		const now = new Date();
		if (this.#slept()) this.#woke = Date.now();
		this.#shown = Date.now();
		try {
			utimesSync(mine, now, now);
		} catch {
			writeFileSync(mine, String(process.pid));
		}
	}

	/** The computer slept. The others look dead then, until they had time to show again that they live. */
	#slept(): boolean {
		return this.#shown > 0 && Date.now() - this.#shown > SHOWS_LIFE * 2;
	}

	lives(id: string): boolean {
		if (id === this.id) return true;
		const path = join(this.#folder, id);
		const shown = statSync(path, { throwIfNoEntry: false })?.mtimeMs;
		if (shown === undefined) return false;
		if (Date.now() - shown > IS_DEAD && !this.#slept() && Date.now() - this.#woke > IS_DEAD) return false;
		try {
			process.kill(Number(readText(path)), 0);
			return true;
		} catch (error) {
			return codeOf(error) === "EPERM";
		}
	}

	/** Two that start at the same moment each see the other, so neither takes itself for the only one. */
	alone(): boolean {
		return !readdirSync(this.#folder).some((id) => id !== this.id && this.lives(id));
	}

	holds(folder: string): boolean {
		return readText(join(folder, "lock")) === this.id;
	}

	/** True when this program may write to the session in this folder, until `release`. */
	claim(folder: string): boolean {
		const lock = join(folder, "lock");
		for (let tries = 0; tries < 5; tries++) {
			try {
				writeFileSync(lock, this.id, { flag: "wx" });
				return true;
			} catch (error) {
				if (!["EEXIST", "EPERM", "EBUSY"].includes(codeOf(error))) throw error;
			}
			const owner = readText(lock);
			if (owner === this.id) return true;
			// Empty: its owner is just writing it, unless that one died then.
			if (owner ? this.lives(owner) : tries < 3) {
				if (owner) return false;
				rest(5);
				continue;
			}
			// Of all that find it left behind, one can move it, and only if it is still that one.
			const old = `${lock}.${newId()}`;
			try {
				renameSync(lock, old);
				if (readText(old) === owner) rmSync(old, { force: true });
				else renameSync(old, lock);
			} catch {
				rest(5);
			}
		}
		return false;
	}

	release(folder: string) {
		const lock = join(folder, "lock");
		if (readText(lock) === this.id) rmSync(lock, { force: true });
	}

	close() {
		clearInterval(this.#timer);
		rmSync(join(this.#folder, this.id), { force: true });
	}
}
