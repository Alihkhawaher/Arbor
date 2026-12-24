import { afterEach, expect, test } from "bun:test";
import { execFile } from "node:child_process";
import { createCipheriv, randomBytes } from "node:crypto";
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, renameSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { openConnect } from "../index";
import { type Run, vaultKey } from "./key";
import { type OldVault, VaultStore } from "./store";

const SECRET = "made-up-secret-1234567890";
const open: VaultStore[] = [];
const folders: string[] = [];
const ending: (() => void)[] = [];
/** Only then Bun lets go of a closed database's files. */
const letGo = () => (globalThis as unknown as { Bun: { gc(now: boolean): void } }).Bun.gc(true);
afterEach(async () => {
	for (const end of ending.splice(0)) end();
	for (const vault of open.splice(0)) await vault.close();
	letGo();
	for (const folder of folders.splice(0)) rmSync(folder, { recursive: true, force: true, maxRetries: 5 });
});

function folder(): string {
	const made = mkdtempSync(join(tmpdir(), "arbor-vault-"));
	folders.push(made);
	return made;
}

/** With the key in a file, as on a server: the system's own store has its own test. */
const inFile: typeof vaultKey = (file, mayMake) => vaultKey(file, mayMake, "linux", async () => ({ code: 1, out: "" }));

function vault(at: string, old?: OldVault): VaultStore {
	const made = new VaultStore(at, old, () => {}, inFile);
	open.push(made);
	return made;
}

test("a secret comes back, in another program too, and stands nowhere as it is", async () => {
	const at = folder();
	const first = vault(at);
	await first.set("provider/one/key", SECRET, "the settings");
	expect(await first.get("provider/one/key", "requests to One")).toBe(SECRET);
	expect(await vault(at).get("provider/one/key", "the command line")).toBe(SECRET);
	expect(await first.names()).toEqual(["provider/one/key"]);
	for (const file of readdirSync(at)) expect(readFileSync(join(at, file)).includes(SECRET)).toBe(false);
	await first.set("provider/one/key", null, "the settings");
	expect(await first.get("provider/one/key", "requests to One")).toBeNull();
});

test("a sealed text opens only by its own name, and no secret passes for one", async () => {
	const at = folder();
	const one = vault(at);
	const text = await one.sealed("mcp one", SECRET);
	expect(Buffer.from(text, "base64").includes(SECRET)).toBe(false);
	expect(await vault(at).unsealed("mcp one", text)).toBe(SECRET);
	for (const [name, wrong] of [["mcp two", text], ["mcp one", text.slice(4)], ["mcp one", "?"], ["mcp one", ""]])
		expect(await one.unsealed(name, wrong)).toBeNull();
	await one.set("mcp", SECRET, "a test");
	const db = new DatabaseSync(join(at, "vault.db"));
	const { sealed } = db.prepare("SELECT sealed FROM secrets").get() as { sealed: Uint8Array };
	db.close();
	expect(await one.unsealed("mcp", Buffer.from(sealed).toString("base64"))).toBeNull();
	await expect(one.set(":mcp", SECRET, "a test")).rejects.toThrow("begins with a letter");
});

/** Makes its check as the vault of an Arbor before had it: nothing counts as done. */
function fromBefore(db: DatabaseSync, at: string): void {
	const key = Buffer.from(JSON.parse(readFileSync(join(at, "vault-key.json"), "utf8")).key, "base64");
	const cipher = createCipheriv("aes-256-gcm", key, Buffer.alloc(12)).setAAD(Buffer.from("check"));
	const text = Buffer.concat([cipher.update("arbor-vault"), cipher.final()]);
	db.prepare("UPDATE meta SET value = ? WHERE name = 'check'").run(Buffer.concat([Buffer.alloc(12), cipher.getAuthTag(), text]));
}

