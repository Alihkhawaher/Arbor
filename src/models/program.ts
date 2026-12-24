/** The user's own Claude Code or Codex as a program: where it is, how it is started, and a line of JSON each way for every message. */

import { type ChildProcess, execFile, spawn } from "node:child_process";
import { closeSync, existsSync, openSync, readSync, statSync } from "node:fs";
import { homedir } from "node:os";
import { delimiter, isAbsolute, join } from "node:path";
import { ModelError } from "../api";
import { bodyText, isObject, type Json, parse } from "./common";

const START = 60_000; // For its first answer, and for each line of a chat that it is told.
const LONGEST = 64_000_000; // A line without an end would fill the memory.
const END = 2_000; // To end by itself: it may be renewing the user's sign-in just then.

/** On Windows only one that runs in a terminal: the Claude app has the same name. */
function isIt(file: string): boolean {
	try {
		if (!statSync(file).isFile()) return false;
		if (process.platform !== "win32") return true;
		const head = Buffer.alloc(4096);
		const opened = openSync(file, "r");
		try {
			readSync(opened, head, 0, head.length, 0);
		} finally {
			closeSync(opened);
		}
		return head.readUInt16LE(head.readUInt32LE(60) + 92) === 3;
	} catch {
		return false;
	}
}

/** Where its own installer, npm and the others put it: `inside` are npm's folders below one of the PATH. Null when it isn't there. */
function find(program: string, inside: string[], env: NodeJS.ProcessEnv, home: string): string[] | null {
	const path = Object.entries(env).find(([name]) => name.toLowerCase() === "path")?.[1] ?? "";
	const isWindows = process.platform === "win32";
	const name = isWindows ? `${program}.exe` : program;
	const usual = [join(home, ".local", "bin"), ...(isWindows ? [] : ["/opt/homebrew/bin", "/usr/local/bin"])]; // Not all are in the PATH of an app.
	for (const folder of [...path.split(delimiter).filter(isAbsolute), ...usual])
		for (const file of ["", ...inside]) if (isIt(join(folder, file, name))) return [join(folder, file, name)];
	return null;
}

export const findClaude = (env = process.env, home = homedir()) => find("claude", ["node_modules/@anthropic-ai/claude-code/bin"], env, home);

/** On Windows npm puts only a script for it into the PATH, which can't be started without a shell. */
export function findCodex(env = process.env, home = homedir()): string[] | null {
	const its = `@openai/codex-win32-${process.arch}/vendor/${process.arch === "arm64" ? "aarch64" : "x86_64"}-pc-windows-msvc/bin`;
	const npm = process.platform === "win32" ? [`node_modules/@openai/codex/node_modules/${its}`, `node_modules/${its}`] : [];
	return find("codex", npm, env, home) ?? find("codex", [], { PATH: join(env.LOCALAPPDATA || home, "Programs", "OpenAI", "Codex", "bin") }, home);
}

/** Without what would make it pay with a key or ask another server, and with all off that it would do by itself. */
export function environment(most: number): NodeJS.ProcessEnv {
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
		...(most ? { CLAUDE_CODE_MAX_OUTPUT_TOKENS: String(most) } : {}),
	};
}

/** The same for Codex: only where its settings and sign-in are stays. */
export const codexEnvironment = (): NodeJS.ProcessEnv => Object.fromEntries(Object.entries(process.env)
	.filter(([name]) => /^CODEX_(HOME|SQLITE_HOME|CA_CERTIFICATE)$/i.test(name) || !/^(OPENAI|CODEX)_/i.test(name)));

/** What it says about its sign-in, which it alone has; null when that can't be read. */
export const signIn = ([file, ...before]: string[], signal: AbortSignal) => new Promise<Json>((done) => {
	execFile(file, [...before, "auth", "status"], { env: environment(0), windowsHide: true, timeout: START, signal, cwd: homedir() },
		(_, out) => done(parse(out) ?? null));
});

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
