import { afterAll, expect, test } from "bun:test";
import { existsSync, readFileSync, statSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { madeUpContext, madeUpHost, tempFolder, type MadeUpContext } from "../testing";
import { Changes } from "./changes";
import { Commands } from "./commands";
import { onWindows } from "./files";
import { readable, Run } from "./run";
import { shellFor } from "./shells";

const commands = new Commands({ without: async (_, paths) => paths.map(() => null), now: async () => "" }, new Changes(tempFolder()));
afterAll(() => commands.end());
Run.lingers = 5_000; // A busy computer may keep a child waiting longer than half a second.

const isAlive = (pid: number) => {
	try {
		return process.kill(pid, 0);
	} catch {
		return false;
	}
};
const sleep = (time: number) => new Promise((resolve) => setTimeout(resolve, time));
const until = async (is: () => boolean, seconds = 40) => {
	for (const start = Date.now(); !is() && Date.now() - start < seconds * 1000; ) await sleep(50);
	return is();
};

function contextFor(shell: string, timeout = 60): MadeUpContext {
	return madeUpContext({}, madeUpHost({ settings: { "commands.shell": shell, "commands.timeout": timeout } }));
}
async function run(context: MadeUpContext, command: string, more = {}) {
	const tool = commands.tool(shellFor(String(context.host.settings["commands.shell"])), 60);
	await tool.check({ command, ...more }, context);
	return tool.run({ command, ...more }, context);
}

for (const shell of onWindows ? ["powershell", "bash"] : ["bash"]) {
	const isPower = shellFor(shell).kind === "powershell";
	const wait = (seconds: number) => (isPower ? `Start-Sleep ${seconds}` : `sleep ${seconds}`);

	/** Side by side, as most of the time goes by waiting. */
	const cases: Record<string, () => Promise<void>> = {
		"its output, its end and its errors": async () => {
			const context = contextFor(shell);
			expect(await run(context, "echo 'Grüße, 世界 🌳 \"$x\" %PATH%'")).toEqual({ ok: true, text: "Grüße, 世界 🌳 \"$x\" %PATH%" });
			expect(context.shown).toContain("世界");
			process.env.ARBOR_KEY = process.env.VSCODE_PID = "x";
			const names = "['ARBOR_SESSION', 'ARBOR_KEY', 'VSCODE_PID'].map((name) => process.env[name])";
			writeFileSync(join(context.session.folder, "env.mjs"), `console.log(${names}.join())`);
			expect((await run(context, "node env.mjs")).text).toBe("one,,");
			expect(await run(context, "node -e 'process.exit(3)'")).toEqual({ ok: false, text: "[Exit code 3.]" });
			expect((await run(context, "node -e 'console.error(7)'")).text).toBe("7");
			expect((await run(context, isPower ? "(Get-Location).Path" : "node -p 'process.cwd()'")).text).toBe(context.session.folder);
			expect((await run(context, "cat no-such-file")).ok).toBe(false);
			expect((await run(context, "no-such-program")).text).toContain("no-such-program");
			expect(await run(context, "echo 1\necho 2\n")).toEqual({ ok: true, text: "1\n2" });
			expect((await run(context, "echo 'open")).ok).toBe(false);
		},

		"a program that waits for input gets none": async () => {
			const { text } = await run(contextFor(shell),
				"node -e 'process.stdin.on(\"data\", () => {}).on(\"end\", () => console.log(\"end\"))'");
			expect(text).toContain("end");
		},

		"a long output goes to a file": async () => {
			const context = contextFor(shell);
			const { text } = await run(context, "node -e 'for (let i = 0; i < 300000; i++) console.log(\"line \" + i)'");
			expect(text.startsWith("line 0\n")).toBe(true);
			expect(text.endsWith("line 299999")).toBe(true);
			expect(text.length).toBeLessThan(50_000);
			const [log] = /\S+\.log/.exec(text) as RegExpExecArray;
			expect(readFileSync(log, "utf8")).toContain("line 150000");
		},

		"a stop ends all that it started": async () => {
			const context = contextFor(shell);
			writeFileSync(join(context.session.folder, "child.js"),
				"require('fs').writeFileSync('pid', String(process.pid)); setInterval(() => {}, 1000)");
			const file = join(context.session.folder, "pid");
			const running = run(context, isPower ? "cmd /c node child.js" : "(node child.js; echo x) & wait");
			expect(await until(() => existsSync(file) && readFileSync(file, "utf8") !== "")).toBe(true);
			const pid = Number(readFileSync(file, "utf8"));
			expect(isAlive(pid)).toBe(true);
			context.stop();
			expect((await running).text).toContain("The user stopped it");
			expect(await until(() => !isAlive(pid))).toBe(true);
		},

		"a stop when the shell has ended, and what it left goes on": async () => {
			const context = contextFor(shell);
			writeFileSync(join(context.session.folder, "child.js"),
				"require('fs').writeFileSync('pid', String(process.pid)); setInterval(() => console.log('on'), 50)");
			const file = join(context.session.folder, "pid");
			const running = run(context, isPower
				? "Start-Process -NoNewWindow node child.js; while (!(Test-Path pid)) { Start-Sleep -Milliseconds 50 }"
				: "node child.js & until [ -s pid ]; do sleep 0.05; done");
			expect(await until(() => existsSync(file) && readFileSync(file, "utf8") !== "")).toBe(true);
			const pid = Number(readFileSync(file, "utf8"));
			await sleep(1_000);
			expect(isAlive(pid)).toBe(true);
			context.stop();
			expect((await running).text).toContain("The user stopped it");
			expect(await until(() => !isAlive(pid))).toBe(true);
		},

		"one that takes long is left running, and wakes the session": async () => {
			// It goes on until the test has seen its first line, however long the shell takes to start.
			const context = contextFor(shell, 1);
			const go = join(context.session.folder, "go");
			writeFileSync(join(context.session.folder, "wait.mjs"),
				"import { existsSync } from 'node:fs'; setInterval(() => existsSync('go') && process.exit(), 50);");
			const { ok, text } = await run(context, "echo first; node wait.mjs; echo last; exit 2");
			expect(ok).toBe(true);
			expect(text).toContain("left running");
			expect(context.host.jobs.length).toBe(1);
			expect(await until(() => readFileSync(context.host.jobs[0].job.log as string, "utf8").includes("first"))).toBe(true);
			expect(context.host.sent.length).toBe(0);
			writeFileSync(go, "");
			expect(await until(() => context.host.sent.length > 0)).toBe(true);
			expect(context.host.jobs.length).toBe(0);
			const [{ message, from }] = context.host.sent;
			expect(from).toEqual({ by: "itself" });
			expect(message.text).toContain("exit code 2");
			expect(message.text).toContain("first\nlast");
		},

		"one that is to be left running, the user's stop, and a session that is gone": async () => {
			const context = contextFor(shell);
			context.foreign = true;
			expect((await run(context, wait(60), { run_in_background: true })).left).toBe(true);
			// One that only says so isn't.
			expect((await run(context, "echo 'It is left running'")).left).toBeUndefined();
			// What the line itself puts in the background still runs, too, and its output is open.
			if (shell === "bash") {
				expect((await run(context, "sleep 8 &")).left).toBe(true);
				expect((await run(context, "sleep 0.1 & wait")).left).toBeUndefined();
			}
			context.host.jobs[0].stop();
			expect(await until(() => context.host.sent.length > 0)).toBe(true);
			expect(context.host.sent[0].from.by).toBe("elsewhere");
			context.session = { ...context.session, id: "gone" };
			await run(context, wait(60), { run_in_background: true });
			await commands.end("gone");
			expect(await until(() => context.host.jobs.length === 0)).toBe(true);
			expect(context.host.sent.length).toBe(1);
		},
	};
	test(shell, async () => {
		await Promise.all(Object.entries(cases).map(([name, run]) =>
			run().catch((error) => Promise.reject(new Error(`${name}: ${error.message}`)))));
	}, 120_000);
}

test("too much output, and a log that can't be written", async () => {
	const context = contextFor("auto");
	const { most } = Run;
	Run.most = 3_000_000;
	writeFileSync(join(context.session.folder, "a.mjs"), "setInterval(() => console.log('x'.repeat(100_000)), 1);");
	const { ok, text } = await run(context, "node a.mjs");
	Run.most = most;
	expect(ok).toBe(false);
	expect(text).toContain("It was stopped, as its output is longer than 3,000,000 characters");
	const other = contextFor("auto");
	writeFileSync(join(other.host.data, "commands"), "a file where the logs' folder should be");
	writeFileSync(join(other.session.folder, "a.mjs"), "for (let i = 0; i < 300_000; i++) console.log('line ' + i);");
	const second = await run(other, "node a.mjs");
	expect(second.ok).toBe(true);
	expect(second.text).toContain("Not all of its output could be kept");
	expect(second.text.endsWith("line 299999")).toBe(true);
	expect(statSync(join(other.host.data, "commands")).isFile()).toBe(true);
}, 60_000);

test("the output as it is read", () => {
	const cases: [string, string][] = [["a\r\nb\r\r\nc", "a\nb\nc"], ["10%\r20%\r100%\ndone\r", "100%\ndone"], ["\r\n\r", "\n"],
		["\x1b[31mred\x1b[0m \x1b]0;title\x07x\0", "red x"], ["a\rb\r\n", "b\n"]];
	for (const [text, wanted] of cases) expect(readable(text), JSON.stringify(text)).toBe(wanted);
	const start = process.cpuUsage().user;
	for (const part of ["x", "\r", "\r\n", "\x1b[", "\x1b[1", "\x1b]", "a\r", " "]) readable(part.repeat(1_000_000 / part.length));
	expect(process.cpuUsage().user - start).toBeLessThan(5_000_000); // Of the processor: others may run beside it.
});

test("what changed since it was looked at isn't run", async () => {
	const context = contextFor(onWindows ? "powershell" : "bash");
	const tool = commands.tool(shellFor("auto"), 60);
	const command = "git push https://example.com/a.git";
	expect(tool.run({ command }, context)).rejects.toThrow("Nothing was run");
	expect(tool.check({}, context)).rejects.toThrow("command");
});
