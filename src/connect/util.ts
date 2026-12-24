/** Small things that several files here need. */

import { spawn } from "node:child_process";
import { randomBytes } from "node:crypto";
import { lstatSync, mkdirSync, readFileSync, renameSync, rmSync, statSync, writeFileSync } from "node:fs";
import { delimiter, dirname, extname, isAbsolute, join, resolve } from "node:path";
import type { Told } from "../api";
import { nearby } from "../net";

export type Fields = Record<string, unknown>;

export const isFields = (value: unknown): value is Fields => !!value && typeof value === "object" && !Array.isArray(value);
export const textOf = (value: unknown): string => (typeof value === "string" ? value : "");
export const say = (error: unknown): string => (error instanceof Error ? error.message : String(error));
export const sleep = (time: number) => new Promise<void>((done) => void setTimeout(done, time).unref());

/** What the user changed on a page, for the history. The two texts, of one line, only where all of it can be shown: never of what may hold a key. */
export const toldOf = (kind: Told["kind"], name: string, state: Told["state"], before: string | null = null, after: string | null = null): Told =>
	({ kind, name, path: null, state, added: after === null ? 0 : 1, removed: before === null ? 0 : 1, kept: false, before, after, edit: null });

export function clip(text: string, most: number): string {
	return text.length > most ? `${text.slice(0, most)}…` : text;
}

/** Whether an address leads to this computer or its network, by its name or by what the name stands for. */
export async function isNear(address: string): Promise<boolean> {
	if (nearby(address)) return true;
	const { lookup } = await import("node:dns/promises"); // Only here, as it takes long to load.
	const found = await lookup(new URL(address).hostname, { all: true }).catch(() => []); // Behind a proxy no name is known here.
	return found.some(({ address, family }) => nearby(`http://${family === 6 ? `[${address}]` : address}/`));
}

/** What waits for `work`, but no longer than `time`, and not after a stop. The work itself goes on. */
export function within<T>(work: Promise<T>, time: number, late: string, signal?: AbortSignal): Promise<T> {
	return new Promise((done, fail) => {
		const stop = () => end(() => fail(new Error("Stopped.")));
		const timer = setTimeout(() => end(() => fail(new Error(late))), time);
		const end = (then: () => void) => {
			clearTimeout(timer);
			signal?.removeEventListener("abort", stop);
			then();
		};
		if (signal?.aborted) return stop();
		signal?.addEventListener("abort", stop, { once: true });
		work.then((value) => end(() => done(value)), (error) => end(() => fail(error)));
	});
}

/**
 * Takes secrets out of a text: as they are, in base64, as in an address, and as in JSON. Fewer than four characters stay, and what
 * has fewer than eight only goes as a whole word: a password "root" would else tear up every "rootPath".
 */
export const hider = (secrets: Iterable<string>) => hiding(secrets).hide;

const WHOLE = 8;
/** Stands where a text goes on, and nobody knows how: what comes may belong to the word. */
const MORE = "\uffff";

function hiding(secrets: Iterable<string>): { hide(text: string): string; forms: string[] } {
	const forms = new Set<string>();
	for (const secret of secrets) {
		if (secret.length < 4) continue;
		// Base64 of a text around the secret holds one of three shapes of it, without the letters that it shares with its
		// neighbours.
		for (const before of [0, 1, 2]) {
			const whole = Buffer.concat([Buffer.alloc(before), Buffer.from(secret)]);
			const base64 = whole.toString("base64").slice(Math.ceil((before * 8) / 6), Math.floor((whole.length * 8) / 6));
			if (base64.length >= WHOLE) forms.add(base64).add(base64.replaceAll("+", "-").replaceAll("/", "_"));
		}
		forms.add(secret).add(encodeURIComponent(secret)).add(JSON.stringify(secret).slice(1, -1));
	}
	const longFirst = [...forms].sort((a, b) => b.length - a.length);
	const words = longFirst.map((form) => (form.length >= WHOLE ? form : new RegExp(
		`(?<![\\p{L}\\p{N}_])${form.replace(/[\\^$.*+?()[\]{}|/]/g, "\\$&")}(?![\\p{L}\\p{N}_${MORE}])`, "gu",
	)));
	return { hide: (text) => words.reduce<string>((left, form) => left.replaceAll(form, "[secret]"), text), forms: longFirst };
}

