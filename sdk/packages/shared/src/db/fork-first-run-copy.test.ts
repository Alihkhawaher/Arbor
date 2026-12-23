import { spawn, spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import * as fs from "node:fs";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
	describeForkFirstRunCopy,
	ForkFirstRunCopyError,
	isForkFirstRunCopyNeeded,
	isFromForkCopy,
	removeUnfinishedForkCopy,
	runForkFirstRunCopy,
	startForkWithoutCopy,
	takeForkCopyMessage,
} from "./fork-first-run-copy";
import { ensureSessionSchema, loadSqliteDb, type SqliteDb } from "./sqlite-db";

const statfs = vi.hoisted(() => ({
	free: undefined as number | undefined,
	/** Files that can't be read, by the end of their path. */
	locked: [] as string[],
}));
vi.mock("node:fs/promises", async (original) => {
	const real = await original<typeof import("node:fs/promises")>();
	const refuse = (path: unknown) => {
		if (statfs.locked.some((end) => String(path).endsWith(end))) {
			throw Object.assign(new Error("EACCES: permission denied"), {
				code: "EACCES",
			});
		}
	};
	return {
		...real,
		open: async (path: string, ...rest: [string]) => {
			refuse(path);
			return await real.open(path, ...rest);
		},
		readdir: async (path: string, options: { withFileTypes: true }) => {
			refuse(path);
			return await real.readdir(path, options);
		},
		statfs: async (path: string) =>
			statfs.free === undefined
				? await real.statfs(path)
				: { bavail: statfs.free, bsize: 1 },
	};
});

const windows = process.platform === "win32";
let home: string;
let cline: string;
let arbor: string;
const open: SqliteDb[] = [];

function write(root: string, path: string, content: string | object): string {
	const file = join(root, path);
	fs.mkdirSync(join(file, ".."), { recursive: true });
	fs.writeFileSync(
		file,
		typeof content === "string" ? content : JSON.stringify(content, null, 2),
	);
	return file;
}

function read(path: string): string {
	return fs.readFileSync(join(arbor, path), "utf8");
}

/** What `runForkFirstRunCopy` reports when it made a copy. */
async function copy() {
	const result = await runForkFirstRunCopy({ homeDir: home });
	if (result.status !== "copied") throw new Error(result.status);
	return result;
}

/** What the user is told; no Hub of this PC gets into it. */
const told = (clineHubPort = 1) => takeForkCopyMessage(home, { clineHubPort });

/** Calls a function of the built package in a process of its own; returns the status. */
async function runBuilt(runtime: string, name: string): Promise<string> {
	const built = new URL("../../dist/db/index.js", import.meta.url).href;
	const script = write(
		home,
		`${name}.mjs`,
		`import { ${name} as run } from ${JSON.stringify(built)};
		console.log((await run(${JSON.stringify(name === "runForkFirstRunCopy" ? { homeDir: home } : home)}))?.status ?? "done");`,
	);
	return await new Promise((done) => {
		const child = spawn(runtime, [script]);
		let out = "";
		child.stdout.on("data", (data) => {
			out += data;
		});
		child.stderr.on("data", (data) => {
			if (!String(data).includes("ExperimentalWarning")) out += data;
		});
		child.on("error", (error) => done(error.message));
		child.on("close", () => done(out.trim()));
	});
}

/** The extension runs in Node, the CLI and the Hub in Bun. */
const hasBun = spawnSync("bun", ["--version"]).status === 0;
const runtimes = [process.execPath, ...(hasBun ? ["bun"] : [])];

function link(target: string, path: string): void {
	fs.mkdirSync(join(path, ".."), { recursive: true });
	fs.symlinkSync(target, path, windows ? "junction" : "dir");
}

/**
 * Every file and folder with its content and time. `-shm` is SQLite's shared
 * memory: any reader of an open database uses it, and Windows locks it.
 */
function snapshot(root: string, withShm = true): Record<string, string> {
	const result: Record<string, string> = {};
	const visit = (path: string) => {
		for (const entry of fs.readdirSync(join(root, path), {
			withFileTypes: true,
		})) {
			const child = join(path, entry.name);
			const stats = fs.lstatSync(join(root, child));
			if (entry.isDirectory()) {
				result[child] = "folder";
				visit(child);
			} else if (entry.isFile() && (withShm || !entry.name.endsWith("-shm"))) {
				const hash = createHash("sha256")
					.update(fs.readFileSync(join(root, child)))
					.digest("hex");
				result[child] = `${stats.mtimeMs} ${stats.mode} ${hash}`;
			}
		}
	};
	visit("");
	return result;
}

function database(path: string, wal = true): SqliteDb {
	const db = loadSqliteDb(join(cline, path));
	if (wal) db.exec("PRAGMA journal_mode = WAL;");
	open.push(db);
	return db;
}

