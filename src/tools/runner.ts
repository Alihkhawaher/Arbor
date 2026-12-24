/** Runs the user's own commands, their hooks: each gets a text on its input, and ends with all it started. */

import { constants } from "node:os";
import type { CommandRunner } from "../api";
import { endAll, endShell, ofBash } from "./processes";
import { listen, openShell, startedAs } from "./run";
import { LINE, NONE_LEFT, shellFor, type ShellProgram } from "./shells";

/** How long the last of its output may take after its end. Longer: something that it left running holds it open. */
const LAST = 200;
const wait = (time: number) => new Promise<void>((resolve) => setTimeout(resolve, time));

export const runnerWith = (shellNow: () => ShellProgram): CommandRunner => ({
	shell: async () => shellNow().kind,
	async run(command, { shell: kind, session, input, seconds, most, signal }) {
		const shell = shellFor(kind);
		if (shell.kind !== kind) throw new Error(`there is no ${kind === "bash" ? "Bash" : "PowerShell"} on this computer`);
		if (signal.aborted) return { code: null, late: false, out: "", error: "" };
		const since = Date.now();
		const child = await openShell(shell, shell.withInput, session, { [LINE]: command });
		let [out, error, tail, group, late] = ["", "", "", 0, false];
		listen(child, shell, (text, isError) => {
			if (!isError) out += text.slice(0, most - out.length);
			else {
				error += text.slice(0, most + NONE_LEFT.length - error.length);
				tail = (tail + text).slice(-2 * NONE_LEFT.length);
			}
		}, (number) => {
			group = number;
		});
		child.stdin?.end(input);
		const over = new Promise<void>((resolve) => child.once("close", () => resolve()));
		const started = () => startedAs(child, shell, since, group);
		let stopping: Promise<void> | null = null;
		const stop = () => {
			stopping ??= endShell(started(), 0, over).then(() => void child.kill("SIGKILL"));
		};
		const timer = setTimeout(() => {
			late = true;
			stop();
		}, seconds * 1_000);
		signal.addEventListener("abort", stop, { once: true });
		if (signal.aborted) stop();
		const code = await new Promise<number>((resolve) =>
			child.once("exit", (code, by) => resolve(code ?? 128 + (by ? constants.signals[by] : 0))));
		const ended = Date.now();
		clearTimeout(timer);
		signal.removeEventListener("abort", stop);
		if (stopping) await stopping;
		else {
			await Promise.race([over, wait(LAST)]);
			const bash = started();
			if (bash.bash) await endAll(await ofBash(bash));
			else if (!tail.includes(NONE_LEFT)) await endShell(bash, ended);
		}
		await Promise.race([over, wait(LAST)]);
		child.stdout?.destroy();
		child.stderr?.destroy();
		return { code: stopping ? null : code, late, out, error: error.replace(NONE_LEFT, "").slice(0, most) };
	},
});
