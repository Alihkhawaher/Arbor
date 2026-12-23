import { describe, expect, it, vi } from "vitest";
import { runSubprocessEvent } from "./subprocess-runner";

describe("runSubprocessEvent", () => {
	it("does not lose close events from children that exit while stdin is flushing", async () => {
		for (let iteration = 0; iteration < 20; iteration++) {
			const result = await runSubprocessEvent(
				{ payload: "x".repeat(64 * 1024) },
				{
					command: [process.execPath, "-e", "process.exit(0)"],
					timeoutMs: 2_000,
				},
			);
			expect(result?.exitCode).toBe(0);
		}
	});

	it("parses CRLF-delimited hook control output", async () => {
		const result = await runSubprocessEvent(
			{},
			{
				command: [
					process.execPath,
					"-e",
					`process.stdout.write('diagnostic\\r\\nHOOK_CONTROL\\t{"cancel":true}\\r\\n')`,
				],
				timeoutMs: 2_000,
			},
		);
		expect(result?.parsedJson).toEqual({ cancel: true });
	});

	it("times out a child across its entire lifecycle", async () => {
		const result = await runSubprocessEvent(
			{ payload: "x".repeat(64 * 1024) },
			{
				command: [process.execPath, "-e", "setInterval(() => {}, 1_000)"],
				timeoutMs: 50,
			},
		);
		expect(result?.timedOut).toBe(true);
	});

	it("settles after exit even when a spawned child keeps the stdio pipes open", async () => {
		// The hook exits immediately, but its detached-and-inheriting child
		// holds the stdout pipe open well past it — "close" alone would keep
		// the caller waiting on the grandchild.
		const script = [
			`const { spawn } = require("child_process");`,
			`const child = spawn(process.execPath, ["-e", "setTimeout(() => {}, 3_000)"], { stdio: ["ignore", "inherit", "ignore"], detached: true });`,
			`child.unref();`,
			`process.stdout.write('HOOK_CONTROL\\t{"cancel":false}\\n');`,
		].join("\n");
		const started = Date.now();
		const result = await runSubprocessEvent(
			{},
			{
				command: [process.execPath, "-e", script],
				timeoutMs: 10_000,
			},
		);
		expect(Date.now() - started).toBeLessThan(10_000);
		expect(result?.exitCode).toBe(0);
		expect(result?.parsedJson).toEqual({ cancel: false });
	}, 15_000);

	it("releases the stdio pipes once the exit fallback settles", async () => {
		// Same shape as above: the grandchild inherits the hook's stdout and
		// outlives it. Settling is not enough on its own — the pipe handles
		// the host still holds are what keep it alive (and keep collecting
		// output) until the grandchild goes away, so they have to be dropped
		// along with the result.
		const script = [
			`const { spawn } = require("child_process");`,
			`const child = spawn(process.execPath, ["-e", "setTimeout(() => {}, 3_000)"], { stdio: ["ignore", "inherit", "ignore"], detached: true });`,
			`child.unref();`,
		].join("\n");
		const pipesBefore = countActivePipes();
		await runSubprocessEvent(
			{},
			{
				command: [process.execPath, "-e", script],
				timeoutMs: 10_000,
			},
		);
		// Well under the grandchild's lifetime: pipes released by the fallback
		// disappear right away, pipes held open by the grandchild do not.
		await vi.waitFor(() => expect(countActivePipes()).toBe(pipesBefore), {
			timeout: 1_000,
		});
	}, 15_000);

	it("rejects when a detached hook fails to spawn", async () => {
		await expect(
			runSubprocessEvent(
				{},
				{
					command: [`${process.execPath}-missing-hook-binary`],
					detached: true,
				},
			),
		).rejects.toThrow(/Failed to execute hook command/);
	});
});

/** Pipes currently keeping this process's event loop alive. */
function countActivePipes(): number {
	return process
		.getActiveResourcesInfo()
		.filter((resource) => resource === "PipeWrap").length;
}
