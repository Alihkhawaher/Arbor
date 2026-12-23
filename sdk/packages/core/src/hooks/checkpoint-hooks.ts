import { execFile as execFileCallback, spawn } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdir, readdir, rm, stat, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { promisify } from "node:util";
import type { AgentHooks, BasicLogger, ITelemetryService } from "@cline/shared";
import { resolveClineDataDir } from "@cline/shared/storage";
import { countUserRunMessages } from "../session/user-run-messages";
import {
	type CheckpointLeftOut,
	type CheckpointProblem,
	DEFAULT_MAX_CHECKPOINT_FILE_BYTES,
	describeLeftOut,
	describeNewFilesMissing,
	describeNoCheckpoint,
	errorText,
	splitBySize,
	tooManyLeftOut,
	withoutSlash,
} from "./checkpoint-healing";

export type { CheckpointLeftOut, CheckpointProblem };

const execFile = promisify(execFileCallback);
const CHECKPOINT_STASH_MESSAGE_PREFIX = "cline checkpoint session=";
const LS_FILES_MAX_BUFFER = 1024 * 1024 * 64;
/**
 * Scratch dirs whose mtime is older than this are reaped opportunistically.
 * Each snapshot rewrites the index (and so touches the dir), so any live
 * session refreshes its dir every turn; only sessions idle for this long —
 * typically ones never explicitly deleted — are affected.
 */
const SCRATCH_DIR_MAX_AGE_MS = 14 * 24 * 60 * 60 * 1000;

export function isCheckpointStashMessage(message: string): boolean {
	return message.includes(CHECKPOINT_STASH_MESSAGE_PREFIX);
}

function checkpointScratchBaseDir(): string {
	return join(resolveClineDataDir(), "checkpoint-scratch");
}

/**
 * Per-session scratch directory holding the persistent `GIT_INDEX_FILE` used
 * to snapshot untracked files. Persisting the index across turns lets git's
 * stat cache skip re-reading (and re-hashing) untracked files that have not
 * changed since the previous checkpoint — without it, every turn re-hashes
 * every untracked byte in the workspace.
 *
 * Lives under the user's Cline data dir (never the world-shared OS tmpdir:
 * the index and pathspec files enumerate workspace paths) and is keyed by a
 * hash of cwd + session id: hashing avoids sanitization collisions between
 * distinct ids, and folding in cwd keeps a session restored against a
 * different workspace from inheriting a foreign index. Removed by
 * `deleteCheckpointRefs` and by the age-based reaper.
 */
export function checkpointScratchDir(cwd: string, sessionId: string): string {
	const key = createHash("sha256")
		.update(`${cwd}\0${sessionId}`)
		.digest("hex")
		.slice(0, 32);
	return join(checkpointScratchBaseDir(), key);
}

/**
 * Best-effort reaper for scratch dirs of sessions that were never explicitly
 * deleted. Everything under the base dir is ours, so age is the only
 * criterion. Errors (missing base dir, races with concurrent sessions) are
 * ignored — the next hook instance tries again.
 */
async function pruneStaleScratchDirs(): Promise<void> {
	try {
		const base = checkpointScratchBaseDir();
		const cutoff = Date.now() - SCRATCH_DIR_MAX_AGE_MS;
		const entries = await readdir(base, { withFileTypes: true });
		await Promise.all(
			entries.map(async (entry) => {
				if (!entry.isDirectory()) return;
				const dir = join(base, entry.name);
				try {
					if ((await stat(dir)).mtimeMs < cutoff) {
						await rm(dir, { recursive: true, force: true });
					}
				} catch {
					// Raced with another process — ignore.
				}
			}),
		);
	} catch {
		// Base dir missing or unreadable — nothing to prune.
	}
}

export interface CheckpointEntry {
	ref: string;
	createdAt: number;
	runCount: number;
	kind?: "stash" | "commit";
	/** Arbor: new files that aren't in it, which a restore leaves alone. */
	leftOut?: CheckpointLeftOut;
	/** Arbor: no checkpoint could be made for this run (`ref` is empty). */
	failed?: true;
}

export interface CheckpointMetadata {
	latest: CheckpointEntry;
	history: CheckpointEntry[];
}

