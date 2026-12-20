// Fork: continue triggers. A command still running at its timeout can be left running instead of killed, and the
// host hears when a detached command ends (ShellExecutorOptions.detachOnTimeout and onDetachedExit).
import { readFile, rm } from "node:fs/promises";
import { dirname } from "node:path";
import type { AgentToolContext } from "@cline/shared";
import { describe, expect, it } from "vitest";
import {
	createShellExecutor,
	type DetachedCommandExit,
	type DetachedCommandStart,
} from "./bash";
import { RunCommandExecutionController } from "./run-command-execution-controller";

const ctx: AgentToolContext = {
	agentId: "agent-1",
	conversationId: "conv-1",
	iteration: 1,
	sessionId: "session-wake",
	toolCallId: "call-wake",
};

const probe = (pid: number) => ({
	status: "found" as const,
	token: `test-process-${pid}`,
});

// prints, waits, prints again, then exits with code 3
const slowCommand = {
	command: process.execPath,
	args: [
		"-e",
		"console.log('started'); setTimeout(() => { console.log('finished'); process.exit(3) }, 1500)",
	],
};

function exitPromise() {
	let resolve: (exit: DetachedCommandExit) => void = () => {};
	const promise = new Promise<DetachedCommandExit>((done) => {
		resolve = done;
	});
	return {
		promise,
		onDetachedExit: (exit: DetachedCommandExit) => resolve(exit),
	};
}

describe("createShellExecutor detachOnTimeout and onDetachedExit", () => {
	it("leaves a command running at its timeout, and reports its end once", async () => {
		const exits: DetachedCommandExit[] = [];
		const starts: DetachedCommandStart[] = [];
		const ended = exitPromise();
		const shell = createShellExecutor({
			timeoutMs: 1_000,
			detachOnTimeout: true,
			executionController: new RunCommandExecutionController(),
			detachedLogRetentionMs: 60_000,
			processStartTokenProbe: probe,
			onDetached: (start) => starts.push(start),
			onDetachedExit: (exit) => {
				exits.push(exit);
				ended.onDetachedExit(exit);
			},
		});
		const result = await shell(slowCommand, process.cwd(), ctx);
		// Fork: the host hears at once that it was left running, with its log.
		expect(starts).toHaveLength(1);
		expect(starts[0]).toMatchObject({
			sessionId: "session-wake",
			toolCallId: "call-wake",
			reason: "timeout",
		});
		expect(result).toContain(starts[0]?.logPath);
		expect(result).toContain(
			"[Command is still running after 1 seconds, so it was left running.",
		);
		expect(result).toContain(
			"this session gets a message with its exit code and log",
		);
		expect(result).toContain("started");
		const exit = await ended.promise;
		try {
			expect(exit).toMatchObject({
				sessionId: "session-wake",
				toolCallId: "call-wake",
				exitCode: 3,
				signal: null,
				reason: "timeout",
			});
			expect(exit.command).toContain("finished");
			expect(exit.endedAtMs).toBeGreaterThanOrEqual(exit.detachedAtMs);
			const log = await readFile(exit.logPath, "utf8");
			expect(log).toContain("finished");
			expect(log).toContain("[Command exited with code 3]");
			await new Promise((resolve) => setTimeout(resolve, 300));
			expect(exits).toHaveLength(1);
		} finally {
			await rm(dirname(exit.logPath), { recursive: true, force: true });
		}
	});

	it("still kills at the timeout when the command can't be detached", async () => {
		let reported = false;
		const shell = createShellExecutor({
			timeoutMs: 500,
			detachOnTimeout: true,
			// no executionController: nothing can keep track of it
			processStartTokenProbe: probe,
			onDetachedExit: () => {
				reported = true;
			},
		});
		await expect(shell(slowCommand, process.cwd(), ctx)).rejects.toThrow(
			"Command timed out after 500ms",
		);
		expect(reported).toBe(false);
	});

	it("still kills at the timeout without detachOnTimeout", async () => {
		const shell = createShellExecutor({
			timeoutMs: 500,
			executionController: new RunCommandExecutionController(),
			processStartTokenProbe: probe,
		});
		await expect(shell(slowCommand, process.cwd(), ctx)).rejects.toThrow(
			"Command timed out after 500ms",
		);
	});

	it("reports a command the user detached, with reason user", async () => {
		const controller = new RunCommandExecutionController();
		const ended = exitPromise();
		let ready: () => void = () => {};
		const detachable = new Promise<void>((done) => {
			ready = done;
		});
		const shell = createShellExecutor({
			timeoutMs: 10_000,
			executionController: controller,
			detachedLogRetentionMs: 60_000,
			processStartTokenProbe: probe,
			onDetachedExit: ended.onDetachedExit,
		});
		const running = shell(slowCommand, process.cwd(), {
			...ctx,
			emitUpdate: (update) => {
				if ((update as { detachable?: boolean }).detachable === true) ready();
			},
		});
		await detachable;
		expect(controller.proceedWhileRunning("session-wake", "call-wake")).toBe(1);
		const result = await running;
		expect(result).toContain(
			"[Command is still running. Output will continue in",
		);
		const exit = await ended.promise;
		try {
			expect(exit).toMatchObject({ exitCode: 3, reason: "user" });
		} finally {
			await rm(dirname(exit.logPath), { recursive: true, force: true });
		}
	});
});
