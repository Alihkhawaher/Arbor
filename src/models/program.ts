/** The user's own Claude Code or Codex as a program: where it is, how it is started, and a line of JSON each way for every message. */

import { type ChildProcess, execFile, spawn } from "node:child_process";
import { createReadStream, existsSync, promises, statSync } from "node:fs";
import { homedir } from "node:os";
import { delimiter, isAbsolute, join } from "node:path";
import { ModelError } from "../api";
import { bodyText, isObject, type Json, parse } from "./common";

const START = 60_000; // For its first answer, and for each line of a chat that it is told.
const LONGEST = 64_000_000; // A line without an end would fill the memory.
const END = 2_000; // To end by itself: it may be renewing the user's sign-in just then.

/** A program's file and its first arguments; null when it isn't here. */
export type Find = () => string[] | null | Promise<string[] | null>;
const silent = new Set<string>();

/**
 * Whether this folder is there. One on a network that is away may say nothing for a minute: it is left out after a second, and then at once.
 * When Arbor itself was held up for that second, the disk's answers wait already, and are heard before a folder counts as silent.
 */
export async function isThere(folder: string, look = async (path: string) => (await promises.stat(path)).isDirectory()): Promise<boolean> {
	if (silent.has(folder)) return false;
	let heard = false;
	const answer = look(folder).then((yes) => (silent.delete(folder), yes), () => false).finally(() => (heard = true));
	return Promise.race([answer, new Promise<false>((done) => setTimeout(() => setImmediate(() => (heard || silent.add(folder), done(false))), 1_000).unref())]);
}

/** On Windows only one that runs in a terminal: the Claude app has the same name. */
async function isIt(file: string): Promise<boolean> {
	try {
		if (process.platform !== "win32") return (await promises.stat(file)).isFile();
		for await (const head of createReadStream(file, { end: 4095 })) return head.readUInt16LE(head.readUInt32LE(60) + 92) === 3;
	} catch {} // It isn't there, or is none.
	return false;
}

/** Those of this name in a folder and so many levels below it. One that is missing or can't be read has none. */
const below = async (folder: string, name: string, levels: number): Promise<string[]> => (await Promise.all(
	(await promises.readdir(folder, { withFileTypes: true }).catch(() => [])).map((one) => one.name === name ? [join(folder, name)]
		: levels && one.isDirectory() ? below(join(folder, one.name), name, levels - 1) : []))).flat();

/**
 * Where its own installer, npm and the others put it: `inside` are npm's folders below one of the PATH. Only when it is nowhere there, and on
 * Windows, the newest that the maker's `app` brought along. Each update of it has a folder of its own, so it is looked for anew at every start.
 */
async function find(program: string, inside: string[], env: NodeJS.ProcessEnv, home: string, own: string[], app: [folder: string, levels: number]) {
	const path = Object.entries(env).find(([name]) => name.toLowerCase() === "path")?.[1] ?? "";
	const isWindows = process.platform === "win32";
	const name = isWindows ? `${program}.exe` : program;
	// Not all of the usual ones are in the PATH of an app.
	const usual = [join(home, ".local", "bin"), ...(isWindows ? own : ["/opt/homebrew/bin", "/usr/local/bin"])];
	const folders = path.split(delimiter).filter(isAbsolute);
	const there = await Promise.all(folders.map((folder) => isThere(folder)));
	const files = [...folders.filter((_, n) => there[n]), ...usual].flatMap((folder) => ["", ...inside].map((place) => join(folder, place, name)));
	const first = (await Promise.all(files.map(isIt))).indexOf(true);
	if (first >= 0) return [files[first]];
	const time = async (file: string) => (await isIt(file)) ? statSync(file, { throwIfNoEntry: false })?.mtimeMs ?? 0 : 0;
	const found = isWindows ? await below(app[0], name, app[1]) : [];
	const [newest] = (await Promise.all(found.map(async (file) => ({ file, at: await time(file) })))).filter(({ at }) => at).sort((a, b) => b.at - a.at);
	return newest ? [newest.file] : null;
}

export const findClaude = (env = process.env, home = homedir()) => find("claude", ["node_modules/@anthropic-ai/claude-code/bin"], env, home,
	[], [join(env.APPDATA || join(home, "AppData", "Roaming"), "Claude", "claude-code"), 2]);

