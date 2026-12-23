import {
	mkdirSync,
	mkdtempSync,
	readFileSync,
	utimesSync,
	writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { getCliBuildInfo } from "../utils/common";
import { createCliLoggerAdapter, shutdownCliLoggerAdapters } from "./adapter";
import { logCliProcessError } from "./errors";

const envKeys = [
	"CLINE_DATA_DIR",
	"CLINE_LOG_PATH",
	"CLINE_LOG_LEVEL",
	"CLINE_LOG_NAME",
	"CLINE_LOG_ENABLED",
] as const;

function withEnvSnapshot(): Record<
	(typeof envKeys)[number],
	string | undefined
> {
	return {
		CLINE_DATA_DIR: process.env.CLINE_DATA_DIR,
		CLINE_LOG_PATH: process.env.CLINE_LOG_PATH,
		CLINE_LOG_LEVEL: process.env.CLINE_LOG_LEVEL,
		CLINE_LOG_NAME: process.env.CLINE_LOG_NAME,
		CLINE_LOG_ENABLED: process.env.CLINE_LOG_ENABLED,
	};
}

function restoreEnv(
	snapshot: Record<(typeof envKeys)[number], string | undefined>,
): void {
	for (const key of envKeys) {
		const value = snapshot[key];
		if (value === undefined) {
			delete process.env[key];
			continue;
		}
		process.env[key] = value;
	}
}

const commandName = getCliBuildInfo().name;

describe("createCliLoggerAdapter", () => {
	afterEach(() => {
		shutdownCliLoggerAdapters();
		vi.restoreAllMocks();
	});

	it("resolves default runtime config from data dir", () => {
		const snapshot = withEnvSnapshot();
		const dataDir = mkdtempSync(join(tmpdir(), `${commandName}-log-test-`));
		process.env.CLINE_DATA_DIR = dataDir;
		delete process.env.CLINE_LOG_PATH;
		delete process.env.CLINE_LOG_LEVEL;
		delete process.env.CLINE_LOG_NAME;
		delete process.env.CLINE_LOG_ENABLED;

		try {
			const adapter = createCliLoggerAdapter({ runtime: "cli" });
			expect(adapter.runtimeConfig.destination).toBe(
				join(dataDir, "logs", `${commandName}.log`),
			);
			expect(adapter.runtimeConfig.level).toBe("info");
			expect(adapter.runtimeConfig.name).toBe(`${commandName}.cli`);
			expect(adapter.runtimeConfig.enabled).toBe(true);
		} finally {
			restoreEnv(snapshot);
		}
	});

	it("uses provided runtime config in rpc runtime", () => {
		const adapter = createCliLoggerAdapter({
			runtime: "rpc-runtime",
			runtimeConfig: {
				destination: "/tmp/custom-runtime.log",
				level: "warn",
				name: "custom-runtime",
				enabled: false,
			},
		});

		expect(adapter.runtimeConfig.destination).toBe("/tmp/custom-runtime.log");
		expect(adapter.runtimeConfig.level).toBe("warn");
		expect(adapter.runtimeConfig.name).toBe("custom-runtime");
		expect(adapter.runtimeConfig.enabled).toBe(false);
	});

	it("maps core logger metadata with error payload", () => {
		const dataDir = mkdtempSync(join(tmpdir(), `${commandName}-log-test-`));
		const snapshot = withEnvSnapshot();
		process.env.CLINE_DATA_DIR = dataDir;
		process.env.CLINE_LOG_ENABLED = "0";
		try {
			const adapter = createCliLoggerAdapter({ runtime: "cli" });
			expect(() => {
				adapter.core.error?.("runtime error", {
					error: new Error("boom"),
					sessionId: "s1",
				});
			}).not.toThrow();
		} finally {
			restoreEnv(snapshot);
		}
	});

	it("writes process-level errors to the CLI log", () => {
		const snapshot = withEnvSnapshot();
		const dataDir = mkdtempSync(join(tmpdir(), `${commandName}-process-log-`));
		process.env.CLINE_DATA_DIR = dataDir;
		delete process.env.CLINE_LOG_PATH;
		delete process.env.CLINE_LOG_LEVEL;
		delete process.env.CLINE_LOG_NAME;
		delete process.env.CLINE_LOG_ENABLED;

		try {
			logCliProcessError(
				"unhandledRejection",
				new Error("message schema validation failed"),
			);

			const logPath = join(dataDir, "logs", `${commandName}.log`);
			const log = readFileSync(logPath, "utf8");
			expect(log).toContain("CLI process error");
			expect(log).toContain("unhandledRejection");
			expect(log).toContain("message schema validation failed");
		} finally {
			restoreEnv(snapshot);
		}
	});

	it("truncates stale log files older than two days on startup", () => {
		const snapshot = withEnvSnapshot();
		const dataDir = mkdtempSync(join(tmpdir(), `${commandName}-log-test-`));
		const logPath = join(dataDir, "logs", `${commandName}.log`);
		process.env.CLINE_DATA_DIR = dataDir;
		delete process.env.CLINE_LOG_PATH;
		delete process.env.CLINE_LOG_LEVEL;
		delete process.env.CLINE_LOG_NAME;
		delete process.env.CLINE_LOG_ENABLED;

		try {
			mkdirSync(dirname(logPath), { recursive: true });
			writeFileSync(logPath, "old log contents", "utf8");
			const staleDate = new Date(Date.now() - 3 * 24 * 60 * 60 * 1000);
			utimesSync(logPath, staleDate, staleDate);

			createCliLoggerAdapter({ runtime: "cli" });
			expect(readFileSync(logPath, "utf8")).toBe("");
		} finally {
			restoreEnv(snapshot);
		}
	});

	it("falls back when log destination path is not writable", () => {
		const snapshot = withEnvSnapshot();
		const unwritablePath = mkdtempSync(
			join(tmpdir(), `${commandName}-log-dir-as-file-`),
		);
		delete process.env.CLINE_DATA_DIR;
		process.env.CLINE_LOG_PATH = unwritablePath;
		delete process.env.CLINE_LOG_LEVEL;
		delete process.env.CLINE_LOG_NAME;
		delete process.env.CLINE_LOG_ENABLED;

		const stderrWriteSpy = vi
			.spyOn(process.stderr, "write")
			.mockImplementation(() => true);
		try {
			expect(() => {
				const adapter = createCliLoggerAdapter({ runtime: "cli" });
				adapter.core.log("fallback path test");
			}).not.toThrow();
		} finally {
			stderrWriteSpy.mockRestore();
			restoreEnv(snapshot);
		}
	});

	it("uses process stderr fallback for cli runtime", () => {
		const snapshot = withEnvSnapshot();
		const unwritablePath = mkdtempSync(
			join(tmpdir(), `${commandName}-log-dir-as-file-`),
		);
		delete process.env.CLINE_DATA_DIR;
		process.env.CLINE_LOG_PATH = unwritablePath;
		delete process.env.CLINE_LOG_LEVEL;
		delete process.env.CLINE_LOG_NAME;
		delete process.env.CLINE_LOG_ENABLED;

		const stderrWriteSpy = vi
			.spyOn(process.stderr, "write")
			.mockImplementation(() => true);
		try {
			const adapter = createCliLoggerAdapter({ runtime: "cli" });
			adapter.core.log("fallback process stderr");

			expect(stderrWriteSpy).toHaveBeenCalledWith(
				expect.stringContaining("fallback process stderr"),
			);
		} finally {
			stderrWriteSpy.mockRestore();
			restoreEnv(snapshot);
		}
	});

	it("writes a line at once, with its fields and error", () => {
		const snapshot = withEnvSnapshot();
		const dataDir = mkdtempSync(join(tmpdir(), `${commandName}-line-test-`));
		process.env.CLINE_DATA_DIR = dataDir;
		delete process.env.CLINE_LOG_PATH;
		delete process.env.CLINE_LOG_LEVEL;
		delete process.env.CLINE_LOG_NAME;
		delete process.env.CLINE_LOG_ENABLED;

		try {
			const adapter = createCliLoggerAdapter({
				runtime: "cli",
				component: "line-test",
			}).child({ turn: 2 });
			adapter.core.debug("below the level");
			adapter.core.log("careful", { severity: "warn", sessionId: "s1" });
			const circular: Record<string, unknown> = {};
			circular.self = circular;
			adapter.core.log("points to itself", { circular });
			adapter.core.error?.("failed", { error: new Error("boom") });

			const lines = readFileSync(
				join(dataDir, "logs", `${commandName}.log`),
				"utf8",
			)
				.trim()
				.split("\n")
				.map((line) => JSON.parse(line));
			expect(lines).toMatchObject([
				{
					level: 40,
					name: `${commandName}.cli`,
					component: "line-test",
					turn: 2,
					sessionId: "s1",
					msg: "careful",
				},
				{ level: 30, msg: "points to itself" },
				{ level: 50, msg: "failed", err: { type: "Error", message: "boom" } },
			]);
			expect(lines[0]).not.toHaveProperty("severity");
		} finally {
			restoreEnv(snapshot);
		}
	});

	it("closes cli loggers cleanly during shutdown", async () => {
		const snapshot = withEnvSnapshot();
		const dataDir = mkdtempSync(join(tmpdir(), `${commandName}-close-test-`));
		process.env.CLINE_DATA_DIR = dataDir;
		delete process.env.CLINE_LOG_PATH;
		delete process.env.CLINE_LOG_LEVEL;
		delete process.env.CLINE_LOG_NAME;
		delete process.env.CLINE_LOG_ENABLED;

		try {
			const adapter = createCliLoggerAdapter({
				runtime: "cli",
				component: "close-test",
			});
			adapter.core.log("shutdown logging");

			expect(() => shutdownCliLoggerAdapters()).not.toThrow();

			const logPath = join(dataDir, "logs", `${commandName}.log`);
			expect(readFileSync(logPath, "utf8")).toContain("shutdown logging");
		} finally {
			restoreEnv(snapshot);
		}
	});

	it("clears log cleanup timers during shutdown", () => {
		const snapshot = withEnvSnapshot();
		const dataDir = mkdtempSync(join(tmpdir(), `${commandName}-timer-test-`));
		process.env.CLINE_DATA_DIR = dataDir;
		delete process.env.CLINE_LOG_PATH;
		delete process.env.CLINE_LOG_LEVEL;
		delete process.env.CLINE_LOG_NAME;
		delete process.env.CLINE_LOG_ENABLED;

		const clearIntervalSpy = vi.spyOn(globalThis, "clearInterval");
		try {
			createCliLoggerAdapter({
				runtime: "cli",
				component: "timer-test",
			});

			shutdownCliLoggerAdapters();

			expect(clearIntervalSpy).toHaveBeenCalled();
		} finally {
			clearIntervalSpy.mockRestore();
			restoreEnv(snapshot);
		}
	});
});
