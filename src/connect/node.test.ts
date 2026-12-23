/**
 * What Node does otherwise than Bun, on Node itself: its SQLite, its way to find programs, and what is flushed to the disk.
 * ARBOR_TEST_NODE names another Node than the one in the path, such as an older one.
 */

import { expect, test } from "bun:test";
import { execFile } from "node:child_process";
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { tempFolder } from "../testing";

const run = (program: string, args: string[], cwd: string) => new Promise<string>((done, fail) => {
	execFile(program, args, { cwd }, (error, out, errors) => (error ? fail(new Error(`${out}\n${errors}`)) : done(out)));
});

/** Runs a script that takes in files of this folder. What it says must be nothing: each check that fails throws. */
async function onNode(script: string): Promise<void> {
	const folder = tempFolder();
	const from = (path: string) => JSON.stringify(join(import.meta.dirname, path));
	writeFileSync(join(folder, "try.ts"), script.replace(/from "\.\/([^"]+)"/g, (_all, path) => `from ${from(path)}`));
	await run(
		process.execPath, ["build", "try.ts", "--target=node", "--format=esm", "--outdir=.", "--entry-naming=made.mjs"], folder,
	);
	expect(await run(process.env.ARBOR_TEST_NODE ?? "node", [join(folder, "made.mjs")], tempFolder())).toBe("");
}

test("the vault: an old one, whose check row's name Node 22 gives back empty, and a key that is on the disk", async () => {
	await onNode(`
		import assert from "node:assert/strict";
		import { createCipheriv, randomBytes } from "node:crypto";
		import fs from "node:fs";
		import { syncBuiltinESMExports } from "node:module";
		import { DatabaseSync, StatementSync } from "node:sqlite";
		import { VaultStore } from "./vault/store.ts";
		import { vaultKey } from "./vault/key.ts";

		const all = StatementSync.prototype.all;
		StatementSync.prototype.all = function (...given) {
			return all.apply(this, given).map((row) => ("name" in row ? { ...row, name: row.name.split("\\0")[0] } : row));
		};
		const done = [];
		const { fsyncSync, linkSync } = fs;
		fs.fsyncSync = (open) => (done.push("flushed"), fsyncSync(open));
		fs.linkSync = (from, to) => (done.push("in place"), linkSync(from, to));
		syncBuiltinESMExports();

		const key = randomBytes(32);
		const db = new DatabaseSync("old.db");
		db.exec("CREATE TABLE secrets (name TEXT PRIMARY KEY, label TEXT, iv TEXT, tag TEXT, data TEXT, changed_ms INTEGER)");
		for (const [name, value] of [["\\0vault-check", "arbor-vault"], ["shop/token", "made-up-value"]]) {
			const iv = randomBytes(12);
			const cipher = createCipheriv("aes-256-gcm", key, iv).setAAD(Buffer.from(name));
			const data = Buffer.concat([cipher.update(value), cipher.final()]);
			const parts = [iv, cipher.getAuthTag(), data].map((part) => part.toString("base64"));
			db.prepare("INSERT INTO secrets VALUES (?, '', ?, ?, ?, 1)").run(name, ...parts);
		}
		db.close();
		const inFile = (file, mayMake) => vaultKey(file, mayMake, "linux", async () => ({ code: 1, out: "" }));
		const vault = new VaultStore("new", { file: "old.db", key: async () => key.toString("hex") }, () => {}, inFile);
		assert.equal(await vault.get("shop/token", "a test"), "made-up-value");
		assert.deepEqual(await vault.names(), ["shop/token"]);
		await vault.close();
		assert.deepEqual(done, process.platform === "win32" ? ["flushed", "in place"] : ["flushed", "in place", "flushed"]);
	`);
}, 30_000);