test("what is done once is tried again as long as it fails, has one time for all, and nobody takes that out", async () => {
	const at = folder();
	let times = 0;
	const work = async () => void times++;
	await vault(at).once("mcp", work); // A new vault has nothing from before.
	expect(times).toBe(0);
	await expect(vault(at).once("x", work)).rejects.toThrow("ONCE");

	const db = new DatabaseSync(join(at, "vault.db"));
	ending.push(() => db.close());
	fromBefore(db, at);
	await expect(vault(at).once("mcp", () => work().then(() => Promise.reject(new Error("No."))))).rejects.toThrow("No.");
	const when = await vault(at).once("mcp", work);
	expect(Math.abs(Date.now() - when)).toBeLessThan(10_000);
	db.exec("DELETE FROM meta WHERE name <> 'check'");
	expect(await vault(at).once("mcp", work)).toBe(when);
	expect(times).toBe(2);
	db.prepare("INSERT INTO meta VALUES ('once mcp lists', '5')").run(); // So 5.0.7 kept it.
	expect(await vault(at).once("mcp lists", work)).toBe(5);
	expect(await vault(at).once("mcp", work)).toBe(when);
	expect(times).toBe(2);
});

test("two programs that begin at the same time have one key", async () => {
	const at = folder();
	const vaults = Array.from({ length: 6 }, () => vault(at));
	await Promise.all(vaults.map((each, index) => each.set(`name-${index}`, `${SECRET}-${index}`, "a test")));
	for (let index = 0; index < 6; index++)
		expect(await vaults[5 - index].get(`name-${index}`, "a test")).toBe(`${SECRET}-${index}`);
});

test("the page hears where the key lies open, and nothing when the system has it", async () => {
	const at = folder();
	expect(await vault(at).screen().openKey()).toBe(join(at, "vault-key.json"));
	const { run } = keeper();
	const kept = new VaultStore(folder(), undefined, () => {}, (file, mayMake) => vaultKey(file, mayMake, "linux", run));
	open.push(kept);
	expect(await kept.screen().openKey()).toBeNull();
});

test("the log says who read what, once for a while, and no value", async () => {
	const store = vault(folder());
	const screen = store.screen();
	await screen.add({ name: "weather/key", label: "For the weather", kind: "key", fields: { value: SECRET } });
	await store.get("weather/key", "the connector weather", "s1");
	await store.get("weather/key", "the connector weather", "s1");
	await store.get("weather/key", "the connector weather", "s2");
	await store.get("not/there", "the connector weather", "s1");
	expect(await screen.reveal("weather/key", "value")).toBe(SECRET);
	const all = await screen.log(null);
	expect(all.at(-1)?.who).toContain("this system keeps no keys"); // The key is in a file here, and the user can see that.
	const log = all.slice(0, -1);
	expect(log.map(({ name, did, who, session }) => [name, did, who, session])).toEqual([
		["weather/key", "shown", "you", null], ["not/there", "missing", "the connector weather", "s1"],
		["weather/key", "read", "the connector weather", "s2"], ["weather/key", "read", "the connector weather", "s1"],
		["weather/key", "added", "you", null],
	]);
	expect((await screen.log(log[2].at)).map(({ did }) => did)).toEqual(["read", "added", "added"]);
	const [row] = await screen.list();
	expect(row).toMatchObject({ name: "weather/key", label: "For the weather" });
	expect(row.used).toBeGreaterThan(0);
	expect(JSON.stringify([log, row])).not.toContain(SECRET);
	await store.set("weather/key", "another", "the connector weather");
	expect((await screen.list())[0].label).toBe("For the weather");
});

test("a wrong name is refused without being repeated", async () => {
	const store = vault(folder());
	const wrong = `${SECRET} with a blank`;
	const error = await store.set(wrong, "x", "a test").catch(String);
	expect(error).toContain("A name in the vault has");
	expect(error).not.toContain(SECRET);
	expect(await store.get(wrong, "a test")).toBeNull();
	expect(await store.log(null)).toHaveLength(1);
});

test("once closed it stays closed, also for who was on the way", async () => {
	const at = folder();
	await vault(at).names();
	const db = new DatabaseSync(join(at, "vault.db"));
	fromBefore(db, at);
	db.close();
	await open[0].close();
	const store = vault(at);
	const nothing = async () => {};
	const [began, goesOn] = [Promise.withResolvers<void>(), Promise.withResolvers<void>()];
	const onTheWay = store.once("schedules", async () => {
		began.resolve();
		await goesOn.promise;
		await store.sealed("a", "b");
	});
	await began.promise;
	await Promise.all([store.close(), store.close()]);
	goesOn.resolve();
	await expect(onTheWay).rejects.toThrow("The vault is closed");
	for (const use of [() => store.names(), () => store.set("a", SECRET, "a test"), () => store.once("schedules", nothing)]) {
		await expect(use()).rejects.toThrow("The vault is closed");
	}
	// Nothing has the file open any more, and what wasn't done to its end is done the next time.
	letGo();
	renameSync(join(at, "vault.db"), join(at, "moved"));
	renameSync(join(at, "moved"), join(at, "vault.db"));
	let done = 0;
	await vault(at).once("schedules", async () => void done++);
	expect(done).toBe(1);
});

