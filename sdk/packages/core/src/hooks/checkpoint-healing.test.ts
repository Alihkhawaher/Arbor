// Fork: checkpoints that recover from files git can't take in, and say so when they can't. Made-up repositories.
import { execFile as execFileCallback } from "node:child_process";
import {
	mkdir,
	mkdtemp,
	readFile,
	rm,
	stat,
	writeFile,
} from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { promisify } from "node:util";
import type { AgentMessage } from "@cline/shared";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
	applyCheckpointToWorktree,
	beginWorktreeRestoreTransaction,
	findCheckpointForRun,
	readSessionCheckpointHistory,
} from "../session/checkpoint-restore";
import {
	type CheckpointProblem,
	createCheckpointHooks,
} from "./checkpoint-hooks";

const execFile = promisify(execFileCallback);

async function git(cwd: string, ...args: string[]): Promise<string> {
	const { stdout } = await execFile("git", ["-C", cwd, ...args], {
		windowsHide: true,
	});
	return stdout.trim();
}

const user = (text: string): AgentMessage => ({
	id: text,
	role: "user",
	content: [{ type: "text", text }],
	createdAt: 1,
});

describe("checkpoint healing", () => {
	let cwd: string;
	let dataDir: string;
	let metadata: Record<string, unknown>;
	let problems: CheckpointProblem[];
	let turn: (run: number) => Promise<void>;

	const write = (name: string, text: string) =>
		writeFile(join(cwd, name), text, "utf8");
	const read = (name: string) => readFile(join(cwd, name), "utf8");
	const exists = (name: string) =>
		stat(join(cwd, name)).then(
			() => true,
			() => false,
		);
	const entryFor = (run: number) =>
		findCheckpointForRun(readSessionCheckpointHistory({ metadata }), run);

	async function restore(run: number): Promise<void> {
		const entry = entryFor(run);
		if (!entry) {
			throw new Error(`no checkpoint for run ${run}`);
		}
		const transaction = await beginWorktreeRestoreTransaction(cwd, entry);
		await applyCheckpointToWorktree(cwd, entry);
		await transaction.commit();
	}

	function start(maxFileBytes?: number): void {
		problems = [];
		const hooks = createCheckpointHooks({
			cwd,
			sessionId: "session-1",
			maxFileBytes,
			readSessionMetadata: async () => metadata,
			writeSessionMetadata: (next) => {
				metadata = next;
			},
			onProblem: (problem) => problems.push(problem),
		});
		turn = async (run) => {
			const messages = Array.from({ length: run }, (_, i) =>
				user(`request ${i + 1}`),
			);
			const snapshot = {
				agentId: "agent_1",
				conversationId: "conv_1",
				runId: `run_${run}`,
				status: "running" as const,
				iteration: 1,
				messages,
				pendingToolCalls: [],
				usage: {
					inputTokens: 0,
					outputTokens: 0,
					cacheReadTokens: 0,
					cacheWriteTokens: 0,
				},
			};
			await hooks.beforeRun?.({
				snapshot: {
					...snapshot,
					iteration: 0,
					messages: messages.slice(0, -1),
				},
			});
			await hooks.beforeModel?.({
				snapshot,
				request: { messages: [], tools: [] },
			});
		};
	}

	beforeEach(async () => {
		cwd = await mkdtemp(join(tmpdir(), "checkpoint-healing-"));
		dataDir = await mkdtemp(join(tmpdir(), "checkpoint-healing-data-"));
		vi.stubEnv("CLINE_DATA_DIR", dataDir);
		metadata = {};
		await git(cwd, "init");
		await git(cwd, "config", "user.name", "Test");
		await git(cwd, "config", "user.email", "test@example.com");
		await git(cwd, "config", "core.autocrlf", "false");
		await write("tracked.txt", "committed");
		await git(cwd, "add", ".");
		await git(cwd, "commit", "-m", "initial");
		start();
	});

	afterEach(async () => {
		vi.unstubAllEnvs();
		for (const dir of [cwd, dataDir]) {
			await rm(dir, { recursive: true, force: true, maxRetries: 3 });
		}
	});

	it("leaves a large new file out, says so once, and a restore doesn't touch it", async () => {
		start(1_000);
		await write("tracked.txt", "my edit");
		await write("notes.txt", "my notes");
		await write("recording [1].bin", "x".repeat(5_000));

		await turn(1);
		expect(problems).toHaveLength(1);
		expect(problems[0]).toMatchObject({ kind: "large_files" });
		expect(problems[0].message).toContain("recording [1].bin");

		await write("tracked.txt", "the agent's edit");
		await write("notes.txt", "the agent's notes");
		await write("made-by-agent.txt", "new");
		await turn(2);
		expect(problems).toHaveLength(1);

		await restore(1);
		expect(await read("tracked.txt")).toBe("my edit");
		expect(await read("notes.txt")).toBe("my notes");
		expect(await exists("made-by-agent.txt")).toBe(false);
		expect(await read("recording [1].bin")).toHaveLength(5_000);
	});

	it("takes the other files when git can't take one, and a restore keeps that one", async () => {
		// Git refuses a nested repository without a commit, on every system.
		await mkdir(join(cwd, "unfinished"));
		await git(join(cwd, "unfinished"), "init");
		await writeFile(join(cwd, "unfinished", "inner.txt"), "inner", "utf8");
		await write("tracked.txt", "my edit");
		await write("notes.txt", "my notes");

		await turn(1);
		expect(problems).toMatchObject([{ kind: "unreadable_files" }]);
		expect(problems[0].message).toContain("unfinished");

		await write("tracked.txt", "the agent's edit");
		await write("notes.txt", "the agent's notes");
		await restore(1);
		expect(await read("tracked.txt")).toBe("my edit");
		expect(await read("notes.txt")).toBe("my notes");
		expect(await read(join("unfinished", "inner.txt"))).toBe("inner");
	});

	it("never offers a checkpoint that would lose edits: a turn that failed has none", async () => {
		await turn(1);
		expect(entryFor(1)).toBeDefined();

		await write("tracked.txt", "my edit");
		// A damaged repository: git can't snapshot anything.
		await rm(join(cwd, ".git", "objects"), {
			recursive: true,
			force: true,
		});
		await turn(2);

		expect(entryFor(1)).toBeDefined();
		expect(entryFor(2)).toBeUndefined();
		expect(problems).toMatchObject([{ kind: "no_checkpoint" }]);
		expect(await read("tracked.txt")).toBe("my edit");
	});

	it("makes a checkpoint again once the cause is gone, also when nothing changed since the last good one", async () => {
		await turn(1);
		const head = join(cwd, ".git", "HEAD");
		const saved = await readFile(head, "utf8");
		await writeFile(head, "ref: refs/heads/no-such-branch\n", "utf8");
		await turn(2);
		expect(entryFor(2)).toBeUndefined();

		await writeFile(head, saved, "utf8");
		await turn(3);
		expect(entryFor(3)).toMatchObject({ runCount: 3 });
		expect(entryFor(1)).toMatchObject({ runCount: 1 });
	});

	it("says what to do when the repository has no commit yet", async () => {
		await rm(join(cwd, ".git"), { recursive: true, force: true });
		await git(cwd, "init");
		await turn(1);
		await turn(2);
		expect(problems).toMatchObject([{ kind: "no_checkpoint" }]);
		expect(problems[0].message).toContain("first commit");
	});

	it("covers new files when git has no name and e-mail set", async () => {
		await git(cwd, "config", "--unset", "user.name");
		await git(cwd, "config", "--unset", "user.email");
		await git(cwd, "config", "user.useConfigOnly", "true");
		vi.stubEnv("GIT_CONFIG_GLOBAL", join(dataDir, "none"));
		vi.stubEnv("GIT_CONFIG_NOSYSTEM", "1");
		await write("notes.txt", "my notes");
		await turn(1);
		expect(problems).toEqual([]);
		const entry = entryFor(1);
		expect(await git(cwd, "show", `${entry?.ref}^3:notes.txt`)).toBe(
			"my notes",
		);
	});

	it("a restore in a subfolder keeps new files elsewhere in the repository", async () => {
		const top = cwd;
		await mkdir(join(top, "app"));
		await write(join("app", "main.txt"), "committed");
		await git(top, "add", ".");
		await git(top, "commit", "-m", "app");
		await write("outside.txt", "mine");
		await mkdir(join(top, "other"));
		await write(join("other", "also.txt"), "mine too");
		await write(join("app", "main.txt"), "my edit");
		cwd = join(top, "app");
		try {
			start();
			await turn(1);
			await write("main.txt", "the agent's edit");
			await write("made-by-agent.txt", "new");
			await restore(1);
			expect(await read("main.txt")).toBe("my edit");
			expect(await exists("made-by-agent.txt")).toBe(false);
		} finally {
			cwd = top;
		}
		expect(await read("outside.txt")).toBe("mine");
		expect(await read(join("other", "also.txt"))).toBe("mine too");
	});

	it("puts everything back when a restore fails halfway, also what was left out", async () => {
		start(1_000);
		await write("big.bin", "x".repeat(5_000));
		await turn(1);
		await write("tracked.txt", "later edit");
		await write("later.txt", "later file");
		const transaction = await beginWorktreeRestoreTransaction(cwd, entryFor(1));
		expect(await read("big.bin")).toHaveLength(5_000);
		await transaction.rollback();
		expect(await read("tracked.txt")).toBe("later edit");
		expect(await read("later.txt")).toBe("later file");
		expect(await read("big.bin")).toHaveLength(5_000);
	});

	it("is quiet when all is well", async () => {
		await write("tracked.txt", "my edit");
		await write("notes.txt", "my notes");
		await turn(1);
		expect(problems).toEqual([]);
	});
});
