/**
 * The vault's key: 32 random bytes that the operating system keeps for the user, so that the extension and the command line
 * program both reach it and a copy of the data folder is worth nothing. A small file beside the vault says where it is:
 *
 * - Windows: in that file itself, sealed for this user of this computer (DPAPI), through the PowerShell that comes with Windows.
 * - macOS: in the login keychain, through `security`.
 * - Linux: in the desktop's keyring, through `secret-tool`.
 * - Where there is none of these (a server, a container): in that file, which only the user may read.
 *
 * What was chosen at the first use stays. A key that can't be reached is an error, never a reason to make a new one.
 */

import { spawn } from "node:child_process";
import { randomBytes } from "node:crypto";
import { closeSync, fsyncSync, linkSync, mkdirSync, openSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";
import { ofWindows } from "../util";

type Place = { in: "windows"; sealed: string } | { in: "keychain" | "keyring"; id: string } | { in: "file"; key: string };

/** Runs a program with this on its standard input: a key never stands on a command line, where other programs can read it. */
export type Run = (program: string, args: string[], input: string) => Promise<{ code: number | null; out: string }>;

const PATIENCE = 60_000; // The system may ask the user to unlock the keychain first.
const SERVICE = "arbor-vault";

const run: Run = (program, args, input) => new Promise((done) => {
	// PowerShell 7 gives its own modules along, and Windows' own PowerShell can't load them.
	const env = Object.fromEntries(Object.entries(process.env).filter(([name]) => name.toLowerCase() !== "psmodulepath"));
	const child = spawn(program, args, { env, windowsHide: true, stdio: ["pipe", "pipe", "ignore"], timeout: PATIENCE });
	let out = "";
	child.stdout.setEncoding("utf8").on("data", (text) => (out += text));
	child.stdin.on("error", () => {});
	child.on("error", () => done({ code: null, out: "" }));
	child.on("close", (code) => done({ code, out: out.trim() }));
	child.stdin.end(input);
});

function dpapi(what: "Protect" | "Unprotect", run: Run, base64: string) {
	const shell = ofWindows("WindowsPowerShell", "v1.0", "powershell.exe");
	const code = "$ErrorActionPreference='Stop';Add-Type -AssemblyName System.Security;"
		+ "$b=[Convert]::FromBase64String([Console]::In.ReadLine());"
		+ `[Convert]::ToBase64String([Security.Cryptography.ProtectedData]::${what}($b,$null,'CurrentUser'))`;
	return run(shell, ["-NoProfile", "-NonInteractive", "-Command", code], `${base64}\n`);
}

async function keep(key: string, system: string, run: Run): Promise<Place> {
	const id = randomBytes(6).toString("hex");
	if (system === "win32") {
		const { code, out } = await dpapi("Protect", run, key);
		if (code === 0 && out) return { in: "windows", sealed: out };
		// Windows always has a place for it, so this passes; a key in the open would stay.
		throw new Error(
			`Windows didn't seal the vault's key (PowerShell ended with ${code ?? "no word"}). Nothing was kept. Try again.`
		);
	} else if (system === "darwin") {
		await run("security", ["-i"], `add-generic-password -s ${SERVICE} -a ${id} -l "Arbor's vault" -w ${key}\n`);
		if ((await find({ in: "keychain", id }, run)) === key) return { in: "keychain", id };
	} else {
		await run("secret-tool", ["store", "--label=Arbor's vault", "service", SERVICE, "account", id], key);
		if ((await find({ in: "keyring", id }, run)) === key) return { in: "keyring", id };
	}
	return { in: "file", key };
}

async function find(place: Place, run: Run): Promise<string> {
	if (place.in === "file") return place.key;
	if (place.in === "windows") return (await dpapi("Unprotect", run, place.sealed)).out;
	if (place.in === "keychain")
		return (await run("security", ["find-generic-password", "-s", SERVICE, "-a", place.id, "-w"], "")).out;
	return (await run("secret-tool", ["lookup", "service", SERVICE, "account", place.id], "")).out;
}

function read(file: string): Place | null {
	try {
		return JSON.parse(readFileSync(file, "utf8")) as Place;
	} catch (error) {
		if ((error as NodeJS.ErrnoException).code === "ENOENT") return null;
		throw new Error(`The file that leads to the vault's key can't be read: ${file}`);
	}
}

/** Whether the key itself lies in the file, as the system had no place for it. */
export const isOpen = (file: string) => read(file)?.in === "file";

/** Writes a new file and waits until it is on the disk: SQLite does so with the secrets, and they are nothing without the key. */
function writeSafe(file: string, text: string): void {
	const open = openSync(file, "wx", 0o600);
	try {
		writeFileSync(open, text);
		fsyncSync(open);
	} finally {
		closeSync(open);
	}
}

/** Two programs may begin at the same time: the first one's file counts, and it is whole from its first moment. */
function writeOnce(file: string, place: Place): void {
	const own = `${file}.${process.pid}-${randomBytes(3).toString("hex")}`;
	writeSafe(own, JSON.stringify(place));
	try {
		linkSync(own, file);
	} catch (error) {
		// Some disks (exFAT) have no links.
		if ((error as NodeJS.ErrnoException).code !== "EEXIST") writeSafe(file, JSON.stringify(place));
	} finally {
		rmSync(own, { force: true });
	}
	if (process.platform === "win32") return; // There a folder can't be opened, and NTFS keeps its names safe by itself.
	const folder = openSync(dirname(file), "r");
	try {
		fsyncSync(folder);
	} finally {
		closeSync(folder);
	}
}

const WHERE = { windows: "Windows", keychain: "the keychain", keyring: "the desktop's keyring", file: "its file" };

/** The key. It is made at the first use only, when `mayMake`: a vault that has secrets already keeps the key it has. */
export async function vaultKey(
	file: string, mayMake: boolean, system: string = process.platform, runner: Run = run,
): Promise<Buffer> {
	let place = read(file);
	if (!place) {
		if (!mayMake)
			throw new Error(
				`The vault's key is gone (${file}), and without it the secrets can't be read. They are still there: put the file `
					+ `back.`
			);
		mkdirSync(dirname(file), { recursive: true });
		const made = await keep(randomBytes(32).toString("base64"), system, runner);
		writeOnce(file, made);
		place = read(file) ?? made;
	}
	const key = Buffer.from((await find(place, runner)) ?? "", "base64");
	if (key.length === 32) return key;
	throw new Error(place.in === "windows"
		? "Windows doesn't open the vault's key now. The secrets are still there; if the key was made by another user or on "
			+ "another computer, only that one can read them."
		: `The vault's key can't be had from ${WHERE[place.in] ?? "its place"} now. Is it locked? The secrets are still there.`);
}
