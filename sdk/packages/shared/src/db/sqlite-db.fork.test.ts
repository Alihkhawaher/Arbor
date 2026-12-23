// Fork: loadSqliteDb's readOnly option, which Arbor's session memory page opens the memory with.
import { existsSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { loadSqliteDb } from "./sqlite-db";

describe("loadSqliteDb readOnly", () => {
	let dir: string;
	beforeEach(() => {
		dir = mkdtempSync(join(tmpdir(), "sqlite-read-only-"));
	});
	afterEach(() => rmSync(dir, { recursive: true, force: true }));

	it("reads a file that exists and can't change it", () => {
		const file = join(dir, "a.db");
		const writer = loadSqliteDb(file);
		writer.exec("CREATE TABLE t (n INTEGER); INSERT INTO t VALUES (1)");
		writer.close?.();
		const reader = loadSqliteDb(file, { readOnly: true });
		expect(reader.prepare("SELECT n FROM t").get()?.n).toBe(1);
		expect(() => reader.exec("INSERT INTO t VALUES (2)")).toThrow(/readonly/i);
		reader.close?.();
	});

	it("creates neither the file nor its folder", () => {
		const file = join(dir, "missing", "a.db");
		expect(() => loadSqliteDb(file, { readOnly: true })).toThrow();
		expect(existsSync(join(dir, "missing"))).toBe(false);
	});
});
