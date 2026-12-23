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
 * - A file that can't be read is left out and reported. Only without the settings,
 *   the keys or the databases is there no copy at all.
 *
 * What it is and why: `fork/PLAN.md`, "Arbor's own folder".
 */

import {
	existsSync,
	lstatSync,
	mkdirSync,
	readdirSync,
	readFileSync,
	realpathSync,
} from "node:fs";
import * as fs from "node:fs/promises";
import { get } from "node:http";
import { basename, dirname, isAbsolute, join, resolve, sep } from "node:path";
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

/** An index of the chats that Arbor builds again by itself. */
const REBUILT_DATABASE = /^session-search\.db(?:-\w+)?$/;

/**
 * What a program can leave in `data` before it has any data of its own: a log
 * file must not count as "Arbor already has data" and cancel the copy.
 */
const NOT_YET_DATA = new Set([...SKIPPED_IN_DATA, "machine-id"]);

/** Without these a copy is of no use: no copy is made when one can't be read. */
function isEssential(segments: string[]): boolean {
	if (segments[0] === "") return true;
	if (segments[0] !== DATA_DIRECTORY) return false;
	if (segments.length === 1) return true;
	const [, name, file] = segments;
	return (
		name === "db" ||
		name === "settings" ||
		(segments.length === 2 &&
			(name === "globalState.json" || name === "secrets.json")) ||
		(name === "arbor" && (file === undefined || file === "vault.db"))
	);
}

/** Chat texts. They are the user's words, so they are copied as they are. */
const CHAT_TEXT_FILES =
	/(?:\.messages|^api_conversation_history|^ui_messages)\.json$/;

export interface ForkFirstRunCopyPaused {
	schedules: number;
	automaticTasks: number;
	connectors: number;
}

export interface ForkFirstRunCopySkipped {
	/** Relative to the old folder. */
	path: string;
	reason: string;
}

export type ForkFirstRunCopyResult =
	/** There was nothing to do. */
	| { status: "not-needed" }
	/** Another Arbor process made the copy while this one waited. */
	| { status: "copied-elsewhere" }
	/**
	 * Arbor's folder has data that did not come from Cline's, so nothing was
	 * copied.
	 */
	| { status: "has-own-data"; from: string; to: string }
	| {
			status: "copied";
			from: string;
			to: string;
			files: number;
			bytes: number;
			paused: ForkFirstRunCopyPaused;
			/** Could not be read, is damaged, or was copied with an old path in it. */
			skipped: ForkFirstRunCopySkipped[];
			/** Was in Arbor's folder already; Cline's of the same name was not copied. */
			kept: string[];
			/** There are sign-ins whose tokens change each time they are used. */
			signIns: boolean;
			/** The file that lists all of this. */
			marker: string;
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
	// The user may have put `~/.arbor` on another drive with a link. The copy is
	// made on that drive too: a rename doesn't cross drives.
	const target = isLink(to) ? realpathOr(to) : to;
	const work = `${target}${STAGING_SUFFIX}`;
	return {
		from: join(homeDir, CLINE_HOME_DIRECTORY_NAME),
		to,
		target,
		work,
		staging: join(work, "new"),
		replaced: join(work, "replaced"),
		lock: join(work, "lock.db"),
		data: join(to, DATA_DIRECTORY),
		marker: join(to, DATA_DIRECTORY, COPY_MARKER),
	};
}

type CopyPaths = ReturnType<typeof copyPaths>;

function isLink(path: string): boolean {
	try {
		return lstatSync(path).isSymbolicLink();
	} catch {
		return false;
	}
}

function realpathOr(path: string): string {
	try {
		return realpathSync(path);
	} catch {
		return path;
	}
}

/** Whether `data` holds more than what a program leaves there by the way. */
function hasOwnData(data: string): boolean {
	if (isLink(data)) return true;
	const hasFile = (path: string): boolean => {
		try {
			return readdirSync(path, { withFileTypes: true }).some(
				(entry) => !entry.isDirectory() || hasFile(join(path, entry.name)),
			);
		} catch {
			return true;
		}
	};
	if (!existsSync(data)) return false;
	try {
		return readdirSync(data, { withFileTypes: true }).some((entry) => {
			const name = entry.name.replace(/-(?:wal|shm|journal)$/, "");
			if (NOT_YET_DATA.has(name)) return false;
			return !entry.isDirectory() || hasFile(join(data, entry.name));
		});
	} catch {
		return true;
	}
}