function insertSession(db: SqliteDb, id: string, status = "completed"): void {
	const folder = join(cline, "data", "sessions", id);
	db.prepare(
		`INSERT INTO sessions (session_id, source, pid, started_at, status, interactive,
			provider, model, cwd, workspace_root, enable_tools, enable_spawn,
			enable_teams, metadata_json, transcript_path, hook_path, messages_path, updated_at)
		VALUES (?, 'vscode', ?, 't', ?, 1, 'p', 'm', ?, ?, 1, 1, 1, ?, '', ?, ?, 't')`,
	).run(
		id,
		process.pid,
		status,
		join(cline, "data", "workspaces", "chat"),
		"/work/shop",
		JSON.stringify({ title: `about ${cline}`, file: join(cline, "data", "x") }),
		join(folder, "hooks.jsonl"),
		join(folder, `${id}.messages.json`),
	);
}

function closeAll(): void {
	for (const db of open.splice(0)) db.close?.();
}

function query(path: string, sql: string): Record<string, unknown>[] {
	const db = loadSqliteDb(join(arbor, path));
	try {
		return db.prepare(sql).all();
	} finally {
		db.close?.();
	}
}

beforeEach(() => {
	home = fs.mkdtempSync(join(tmpdir(), "arbor-first-run-"));
	cline = join(home, ".cline");
	arbor = join(home, ".arbor");
	vi.stubEnv("CLINE_DIR", "");
	vi.stubEnv("CLINE_DATA_DIR", "");
	statfs.free = undefined;
	statfs.locked = [];
});

afterEach(() => {
	closeAll();
	vi.unstubAllEnvs();
	fs.rmSync(home, { recursive: true, force: true, maxRetries: 5 });
});

