/**
 * Fork: the first start with Arbor's own folder.
 *
 * Arbor used to share `~/.cline` with Cline. It now has `~/.arbor`, and on the
 * first start it copies what is in `~/.cline` there, once. Nothing in `~/.cline`
 * is moved, changed or deleted.
 *
 * - The copy is made in `~/.arbor.copying/new` and renamed into place when it is
 *   complete, so a folder that is half copied is never used.
 * - One process copies; an operating-system lock (SQLite's, as for the Hub)
 *   makes the others wait, and is free again when its holder dies.
 * - Databases are copied with SQLite's `VACUUM INTO`, which reads a database
 *   that another program is writing as it was at one moment.
 * - Paths into the old folder that are saved in the data are changed to the new
 *   one. Without that, Arbor would open, and delete, files in Cline's folder.
 * - Schedules, automatic tasks and chat connectors are paused in the copy: Cline
 *   still has its own, and the same one must not run twice.
 *
 * What it is and why: `fork/PLAN.md`, "Arbor's own folder".
 */

import { existsSync, mkdirSync } from "node:fs";
import * as fs from "node:fs/promises";
import { basename, dirname, isAbsolute, join, resolve } from "node:path";
import {
	ARBOR_HOME_DIRECTORY_NAME,
	CLINE_HOME_DIRECTORY_NAME,
} from "../storage/arbor-home";
import {
	CLINE_CHAT_WORKSPACE_DIRECTORY_NAME,
	CLINE_WORKSPACES_DIRECTORY_NAME,
} from "../storage/chat-workspace-paths";
import {
	isSqliteBusyError,
	loadSqliteDb,
	nowIso,
	type SqliteDb,
} from "./sqlite-db";

const DATA_DIRECTORY = "data";
const STAGING_SUFFIX = ".copying";
const COPY_MARKER = join("arbor", "copied-from-cline.json");
const CONCURRENCY = 8;
const LOCK_POLL_MS = 400;
const BUSY_ATTEMPTS = 6;
const BUSY_WAIT_MS = 500;
const RENAME_ATTEMPTS = 20;
/** Kept free on the drive, next to the size of the copy itself. */
const SPACE_MARGIN_BYTES = 100 * 1024 * 1024;

/**
 * Folders that stay with Cline: checkouts and helpers of a running program.
 * Paths into them keep pointing at the old folder, where they still exist.
 */
const LEFT_WITH_CLINE = ["worktrees", "kanban", "remote"];

/** Below `data`: logs, caches, locks, and files of a running Hub. */
const SKIPPED_IN_DATA = new Set([
	"logs",
	"cache",
	"locks",
	"locks.db",
	"checkpoint-scratch",
	"history-transfers",
	"remote",
]);

/** Chat texts. They are the user's words, so they are copied as they are. */
const CHAT_TEXT_FILES =
	/(?:\.messages|^api_conversation_history|^ui_messages)\.json$/;

export interface ForkFirstRunCopyPaused {
	schedules: number;
	automaticTasks: number;
	connectors: number;
}

export type ForkFirstRunCopyResult =
	/** There was nothing to do. */
	| { status: "not-needed" }
	/** Another Arbor process made the copy while this one waited. */
	| { status: "copied-elsewhere" }
	| {
			status: "copied";
			from: string;
			to: string;
			files: number;
			bytes: number;
			paused: ForkFirstRunCopyPaused;
	  };

export interface ForkFirstRunCopyOptions {
	homeDir: string;
	/** Called when a copy, or the wait for one, begins. */
	onStart?: (paths: { from: string; to: string }) => void;
	onProgress?: (progress: { copiedBytes: number; totalBytes: number }) => void;
}

/** The copy failed. Nothing was left in use and `~/.cline` is as it was. */
export class ForkFirstRunCopyError extends Error {
	readonly from: string;
	readonly to: string;

	constructor(
		message: string,
		paths: { from: string; to: string },
		cause: unknown,
	) {
		super(message, { cause });
		this.name = "ForkFirstRunCopyError";
		this.from = paths.from;
		this.to = paths.to;
	}
}

function copyPaths(homeDir: string) {
	const to = join(homeDir, ARBOR_HOME_DIRECTORY_NAME);
	const work = `${to}${STAGING_SUFFIX}`;
	return {
		from: join(homeDir, CLINE_HOME_DIRECTORY_NAME),
		to,
		work,
		staging: join(work, "new"),
		lock: join(work, "lock.db"),
	};
}

