/** Runs a command in its shell: without a window, its output as it comes, and with an end for all it started. */

import { spawn, type ChildProcess } from "node:child_process";
import { closeSync, mkdirSync, openSync, writeSync } from "node:fs";
import { dirname } from "node:path";
import type { SessionInfo } from "../api";
import { reason } from "./args";
import { onWindows } from "./files";
import { settingsOfGit } from "./git";
import { endShell, type Started } from "./processes";
import type { ShellProgram } from "./shells";

/** Programs that would wait for somebody at a keyboard, or color what a model reads. */
const QUIET: Record<string, string> = {
	NO_COLOR: "1", FORCE_COLOR: "0", TERM: "dumb", PAGER: "cat", GIT_PAGER: "cat", GH_PAGER: "cat", GIT_TERMINAL_PROMPT: "0",
		GCM_INTERACTIVE: "never",
	GIT_EDITOR: "true", GH_PROMPT_DISABLED: "1", PYTHONIOENCODING: "utf-8", PYTHONUNBUFFERED: "1", DEBIAN_FRONTEND: "noninteractive",
};
/** What the program around Arbor has set for itself, and what is Arbor's own. */
const OTHERS = /^(?:ARBOR_|ELECTRON_|VSCODE_|CHROME_CRASHPAD|GIT_(?:DIR|WORK_TREE|INDEX_FILE|PREFIX|ASKPASS|EXEC_PATH)$|NODE_OPTIONS$|NODE_CHANNEL)/;

const KEPT = 1_000_000; // Characters in memory. What is longer goes to the log.
const SHOWN = 20_000; // Of the start and of the end, when it is longer.

/** What a progress bar left on its line. */
function lastOf(line: string): string {
	let end = line.length;
	while (line[end - 1] === "\r") end--;
	return line.slice(line.lastIndexOf("\r", end - 1) + 1, end);
}
/** Without colors, and without the lines that a progress bar wrote over. */
export const readable = (text: string) =>
	text.replace(/\x1b(?:\[[0-?]*[ -/]*[@-~]|\][^\x07\x1b]*(?:\x07|\x1b\\)|[()][0-9A-Z]|[=>78cDEHM])/g, "").split("\n").map(lastOf).join("\n")
		.replaceAll("\0", "");

/** By `ARBOR_SESSION` an Arbor that is started in it knows that no user did. Fails when the shell can't be started. */
export async function openShell(shell: ShellProgram, args: string[], { id, folder }: Pick<SessionInfo, "id" | "folder">,
	more: Record<string, string>): Promise<ChildProcess> {
	const env: Record<string, string | undefined> = { ...process.env };
	for (const name of Object.keys(env)) if (OTHERS.test(name)
		|| (onWindows && name.toUpperCase() === "PATH" && shell.env.PATH)) delete env[name];
	const child = spawn(shell.path, args,
		{ cwd: folder, env: { ...env, ...QUIET, ...shell.env, ...more, ARBOR_SESSION: id }, windowsHide: true, detached: !onWindows, stdio: "pipe" });
	await new Promise<void>((resolve, reject) => {
		child.once("spawn", resolve);
		child.once("error", (error) => reject(new Error(`${shell.name} couldn't be started: ${error.message}`)));
	});
	child.on("error", () => {}); // After its start: a signal that didn't reach it.
	child.stdin?.on("error", () => {}); // It may end before it has read all, or anything.
	return child;
}

/** What comes from a shell, as text. Git Bash's first line is its own number, `group`. */
export function listen(child: ChildProcess, shell: ShellProgram, take: (text: string, isError: boolean) => void,
	group: (number: number) => void): void {
	for (const stream of [child.stdout, child.stderr]) {
		const isError = stream === child.stderr;
		const decoder = new TextDecoder();
		let first = onWindows && shell.kind === "bash" && !isError ? "" : null;
		stream?.on("data", (bytes: Buffer) => {
			let text = decoder.decode(bytes, { stream: true });
			if (first !== null) {
				first += text;
				if (!first.includes("\n")) return;
				group(Number.parseInt(first, 10));
				text = first.slice(first.indexOf("\n") + 1);
				first = null;
			}
			take(text, isError);
		});
		stream?.on("end", () => take(decoder.decode(), isError));
	}
}

/** The shell, for who has to end it or find it again. */
export const startedAs = (child: ChildProcess, shell: ShellProgram, since: number, group: number): Started =>
	({ pid: child.pid as number, since, group, bash: onWindows && shell.kind === "bash" ? dirname(shell.path) : null });