/** What the first start found that the user has to know about. */
export interface ForkCopySurroundings {
	/** A Hub that runs Cline's schedules: Cline's, or an earlier Arbor's. */
	clineHub?: { port: number; pid?: number };
	/** Variables that give Arbor and Cline the same file. */
	sharedBy?: string[];
}

/** What the user is told once the copy is made. */
export function describeForkFirstRunCopy(
	result: Omit<
		Extract<ForkFirstRunCopyResult, { status: "copied" }>,
		"status" | "files" | "bytes"
	>,
	{ clineHub, sharedBy = [] }: ForkCopySurroundings = {},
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
	const parts = [
		`Arbor now has its own folder, ${result.to}. Your settings, keys and chats were copied from ${result.from}, which was not changed. From now on Arbor and Cline are separate and can run at the same time.`,
	];
	if (paused.length > 0) {
		parts.push(
			`Paused in Arbor, because Cline still has its own: ${paused.join(", ")}.`,
		);
	}
	if (result.paused.schedules > 0) {
		parts.push(
			"To move a schedule to Arbor, turn it off in Cline, then run `arbor schedule resume <id>` (`arbor schedule list` shows the ids). Cline's schedules run only while Cline's Hub runs, Arbor's only while Arbor's does (`arbor hub start`).",
		);
	}
	if (clineHub) {
		const process = clineHub.pid ? `process ${clineHub.pid}` : "its process";
		parts.push(
			`Cline's Hub, or one that an earlier Arbor started, is running now (port ${clineHub.port}) and goes on running Cline's schedules and chat connectors. What you turn on in Arbor as well would then run twice. To stop that Hub, run \`cline hub stop\` or end ${process}.`,
		);
	}
	if (sharedBy.length > 0) {
		parts.push(
			`Arbor and Cline still share what you set with ${sharedBy.join(", ")}: nothing there was copied or paused.`,
		);
	}
	if (result.signIns) {
		parts.push(
			"Accounts you signed in to with a browser were copied too. If you use one in both programs, one of them may be signed out after a while: sign in there again.",
		);
	}
	const left = [
		...count(
			result.skipped.length,
			"file could not be copied, or not completely",
			"files could not be copied, or not completely",
		),
		...count(
			result.kept.length,
			"was already in Arbor's folder and was kept",
			"were already in Arbor's folder and were kept",
		),
	];
	if (left.length > 0) {
		parts.push(`${left.join("; ")}. The list is in ${result.marker}.`);
	}
	return parts.join(" ");
}

/** What the user is told, once, when Arbor's folder has data of another origin. */
export function describeForkCopyNotMade(paths: {
	from: string;
	to: string;
}): string {
	const data = join(paths.to, DATA_DIRECTORY);
	return `Arbor already has data of its own in ${data}, so nothing was copied from Cline's folder, ${paths.from}. To copy it after all, close Arbor, stop its Hub (\`arbor hub stop\`), rename ${data} and start Arbor again.`;
}

function choosesOwnFolder(env: NodeJS.ProcessEnv): boolean {
	return Boolean(env.CLINE_DIR?.trim() || env.CLINE_DATA_DIR?.trim());
}

/**
 * Whether the first-run copy still has to be made. A few file checks, so it can
 * run at every start. The marker says that it was made. False when the user chose
 * a folder with `CLINE_DIR` or `CLINE_DATA_DIR`, and when Arbor's folder has data
 * of its own.
 */
export function isForkFirstRunCopyNeeded(
	homeDir: string,
	env: NodeJS.ProcessEnv = process.env,
): boolean {
	if (choosesOwnFolder(env)) return false;
	const { from, data, marker } = copyPaths(homeDir);
	return !existsSync(marker) && existsSync(from) && !hasOwnData(data);
}