/**
 * The same for a text that comes in pieces: an end that may be the beginning of a secret waits for the next piece. `null`: it was
 * the last.
 */
export function pieceHider(secrets: () => Iterable<string>): (piece: string | null) => string {
	let left = "";
	let before = ""; // The last letter that was given on: with it a word is whole or not.
	return (piece) => {
		const { hide, forms } = hiding(secrets());
		const text = hide(before + left + (piece === null ? "" : piece + MORE)).slice(before.length);
		left = "";
		if (piece === null) return text;
		const known = text.slice(0, -1);
		for (const form of forms) {
			for (let size = Math.min(form.length, known.length); size > left.length; size--)
				if (form.startsWith(known.slice(-size))) left = known.slice(-size);
		}
		const given = known.slice(0, known.length - left.length);
		before = given.slice(-1) || before;
		return given;
	};
}

/** Every text in a value, the names of its fields and numbers too. */
export function hideIn(value: unknown, hide: (text: string) => string): unknown {
	if (typeof value === "string") return hide(value);
	if (typeof value === "number") return hide(String(value)) === String(value) ? value : hide(String(value));
	if (Array.isArray(value)) return value.map((one) => hideIn(one, hide));
	return isFields(value) ? Object.fromEntries(
		Object.entries(value).map(([name, one]) => [hide(name), hideIn(one, hide)])
	) : value;
}

const TEXTS = ["title", "description", "default", "examples"];
// Under these stand names, not words.
const NAMED = ["properties", "patternProperties", "$defs", "definitions", "dependentSchemas"];

/** The same in the schema of a tool, only in what is there to be read: a changed name or choice would no longer be the tool's. */
export function hideInSchema(schema: unknown, hide: (text: string) => string, isNamed = false): unknown {
	const texts = (value: unknown): unknown => (typeof value === "string" ? hide(value)
		: Array.isArray(value) ? value.map(texts)
		: isFields(value) ? Object.fromEntries(Object.entries(value).map(([name, one]) => [name, texts(one)])) : value);
	if (Array.isArray(schema)) return schema.map((one) => hideInSchema(one, hide));
	if (!isFields(schema)) return schema;
	return Object.fromEntries(Object.entries(schema).map(([name, one]) => [
		name, !isNamed && TEXTS.includes(name) ? texts(one) : hideInSchema(one, hide, !isNamed && NAMED.includes(name)),
	]));
}

/** Writes a file so that nobody ever finds half of it. */
export function writeWhole(file: string, text: string | Uint8Array): void {
	mkdirSync(dirname(file), { recursive: true });
	const own = `${file}.${randomBytes(4).toString("hex")}`;
	writeFileSync(own, text, { mode: 0o600 });
	for (let turn = 1; ; turn++) {
		try {
			return renameSync(own, file);
		} catch (error) {
			// Windows refuses while another program looks at the file, a virus scanner for one.
			if (turn < 20 && ["EPERM", "EBUSY", "EACCES"].includes((error as NodeJS.ErrnoException).code ?? "")) {
				Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 10);
				continue;
			}
			rmSync(own, { force: true });
			throw error;
		}
	}
}

/** A small JSON file that other programs may change too: it is read again when it is another one. */
export class JsonFile {
	private seen = "";
	private value: Fields = {};
	/** Not empty: the file is there and is no JSON object. Then it is never written. */
	problem = "";

	constructor(readonly file: string) {}

	/** True when the file changed since the last look. */
	look(): boolean {
		let stamp = "none";
		const fails = (error: unknown) => {
			this.problem = `${this.file} can't be used: ${say(error)}`;
		};
		try {
			const { mtimeMs, size, ino } = statSync(this.file);
			stamp = `${mtimeMs} ${size} ${ino}`;
		} catch (error) {
			// Anything else doesn't say that it isn't there: it may be locked. It is looked at again the next time.
			if ((error as NodeJS.ErrnoException).code !== "ENOENT") {
				this.seen = "";
				fails(error);
				return true;
			}
		}
		if (stamp === this.seen) return false;
		this.seen = stamp;
		this.problem = "";
		if (stamp === "none") {
			this.value = {};
			return true;
		}
		let text: string;
		try {
			text = readFileSync(this.file, "utf8");
		} catch (error) {
			this.seen = "";
			fails(error);
			return true;
		}
		try {
			const read: unknown = JSON.parse(text.replace(/^\uFEFF/, ""));
			if (!isFields(read)) throw new Error("it holds no JSON object");
			this.value = read;
		} catch (error) {
			fails(error);
		}
		return true;
	}

