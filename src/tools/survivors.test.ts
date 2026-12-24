import { afterAll, expect, test } from "bun:test";
import { spawn } from "node:child_process";
import { existsSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { madeUpHost, madeUpSession, tempFolder } from "../testing";
import { Changes } from "./changes";
import { Commands } from "./commands";
import { onWindows, slashes } from "./files";
import { isAlive } from "./processes";
import type { Written } from "./survivors";

const copies = { without: async (_: unknown, paths: string[]) => paths.map(() => null), now: async () => "" };
const all: number[] = [];
afterAll(() => {
	for (const pid of all) if (isAlive(pid)) process.kill(pid, "SIGKILL");
});
const until = async (is: () => boolean) => {
	for (const start = Date.now(); !is() && Date.now() - start < 40_000; ) await new Promise((resolve) => setTimeout(resolve, 50));
	expect(is()).toBe(true);
};

/** An Arbor of its own, which runs a command that waits for a file, and is killed. */
async function killed(shell: string, isLeft: boolean) {
	const [data, folder] = [tempFolder(), tempFolder()];
	const at = (name: string) => join(folder, name);
	writeFileSync(at("wait.mjs"), `import { existsSync, writeFileSync } from "node:fs";
console.log("first"); writeFileSync("pid", String(process.pid)); setInterval(() => existsSync("go") && process.exit(), 50);`);
	const from = (name: string) => JSON.stringify(slashes(join(import.meta.dirname, name)));
	writeFileSync(at("arbor.ts"), `import { Commands } from ${from("commands.ts")};
import { Changes } from ${from("changes.ts")};
import { shellFor } from ${from("shells.ts")};
import { madeUpContext, madeUpHost } from ${from("../testing/index.ts")};
const host = madeUpHost({ data: ${JSON.stringify(data)}, settings: { "commands.shell": "${shell}", "commands.timeout": 60 } });
const tool = new Commands({ without: async (_, paths) => paths.map(() => null), now: async () => "" }, new Changes(${JSON.stringify(join(data, "kept"))})).tool(shellFor("${shell}"), 60);
await tool.run({ command: "node wait.mjs; echo last", run_in_background: ${isLeft} }, madeUpContext({ folder: ${JSON.stringify(folder)} }, host));`);
	const arbor = spawn(process.execPath, [at("arbor.ts")], { cwd: folder, stdio: "ignore", env: { ...process.env, TMP: folder, TEMP: folder, TMPDIR: folder } });
	all.push(arbor.pid as number);
	const logs = join(data, "commands", "one");
	const file = () => join(logs, readdirSync(logs).find((name) => name.endsWith(".json")) as string);
	const written = () => JSON.parse(readFileSync(file(), "utf8")) as Written;
	await until(() => existsSync(at("pid")) && readFileSync(at("pid"), "utf8") !== "");
	const pid = Number(readFileSync(at("pid"), "utf8"));
	all.push(pid);
	const began = Date.now();
	await until(() => existsSync(logs) && readdirSync(logs).some((name) => name.endsWith(".json")) && written().seen > began
		&& written().isLeft === isLeft);
	const commands = new Commands(copies, new Changes(tempFolder()));
	const host = madeUpHost({ data, list: [madeUpSession({ id: "one", folder })] });
	// As long as that Arbor lives, the command is its own.
	await commands.findSurvivors(host);
	expect([host.jobs.length, host.notes.length, host.sent.length]).toEqual([0, 0, 0]);
	arbor.kill("SIGKILL");
	await until(() => !isAlive(arbor.pid as number));
	return { commands, host, pid, file, written, go: () => writeFileSync(at("go"), ""), logs };
}

for (const shell of onWindows ? ["powershell", "bash"] : ["bash"]) {
	test(`${shell}: a command that outlived its Arbor`, async () => {
		const [left, waited, gone, other] = await Promise.all([killed(shell, true), killed(shell, false), killed(shell, true), killed(shell, true)]);
		// It still runs: the user sees it, and can stop it.
		expect(isAlive(left.pid)).toBe(true);
		await left.commands.findSurvivors(left.host);
		expect(left.host.notes.join()).toContain("still runs");
		const [{ job, stop }] = left.host.jobs;
		expect(readFileSync(job.log as string, "utf8")).toContain("first");
		stop();
		await until(() => !isAlive(left.pid) && left.host.sent.length > 0);
		expect(left.host.sent[0].message.text).toContain("was stopped by the user");
		expect([left.host.jobs.length, readdirSync(left.logs).some((name) => name.endsWith(".json"))]).toEqual([0, false]);

		// One that the session waited for ends by itself: only the user is told.
		await waited.commands.findSurvivors(waited.host);
		expect(waited.host.jobs).toHaveLength(1);
		waited.go();
		await until(() => waited.host.notes.length === 2);
		expect(waited.host.notes[1]).toContain("is over");
		expect([waited.host.sent.length, waited.host.jobs.length]).toEqual([0, 0]);

		gone.go();
		await until(() => !isAlive(gone.pid));
		await gone.commands.findSurvivors(gone.host);
		expect(gone.host.sent[0].message.text).toContain("has ended");
		await gone.commands.findSurvivors(gone.host);
		expect(gone.host.sent).toHaveLength(1);

		// The same numbers with another start are another program's: it is left alone.
		const then = other.written();
		writeFileSync(other.file(), JSON.stringify({ ...then, since: then.since - 60_000, seen: then.since - 30_000 }));
		await other.commands.findSurvivors(other.host);
		expect(other.host.jobs).toHaveLength(0);
		await other.commands.end();
		expect(isAlive(other.pid)).toBe(true);
		other.go();
		await until(() => !isAlive(other.pid));
	}, 180_000);
}
