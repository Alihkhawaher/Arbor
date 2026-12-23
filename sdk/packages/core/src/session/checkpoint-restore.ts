import { execFile as execFileCallback } from "node:child_process";
import { randomUUID } from "node:crypto";
import { promisify } from "node:util";
import type * as LlmsProviders from "@cline/llms";
import type { CheckpointLeftOut } from "../hooks/checkpoint-healing";
import { ignorePatternFor, withoutSlash } from "../hooks/checkpoint-healing";
import type {
	CheckpointEntry,
	CheckpointMetadata,
} from "../hooks/checkpoint-hooks";
import { isCheckpointStashMessage } from "../hooks/checkpoint-hooks";
import type { SessionRecord } from "../types/sessions";
import { getUserRunSpan } from "./user-run-messages";

/** Arbor: git lists every file it restores; past the default 1 MB of output it was killed halfway. */
const execGit = promisify(execFileCallback);
const execFile = (
	command: "git",
	args: string[],
	options: { windowsHide: true },
) =>
	execGit(command, ["-c", "core.safecrlf=false", ...args], {
		...options,
		maxBuffer: 64 * 1024 * 1024,
	});

export interface CheckpointRestorePlan {
	checkpoint: CheckpointEntry;
	messages?: LlmsProviders.MessageWithMetadata[];
	cwd: string;
}

export interface WorktreeRestoreTransaction {
	commit(): Promise<void>;
	rollback(): Promise<void>;
}

/** How the files were before the last restore in a repository: a stash commit, or its HEAD when nothing was changed. */
const UNDO_REF = "refs/cline/restore-undo";

/** What takes a restore of the files back, as {@link readWorktreeRestoreUndo} found it right after the restore. */
export interface WorktreeRestoreUndo {
	cwd: string;
	head: string;
	snapshot: string;
	leftOut?: CheckpointLeftOut;
}

async function resolveOptionalGitRef(
	cwd: string,
	ref: string,
): Promise<string | undefined> {
	try {
		const result = await execFile(
			"git",
			["-C", cwd, "rev-parse", "--verify", "--quiet", ref],
			{ windowsHide: true },
		);
		return result.stdout.trim() || undefined;
	} catch {
		return undefined;
	}
}

/**
 * Captures the current worktree before a destructive checkpoint restore.
 *
 * `git stash create` omits untracked files, but checkpoint restoration runs
 * `git clean -fd`. Use a short-lived `stash push --include-untracked`, move
 * its object behind a private ref, and immediately remove it from the user's
 * visible stash list. The private ref remains only until commit or rollback.
 *
 * Arbor: new files the checkpoint doesn't have stay where they are; stashed, nothing would bring them back.
 */