type CreateCheckpointHooksOptions = {
	cwd: string;
	sessionId: string;
	logger?: BasicLogger;
	readSessionMetadata: () => Promise<Record<string, unknown> | undefined>;
	writeSessionMetadata: (
		metadata: Record<string, unknown>,
	) => Promise<void> | void;
	/**
	 * Optional custom checkpoint implementation. When provided, the built-in
	 * git stash/ref logic is skipped entirely and this function is called
	 * instead. Return `undefined` to skip writing a checkpoint for that run.
	 */
	createCheckpoint?: (context: {
		cwd: string;
		sessionId: string;
		runCount: number;
	}) => Promise<CheckpointEntry | undefined> | CheckpointEntry | undefined;
	/**
	 * Emits one `checkpoint.snapshot` event per built-in snapshot attempt so
	 * snapshot cost and degradations (HEAD fallbacks, skipped turns) are
	 * observable in the field, not only in local logs. Properties carry
	 * outcome and duration — never file paths or contents.
	 */
	telemetry?: Pick<ITelemetryService, "capture">;
	/** Arbor: something the user should know about their checkpoints; not repeated while it stays the same. */
	onProblem?: (problem: CheckpointProblem) => void;
	/** Arbor: new files larger than this are left out. */
	maxFileBytes?: number;
};

function warn(logger: BasicLogger | undefined, message: string): void {
	logger?.log(message, { severity: "warn" });
}

function readCheckpointMetadata(
	metadata: Record<string, unknown> | undefined,
): CheckpointMetadata | undefined {
	const candidate = metadata?.checkpoint;
	if (!candidate || typeof candidate !== "object" || Array.isArray(candidate)) {
		return undefined;
	}
	const record = candidate as Partial<CheckpointMetadata>;
	if (!record.latest || !Array.isArray(record.history)) {
		return undefined;
	}
	const latest = record.latest as Partial<CheckpointEntry>;
	const history = record.history.filter(
		(entry): entry is CheckpointEntry =>
			!!entry &&
			typeof entry === "object" &&
			typeof (entry as Partial<CheckpointEntry>).ref === "string" &&
			typeof (entry as Partial<CheckpointEntry>).createdAt === "number" &&
			typeof (entry as Partial<CheckpointEntry>).runCount === "number",
	);
	if (
		typeof latest.ref !== "string" ||
		typeof latest.createdAt !== "number" ||
		typeof latest.runCount !== "number"
	) {
		return undefined;
	}
	return {
		latest: latest as CheckpointEntry,
		history,
	};
}

/**
 * Arbor: git warns about the line endings of every changed file, which with many files overflowed the output limit
 * and failed the snapshot.
 */
const QUIET_GIT_CONFIG = ["-c", "core.safecrlf=false"];
/** Arbor: `commit-tree` fails without a name and e-mail; a checkpoint is private to this repository. */
const CHECKPOINT_IDENTITY = [
	"-c",
	"user.name=checkpoint",
	"-c",
	"user.email=checkpoint@localhost",
];

async function runGit(
	cwd: string,
	args: string[],
): Promise<{ stdout: string; stderr: string }> {
	const result = await execFile(
		"git",
		["-C", cwd, ...QUIET_GIT_CONFIG, ...args],
		{ windowsHide: true, maxBuffer: LS_FILES_MAX_BUFFER },
	);
	return {
		stdout: result.stdout.trim(),
		stderr: result.stderr.trim(),
	};
}

/**
 * Config pinned for every command that touches the scratch index. A persistent
 * index inherits whatever the repo's config makes git write into it, and some
 * settings break cross-turn change detection: `core.ignorestat=true` marks
 * added entries assume-unchanged, so later turns never stat them again and a
 * modified file keeps its first-turn content in every subsequent snapshot. The
 * throwaway per-turn index of the original implementation was immune to this
 * by construction. `core.splitIndex` would additionally scatter shared-index
 * files for our private index into the user's `.git`.
 */
const SCRATCH_INDEX_GIT_CONFIG = [
	...QUIET_GIT_CONFIG,
	"-c",
	"core.ignorestat=false",
	"-c",
	"core.splitIndex=false",
];

async function runGitWithIndex(
	cwd: string,
	indexFile: string,
	args: string[],
): Promise<string> {
	const result = await execFile(
		"git",
		["-C", cwd, ...SCRATCH_INDEX_GIT_CONFIG, ...args],
		{
			windowsHide: true,
			maxBuffer: LS_FILES_MAX_BUFFER,
			env: { ...process.env, GIT_INDEX_FILE: indexFile },
		},
	);
	return result.stdout.trim();
}