describe("first-run copy", () => {
	it("copies once and leaves ~/.cline as it was", async () => {
		write(cline, "data/globalState.json", { mode: "act" });
		write(cline, "data/secrets.json", { apiKey: "made-up" });
		write(cline, "skills/tidy/SKILL.md", "# Tidy\n");
		insertSessions("one");
		closeAll();
		const before = snapshot(cline);

		expect(isForkFirstRunCopyNeeded(home)).toBe(true);
		const result = await runForkFirstRunCopy({ homeDir: home });

		expect(result.status).toBe("copied");
		expect(snapshot(cline)).toEqual(before);
		expect(read("data/secrets.json")).toContain("made-up");
		expect(read("skills/tidy/SKILL.md")).toBe("# Tidy\n");
		expect(fs.existsSync(`${arbor}.copying`)).toBe(false);

		write(cline, "data/globalState.json", { mode: "plan" });
		expect(await runForkFirstRunCopy({ homeDir: home })).toEqual({
			status: "not-needed",
		});
		expect(read("data/globalState.json")).toContain("act");
	});

	it("does nothing without ~/.cline", async () => {
		expect(await runForkFirstRunCopy({ homeDir: home })).toEqual({
			status: "not-needed",
		});
		expect(fs.readdirSync(home)).toEqual([]);
	});

	it.each([
		"CLINE_DIR",
		"CLINE_DATA_DIR",
	])("does nothing when %s is set", async (name) => {
		write(cline, "data/globalState.json", {});
		vi.stubEnv(name, join(home, "mine"));
		expect(await runForkFirstRunCopy({ homeDir: home })).toEqual({
			status: "not-needed",
		});
		expect(fs.existsSync(arbor)).toBe(false);
	});

	it("starts over after a copy that stopped half way", async () => {
		write(cline, "data/globalState.json", { complete: true });
		write(home, ".arbor.copying/new/data/globalState.json", "{ half");
		write(home, ".arbor.copying/new/data/deleted-since.json", "{}");

		expect((await runForkFirstRunCopy({ homeDir: home })).status).toBe(
			"copied",
		);
		expect(read("data/globalState.json")).toContain("complete");
		expect(fs.existsSync(join(arbor, "data/deleted-since.json"))).toBe(false);
	});

	it("copies once when two start together", async () => {
		for (let n = 0; n < 200; n++) write(cline, `data/tasks/${n}/a.json`, { n });
		const results = await Promise.all([
			runForkFirstRunCopy({ homeDir: home }),
			runForkFirstRunCopy({ homeDir: home }),
			runForkFirstRunCopy({ homeDir: home }),
		]);
		expect(results.map((result) => result.status).sort()).toEqual([
			"copied",
			"copied-elsewhere",
			"copied-elsewhere",
		]);
		expect(fs.readdirSync(join(arbor, "data/tasks"))).toHaveLength(200);
		expect(fs.existsSync(`${arbor}.copying`)).toBe(false);
	});

	it("keeps what is already in ~/.arbor and adds the rest", async () => {
		write(arbor, "skills/mine/SKILL.md", "mine");
		write(cline, "skills/theirs/SKILL.md", "theirs");
		write(cline, "rules/a.md", "rule");
		write(cline, "data/globalState.json", {});
		expect((await runForkFirstRunCopy({ homeDir: home })).status).toBe(
			"copied",
		);
		expect(read("skills/mine/SKILL.md")).toBe("mine");
		expect(read("skills/theirs/SKILL.md")).toBe("theirs");
		expect(read("rules/a.md")).toBe("rule");
		expect(fs.existsSync(join(arbor, "data/globalState.json"))).toBe(true);
	});

	it("reports what it kept because both had it", async () => {
		write(arbor, "skills/tidy/SKILL.md", "mine");
		write(cline, "skills/tidy/SKILL.md", "theirs");
		write(cline, "data/globalState.json", {});
		const result = await copy();
		expect(read("skills/tidy/SKILL.md")).toBe("mine");
		expect(result.kept).toEqual([join("skills", "tidy")]);
		expect(JSON.parse(fs.readFileSync(result.marker, "utf8")).kept).toEqual(
			result.kept,
		);
		expect(describeForkFirstRunCopy(result)).toContain(result.marker);
	});

	it("isn't cancelled by a log file that was there first", async () => {
		write(arbor, "data/logs/arbor.log", "started");
		write(arbor, "data/machine-id", "x");
		fs.mkdirSync(join(arbor, "data/settings"));
		write(cline, "data/globalState.json", { mode: "act" });
		await copy();
		expect(read("data/globalState.json")).toContain("act");
		expect(fs.existsSync(`${arbor}.copying`)).toBe(false);
	});

	it("never writes over data of Arbor's own, and says so once", async () => {
		write(arbor, "data/globalState.json", { mine: true });
		write(cline, "data/globalState.json", { theirs: true });
		const result = await runForkFirstRunCopy({ homeDir: home });
		expect(result).toEqual({ status: "has-own-data", from: cline, to: arbor });
		expect(await told()).toContain("nothing was copied");
		expect(await told()).toBeUndefined();
		expect(read("data/globalState.json")).toContain("mine");
		expect(await runForkFirstRunCopy({ homeDir: home })).toEqual({
			status: "not-needed",
		});
	});

	it("cleans up what a process left that ended just before it did", async () => {
		write(cline, "data/globalState.json", {});
		await copy();
		write(`${arbor}.copying`, "replaced/logs/old.log", "x");
		write(`${arbor}.copying`, "new/skills/tidy/SKILL.md", "x");
		await runForkFirstRunCopy({ homeDir: home });
		expect(fs.existsSync(`${arbor}.copying`)).toBe(false);
		expect(read("data/globalState.json")).toBe("{}");
	});

	it("works when ~/.arbor is a link to another place", async () => {
		fs.mkdirSync(join(home, "other-drive"));
		link(join(home, "other-drive"), arbor);
		write(cline, "data/globalState.json", {});
		await copy();
		expect(fs.lstatSync(arbor).isSymbolicLink()).toBe(true);
		expect(fs.existsSync(join(home, "other-drive/data/globalState.json"))).toBe(
			true,
		);
	});

	it("copies once when two processes start together", async () => {
		for (let n = 0; n < 200; n++) write(cline, `data/tasks/${n}/a.json`, { n });
		const start = () => runBuilt(process.execPath, "runForkFirstRunCopy");
		const said = await Promise.all([start(), start()]);
		expect(said.filter((status) => status === "copied")).toHaveLength(1);
		expect(
			said.every((status) =>
				["copied", "copied-elsewhere", "not-needed"].includes(status),
			),
			said.join(),
		).toBe(true);
		expect(fs.readdirSync(join(arbor, "data/tasks"))).toHaveLength(200);
	});

	it("marks a folder without data as done too", async () => {
		write(cline, "skills/tidy/SKILL.md", "x");
		await runForkFirstRunCopy({ homeDir: home });
		expect(isForkFirstRunCopyNeeded(home)).toBe(false);
	});
});

