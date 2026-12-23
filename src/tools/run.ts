/** Runs a command in its shell: without a window, its output as it comes, and with an end for all it started. */

import { spawn, type ChildProcess } from "node:child_process";
import { closeSync, mkdirSync, openSync, writeSync } from "node:fs";
import { dirname } from "node:path";
import type { SessionInfo } from "../api";
import { reason } from "./args";
import { onWindows } from "./files";
import { runProgram, settingsOfGit } from "./git";
import type { ShellProgram } from "./shells";

/** Programs that would wait for somebody at a keyboard, or color what a model reads. */
const QUIET: Record<string, string> = {
	NO_COLOR: "1", FORCE_COLOR: "0", TERM: "dumb", PAGER: "cat", GIT_PAGER: "cat", GH_PAGER: "cat", GIT_TERMINAL_PROMPT: "0",
		GCM_INTERACTIVE: "never",
	GIT_EDITOR: "true", GH_PROMPT_DISABLED: "1", PYTHONIOENCODING: "utf-8", PYTHONUNBUFFERED: "1", DEBIAN_FRONTEND: "noninteractive",
};
/** What the program around Arbor has set for itself, and what is Arbor's own. */
const OTHERS = /^(?:ARBOR_|ELECTRON_|VSCODE_|CHROME_CRASHPAD|GIT_(?:DIR|WORK_TREE|INDEX_FILE|PREFIX|ASKPASS|EXEC_PATH)$|NODE_OPTIONS$|NODE_CHANNEL)/;

const SYSTEM = `${process.env.SystemRoot ?? "C:\\Windows"}\\System32`;
const KEPT = 1_000_000; // Characters in memory. What is longer goes to the log.
const SHOWN = 20_000; // Of the start and of the end, when it is longer.
/** A program that something left running holds its output open, and it is over all the same. */
const LINGERS = 500;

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

export class Run {
	/** So many characters nobody reads, and they would fill the disk: the command is stopped. */
	static most = 500_000_000;
	/** What went wrong with its output, as a sentence. */
	trouble = "";
	code: number | null = null; // Of its end; null as well when it was stopped.
	stopped = false;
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
	private readonly began = Date.now();
	private ended = 0; // When the shell itself did.
	private readonly child: ChildProcess;

	/** Fails when the shell can't be started. By `ARBOR_SESSION` an Arbor that the command starts knows that no user did. */
	static async begin(shell: ShellProgram, command: string, { id, folder }: SessionInfo, log: string, onlyReads: boolean): Promise<Run> {
		const env: Record<string, string | undefined> = { ...process.env };
		for (const name of Object.keys(env)) if (OTHERS.test(name)
			|| (onWindows && name.toUpperCase() === "PATH" && shell.env.PATH)) delete env[name];
		// What only reads starts no program that a repository names.
		const git = onlyReads ? settingsOfGit([["safe.bareRepository", "explicit"], ["core.fsmonitor", "false"]]) : {};
		const child = spawn(shell.path, shell.args,
			{ cwd: folder, env: { ...env, ...QUIET, ...shell.env, ...git, ARBOR_SESSION: id }, windowsHide: true, detached: !onWindows, stdio: "pipe" });
		await new Promise<void>((resolve, reject) => {
			child.once("spawn", resolve);
			child.once("error", (error) => reject(new Error(`${shell.name} couldn't be started: ${error.message}`)));
		});
		return new Run(child, command, log, shell);
	}

	private constructor(child: ChildProcess, command: string, readonly log: string, private readonly shell: ShellProgram) {
		this.child = child;
		this.pid = child.pid as number;
		let ended = (): void => {};
		this.over = new Promise((resolve) => {
			ended = resolve;
		});
		child.on("error", () => {}); // After its start: a signal that didn't reach it.
		child.stdin?.on("error", () => {});
		child.stdin?.end(command);
		const finish = () => {
			if (this.file !== null) this.tried(() => closeSync(this.file as number));
			this.file = null;
			this.closed = true;
			ended();
		};
		let last = 0;
		for (const stream of [child.stdout, child.stderr]) {
			const decoder = new TextDecoder();
			let first = onWindows && shell.kind === "bash" && stream === child.stdout ? "" : null;
			stream?.on("data", (bytes: Buffer) => {
				last = Date.now();
				let text = decoder.decode(bytes, { stream: true });
				if (first !== null) {
					first += text;
					if (!first.includes("\n")) return;
					this.group = Number.parseInt(first, 10);
					text = first.slice(first.indexOf("\n") + 1);
					first = null;
				}
				this.take(text);
			});
			stream?.on("end", () => this.take(decoder.decode()));
		}
		child.on("close", finish);
		child.on("exit", (code) => {
			this.ended = Date.now();
			this.code = this.stopped ? null : code;
			const look = () => (Date.now() - last >= LINGERS ? finish() : void setTimeout(look, LINGERS / 2));
			setTimeout(look, LINGERS);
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

	/** Ends the shell and what it started; when it has ended itself, what it left running. */
	async stop(): Promise<void> {
		if (this.closed) return;
		this.stopped = true;
		if (onWindows) {
			const own = this.ended ? [] : [this.pid];
			const all = [...own, ...(this.shell.kind === "bash" ? await this.ofBash() : this.ended ? await this.leftOver() : [])];
			if (all.length) await runProgram(`${SYSTEM}\\taskkill.exe`, ["/T", "/F", ...all.flatMap((pid) => ["/PID", String(pid)])], SYSTEM,
				{ seconds: 15 }).catch(() => null);
		} else {
			try {
				process.kill(-this.pid, "SIGTERM");
				await Promise.race([this.over, new Promise((resolve) => setTimeout(resolve, 1_000))]);
				process.kill(-this.pid, "SIGKILL");
			} catch {} // It has ended.
		}
		if (!this.ended) this.child.kill("SIGKILL");
	}

	/** What PowerShell started on Windows. Its number may be another program's by now, so only what began in its time counts. */
	private async leftOver(): Promise<number[]> {
		const query = `Get-CimInstance Win32_Process -Filter 'ParentProcessId=${this.pid}' -Property ProcessId, CreationDate |
			ForEach-Object { '{0} {1}' -f $_.ProcessId, ([DateTimeOffset]$_.CreationDate).ToUnixTimeMilliseconds() }`.replace(/\s+/g, " ");
		const answer = await runProgram(`${SYSTEM}\\WindowsPowerShell\\v1.0\\powershell.exe`, ["-NoProfile", "-NonInteractive", "-Command", query],
			SYSTEM, { seconds: 15 }).catch(() => null);
		const rows = (answer?.out.toString() ?? "").split("\n").map((line) => line.trim().split(" ").map(Number));
		return rows.filter(([pid, time]) => pid && time >= this.began - 1_000 && time <= this.ended).map(([pid]) => pid);
	}

	/** Git Bash starts a program in a way that Windows forgets whose child it is; it knows itself. */
	private async ofBash(): Promise<number[]> {
		const answer = await runProgram(this.shell.path.replace(/bash\.exe$/, "ps.exe"), ["-a"], dirname(this.shell.path),
			{ seconds: 5, env: this.shell.env }).catch(() => null);
		// PID, PPID, PGID, WINPID.
		const rows = (answer?.out.toString() ?? "").split("\n").map((line) => line.replace(/^\D+/, "").split(/\s+/).map(Number));
		return rows.filter((row) => this.group && row[2] === this.group && row[3] !== this.pid).map((row) => row[3]);
	}
}