/** Like `runGitWithIndex`, but feeds `input` to the child's stdin. */
function runGitWithIndexStdin(
	cwd: string,
	indexFile: string,
	args: string[],
	input: string,
): Promise<void> {
	return new Promise((resolve, reject) => {
		const child = spawn(
			"git",
			["-C", cwd, ...SCRATCH_INDEX_GIT_CONFIG, ...args],
			{
				windowsHide: true,
				env: { ...process.env, GIT_INDEX_FILE: indexFile },
				stdio: ["pipe", "ignore", "pipe"],
			},
		);
		let stderr = "";
		child.stderr.on("data", (chunk) => {
			stderr += chunk;
		});
		child.on("error", reject);
		child.on("close", (code) => {
			if (code === 0) {
				resolve();
			} else {
				reject(
					new Error(`git ${args[0]} exited with ${code}: ${stderr.trim()}`),
				);
			}
		});
		child.stdin.on("error", () => {
			// The close handler reports the real failure; without this listener a
			// child that exits before consuming stdin crashes the process (EPIPE).
		});
		child.stdin.end(input);
	});
}

/**
 * Builds a commit whose tree contains only the current untracked (but not
 * git-ignored) files, without touching the working tree or the real index.
 * This mirrors the third parent that `git stash create --include-untracked`
 * records, which the plain `git stash create` used elsewhere omits. `commit` is
 * `undefined` when there are no untracked files to capture.
 *
 * Arbor: leaves out large files and those git can't read, instead of failing.
 */
async function createUntrackedParentCommit(
	cwd: string,
	scratchDir: string,
	maxFileBytes: number,
): Promise<{ commit?: string; large: string[]; unreadable: string[] }> {
	const listing = await execFile(
		"git",
		["-C", cwd, "ls-files", "--others", "--exclude-standard", "-z"],
		{ windowsHide: true, maxBuffer: LS_FILES_MAX_BUFFER },
	);
	const split = await splitBySize(
		cwd,
		listing.stdout.split("\0").filter(Boolean),
		maxFileBytes,
	);
	const large = split.large;
	let untrackedFiles = split.small;
	const unreadable: string[] = [];
	if (untrackedFiles.length === 0) {
		return { large, unreadable };
	}
	// 0700: the index and pathspec enumerate workspace paths — private to the
	// user (mode is a no-op on Windows, where the data dir is per-user anyway).
	await mkdir(scratchDir, { recursive: true, mode: 0o700 });
	const indexFile = join(scratchDir, "index");
	const pathspecFile = join(scratchDir, "pathspec");
	// Feed paths via a NUL-delimited pathspec file so large untracked sets
	// cannot overflow the command-line argument limit.
	await writeFile(pathspecFile, `${untrackedFiles.join("\0")}\0`);
	const addArgs = [
		"add",
		"--force",
		"--pathspec-from-file",
		pathspecFile,
		"--pathspec-file-nul",
	];
	try {
		await runGitWithIndex(cwd, indexFile, addArgs);
	} catch (error) {
		// Arbor: a file git can't take in must not cost the others their snapshot.
		// One that vanished or can't be read is no index damage, so the cache stays.
		const stderr = String((error as { stderr?: unknown }).stderr ?? "");
		if (!/did not match any files|unable to index|adding file/.test(stderr)) {
			// A corrupt index or stale index.lock (crash mid-write, SIGKILLed git)
			// would otherwise fail every turn from here on; clear both and rebuild
			// once. The retry pays a full re-hash, so anything else propagates.
			await rm(indexFile, { force: true });
			await rm(`${indexFile}.lock`, { force: true });
		}
		untrackedFiles = (await splitBySize(cwd, untrackedFiles, maxFileBytes))
			.small;
		await writeFile(pathspecFile, `${untrackedFiles.join("\0")}\0`);
		await runGitWithIndex(cwd, indexFile, [
			"add",
			"--ignore-errors",
			...addArgs.slice(1),
		]).catch((retryError) => {
			// It exits with an error when it skipped files, after it wrote the rest.
			const text = String((retryError as { stderr?: unknown }).stderr ?? "");
			if (!/unable to index|adding file/.test(text)) {
				throw retryError;
			}
		});
		// Left out: what isn't in the index, and what differs from it (an earlier
		// turn's content of a file that can't be read now).
		const inIndex = new Set(
			(await runGitWithIndex(cwd, indexFile, ["ls-files", "-z"])).split("\0"),
		);
		const outdated = new Set(
			(
				await runGitWithIndex(cwd, indexFile, [
					"diff-files",
					"--name-only",
					"--relative",
					"-z",
				])
			).split("\0"),
		);
		const isIn = (path: string) =>
			inIndex.has(withoutSlash(path)) && !outdated.has(withoutSlash(path));
		unreadable.push(...untrackedFiles.filter((path) => !isIn(path)));
		untrackedFiles = untrackedFiles.filter(isIn);
	}
	// Drop index entries that fell out of the untracked set (file deleted or
	// became tracked) so they don't ghost into the snapshot tree — `git add`
	// with a pathspec never removes entries. Normalize trailing slashes when
	// comparing: `ls-files --others` reports an untracked nested repo as
	// "sub/", but the index records its gitlink entry as "sub" — without the
	// normalization the gitlink would be purged the same turn it was added.
	const indexedListing = await execFile(
		"git",
		["-C", cwd, ...SCRATCH_INDEX_GIT_CONFIG, "ls-files", "-z"],
		{
			windowsHide: true,
			maxBuffer: LS_FILES_MAX_BUFFER,
			env: { ...process.env, GIT_INDEX_FILE: indexFile },
		},
	);
	const untrackedSet = new Set(untrackedFiles.map(withoutSlash));
	const stale = indexedListing.stdout
		.split("\0")
		.filter(Boolean)
		.filter((path) => !untrackedSet.has(path));
	if (stale.length > 0) {
		// Paths go over stdin (`-z --stdin`): one git process regardless of how
		// many entries went stale, and no command-line length limits.
		await runGitWithIndexStdin(
			cwd,
			indexFile,
			["update-index", "-z", "--force-remove", "--stdin"],
			`${stale.join("\0")}\0`,
		);
	}
	if (untrackedFiles.length === 0) {
		return { large, unreadable };
	}
	const tree = await runGitWithIndex(cwd, indexFile, ["write-tree"]);
	const commit = await runGitWithIndex(cwd, indexFile, [
		...CHECKPOINT_IDENTITY,
		"commit-tree",
		tree,
		"-m",
		"untracked files on cline checkpoint",
	]);
	return { commit: commit || undefined, large, unreadable };
}

