/** The system's processes: which belong to a command, since when they run, and an end for them. */

import { onWindows } from "./files";
import { runProgram } from "./git";

export const SYSTEM = `${process.env.SystemRoot ?? "C:\\Windows"}\\System32`;
const SLACK = 1_000; // Some systems tell a start by the second.

/** `group`: its number on Linux and macOS. `time`: when it began. */
export interface Process { pid: number; parent: number; group: number; time: number }

/** A shell that was started for a command. */
export interface Started {
	pid: number;
	since: number;
	bash: string | null; // The folder of Git Bash's programs, when that is the shell.
	group: number; // Git Bash's own number for it, and so for all it started.
}

export function isAlive(pid: number): boolean {
	try {
		return process.kill(pid, 0);
	} catch {
		return false;
	}
}

/** All there are. Fails when the system doesn't say. */
export async function processes(): Promise<Process[]> {
	const query = "Get-CimInstance Win32_Process -Property ProcessId, ParentProcessId, CreationDate | Where-Object CreationDate | ForEach-Object { '{0} {1} 0 {2}' -f $_.ProcessId, $_.ParentProcessId, ([DateTimeOffset]$_.CreationDate).ToUnixTimeMilliseconds() }";
	const answer = onWindows
		? await runProgram(`${SYSTEM}\\WindowsPowerShell\\v1.0\\powershell.exe`, ["-NoProfile", "-NonInteractive", "-Command", query], SYSTEM,
			{ seconds: 30 })
		: await runProgram("/bin/ps", ["-A", "-o", "pid=,ppid=,pgid=,lstart="], "/", { seconds: 30, env: { LC_ALL: "C" } });
	if (!answer.ok) throw new Error(`The system doesn't say what runs: ${answer.error}`);
	return answer.out.toString().split("\n").filter((line) => line.trim()).map((line) => {
		const [pid, parent, group, ...time] = line.trim().split(/\s+/);
		return { pid: Number(pid), parent: Number(parent), group: Number(group), time: onWindows ? Number(time[0]) : Date.parse(time.join(" ")) };
	});
}

/** Git Bash starts a program in a way that Windows forgets whose child it is; it knows itself. */
export async function ofBash({ bash, group }: Started): Promise<number[]> {
	if (!bash || !group) return [];
	const answer = await runProgram(`${bash}\\ps.exe`, ["-a"], bash, { seconds: 5 }).catch(() => null);
	// PID, PPID, PGID, WINPID.
	const rows = (answer?.out.toString() ?? "").split("\n").map((line) => line.replace(/^\D+/, "").split(/\s+/).map(Number));
	return rows.filter((row) => row[2] === group).map((row) => row[3]);
}

/**
 * The shell and what it started, of all these. `until`: the shell surely ran until then. Later its number may have become another
 * program's, so what began later doesn't count.
 */
export async function partsOf(started: Started, until: number, all: Process[]): Promise<Process[]> {
	const own = new Set(await ofBash(started));
	return all.filter(({ pid, parent, group, time }) => time >= started.since - SLACK && time <= until
		&& (onWindows ? pid === started.pid || parent === started.pid || own.has(pid) : group === started.pid));
}

/** On Windows, with all that these started. False: one of them wasn't there any more, and what it had started may be. */
export async function endAll(pids: number[]): Promise<boolean> {
	if (!pids.length) return true;
	const answer = await runProgram(`${SYSTEM}\\taskkill.exe`, ["/T", "/F", ...pids.flatMap((pid) => ["/PID", String(pid)])], SYSTEM,
		{ seconds: 15 }).catch(() => null);
	return answer?.ok ?? false;
}

/** Ends a shell and what it started. `ended`: when it ended itself, else 0. `over`: elsewhere than on Windows it gets a second for its end. */
export async function endShell(started: Started, ended: number, over?: Promise<void>): Promise<void> {
	if (onWindows) {
		if (!ended && await endAll([started.pid, ...(await ofBash(started))])) return;
		const all = await processes().catch(() => []);
		await endAll((await partsOf(started, ended || Date.now(), all)).map(({ pid }) => pid));
		return;
	}
	try {
		if (over) {
			process.kill(-started.pid, "SIGTERM");
			await Promise.race([over, new Promise((resolve) => setTimeout(resolve, 1_000))]);
		}
		process.kill(-started.pid, "SIGKILL");
	} catch {} // It has ended.
}