/** Arbor's folder has data, not from a copy, while Cline's folder is there too. */
function isCopyLeftOut(homeDir: string): boolean {
	if (choosesOwnFolder(process.env)) return false;
	const { from, data, marker } = copyPaths(homeDir);
	return !existsSync(marker) && existsSync(from) && hasOwnData(data);
}

/** The marker's content; undefined when there is none or it can't be read. */
function readMarker(data: string): Record<string, unknown> | undefined {
	try {
		const marker = JSON.parse(readFileSync(join(data, COPY_MARKER), "utf8"));
		return marker && typeof marker === "object" ? marker : undefined;
	} catch {
		return undefined;
	}
}

/**
 * What the user has to be told about the first start, once: whoever made the
 * copy, also a Hub without a window or a window that was closed meanwhile.
 */
export async function takeForkCopyMessage(
	homeDir: string,
	options: { clineHubPort?: number } = {},
): Promise<string | undefined> {
	if (choosesOwnFolder(process.env)) return undefined;
	const { from, to, data, marker } = copyPaths(homeDir);
	if (isCopyLeftOut(homeDir)) {
		await writeMarker(data, {
			copied: false,
			reason: "Arbor's folder had data already",
			at: nowIso(),
		});
		return describeForkCopyNotMade({ from, to });
	}
	const saved = readMarker(data);
	if (saved?.copied !== true || saved.toldAt) return undefined;
	const result = saved as unknown as Extract<
		ForkFirstRunCopyResult,
		{ status: "copied" }
	>;
	const message = describeForkFirstRunCopy(
		{ ...result, from, to, marker },
		{
			clineHub: await findClineHub(from, options.clineHubPort),
			sharedBy: SHARING_VARIABLES.filter((name) => process.env[name]?.trim()),
		},
	);
	// Should this fail, the user is told again: better than not at all.
	await writeMarker(data, { ...saved, toldAt: nowIso() }).catch(
		() => undefined,
	);
	return message;
}

/**
 * Whether a chat came with the copy. Cline has one with the same id, and what is
 * outside the two folders (git refs in the user's project) belongs to both.
 */
export function isFromForkCopy(dataDir: string, startedAt: string): boolean {
	if (!existsSync(join(dataDir, COPY_MARKER))) return false;
	const marker = readMarker(dataDir);
	if (marker?.copied === false) return false;
	// When in doubt it did: then nothing of Cline's is deleted.
	return !(Date.parse(startedAt) > Date.parse(String(marker?.finishedAt)));
}

/** They choose a file or folder for Cline too, whatever its own folder is. */
const SHARING_VARIABLES = [
	"CLINE_DB_DATA_DIR",
	"CLINE_CRON_DB_PATH",
	"CLINE_TASKS_DB_PATH",
	"CLINE_CONNECTORS_DB_PATH",
	"CLINE_CONNECTOR_DATA_DIR",
	"CLINE_CONNECTOR_SETTINGS_PATH",
	"CLINE_SESSION_DATA_DIR",
	"CLINE_TEAM_DATA_DIR",
	"CLINE_PROVIDER_SETTINGS_PATH",
	"CLINE_GLOBAL_SETTINGS_PATH",
	"CLINE_MCP_SETTINGS_PATH",
];

/** The Hub's port in Cline, and in Arbor before it had a folder of its own. */
const CLINE_HUB_PORT = 25463;

/** Only looks: the Hub may be Cline's own, so it is never stopped from here. */
async function findClineHub(
	from: string,
	defaultPort = CLINE_HUB_PORT,
): Promise<ForkCopySurroundings["clineHub"]> {
	let record: { port?: unknown; pid?: unknown } = {};
	try {
		record = JSON.parse(
			readFileSync(join(from, "data/locks/hub/production.json"), "utf8"),
		);
	} catch {
		// It isn't running, or on its usual port.
	}
	for (const port of new Set([
		Number(record.port) || defaultPort,
		defaultPort,
	])) {
		const health = await new Promise<string>((done) => {
			const request = get(
				{ host: "127.0.0.1", port, path: "/health", agent: false },
				(response) => {
					let text = "";
					response.setEncoding("utf8");
					response.on("data", (part) => {
						text += part;
					});
					response.on("end", () => done(text));
					response.on("error", () => done(""));
				},
			);
			request.setTimeout(1_000, () => request.destroy(new Error("timeout")));
			request.on("error", () => done(""));
		});
		if (/"hubId"/.test(health) && !/"product"\s*:\s*"arbor"/.test(health)) {
			const isRecorded = record.port === port && typeof record.pid === "number";
			return { port, pid: isRecorded ? Number(record.pid) : undefined };
		}
	}
	return undefined;
}