test("a key that is gone, wrong or not whole changes nothing, and the right one brings all back", async () => {
	const at = folder();
	const file = join(at, "vault-key.json");
	const first = vault(at);
	await first.set("a", SECRET, "a test");
	const right = readFileSync(file, "utf8");
	await first.close();
	for (const [text, says] of [
		[null, "key is gone"], ["half a fi", "can't be read"], ['{"in":"file","key":"abc"}', "can't be had"],
		[JSON.stringify({ in: "file", key: randomBytes(32).toString("base64") }), "not the one"],
	] as const) {
		if (text === null) rmSync(file);
		else writeFileSync(file, text);
		const now = vault(at);
		expect(await now.get("a", "a test").catch(String)).toContain(says);
		expect(await now.set("a", "other", "a test").catch(String)).toContain(says);
		writeFileSync(file, right);
		expect(await now.get("a", "a test")).toBe(SECRET);
	}
});

test("a damaged secret says so, and the others stay", async () => {
	const at = folder();
	const store = vault(at);
	await store.set("a", SECRET, "a test");
	await store.set("b", SECRET, "a test");
	const db = new DatabaseSync(join(at, "vault.db"));
	db.exec("UPDATE secrets SET sealed = (SELECT sealed FROM secrets WHERE name = 'b') WHERE name = 'a'");
	db.close();
	expect(await store.get("a", "a test").catch(String)).toContain('"a" is damaged');
	expect(await store.get("b", "a test")).toBe(SECRET);
});

/** As the extension before this one wrote it. */
function oldVault(key: Buffer, values: Record<string, string>, at = folder()): string {
	const file = join(at, "vault.db");
	const db = new DatabaseSync(file);
	db.exec(
		"PRAGMA journal_mode = WAL; CREATE TABLE secrets (name TEXT PRIMARY KEY, kind TEXT, label TEXT, iv TEXT, tag TEXT, data "
			+ "TEXT, added_ms INTEGER, changed_ms INTEGER)"
	);
	for (const [name, value] of Object.entries({ "\u0000vault-check": "arbor-vault", ...values })) {
		const iv = randomBytes(12);
		const cipher = createCipheriv("aes-256-gcm", key, iv).setAAD(Buffer.from(name));
		const data = Buffer.concat([cipher.update(value, "utf8"), cipher.final()]);
		db.prepare("INSERT INTO secrets VALUES (?, 'text', ?, ?, ?, ?, 1, 2)")
			.run(
				name, name.includes("check") ? null : "Old one", iv.toString("base64"), cipher.getAuthTag().toString("base64"),
				data.toString("base64"),
			);
	}
	db.close();
	return file;
}

test("the values of the vault before this one are copied once, and that one stays", async () => {
	const key = randomBytes(32);
	const file = oldVault(key, { "connectors/shop/token": SECRET, mine: "old" });
	const before = readFileSync(file);
	const at = folder();
	await vault(at).set("mine", "new", "a test");
	const old = { file, key: async () => key.toString("hex") };
	const store = vault(at, old);
	expect(await store.get("connectors/shop/token", "a test")).toBe(SECRET);
	expect(await store.get("mine", "a test")).toBe("new");
	expect((await store.list())[0]).toMatchObject({ label: "Old one", changed: 2 });
	expect(readFileSync(file).equals(before)).toBe(true);
	await store.set("connectors/shop/token", null, "a test");
	expect(await vault(at, old).get("connectors/shop/token", "a test")).toBeNull();
	// The program without that key has them now.
	expect(await vault(at).get("mine", "a test")).toBe("new");
});

