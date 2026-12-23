/** The processes in which connectors run. */

import { type ChildProcess, spawn } from "node:child_process";
import { createHash } from "node:crypto";
import { existsSync } from "node:fs";
import { join } from "node:path";
import { endTree, type Fields, hider, plainEnvironment, say, writeWhole } from "../util";
import runner from "./runner.mjs" with { type: "text" };

const START = 5000; // To start and load, on top of the action's own time.
const OUTPUT = 100_000;

export type Outcome = { type: "result"; value: unknown } | { type: "refused"; text: string } | { type: "error"; text: string };

export interface Job {
	request: { op: "describe" | "run"; file: string; action?: string; args?: Fields; connector?: string; data?: string };
	folder: string; time: number; signal: AbortSignal;
	log(text: string): void;
	/** Gives or keeps a secret; the time stands still meanwhile, as the user may be asked. */
	secret?(op: "get" | "set", name: string, value: string | undefined): Promise<string>;
}

/** Where what the connectors need is kept, and the program that runs them: this one itself. In VS Code that is Electron, which is Node when it is told so. */
export interface Home { data: string; node: string }

function start(node: string, args: string[], cwd: string, ipc: boolean): ChildProcess {
	return spawn(node, args, {
		cwd, env: { ...plainEnvironment(), ELECTRON_RUN_AS_NODE: "1", NODE_NO_WARNINGS: "1" }, windowsHide: true, detached: process.platform !== "win32",
		stdio: ["ignore", "pipe", "pipe", ...(ipc ? ["ipc" as const] : [])],
	});
}

function runnerFile(data: string): string {
	const file = join(data, `runner-${createHash("sha256").update(runner).digest("hex").slice(0, 12)}.mjs`);
	if (!existsSync(file)) writeWhole(file, runner);
	return file;
}

export function runJob({ data, node }: Home, { request, folder, time, signal, log, secret }: Job): Promise<Outcome> {
	const given: string[] = [];
	const clean = (text: string) => hider(given)(text);
	const cleaned = (value: unknown): unknown => JSON.parse(JSON.stringify(value ?? null), (_name, one) => {
		if (typeof one !== "string" && typeof one !== "number") return one;
		const left = clean(String(one));
		return left === String(one) ? one : left;
	});
	return new Promise((done) => {
		if (signal.aborted) return done({ type: "error", text: "Stopped." });
		const child = start(node, [runnerFile(data)], folder, true);
		let errors = "";
		let timer: NodeJS.Timeout;
		const end = (outcome: Outcome) => {
			clearTimeout(timer);
			signal.removeEventListener("abort", stop);
			if (child.exitCode === null) endTree(child.pid);
			done(outcome.type === "result" ? { type: "result", value: cleaned(outcome.value) } : { ...outcome, text: clean(outcome.text) });
		};
		const wait = (time: number) => {
			clearTimeout(timer);
			timer = setTimeout(() => end({ type: "error", text: `It wasn't done after ${Math.round(time / 1000)} seconds and was stopped.` }), time);
		};
		const stop = () => end({ type: "error", text: "Stopped." });
		signal.addEventListener("abort", stop, { once: true });
		wait(time + START);
		child.stderr?.setEncoding("utf8").on("data", (text) => (errors = (errors + text).slice(-4000)));
		child.stdout?.setEncoding("utf8").on("data", (text) => log(clean(text)));
		child.on("message", async (message: Fields) => {
			if (message.type === "ready") return void child.send(request);
			if (message.type === "log") return log(clean(`${message.text}\n`));
			if (message.type !== "secret") return end(message as unknown as Outcome);
			clearTimeout(timer);
			const reply = await (secret?.(message.op as "get", String(message.name), message.value as string) ?? Promise.reject(new Error("There are no secrets here.")))
				.then((value) => {
					given.push(value);
					return { value };
				}, (error) => ({ error: say(error) }));
			if (!child.connected) return;
			wait(time);
			child.send({ id: message.id, ...reply });
		});
		child.on("error", (error) => end({ type: "error", text: `It can't be started: ${error.message}` }));
		// By "close" every message of the process has been read.
		child.on("close", (code) => end({ type: "error", text: `It ended without an answer (exit code ${code}).\n${errors.trim()}`.trim() }));
	});
}

/** Runs the tests of a connector, by Node's own runner. */
export function runTests({ node }: Home, files: string[], folder: string, time: number, signal: AbortSignal): Promise<{ passed: boolean; output: string }> {
	return new Promise((done) => {
		const child = start(node, ["--test", ...files], folder, false);
		let output = "";
		let over = "";
		const stop = (why: string) => {
			over = why;
			endTree(child.pid);
		};
		const onStop = () => stop("Stopped.");
		const timer = setTimeout(() => stop(`The tests weren't done after ${time / 1000} seconds and were stopped.`), time);
		signal.addEventListener("abort", onStop, { once: true });
		for (const stream of [child.stdout, child.stderr]) stream?.setEncoding("utf8").on("data", (text) => (output = (output + text).slice(-OUTPUT)));
		child.on("error", (error) => (over = error.message));
		child.on("close", (code) => {
			clearTimeout(timer);
			signal.removeEventListener("abort", onStop);
			done({ passed: code === 0 && !over, output: `${output}\n${over}`.trim() });
		});
	});
}