describe("what is copied", () => {
	it("leaves logs, caches, locks and running programs' files behind", async () => {
		const left = [
			"data/logs/cline.log",
			"data/cache/models.json",
			"data/locks/hub/production.json",
			"data/connectors/telegram/bot.json",
			"data/settings/a.json.lock",
			"worktrees/x/file.txt",
			"service.log",
		];
		const copied = [
			"data/connectors/telegram/bot.threads.json",
			"data/connectors/settings.json",
			"data/workspaces/chat/yarn.lock",
			"data/workspaces/chat/notes.log",
			"plugins/p/package-lock.json",
		];
		for (const path of [...left, ...copied]) write(cline, path, "{}");
		const queue = database("data/db/hub-production-events.db");
		queue.exec("CREATE TABLE hub_events (seq INTEGER);");
		closeAll();

		await runForkFirstRunCopy({ homeDir: home });
		for (const path of left) {
			expect(fs.existsSync(join(arbor, path)), path).toBe(false);
		}
		for (const path of copied) {
			expect(fs.existsSync(join(arbor, path)), path).toBe(true);
		}
		expect(fs.readdirSync(join(arbor, "data/db"))).toEqual([]);
	});

	it("keeps times and rights", async () => {
		const file = write(cline, "data/secrets.json", "{}");
		fs.chmodSync(file, 0o600);
		const time = new Date("2026-01-02T03:04:05.000Z");
		fs.utimesSync(file, time, time);
		await runForkFirstRunCopy({ homeDir: home });
		const copy = fs.statSync(join(arbor, "data/secrets.json"));
		expect(copy.mtimeMs).toBe(time.getTime());
		if (!windows) expect(copy.mode & 0o777).toBe(0o600);
	});

	it("points a link into the old folder at the new one", async () => {
		write(cline, "skills/real/SKILL.md", "real");
		write(home, "elsewhere/SKILL.md", "outside");
		const type = windows ? "junction" : "dir";
		fs.symlinkSync(
			join(cline, "skills/real"),
			join(cline, "skills/alias"),
			type,
		);
		fs.symlinkSync(
			join(home, "elsewhere"),
			join(cline, "skills/outside"),
			type,
		);
		await runForkFirstRunCopy({ homeDir: home });
		expect(fs.realpathSync(join(arbor, "skills/alias"))).toBe(
			fs.realpathSync(join(arbor, "skills/real")),
		);
		expect(read("skills/outside/SKILL.md")).toBe("outside");
		expect(fs.lstatSync(join(arbor, "skills/outside")).isSymbolicLink()).toBe(
			true,
		);
	});

	it.each([
		"data",
		"data/db",
		"data/sessions",
		"cron",
		"skills",
	])("copies what is behind a link at %s, and leaves Cline's data alone", async (path) => {
		insertSessions("one");
		closeAll();
		write(cline, "cron/a.cron.md", "---\nschedule: x\n---\nHello\n");
		write(cline, "skills/tidy/SKILL.md", "x");
		const outside = join(home, "elsewhere", path);
		fs.mkdirSync(join(outside, ".."), { recursive: true });
		fs.renameSync(join(cline, path), outside);
		link(outside, join(cline, path));
		const before = snapshot(join(home, "elsewhere"));

		await copy();

		expect(fs.lstatSync(join(arbor, path)).isSymbolicLink()).toBe(false);
		expect(snapshot(join(home, "elsewhere"))).toEqual(before);
		const [row] = query("data/db/sessions.db", "SELECT * FROM sessions");
		expect(row?.messages_path).toBe(
			join(arbor, "data/sessions/one/one.messages.json"),
		);
		expect(read("data/sessions/one/one.messages.json")).toBe("{}");
		expect(read("cron/a.cron.md")).toContain("enabled: false");
		fs.rmSync(arbor, { recursive: true });
		expect(snapshot(join(home, "elsewhere"))).toEqual(before);
	});

	it("stops at a link that goes round", async () => {
		write(cline, "data/globalState.json", {});
		link(join(cline, "data"), join(cline, "data/tasks/round"));
		const result = await copy();
		expect(result.skipped).toEqual([
			{
				path: join("data", "tasks", "round"),
				reason: "a link to a folder that it is in",
			},
		]);
	});

	it.each(
		runtimes,
	)("never deletes through a link in an unfinished copy (%s)", async (runtime) => {
		write(cline, "data/globalState.json", {});
		write(home, "elsewhere/precious.txt", "x");
		link(join(home, "elsewhere"), `${arbor}.copying/new/skills/outside`);
		expect(await runBuilt(runtime, "removeUnfinishedForkCopy")).toBe("done");
		// The lock stays while a copy is needed: another process may wait for it.
		expect(fs.readdirSync(`${arbor}.copying`)).toEqual(["lock.db"]);
		expect(fs.existsSync(join(home, "elsewhere/precious.txt"))).toBe(true);

		// The same for one that a copy finds when it starts, with data behind a link.
		link(join(home, "elsewhere"), `${arbor}.copying/new/skills/outside`);
		fs.renameSync(join(cline, "data"), join(home, "data"));
		link(join(home, "data"), join(cline, "data"));
		expect(await runBuilt(runtime, "runForkFirstRunCopy")).toBe("copied");
		expect(fs.existsSync(join(home, "elsewhere/precious.txt"))).toBe(true);
		expect(fs.lstatSync(join(arbor, "data")).isSymbolicLink()).toBe(false);
		expect(fs.readdirSync(join(home, "data"))).toEqual(["globalState.json"]);
	});

	it("leaves out what can't be read, and reports it", async () => {
		write(cline, "data/globalState.json", {});
		write(cline, "data/tasks/1/a.json", "{}");
		write(cline, "data/tasks/2/a.json", "{}");
		write(cline, "hooks/deep/x", "x");
		statfs.locked = [join("tasks", "1", "a.json"), join("hooks", "deep")];
		const result = await copy();
		expect(result.skipped.map((file) => file.path).sort()).toEqual([
			join("data", "tasks", "1", "a.json"),
			join("hooks", "deep"),
		]);
		expect(read("data/tasks/2/a.json")).toBe("{}");
		expect(describeForkFirstRunCopy(result)).toContain(
			"2 files could not be copied",
		);
		expect(JSON.parse(fs.readFileSync(result.marker, "utf8")).skipped).toEqual(
			result.skipped,
		);
	});

	it.each([
		"data/secrets.json",
		"data/settings/providers.json",
		"data/arbor/vault.db",
	])("makes no copy without %s", async (path) => {
		write(cline, path, "{}");
		statfs.locked = [join(path)];
		await expect(copy()).rejects.toThrow("EACCES");
		expect(fs.existsSync(arbor)).toBe(false);
		statfs.locked = [];
		await copy();
	});

	it("says that sign-ins may end only when some were copied", async () => {
		write(cline, "data/settings/providers.json", {
			auth: { refreshToken: "" },
		});
		expect(describeForkFirstRunCopy(await copy())).not.toContain("signed in");
		fs.rmSync(arbor, { recursive: true });
		write(cline, "data/secrets.json", {
			codex: JSON.stringify({ refresh_token: "made-up" }),
		});
		expect(describeForkFirstRunCopy(await copy())).toContain("signed in");
	});
});