/** What the user is told once the copy is made. */
export function describeForkFirstRunCopy(
	result: Extract<ForkFirstRunCopyResult, { status: "copied" }>,
): string {
	const count = (n: number, one: string, many: string) =>
		n > 0 ? [`${n} ${n === 1 ? one : many}`] : [];
	const paused = [
		...count(result.paused.schedules, "schedule", "schedules"),
		...count(
			result.paused.automaticTasks,
			"automatic task list",
			"automatic task lists",
		),
		...count(result.paused.connectors, "chat connector", "chat connectors"),
	];
	const text = `Arbor now has its own folder, ${result.to}. Your settings, keys and chats were copied from ${result.from}, which was not changed. From now on Arbor and Cline are separate and can run at the same time.`;
	return paused.length === 0
		? text
		: `${text} Paused in Arbor, because Cline still has its own: ${paused.join(", ")}.`;
}

/**
 * Whether the first-run copy still has to be made. Two file checks, so it can
 * run at every start. False when the user chose a folder with `CLINE_DIR` or
 * `CLINE_DATA_DIR`.
 */
export function isForkFirstRunCopyNeeded(
	homeDir: string,
	env: NodeJS.ProcessEnv = process.env,
): boolean {
	if (env.CLINE_DIR?.trim() || env.CLINE_DATA_DIR?.trim()) {
		return false;
	}
	const { from, to } = copyPaths(homeDir);
	return !existsSync(join(to, DATA_DIRECTORY)) && existsSync(from);
}

/** Begin with an empty folder instead of a copy: the user's choice after a failure. */
export async function startForkWithoutCopy(homeDir: string): Promise<void> {
	const data = join(copyPaths(homeDir).to, DATA_DIRECTORY);
	await writeMarker(data, { startedEmpty: true, at: nowIso() });
	await remove(copyPaths(homeDir).work).catch(() => undefined);
}

/**
 * Makes the first-run copy when it is needed. Resolves only when `~/.arbor` is
 * ready to use, whoever made the copy; throws {@link ForkFirstRunCopyError}
 * when it could not be made.
 */
export async function runForkFirstRunCopy(
	options: ForkFirstRunCopyOptions,
): Promise<ForkFirstRunCopyResult> {
	if (!isForkFirstRunCopyNeeded(options.homeDir)) {
		return { status: "not-needed" };
	}
	const paths = copyPaths(options.homeDir);
	options.onStart?.({ from: paths.from, to: paths.to });
	let lock: SqliteDb | undefined;
	try {
		mkdirSync(paths.work, { recursive: true, mode: 0o700 });
		for (;;) {
			lock = tryLock(paths.lock);
			if (lock) break;
			await sleep(LOCK_POLL_MS);
			if (!isForkFirstRunCopyNeeded(options.homeDir)) {
				return { status: "copied-elsewhere" };
			}
		}
		if (!isForkFirstRunCopyNeeded(options.homeDir)) {
			return { status: "copied-elsewhere" };
		}
		// Whatever is there was left by a copy that stopped half way.
		await remove(paths.staging);
		const copy = new FolderCopy(paths, options.onProgress);
		const result = await copy.run();
		await moveIntoPlace(paths.staging, paths.to);
		return { status: "copied", from: paths.from, to: paths.to, ...result };
	} catch (error) {
		if (lock) {
			await remove(paths.staging).catch(() => undefined);
		} else if (!isForkFirstRunCopyNeeded(options.homeDir)) {
			// The process that made the copy removed the lock just before we opened it.
			return { status: "copied-elsewhere" };
		}
		throw new ForkFirstRunCopyError(
			describeFailure(error, paths),
			paths,
			error,
		);
	} finally {
		unlock(lock);
		// The lock file may go only when no copy is needed any more: a process
		// waiting on a deleted lock and one with a new lock would both copy.
		if (!isForkFirstRunCopyNeeded(options.homeDir)) {
			await remove(paths.work).catch(() => undefined);
		}
	}
}

function describeFailure(
	error: unknown,
	paths: { from: string; to: string },
): string {
	const code = (error as NodeJS.ErrnoException | undefined)?.code;
	const reason =
		code === "ENOSPC"
			? error instanceof NotEnoughSpaceError
				? error.message
				: "the drive is full."
			: error instanceof Error
				? error.message
				: String(error);
	return `Arbor could not copy ${paths.from} to its own folder, ${paths.to}: ${reason} Nothing in ${paths.from} was changed, and the unfinished copy was removed.`;
}

class NotEnoughSpaceError extends Error {
	readonly code = "ENOSPC";