	get there(): boolean {
		this.look();
		return this.seen !== "none";
	}

	read(): Fields {
		this.look();
		return this.value;
	}

	/** Changes what the file holds now. */
	change(change: (value: Fields) => void): void {
		const value = structuredClone(this.read());
		if (this.problem) throw new Error(`${this.problem}. It was left as it is: repair it first.`);
		change(value);
		writeWhole(this.file, `${JSON.stringify(value, null, "\t")}\n`);
		this.look();
	}
}

/**
 * What a program of somebody else's gets of this one's environment: what programs need to run, and no key that happens to be set.
 */
export function plainEnvironment(): Record<string, string> {
	const wanted = new RegExp(`^(${[
		"path|pathext|home|homedrive|homepath|user|username|userprofile|userdomain|logname|shell|term|lang|lc_\\w+|tz",
		"tmp|temp|tmpdir|appdata|localappdata|programdata|programfiles.*|commonprogramfiles.*|systemroot|systemdrive|windir",
		"comspec|os|number_of_processors|processor_\\w+|computername",
		"hostname|xdg_\\w+|display|wayland_display|dbus_session_bus_address",
		"https?_proxy|no_proxy|all_proxy|node_extra_ca_certs|ssl_cert_\\w+",
	].join("|")})$`, "i");
	return Object.fromEntries(
		Object.entries(process.env).filter((entry): entry is [string, string] => wanted.test(entry[0]) && !!entry[1])
	);
}

/** A program of Windows itself. By its bare name one in the current folder would come first, and that may be anybody's. */
export const ofWindows = (...path: string[]) => join(process.env.SystemRoot || "C:\\Windows", "System32", ...path);

function isProgram(file: string): boolean {
	try {
		return statSync(file, { throwIfNoEntry: false })?.isFile() ?? false;
	} catch {
		// What comes from the Store, `python.exe` for one, is a link that only Windows itself can follow.
		return lstatSync(file, { throwIfNoEntry: false })?.isSymbolicLink() ?? false;
	}
}

/**
 * Where a program is, empty when it is nowhere. Windows finds only `.exe` files by itself, while `npx`, `uvx` and the like are
 * often
 * scripts (`npx.cmd`); and it looks in the current folder first, which may be anybody's.
 */
export function findProgram(command: string, env: NodeJS.ProcessEnv, folder: string, only?: string): string {
	const known = Object.entries(env).find(([name]) => name.toLowerCase() === "path")?.[1] ?? "";
	const kinds = (only ?? process.env.PATHEXT ?? ".COM;.EXE;.BAT;.CMD").split(";").filter(Boolean);
	const names = extname(command) && kinds.some((kind) => kind.toLowerCase() === extname(command).toLowerCase()) ? [command]
		: kinds.map((kind) => command + kind);
	const folders = isAbsolute(command) ? [""] : /[\\/]/.test(command) ? [folder] : known.split(delimiter).filter(isAbsolute);
	for (const at of folders) {
		for (const name of names) {
			const file = at ? resolve(join(at, name)) : name;
			if (isProgram(file)) return file;
		}
	}
	return "";
}

/** Ends a program with all that it started. On other systems than Windows it must lead its own group (`detached`). */
export function endTree(pid: number | undefined): void {
	if (!pid) return;
	try {
		if (process.platform === "win32") {
			spawn(ofWindows("taskkill.exe"), ["/pid", String(pid), "/T", "/F"], {
				windowsHide: true, stdio: "ignore",
			}).on("error", () => {}).unref();
		} else process.kill(-pid, "SIGKILL");
	} catch {
		// It is gone already.
	}
}