function insertSessions(...ids: string[]): SqliteDb {
	const db = database("data/db/sessions.db");
	ensureSessionSchema(db);
	for (const id of ids) {
		insertSession(db, id);
		write(cline, `data/sessions/${id}/${id}.messages.json`, "{}");
	}
	return db;
}

describe("databases", () => {
	it("copies a database that is open and being written", async () => {
		const db = insertSessions("one", "two");
		db.exec("BEGIN IMMEDIATE;");
		insertSession(db, "unfinished");
		const before = snapshot(cline, false);

		await runForkFirstRunCopy({ homeDir: home });

		const after = snapshot(cline, false);
		db.exec("COMMIT;");
		expect(
			query(
				"data/db/sessions.db",
				"SELECT session_id FROM sessions ORDER BY 1",
			),
		).toEqual([{ session_id: "one" }, { session_id: "two" }]);
		for (const name of ["", "-wal"]) {
			const key = join("data", "db", `sessions.db${name}`);
			expect(after[key]?.split(" ")[2]).toBe(before[key]?.split(" ")[2]);
		}
	});

	it.each([
		[["", "-wal"]],
		[["", "-wal", "-shm"]],
	])("recovers a database whose program crashed, leaving %j", async (suffixes) => {
		const db = insertSessions("one");
		const file = join(cline, "data/db/sessions.db");
		for (const suffix of suffixes) {
			// Windows locks a part of `-shm` while it is in use: empty, as good as any.
			if (suffix === "-shm" && windows) {
				fs.writeFileSync(join(home, "crashed-shm"), Buffer.alloc(32768));
			} else {
				fs.copyFileSync(file + suffix, join(home, `crashed${suffix}`));
			}
		}
		db.close?.();
		open.length = 0;
		fs.rmSync(join(cline, "data/db"), { recursive: true });
		fs.mkdirSync(join(cline, "data/db"));
		for (const suffix of suffixes) {
			fs.copyFileSync(join(home, `crashed${suffix}`), file + suffix);
		}
		// With `-shm` there it looks open, so SQLite reads it and sets that file up.
		const withShm = suffixes.length === 2;
		const before = snapshot(cline, withShm);

		await runForkFirstRunCopy({ homeDir: home });
		expect(snapshot(cline, withShm)).toEqual(before);
		expect(
			query("data/db/sessions.db", "SELECT count(*) AS n FROM sessions"),
		).toEqual([{ n: 1 }]);
	});

	it("leaves a damaged database out, except in the user's work", async () => {
		const bytes = `SQLite format 3\0${"broken".repeat(50)}`;
		write(cline, "data/arbor/memory.db", bytes);
		write(cline, "data/workspaces/chat/theirs.db", bytes);
		const result = await copy();
		expect(result.skipped).toEqual([
			{
				path: join("data", "arbor", "memory.db"),
				reason: expect.stringContaining("a damaged database"),
			},
		]);
		expect(fs.existsSync(join(arbor, "data/arbor/memory.db"))).toBe(false);
		expect(read("data/workspaces/chat/theirs.db")).toBe(bytes);
	});

	it("leaves out a database that is damaged half way", async () => {
		const db = insertSessions();
		for (let n = 0; n < 300; n++) insertSession(db, `s${n}`);
		closeAll();
		const file = join(cline, "data/db/sessions.db");
		const bytes = fs.readFileSync(file);
		bytes.fill(0xff, 4096 * 3, bytes.length - 4096);
		fs.writeFileSync(file, bytes);
		const result = await copy();
		expect(result.skipped.map((skipped) => skipped.path)).toEqual([
			join("data", "db", "sessions.db"),
		]);
		expect(fs.readdirSync(join(arbor, "data/db"))).toEqual([]);
	});

	it("changes saved paths into the old folder, and only those", async () => {
		const db = insertSessions("one");
		db.prepare("UPDATE sessions SET workspace_root = ?").run(
			join(cline, "worktrees", "w1"),
		);
		closeAll();
		await runForkFirstRunCopy({ homeDir: home });
		const [row] = query("data/db/sessions.db", "SELECT * FROM sessions");
		const messages = join(arbor, "data/sessions/one/one.messages.json");
		expect(row?.messages_path).toBe(messages);
		expect(fs.existsSync(messages)).toBe(true);
		expect(row?.hook_path).toBe(join(arbor, "data/sessions/one/hooks.jsonl"));
		expect(row?.cwd).toBe(join(arbor, "data/workspaces/chat"));
		// Checkouts stay where they are, and so do paths to them.
		expect(row?.workspace_root).toBe(join(cline, "worktrees", "w1"));
		expect(JSON.parse(String(row?.metadata_json))).toEqual({
			title: `about ${cline}`,
			file: join(arbor, "data", "x"),
		});
	});

	it("shows a session that is open in Cline as stopped", async () => {
		const db = insertSessions();
		insertSession(db, "open", "running");
		await runForkFirstRunCopy({ homeDir: home });
		expect(query("data/db/sessions.db", "SELECT pid FROM sessions")).toEqual([
			{ pid: 0 },
		]);
	});
});