	constructor(needed: number, free: number) {
		super(
			`the copy needs ${formatBytes(needed)} and ${formatBytes(free)} is free on that drive.`,
		);
	}
}

function formatBytes(bytes: number): string {
	const gigabytes = bytes / 1024 ** 3;
	return gigabytes >= 1
		? `${gigabytes.toFixed(1)} GB`
		: `${Math.max(1, Math.ceil(bytes / 1024 ** 2))} MB`;
}

function sleep(ms: number): Promise<void> {
	return new Promise((done) => setTimeout(done, ms));
}

async function remove(path: string): Promise<void> {
	await fs.rm(path, { recursive: true, force: true, maxRetries: 5 });
}

function errorCode(error: unknown): string | undefined {
	return (error as NodeJS.ErrnoException | undefined)?.code;
}

/** SQLite's exclusive lock: the system frees it when the process ends. */
function tryLock(path: string): SqliteDb | undefined {
	const db = loadSqliteDb(path, { waitWhenBusy: false });
	try {
		db.exec("PRAGMA busy_timeout = 0;");
		db.exec("BEGIN EXCLUSIVE;");
		return db;
	} catch (error) {
		db.close?.();
		if (isSqliteBusyError(error)) return undefined;
		throw error;
	}
}

function unlock(db: SqliteDb | undefined): void {
	if (!db) return;
	try {
		db.exec("ROLLBACK;");
	} catch {
		// Closing is enough.
	}
	db.close?.();
}

async function writeMarker(data: string, content: object): Promise<void> {
	const marker = join(data, COPY_MARKER);
	await fs.mkdir(dirname(marker), { recursive: true });
	await fs.writeFile(marker, `${JSON.stringify(content, null, "\t")}\n`);
}

/**
 * The usual case is one rename. When `~/.arbor` already holds something other
 * than data (a skill the user put there), what it has is kept, the rest is moved
 * in beside it, and `data` goes last: it is what makes the copy count as done.
 */
async function moveIntoPlace(staging: string, to: string): Promise<void> {
	if (existsSync(to)) {
		try {
			await fs.rmdir(to);
		} catch (error) {
			const code = errorCode(error);
			if (code !== "ENOTEMPTY" && code !== "EEXIST" && code !== "EPERM") {
				throw error;
			}
		}
	}
	if (!existsSync(to)) {
		await rename(staging, to);
		return;
	}
	const names = await fs.readdir(staging);
	for (const name of names.filter((name) => name !== DATA_DIRECTORY)) {
		if (!existsSync(join(to, name))) {
			await rename(join(staging, name), join(to, name));
		}
	}
	await rename(join(staging, DATA_DIRECTORY), join(to, DATA_DIRECTORY));
}

/** Windows refuses to rename a folder while a virus scanner reads a file in it. */
async function rename(from: string, to: string): Promise<void> {
	for (let attempt = 1; ; attempt++) {
		try {
			await fs.rename(from, to);
			return;
		} catch (error) {
			const code = errorCode(error);
			const retry = code === "EPERM" || code === "EACCES" || code === "EBUSY";
			if (!retry || attempt >= RENAME_ATTEMPTS) throw error;
			await sleep(BUSY_WAIT_MS);
		}
	}
}

interface FileEntry {
	/** Relative to the folder's root, with the system's separators. */
	path: string;
	size: number;
	mode: number;
	atime: Date;
	mtime: Date;
}

interface DirectoryEntry {
	path: string;
	mode: number;
}

/**
 * The folder that chats without a project work in. What is in it is the user's:
 * all of it is copied, and nothing in it is changed.
 */
function isUserWork(segments: string[]): boolean {
	return (
		segments[0] === DATA_DIRECTORY &&
		segments[1] === CLINE_WORKSPACES_DIRECTORY_NAME &&
		segments[2] === CLINE_CHAT_WORKSPACE_DIRECTORY_NAME
	);
}

class FolderCopy {
	private readonly directories: DirectoryEntry[] = [];
	private readonly files: FileEntry[] = [];
	private readonly links: string[] = [];
	private readonly paused: ForkFirstRunCopyPaused = {
		schedules: 0,
		automaticTasks: 0,
		connectors: 0,
	};
	private pausedScheduleFiles = 0;
	private copiedBytes = 0;
	private copiedFiles = 0;
	private readonly from: string;
	private readonly to: string;
	private readonly staging: string;

	constructor(
		paths: { from: string; to: string; staging: string },
		private readonly onProgress: ForkFirstRunCopyOptions["onProgress"],
	) {
		this.from = paths.from;
		this.to = paths.to;
		this.staging = paths.staging;
	}