/**
 * Creates a stash-compatible snapshot commit of the working tree that, unlike
 * `git stash create`, also captures untracked files as a third parent. The
 * checkpoint restore path rewinds untracked files for snapshots that carry
 * this third parent, so any file the agent created (or an untracked file it
 * changed) can be brought back to its checkpoint-time state. Returns
 * no `ref` when there is nothing to snapshot (clean working tree with no
 * untracked files), letting the caller fall back to a HEAD commit checkpoint.
 *
 * Arbor: when new files can't be captured, the tracked ones still are.
 */
async function createWorktreeStashCommit(
	cwd: string,
	scratchDir: string,
	message: string,
	maxFileBytes: number,
): Promise<{
	ref?: string;
	leftOut?: CheckpointLeftOut;
	problem?: CheckpointProblem;
}> {
	const stashRef = await createTrackedStash(cwd, message);
	try {
		const untracked = await createUntrackedParentCommit(
			cwd,
			scratchDir,
			maxFileBytes,
		);
		const paths = [...untracked.large, ...untracked.unreadable];
		if (tooManyLeftOut(paths)) {
			throw new Error(`${paths.length} new files are too large or unreadable`);
		}
		return {
			ref: await combineSnapshot(cwd, stashRef, untracked.commit, message),
			leftOut: paths.length > 0 ? { paths } : undefined,
			problem: describeLeftOut({ ...untracked, maxBytes: maxFileBytes }),
		};
	} catch (error) {
		return {
			ref: stashRef || undefined,
			leftOut: { paths: [], allNew: true },
			problem: describeNewFilesMissing(errorText(error)),
		};
	}
}

/** Arbor: the tracked files' changes. Tried twice: another git command may hold the repository for a moment. */
async function createTrackedStash(
	cwd: string,
	message: string,
): Promise<string> {
	const create = async () =>
		(await runGit(cwd, ["stash", "create", message])).stdout;
	try {
		return await create();
	} catch {
		await new Promise((resolve) => setTimeout(resolve, 500));
		return await create();
	}
}