describe("saved paths in files", () => {
	it("changes settings and leaves chats and the user's work alone", async () => {
		const inside = join(cline, "data", "sessions", "a");
		const text = JSON.stringify({
			inside,
			[inside]: true,
			slashes: inside.replaceAll("\\", "/"),
			folder: cline,
			sibling: `${cline}-backup`,
			sentence: `look in ${inside}`,
			project: join(home, "shop", ".cline", "rules"),
			worktree: join(cline, "worktrees", "w"),
		});
		write(cline, "data/settings/trusted-workspaces.json", text);
		write(cline, "data/sessions/a/a.messages.json", text);
		write(cline, "data/workspaces/chat/config.json", text);
		await runForkFirstRunCopy({ homeDir: home });

		const moved = join(arbor, "data", "sessions", "a");
		expect(JSON.parse(read("data/settings/trusted-workspaces.json"))).toEqual({
			inside: moved,
			[moved]: true,
			slashes: moved.replaceAll("\\", "/"),
			folder: arbor,
			sibling: `${cline}-backup`,
			sentence: `look in ${inside}`,
			project: join(home, "shop", ".cline", "rules"),
			worktree: join(cline, "worktrees", "w"),
		});
		expect(read("data/sessions/a/a.messages.json")).toBe(text);
		expect(read("data/workspaces/chat/config.json")).toBe(text);
	});

	it("changes them in JSON inside JSON when ~/.cline is a link", async () => {
		const real = join(home, "elsewhere", "cline-data");
		fs.mkdirSync(join(home, "elsewhere"));
		const inner = JSON.stringify({ file: join(real, "data", "x") });
		write(real, "data/settings/a.json", { inner });
		link(real, cline);
		await copy();
		const outer = JSON.parse(read("data/settings/a.json"));
		expect(JSON.parse(outer.inner)).toEqual({ file: join(arbor, "data", "x") });
	});

	it.each([
		["", "the folder"],
		["data", "its data folder"],
	])("changes real paths in databases when ~/.cline/%s is a link", async (path) => {
		insertSessions("one", "two");
		closeAll();
		const real = join(home, "elsewhere", "Daten-ä");
		fs.mkdirSync(join(real, ".."));
		fs.renameSync(join(cline, path), real);
		link(real, join(cline, path));
		const inReal = (...parts: string[]) =>
			join(real, ...(path ? [] : ["data"]), ...parts);
		const db = loadSqliteDb(inReal("db", "sessions.db"));
		db.prepare(
			"UPDATE sessions SET messages_path = ?, metadata_json = ? WHERE session_id = 'two'",
		).run(
			inReal("sessions", "two", "two.messages.json"),
			JSON.stringify({ file: inReal("x") }),
		);
		db.close?.();
		await copy();
		const rows = query(
			"data/db/sessions.db",
			"SELECT session_id AS id, messages_path, metadata_json FROM sessions ORDER BY id",
		);
		expect(rows.map((row) => row.messages_path)).toEqual(
			["one", "two"].map((id) =>
				join(arbor, "data", "sessions", id, `${id}.messages.json`),
			),
		);
		expect(JSON.parse(String(rows[1]?.metadata_json)).file).toBe(
			join(arbor, "data", "x"),
		);
	});

	it("changes them in a table without row numbers", async () => {
		const old = join(cline, "data", "x");
		const db = database("data/db/other.db");
		db.exec(
			"CREATE TABLE places (name TEXT PRIMARY KEY, root_path TEXT COLLATE NOCASE) WITHOUT ROWID;",
		);
		const insert = db.prepare("INSERT INTO places VALUES (?, ?)");
		insert.run("a", old);
		insert.run("b", old);
		insert.run("c", "/work");
		closeAll();
		await copy();
		expect(
			query("data/db/other.db", "SELECT root_path AS p FROM places").map(
				(row) => row.p,
			),
		).toEqual([join(arbor, "data", "x"), join(arbor, "data", "x"), "/work"]);
	});

	it("reports a path that the database doesn't let it change", async () => {
		const db = database("data/db/other.db");
		db.exec("CREATE TABLE places (root_path TEXT UNIQUE);");
		const insert = db.prepare("INSERT INTO places VALUES (?)");
		insert.run(join(cline, "x"));
		insert.run(join(arbor, "x"));
		closeAll();
		const result = await copy();
		expect(result.skipped).toEqual([
			{
				path: join("data", "db", "other.db"),
				reason: expect.stringContaining("places.root_path"),
			},
		]);
		expect(fs.existsSync(join(arbor, "data/db/other.db"))).toBe(true);
	});
});

