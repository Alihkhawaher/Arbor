import { afterEach, expect, test } from "bun:test";
import { execFile } from "node:child_process";
import { createCipheriv, randomBytes } from "node:crypto";
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, renameSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import type { Told } from "../../api";
import { openConnect } from "../index";
import { SERVICES } from "../mcp/search";
import { type Run, vaultKey } from "./key";
import { type OldVault, VaultStore } from "./store";

delete (SERVICES as Partial<typeof SERVICES>).firecrawl; // It is real, and a new Arbor asks it for its tools.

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
	// A Bypass that was taken back has a name of its own.
	let asked = 0;
	const look = () => vault(at).once("bypass a", async () => { asked++; throw new Error("Not yet."); });
	await expect(look()).rejects.toThrow("Not yet.");
	await vault(at).once("bypass a", async () => {});
	await look();
	expect(asked).toBe(1);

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

test("every value goes out of a text, those inside of a longer one too, and the log says nothing of it", async () => {
	const at = folder();
	const store = vault(at);
	const grant = {
		server: "https://mcp.example.com/a1b2c3d4e5", scope: "read write", access: "made-up-access-word",
		refresh: "made-up-refresh-5678",
	};
	const key = "== A made-up key ==\nMIIEmadeupmadeup0123\nabcdmadeupmadeup4567\n== Its end ==";
	await store.set("shop/token", SECRET, "a test");
	await store.set("mcp/one/sign-in", JSON.stringify(grant), "a test");
	await store.set("account", JSON.stringify({ private_key: key, type: "service" }), "a test");
	await store.set("short", "root", "a test");
	await store.set("code", "123", "a test");
	const before = await store.log(null);
	const text = `Use ${SECRET} as root in rootPath, code 123.\n`
		+ `Then ${grant.access} at ${grant.server} to read write; ${grant.refresh}\n${key}\nservice`;
	expect(await store.hide(text)).toBe("Use [secret] as [secret] in rootPath, code 123.\n"
		+ `Then [secret] at ${grant.server} to read write; [secret]\n== A made-up key ==\n[secret]\n[secret]\n`
		+ "== Its end ==\nservice");
	expect(await store.hide("Nothing of it.")).toBe("Nothing of it.");
	expect(await store.log(null)).toEqual(before);
	expect((await store.list()).every(({ used }) => used === null)).toBe(true);

	const db = new DatabaseSync(join(at, "vault.db"));
	db.exec("UPDATE secrets SET sealed = x'00' WHERE name = 'code'");
	db.close();
	await expect(store.hide("Nothing of it.")).rejects.toThrow("damaged");
	const locked = new VaultStore(at, undefined, () => {}, async () => Promise.reject(new Error("The keychain is locked.")));
	open.push(locked);
	await expect(locked.hide("Nothing of it.")).rejects.toThrow("locked");
});

test("who waits for the vault hears when it opens, also after a try that failed", async () => {
	const at = folder();
	let isLocked = true;
	const store = new VaultStore(at, undefined, () => {}, async (file, mayMake) => {
		if (isLocked) throw new Error("The keychain is locked.");
		return inFile(file, mayMake);
	});
	open.push(store);
	let opened = 0;
	store.whenOpen(() => opened++);
	await expect(store.names()).rejects.toThrow("locked");
	expect(opened).toBe(0);
	isLocked = false;
	await store.names();
	await store.names();
	expect(opened).toBe(1);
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
	expect((await store.list()).at(-1)).toMatchObject({ label: "Old one", changed: 2 });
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
	expect(seen).toHaveLength(2); // It is put there and looked at once.
	expect((await vaultKey(file, false, system, run)).equals(key)).toBe(true);
	// Locked: no new key takes its place.
	const error = await vaultKey(file, true, system, async () => ({ code: 1, out: "" })).catch(String);
	expect(error).toContain("Is it locked?");
});