export async function beginWorktreeRestoreTransaction(
	cwd: string,
	checkpoint?: Pick<CheckpointEntry, "leftOut">,
): Promise<WorktreeRestoreTransaction> {
	const leftOut = checkpoint?.leftOut;
	const cleanArgs = cleanArgsFor(cwd, leftOut);
	const keep = leftOut?.allNew
		? []
		: [
				...(leftOut?.paths ?? []).map(
					(path) => `:(exclude,literal)${withoutSlash(path)}`,
				),
				...(await listNewFilesOutside(cwd)).map(
					(path) => `:(top,exclude,literal)${withoutSlash(path)}`,
				),
			];
	const check = await execFile(
		"git",
		["-C", cwd, "rev-parse", "--is-inside-work-tree"],
		{ windowsHide: true },
	);
	if (check.stdout.trim() !== "true") {
		throw new Error(`${cwd} is not a git repository`);
	}
	const originalHead = (
		await execFile("git", ["-C", cwd, "rev-parse", "--verify", "HEAD"], {
			windowsHide: true,
		})
	).stdout.trim();
	const previousStashRef = await resolveOptionalGitRef(cwd, "refs/stash");
	const transactionId = randomUUID();
	const privateRef = `refs/cline/restore-transactions/${transactionId}`;

	const push = execFile(
		"git",
		[
			"-C",
			cwd,
			"stash",
			"push",
			...(leftOut?.allNew ? [] : ["--include-untracked"]),
			"--message",
			`cline restore transaction ${transactionId}`,
			...(keep.length > 0
				? ["--pathspec-from-file=-", "--pathspec-file-nul"]
				: []),
		],
		{ windowsHide: true },
	);

	push.child.stdin?.on("error", () => {
		// The command's own failure says why it stopped reading.
	});
	push.child.stdin?.end(keep.length > 0 ? [":/", ...keep].join("\0") : "");
	await push;

	const capturedRef = await resolveOptionalGitRef(cwd, "refs/stash");
	const hasSnapshot =
		capturedRef !== undefined && capturedRef !== previousStashRef;
	if (hasSnapshot) {
		try {
			await execFile(
				"git",
				["-C", cwd, "update-ref", privateRef, capturedRef],
				{ windowsHide: true },
			);
			await execFile("git", ["-C", cwd, "stash", "drop", "stash@{0}"], {
				windowsHide: true,
			});
		} catch (captureError) {
			try {
				await execFile("git", ["-C", cwd, "reset", "--hard", originalHead], {
					windowsHide: true,
				});
				await execFile("git", cleanArgs, { windowsHide: true });
				await execFile(
					"git",
					["-C", cwd, "stash", "apply", "--index", capturedRef],
					{ windowsHide: true },
				);
			} catch (rollbackError) {
				throw new AggregateError(
					[captureError, rollbackError],
					"Workspace snapshot and rollback both failed",
				);
			}
			throw captureError;
		}
	}

	let completed = false;
	return {
		async commit() {
			if (completed) return;
			completed = true;
			// A cleanup failure must not turn a successfully started replacement
			// session into a reported failure. The private ref is harmless and
			// keeps the recovery object reachable if deletion ever fails.
			const updateRef = (...args: string[]) =>
				execFile("git", ["-C", cwd, "update-ref", ...args], {
					windowsHide: true,
				});
			try {
				// The files as they were stay reachable, so the restore can be undone.
				await updateRef(UNDO_REF, hasSnapshot ? capturedRef : originalHead);
				if (hasSnapshot) await updateRef("-d", privateRef);
			} catch {}
		},
		async rollback() {
			if (completed) return;
			await execFile("git", ["-C", cwd, "reset", "--hard", originalHead], {
				windowsHide: true,
			});
			if (!leftOut?.allNew) {
				await execFile("git", cleanArgs, { windowsHide: true });
			}
			if (hasSnapshot) {
				await execFile(
					"git",
					["-C", cwd, "stash", "apply", "--index", privateRef],
					{ windowsHide: true },
				);
				await execFile("git", ["-C", cwd, "update-ref", "-d", privateRef], {
					windowsHide: true,
				});
			}
			completed = true;
		},
	};
}

/** Call it right after a restore; `leftOut` is the restored checkpoint's. */
export async function readWorktreeRestoreUndo(
	cwd: string,
	leftOut?: CheckpointLeftOut,
): Promise<WorktreeRestoreUndo | undefined> {
	const snapshot = await resolveOptionalGitRef(cwd, UNDO_REF);
	const head = await resolveOptionalGitRef(cwd, "HEAD");
	return snapshot && head
		? { cwd, head, snapshot, ...(leftOut ? { leftOut } : {}) }
		: undefined;
}

/**
 * Puts the files back as they were before a restore. What was changed since is kept the same way, so nothing is lost:
 * it is what the next undo would bring back.
 */
export async function undoWorktreeRestore(
	undo: WorktreeRestoreUndo,
): Promise<void> {
	const { cwd, head, snapshot, leftOut } = undo;
	if ((await resolveOptionalGitRef(cwd, UNDO_REF)) !== snapshot) {
		throw new Error(
			"The files of this folder were restored again since, so that restore can't be undone any more.",
		);
	}
	if ((await resolveOptionalGitRef(cwd, "HEAD")) !== head) {
		throw new Error(
			`The restore can't be undone: the branch has moved since (it was on ${head.slice(0, 12)}). The files as they were are in the commit ${snapshot.slice(0, 12)}.`,
		);
	}
	const transaction = await beginWorktreeRestoreTransaction(cwd, { leftOut });
	try {
		if (snapshot !== head) {
			await execFile(
				"git",
				["-C", cwd, "stash", "apply", "--index", snapshot],
				{ windowsHide: true },
			);
		}
	} catch (error) {
		await transaction.rollback();
		throw error;
	}
	await transaction.commit();
}

/**
 * New files elsewhere in the repository when the session's folder is a subfolder of it. A checkpoint has only the
 * new files of the session's folder, so a restore must not take the others away.
 */