	async run(): Promise<{
		files: number;
		bytes: number;
		paused: ForkFirstRunCopyPaused;
	}> {
		const startedAt = nowIso();
		const realFrom = await fs.realpath(this.from);
		const rewrite = new PathRewriter(
			[...new Set([resolve(this.from), realFrom])],
			resolve(this.to),
		);
		await this.scan("");
		const totalBytes = this.files.reduce((sum, file) => sum + file.size, 0);
		await this.checkSpace(totalBytes);

		for (const directory of this.directories) {
			await fs.mkdir(join(this.staging, directory.path), {
				recursive: true,
				mode: 0o700,
			});
		}
		this.onProgress?.({ copiedBytes: 0, totalBytes });
		await forEachConcurrently(this.files, async (file) => {
			await this.copyFile(file, rewrite);
			this.copiedBytes += file.size;
			this.onProgress?.({ copiedBytes: this.copiedBytes, totalBytes });
		});
		for (const link of this.links) {
			await this.copyLink(link, rewrite);
		}
		this.paused.schedules = Math.max(
			this.paused.schedules,
			this.pausedScheduleFiles,
		);
		const result = {
			files: this.copiedFiles,
			bytes: this.copiedBytes,
			paused: this.paused,
		};
		await writeMarker(join(this.staging, DATA_DIRECTORY), {
			from: this.from,
			startedAt,
			finishedAt: nowIso(),
			...result,
		});
		// Last, and the deepest first: a folder may be read-only.
		for (const directory of [...this.directories].reverse()) {
			await fs
				.chmod(join(this.staging, directory.path), directory.mode)
				.catch(() => undefined);
		}
		return result;
	}

	private isSkipped(path: string, name: string): boolean {
		const segments = path.split(/[\\/]/);
		if (segments.length === 1 && LEFT_WITH_CLINE.includes(name)) return true;
		const isOurs = segments[0] === DATA_DIRECTORY && !isUserWork(segments);
		if ((isOurs || segments.length === 1) && /\.(?:log|lock|tmp)$/.test(name)) {
			return true;
		}
		if (!isOurs) return false;
		if (segments.length === 2 && SKIPPED_IN_DATA.has(name)) return true;
		if (segments[1] === "db" && /^hub-.*\.db(?:-\w+)?$/.test(name)) return true;
		// The state of chat connectors that Cline's Hub is running. With it, Arbor's
		// Hub would take over, and stop, Cline's processes.
		return (
			segments[1] === "connectors" &&
			segments.length > 3 &&
			name.endsWith(".json") &&
			!name.endsWith(".threads.json")
		);
	}

	private async scan(path: string): Promise<void> {
		const source = join(this.from, path);
		const stats = await fs.stat(source);
		this.directories.push({ path, mode: stats.mode & 0o7777 });
		const entries = await fs.readdir(source, { withFileTypes: true });
		const names = new Set(entries.map((entry) => entry.name));
		for (const entry of entries) {
			const child = path ? join(path, entry.name) : entry.name;
			if (this.isSkipped(child, entry.name)) continue;
			// SQLite's helper files belong to a database, which is copied as a whole.
			const database = entry.name.replace(/-(?:wal|shm|journal)$/, "");
			if (database !== entry.name && names.has(database)) continue;
			if (entry.isSymbolicLink()) {
				this.links.push(child);
			} else if (entry.isDirectory()) {
				await ignoreMissing(() => this.scan(child));
			} else if (entry.isFile()) {
				await ignoreMissing(async () => {
					const file = await fs.stat(join(this.from, child));
					this.files.push({
						path: child,
						size: file.size,
						mode: file.mode & 0o7777,
						atime: file.atime,
						mtime: file.mtime,
					});
				});
			}
		}
	}

	private async checkSpace(totalBytes: number): Promise<void> {
		let free: number;
		try {
			const drive = await fs.statfs(dirname(this.staging));
			free = drive.bavail * drive.bsize;
		} catch {
			return; // Not every file system can tell; a full one is still caught.
		}
		if (free < totalBytes + SPACE_MARGIN_BYTES) {
			throw new NotEnoughSpaceError(totalBytes + SPACE_MARGIN_BYTES, free);
		}
	}