async function combineSnapshot(
	cwd: string,
	stashRef: string,
	untrackedParent: string | undefined,
	message: string,
): Promise<string | undefined> {
	if (stashRef) {
		if (!untrackedParent) {
			// Tracked changes only — the plain stash already captures them.
			return stashRef;
		}
		const tree = (await runGit(cwd, ["rev-parse", `${stashRef}^{tree}`]))
			.stdout;
		const base = (await runGit(cwd, ["rev-parse", `${stashRef}^1`])).stdout;
		const indexParent = (await runGit(cwd, ["rev-parse", `${stashRef}^2`]))
			.stdout;
		if (!tree || !base || !indexParent) {
			return stashRef;
		}
		return (
			(
				await runGit(cwd, [
					...CHECKPOINT_IDENTITY,
					"commit-tree",
					tree,
					"-p",
					base,
					"-p",
					indexParent,
					"-p",
					untrackedParent,
					"-m",
					message,
				])
			).stdout || stashRef
		);
	}

	// Tracked worktree is clean. Only synthesize a stash when there are
	// untracked files to preserve; otherwise the caller uses a HEAD checkpoint.
	if (!untrackedParent) {
		return undefined;
	}
	const head = (await runGit(cwd, ["rev-parse", "HEAD"])).stdout;
	const headTree = (await runGit(cwd, ["rev-parse", "HEAD^{tree}"])).stdout;
	if (!head || !headTree) {
		return undefined;
	}
	// The index parent mirrors the (unchanged) HEAD tree so the synthesized
	// commit has the two/three-parent shape `git stash apply` expects.
	const indexParent = (
		await runGit(cwd, [
			...CHECKPOINT_IDENTITY,
			"commit-tree",
			headTree,
			"-p",
			head,
			"-m",
			"index on cline checkpoint",
		])
	).stdout;
	if (!indexParent) {
		return undefined;
	}
	return (
		(
			await runGit(cwd, [
				...CHECKPOINT_IDENTITY,
				"commit-tree",
				headTree,
				"-p",
				head,
				"-p",
				indexParent,
				"-p",
				untrackedParent,
				"-m",
				message,
			])
		).stdout || undefined
	);
}

/**
 * Deletes all private git refs under refs/cline/checkpoints/{sessionId}/ that
 * were created by the checkpoint system to keep stash objects reachable.
 * Errors are swallowed - if the cwd is not a git repo or the refs don't exist,
 * the delete is a no-op.
 */
export async function deleteCheckpointRefs(
	cwd: string | null | undefined,
	sessionId: string,
	/** Arbor: of a chat that Cline has too, with the same refs. */
	keepRefs = false,
): Promise<void> {
	if (!cwd) return;
	// The scratch dir (persistent untracked index) is keyed by cwd + session
	// id. A session whose cwd is unknown at deletion time is covered by the
	// age-based reaper instead.
	await rm(checkpointScratchDir(cwd, sessionId), {
		recursive: true,
		force: true,
	}).catch(() => undefined);
	if (keepRefs) return;
	const prefix = `refs/cline/checkpoints/${sessionId}/`;
	try {
		const { stdout } = await runGit(cwd, [
			"for-each-ref",
			"--format=%(refname)",
			prefix,
		]);
		const refs = stdout.trim().split("\n").filter(Boolean);
		await Promise.allSettled(
			refs.map((ref) => runGit(cwd, ["update-ref", "-d", ref])),
		);
	} catch {
		// Not a git repo or git not available - ignore.
	}
}

export async function retainCheckpointRefs(
	cwd: string | null | undefined,
	sessionId: string,
	checkpoints: readonly CheckpointEntry[],
): Promise<void> {
	if (!cwd || checkpoints.length === 0) return;
	await Promise.allSettled(
		// A failed run has no snapshot; an empty value would delete the ref.
		checkpoints
			.filter((entry) => entry.ref)
			.map((entry) =>
				runGit(cwd, [
					"update-ref",
					`refs/cline/checkpoints/${sessionId}/${entry.runCount}`,
					entry.ref,
				]),
			),
	);
}

async function hasCommit(cwd: string): Promise<boolean> {
	try {
		await runGit(cwd, ["rev-parse", "--verify", "--quiet", "HEAD^{commit}"]);
		return true;
	} catch {
		return false;
	}
}

