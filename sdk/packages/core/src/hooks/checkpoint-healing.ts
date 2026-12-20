/**
 * Fork: checkpoints that recover, and say so when they can't.
 *
 * One file git can't take in (held open by another program, gone again, a nested repository without a commit)
 * used to fail the snapshot of every file, and a large new file was copied into `.git` each time it changed.
 * Now such files are left out, the rest is snapshotted, a restore doesn't touch the files that were left out,
 * and the user is told. A turn whose snapshot fails altogether is recorded as failed, so a restore never takes
 * an older state for it.
 */
import { lstat } from "node:fs/promises";
import { join } from "node:path";

/** New files larger than this aren't copied into the repository for a checkpoint. */
export const DEFAULT_MAX_CHECKPOINT_FILE_BYTES = 100 * 1024 * 1024;
/** With more than this many files left out, new files aren't part of the checkpoint at all. */
const MAX_LEFT_OUT = 500;
/** Their names go on a command line, which Windows limits to 32,767 characters. */
const MAX_LEFT_OUT_CHARS = 16_000;
const STAT_CONCURRENCY = 64;
const NAMES_SHOWN = 3;

/** New (untracked) files that exist but aren't in a checkpoint; a restore must leave them alone. */
export interface CheckpointLeftOut {
	/** Relative to the session's folder. */
	paths: string[];
	/** No new file is in the checkpoint. */
	allNew?: boolean;
}

export interface CheckpointProblem {
	kind:
		| "large_files"
		| "unreadable_files"
		| "new_files_missing"
		| "no_checkpoint";
	/** For the user. */
	message: string;
}

/** `ls-files` ends a nested repository with a slash; git's index doesn't. */
export function withoutSlash(path: string): string {
	return path.endsWith("/") ? path.slice(0, -1) : path;
}

export function errorText(error: unknown): string {
	const stderr = String((error as { stderr?: unknown } | null)?.stderr ?? "");
	const lines = stderr
		.split("\n")
		.map((line) => line.trim())
		.filter((line) => line && !line.startsWith("warning:"));
	const text =
		lines.find((line) => /^(fatal|error):/.test(line)) ??
		lines[0] ??
		(error instanceof Error ? error.message.split("\n")[0] : String(error));
	return text.replace(/^(fatal|error):\s*/, "").slice(0, 300);
}

/** Splits new files by size. A file that is gone by now is in neither list. */
export async function splitBySize(
	cwd: string,
	paths: readonly string[],
	maxBytes: number,
): Promise<{ small: string[]; large: string[] }> {
	const sizes = new Array<number | undefined>(paths.length);
	let next = 0;
	const worker = async () => {
		while (next < paths.length) {
			const index = next++;
			try {
				const info = await lstat(join(cwd, paths[index]));
				sizes[index] = info.isFile() ? info.size : 0;
			} catch (error) {
				// Can't be looked at: git decides. Gone: nothing to snapshot.
				const gone = (error as NodeJS.ErrnoException).code === "ENOENT";
				sizes[index] = gone ? undefined : 0;
			}
		}
	};
	await Promise.all(Array.from({ length: STAT_CONCURRENCY }, worker));
	return {
		small: paths.filter(
			(_, index) => (sizes[index] ?? maxBytes + 1) <= maxBytes,
		),
		large: paths.filter((_, index) => (sizes[index] ?? 0) > maxBytes),
	};
}

export function tooManyLeftOut(paths: readonly string[]): boolean {
	return (
		paths.length > MAX_LEFT_OUT ||
		paths.join("    ").length > MAX_LEFT_OUT_CHARS
	);
}

function names(paths: readonly string[]): string {
	const shown = paths.slice(0, NAMES_SHOWN).join(", ");
	const more = paths.length - NAMES_SHOWN;
	return more > 0 ? `${shown} and ${more} more` : shown;
}

export function describeLeftOut(input: {
	large: readonly string[];
	unreadable: readonly string[];
	maxBytes: number;
}): CheckpointProblem | undefined {
	const { large, unreadable } = input;
	if (large.length === 0 && unreadable.length === 0) {
		return undefined;
	}
	const parts = [
		large.length > 0 &&
			`new files over ${Math.max(1, Math.round(input.maxBytes / (1024 * 1024)))} MB (${names(large)})`,
		unreadable.length > 0 &&
			`files git can't read now, for example because another program has them open (${names(unreadable)})`,
	].filter(Boolean);
	return {
		kind: unreadable.length > 0 ? "unreadable_files" : "large_files",
		message: `Checkpoints leave out ${parts.join(" and ")}. Everything else can be restored; a restore doesn't touch these.`,
	};
}

export function describeNewFilesMissing(reason: string): CheckpointProblem {
	return {
		kind: "new_files_missing",
		message: `This checkpoint covers the files git tracks, but not new files. A restore doesn't touch new files. Git's reason: ${reason}`,
	};
}

export function describeNoCheckpoint(reason: string): CheckpointProblem {
	return {
		kind: "no_checkpoint",
		message: `No checkpoint could be made for this message, so the files can't be restored to this point. Reason: ${reason}`,
	};
}

/** For `git clean -e`, whose patterns are .gitignore lines: the path itself and nothing else. */
export function ignorePatternFor(path: string): string {
	return `/${withoutSlash(path)
		.replace(/[\\*?[\]!#]/g, "\\$&")
		.replace(/ $/, "\\ ")}`;
}
