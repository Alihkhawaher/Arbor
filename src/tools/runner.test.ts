import { expect, test } from "bun:test";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { ShellKind } from "../api";
import { madeUpHost, madeUpSession, tempFolder } from "../testing";
import { onWindows } from "./files";
import { openTools } from "./index";
import { isAlive } from "./processes";

const until = async (is: () => boolean) => {
	for (const start = Date.now(); !is() && Date.now() - start < 40_000; ) await new Promise((resolve) => setTimeout(resolve, 50));
	expect(is()).toBe(true);
};

/** The setting names the other one: a command runs in the shell that it was given. */
const other = (shell: ShellKind): ShellKind => (shell === "bash" ? "powershell" : "bash");

function made(shell: ShellKind) {
	const folder = tempFolder();
	const at = (name: string) => join(folder, name);
	writeFileSync(at("input.cjs"), "const { readFileSync, writeFileSync } = require('fs'); writeFileSync('got', readFileSync(0)); console.log('read');");
	writeFileSync(at("env.cjs"), "console.log(Object.keys(process.env).filter((name) => /^(?:ARBOR_|VSCODE_|RUN_LINE)/.test(name)).join(), process.env.ARBOR_SESSION);");
	writeFileSync(at("loud.cjs"), "for (let n = 0; n < 3000; n++) { console.log('o'.repeat(1000)); console.error('e'.repeat(1000)); }");
	writeFileSync(at("child.cjs"), "require('fs').writeFileSync(process.argv[2], String(process.pid)); setInterval(() => console.log('on'), 200);");
	const session = madeUpSession({ id: "one", folder });
	const host = madeUpHost({ list: [session], settings: { "commands.shell": other(shell), "skills.off": [], "checkpoints.on": false } });
	const { source, commands } = openTools({ data: host.data, files: tempFolder() });
	source.start?.(host);
	const run = (command: string, { input = "", seconds = 60, most = 100_000, signal = new AbortController().signal } = {}) =>
		commands.run(command, { shell, session, input, seconds, most, signal });
	const pid = (name: string) => (existsSync(at(name)) ? Number(readFileSync(at(name), "utf8")) : 0);
	return { host, at, run, pid, commands };
}

for (const shell of (onWindows ? ["powershell", "bash"] : ["bash"]) as ShellKind[]) {
	const isPower = shell === "powershell";

	/** Side by side: most of the time goes by with the starts of shells. */
	const cases: Record<string, () => Promise<void>> = {
		"the input comes whole, and the line as it is written": async () => {
			const { at, run } = made(shell);
			const input = `{"يوم": "世界 \\"$x\\" %PATH% \`", "n": 1}\r\n${"long يوم\n".repeat(200_000)}the end`;
			const { code, out, error, late } = await run(`echo 'يوم "a" $x \`b\` %PATH%'\nnode input.cjs\necho "it's 世界"`, { input });
			expect(out.replaceAll("\r", "")).toBe("يوم \"a\" $x `b` %PATH%\nread\nit's 世界\n");
			expect({ code, error, late }).toEqual({ code: 0, error: "", late: false });
			expect(readFileSync(at("got"), "utf8") === input).toBe(true);
		},

		"the setting says which shell is meant": async () => {
			const { host, commands } = made(shell);
			host.settings["commands.shell"] = shell;
			expect(await commands.shell()).toBe(shell);
		},

		"one that never reads its input": async () => {
			const { run } = made(shell);
			expect(await run("echo x", { input: "y".repeat(5_000_000) })).toMatchObject({ code: 0, late: false, error: "" });
		},

		"its environment is the tool's": async () => {
			process.env.ARBOR_KEY = process.env.VSCODE_PID = "x";
			expect((await made(shell).run("node env.cjs")).out.trim()).toBe("ARBOR_SESSION one");
		},

		"the exit code comes as it is": async () => {
			const { run } = made(shell);
			expect((await run("exit 2")).code).toBe(2);
			expect((await run("node -e 'console.error(7); process.exit(2)'"))).toMatchObject({ code: 2, error: "7\n" });
			expect((await run("echo 'open")).code).not.toBe(0);
		},

		"more than wanted is dropped, and nothing hangs": async () => {
			const { run } = made(shell);
			const { code, out, error } = await run("node loud.cjs", { most: 5_500 });
			expect([code, out.length, error.length]).toEqual([0, 5_500, 5_500]);
			expect([/^[o\n]+$/.test(out), /^[e\n]+$/.test(error)]).toEqual([true, true]);
		},

		"what it left running ends with it, whether it holds the output or not": async () => {
			const { run, pid, host } = made(shell);
			const { code, late } = await run(isPower
				? "Start-Process -NoNewWindow node child.cjs, a; Start-Process -WindowStyle Hidden node child.cjs, b; while (!(Test-Path a) -or !(Test-Path b)) { Start-Sleep -Milliseconds 100 }; exit 2"
				: "node child.cjs a & node child.cjs b >/dev/null 2>&1 & until [ -s a ] && [ -s b ]; do sleep 0.1; done; exit 2");
			expect({ code, late }).toEqual({ code: 2, late: false });
			expect([pid("a") > 0, pid("b") > 0]).toEqual([true, true]);
			await until(() => !isAlive(pid("a")) && !isAlive(pid("b")));
			// The session hears nothing of it, and no record of it stays.
			expect([host.jobs.length, host.sent.length, host.notes.length, existsSync(join(host.data, "commands"))]).toEqual([0, 0, 0, false]);
		},

		"its time is up": async () => {
			const { run, pid } = made(shell);
			const { code, late, out } = await run("echo first; node child.cjs a", { seconds: 6 });
			expect({ code, late }).toEqual({ code: null, late: true });
			expect(out).toContain("first");
			if (pid("a")) await until(() => !isAlive(pid("a")));
		},

		"its time is up, and what no longer belongs to its shell holds the output open": async () => {
			const { run, pid } = made(shell);
			const { code, late } = await run(isPower ? "cmd /c start /b node child.cjs a; Start-Sleep 100" : "(node child.cjs a &); sleep 100", { seconds: 8 });
			expect({ code, late }).toEqual({ code: null, late: true });
			// In PowerShell it isn't found any more.
			if (pid("a") && isAlive(pid("a"))) process.kill(pid("a"));
		},

		"the stop": async () => {
			const { run, pid } = made(shell);
			const stop = new AbortController();
			const running = run("node child.cjs a; echo last", { signal: stop.signal });
			await until(() => pid("a") > 0);
			stop.abort();
			const { code, late, out } = await running;
			expect({ code, late }).toEqual({ code: null, late: false });
			expect(out).not.toContain("last");
			await until(() => !isAlive(pid("a")));
			expect(await run("node child.cjs b", { signal: stop.signal })).toEqual({ code: null, late: false, out: "", error: "" });
			expect(pid("b")).toBe(0);
		},
	};
	test(`${shell}: the user's own commands`, async () => {
		await Promise.all(Object.entries(cases).map(([name, run]) =>
			run().catch((error) => Promise.reject(new Error(`${name}: ${error.message}`)))));
	}, 180_000);
}