describe("schedules, automatic tasks and chat connectors", () => {
	it("pauses them in the copy and not in Cline", async () => {
		const daily = `---\nschedule: "0 9 * * *"\nworkspaceRoot: ${join(cline, "schedules")}\n---\nSay hello\n`;
		const file = write(cline, "cron/daily.cron.md", daily);
		write(cline, "cron/off.cron.md", "---\r\nenabled: true\r\n---\r\nX\r\n");
		write(cline, "cron/reports/r1.md", "---\nrun: 1\n---\nDone\n");
		const cron = database("data/db/cron.db");
		cron.exec(`
			CREATE TABLE cron_specs (spec_id TEXT, enabled INTEGER, removed INTEGER, trigger_kind TEXT, last_run_at TEXT);
			CREATE TABLE cron_runs (run_id TEXT, status TEXT);
			INSERT INTO cron_specs VALUES ('daily', 1, 0, 'schedule', 't'), ('gone', 1, 1, 'schedule', NULL), ('once', 1, 0, 'one_off', NULL), ('done', 1, 0, 'one_off', 't');
			INSERT INTO cron_runs VALUES ('r1', 'done'), ('r2', 'queued'), ('r3', 'running');
		`);
		const tasks = database("data/db/tasks.db");
		tasks.exec(`
			CREATE TABLE agenda_task_automation (scope_key TEXT PRIMARY KEY, mode TEXT);
			INSERT INTO agenda_task_automation VALUES ('global', 'unattended');
		`);
		const connectors = database("data/db/connectors.db");
		connectors.exec(`
			CREATE TABLE connector_connections (channel TEXT, enabled INTEGER);
			INSERT INTO connector_connections VALUES ('telegram', 1);
		`);

		const result = await runForkFirstRunCopy({ homeDir: home });

		expect(result).toMatchObject({
			paused: { schedules: 2, automaticTasks: 1, connectors: 1 },
		});
		expect(read("cron/daily.cron.md")).toBe(
			`---\nenabled: false\nschedule: "0 9 * * *"\nworkspaceRoot: ${join(arbor, "schedules")}\n---\nSay hello\n`,
		);
		expect(read("cron/off.cron.md")).toContain("enabled: false");
		expect(read("cron/reports/r1.md")).not.toContain("enabled");
		expect(
			query("data/db/cron.db", "SELECT DISTINCT enabled FROM cron_specs"),
		).toEqual([{ enabled: 0 }]);
		expect(
			query("data/db/cron.db", "SELECT status FROM cron_runs ORDER BY run_id"),
		).toEqual([
			{ status: "done" },
			{ status: "cancelled" },
			{ status: "cancelled" },
		]);
		expect(
			query("data/db/tasks.db", "SELECT mode FROM agenda_task_automation"),
		).toEqual([{ mode: "manual" }]);
		expect(
			query(
				"data/db/connectors.db",
				"SELECT enabled FROM connector_connections",
			),
		).toEqual([{ enabled: 0 }]);
		expect(fs.readFileSync(file, "utf8")).toBe(daily);
		expect(
			cron.prepare("SELECT sum(enabled) AS n FROM cron_specs").get(),
		).toEqual({ n: 4 });
		const marker = JSON.parse(read("data/arbor/copied-from-cline.json"));
		expect(marker.automaticTaskModes).toEqual({ global: "unattended" });
	});
});