/**
 * Begin with an empty folder instead of a copy: the user's choice after a
 * failure. Refused while another process is making the copy.
 */
export async function startForkWithoutCopy(homeDir: string): Promise<void> {
	const paths = copyPaths(homeDir);
	let lock: SqliteDb | undefined;
	let canLock = true;
	try {
		mkdirSync(paths.work, { recursive: true, mode: 0o700 });
		lock = tryLock(paths.lock);
	} catch {
		// No one can copy where not even the lock can be made.
		canLock = false;
	}
	if (canLock && !lock) {
		throw new ForkFirstRunCopyError(
			"Another Arbor window is making the copy right now.",
			paths,
			undefined,
		);
	}
	try {
		if (!isForkFirstRunCopyNeeded(homeDir)) return;
		await writeMarker(paths.data, {
			copied: false,
			reason: "The user chose to start empty",
			at: nowIso(),
		});
		await remove(paths.staging).catch(() => undefined);
	} finally {
		unlock(lock);
	}
	await remove(paths.work).catch(() => undefined);
}

/**
 * Removes what a copy left that was stopped from outside. Leaves it alone when
 * another process is copying.
 */
export async function removeUnfinishedForkCopy(homeDir: string): Promise<void> {
	const paths = copyPaths(homeDir);
	if (!existsSync(paths.work)) return;
	const lock = tryLock(paths.lock);
	if (!lock) return;
	try {
		await restoreReplaced(paths);
		await remove(paths.staging);
	} finally {
		unlock(lock);
	}
	// Not while a copy is needed: see the end of runForkFirstRunCopy.
	if (!isForkFirstRunCopyNeeded(homeDir)) await remove(paths.work);
}

/**
 * Makes the first-run copy when it is needed. Resolves only when `~/.arbor` is
 * ready to use, whoever made the copy; throws {@link ForkFirstRunCopyError}
 * when it could not be made.
 */
