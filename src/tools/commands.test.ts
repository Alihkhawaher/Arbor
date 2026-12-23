import { afterAll, expect, test } from "bun:test";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { madeUpContext, madeUpHost, type MadeUpContext } from "../testing";
import { Commands } from "./commands";
import { onWindows } from "./files";
import { shellFor } from "./shells";

const commands = new Commands({ without: async (_, paths) => paths.map(() => null), now: async () => "" });
afterAll(() => commands.end());

const isAlive = (pid: number) => {
	try {
		return process.kill(pid, 0);
	} catch {
		return false;
	}
};
const sleep = (time: number) => new Promise((resolve) => setTimeout(resolve, time));
const until = async (is: () => boolean, seconds = 10) => {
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

		"one that takes long is left running, and wakes the session": async () => {
			const context = contextFor(shell, 1);
			const { ok, text } = await run(context, `echo first; ${wait(4)}; echo last; exit 2`);
			expect(ok).toBe(true);
			expect(text).toContain("first");
			expect(text).toContain("left running");
			expect(context.host.jobs.length).toBe(1);
			expect(await until(() => context.host.sent.length > 0, 20)).toBe(true);
			expect(context.host.jobs.length).toBe(0);
			const [{ message, from }] = context.host.sent;
			expect(from).toEqual({ by: "itself" });
			expect(message.text).toContain("exit code 2");
			expect(message.text).toContain("first\nlast");
		},

		"one that is to be left running, the user's stop, and a session that is gone": async () => {
			const context = contextFor(shell);
			context.foreign = true;
			await run(context, wait(60), { run_in_background: true });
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
	}, 60_000);
}

test("what changed since it was looked at isn't run", async () => {
	const context = contextFor(onWindows ? "powershell" : "bash");
	const tool = commands.tool(shellFor("auto"), 60);
	const command = "git push https://example.com/a.git";
	expect(tool.run({ command }, context)).rejects.toThrow("Nothing was run");
	expect(tool.check({}, context)).rejects.toThrow("command");
});