describe("when it can't be made", () => {
	it("says how much space is missing and leaves no half copy", async () => {
		write(cline, "data/globalState.json", {});
		statfs.free = 1024;
		const failure = await runForkFirstRunCopy({ homeDir: home }).catch(
			(error) => error,
		);
		expect(failure).toBeInstanceOf(ForkFirstRunCopyError);
		expect(failure.message).toMatch(/needs 101 MB and 1 MB is free/);
		expect(fs.existsSync(arbor)).toBe(false);
		expect(fs.existsSync(join(`${arbor}.copying`, "new"))).toBe(false);

		statfs.free = undefined;
		expect((await runForkFirstRunCopy({ homeDir: home })).status).toBe(
			"copied",
		);
	});

	it("can start with an empty folder instead", async () => {
		write(cline, "data/globalState.json", {});
		// Not while another process copies.
		fs.mkdirSync(`${arbor}.copying`);
		const lock = loadSqliteDb(join(`${arbor}.copying`, "lock.db"));
		lock.exec("BEGIN EXCLUSIVE;");
		await expect(startForkWithoutCopy(home)).rejects.toThrow("Another Arbor");
		expect(fs.existsSync(arbor)).toBe(false);
		await removeUnfinishedForkCopy(home);
		expect(fs.existsSync(`${arbor}.copying`)).toBe(true);
		lock.close?.();

		await startForkWithoutCopy(home);
		expect(isForkFirstRunCopyNeeded(home)).toBe(false);
		expect(fs.existsSync(`${arbor}.copying`)).toBe(false);
		expect(fs.existsSync(join(arbor, "data/globalState.json"))).toBe(false);
	});
});

describe("what the user is told", () => {
	beforeEach(() => {
		write(cline, "data/globalState.json", {});
		write(cline, "cron/a.cron.md", "---\nschedule: x\n---\nHello\n");
	});

	it("is told once, whoever made the copy", async () => {
		// As the Hub does: it copies and tells nobody.
		await copy();
		const message = await told();
		expect(message).toContain("1 schedule");
		expect(message).toContain("arbor schedule resume");
		expect(message).toContain("only while Cline's Hub runs");
		expect(message).not.toContain("earlier Arbor");
		expect(await told()).toBeUndefined();
		// The rest of the marker stays.
		expect(isFromForkCopy(join(arbor, "data"), "2020-01-01T00:00:00Z")).toBe(
			true,
		);
	});

	it.each([
		["Cline's", {}, true],
		["Arbor's own", { product: "arbor" }, false],
	])("says how to stop a Hub that runs: %s", async (_name, answer, isTold) => {
		const server = createServer((request, response) => {
			response.end(
				request.url === "/health"
					? JSON.stringify({ ok: true, hubId: "hub_1", ...answer })
					: "",
			);
		});
		await new Promise<void>((done) => server.listen(0, "127.0.0.1", done));
		const { port } = server.address() as AddressInfo;
		try {
			write(cline, "data/locks/hub/production.json", { port, pid: 4321 });
			await copy();
			const message = await told();
			for (const part of ["cline hub stop", "process 4321", String(port)]) {
				expect(message?.includes(part)).toBe(isTold);
			}
		} finally {
			server.close();
		}
	});

	it("names the variables that still give both the same file", async () => {
		vi.stubEnv("CLINE_CRON_DB_PATH", join(home, "cron.db"));
		await copy();
		expect(await told()).toContain("CLINE_CRON_DB_PATH");
	});

	it("knows which chats came with the copy", async () => {
		const data = join(arbor, "data");
		const [before, after] = ["2020-01-01T00:00:00Z", "2100-01-01T00:00:00Z"];
		expect(isFromForkCopy(data, before)).toBe(false);
		await copy();
		expect(isFromForkCopy(data, before)).toBe(true);
		expect(isFromForkCopy(data, "?")).toBe(true);
		expect(isFromForkCopy(data, after)).toBe(false);
		fs.writeFileSync(join(data, "arbor/copied-from-cline.json"), "{");
		expect(isFromForkCopy(data, after)).toBe(true);
	});
});