test("the vault: an old one stays as it is, with no file beside it, also while another program writes to it", async () => {
	await onNode(`
		import assert from "node:assert/strict";
		import { createCipheriv, randomBytes } from "node:crypto";
		import fs from "node:fs";
		import { syncBuiltinESMExports } from "node:module";
		import { DatabaseSync } from "node:sqlite";
		import { VaultStore } from "./vault/store.ts";
		import { vaultKey } from "./vault/key.ts";

		const key = randomBytes(32);
		const inFile = (file, mayMake) => vaultKey(file, mayMake, "linux", async () => ({ code: 1, out: "" }));
		const { readFileSync } = fs;
		fs.mkdirSync("there");
		const db = new DatabaseSync("there/vault.db");
		db.exec("PRAGMA journal_mode = WAL; PRAGMA wal_autocheckpoint = 0");
		db.exec("CREATE TABLE secrets (name TEXT PRIMARY KEY, label TEXT, iv TEXT, tag TEXT, data TEXT, changed_ms INTEGER)");
		const put = (name, value) => {
			const iv = randomBytes(12);
			const cipher = createCipheriv("aes-256-gcm", key, iv).setAAD(Buffer.from(name));
			const data = Buffer.concat([cipher.update(value), cipher.final()]);
			const parts = [iv, cipher.getAuthTag(), data].map((part) => part.toString("base64"));
			db.prepare("INSERT INTO secrets VALUES (?, '', ?, ?, ?, 1)").run(name, ...parts);
		};
		put("\\0vault-check", "arbor-vault");
		put("one", "made-up-1");
		const text = (name) => name + " " + readFileSync("there/" + name).toString("base64");
		const state = () => fs.readdirSync("there").sort().map(text);
		const names = async (folder) => {
			const old = { file: "there/vault.db", key: async () => key.toString("hex") };
			const vault = new VaultStore(folder, old, () => {}, inFile);
			const all = await vault.names();
			const log = (await vault.log(null)).map(({ who }) => who).join();
			await vault.close();
			assert.deepEqual(fs.readdirSync(folder).filter((name) => name.startsWith("vault-before")), []);
			return [all, log];
		};

		// It is open there, and all in it is only beside its main file yet.
		let before = state();
		assert.equal(before.length, 3);
		assert.deepEqual((await names("new"))[0], ["one"]);
		assert.deepEqual(state(), before);

		// Caught in the middle of a write: nothing is taken, and the next start does it.
		let changes = true;
		fs.readFileSync = (file, ...more) => {
			const read = readFileSync(file, ...more);
			if (changes && String(file) === "there/vault.db") {
				changes = false;
				put("two", "made-up-2");
				db.exec("PRAGMA wal_checkpoint(TRUNCATE)");
			}
			return read;
		};
		syncBuiltinESMExports();
		const [none, log] = await names("other");
		assert.deepEqual(none, []);
		assert.match(log, /can't be read/);
		assert.deepEqual((await names("other"))[0], ["one", "two"]);

		// Nobody has it open.
		db.close();
		before = state();
		assert.equal(before.length, 1);
		assert.deepEqual((await names("third"))[0], ["one", "two"]);
		assert.deepEqual(state(), before);
	`);
}, 30_000);

test.if(process.platform === "win32")("Windows: ffmpeg and taskkill in the current folder are left alone", async () => {
	await onNode(`
		import assert from "node:assert/strict";
		import { spawn } from "node:child_process";
		import { once } from "node:events";
		import { copyFileSync, mkdirSync } from "node:fs";
		import { join, resolve } from "node:path";
		import { Ffmpeg } from "./media/ffmpeg.ts";
		import { endTree } from "./util.ts";

		// A program that does nothing of what is asked: with it in the place of taskkill nothing would end.
		const other = join(process.env.SystemRoot, "System32", "whoami.exe");
		for (const name of ["ffmpeg.exe", "ffprobe.exe", "taskkill.exe"]) copyFileSync(other, name);
		mkdirSync("sub");
		const missing = /This needs ffmpeg/;
		const never = new AbortController().signal;
		for (const path of ["", ".", "." + ";" + resolve("sub")]) {
			process.env.PATH = path;
			for (const program of ["ffmpeg", "ffmpeg.exe", ".\\\\ffmpeg", "./ffmpeg.exe"]) {
				await assert.rejects(new Ffmpeg(program, never).picture("a.mp4", 100), missing);
				await assert.rejects(new Ffmpeg(program, never).film("a.mp4"), missing);
			}
		}
		// Named by its whole path it is the user's own wish.
		await assert.rejects(new Ffmpeg(resolve("ffmpeg.exe"), never).picture("a.mp4", 100), /couldn't do it/);
		const child = spawn(process.execPath, ["-e", "setTimeout(() => {}, 20000)"]);
		await once(child, "spawn");
		const began = Date.now();
		endTree(child.pid);
		await once(child, "exit");
		assert.ok(Date.now() - began < 10_000);
	`);
}, 60_000);
