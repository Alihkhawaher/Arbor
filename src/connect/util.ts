/** Small things that several files here need. */

import { spawn } from "node:child_process";
import { randomBytes } from "node:crypto";
import { mkdirSync, readFileSync, renameSync, rmSync, statSync, writeFileSync } from "node:fs";
import { delimiter, dirname, extname, isAbsolute, join, resolve } from "node:path";

export type Fields = Record<string, unknown>;

export const isFields = (value: unknown): value is Fields => !!value && typeof value === "object" && !Array.isArray(value);
export const textOf = (value: unknown): string => (typeof value === "string" ? value : "");
export const say = (error: unknown): string => (error instanceof Error ? error.message : String(error));
export const sleep = (time: number) => new Promise<void>((done) => void setTimeout(done, time).unref());

export function clip(text: string, most: number): string {
	return text.length > most ? `${text.slice(0, most)}…` : text;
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
 * Takes secrets out of a text: as they are, in base64, as in an address, and as in JSON. Fewer than four characters stay, as they
 * would tear words apart.
 */
export function hider(secrets: Iterable<string>): (text: string) => string {
	const forms = new Set<string>();
	for (const secret of secrets) {
		if (secret.length < 4) continue;
		// Base64 of a text around the secret holds one of three shapes of it, without the letters that it shares with its
		// neighbours.
		for (const before of [0, 1, 2]) {
			const whole = Buffer.concat([Buffer.alloc(before), Buffer.from(secret)]);
			const base64 = whole.toString("base64").slice(Math.ceil((before * 8) / 6), Math.floor((whole.length * 8) / 6));
			if (base64.length >= 8) forms.add(base64).add(base64.replaceAll("+", "-").replaceAll("/", "_"));
		}
		forms.add(secret).add(encodeURIComponent(secret)).add(JSON.stringify(secret).slice(1, -1));
	}
	const longFirst = [...forms].sort((a, b) => b.length - a.length);
	return (text) => longFirst.reduce((left, form) => left.replaceAll(form, "[secret]"), text);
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
		try {
			const { mtimeMs, size, ino } = statSync(this.file);
			stamp = `${mtimeMs} ${size} ${ino}`;
		} catch {
			// It isn't there.
		}
		if (stamp === this.seen) return false;
		this.seen = stamp;
		this.problem = "";
		if (stamp === "none") {
			this.value = {};
			return true;
		}
		try {
			const read: unknown = JSON.parse(readFileSync(this.file, "utf8").replace(/^\uFEFF/, ""));
			if (!isFields(read)) throw new Error("it holds no JSON object");
			this.value = read;
		} catch (error) {
			this.problem = `${this.file} can't be used: ${say(error)}`;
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
			if (statSync(file, { throwIfNoEntry: false })?.isFile()) return file;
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