async function listNewFilesOutside(cwd: string): Promise<string[]> {
	const { stdout } = await execFile(
		"git",
		["-C", cwd, "rev-parse", "--show-prefix", "--show-toplevel"],
		{ windowsHide: true },
	);
	const [prefix, top] = stdout.split("\n").map((line) => line.trimEnd());
	if (!prefix || !top) {
		return [];
	}
	const list = async (...options: string[]) =>
		(
			await execFile(
				"git",
				[
					"-C",
					top,
					"ls-files",
					"--others",
					"--exclude-standard",
					"-z",
					...options,
				],
				{ windowsHide: true },
			)
		).stdout
			.split("\0")
			.filter((path) => path && !path.startsWith(prefix));
	const collapsed = await list("--directory");
	// A new folder that holds the session's folder can't be named as a whole.
	return collapsed.some((path) => prefix.startsWith(path))
		? await list()
		: collapsed;
}

/** `git clean` that leaves the files a checkpoint doesn't have. */
function cleanArgsFor(
	cwd: string,
	leftOut: CheckpointLeftOut | undefined,
): string[] {
	const keep = (leftOut?.paths ?? []).flatMap((path) => [
		"-e",
		ignorePatternFor(path),
	]);
	return ["-C", cwd, "clean", "-fd", ...keep];
}

function readLeftOut(value: unknown): CheckpointLeftOut | undefined {
	const record = value as Partial<CheckpointLeftOut> | null | undefined;
	if (!record || !Array.isArray(record.paths)) {
		return undefined;
	}
	return {
		paths: record.paths.filter((path) => typeof path === "string"),
		...(record.allNew === true ? { allNew: true } : {}),
	};
}

export function readSessionCheckpointHistory(
	session: Pick<SessionRecord, "metadata"> | undefined,
): CheckpointEntry[] {
	const checkpoint =
		session?.metadata?.checkpoint &&
		typeof session.metadata.checkpoint === "object" &&
		!Array.isArray(session.metadata.checkpoint)
			? (session.metadata.checkpoint as Record<string, unknown>)
			: undefined;
	const history = Array.isArray(checkpoint?.history) ? checkpoint.history : [];
	return history
		.filter(
			(entry): entry is Record<string, unknown> =>
				!!entry && typeof entry === "object" && !Array.isArray(entry),
		)
		.flatMap((entry): CheckpointEntry[] => {
			const ref = String(entry.ref ?? "").trim();
			const createdAt = Number(entry.createdAt ?? 0);
			const runCount = Number(entry.runCount ?? 0);
			if (
				(ref.length === 0 && entry.failed !== true) ||
				!Number.isFinite(createdAt) ||
				!Number.isInteger(runCount) ||
				runCount < 1
			) {
				return [];
			}
			const kind =
				entry.kind === "stash" || entry.kind === "commit"
					? entry.kind
					: undefined;
			const leftOut = readLeftOut(entry.leftOut);
			return [
				{
					ref,
					createdAt,
					runCount,
					...(kind ? { kind } : {}),
					...(leftOut ? { leftOut } : {}),
					...(entry.failed === true ? { failed: true as const } : {}),
				},
			];
		});
}

export function createRestoredCheckpointMetadata(
	session: Pick<SessionRecord, "metadata"> | undefined,
	runCount: number,
): CheckpointMetadata | undefined {
	const history = readSessionCheckpointHistory(session).filter(
		(entry) => entry.runCount <= runCount,
	);
	const latest = history.at(-1);
	return latest ? { latest, history } : undefined;
}

export function findCheckpointForRun(
	history: readonly CheckpointEntry[],
	runCount: number,
): CheckpointEntry | undefined {
	const found = history.reduce<CheckpointEntry | undefined>((best, entry) => {
		if (entry.runCount > runCount) {
			return best;
		}
		if (!best || entry.runCount > best.runCount) {
			return entry;
		}
		return best;
	}, undefined);
	// Arbor: an earlier run's checkpoint would undo what was done in between.
	return found?.failed ? undefined : found;
}