export async function runForkFirstRunCopy(
	options: ForkFirstRunCopyOptions,
): Promise<ForkFirstRunCopyResult> {
	const paths = copyPaths(options.homeDir);
	if (!isForkFirstRunCopyNeeded(options.homeDir)) {
		// Left by a process that ended between its last step and cleaning up.
		if (!choosesOwnFolder(process.env)) {
			await removeUnfinishedForkCopy(options.homeDir).catch(() => undefined);
		}
		return isCopyLeftOut(options.homeDir)
			? { status: "has-own-data", from: paths.from, to: paths.to }
			: { status: "not-needed" };
	}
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
		await restoreReplaced(paths);
		await remove(paths.staging);
		const copy = new FolderCopy(paths, options.onProgress);
		const result = await copy.run();
		await moveIntoPlace(paths);
		return {
			status: "copied",
			from: paths.from,
			to: paths.to,
			marker: paths.marker,
			...result,
		};
	} catch (error) {
		let unfinished = "";
		if (lock) {
			unfinished = await remove(paths.staging).then(
				() => " The unfinished copy was removed.",
				() =>
					` The unfinished copy is still in ${paths.work}; the next start removes it.`,
			);
		} else if (!isForkFirstRunCopyNeeded(options.homeDir)) {
			// The process that made the copy removed the lock just before we opened it.
			return { status: "copied-elsewhere" };
		}
		throw new ForkFirstRunCopyError(
			describeFailure(error, paths) + unfinished,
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
	return `Arbor could not copy ${paths.from} to its own folder, ${paths.to}: ${/[.!?]$/.test(reason) ? reason : `${reason}.`} Nothing in ${paths.from} was changed.`;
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
	const unfinished = `${marker}.tmp`;
	await fs.writeFile(unfinished, `${JSON.stringify(content, null, "\t")}\n`);
	await syncToDrive(unfinished);
	await rename(unfinished, marker);
}

/** So that a power cut after the rename doesn't leave empty files in use. */
async function syncToDrive(path: string): Promise<void> {
	const file = await fs.open(path, "r+");
	try {
		await file.sync();
	} finally {
		await file.close();
	}
}

/** Windows can't do this for a folder, and needs no help to keep a rename. */
async function syncFolderToDrive(path: string): Promise<void> {
	if (process.platform === "win32") return;
	const folder = await fs.open(path, "r").catch(() => undefined);
	try {
		await folder?.sync();
	} catch {
		// Not every file system can.
	} finally {
		await folder?.close();
	}
}

/**
 * How the copy is joined with what `~/.arbor` already holds (a skill the user put
 * there). Folders of the same name are joined one level down; what is in both
 * places stays as it is in Arbor's.
 */
async function planMoves(
	staging: string,
	target: string,
): Promise<{ moves: string[]; kept: string[] }> {
	const moves: string[] = [];
	const kept: string[] = [];
	const isFolder = async (path: string) =>
		await fs.lstat(path).then(
			(stats) => stats.isDirectory(),
			() => false,
		);
	for (const name of await fs.readdir(staging)) {
		if (name === DATA_DIRECTORY) continue;
		const here = join(target, name);
		if (!existsSync(here) && !isLink(here)) {
			moves.push(name);
		} else if (
			(await isFolder(here)) &&
			(await isFolder(join(staging, name)))
		) {
			for (const child of await fs.readdir(join(staging, name))) {
				const path = join(name, child);
				const taken = join(target, path);
				(existsSync(taken) || isLink(taken) ? kept : moves).push(path);
			}
		} else {
			kept.push(name);
		}
	}
	return { moves, kept };
}

/**
 * The usual case is one rename. When `~/.arbor` is already there, the rest is
 * moved in first and `data`, with the marker, last: it is what makes the copy
 * count as made.
 */
async function moveIntoPlace(paths: CopyPaths): Promise<void> {
	const { staging, target, replaced } = paths;
	if (existsSync(target)) {
		// An empty folder makes room; one with something in it stays.
		await fs.rmdir(target).catch(() => undefined);
	}
	if (!existsSync(target)) {
		await rename(staging, target);
		await syncFolderToDrive(dirname(target));
		return;
	}
	for (const path of (await planMoves(staging, target)).moves) {
		await rename(join(staging, path), join(target, path));
	}
	const data = join(target, DATA_DIRECTORY);
	// Only logs and the like (see hasOwnData).
	if (existsSync(data)) await rename(data, replaced);
	try {
		await rename(join(staging, DATA_DIRECTORY), data);
	} catch (error) {
		await restoreReplaced(paths);
		throw error;
	}
	await syncFolderToDrive(target);
}

/** Puts back the `data` folder that was moved aside for a copy that didn't come. */
async function restoreReplaced(paths: CopyPaths): Promise<void> {
	const data = join(paths.target, DATA_DIRECTORY);
	if (!existsSync(paths.replaced)) return;
	if (existsSync(data)) await remove(paths.replaced);
	else await fs.rename(paths.replaced, data).catch(() => undefined);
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
	/** Where its bytes are: SQLite keeps `-wal` beside the file, not beside a link. */
	source: string;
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

/**
 * A link stays a link only where the user or a package puts one: a skill or
 * plugin kept elsewhere, and in the user's own work. Anywhere else (`data` on
 * another drive, say) Arbor would go on writing into Cline's data through it, so
 * what it shows is copied.
 */
function staysLink(segments: string[]): boolean {
	return (
		(segments.length > 1 &&
			(segments[0] === "skills" || segments[0] === "plugins")) ||
		(segments.length > 3 && isUserWork(segments))
	);
}

class FolderCopy {
	private readonly directories: DirectoryEntry[] = [];
	private readonly files: FileEntry[] = [];
	private readonly links: string[] = [];
	/** Folders of `data` that a link brought in: a path can be saved either way. */
	private readonly linkedData: Array<{ from: string; to: string }> = [];
	private readonly paused: ForkFirstRunCopyPaused = {
		schedules: 0,
		automaticTasks: 0,
		connectors: 0,
	};
	private readonly skipped: ForkFirstRunCopySkipped[] = [];
	/** What to set again to have automatic tasks as they were. */
	private taskModes: Record<string, string> = {};
	private pausedScheduleFiles = 0;
	private signIns = false;
	private copiedBytes = 0;
	private copiedFiles = 0;
	private readonly from: string;
	private readonly to: string;
	private readonly target: string;
	private readonly staging: string;

	constructor(
		paths: CopyPaths,
		private readonly onProgress: ForkFirstRunCopyOptions["onProgress"],
	) {
		this.from = paths.from;
		this.to = paths.to;
		this.target = paths.target;
		this.staging = paths.staging;
	}

	private skip(path: string, reason: unknown): void {
		this.skipped.push({ path, reason: errorMessage(reason) });
	}

	/** Leaves one thing out and goes on, unless the copy is of no use without it. */
	private skipOrFail(path: string, error: unknown): void {
		if (errorCode(error) === "ENOSPC") throw error;
		if (isEssential(path.split(/[\\/]/))) {
			throw new Error(`${path}: ${errorMessage(error)}`, { cause: error });
		}
		this.skip(path, error);
	}

	async run(): Promise<{
		files: number;
		bytes: number;
		paused: ForkFirstRunCopyPaused;
		skipped: ForkFirstRunCopySkipped[];
		kept: string[];
		signIns: boolean;
	}> {
		const startedAt = nowIso();
		const realFrom = await fs.realpath(this.from);
		await this.scan("", []);
		const to = resolve(this.to);
		const rewrite = new PathRewriter([
			...this.linkedData,
			...[...new Set([resolve(this.from), realFrom])].map((from) => ({
				from,
				to,
			})),
		]);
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
			skipped: this.skipped,
			kept: (await planMoves(this.staging, this.target)).kept,
			signIns: this.signIns,
		};
		// Last: it says that everything before it is there.
		await writeMarker(join(this.staging, DATA_DIRECTORY), {
			copied: true,
			from: this.from,
			startedAt,
			finishedAt: nowIso(),
			...result,
			automaticTaskModes: this.taskModes,
		});
		await syncFolderToDrive(join(this.staging, DATA_DIRECTORY));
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
		if (segments[1] === "db" && REBUILT_DATABASE.test(name)) return true;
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

	/** `parents`: the real folders this one is in, to notice a link that goes round. */
	private async scan(path: string, parents: string[]): Promise<void> {
		const source = join(this.from, path);
		const real = await fs.realpath(source);
		if (parents.includes(real)) {
			this.skip(path, "a link to a folder that it is in");
			return;
		}
		const stats = await fs.stat(source);
		const entries = await fs.readdir(source, { withFileTypes: true });
		this.directories.push({ path, mode: stats.mode & 0o7777 });
		const names = new Set(entries.map((entry) => entry.name));
		for (const entry of entries) {
			const child = path ? join(path, entry.name) : entry.name;
			if (this.isSkipped(child, entry.name)) continue;
			// SQLite's helper files belong to a database, which is copied as a whole.
			const database = entry.name.replace(/-(?:wal|shm|journal)$/, "");
			if (database !== entry.name && names.has(database)) continue;
			if (entry.isSymbolicLink() && staysLink(child.split(/[\\/]/))) {
				this.links.push(child);
				continue;
			}
			try {
				await this.scanEntry(child, entry.isSymbolicLink(), [...parents, real]);
			} catch (error) {
				await this.skipUnlessGone(child, error);
			}
		}
	}

	private async scanEntry(
		path: string,
		isLink: boolean,
		parents: string[],
	): Promise<void> {
		const source = join(this.from, path);
		const stats = await fs.stat(source);
		if (stats.isDirectory()) {
			const segments = path.split(/[\\/]/);
			if (isLink && segments[0] === DATA_DIRECTORY && !isUserWork(segments)) {
				this.linkedData.push({
					from: await fs.realpath(source),
					to: join(resolve(this.to), path),
				});
			}
			await this.scan(path, parents);
		} else if (stats.isFile()) {
			this.files.push({
				path,
				source: isLink ? await fs.realpath(source) : source,
				size: stats.size,
				mode: stats.mode & 0o7777,
				atime: stats.atime,
				mtime: stats.mtime,
			});
		} else {
			this.skip(path, "not a file or a folder");
		}
	}

	/** Cline may be running: what it deleted since the scan is not missing. */
	private async skipUnlessGone(path: string, error: unknown): Promise<void> {
		if (errorCode(error) === "ENOENT") {
			const there = await fs.lstat(join(this.from, path)).then(
				() => true,
				() => false,
			);
			if (!there) return;
		}
		this.skipOrFail(path, error);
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
		const { source } = file;
		const target = join(this.staging, file.path);
		const name = basename(file.path);
		const segments = file.path.split(/[\\/]/);
		const isTheirs = isUserWork(segments);
		let isDatabase = false;
		try {
			await retryWhileBusy(async () => {
				isDatabase = await isSqliteFile(source);
				if (isDatabase) {
					const paused = { ...this.paused };
					const taskModes = { ...this.taskModes };
					try {
						await copyDatabase(source, target);
					} catch (error) {
						if (!isTheirs || !isDamagedDatabase(error)) throw error;
						await fs.copyFile(source, target);
					}
					try {
						if (!isTheirs) this.prepareDatabase(target, segments, rewrite);
					} catch (error) {
						// It is left out, or prepared again: don't count its schedules.
						Object.assign(this.paused, paused);
						this.taskModes = taskModes;
						throw error;
					}
					return;
				}
				if (
					name.endsWith(".json") &&
					!isTheirs &&
					!CHAT_TEXT_FILES.test(name)
				) {
					const change = (text: string) => {
						if (segments[0] === DATA_DIRECTORY && SIGN_IN.test(text)) {
							this.signIns = true;
						}
						return rewrite.json(text);
					};
					if (await copyText(source, target, change)) return;
				} else if (
					name.endsWith(".md") &&
					segments.length > 1 &&
					(segments[0] === "cron" || segments[0] === "tasks")
				) {
					const pause = segments[0] === "cron" && !segments.includes("reports");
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
			});
			if (isDatabase || isEssential(segments)) await syncToDrive(target);
			// The same rights (keys are readable by the user only) and the same times:
			// the search index of the chats goes by them.
			await fs.utimes(target, file.atime, file.mtime);
			await fs.chmod(target, file.mode);
			this.copiedFiles++;
		} catch (error) {
			for (const suffix of ["", "-wal", "-shm", "-journal"]) {
				await remove(target + suffix).catch(() => undefined);
			}
			if (isDatabase && isDamagedDatabase(error)) {
				// As it is, its schedules would run twice and its chats would point into
				// Cline's folder. The original stays where it is.
				this.skip(file.path, `a damaged database (${errorMessage(error)})`);
			} else {
				await this.skipUnlessGone(file.path, error);
			}
		}
	}

	private prepareDatabase(
		path: string,
		segments: string[],
		rewrite: PathRewriter,
	): void {
		const db = loadSqliteDb(path);
		try {
			db.exec("BEGIN IMMEDIATE;");
			const reports = new Set<string>();
			rewriteDatabasePaths(db, rewrite, (reason) => reports.add(reason));
			if (segments[0] === DATA_DIRECTORY && segments[1] === "db") {
				this.pauseInDatabase(db);
			}
			db.exec("COMMIT;");
			for (const reason of reports) this.skip(segments.join(sep), reason);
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

		// A one-off schedule that has run stays "enabled"; it won't run again.
		const oneOff = has("cron_specs", "last_run_at")
			? "(trigger_kind <> 'one_off' OR last_run_at IS NULL)"
			: "1";
		for (const [table, live] of [
			["cron_specs", `enabled = 1 AND removed = 0 AND ${oneOff}`],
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
			const live = db
				.prepare(
					"SELECT scope_key AS scope, mode FROM agenda_task_automation WHERE mode <> 'manual'",
				)
				.all();
			for (const { scope, mode } of live) {
				this.taskModes[String(scope)] = String(mode);
			}
			this.paused.automaticTasks += live.length;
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
				.catch((cause) => this.skipUnlessGone(path, cause));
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
				// Its bytes will do when no one is writing it; a live database is never
				// copied as a file.
				if (isWal || isDamagedDatabase(error)) throw error;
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
	const db = loadSqliteDb(target);
	try {
		db.prepare("SELECT count(*) AS n FROM sqlite_master").get();
		db.exec("PRAGMA wal_checkpoint(TRUNCATE);");
	} finally {
		db.close?.();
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

/** A saved refresh token, also in JSON that is a string in JSON. */
const SIGN_IN = /refresh_?token\\*"\s*:\s*\\*"[^"\\]/i;

const PATH_COLUMN = /(?:^|_)(?:path|cwd|root|dir|directory|folder|project)$/;
const JSON_COLUMN = /_json$/;

/** `report` is told of a path that the database didn't let us change. */
function rewriteDatabasePaths(
	db: SqliteDb,
	rewrite: PathRewriter,
	report: (reason: string) => void,
): void {
	for (const table of listTables(db)) {
		const columns = listColumns(db, table);
		const byRowid = hasRowid(db, table, columns);
		for (const column of columns) {
			const isPath = PATH_COLUMN.test(column);
			if (!isPath && !JSON_COLUMN.test(column)) continue;
			const [t, c] = [quote(table), quote(column)];
			const rows = db
				.prepare(
					`SELECT ${byRowid ? "rowid AS id," : "DISTINCT"} ${c} AS value FROM ${t} WHERE ${rewrite.patterns.map(() => `${c} LIKE ?`).join(" OR ")}`,
				)
				.all(...rewrite.patterns);
			// Without row numbers: every row that has this very text.
			const update = db.prepare(
				`UPDATE ${t} SET ${c} = ? WHERE ${byRowid ? "rowid" : `${c} COLLATE BINARY`} = ?`,
			);
			for (const { id, value } of rows) {
				if (typeof value !== "string") continue;
				const changed = isPath ? rewrite.path(value) : rewrite.json(value);
				if (changed === value) continue;
				try {
					update.run(changed, byRowid ? id : value);
				} catch (error) {
					if (
						!/constraint/i.test(`${errorCode(error)} ${errorMessage(error)}`)
					) {
						throw error;
					}
					report(
						`copied, but a path in ${table}.${column} still leads to the old folder (${errorMessage(error)})`,
					);
				}
			}
		}
	}
}

/** False for a table made WITHOUT ROWID, or with a column of that name. */
function hasRowid(db: SqliteDb, table: string, columns: string[]): boolean {
	if (columns.some((column) => column.toLowerCase() === "rowid")) return false;
	try {
		db.prepare(`SELECT rowid FROM ${quote(table)} LIMIT 0`).all();
		return true;
	} catch (error) {
		if (/no such column/i.test(errorMessage(error))) return false;
		throw error;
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

	/** For SQL's LIKE: finds every text that a rule could change, and more. */
	readonly patterns: string[];

	constructor(roots: Array<{ from: string; to: string }>) {
		this.patterns = [
			...new Set(
				// LIKE knows upper and lower case only in ASCII.
				roots.map(({ from }) => `%${basename(from).replace(/[^ -~]+/g, "%")}%`),
			),
		];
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
		this.rules = roots.map(({ from: root, to }) => ({
			to,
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
		const changed = this.apply(
			parts.frontmatter,
			"frontmatter",
			(path) => path,
		);
		return parts.before + changed + parts.after;
	}

	private apply(
		text: string,
		kind: "path" | "json" | "frontmatter",
		encode: (path: string) => string,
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
					if (process.platform === "win32") {
						// As many backslashes as the old path had: JSON can be a string in JSON.
						const runs = old.match(/\\+/g)?.map((run) => run.length);
						const separator = runs ? "\\".repeat(Math.min(...runs)) : "/";
						return before + rule.to.replaceAll("\\", separator);
					}
					return before + encode(rule.to);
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
 * files again when it starts. A file without frontmatter never runs: the Hub needs
 * its `workspaceRoot`.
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