	private async copyFile(
		file: FileEntry,
		rewrite: PathRewriter,
	): Promise<void> {
		const source = join(this.from, file.path);
		const target = join(this.staging, file.path);
		const name = basename(file.path);
		const segments = file.path.split(/[\\/]/);
		const isTheirs = isUserWork(segments);
		let copied: boolean;
		try {
			copied = await ignoreMissing(() =>
				retryWhileBusy(async () => {
					if (await isSqliteFile(source)) {
						await copyDatabase(source, target);
						if (!isTheirs) this.prepareDatabase(target, segments, rewrite);
						return;
					}
					if (
						name.endsWith(".json") &&
						!isTheirs &&
						!CHAT_TEXT_FILES.test(name)
					) {
						if (await copyText(source, target, (text) => rewrite.json(text))) {
							return;
						}
					} else if (
						name.endsWith(".md") &&
						segments.length > 1 &&
						(segments[0] === "cron" || segments[0] === "tasks")
					) {
						const pause =
							segments[0] === "cron" && !segments.includes("reports");
						const change = (text: string) => {
							const moved = rewrite.frontmatter(text);
							if (!pause) return moved;
							const paused = pauseSchedule(moved);
							if (paused !== moved && /\.(?:cron|event)\.md$/.test(name)) {
								this.pausedScheduleFiles++;
							}
							return paused;
						};
						if (await copyText(source, target, change)) return;
					}
					await fs.copyFile(source, target);
				}),
			);
		} catch (error) {
			if (errorCode(error) === "ENOSPC") throw error;
			throw new Error(`${file.path}: ${errorMessage(error)}`, { cause: error });
		}
		if (!copied) {
			// Deleted since the scan.
			await remove(target);
			return;
		}
		// The same rights (keys are readable by the user only) and the same times:
		// the search index of the chats goes by them.
		await fs.utimes(target, file.atime, file.mtime);
		await fs.chmod(target, file.mode);
		this.copiedFiles++;
	}

	private prepareDatabase(
		path: string,
		segments: string[],
		rewrite: PathRewriter,
	): void {
		// Damaged in the original too: it was copied as it is.
		if (!isReadableDatabase(path)) return;
		const db = loadSqliteDb(path);
		try {
			db.exec("BEGIN IMMEDIATE;");
			rewriteDatabasePaths(db, rewrite);
			if (segments[0] === DATA_DIRECTORY && segments[1] === "db") {
				this.pauseInDatabase(db);
			}
			db.exec("COMMIT;");
		} catch (error) {
			if (!isDamagedDatabase(error)) throw error;
		} finally {
			db.close?.();
		}
	}

	/** By table, not by file name: older versions kept schedules in sessions.db. */
	private pauseInDatabase(db: SqliteDb): void {
		const tables = new Map(
			listTables(db).map((table) => [table, new Set(listColumns(db, table))]),
		);
		const has = (table: string, ...columns: string[]) =>
			columns.every((column) => tables.get(table)?.has(column));
		const count = (sql: string) => Number(db.prepare(sql).get()?.n ?? 0);

		for (const [table, live] of [
			[
				"cron_specs",
				"enabled = 1 AND removed = 0 AND trigger_kind <> 'one_off'",
			],
			["schedules", "enabled = 1"],
		] as const) {
			if (!has(table, "enabled")) continue;
			this.paused.schedules = Math.max(
				this.paused.schedules,
				count(`SELECT count(*) AS n FROM ${table} WHERE ${live}`),
			);
			db.exec(`UPDATE ${table} SET enabled = 0;`);
		}
		if (has("cron_runs", "status")) {
			db.exec(
				"UPDATE cron_runs SET status = 'cancelled' WHERE status IN ('queued', 'running');",
			);
		}
		if (has("agenda_task_automation", "mode")) {
			this.paused.automaticTasks += count(
				"SELECT count(*) AS n FROM agenda_task_automation WHERE mode <> 'manual'",
			);
			db.exec("UPDATE agenda_task_automation SET mode = 'manual';");
		}
		if (has("connector_connections", "enabled")) {
			this.paused.connectors += count(
				"SELECT count(*) AS n FROM connector_connections WHERE enabled = 1",
			);
			db.exec("UPDATE connector_connections SET enabled = 0;");
		}
		// A session that is open in Cline runs there, not in the copy. Without a
		// process it counts as stopped, as after a crash.
		if (has("sessions", "status", "pid", "messages_path")) {
			db.exec(
				"UPDATE sessions SET pid = 0 WHERE status IN ('idle', 'running', 'pending');",
			);
		}
	}

