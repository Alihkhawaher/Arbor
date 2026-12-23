/** A server that is a program on this computer: a line of JSON each way for every message. */

import { type ChildProcess, spawn } from "node:child_process";
import { statSync } from "node:fs";
import { homedir } from "node:os";
import { delimiter, extname, isAbsolute, join, resolve } from "node:path";
import { endTree, type Fields, plainEnvironment, sleep } from "../util";
import type { Ends, Message, Wire } from "./client";

export interface Program { command: string; args: string[]; env: Record<string, string>; cwd: string }

const LONGEST = 64_000_000; // A line without an end would fill the memory.

/** Windows finds only `.exe` files by itself; `npx`, `uvx` and the like are often scripts (`npx.cmd`). */
export function findProgram(command: string, env: Record<string, string>, folder: string): string {
	const known = Object.entries(env).find(([name]) => name.toLowerCase() === "path")?.[1] ?? "";
	const kinds = (process.env.PATHEXT ?? ".COM;.EXE;.BAT;.CMD").split(";").filter(Boolean);
	const names = extname(command) && kinds.some((kind) => kind.toLowerCase() === extname(command).toLowerCase()) ? [command]
		: kinds.map((kind) => command + kind);
	const folders = isAbsolute(command) ? [""] : /[\\/]/.test(command) ? [folder] : known.split(delimiter).filter(Boolean);
	for (const at of folders) {
		for (const name of names) {
			const file = at ? resolve(join(at, name)) : name;
			if (statSync(file, { throwIfNoEntry: false })?.isFile()) return file;
		}
	}
	return command;
}

/**
 * An argument as Windows' shell gives it on unchanged to the program behind a `.cmd` file: quoted for the program, and marked twice
 * for the shell, which reads it here and again where the script passes it on.
 */
export function forShell(arg: string): string {
	const quoted = `"${arg.replace(/(\\*)"/g, "$1$1\\\"").replace(/(\\*)$/, "$1$1")}"`;
	const mark = (text: string) => text.replace(/[()\][%!^"`<>&|;, *?]/g, "^$&");
	return mark(mark(quoted));
}

function begin({ command, args, env, cwd }: Program): ChildProcess {
	const whole = { ...plainEnvironment(), ...env };
	const options = { cwd: cwd || homedir(), env: whole, windowsHide: true, detached: process.platform !== "win32" };
	if (process.platform !== "win32") return spawn(command, args, options);
	const file = findProgram(command, whole, options.cwd);
	if (!/\.(cmd|bat)$/i.test(file)) return spawn(file, args, options);
	const line = [file.replace(/[()\][%!^"`<>&|;, *?]/g, "^$&"), ...args.map(forShell)].join(" ");
	return spawn(process.env.ComSpec ?? "cmd.exe", ["/d", "/s", "/c", `"${line}"`], { ...options, windowsVerbatimArguments: true });
}

/** Starts it. `log` gets what it says besides the protocol. */
export function openProgram(program: Program, ends: Ends, log: (text: string) => void): Wire {
	const child = begin(program);
	let begun: string[] = [];
	let size = 0;
	let gone = ""; // Why, once it is.
	const over = (why: string) => {
		gone ||= why;
		ends.closed(why);
	};
	child.on("error", (error: NodeJS.ErrnoException) => {
		over(error.code === "ENOENT"
			? `"${program.command}" isn't there${program.cwd ? `, or the folder ${program.cwd} isn't` : ""}. Is it installed?`
			: `"${program.command}" can't be started: ${error.message}`);
	});
	child.on("close", (code, signal) => over(`The server ended by itself (${signal ?? `exit code ${code}`}).`));
	child.stdin?.on("error", () => {});
	child.stderr?.setEncoding("utf8").on("data", log);
	child.stdout?.setEncoding("utf8").on("data", (text: string) => {
		const lines = text.split("\n");
		begun.push(lines[0]);
		size += lines[0].length;
		if (size > LONGEST) return endTree(child.pid);
		if (lines.length === 1) return;
		lines[0] = begun.join("");
		begun = [lines.pop() ?? ""];
		size = begun[0].length;
		for (const line of lines) {
			if (!line.trim()) continue;
			let message: unknown;
			try {
				message = JSON.parse(line);
			} catch {
				log(`${line}\n`); // Some print a greeting there.
				continue;
			}
			for (const one of Array.isArray(message) ? message : [message]) ends.message(one as Message & Fields);
		}
	});
	return {
		answers: false,
		send: (message) => new Promise((done, fail) => {
			if (gone) return fail(new Error(gone));
			// A program that couldn't be started says why a moment later.
			if (!child.stdin?.writable)
				return void sleep(500).then(() => fail(new Error(gone || "The server doesn't listen any more.")));
			child.stdin.write(
				`${JSON.stringify(message)}\n`,
				(error) => (error ? fail(new Error("The server doesn't listen any more.")) : done()),
			);
		}),
		async close() {
			if (gone) return;
			child.stdin?.end(); // By the protocol that is the sign to end.
			for (let turn = 0; turn < 20 && !gone; turn++) await sleep(50);
			if (!gone) endTree(child.pid);
		},
	};
}