test("a damaged value of the vault before this one stays behind by name, and the others come", async () => {
	const key = randomBytes(32);
	const file = oldVault(key, { a: SECRET, b: "old b", c: "old c" });
	const change = (sql: string) => {
		const db = new DatabaseSync(file);
		db.exec(sql);
		db.close();
	};
	change("UPDATE secrets SET tag = 'AAAA' WHERE name = 'b'");
	const old = { file, key: async () => key.toString("hex") };
	const at = folder();
	const store = vault(at, old);
	expect(await store.names()).toEqual(["a", "c"]);
	const log = await store.log(null);
	expect(log.find(({ name }) => name === "b")?.who).toContain("damaged");
	expect(JSON.stringify(log)).not.toContain(SECRET);
	await store.set("a", null, "a test");
	expect(await vault(at, old).names()).toEqual(["c"]); // Done is done.

	for (const sql of ["DELETE FROM secrets WHERE label IS NULL", "ALTER TABLE secrets DROP COLUMN changed_ms"]) {
		const other = oldVault(key, { a: SECRET });
		const db = new DatabaseSync(other);
		db.exec(sql);
		db.close();
		const again = vault(folder(), { file: other, key: old.key });
		expect(await again.names()).toEqual([]);
		expect((await again.log(null))[0].who).toContain("can't be read");
	}
});

test("an old vault that nobody used is nothing to speak of", async () => {
	const file = oldVault(randomBytes(32), {});
	const db = new DatabaseSync(file);
	db.exec("DELETE FROM secrets");
	db.close();
	const empty = join(folder(), "vault.db");
	new DatabaseSync(empty).close();
	for (const one of [file, empty]) {
		const store = vault(folder(), { file: one, key: async () => undefined });
		expect(await store.names()).toEqual([]);
		expect((await store.log(null)).filter(({ name, who }) => !name && /before this one/.test(who))).toEqual([]);
	}
});

test("the Arbor before this one, in another program's folder: its vault comes with its key, and nothing changes", async () => {
	const key = randomBytes(32);
	const there = folder();
	for (const name of ["arbor", "settings"]) mkdirSync(join(there, "data", name), { recursive: true });
	oldVault(key, { mine: SECRET }, join(there, "data", "arbor"));
	letGo();
	writeFileSync(join(there, "data", "settings", "old_mcp_settings.json"), "{}");
	const state = () => readdirSync(there, { recursive: true, withFileTypes: true }).map((one) => {
		const path = join(one.parentPath, one.name);
		return `${path} ${statSync(path).mtimeMs} ${one.isFile() ? readFileSync(path).toString("base64") : ""}`;
	}).sort();
	const before = state();
	const data = folder();
	const start = async (vaultKey?: () => Promise<string>) => {
		const { source, secrets, mcp } = openConnect({
			data, files: "", openLink: async () => {}, old: { folder: there, vaultKey },
		});
		const found = [await secrets.names(), await mcp.list()];
		await source.stop?.();
		return found;
	};
	expect(await start()).toEqual([[], []]); // The command line has no key, and doesn't settle it.
	expect(await start(async () => key.toString("hex"))).toEqual([["mine"], []]);
	expect(await start()).toEqual([["mine"], []]);
	expect(state()).toEqual(before);
}, 30_000);

test("an old vault with another key copies nothing, says so, and is tried again", async () => {
	const key = randomBytes(32);
	const file = oldVault(key, { a: SECRET });
	const at = folder();
	for (const wrong of [undefined, "zz", randomBytes(32).toString("hex")]) {
		const store = vault(at, { file, key: async () => wrong });
		expect(await store.names()).toEqual([]);
		expect((await store.log(null))[0].who).toContain("its key is another");
		await store.close();
	}
	expect(await vault(at, { file, key: async () => key.toString("hex") }).get("a", "a test")).toBe(SECRET);
});

/** A made-up keychain or keyring. */
function keeper(): { run: Run; kept: Map<string, string>; seen: string[] } {
	const kept = new Map<string, string>();
	const seen: string[] = [];
	const run: Run = async (program, args, input) => {
		seen.push([program, ...args].join(" "));
		if (args[0] === "-i") {
			const [, id, key] = /-a (\S+) .* -w (\S+)/.exec(input) ?? [];
			kept.set(id, key);
			return { code: 0, out: "" };
		}
		if (args[0] === "store") {
			kept.set(args.at(-1)!, input);
			return { code: 0, out: "" };
		}
		const id = args[0] === "lookup" ? args.at(-1)! : args[args.indexOf("-a") + 1];
		return { code: kept.has(id) ? 0 : 1, out: kept.get(id) ?? "" };
	};
	return { run, kept, seen };
}

