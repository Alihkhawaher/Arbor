/** git, as Arbor itself runs it: with nothing of the repository's own started by it, and never with a question. */

import { type ChildProcessByStdio, spawn } from "node:child_process";
import { delimiter, isAbsolute, join } from "node:path";
import type { Readable, Writable } from "node:stream";
import { entryAt, onWindows } from "./files";

/** Settings that no repository can take back: no program of its own as a watcher or hook, none that hides in another one. */
export const SETTINGS = [["safe.bareRepository", "explicit"], ["core.fsmonitor", "false"],
	["core.hooksPath", onWindows ? "NUL" : "/dev/null"]];

export function settingsOfGit(settings = SETTINGS): Record<string, string> {
	const env: Record<string, string> = { GIT_CONFIG_COUNT: String(settings.length) };
	for (const [n, [key, value]] of settings.entries()) Object.assign(env,
		{ [`GIT_CONFIG_KEY_${n}`]: key, [`GIT_CONFIG_VALUE_${n}`]: value });
	return env;
}

const found = new Map<string, string | null>();
/** A program by the PATH, never one that lies in the folder it runs in. */
export function programAt(name: string): string | null {
	const known = found.get(name);
	if (known !== undefined && (known === null || entryAt(known))) return known;
	// The Store's programs are links that only a look at the link itself finds.
	const folders = (process.env.PATH ?? "").split(delimiter).map((folder) => folder.replace(/^"|"$/g, "")).filter(isAbsolute);
	const path = folders.map((folder) => join(folder, onWindows ? `${name}.exe` : name)).find((path) => entryAt(path)) ?? null;
	if (path) found.set(name, path);
	return path;
}

export interface Answer { ok: boolean; out: Buffer; error: string }

export interface More { env?: Record<string, string>; input?: string | Buffer; signal?: AbortSignal; seconds?: number }

/** Runs a program without a shell and gives all it says. It fails only when it can't be started, takes too long or is stopped. */
export function runProgram(program: string, args: string[], folder: string, more: More = {}): Promise<Answer> {
	return new Promise((resolve, reject) => {
		const env = { ...process.env, ...more.env };
		const limit = AbortSignal.timeout((more.seconds ?? 60) * 1000);
		const signal = more.signal ? AbortSignal.any([more.signal, limit]) : limit;
		const child = spawn(program, args, { cwd: folder, env, signal, windowsHide: true, stdio: "pipe" });
		const [out, errors]: [Buffer[], Buffer[]] = [[], []];
		child.stdout.on("data", (bytes) => out.push(bytes));
		child.stderr.on("data", (bytes) => errors.length < 100 && errors.push(bytes));
		child.on("error", reject);
		child.on("close", (code) => resolve({ ok: code === 0, out: Buffer.concat(out),
			error: Buffer.concat(errors).toString().trim() }));
		child.stdin.on("error", () => {}); // It may end before it has read all.
		child.stdin.end(more.input ?? "");
	});
}

/** The program, and what it runs with. */
function ownGit(): { program: string; env: Record<string, string> } {
	const program = programAt("git");
	if (!program) throw new Error("git isn't installed");
	const env: Record<string, string> = { ...settingsOfGit(), GIT_TERMINAL_PROMPT: "0", GIT_OPTIONAL_LOCKS: "0",
		GIT_LITERAL_PATHSPECS: "1", LC_ALL: "C" };
	// What the program around Arbor may have set, such as a hook that started it, is about another repository.
	const others = ["GIT_DIR", "GIT_WORK_TREE", "GIT_INDEX_FILE", "GIT_PREFIX", "GIT_COMMON_DIR", "GIT_OBJECT_DIRECTORY",
		"GIT_NAMESPACE"];
	for (const name of others) env[name] = undefined as unknown as string;
	return { program, env };
}

export async function git(folder: string, args: string[], more: More = {}): Promise<Answer> {
	const { program, env } = ownGit();
	return runProgram(program, args, folder, { ...more, env: { ...env, ...more.env } });
}

/** The process itself, for what is too long to be held at once. What it says of errors is dropped. */
export function startGit(folder: string, args: string[], signal: AbortSignal): ChildProcessByStdio<Writable, Readable, null> {
	const { program, env } = ownGit();
	return spawn(program, args, { cwd: folder, env: { ...process.env, ...env }, signal, windowsHide: true, stdio: ["pipe", "pipe", "ignore"] });
}

/** What git says to a question; null when it has no answer. */
export async function ask(folder: string, ...args: string[]): Promise<string | null> {
	const answer = await git(folder, args, { seconds: 20 }).catch(() => null);
	return answer?.ok ? answer.out.toString() : null;
}