	private async copyLink(path: string, rewrite: PathRewriter): Promise<void> {
		const source = join(this.from, path);
		const target = join(this.staging, path);
		const saved = await fs.readlink(source).catch(() => undefined);
		if (saved === undefined) return;
		const pointsTo = rewrite.path(saved);
		const isDirectory = await fs.stat(source).then(
			(stats) => stats.isDirectory(),
			() => false,
		);
		try {
			if (isDirectory && process.platform === "win32") {
				// A junction needs no rights, but an absolute path.
				const absolute = isAbsolute(pointsTo)
					? pointsTo
					: resolve(dirname(join(this.to, path)), pointsTo);
				await fs.symlink(absolute, target, "junction");
			} else {
				await fs.symlink(pointsTo, target, isDirectory ? "dir" : "file");
			}
		} catch (error) {
			if (errorCode(error) === "ENOSPC") throw error;
			// No right to make a link (a file, on Windows): copy what it shows.
			await fs
				.cp(source, target, { recursive: true, dereference: true })
				.catch((cause) => {
					if (errorCode(cause) !== "ENOENT") throw cause;
				});
		}
	}
}

function errorMessage(error: unknown): string {
	return error instanceof Error ? error.message : String(error);
}

async function forEachConcurrently<T>(
	items: readonly T[],
	work: (item: T) => Promise<void>,
): Promise<void> {
	let next = 0;
	let failed = false;
	const worker = async () => {
		while (!failed && next < items.length) {
			try {
				await work(items[next++] as T);
			} catch (error) {
				failed = true;
				throw error;
			}
		}
	};
	// All of them, so that nothing is still writing when the copy is removed.
	const results = await Promise.allSettled(
		Array.from({ length: CONCURRENCY }, worker),
	);
	const failure = results.find((result) => result.status === "rejected");
	if (failure) throw failure.reason;
}

/** Cline may be running: a file can be gone since the scan. */
async function ignoreMissing(work: () => Promise<void>): Promise<boolean> {
	try {
		await work();
		return true;
	} catch (error) {
		if (errorCode(error) === "ENOENT") return false;
		throw error;
	}
}

async function retryWhileBusy(work: () => Promise<void>): Promise<void> {
	for (let attempt = 1; ; attempt++) {
		try {
			await work();
			return;
		} catch (error) {
			const busy = errorCode(error) === "EBUSY" || isSqliteBusyError(error);
			if (!busy || attempt >= BUSY_ATTEMPTS) throw error;
			await sleep(BUSY_WAIT_MS * attempt);
		}
	}
}

/** False when the file is not UTF-8 text or needs no change: copy it as it is. */
async function copyText(
	source: string,
	target: string,
	change: (text: string) => string,
): Promise<boolean> {
	const bytes = await fs.readFile(source);
	const text = bytes.toString("utf8");
	const changed = change(text);
	if (changed === text || !Buffer.from(text, "utf8").equals(bytes))
		return false;
	await fs.writeFile(target, changed);
	return true;
}

// ---------------------------------------------------------------------------
// Databases
// ---------------------------------------------------------------------------

const SQLITE_HEADER = "SQLite format 3\0";

async function readHeader(path: string): Promise<Buffer> {
	const file = await fs.open(path, "r");
	try {
		const header = Buffer.alloc(20);
		const { bytesRead } = await file.read(header, 0, header.length, 0);
		return header.subarray(0, bytesRead);
	} finally {
		await file.close();
	}
}

async function isSqliteFile(path: string): Promise<boolean> {
	const header = await readHeader(path);
	return header.subarray(0, 16).toString("latin1") === SQLITE_HEADER;
}

/**
 * Copies a database without changing anything beside it.
 *
 * - Open in another program: SQLite reads it, as one more reader.
 * - In WAL mode and not open: even a read-only connection would leave `-wal` and
 *   `-shm` files next to it. No one is writing, so its files are copied and
 *   SQLite opens the copy.
 */
async function copyDatabase(source: string, target: string): Promise<void> {
	const isWal = (await readHeader(source))[18] === 2;
	for (let attempt = 1; ; attempt++) {
		await remove(target);
		const inUse = isWal
			? existsSync(`${source}-wal`) && existsSync(`${source}-shm`)
			: !existsSync(`${source}-journal`);
		if (inUse) {
			try {
				vacuumInto(source, target);
				break;
			} catch (error) {
				if (isSqliteBusyError(error)) throw error;
				await remove(target);
				if (errorMessage(error).includes("disk is full")) {
					throw Object.assign(new Error("the drive is full"), {
						code: "ENOSPC",
					});
				}
				// Its bytes will do when it is damaged or no one is writing it; a live
				// database is never copied as a file.
				if (isWal && !isDamagedDatabase(error)) throw error;
			}
		}
		if (await copyDatabaseFiles(source, target)) break;
		if (attempt >= BUSY_ATTEMPTS) {
			throw Object.assign(new Error("the database keeps changing"), {
				code: "EBUSY",
			});
		}
		await sleep(BUSY_WAIT_MS);
	}
	if (isWal) setWalMode(target);
}