for (const system of ["darwin", "linux"])
	test(`${system}: the key is with the system, on no command line and not in the file`, async () => {
	const { run, kept, seen } = keeper();
	const file = join(folder(), "vault-key.json");
	const key = await vaultKey(file, true, system, run);
	expect([...kept.values()]).toEqual([key.toString("base64")]);
	expect(readFileSync(file, "utf8")).not.toContain(key.toString("base64"));
	expect(seen.join()).not.toContain(key.toString("base64"));
	expect((await vaultKey(file, false, system, run)).equals(key)).toBe(true);
	// Locked: no new key takes its place.
	const error = await vaultKey(file, true, system, async () => ({ code: 1, out: "" })).catch(String);
	expect(error).toContain("Is it locked?");
});

test("Windows: a key that can't be sealed is no reason to leave it in the open; it is tried again", async () => {
	const file = join(folder(), "vault-key.json");
	const said = await vaultKey(file, true, "win32", async () => ({ code: 1, out: "" })).catch(String);
	for (const words of ["nothing was kept", "Try again", "has to allow powershell.exe"]) expect(said).toContain(words);
	expect(existsSync(file)).toBe(false);
	// A seal that opens to something else, or not at all, never gets into the file: it would fail at each start.
	for (const opened of [{ code: 0, out: "AAAA" }, { code: 1, out: "" }]) {
		const run: Run = async (_program, args) => (
			/Unprotect|GetNetworkCredential/.test(args.at(-1)!) ? opened : { code: 0, out: "c2VhbA==" }
		);
		expect(await vaultKey(file, true, "win32", run).catch(String)).toContain("doesn't open it again");
		expect(readdirSync(join(file, ".."))).toEqual([]);
	}
	const back: Run = async (_program, _args, input) => ({ code: 0, out: input.trim() });
	expect((await vaultKey(file, true, "win32", back)).length).toBe(32);
});

test.if(process.platform === "win32")("Windows: the key is sealed also where PowerShell is held to its own commands", async () => {
	/** As a company's policy does it, but only for these processes. */
	const held: Run = (program, args, input) => new Promise((done) => {
		const code = `$ExecutionContext.SessionState.LanguageMode='ConstrainedLanguage';${args.at(-1)}`;
		const env = Object.fromEntries(Object.entries(process.env).filter(([name]) => name.toLowerCase() !== "psmodulepath"));
		const child = execFile(program, [...args.slice(0, -1), code], { env, windowsHide: true }, (error, out) => {
			done({ code: error ? 1 : 0, out: out.trim() });
		});
		child.stdin!.end(input);
	});
	const file = join(folder(), "vault-key.json");
	const key = await vaultKey(file, true, "win32", held);
	expect(readFileSync(file, "utf8")).not.toContain(key.toString("base64"));
	expect((await vaultKey(file, false, "win32", held)).equals(key)).toBe(true);
	expect((await vaultKey(file, false)).equals(key)).toBe(true); // Without the policy it is the same seal.
	const open = join(folder(), "vault-key.json");
	expect((await vaultKey(open, true)).equals(await vaultKey(open, false, "win32", held))).toBe(true);
}, 60_000);

test.if(
	process.platform === "win32"
)("Windows seals the key for this user, also when it was started from PowerShell 7", async () => {
	const before = process.env.PSModulePath;
	// A folder of modules that Windows' own PowerShell can't load, as those of PowerShell 7.
	const modules = folder();
	const one = join(modules, "Microsoft.PowerShell.Utility");
	mkdirSync(one);
	writeFileSync(join(one, "Microsoft.PowerShell.Utility.psd1"), "@{ ModuleVersion = '7.0.0.0'; PowerShellVersion = '7.0'; "
		+ "CompatiblePSEditions = @('Core'); CmdletsToExport = @('Add-Type'); NestedModules = 'none.dll' }");
	process.env.PSModulePath = modules;
	ending.push(() => void (before === undefined ? delete process.env.PSModulePath : (process.env.PSModulePath = before)));
	const file = join(folder(), "vault-key.json");
	const key = await vaultKey(file, true);
	const place = JSON.parse(readFileSync(file, "utf8"));
	expect(place.in).toBe("windows");
	expect(readFileSync(file, "utf8")).not.toContain(key.toString("base64"));
	expect((await vaultKey(file, false)).equals(key)).toBe(true);
	writeFileSync(file, JSON.stringify({ in: "windows", sealed: Buffer.alloc(200, 1).toString("base64") }));
	expect(await vaultKey(file, true).catch(String)).toContain("another user or on another computer");
}, 60_000);
