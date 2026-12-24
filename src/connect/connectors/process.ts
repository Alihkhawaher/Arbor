/** The processes in which connectors run. */

import { type ChildProcess, spawn } from "node:child_process";
import { join } from "node:path";
import { clip, endTree, type Fields, hideIn, hider, isFields, pieceHider, plainEnvironment, say, textOf } from "../util";

const START = 5000; // To start and load, on top of the action's own time.
const OUTPUT = 100_000;
// Of one line of a log, and of what an error or a refusal says. Cut only after secrets are out: half of one is no longer found.
const LONGEST = 4000;

export type Outcome = { type: "result"; value: unknown } | { type: "refused"; text: string } | { type: "error"; text: string };

export interface Job {
	request: { op: "describe" | "run"; file: string; action?: string; args?: Fields; connector?: string; data?: string };
	folder: string; time: number; signal: AbortSignal;
	log(text: string): void;
	/** Gives or keeps a secret; the time stands still meanwhile, as the user may be asked. */
	secret?(op: "get" | "set", name: string, value: string | undefined): Promise<string>;
}

export interface Home {
	folder: string; // The connectors: the model writes there.
	data: string; // What is kept of them, and what they keep.
	files: string; // What comes with this part.
	node: string; // The program that runs them: this one itself. In VS Code that is Electron, which is Node when it is told so.
}

function start(node: string, args: string[], cwd: string, ipc: boolean): ChildProcess {
	return spawn(node, args, {
		cwd, env: { ...plainEnvironment(), ELECTRON_RUN_AS_NODE: "1", NODE_NO_WARNINGS: "1" }, windowsHide: true,
		detached: process.platform !== "win32",
		stdio: ["ignore", "pipe", "pipe", ...(ipc ? ["ipc" as const] : [])],
	});
}

export function runJob({ files, node }: Home, { request, folder, time, signal, log, secret }: Job): Promise<Outcome> {
	const given: string[] = [];
	const clean = (text: string) => hider(given)(text);
	const pieces = pieceHider(() => given);
	let show = (text: string) => void (text && log(text)); // Until the end only.
	return new Promise((done) => {
		if (signal.aborted) return done({ type: "error", text: "Stopped." });
		const child = start(node, [join(files, "runner.mjs")], folder, true);
		let errors = "";
		let timer: NodeJS.Timeout;
		const end = (outcome: Outcome) => {
			clearTimeout(timer);
			signal.removeEventListener("abort", stop);
			show(pieces(null));
			show = () => {};
			if (child.exitCode === null) endTree(child.pid);
			done(outcome.type === "result" ? { type: "result", value: hideIn(outcome.value ?? null, clean) } : {
				...outcome, text: clip(clean(outcome.text), LONGEST),
			});
		};
		const wait = (time: number) => {
			clearTimeout(timer);
			timer = setTimeout(
				() => end({ type: "error", text: `It wasn't done after ${Math.round(time / 1000)} seconds and was stopped.` }),
				time,
			);
		};
		const stop = () => end({ type: "error", text: "Stopped." });
		signal.addEventListener("abort", stop, { once: true });
		wait(time + START);
		child.stderr?.setEncoding("utf8").on("data", (text) => (errors = (errors + text).slice(-OUTPUT)));
		child.stdout?.setEncoding("utf8").on("data", (text) => show(pieces(text)));
		/** The connector's own code can send anything as well. */
		const take = async (message: Fields) => {
			const { type, text, value } = message;
			if (type === "ready") return void child.send(request);
			if (type === "log") return show(`${clip(clean(textOf(text)), LONGEST)}\n`);
			if (type === "result") return end({ type, value });
			if ((type === "refused" || type === "error") && textOf(text)) return end({ type, text: textOf(text) });
			if (type !== "secret")
				return end({ type: "error", text: "Its code sent a message that is no answer. An action returns its result." });
			clearTimeout(timer);
			const reply = await (
				secret?.(
					message.op as "get", String(message.name), message.value as string,
				) ?? Promise.reject(new Error("There are no secrets here."))
			)
				.then((value) => {
					given.push(value);
					return { value };
				}, (error) => ({ error: say(error) }));
			if (!child.connected) return;
			wait(time);
			child.send({ id: message.id, ...reply });
		};
		child.on("message", (message) => {
			take(isFields(message) ? message : {}).catch((error) => end({ type: "error", text: say(error) }));
		});
		child.on("error", (error) => end({ type: "error", text: `It can't be started: ${error.message}` }));
		// By "close" every message of the process has been read.
		child.on(
			"close",
			(code) => end({
				type: "error",
				text: `It ended without an answer (exit code ${code}).\n${clean(errors).trim().slice(-LONGEST / 2)}`.trim(),
			}),
		);
	});
}

/** Runs the tests of a connector, by Node's own runner. */
export function runTests(
	{ node }: Home, files: string[], folder: string, time: number, signal: AbortSignal,
): Promise<{ passed: boolean; output: string }> {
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
		for (const stream of [child.stdout, child.stderr])
			stream?.setEncoding("utf8").on("data", (text) => (output = (output + text).slice(-OUTPUT)));
		child.on("error", (error) => (over = error.message));
		child.on("close", (code) => {
			clearTimeout(timer);
			signal.removeEventListener("abort", onStop);
			done({ passed: code === 0 && !over, output: `${output}\n${over}`.trim() });
		});
	});
}