function isDamagedDatabase(error: unknown): boolean {
	return /malformed|not a database|SQLITE_CORRUPT|SQLITE_NOTADB/i.test(
		`${errorCode(error) ?? ""} ${errorMessage(error)}`,
	);
}

function isReadableDatabase(path: string): boolean {
	let db: SqliteDb | undefined;
	try {
		db = loadSqliteDb(path);
		db.prepare("SELECT count(*) AS n FROM sqlite_master").get();
		return true;
	} catch {
		return false;
	} finally {
		db?.close?.();
	}
}

function vacuumInto(source: string, target: string): void {
	const db = loadSqliteDb(source, { readOnly: true });
	try {
		db.exec("PRAGMA busy_timeout = 5000;");
		db.exec(`VACUUM INTO '${target.replaceAll("'", "''")}';`);
	} finally {
		db.close?.();
	}
}

function setWalMode(path: string): void {
	try {
		const db = loadSqliteDb(path);
		try {
			db.exec("PRAGMA journal_mode = WAL;");
		} finally {
			db.close?.();
		}
	} catch {
		// Its owner sets the mode when it opens the database.
	}
}

/** False when a program opened or wrote the database meanwhile. */
async function copyDatabaseFiles(
	source: string,
	target: string,
): Promise<boolean> {
	const state = async () => {
		const parts = await Promise.all(
			["", "-wal", "-shm", "-journal"].map((suffix) =>
				fs.stat(source + suffix).then(
					(stats) => `${stats.size}:${stats.mtimeMs}`,
					(error) => {
						if (suffix && errorCode(error) === "ENOENT") return "";
						throw error;
					},
				),
			),
		);
		return parts.join("|");
	};
	const before = await state();
	await fs.copyFile(source, target);
	for (const suffix of ["-wal", "-journal"]) {
		await remove(target + suffix);
		if (existsSync(source + suffix)) {
			await fs.copyFile(source + suffix, target + suffix);
		}
	}
	if ((await state()) !== before) return false;
	// Finishes or undoes what a crash left behind, then puts it all in one file.
	try {
		const db = loadSqliteDb(target);
		try {
			db.prepare("SELECT count(*) AS n FROM sqlite_master").get();
			db.exec("PRAGMA wal_checkpoint(TRUNCATE);");
		} finally {
			db.close?.();
		}
	} catch {
		return true; // Damaged: its own program must deal with it.
	}
	return true;
}

function listTables(db: SqliteDb): string[] {
	const rows = db
		.prepare("SELECT name, sql FROM sqlite_master WHERE type = 'table'")
		.all()
		.map((row) => ({ name: String(row.name), sql: String(row.sql ?? "") }));
	const virtual = rows
		.filter((row) => /^\s*CREATE\s+VIRTUAL/i.test(row.sql))
		.map((row) => row.name);
	return rows
		.map((row) => row.name)
		.filter(
			(name) =>
				!name.startsWith("sqlite_") &&
				!virtual.some((v) => name === v || name.startsWith(`${v}_`)),
		);
}

function quote(name: string): string {
	return `"${name.replaceAll('"', '""')}"`;
}

function listColumns(db: SqliteDb, table: string): string[] {
	return db
		.prepare(`PRAGMA table_info(${quote(table)})`)
		.all()
		.map((column) => String(column.name));
}

const PATH_COLUMN = /(?:^|_)(?:path|cwd|root|dir|directory|folder|project)$/;
const JSON_COLUMN = /_json$/;

function rewriteDatabasePaths(db: SqliteDb, rewrite: PathRewriter): void {
	for (const table of listTables(db)) {
		for (const column of listColumns(db, table)) {
			const isPath = PATH_COLUMN.test(column);
			if (!isPath && !JSON_COLUMN.test(column)) continue;
			const rows = db
				.prepare(
					`SELECT rowid AS id, ${quote(column)} AS value FROM ${quote(table)} WHERE ${quote(column)} LIKE ?`,
				)
				.all(`%${CLINE_HOME_DIRECTORY_NAME}%`);
			const update = db.prepare(
				`UPDATE ${quote(table)} SET ${quote(column)} = ? WHERE rowid = ?`,
			);
			for (const { id, value } of rows) {
				if (typeof value !== "string") continue;
				const changed = isPath ? rewrite.path(value) : rewrite.json(value);
				if (changed !== value) update.run(changed, id);
			}
		}
	}
}