function upsertCheckpointHistory(
	history: readonly CheckpointEntry[],
	entry: CheckpointEntry,
): CheckpointEntry[] {
	const existingIndex = history.findIndex(
		(candidate) => candidate.runCount === entry.runCount,
	);
	if (existingIndex < 0) {
		return [...history, entry];
	}
	return history.map((candidate, index) =>
		index === existingIndex ? entry : candidate,
	);
}

export function createCheckpointHooks(
	options: CreateCheckpointHooksOptions,
): AgentHooks {
	// Reap scratch dirs left behind by sessions that were never explicitly
	// deleted. Fire-and-forget: pruning failures never affect the session.
	void pruneStaleScratchDirs();
	let repoSupported: boolean | undefined;
	// Number of messages present when the current run started, captured in
	// beforeRun. For hosts that append the run's prompt *after* beforeRun (e.g.
	// `AgentRuntime.run(input)`), the delta since this index holds the new user
	// message and is a reliable "new user turn" signal. It is only a hint, not
	// the sole gate: hosts that seed the prompt *before* the run (SessionRuntime
	// calls `run("")` with the prompt already in initialMessages) leave the
	// delta empty, and a fresh hook instance after a process restart resets it
	// to undefined — so the durable persisted checkpoint history is what
	// actually prevents duplicate/overwriting checkpoints.
	let rootRunMessageStart: number | undefined;

	let reported: string | undefined;
	const report = (problem: CheckpointProblem | undefined): void => {
		if (problem && problem.message !== reported) {
			warn(options.logger, `Checkpoint: ${problem.message}`);
			options.onProblem?.(problem);
		}
		reported = problem?.message;
	};

	const ensureGitRepository = async (): Promise<boolean> => {
		// Only cache the positive answer: a cwd that is not a git repo can
		// become one mid-session (the user runs `git init`), and this probe
		// fires at most once per user turn, so re-checking is cheap. Once the
		// repo is detected, checkpoints start applying from that turn onward.
		if (repoSupported === true) {
			return true;
		}
		try {
			const result = await runGit(options.cwd, [
				"rev-parse",
				"--is-inside-work-tree",
			]);
			repoSupported = result.stdout === "true";
		} catch {
			repoSupported = false;
		}
		return repoSupported;
	};

	const createCheckpoint = async (
		runCount: number,
	): Promise<CheckpointEntry | undefined> => {
		if (options.createCheckpoint) {
			return await options.createCheckpoint({
				cwd: options.cwd,
				sessionId: options.sessionId,
				runCount,
			});
		}

		if (!(await ensureGitRepository())) {
			return undefined;
		}

		const startedAt = Date.now();
		// One event per built-in snapshot attempt. Outcomes: "stash" (full
		// snapshot), "head_clean" (clean worktree, HEAD entry is the normal
		// result), "head_fallback" (degraded to HEAD after a failure), and
		// "skipped" (no checkpoint written this turn). Durations only — never
		// file paths or contents.
		const captureSnapshot = (
			outcome: "stash" | "head_clean" | "head_fallback" | "skipped",
		): void => {
			options.telemetry?.capture({
				event: "checkpoint.snapshot",
				properties: {
					sessionId: options.sessionId,
					runCount,
					outcome,
					durationMs: Date.now() - startedAt,
				},
			});
		};

		const createHeadCheckpoint = async (
			warnPrefix: string,
		): Promise<CheckpointEntry | undefined> => {
			try {
				const result = await runGit(options.cwd, ["rev-parse", "HEAD"]);
				const ref = result.stdout.trim();
				if (!ref) {
					return undefined;
				}
				return {
					ref,
					createdAt: Date.now(),
					runCount,
					kind: "commit",
				};
			} catch (error) {
				warn(
					options.logger,
					`${warnPrefix}: ${error instanceof Error ? error.message : String(error)}`,
				);
				return undefined;
			}
		};

		// Arbor: the run is recorded as failed. Taking HEAD for it, as before,
		// made a restore throw away the edits that weren't committed.
		const fail = (reason: string): CheckpointEntry => {
			captureSnapshot("skipped");
			report(describeNoCheckpoint(reason));
			return { ref: "", createdAt: Date.now(), runCount, failed: true };
		};
		if (!(await hasCommit(options.cwd))) {
			return fail(
				"this folder's git repository has no commit to go back to. Checkpoints start with the first commit.",
			);
		}

		const message = `${CHECKPOINT_STASH_MESSAGE_PREFIX}${options.sessionId} run=${runCount}`;
		let ref = "";
		let leftOut: CheckpointLeftOut | undefined;
		let problem: CheckpointProblem | undefined;
		try {
			const snapshot = await createWorktreeStashCommit(
				options.cwd,
				checkpointScratchDir(options.cwd, options.sessionId),
				message,
				options.maxFileBytes ?? DEFAULT_MAX_CHECKPOINT_FILE_BYTES,
			);
			ref = snapshot.ref ?? "";
			leftOut = snapshot.leftOut;
			problem = snapshot.problem;
		} catch (error) {
			warn(
				options.logger,
				`Checkpoint snapshot failed after ${Date.now() - startedAt}ms: ${error instanceof Error ? error.message : String(error)}`,
			);
			return fail(errorText(error));
		}
		if (!ref) {
			// A clean worktree with no untracked files — the HEAD entry is the
			// expected result here, not a degradation.
			const fallback = await createHeadCheckpoint(
				"Checkpoint HEAD fallback failed",
			);
			if (!fallback) {
				return fail("git couldn't read the current commit");
			}
			captureSnapshot(leftOut?.allNew ? "head_fallback" : "head_clean");
			report(problem);
			return leftOut ? { ...fallback, leftOut } : fallback;
		}

		// Store the stash commit under a private ref namespace so it is
		// invisible to the user's normal `git stash list` workflow.
		// `refs/stash` is what populates that list; writing to any other
		// ref path keeps the object reachable (GC-safe) without surfacing
		// it to the user.  The raw SHA already works with `git stash apply`
		// on the restore path, so no restore-side changes are needed.
		const privateRef = `refs/cline/checkpoints/${options.sessionId}/${runCount}`;
		try {
			await runGit(options.cwd, ["update-ref", privateRef, ref]);
		} catch (error) {
			warn(
				options.logger,
				`Checkpoint store failed: ${error instanceof Error ? error.message : String(error)}`,
			);
			return fail(errorText(error));
		}

		captureSnapshot("stash");
		report(problem);
		return {
			ref,
			createdAt: Date.now(),
			runCount,
			kind: "stash",
			...(leftOut ? { leftOut } : {}),
		};
	};

	return {
		beforeRun: async ({ snapshot }) => {
			if (snapshot.parentAgentId == null) {
				rootRunMessageStart = snapshot.messages.length;
			}
			return undefined;
		},
		beforeModel: async ({ snapshot }) => {
			if (snapshot.parentAgentId != null || snapshot.iteration !== 1) {
				return undefined;
			}
			// Messages the runtime appended after beforeRun. When the host passes
			// the prompt as run input this delta contains the new user turn; when
			// the host seeds it beforehand (or the hook is a fresh instance after
			// a restart) the delta is empty, so it is only a positive hint.
			const currentRunMessages = snapshot.messages.slice(
				rootRunMessageStart ?? Math.max(0, snapshot.messages.length - 1),
			);
			rootRunMessageStart = undefined;
			// Span-aware count so numbering survives compaction (which folds
			// several user turns into one summary message carrying userRunSpan).
			const runCount = countUserRunMessages(snapshot.messages);
			if (runCount < 1) {
				return undefined;
			}
			const metadata = await options.readSessionMetadata();
			const existing = readCheckpointMetadata(metadata);
			// A run warrants a checkpoint when it introduces a new user turn.
			// `introducedUserRun` catches the run-input path (and refreshes the
			// entry on edit-and-regenerate); `alreadyCheckpointed`, read from the
			// durable session history, catches the seeded-prompt path and, unlike
			// any in-memory counter, still holds after a process restart. Skip
			// only when neither applies: a continuation/resumption re-running a
			// run that was already checkpointed (which must NOT overwrite the
			// pre-run snapshot with the now-mutated workspace).
			const introducedUserRun = countUserRunMessages(currentRunMessages) >= 1;
			const alreadyCheckpointed =
				existing?.history.some((entry) => entry.runCount === runCount) ?? false;
			if (!introducedUserRun && alreadyCheckpointed) {
				return undefined;
			}
			const entry = await createCheckpoint(runCount);
			if (!entry) {
				return undefined;
			}
			if (existing?.latest.ref === entry.ref) {
				return undefined;
			}
			const history = upsertCheckpointHistory(existing?.history ?? [], entry);
			await options.writeSessionMetadata({
				...(metadata ?? {}),
				checkpoint: {
					latest: entry,
					history,
				} satisfies CheckpointMetadata,
			});
			return undefined;
		},
	};
}