export class Run {
	/** So many characters nobody reads, and they would fill the disk: the command is stopped. */
	static most = 500_000_000;
	/** So many ms after the shell's end and the last output it is over, also when something that it left running holds its output open. */
	static lingers = 500;
	/** What went wrong with its output, as a sentence. */
	trouble = "";
	code: number | null = null; // Of its end; null as well when it was stopped.
	stopped = false;
	/** The shell is over, and something that it started still holds its output open: `ssh host cat < a &`. */
	goesOn = false;
	/** Settles when the shell has ended and nothing more comes. */
	readonly over: Promise<void>;
	readonly pid: number;
	onOutput: ((text: string) => void) | null = null;
	private start = "";
	private end = "";
	private length = 0;
	private file: number | null = null;
	private closed = false;
	private group = 0; // Git Bash's own number.
	private ended = 0; // When the shell itself did.
	private readonly child: ChildProcess;

	/** Fails when the shell can't be started. */
	static async begin(shell: ShellProgram, command: string, { id, folder }: SessionInfo, log: string, onlyReads: boolean): Promise<Run> {
		// What only reads starts no program that a repository names.
		const git = onlyReads ? settingsOfGit([["safe.bareRepository", "explicit"], ["core.fsmonitor", "false"]]) : {};
		const since = Date.now();
		const child = await openShell(shell, shell.args, { id, folder }, git);
		return new Run(child, command, log, shell, since);
	}

	private constructor(child: ChildProcess, command: string, readonly log: string, private readonly shell: ShellProgram,
		private readonly since: number) {
		this.child = child;
		this.pid = child.pid as number;
		let ended = (): void => {};
		this.over = new Promise((resolve) => {
			ended = resolve;
		});
		child.stdin?.end(command);
		const finish = () => {
			if (this.file !== null) this.tried(() => closeSync(this.file as number));
			this.file = null;
			this.closed = true;
			ended();
		};
		let last = 0;
		listen(child, shell, (text) => {
			last = Date.now();
			this.take(text);
		}, (group) => {
			this.group = group;
		});
		child.on("close", finish);
		child.on("exit", (code) => {
			this.ended = Date.now();
			this.code = this.stopped ? null : code;
			const look = () => {
				if (this.closed) return;
				if (Date.now() - last < Run.lingers) return void setTimeout(look, Run.lingers / 2);
				this.goesOn = !this.stopped;
				finish();
			};
			setTimeout(look, Run.lingers);
		});
	}

	private take(text: string): void {
		if (!text || this.closed) return; // Of something that it left running.
		this.length += text.length;
		if (this.file === null && this.length <= KEPT && !this.end) this.start += text;
		else {
			this.keep();
			if (this.file !== null && !this.trouble) this.tried(() => writeSync(this.file as number, text));
			this.end = (this.end + text).slice(-SHOWN);
			if (this.length > Run.most && !this.stopped) {
				this.trouble = `It was stopped, as its output is longer than ${Run.most.toLocaleString("en-US")} characters.`;
				void this.stop();
			}
		}
		this.onOutput?.(text);
	}

	/** The command goes on when its log can't be written, as on a full disk. */
	private tried(write: () => void): void {
		try {
			write();
		} catch (error) {
			this.trouble ||= `Not all of its output could be kept: ${reason(error)}.`;
		}
	}

	/** Puts the output into its log from now on. */
	keep(): void {
		if (this.file !== null || this.trouble) return;
		this.end = this.start.slice(-SHOWN);
		this.tried(() => {
			mkdirSync(dirname(this.log), { recursive: true });
			this.file = openSync(this.log, "w");
			writeSync(this.file, this.start);
		});
	}

	/** All of it, or its start and end when that is too much. */
	text(): string {
		if (this.length <= KEPT && !this.end) return readable(this.start);
		if (this.length <= SHOWN) return readable(this.start.slice(0, this.length - this.end.length) + this.end);
		return readable(`${this.start.slice(0, SHOWN)}\n[… ${this.trouble || `all ${this.length.toLocaleString("en-US")} characters are in ${this.log}`} …]\n${this.end}`);
	}

	/** The last lines that came. */
	tail(most: number): string {
		return readable((this.end || this.start).slice(-most));
	}

	get started(): Started {
		return startedAs(this.child, this.shell, this.since, this.group);
	}

	/** Ends the shell and what it started; when it has ended itself, what it left running. */
	async stop(): Promise<void> {
		if (this.closed) return;
		this.stopped = true;
		await endShell(this.started, this.ended, this.over);
		if (!this.ended) this.child.kill("SIGKILL");
	}
}
