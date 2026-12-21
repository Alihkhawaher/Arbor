// Fork: a session reopened after a restart runs in a new process. Its row must say so, or the stale-session check
// takes it (and the subagents it starts, which copy its process id) for dead and marks them failed mid-turn.
import { mkdtempSync, rmSync } from "node:fs";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { SqliteSessionStore } from "../../services/storage/sqlite-session-store";
import { SessionSource } from "../../types/common";
import { FileSessionService } from "./file-session-service";
import { CoreSessionService } from "./session-service";

const require = createRequire(import.meta.url);
const sqliteAvailable = (() => {
	try {
		require("node:sqlite");
		return true;
	} catch {
		return false;
	}
})();

/** A process id that is not running. */
const GONE_PID = 999_999_999;

describe("a reopened session's process", () => {
	const tempDirs: string[] = [];
	const stores: SqliteSessionStore[] = [];
	afterEach(() => {
		for (const store of stores.splice(0)) store.close?.();
		for (const dir of tempDirs.splice(0))
			rmSync(dir, { recursive: true, force: true });
	});

	const services = {
		file: () => {
			const dir = mkdtempSync(join(tmpdir(), "fork-pid-file-"));
			tempDirs.push(dir);
			return new FileSessionService(dir);
		},
		sqlite: () => {
			const dbDir = mkdtempSync(join(tmpdir(), "fork-pid-db-"));
			const sessionsDir = mkdtempSync(join(tmpdir(), "fork-pid-sessions-"));
			tempDirs.push(dbDir, sessionsDir);
			const store = new SqliteSessionStore({ sessionsDir: dbDir });
			stores.push(store);
			return new CoreSessionService(store, {
				sessionArtifactsDir: sessionsDir,
			});
		},
	};

	for (const [name, make] of Object.entries(services)) {
		const test = name === "sqlite" && !sqliteAvailable ? it.skip : it;
		test(`${name}: a turn in a new process is not taken for dead`, async () => {
			const service = make();
			// Saved by a process that has ended (VS Code before its restart).
			await service.createRootSessionWithArtifacts({
				sessionId: "reopened",
				source: SessionSource.VSCODE,
				pid: GONE_PID,
				status: "idle",
				interactive: true,
				provider: "made-up",
				model: "made-up",
				cwd: "/made-up",
				workspaceRoot: "/made-up",
				enableTools: true,
				enableSpawn: true,
				enableTeams: false,
				prompt: "say: hello",
			});

			// Reopened: its next turn runs here.
			await service.recordSessionPid("reopened", process.pid);
			await service.updateSessionStatus("reopened", "running");
			expect(await service.reconcileDeadSessions()).toBe(0);
			const row = (await service.listSessions(10)).find(
				(r) => r.sessionId === "reopened",
			);
			expect(row).toMatchObject({ status: "running", pid: process.pid });
			expect(service.readSessionManifest("reopened")?.pid).toBe(process.pid);
		});

		test(`${name}: without a process id, a dead one is still found`, async () => {
			const service = make();
			await service.createRootSessionWithArtifacts({
				sessionId: "dead",
				source: SessionSource.VSCODE,
				pid: GONE_PID,
				interactive: true,
				provider: "made-up",
				model: "made-up",
				cwd: "/made-up",
				workspaceRoot: "/made-up",
				enableTools: true,
				enableSpawn: true,
				enableTeams: false,
				prompt: "say: hello",
			});
			await service.updateSessionStatus("dead", "running");
			expect(await service.reconcileDeadSessions()).toBe(1);
		});
	}
});
