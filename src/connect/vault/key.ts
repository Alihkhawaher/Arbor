/**
 * The vault's key: 32 random bytes that the operating system keeps for the user, so that the extension and the command line
 * program both reach it and a copy of the data folder is worth nothing. A small file beside the vault says where it is:
 *
 * - Windows: in that file itself, sealed for this user of this computer (DPAPI), through the PowerShell that comes with Windows,
 *   also where a policy keeps .NET from it.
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

/** What a script ends with whose seal doesn't open to what went in. */
const OTHER = 3;
const powershell = (run: Run, code: string, input: string) => run(
	ofWindows("WindowsPowerShell", "v1.0", "powershell.exe"),
	["-NoProfile", "-NonInteractive", "-Command", `$ErrorActionPreference='Stop';${code}`], `${input}\n`,
);
/** Gives the seal `$s` only when it opens to `$k` again. Its start takes seconds on some computers, so the same one looks. */
const looked = (open: string) => `$o='';try{$o=${open}}catch{};if($o -cne $k){exit ${OTHER}};$s`;

const DOTNET = "Add-Type -AssemblyName System.Security;$d=[Security.Cryptography.ProtectedData];$k=[Console]::In.ReadLine();";
const byDotnet = (sealed: string) => `[Convert]::ToBase64String($d::Unprotect([Convert]::FromBase64String(${sealed}),$null,'CurrentUser'))`;
// On a company's computer PowerShell may be held to its own commands. These make and open the very same seal, but of a text:
// each two bytes are a letter of it, and travel as its number.
const COMMANDS = "$k=@($input)[0];";
const byCommands = (sealed: string) => `(New-Object System.Management.Automation.PSCredential('k',(ConvertTo-SecureString ${sealed})))`
	+ ".GetNetworkCredential().Password.ToCharArray()";
const numbers = (letters: string) => `((${letters}|%{[int]$_}) -join ' ')`;

/** Seals the key and opens it again. Null as its seal: `why`. */
async function sealFor(key: string, run: Run): Promise<{ sealed: string | null; why: string }> {
	let { code, out } = await powershell(run, `${DOTNET}$s=[Convert]::ToBase64String($d::Protect([Convert]::FromBase64String($k),$null,'CurrentUser'));`
		+ looked(byDotnet("$s")), key);
	if (code !== OTHER && !(code === 0 && out)) {
		const bytes = Buffer.from(key, "base64");
		const letters = Array.from({ length: bytes.length / 2 }, (_, at) => bytes.readUInt16LE(at * 2)).join(" ");
		({ code, out } = await powershell(run, `${COMMANDS}$t=-join($k.Split(' ')|%{[char][int]$_});`
			+ `$s=ConvertTo-SecureString $t -AsPlainText -Force|ConvertFrom-SecureString;${looked(numbers(byCommands("$s")))}`, letters));
		out = Buffer.from(out, "hex").toString("base64");
	}
	if (code === 0 && out) return { sealed: out, why: "" };
	return { sealed: null, why: code === OTHER ? "doesn't open it again" : code === null ? "couldn't be started" : `ended with ${code}` };
}

async function unseal(sealed: string, run: Run): Promise<string> {
	const first = await powershell(run, DOTNET + byDotnet("$k"), sealed);
	if (first.code === 0 && first.out) return first.out;
	const { out } = await powershell(run, COMMANDS + numbers(byCommands("$k")), Buffer.from(sealed, "base64").toString("hex"));
	return Buffer.from(new Uint16Array(out.split(" ").map(Number)).buffer).toString("base64");
}

/** Where it lies from now on. It was read back from there. */
async function keep(key: string, system: string, run: Run): Promise<Place> {
	const id = randomBytes(6).toString("hex");
	if (system === "win32") {
		const { sealed, why } = await sealFor(key, run);
		if (sealed) return { in: "windows", sealed };
		// Never in the open instead: it would stay so, and most often this passes.
		throw new Error(
			`Windows didn't seal the vault's key, and nothing was kept: its PowerShell ${why}. Try again. If that doesn't help, a `
				+ `policy of this computer forbids it: whoever looks after the computer has to allow powershell.exe for you.`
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
	if (place.in === "windows") return unseal(place.sealed, run);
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
		const key = randomBytes(32);
		const made = await keep(key.toString("base64"), system, runner);
		writeOnce(file, made);
		place = read(file) ?? made;
		if (JSON.stringify(place) === JSON.stringify(made)) return key; // Else another program was first, and its key counts.
	}
	const key = Buffer.from((await find(place, runner)) ?? "", "base64");
	if (key.length === 32) return key;
	throw new Error(place.in === "windows"
		? "Windows doesn't open the vault's key now. The secrets are still there; if the key was made by another user or on "
			+ "another computer, only that one can read them. A policy that forbids PowerShell can be the reason as well."
		: `The vault's key can't be had from ${WHERE[place.in] ?? "its place"} now. Is it locked? The secrets are still there.`);
}