/** On Windows npm puts only a script for it into the PATH, which can't be started without a shell. */
export function findCodex(env = process.env, home = homedir()) {
	const its = `@openai/codex-win32-${process.arch}/vendor/${process.arch === "arm64" ? "aarch64" : "x86_64"}-pc-windows-msvc/bin`;
	const npm = process.platform === "win32" ? [`node_modules/@openai/codex/node_modules/${its}`, `node_modules/${its}`] : [];
	const local = env.LOCALAPPDATA || join(home, "AppData", "Local");
	return find("codex", npm, env, home, [join(local, "Programs", "OpenAI", "Codex", "bin")], [join(local, "OpenAI", "Codex", "bin"), 1]);
}

/** Whether an app brought it along, by the folders that `find` looks in. */
export const ofApp = (command?: string[] | null) => /[\\/](Claude[\\/]claude-code|OpenAI[\\/]Codex[\\/]bin)([\\/][^\\/]+){2,3}$/.test(command?.[0] ?? "");

/** What the user does to give their program these words, or `other` with the one of an app, which isn't in the PATH. */
export const typed = (command: string[], words: string, other = `Paste “${words.replace(/^\S+/, `& "${command[0]}"`)}” into PowerShell`) =>
	ofApp(command) ? other : `Type ${words} in a terminal`;

/** `home`: the folder of an own sign-in. Without what would make it pay with a key or ask another server, and with all off that it would do by itself. */
export function environment(most: number, home?: string): NodeJS.ProcessEnv {
	const own = Object.entries(process.env).filter(([name]) => /^CLAUDE_CONFIG_DIR$/i.test(name) || !/^(ANTHROPIC|CLAUDE)|OAUTH/i.test(name));
	const on = [
		"DISABLE_AUTO_COMPACT", "DISABLE_COMPACT", "DISABLE_AUTOUPDATER", "DISABLE_TELEMETRY", "DISABLE_ERROR_REPORTING",
		// Without the first it reads a file that a message names, past Arbor's questions.
		...["ATTACHMENTS", "CLAUDE_MDS", "AUTO_MEMORY", "BACKGROUND_TASKS", "NONESSENTIAL_TRAFFIC", "NONSTREAMING_FALLBACK",
			"REFUSAL_FALLBACK", "FAST_MODE"].map((name) => `CLAUDE_CODE_DISABLE_${name}`),
	];
	return {
		...Object.fromEntries(own), ...Object.fromEntries(on.map((name) => [name, "1"])),
		ENABLE_TOOL_SEARCH: "false", CLAUDE_CODE_MAX_RETRIES: "0", // The engine tries again.
		MAX_MCP_OUTPUT_TOKENS: "1000000", CLAUDE_CODE_MAX_MCP_DESCRIPTION_LENGTH: "200000",
		...(most ? { CLAUDE_CODE_MAX_OUTPUT_TOKENS: String(most) } : {}), ...(home ? { CLAUDE_CONFIG_DIR: home } : {}),
	};
}

/** The same for Codex: only where its settings and sign-in are stays. */
export const codexEnvironment = (home?: string): NodeJS.ProcessEnv => ({ ...Object.fromEntries(Object.entries(process.env)
	.filter(([name]) => /^CODEX_(HOME|SQLITE_HOME|CA_CERTIFICATE)$/i.test(name) || !/^(OPENAI|CODEX)_/i.test(name))), ...(home ? { CODEX_HOME: home, CODEX_SQLITE_HOME: home } : {}) });

/** What Claude Code says to these words: one that answers at once and ends. */
export const saidTo = ([file, ...before]: string[], words: string[], signal: AbortSignal, home?: string) => new Promise<string>((done) => {
	execFile(file, [...before, ...words], { env: environment(0, home), windowsHide: true, timeout: START, signal, cwd: homedir() }, (_, out) => done(out));
});

/** Has the user sign in to Claude Code in the folder `home`. It opens the browser itself and ends when that is done, or when it failed. */
export const logIn = ([file, ...before]: string[], home: string, signal: AbortSignal, open: (address: string) => boolean, at: { code?: (code: string) => void }) => new Promise<void>((done) => {
	const child = spawn(file, [...before, "auth", "login"], { env: environment(0, home), windowsHide: true, signal, cwd: homedir() });
	child.on("error", () => child.pid ?? done()).on("exit", () => done());
	child.stdin.on("error", () => {});
	at.code = (code) => void child.stdin.write(`${code}\n`);
	let said = "";
	for (const stream of [child.stdout, child.stderr]) stream.setEncoding("utf8").on("data", (text: string) => {
		said = (said + text).slice(-20_000);
		// Without a terminal's colours. The last address may not be whole yet.
		said.replace(/\x1b(?:\[[\d;?]*[A-Za-z]|\][^\x07\x1b]*(?:\x07|\x1b\\))/g, "").match(/https:\/\/\S+(?=\s)/g)?.find(open);
	});
});