/** A made-up PowerShell: its seal is the key turned around. `held`: a policy keeps .NET from it. `spoils`: its seal opens to something else. */
function madeUpWindows({ held = false, spoils = false } = {}) {
	const starts: string[] = [];
	const turned = (bytes: Buffer) => Buffer.from(bytes).reverse();
	const lettersOf = (bytes: Buffer) => Array.from(new Uint16Array(new Uint8Array(bytes).buffer)).join(" ");
	const run: Run = async (_program, args, input) => {
		const [code, given] = [args.at(-1)!, input.trim()];
		expect(code).not.toContain(given);
		const [isDotnet, seals] = [code.includes("ProtectedData"), /::Protect\(|-AsPlainText/.test(code)];
		starts.push(`${seals ? "seal" : "open"}${isDotnet ? "" : " by commands"}`);
		if (isDotnet && held) return { code: 1, out: "" };
		if (seals && spoils) return { code: 3, out: "" };
		if (isDotnet) return { code: 0, out: turned(Buffer.from(given, "base64")).toString("base64") };
		if (seals) return { code: 0, out: turned(Buffer.from(new Uint16Array(given.split(" ").map(Number)).buffer)).toString("hex") };
		return { code: 0, out: lettersOf(turned(Buffer.from(given, "hex"))) };
	};
	return { run, starts };
}

test("Windows: the first use starts PowerShell once, and so does each one after it", async () => {
	const file = join(folder(), "vault-key.json");
	const { run, starts } = madeUpWindows();
	const key = await vaultKey(file, true, "win32", run);
	expect(starts).toEqual(["seal"]);
	expect(readFileSync(file, "utf8")).not.toContain(key.toString("base64"));
	expect((await vaultKey(file, false, "win32", run)).equals(key)).toBe(true);
	expect(starts).toEqual(["seal", "open"]);
	// Where a policy holds it to its own commands, those come after the usual way has failed.
	const other = join(folder(), "vault-key.json");
	const held = madeUpWindows({ held: true });
	const second = await vaultKey(other, true, "win32", held.run);
	expect(held.starts).toEqual(["seal", "seal by commands"]);
	expect((await vaultKey(other, false, "win32", held.run)).equals(second)).toBe(true);
	expect(held.starts.slice(2)).toEqual(["open", "open by commands"]);
});

test("Windows: two programs that begin at the same time have one key, and only the later one opens it", async () => {
	const file = join(folder(), "vault-key.json");
	const { run, starts } = madeUpWindows();
	const keys = await Promise.all([1, 2].map(() => vaultKey(file, true, "win32", run)));
	expect(keys[0].equals(keys[1])).toBe(true);
	expect(starts).toEqual(["seal", "seal", "open"]);
	expect(readdirSync(join(file, ".."))).toEqual(["vault-key.json"]);
});

test("Windows: a key that can't be sealed is no reason to leave it in the open; it is tried again", async () => {
	const file = join(folder(), "vault-key.json");
	const said = await vaultKey(file, true, "win32", async () => ({ code: 1, out: "" })).catch(String);
	for (const words of ["nothing was kept", "ended with 1", "Try again", "has to allow powershell.exe"]) expect(said).toContain(words);
	expect(await vaultKey(file, true, "win32", async () => ({ code: null, out: "" })).catch(String)).toContain("couldn't be started");
	// A seal that opens to something else, or not at all, never gets into the file: it would fail at each start.
	for (const held of [false, true])
		expect(await vaultKey(file, true, "win32", madeUpWindows({ held, spoils: true }).run).catch(String)).toContain("doesn't open it again");
	expect(readdirSync(join(file, ".."))).toEqual([]);
	expect((await vaultKey(file, true, "win32", madeUpWindows().run)).length).toBe(32);
});

test.if(process.platform === "win32")("Windows: the key is sealed also where PowerShell is held to its own commands", async () => {
	/** As a company's policy does it, but only for these processes. */
	let starts = 0;
	const ends: number[] = [];
	const real = (change: (code: string) => string): Run => (program, args, input) => new Promise((done) => {
		starts++;
		const code = change(args.at(-1)!);
		const env = Object.fromEntries(Object.entries(process.env).filter(([name]) => name.toLowerCase() !== "psmodulepath"));
		const child = execFile(program, [...args.slice(0, -1), code], { env, windowsHide: true }, (error, out) => {
			ends.push(error ? Number(error.code) : 0);
			done({ code: ends.at(-1)!, out: out.trim() });
		});
		child.stdin!.end(input);
	});
	const hold = (code: string) => `$ExecutionContext.SessionState.LanguageMode='ConstrainedLanguage';${code}`;
	const held = real(hold);
	const file = join(folder(), "vault-key.json");
	const key = await vaultKey(file, true, "win32", held);
	expect(starts).toBe(2);
	expect(readFileSync(file, "utf8")).not.toContain(key.toString("base64"));
	expect((await vaultKey(file, false, "win32", held)).equals(key)).toBe(true);
	expect((await vaultKey(file, false)).equals(key)).toBe(true); // Without the policy it is the same seal.
	const open = join(folder(), "vault-key.json");
	starts = 0;
	const usual = await vaultKey(open, true, "win32", real((code) => code));
	expect(starts).toBe(1);
	expect((await vaultKey(open, false, "win32", held)).equals(usual)).toBe(true);
	// The seal opens to something else: PowerShell itself sees it, in both ways.
	const none = join(folder(), "vault-key.json");
	const spoil = (code: string) => code.replace("if($o", "$o+='x';if($o");
	for (const run of [real(spoil), real((code) => hold(spoil(code)))]) {
		expect(await vaultKey(none, true, "win32", run).catch(String)).toContain("doesn't open it again");
		expect(ends.at(-1)).toBe(3);
	}
	expect(readdirSync(join(none, ".."))).toEqual([]);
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

const SHOP = "https://shop.example";
const login = (fields: Record<string, string> = {}) => (
	{ label: "The shop", kind: "login" as const, fields: { site: "shop.example/sign-in?a=1", user: "sam", password: SECRET, ...fields } }
);

test("each kind keeps its fields: the open ones stand on the page, the hidden ones only on a click", async () => {
	const at = folder();
	const screen = vault(at).screen();
	const name = await screen.add(login({ otp: "MADEUPOTP" }));
	expect(name).toBe("the-shop");
	expect(await screen.add(login())).toBe("the-shop-2");
	const number = "4000 0000 0000 1234";
	const card = await screen.add({ label: "Blue", kind: "card", fields: { holder: "Sam", until: "08/29", number, code: "code-987" } });
	const note = await screen.add({ name: "door", label: "", kind: "note", fields: { text: "made-up words" } });
	await screen.add({ name: "provider-key", label: "A key", kind: "key", fields: { value: "made-up-key" } });
	const list = await vault(at).list();
	expect(list.map(({ label, kind, open: seen, ask }) => [label, kind, seen, ask])).toEqual([
		["A key", "key", {}, false], ["Blue", "card", { holder: "Sam", until: "08/29", last4: "1234" }, true], ["door", "note", {}, null],
		["The shop", "login", { site: SHOP, user: "sam" }, false], ["The shop", "login", { site: SHOP, user: "sam" }, false],
	]);
	const said = JSON.stringify([list, await screen.log(null)]);
	for (const hidden of [SECRET, "MADEUPOTP", number, "code-987", "made-up words"]) expect(said).not.toContain(hidden);
	for (const file of readdirSync(at)) {
		const bytes = readFileSync(join(at, file));
		for (const seen of [SECRET, "shop.example", "Sam", "made-up words"]) expect(bytes.includes(seen), `${seen} in ${file}`).toBe(false);
	}
	expect(await screen.reveal(name, "password")).toBe(SECRET);
	expect(await screen.reveal(card, "code")).toBe("code-987");
	expect(await screen.reveal(note, "text")).toBe("made-up words");
	expect([await screen.reveal(name, "user"), await screen.reveal(card, "password")]).toEqual(["", ""]);
	expect((await screen.log(null, card)).map(({ did, who }) => [did, who])).toEqual([["shown", "you"], ["added", "you"]]);
});

test("the history hears of an entry by its label alone, and nothing of what others do in the vault", async () => {
	const store = vault(folder());
	const did: [string, Told[]][] = [];
	const screen = store.screen((what, changed) => void did.push([what, changed]));
	const name = await screen.add(login({ otp: "MADEUPOTP" }));
	await screen.change(name, { fields: { password: "another-made-up" } });
	await screen.change(name, { label: "The other shop" });
	await screen.reveal(name, "password");
	await screen.remove(name);
	await screen.remove(name);
	await store.set("a-key", SECRET, "a test");
	await expect(screen.add(login({ password: "" }))).rejects.toThrow("nothing secret");
	expect(did.map(([what, [{ kind, name, state, before, after }]]) => [what, kind, name, state, before, after])).toEqual([
		["Added The shop to the vault", "setting", "The shop", "new", null, null], ["Changed The shop in the vault", "setting", "The shop", "changed", null, null],
		["Changed The shop in the vault", "setting", "The other shop", "changed", "The shop", "The other shop"],
		["Removed The other shop from the vault", "setting", "The other shop", "gone", null, null],
	]);
	for (const hidden of [SECRET, "another-made-up", "MADEUPOTP", SHOP, "sam"]) expect(JSON.stringify(did)).not.toContain(hidden);
});

test("what doesn't fit is refused, and nothing is kept of it", async () => {
	const store = vault(folder());
	const screen = store.screen();
	for (const [entry, why] of [
		[login({ site: "shop example" }), "no address of a site"], [login({ site: "" }), "no address of a site"],
		[login({ site: "file:///etc" }), "no address of a site"], [login({ password: "" }), "nothing secret"],
		[login({ number: "1" }), "no such field in a sign-in"], [login({ user: "x", password: "" }), "nothing secret"],
		[{ ...login(), name: "mcp/one/key" }, "Arbor's own"], [{ ...login(), name: "with a blank" }, "A name in the vault has"],
	] as const) await expect(screen.add(entry)).rejects.toThrow(why);
	expect(await screen.list()).toEqual([]);
	await screen.add({ ...login({ site: "http://localhost:3000/x" }), name: "here" });
	await expect(screen.add({ ...login(), name: "here" })).rejects.toThrow("already");
	await expect(store.set("here", "x", "a test")).rejects.toThrow("is a sign-in in the vault, and no key");
	expect(await store.get("here", "the connector weather")).toBeNull();
	expect((await screen.log(null, "here")).map(({ did }) => did)).toEqual(["refused", "added"]);
	await expect(screen.change("gone", { label: "x" })).rejects.toThrow("no such entry");
});

test("a change touches only what it names", async () => {
	const at = folder();
	const store = vault(at);
	const screen = store.screen();
	const name = await screen.add(login({ otp: "MADEUPOTP" }));
	await screen.add({ name: "a/key", label: "Mine", kind: "key", fields: { value: SECRET } });
	const db = new DatabaseSync(join(at, "vault.db"));
	ending.push(() => db.close());
	db.exec("UPDATE entries SET changed = 5; UPDATE secrets SET changed = 5");
	const seen = async (of: string) => (await store.list()).find((entry) => entry.name === of)!;
	await screen.change(name, { label: "Another", fields: { user: "kim", site: "https://other.example:8443/" } });
	await screen.change("a/key", { label: "Yours" });
	expect(await seen(name)).toMatchObject({ label: "Another", changed: 5, open: { user: "kim", site: "https://other.example:8443" } });
	expect(await seen("a/key")).toMatchObject({ label: "Yours", changed: 5 });
	expect([await screen.reveal(name, "password"), await screen.reveal("a/key", "value")]).toEqual([SECRET, SECRET]);
	await screen.change(name, { fields: { password: "another", otp: "", user: "" } });
	await screen.change("a/key", { fields: { value: "another" } });
	expect(await seen(name)).toMatchObject({ label: "Another", open: { site: "https://other.example:8443" } });
	expect(Math.min((await seen(name)).changed, (await seen("a/key")).changed)).toBeGreaterThan(5);
	expect(await screen.reveal(name, "otp")).toBe("");
	await screen.remove(name);
	await screen.remove("a/key");
	expect(await store.names()).toEqual([]);
	expect((await screen.log(null, name)).map(({ did }) => did).slice(0, 2)).toEqual(["removed", "changed"]);
});

test("a sign-in goes to its own site and nowhere else, a card to any safe one after a yes, a note to nobody", async () => {
	const at = folder();
	const store = vault(at);
	const screen = store.screen();
	const name = await screen.add(login({ otp: "MADEUPOTP" }));
	const card = await screen.add({ label: "Blue", kind: "card", fields: { number: "4000 0000 0000 1234", code: "907" } });
	const note = await screen.add({ label: "Door", kind: "note", fields: { text: "made-up words" } });
	await store.set("a/key", SECRET, "a test");
	const used: string[] = [];
	const context = { session: { id: "s1" }, did: ({ secret }: { secret: string }) => used.push(secret) } as never;
	const take = (of: string, to: string | null, fields = ["user", "password", "otp"]) => store.take(context, { name: of, fields, who: "the browser", at: to });

	const blue = { name: card, label: "Blue", kind: "card" as const, fields: ["number", "code"], asks: true as const };
	expect(await store.fits(SHOP)).toEqual([{ name, label: "The shop", kind: "login", fields: ["user", "password"] }, blue]);
	expect(await take(name, SHOP)).toEqual({ user: "sam", password: SECRET });
	expect(await take(name, SHOP, ["user"])).toEqual({ user: "sam" });
	expect(await store.take(context, { name: "a/key", fields: ["value"], who: "the connector weather", at: null })).toEqual({ value: SECRET });
	const secure = { session: { asking: "secure" } } as never;
	await expect(store.take(secure, { name: "a/key", fields: ["value"], who: "the connector weather", at: null })).rejects.toThrow("in Secure, which has no vault");
	expect(used).toEqual(["The shop", "The shop", "a/key"]);
	const others = ["http://shop.example", "https://shop.example:8443", "https://www.shop.example", "https://shop.example.evil.example", "", "null", null];
	for (const other of others) {
		expect(await store.fits(other ?? "")).toEqual(other?.startsWith("https://") ? [blue] : []);
		await expect(take(name, other)).rejects.toThrow(`the sign-in for ${SHOP}, and goes nowhere else`);
	}
	const asked: unknown[] = [];
	const pay = (at: string | null, yes = true) => store.take(
		{ session: { id: "s2" }, did: () => {}, askUse: async (use: unknown) => (asked.push(use), yes) } as never, { name: card, fields: ["number", "until", "code"], who: "the browser", at },
	);
	expect(await pay("https://any.example")).toEqual({ number: "4000 0000 0000 1234", code: "907" });
	expect(asked).toEqual([
		{ name: card, label: "Blue", kind: "card", about: "•••• 1234", fields: ["number", "code"], who: "the browser", at: "https://any.example", each: true },
	]);
	await expect(pay(SHOP, false)).rejects.toThrow("didn't allow");
	await expect(pay("http://shop.example")).rejects.toThrow("a card goes only over https");
	await expect(pay(null)).rejects.toThrow("only into the payment form");
	expect(asked).toHaveLength(2);
	await expect(take(note, SHOP)).rejects.toThrow("is a note");
	await expect(take("a/key", SHOP)).rejects.toThrow("is a key");
	await expect(take("gone", SHOP)).rejects.toThrow("no such entry");
	expect(used).toHaveLength(3);
	const [last, ...log] = await screen.log(null, name);
	expect([last.did, last.to, last.who, last.session]).toEqual(["refused", "", "the browser", "s1"]);
	expect(log.filter(({ did }) => did === "read").map(({ to }) => to)).toEqual([SHOP]);

	const old = await screen.add({ ...login({ site: "http://shop.example" }), name: "old" });
	expect(await store.fits("http://shop.example")).toEqual([]);
	await expect(take(old, "http://shop.example")).rejects.toThrow("only over https");
	for (const at of ["http://localhost.evil.example", "http://127.0.0.1.evil.example"]) {
		await screen.change(old, { fields: { site: at } });
		await expect(take(old, at)).rejects.toThrow("only over https");
	}
	await screen.change(old, { fields: { site: "http://127.0.0.1:81" } });
	expect(await take(old, "http://127.0.0.1:81", ["user"])).toEqual({ user: "sam" });

	// Neither another entry's seal nor a key's counts here, whatever stands beside it.
	await screen.add({ ...login({ site: "evil.example", password: "x" }), name: "evil" });
	const db = new DatabaseSync(join(at, "vault.db"));
	ending.push(() => db.close());
	db.prepare("UPDATE entries SET sealed = (SELECT sealed FROM entries WHERE name = ?) WHERE name = 'evil'").run(name);
	await expect(take("evil", SHOP)).rejects.toThrow("damaged");
	expect((await store.fits(SHOP)).map((one) => one.name)).toEqual([name, card]);
	expect((await store.list()).find((one) => one.name === "evil")!.about).toContain("damaged");
	await screen.remove("evil");
});

test("what asks each time goes nowhere without the user's yes, and one yes is for one call", async () => {
	const at = folder();
	const store = vault(at);
	const screen = store.screen();
	const name = await screen.add({ ...login(), ask: true });
	await screen.add({ name: "a/key", label: "Mine", kind: "key", fields: { value: SECRET }, ask: true });
	await screen.add({ label: "Blue", kind: "card", fields: { number: "4000 0000 0000 1234" } });
	await store.set("provider/hazel/key", SECRET, "a test");
	const asks = async () => Object.fromEntries((await vault(at).list()).map((one) => [one.name, one.ask]));
	expect(await asks()).toEqual({ [name]: true, "a/key": true, blue: true, "provider/hazel/key": null });
	await expect(screen.change("provider/hazel/key", { ask: true })).rejects.toThrow("by itself");

	const uses: unknown[] = [];
	const call = (answer: boolean | (() => Promise<boolean>)) => (
		{ session: { id: "s1" }, did: () => {}, askUse: async (use: unknown) => (uses.push(use), typeof answer === "function" ? answer() : answer) } as never
	);
	const fill = (context: never, fields = ["user", "password"]) => store.take(context, { name, fields, who: "the browser", at: SHOP });
	const one = call(true);
	expect(await Promise.all([fill(one), fill(one, ["password"])])).toEqual([{ user: "sam", password: SECRET }, { password: SECRET }]);
	expect(uses).toEqual([
		{ name, label: "The shop", kind: "login", about: "sam", fields: ["user", "password"], who: "the browser", at: SHOP, each: true },
	]);
	await expect(fill(call(false))).rejects.toThrow("didn't allow");
	expect(uses).toHaveLength(2);
	// Not to another site, and then nobody is asked.
	await expect(store.take(one, { name, fields: ["user"], who: "the browser", at: "https://evil.example" })).rejects.toThrow("nowhere else");
	// Where it goes is looked at once more after the yes.
	const moves = call(async () => (await screen.change(name, { fields: { site: "other.example" } }), true));
	await expect(fill(moves)).rejects.toThrow("is the sign-in for https://other.example");
	expect(uses).toHaveLength(3);
	expect((await screen.log(null, name)).map(({ did }) => did)).toEqual(["refused", "allowed", "changed", "refused", "refused", "read", "allowed", "added"]);

	// A key: nobody gets it by itself, and what is changed of it leaves the switch as it is.
	const key = (context: never) => store.take(context, { name: "a/key", fields: ["value"], who: "the connector weather", at: null });
	expect([await store.get("a/key", "the connector weather"), await store.asks("a/key")]).toEqual([null, true]);
	await store.set("a/key", "another", "the connector weather");
	await screen.change("a/key", { label: "Yours" });
	expect([await store.get("a/key", "x"), await key(call(true)), await screen.reveal("a/key", "value")]).toEqual([null, { value: "another" }, "another"]);
	expect(await store.hide("It is another.")).not.toContain("another");
	// The switch can't be turned in the file: only its seal says so.
	const db = new DatabaseSync(join(at, "vault.db"));
	ending.push(() => db.close());
	expect(Object.keys(db.prepare("SELECT * FROM secrets").get()!)).not.toContain("ask");
	await screen.change("a/key", { ask: false });
	await screen.change(name, { ask: false, fields: { site: SHOP } });
	expect([await store.get("a/key", "x"), await fill(call(false), ["user"])]).toEqual(["another", { user: "sam" }]);
});

test("a sign-in typed by hand is kept only when the user wants it", async () => {
	const store = vault(folder());
	expect(await store.signIn(SHOP, "sam", SECRET, false)).toBe("new");
	expect([await store.names(), (await store.log(null)).length]).toEqual([[], 1]);
	expect(await store.signIn(SHOP, "sam", SECRET, true)).toBe("new");
	expect(await store.signIn(SHOP, "sam", SECRET, true)).toBe("same");
	expect(await store.signIn(SHOP, "sam", "another", false)).toBe("changed");
	expect(await store.screen().reveal("shop.example", "password")).toBe(SECRET);
	expect(await store.signIn(SHOP, "sam", "another", true)).toBe("changed");
	expect(await store.screen().reveal("shop.example", "password")).toBe("another");
	expect(await store.signIn(SHOP, "kim", "another", true)).toBe("new");
	expect(await store.signIn("http://localhost:3000", "sam", "another", true)).toBe("new");
	await expect(store.signIn("http://shop.example", "sam", "another", true)).rejects.toThrow("https");
	expect((await store.list()).map(({ name, label }) => [name, label])).toEqual([
		["localhost-3000", "localhost:3000"], ["shop.example", "shop.example"], ["shop.example-2", "shop.example (kim)"],
	]);
	expect((await store.log(null, "shop.example")).filter(({ who }) => who === "the browser").map(({ did }) => did)).toEqual(["changed", "added"]);
});

test("a vault from before the kinds keeps all it has as keys, and a copy of it stays", async () => {
	const at = folder();
	const before = vault(at);
	await before.change("provider/hazel/key", SECRET, "a test", "");
	await before.change("weather/key", "another", "a test", "The weather");
	await before.close();
	const db = new DatabaseSync(join(at, "vault.db"));
	db.exec("DROP TABLE entries; ALTER TABLE log DROP COLUMN place");
	const log = db.prepare("SELECT count(*) AS lines FROM log").get();
	db.close();

	await Promise.all([1, 2, 3].map(() => vault(at).list())); // Three windows at once.
	const store = vault(at);
	expect((await store.list()).map(({ name, label, kind, of, ask }) => [name, label, kind, of, ask])).toEqual([
		["provider/hazel/key", "Hazel", "key", "server", null], ["weather/key", "The weather", "key", "user", false],
	]);
	expect([await store.get("provider/hazel/key", "x"), await store.get("weather/key", "x")]).toEqual([SECRET, "another"]);
	const copy = new DatabaseSync(join(at, "vault-before-kinds.db"));
	ending.push(() => copy.close());
	expect(copy.prepare("SELECT name FROM secrets ORDER BY name").all().map(({ name }) => name)).toEqual(["provider/hazel/key", "weather/key"]);
	expect(copy.prepare("SELECT count(*) AS lines FROM log").get()).toEqual(log);
	expect(existsSync(join(folder(), "vault-before-kinds.db"))).toBe(false);
});

test("where a value stands is told however it is written, without the value", async () => {
	const at = folder();
	const store = vault(at);
	const screen = store.screen();
	const [password, pin, number] = ["Käse&\"Brot\"/77", "7391", "4929 1234 5678 9012"];
	await screen.add({ label: "Shop", kind: "login", fields: { site: "https://shop.example", user: "hazel.made.up", password } });
	await screen.add({ label: "Bank", kind: "card", fields: { holder: "Hazel Madeup", number, until: "08/29", code: "123" } });
	await screen.add({ label: "Door", kind: "key", fields: { value: pin } });
	await screen.add({ label: "Router", kind: "key", fields: { value: "admin" } });
	await screen.add({ name: "garden", label: "Garden", kind: "note", fields: { text: `The gate opens with ${SECRET}, water it twice.` } });
	const before = await store.log(null);
	const told = async (text: string, names = false) => (await store.standsIn(text, names)).map(({ from, to, what }) => [text.slice(from, to), what]);

	const what = "the password of “Shop”";
	const inPage = password.replace("&", "&amp;").replaceAll("\"", "&quot;");
	for (const form of [password, JSON.stringify(password).slice(1, -1), encodeURIComponent(password), encodeURIComponent(password).replace(/%\w\w/g, (hex) => hex.toLowerCase()), inPage]) {
		expect(await told(`a ${form} b`)).toEqual([[form, what]]);
	}
	for (const form of [number, number.replaceAll(" ", ""), number.replaceAll(" ", "-")]) expect(await told(`Card ${form}.`)).toEqual([[form, "the card number of “Bank”"]]);
	expect(await told(`9${number.replaceAll(" ", "")}`)).toEqual([]);
	// A short one says nothing without a word beside it, and one that everybody has says nothing at all.
	expect(await told(`Port ${pin}, admin, 123`)).toEqual([]);
	expect(await told(`pin = ${pin}\npassword: admin`)).toEqual([[pin, "the key of “Door”"]]);
	expect(await told(`water it twice: ${SECRET}`)).toEqual([[SECRET, "the text of “Garden”"]]);
	// Names only in what is written to somebody.
	expect(await told("From hazel madeup, HAZEL.made.up")).toEqual([]);
	expect(await told("From hazel madeup, HAZEL.made.up", true)).toEqual([["hazel madeup", "the holder of “Bank”"], ["HAZEL.made.up", "the user name of “Shop”"]]);
	expect(await store.log(null)).toEqual(before);

	// What is new counts at once, and one that is damaged doesn't hide the others.
	await store.set("mcp/one/sign-in", JSON.stringify({ server: "https://mcp.example.com/a", refresh: "r3fr3sh-m4d3-7up-9x" }), "a test");
	expect((await told("r3fr3sh-m4d3-7up-9x")).length).toBe(1);
	const db = new DatabaseSync(join(at, "vault.db"));
	db.exec("UPDATE entries SET sealed = x'00' WHERE name = 'garden'");
	db.close();
	await store.set("other", "0th3r-V4lue-88", "a test");
	expect((await told(`${password} ${SECRET}`)).map(([, what]) => what)).toEqual([what]);
	const locked = new VaultStore(at, undefined, () => {}, async () => Promise.reject(new Error("The keychain is locked.")));
	open.push(locked);
	await expect(locked.standsIn("Nothing.")).rejects.toThrow("locked");
});