function findUserRunMessage(
	messages: LlmsProviders.MessageWithMetadata[],
	runCount: number,
): { index: number; span: number } {
	let userRunCount = 0;
	for (let index = 0; index < messages.length; index += 1) {
		const message = messages[index];
		if (!message) {
			continue;
		}
		const span = getUserRunSpan(message);
		if (span < 1) {
			continue;
		}
		const firstRunCount = userRunCount + 1;
		userRunCount += span;
		if (userRunCount === runCount) {
			return { index, span };
		}
		if (userRunCount > runCount) {
			throw new Error(
				`Run ${runCount} is folded into a compacted message spanning runs ${firstRunCount}-${userRunCount}`,
			);
		}
	}
	throw new Error(`Could not find user message for run ${runCount}`);
}

export function trimMessagesToCheckpoint(
	messages: LlmsProviders.MessageWithMetadata[],
	runCount: number,
): LlmsProviders.MessageWithMetadata[] {
	const { index } = findUserRunMessage(messages, runCount);
	return messages.slice(0, index + 1);
}

export function trimMessagesBeforeUserRun(
	messages: LlmsProviders.MessageWithMetadata[],
	runCount: number,
): LlmsProviders.MessageWithMetadata[] {
	const { index, span } = findUserRunMessage(messages, runCount);
	if (span !== 1) {
		throw new Error(
			`Cannot fork before run ${runCount} because it is folded into a compacted message`,
		);
	}
	return messages.slice(0, index);
}

export function createCheckpointRestorePlan(input: {
	session: SessionRecord;
	messages?: LlmsProviders.MessageWithMetadata[];
	checkpointRunCount: number;
	cwd?: string;
	restoreMessages?: boolean;
}): CheckpointRestorePlan {
	const runCount = input.checkpointRunCount;
	if (!Number.isInteger(runCount) || runCount < 1) {
		throw new Error("checkpointRunCount must be a positive integer");
	}
	const checkpoint = findCheckpointForRun(
		readSessionCheckpointHistory(input.session),
		runCount,
	);
	if (!checkpoint) {
		throw new Error(
			`No checkpoint found at or before run ${runCount} in session ${input.session.sessionId}`,
		);
	}
	const cwd = (
		input.cwd?.trim() ||
		input.session.cwd ||
		input.session.workspaceRoot
	).trim();
	if (!cwd) {
		throw new Error("cwd or workspaceRoot is required to restore a checkpoint");
	}
	return {
		checkpoint,
		cwd,
		...(input.restoreMessages !== false
			? {
					messages: trimMessagesToCheckpoint(input.messages ?? [], runCount),
				}
			: {}),
	};
}

async function resolveCheckpointKind(
	cwd: string,
	checkpoint: CheckpointEntry,
): Promise<NonNullable<CheckpointEntry["kind"]>> {
	if (checkpoint.kind) {
		return checkpoint.kind;
	}
	const result = await execFile(
		"git",
		["-C", cwd, "show", "-s", "--format=%P%x00%B", checkpoint.ref],
		{ windowsHide: true },
	);
	const separatorIndex = result.stdout.indexOf("\0");
	const parents =
		separatorIndex < 0
			? []
			: result.stdout
					.slice(0, separatorIndex)
					.trim()
					.split(/\s+/)
					.filter(Boolean);
	const message =
		separatorIndex < 0 ? "" : result.stdout.slice(separatorIndex + 1);

	// Checkpoints created before `kind` was persisted used Cline's stash
	// message. Requiring both its merge shape and marker keeps ordinary merge
	// commits from being passed to `git stash apply`.
	return parents.length >= 2 && isCheckpointStashMessage(message)
		? "stash"
		: "commit";
}

/**
 * True when `ref` is a snapshot stash that also captured untracked files as a
 * third parent (created by `createWorktreeStashCommit`). Such snapshots can be
 * fully rewound; older 2-parent stashes and HEAD-commit fallbacks cannot bring
 * untracked files back, so restore leaves untracked files untouched for them.
 */
async function checkpointCapturedUntracked(
	cwd: string,
	ref: string,
): Promise<boolean> {
	try {
		await execFile("git", ["-C", cwd, "cat-file", "-e", `${ref}^3^{commit}`], {
			windowsHide: true,
		});
		return true;
	} catch {
		return false;
	}
}

/** Commits reachable from `to` but not from `from`; undefined when unknown. */
async function countCommitsBetween(
	cwd: string,
	from: string,
	to: string,
): Promise<number | undefined> {
	try {
		const result = await execFile(
			"git",
			["-C", cwd, "rev-list", "--count", `${from}..${to}`],
			{ windowsHide: true },
		);
		const count = Number(result.stdout.trim());
		return Number.isFinite(count) ? count : undefined;
	} catch {
		return undefined;
	}
}

