/** A server that is a program on this computer: a line of JSON each way for every message. */

import { type ChildProcess, spawn } from "node:child_process";
import { homedir } from "node:os";
import { endTree, findProgram, isFields, ofWindows, plainEnvironment, sleep } from "../util";
import type { Ends, Message, Wire } from "./client";

export interface Program { command: string; args: string[]; env: Record<string, string>; cwd: string }

const LONGEST = 64_000_000; // A line without an end would fill the memory.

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
	if (!file) throw Object.assign(new Error(`${command} isn't there`), { code: "ENOENT" });
	// The same for the programs that a script calls: `npx.cmd` starts a bare "node".
	whole.NoDefaultCurrentDirectoryInExePath = "1";
	if (!/\.(cmd|bat)$/i.test(file)) return spawn(file, args, options);
	const line = [file.replace(/[()\][%!^"`<>&|;, *?]/g, "^$&"), ...args.map(forShell)].join(" ");
	return spawn(process.env.ComSpec || ofWindows("cmd.exe"), ["/d", "/s", "/c", `"${line}"`], {
		...options, windowsVerbatimArguments: true,
	});
}

/** Starts it. `log` gets whole lines that aren't of the protocol, `errors` its error output in pieces, and null at the end. */
export function openProgram(
	program: Program, ends: Ends, log: (line: string) => void, errors: (piece: string | null) => void,
): Wire {
	const missing = `"${program.command}" isn't `
		+ `there${program.cwd ? `, or the folder ${program.cwd} isn't` : ""}. Is it installed?`;
	let child: ChildProcess;
	try {
		child = begin(program);
	} catch (error) {
		throw (error as NodeJS.ErrnoException).code === "ENOENT" ? new Error(missing) : error;
	}
	let begun: string[] = [];
	let size = 0;
	let gone = ""; // Why, once it is.
	const over = (why: string) => {
		gone ||= why;
		ends.closed(why);
	};
	child.on("error", (error: NodeJS.ErrnoException) => {
		over(error.code === "ENOENT" ? missing : `"${program.command}" can't be started: ${error.message}`);
	});
	child.on("close", (code, signal) => over(`The server ended by itself (${signal ?? `exit code ${code}`}).`));
	for (const stream of [child.stdin, child.stdout, child.stderr]) stream?.on("error", () => {});
	child.stderr?.setEncoding("utf8").on("data", errors).on("end", () => errors(null));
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
			for (const one of Array.isArray(message) ? message : [message]) if (isFields(one)) ends.message(one as Message);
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