// ---------------------------------------------------------------------------
// Paths and schedules
// ---------------------------------------------------------------------------

function escapeRegExp(text: string): string {
	return text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

/**
 * Changes paths that begin with the old folder to the new one, and nothing
 * else: a path in the middle of a sentence stays.
 */
class PathRewriter {
	private readonly rules: Array<{
		to: string;
		path: RegExp;
		json: RegExp;
		frontmatter: RegExp;
	}>;

	constructor(oldRoots: string[], newRoot: string) {
		const windows = process.platform === "win32";
		const flags = windows ? "i" : "";
		const plain = windows ? "[\\\\/]+" : "/+";
		const escaped = windows ? "(?:\\\\\\\\|/)+" : "/+";
		const stays = LEFT_WITH_CLINE.join("|");
		const build = (
			root: string,
			separator: string,
			before: string,
			end: string,
			extraFlags: string,
			encode: (text: string) => string = (text) => text,
		) => {
			const body = root
				.split(windows ? /[\\/]+/ : /\/+/)
				.map((segment) => escapeRegExp(encode(segment)))
				.join(separator);
			return new RegExp(
				`(${before})(${body})(?=${separator}|${end})(?!${separator}(?:${stays})(?:${separator}|${end}))`,
				flags + extraFlags,
			);
		};
		this.rules = oldRoots.map((root) => ({
			to: newRoot,
			path: build(root, plain, "^", "$", ""),
			json: build(root, escaped, '"', '"', "g", (text) =>
				JSON.stringify(text).slice(1, -1),
			),
			frontmatter: build(root, plain, ":[ \\t]*[\"']?", "[\"'\\s]|$", "gm"),
		}));
	}

	path(text: string): string {
		return this.apply(text, "path", (path) => path);
	}

	json(text: string): string {
		return this.apply(text, "json", (path) =>
			JSON.stringify(path).slice(1, -1),
		);
	}

	/** The lines between the first two `---` of a markdown file. */
	frontmatter(text: string): string {
		const parts = splitFrontmatter(text);
		if (!parts) return text;
		const changed = this.apply(parts.frontmatter, "frontmatter", (path, old) =>
			old.includes("\\\\") ? JSON.stringify(path).slice(1, -1) : path,
		);
		return parts.before + changed + parts.after;
	}

	private apply(
		text: string,
		kind: "path" | "json" | "frontmatter",
		encode: (path: string, old: string) => string,
	): string {
		let result = text;
		for (const rule of this.rules) {
			result = result.replace(
				rule[kind],
				(_match, before: string, old: string) => {
					// Same spelling as before (drive letter, slashes) where possible.
					const kept = old.slice(0, -CLINE_HOME_DIRECTORY_NAME.length);
					const sameParent =
						old.endsWith(CLINE_HOME_DIRECTORY_NAME) &&
						normalize(kept) ===
							normalize(rule.to.slice(0, -basename(rule.to).length));
					if (sameParent) return before + kept + basename(rule.to);
					const path = old.includes("\\")
						? rule.to
						: rule.to.replaceAll("\\", "/");
					return before + encode(path, old);
				},
			);
		}
		return result;
	}
}

function normalize(path: string): string {
	const slashes = path.replace(/[\\/]+/g, "/");
	return process.platform === "win32" ? slashes.toLowerCase() : slashes;
}

function splitFrontmatter(
	text: string,
): { before: string; frontmatter: string; after: string } | undefined {
	const match = /^(\uFEFF?---\r?\n)([\s\S]*?)(\r?\n---[\s\S]*)$/.exec(text);
	if (!match) return undefined;
	return {
		before: match[1] ?? "",
		frontmatter: match[2] ?? "",
		after: match[3] ?? "",
	};
}

/**
 * Turns a schedule file off. The database alone isn't enough: the Hub reads the
 * files again when it starts. A file without frontmatter is no schedule.
 */
function pauseSchedule(text: string): string {
	const parts = splitFrontmatter(text);
	if (!parts) return text;
	const enabled = /^enabled[ \t]*:.*$/m;
	const frontmatter = enabled.test(parts.frontmatter)
		? parts.frontmatter.replace(enabled, "enabled: false")
		: `enabled: false\n${parts.frontmatter}`;
	return parts.before + frontmatter + parts.after;
}