export async function applyCheckpointToWorktree(
	cwd: string,
	checkpoint: CheckpointEntry,
): Promise<void> {
	const check = await execFile(
		"git",
		["-C", cwd, "rev-parse", "--is-inside-work-tree"],
		{ windowsHide: true },
	);
	if (check.stdout.trim() !== "true") {
		throw new Error(`${cwd} is not a git repository`);
	}
	await execFile(
		"git",
		["-C", cwd, "cat-file", "-e", `${checkpoint.ref}^{commit}`],
		{ windowsHide: true },
	);
	const checkpointKind = await resolveCheckpointKind(cwd, checkpoint);
	const restoreBase =
		checkpointKind === "commit" ? checkpoint.ref : `${checkpoint.ref}^1`;
	const restoreBaseSha = (
		await execFile(
			"git",
			["-C", cwd, "rev-parse", "--verify", `${restoreBase}^{commit}`],
			{ windowsHide: true },
		)
	).stdout.trim();
	// `git reset --hard` moves the current branch pointer. If HEAD is no
	// longer the commit this checkpoint was created on (commits were made
	// after it, or the branch was rebased/switched), resetting would silently
	// knock those commits off the branch, leaving them reachable only through
	// the reflog. Refuse instead of destroying history; the caller can still
	// restore the chat only, or move the branch back deliberately.
	const currentHead = (
		await execFile("git", ["-C", cwd, "rev-parse", "--verify", "HEAD"], {
			windowsHide: true,
		})
	).stdout.trim();
	if (currentHead !== restoreBaseSha) {
		const commitsAfter = await countCommitsBetween(
			cwd,
			restoreBaseSha,
			currentHead,
		);
		const reason =
			commitsAfter && commitsAfter > 0
				? `${commitsAfter} commit${commitsAfter === 1 ? " was" : "s were"} added to the current branch after this checkpoint and would be removed by the restore`
				: "the current branch is no longer on the commit this checkpoint was created from (e.g. after a rebase or branch switch)";
		throw new Error(
			`Cannot restore the workspace: ${reason}. Restore the chat only, or move the branch back to ${restoreBaseSha.slice(0, 12)} manually (e.g. with git reset) before restoring the workspace.`,
		);
	}
	if (checkpointKind === "stash") {
		await execFile(
			"git",
			["-C", cwd, "cat-file", "-e", `${checkpoint.ref}^2^{commit}`],
			{ windowsHide: true },
		);
	}
	const capturedUntracked = await checkpointCapturedUntracked(
		cwd,
		checkpoint.ref,
	);
	// `git update-ref <ref> <new> <old>` is git's native compare-and-swap: it
	// moves HEAD to the restore base only if HEAD still points at the commit
	// verified above, closing the race between the guard check and the reset.
	// The bare `reset --hard` then syncs the index and worktree to the
	// already-moved HEAD without touching the branch pointer again.
	await execFile(
		"git",
		[
			"-C",
			cwd,
			"update-ref",
			"-m",
			"cline: checkpoint restore",
			"HEAD",
			restoreBaseSha,
			currentHead,
		],
		{ windowsHide: true },
	);
	await execFile("git", ["-C", cwd, "reset", "--hard"], {
		windowsHide: true,
	});
	// Only clear untracked files for snapshots that captured them (third
	// parent): the following `git stash apply` restores each one to its
	// checkpoint-time content from ^3, and files created after the checkpoint
	// are meant to be rewound away. `git clean -fd` leaves .gitignored paths
	// (build output, node_modules, .env) alone, and clearing before apply also
	// avoids "already exists" apply conflicts. For 2-parent stashes and
	// HEAD-commit fallbacks (no ^3) untracked files can't be reconstructed, so
	// they are left untouched — deleting them would be unrecoverable data loss.
	if (capturedUntracked) {
		await execFile("git", cleanArgsFor(cwd, checkpoint.leftOut), {
			windowsHide: true,
		});
	}
	if (checkpointKind === "commit") {
		return;
	}
	await execFile("git", ["-C", cwd, "stash", "apply", checkpoint.ref], {
		windowsHide: true,
	});
}
