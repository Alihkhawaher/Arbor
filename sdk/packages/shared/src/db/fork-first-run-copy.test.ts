import { createHash } from "node:crypto";
import * as fs from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
	ForkFirstRunCopyError,
	isForkFirstRunCopyNeeded,
	runForkFirstRunCopy,
	startForkWithoutCopy,
} from "./fork-first-run-copy";
import { ensureSessionSchema, loadSqliteDb, type SqliteDb } from "./sqlite-db";

const statfs = vi.hoisted(() => ({ free: undefined as number | undefined }));
vi.mock("node:fs/promises", async (original) => {
	const real = await original<typeof import("node:fs/promises")>();
	return {
		...real,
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

/** Every file and folder with its content and time. */
function snapshot(root: string): Record<string, string> {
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
			} else if (entry.isFile() && !entry.name.endsWith("-shm")) {
				// `-shm` is SQLite's shared memory: any reader of an open database
				// uses it, and Windows locks it.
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
		expect(read("rules/a.md")).toBe("rule");
		expect(fs.existsSync(join(arbor, "data/globalState.json"))).toBe(true);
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
		const before = snapshot(cline);

		await runForkFirstRunCopy({ homeDir: home });

		const after = snapshot(cline);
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

	it("recovers a database whose program crashed", async () => {
		const db = insertSessions("one");
		const file = join(cline, "data/db/sessions.db");
		for (const suffix of ["", "-wal"]) {
			fs.copyFileSync(file + suffix, join(home, `crashed${suffix}`));
		}
		db.close?.();
		open.length = 0;
		fs.rmSync(join(cline, "data/db"), { recursive: true });
		fs.mkdirSync(join(cline, "data/db"));
		for (const suffix of ["", "-wal"]) {
			fs.copyFileSync(join(home, `crashed${suffix}`), file + suffix);
		}
		const before = snapshot(cline);

		await runForkFirstRunCopy({ homeDir: home });
		expect(snapshot(cline)).toEqual(before);
		expect(
			query("data/db/sessions.db", "SELECT count(*) AS n FROM sessions"),
		).toEqual([{ n: 1 }]);
	});

	it("copies a damaged database as it is", async () => {
		const bytes = `SQLite format 3\0${"broken".repeat(50)}`;
		write(cline, "data/arbor/memory.db", bytes);
		await runForkFirstRunCopy({ homeDir: home });
		expect(read("data/arbor/memory.db")).toBe(bytes);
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
});

describe("schedules, automatic tasks and chat connectors", () => {
	it("pauses them in the copy and not in Cline", async () => {
		const daily = `---\nschedule: "0 9 * * *"\nworkspaceRoot: ${join(cline, "schedules")}\n---\nSay hello\n`;
		const file = write(cline, "cron/daily.cron.md", daily);
		write(cline, "cron/off.cron.md", "---\r\nenabled: true\r\n---\r\nX\r\n");
		write(cline, "cron/reports/r1.md", "---\nrun: 1\n---\nDone\n");
		const cron = database("data/db/cron.db");
		cron.exec(`
			CREATE TABLE cron_specs (spec_id TEXT, enabled INTEGER, removed INTEGER, trigger_kind TEXT);
			CREATE TABLE cron_runs (run_id TEXT, status TEXT);
			INSERT INTO cron_specs VALUES ('daily', 1, 0, 'schedule'), ('gone', 1, 1, 'schedule'), ('once', 1, 0, 'one_off');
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
		).toEqual({ n: 3 });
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
		await startForkWithoutCopy(home);
		expect(isForkFirstRunCopyNeeded(home)).toBe(false);
		expect(fs.existsSync(join(arbor, "data/globalState.json"))).toBe(false);
	});
});