/** One with a sign-in of Arbor's own. */
export const signedOutHere = (name: string) => new ModelError("key", `${name}: its account isn't signed in any more. Press "Use another account" in its form, under Providers in the settings.`);

/** One that runs. While nobody waits for it, it doesn't keep Arbor from ending; and when Arbor ends, it does too. */
export abstract class Program {
	gone = "";
	private readonly child: ChildProcess;
	private readonly lines: Json[] = [];
	protected readonly asked = new Map<string, (response: Json) => void>();
	private wake = () => {};
	private errors = "";
	private count = 0;

	constructor(private readonly name: string, [file, ...before]: string[], args: string[], folder: string, env: NodeJS.ProcessEnv) {
		const cwd = folder && existsSync(folder) ? folder : homedir(); // It tells the model where it runs.
		this.child = spawn(file, [...before, ...args], { cwd, env, windowsHide: true });
		const { stdin, stdout, stderr } = this.child;
		for (const stream of [stdin, stdout, stderr]) stream?.on("error", () => {});
		this.child.on("error", (error) => this.over(`can't be started: ${error.message}`));
		this.child.on("close", (code) => this.over(`ended by itself (${code})${this.errors.trim() ? `: ${this.errors.trim()}` : ""}`));
		stderr?.setEncoding("utf8").on("data", (text: string) => void (this.errors = (this.errors + text).slice(-600)));
		let begun = "";
		stdout?.setEncoding("utf8").on("data", (text: string) => {
			const [first, ...others] = text.split("\n");
			begun += first;
			if (begun.length > LONGEST) return this.end("sent a line that is too long");
			for (const next of others) {
				const line = parse(begun);
				if (isObject(line) && this.heard(line) === true) this.lines.push(line);
				this.wake();
				begun = next;
			}
		});
	}

	private over = (why: string) => {
		this.gone ||= why;
		this.wake();
	};

	/** Takes an answer or a wish; true for a line that is for `next`. */
	protected abstract heard(line: Json): unknown;
	/** Tells it to stop what it does. */
	protected abstract stop(): void;

	write(line: Json) {
		if (!this.gone) this.child.stdin?.write(`${bodyText(line)}\n`);
	}

	/** Asks it something with a number of its own. */
	protected question(line: (id: string) => Json, signal: AbortSignal): Promise<Json> {
		const id = `arbor-${++this.count}`;
		let response: Json;
		this.asked.set(id, (said) => void (response = said));
		this.write(line(id));
		return this.until(() => response, signal, START).finally(() => this.asked.delete(id));
	}

	/** Its next line. */
	next(signal: AbortSignal, patience = 0): Promise<Json> {
		return this.until(() => this.lines.shift(), signal, patience);
	}

	private until(look: () => Json, signal: AbortSignal, patience: number): Promise<Json> {
		return new Promise((done, fail) => {
			const stop = () => {
				clearTimeout(timer);
				signal.removeEventListener("abort", this.wake);
				this.wake = () => {};
			};
			this.wake = () => {
				const found = signal.aborted ? undefined : look();
				if (found === undefined && !signal.aborted && !this.gone) return;
				stop();
				if (found !== undefined) done(found);
				else fail(signal.aborted ? new ModelError("stopped", "Stopped.") : this.lost(this.gone));
			};
			const timer = patience ? setTimeout(() => {
				stop();
				fail(this.lost("says nothing"));
			}, patience) : undefined;
			signal.addEventListener("abort", this.wake);
			this.wake();
		});
	}

	private lost = (why: string) => new ModelError("lost", `${this.name} ${why}.`);

	/** Whether Arbor stays for it. */
	hold(on: boolean) {
		for (const one of [this.child, ...this.child.stdio] as { ref?(): void; unref?(): void }[]) on ? one?.ref?.() : one?.unref?.();
	}

	end(why = "was ended") {
		if (this.gone) return;
		this.stop();
		this.over(why);
		this.child.stdin?.end();
		this.hold(false);
		setTimeout(() => this.child.exitCode ?? this.child.kill(), END).unref();
	}
}
