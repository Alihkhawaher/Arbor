import { afterEach, expect, test } from "bun:test";
import { existsSync, readFileSync, realpathSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { DatabaseSync } from "node:sqlite";
import type { Host, SecretKind, Told, VaultUse } from "../../api";
import { madeUpHost, tempFolder } from "../../testing";
import { clip, type Fields } from "../util";
import { vaultKey } from "./key";
import { VaultStore } from "./store";
import { type App, markOf, Sync } from "./sync";

const SALT = "00112233445566778899aabbccddeeff00112233445566778899aabbccddeeff";
const HELLO = { do: "number", version: 1, number: "4827", salt: SALT };
const CHANGED = "It changed meanwhile. Sync again.";
const ending: (() => Promise<unknown>)[] = [];
afterEach(async () => {
	for (const end of ending.splice(0).reverse()) await end();
	(globalThis as unknown as { Bun: { gc(now: boolean): void } }).Bun.gc(true);
});
const until = async (isSo: () => unknown) => {
	for (const start = Date.now(); !(await isSo());) {
		if (Date.now() - start > 15_000) throw new Error("It never came.");
		await new Promise((done) => setTimeout(done, 5));
	}
};

/**
 * A made-up Windows app: a program that writes down what it hears, with its arguments and environment, and says what the test puts into a
 * file for it, line by line: `after` holds a line back until so many lines were heard. A file counts once its end is there, as the app may
 * look while it is being written. The installed one is never started.
 */
const PROGRAM = `
const fs = require("fs"), [, , folder] = process.argv, at = (name) => folder + "/" + name;
fs.writeFileSync(at("began"), JSON.stringify({ pid: process.pid, args: process.argv.slice(3), cwd: process.cwd(), env: process.env }));
let heard = 0, said = 0;
process.stdin.on("data", (data) => { fs.appendFileSync(at("heard"), data); heard += data.toString("latin1").split("\\n").length - 1; });
process.stdin.on("end", () => process.exit(0));
setInterval(() => {
	for (;;) {
		if (!fs.existsSync(at("say-" + said + ".json"))) return;
		const text = fs.readFileSync(at("say-" + said + ".json"), "utf8");
		if (!text.endsWith("\\n")) return;
		const { after, raw, exit } = JSON.parse(text);
		if (heard < after) return;
		said++;
		if (raw !== undefined) process.stdout.write(Buffer.from(raw, "base64"));
		if (exit !== undefined) return void setTimeout(() => process.exit(exit), 30);
	}
}, 5);
`;

interface Given { patience?: { first: number; all: number }; app?: App; host?: Partial<Host> }
async function open({ patience, app, host: more }: Given = {}) {
	const [data, folder] = [tempFolder(), tempFolder()];
	const vault = new VaultStore(data, undefined, () => {}, (file, mayMake) => vaultKey(file, mayMake, "linux", async () => ({ code: 1, out: "" })));
	const did: { what: string; changed: Told[] }[] = [];
	const host = Object.assign(madeUpHost(), { userDid: (what: string, changed: Told[]) => void did.push({ what, changed }) }, more);
	writeFileSync(join(folder, "app.cjs"), PROGRAM);
	const sync = new Sync(vault, "5.0.16", app ?? (async () => ({ file: process.execPath, cwd: tmpdir(), args: [join(folder, "app.cjs"), folder] })), patience);
	sync.begin(host);
	ending.push(async () => (await sync.close(), await vault.close()));
	let [says, after] = [0, 0];
	const say = (what: object) => writeFileSync(join(folder, `say-${says++}.json`), `${JSON.stringify(what)}\n`);
	const heard = (): Fields[] => {
		const text = existsSync(join(folder, "heard")) ? readFileSync(join(folder, "heard"), "utf8") : "";
		if (/\\ud[89a-f]/.test(text)) throw new Error("Half an emoji: the Windows app can't read this line.");
		return text.split("\n").slice(0, -1).map((line) => JSON.parse(line));
	};
	return {
		vault, sync, host, did, heard, data,
		screen: vault.screen(),
		/** The next line of the made-up app, once so many of ours were heard: it answers each. */
		line: (what: object | string) => say({ after: ++after, raw: Buffer.from(typeof what === "string" ? what : `${JSON.stringify(what)}\n`, typeof what === "string" ? "latin1" : "utf8").toString("base64") }),
		quit: (exit = 0) => say({ after: ++after, exit }),
		began: () => JSON.parse(readFileSync(join(folder, "began"), "utf8")) as { pid: number; args: string[]; cwd: string; env: Record<string, string> },
		hasBegun: () => existsSync(join(folder, "began")) && readFileSync(join(folder, "began"), "utf8").endsWith("}"),
		over: () => until(async () => !(await sync.state()).now),
		last: async () => (await sync.state()).last,
	};
}
type It = Awaited<ReturnType<typeof open>>;

/** Makes the list and stops there. */
async function listed(it: It) {
	it.line(HELLO);
	await it.sync.start();
	await until(() => it.heard().length === 2);
	return it.heard()[1] as { entries: Fields[]; servers: Fields[]; unreadable: string[] };
}
/** One `take`, and the end. Gives what was answered. */
async function took(it: It, take: object): Promise<{ entries: Fields[]; marks: Record<string, string>; failed: Record<string, string> }> {
	await until(() => it.heard().length >= 2);
	const before = it.heard().length;
	it.line({ do: "take", id: before, ...take });
	await until(() => it.heard().length > before);
	return it.heard()[before] as never;
}
const isGone = (pid: number) => {
	try {
		return !process.kill(pid, 0);
	} catch {
		return true;
	}
};
const login = (password: string, more: object = {}) => ({ label: "Shop", kind: "login" as const, fields: { site: "shop.example", user: "mira", password }, ...more });
const damage = (data: string, table: string, name: string) => {
	const db = new DatabaseSync(join(data, "vault.db"));
	db.prepare(`UPDATE ${table} SET sealed = zeroblob(60) WHERE name = ?`).run(name);
	db.close();
};
const logOf = async ({ vault }: It): Promise<VaultUse[]> => (await vault.log(null)).filter(({ name, who }) => name && who !== "you" && who !== "a test");

test("a mark is made in just one way: the other program has the same three", () => {
	const marks: [SecretKind, Record<string, string>, string][] = [
		["login", { site: "https://shop.example", user: "mira", password: "made-up-1" }, "16a97f771bdf13800c3c646b8029d9e2a44594e7d5e804d78ba41a07333376a9"],
		["card", { holder: "Mira Holm", until: "08/29", number: "4000 0012 3456 4242", code: "123" }, "bbe7c668c7696c355c3ee233e53b3a0ad24c459a3d8427e863d05327334d8fb3"],
		["note", { text: "Left of the door:\n\t\"the small key\" \\ مفتاح 🔑\u0001" }, "434e5536e7ed6c545418faa66056f51a87d655e744f5771cd7f0293e1ef9e516"],
	];
	for (const [kind, fields, mark] of marks) expect(markOf(SALT, { kind, fields })).toBe(mark);
	expect(markOf(SALT, { kind: "login", fields: { password: "made-up-1", otp: "", user: "mira", site: "https://shop.example" } })).toBe(markOf(SALT, { kind: "login", fields: marks[0][1] }));
	expect(markOf(SALT, { kind: "key", fields: { value: "a" } })).not.toBe(markOf(SALT.replace("00", "01"), { kind: "key", fields: { value: "a" } }));
});

test("the list has the user's own entries with what stands open, and not even the name of anything else", async () => {
	const it = await open({ host: { keyed: async () => [
		{ id: "one", address: "https://one.example", has: true, strange: false }, { id: "two", address: "https://two.example", has: true, strange: true },
		{ id: "bare", address: "http://localhost:8080", has: false, strange: false },
	] } });
	await it.screen.add({ name: "shop", ...login("made-up-1") });
	await it.screen.add({ name: "card", label: "Card", kind: "card", fields: { number: "4000 0012 3456 4242", holder: "Mira", code: "code-987" } });
	await it.screen.add({ name: "note", label: "A note", kind: "note", fields: { text: "made-up-note" } });
	await it.screen.add({ name: "mail/key", label: "Mail", kind: "key", fields: { value: "made-up-mail" }, ask: true });
	await it.screen.add({ name: "hurt", ...login("made-up-hurt") });
	await it.vault.set("hurt/key", "made-up-hurt-2", "a test");
	const hidden = ["arbor/seal", "mcp/orders/key", "mcp/orders/sign-in", "media/key", "github/token", "tides/sign-in", "provider/gone/key", "provider/one/secretKey", "provider/bare/key"];
	for (const name of [...hidden, "provider/one/key", "provider/two/key"]) await it.vault.set(name, `made-up-of-${name}`, "a test");
	damage(it.data, "entries", "hurt");
	damage(it.data, "secrets", "hurt/key");
	damage(it.data, "secrets", "media/key");
	const list = await listed(it);
	expect(it.heard()[0]).toEqual({ do: "hello", version: 1, arbor: "5.0.16" });
	expect(list.entries.map(({ name, kind, open, ask }) => [name, kind, open, ask])).toEqual([
		["card", "card", { holder: "Mira", last4: "4242" }, true], ["mail/key", "key", {}, true], ["note", "note", {}, false],
		["provider/one/key", "key", {}, false], ["shop", "login", { site: "https://shop.example", user: "mira" }, false],
	]);
	const [card, , , key, shop] = list.entries;
	expect(card.changed).toBeGreaterThan(Date.now() - 60_000);
	expect(key).toMatchObject({ label: "One", mark: markOf(SALT, { kind: "key", fields: { value: "made-up-of-provider/one/key" } }) });
	expect(shop.mark).toBe(markOf(SALT, { kind: "login", fields: { site: "https://shop.example", user: "mira", password: "made-up-1" } }));
	expect(list.unreadable).toEqual(["hurt", "hurt/key", "provider/two/key"]);
	expect(list.servers).toEqual([{ id: "one", address: "https://one.example" }, { id: "two", address: "https://two.example" }, { id: "bare", address: "http://localhost:8080" }]);
	const all = JSON.stringify(it.heard());
	for (const no of [...hidden, "made-up-", "code-987"]) expect([no, all.includes(no)]).toEqual([no, false]);
	expect((await it.sync.state()).now).toEqual({ step: "asks", number: "4827" });
	expect(await logOf(it)).toEqual([]);
});

test("a vault that can't be opened has no list, and nothing is started", async () => {
	const it = await open();
	await it.vault.set("a", "made-up", "a test");
	await it.vault.close();
	await it.sync.start();
	await it.over();
	expect(await it.last()).toEqual({ says: "The vault is closed, as Arbor ends.", bad: true, failed: [] });
	expect(it.hasBegun()).toBe(false);
});

test("what the user said yes to is given, written and removed, each in the log, and the history knows the labels alone", async () => {
	const it = await open();
	await it.screen.add({ name: "shop", ...login("made-up-1"), ask: true });
	await it.screen.add({ name: "old", label: "Old", kind: "key", fields: { value: "made-up-old" } });
	await it.screen.add({ name: "mail", label: "Mail", kind: "key", fields: { value: "made-up-mail" }, ask: true });
	await listed(it);
	const first = await took(it, {
		give: ["mail"], remove: ["old"],
		put: [
			{ name: "shop", label: "The shop", kind: "login", fields: { site: "Shop.example/", user: "mira", password: "made-up-2" }, ask: false },
			{ name: "card", label: "Card", kind: "card", fields: { number: "4000001234564242" } }, { name: "note", label: "", kind: "note", fields: { text: "made-up-note" }, ask: false },
		],
	});
	expect(first).toMatchObject({ do: "took", id: 2, failed: {} } as object);
	expect(first.entries).toEqual([{ name: "mail", label: "Mail", kind: "key", fields: { value: "made-up-mail" }, ask: true }]);
	// As it is kept, not as it came.
	expect(first.marks.shop).toBe(markOf(SALT, { kind: "login", fields: { site: "https://shop.example", user: "mira", password: "made-up-2" } }));
	expect(Object.keys(first.marks)).toEqual(["shop", "card", "note"]);
	// The second tab, on what the first one left.
	expect((await took(it, { put: [{ name: "shop", ...login("made-up-3") }], remove: ["note"] })).failed).toEqual({});
	it.line({ do: "end", says: "5 updated, 2 deleted." });
	await it.over();
	expect(await it.last()).toEqual({ says: "5 updated, 2 deleted.", bad: false, failed: [] });
	expect((await it.vault.list()).map(({ name, label, ask }) => [name, label, ask])).toEqual([["card", "Card", true], ["mail", "Mail", true], ["shop", "Shop", true]]);
	expect(await it.screen.reveal("shop", "password")).toBe("made-up-3");
	expect((await logOf(it)).reverse().map(({ name, did, who }) => [name, did, who])).toEqual(
		[["mail", "read"], ["shop", "changed"], ["card", "added"], ["note", "added"], ["old", "removed"], ["shop", "changed"], ["note", "removed"]].map((row) => [...row, "the Windows app, by a sync"]));
	expect(it.did.map(({ what }) => what)).toEqual(["Synced the vault with the Windows app"]);
	expect(it.did[0].changed.map(({ name, state }) => `${name} ${state}`)).toEqual(["The shop changed", "Card new", "note new", "Old gone", "Shop changed", "note gone"]);
	expect(JSON.stringify([it.did, it.host.told, await it.vault.log(null), await it.sync.state()])).not.toContain("made-up-");
});

test("names that aren't the user's, that didn't stand in the list or that are damaged fail, and the rest counts", async () => {
	const it = await open();
	const own = ["arbor/seal", "mcp/orders/key", "media/key", "github/token", "tides/sign-in", "sign-in", "provider/gone/key"];
	for (const name of own) await it.vault.set(name, "made-up-own", "a test");
	await it.screen.add({ name: "hurt", ...login("made-up-hurt") });
	await it.screen.add({ name: "shop", ...login("made-up-1") });
	damage(it.data, "entries", "hurt");
	await listed(it);
	await it.screen.add({ name: "later", ...login("made-up-later") });
	const asked = [...own, "hurt", "later", "nothing", "__proto__"];
	const given = await took(it, { give: [...asked, "shop"] });
	expect(given.entries.map(({ name }) => name)).toEqual(["shop"]);
	for (const name of asked) expect(given.failed[name]).toBe("It didn't stand in the list of this sync.");
	expect(Object.keys((await took(it, { remove: asked })).failed)).toEqual(asked);
	const put = await took(it, { put: [...asked, "../up", "a b"].map((name) => ({ name, label: "x", kind: "key", fields: { value: "made-up-put" } })) });
	expect(Object.keys(put.failed)).toEqual([...asked, "../up", "a b"].filter((name) => name !== "nothing"));
	expect(put.failed.later).toBe(CHANGED);
	expect(Object.keys(put.marks)).toEqual(["nothing"]);
	for (const name of own) expect(await it.vault.get(name, "a test")).toBe("made-up-own");
	expect(await it.screen.reveal("later", "password")).toBe("made-up-later");
});

test("what comes goes through what the user's own typing goes through", async () => {
	const it = await open();
	await it.screen.add({ name: "shop", ...login("made-up-1") });
	await listed(it);
	const bad: [string, object, string][] = [
		["a", { kind: "login", fields: { site: "ftp://x", password: "made-up-9" } }, "no address of a site"], ["b", { kind: "login", fields: { site: "x.example", user: "u" } }, "nothing secret"],
		["c", { kind: "card", fields: { number: "4", password: "made-up-9" } }, "no such field"], ["d", { kind: "toString", fields: {} }, "of a kind"], ["e", { kind: "key", fields: { value: 7 } }, "can't be read"],
		["f", { kind: "key", fields: ["made-up-9"] }, "can't be read"], ["g", { kind: "key", fields: { value: "" } }, "nothing secret"], ["shop", { kind: "note", fields: { text: "made-up-9" } }, "Here it is a sign-in."],
	];
	const { failed, marks } = await took(it, { put: bad.map(([name, what]) => ({ name, label: name.toUpperCase(), ...what })) });
	for (const [name, , why] of bad) expect(failed[name]).toContain(why);
	expect([marks, JSON.stringify(failed).includes("made-up-9"), (await it.vault.list()).length]).toEqual([{}, false, 1]);
	it.line({ do: "end", says: "Done." });
	await it.over();
	expect((await it.last())?.failed.map(({ label }) => label)).toEqual(["A", "B", "C", "D", "E", "F", "G", "Shop"]);
});

test("what changed since the list stays as it is: its value, its label, its switch, or that it is gone", async () => {
	const it = await open();
	const names = ["value", "label", "ask", "gone", "same"];
	for (const name of names) await it.screen.add({ name, ...login("made-up-1") });
	await listed(it);
	await it.screen.change("value", { fields: { password: "made-up-newer" } });
	await it.screen.change("label", { label: "Another" });
	await it.screen.change("ask", { ask: true });
	await it.screen.remove("gone");
	const changed = Object.fromEntries(names.slice(0, 4).map((name) => [name, CHANGED]));
	expect((await took(it, { give: names })).failed).toEqual(changed);
	expect((await took(it, { put: names.map((name) => ({ name, ...login("made-up-2") })) })).failed).toEqual(changed);
	expect((await took(it, { remove: names })).failed).toEqual(changed);
	expect((await it.vault.list()).map(({ name }) => name).sort()).toEqual(["ask", "label", "value"]);
	expect(await it.screen.reveal("value", "password")).toBe("made-up-newer");
});

test("a server's key is written by the engine, for the address of the list alone", async () => {
	const servers = [{ id: "one", address: "https://one.example", has: true, strange: false }, { id: "two", address: "https://two.example", has: false, strange: false }];
	const calls: unknown[] = [];
	let moved = false;
	const it = await open({ host: {
		keyed: async () => servers.map((one) => ({ ...one, address: moved ? "https://other.example" : one.address })),
		setKey: async (id, address, has, write) => {
			calls.push([id, address, has]);
			if (moved) throw new Error("Its server was changed meanwhile. Sync again.");
			write();
		},
	} });
	await it.vault.set("provider/one/key", "made-up-1", "a test");
	await listed(it);
	const key = (name: string, value: string, more: object = {}) => ({ name, label: "K", kind: "key", fields: { value }, ask: true, ...more });
	expect((await took(it, { put: [key("provider/one/key", " made-up-2 "), key("provider/two/key", "made-up-3"), key("provider/three/key", "made-up-4"), key("provider/one/token", "made-up-5")] })).failed)
		.toEqual({ "provider/three/key": "Arbor keeps no entry of the user's under this name.", "provider/one/token": "Arbor keeps no entry of the user's under this name." });
	expect([await it.vault.get("provider/one/key", "a test"), await it.vault.get("provider/two/key", "a test")]).toEqual(["made-up-2", "made-up-3"]);
	expect((await took(it, { remove: ["provider/two/key"] })).failed).toEqual({});
	expect(calls).toEqual([["one", "https://one.example", true], ["two", "https://two.example", true], ["two", "https://two.example", false]]);
	moved = true;
	expect((await took(it, { give: ["provider/one/key"] })).failed).toEqual({ "provider/one/key": CHANGED });
	expect((await took(it, { put: [key("provider/one/key", "made-up-6")] })).failed["provider/one/key"]).toContain("was changed meanwhile");
	expect(await it.vault.get("provider/one/key", "a test")).toBe("made-up-2");
});

test("one entry that is too large for a line fails by its name, and the others go", async () => {
	const it = await open();
	for (const name of ["a", "b", "c"]) await it.screen.add({ name, label: name, kind: "note", fields: { text: name === "b" ? "x".repeat(3_600_000) : "made-up" } });
	await listed(it);
	const { entries, failed } = await took(it, { give: ["a", "b", "c"] });
	expect([entries.map(({ name }) => name), failed]).toEqual([["a", "c"], { b: "It is too large for a sync." }]);
}, 20_000);

const HALF = "🔑"[0];

test("half an emoji in a label or a reason is mended on the way, and the mark doesn't change with the label", async () => {
	const [reason, moved] = [clip(`${"x".repeat(299)}🔑`, 300), { id: "one", address: "https://one.example", has: true, strange: false }];
	expect(reason).toBe(`${"x".repeat(299)}${HALF}…`);
	const it = await open({ host: { keyed: async () => [moved], setKey: async () => Promise.reject(new Error(reason)) } });
	await it.vault.set("provider/one/key", "made-up-1", "a test");
	await it.screen.add({ name: "shop", ...login("made-up-1"), label: `Shop ${HALF}` });
	const { entries, unreadable } = await listed(it);
	const shop = entries.find(({ name }) => name === "shop");
	// The first of the three fixed marks.
	expect([shop?.label, shop?.mark, unreadable]).toEqual(["Shop \ufffd", "16a97f771bdf13800c3c646b8029d9e2a44594e7d5e804d78ba41a07333376a9", []]);
	const { entries: [given], failed } = await took(it, { give: ["shop"], put: [{ name: "provider/one/key", label: "K", kind: "key", fields: { value: "made-up-2" } }] });
	expect(given).toMatchObject({ label: "Shop \ufffd", fields: { site: "https://shop.example", user: "mira", password: "made-up-1" } });
	expect(failed).toEqual({ "provider/one/key": `${"x".repeat(299)}\ufffd…` });
	expect((await it.screen.list()).find(({ name }) => name === "shop")?.label).toBe(`Shop ${HALF}`); // Here nothing was changed.
});

test("an entry with half an emoji in a field is left alone on both sides, and the others go", async () => {
	const it = await open();
	const secret = `made-up-${HALF}`;
	await it.screen.add({ name: "half", ...login(secret) });
	await it.screen.add({ name: "open", ...login("made-up-1"), fields: { site: "shop.example", user: `mira${HALF}`, password: "made-up-1" } });
	await it.screen.add({ name: "shop", ...login("made-up-🔑") });
	await it.screen.add({ name: "turns", ...login("made-up-1") });
	const list = await listed(it);
	expect([list.entries.map(({ name }) => name), list.unreadable]).toEqual([["shop", "turns"], ["half", "open"]]);
	await it.screen.change("turns", { fields: { password: secret } });
	const no = "It didn't stand in the list of this sync.";
	const given = await took(it, { give: ["half", "open", "turns", "shop"], remove: ["half"], put: [{ name: "open", ...login("made-up-2") }] });
	expect(given.entries).toMatchObject([{ name: "shop", fields: { password: "made-up-🔑" } }]);
	expect(given.failed).toEqual({ half: no, open: "There is one of this name that can't be opened.", turns: CHANGED });
	expect([await it.screen.reveal("half", "password"), await it.screen.reveal("open", "password")]).toEqual([secret, "made-up-1"]);
	it.line({ do: "end", says: "1 updated." });
	await it.over();
	expect(await it.last()).toMatchObject({ says: "1 updated.", bad: false });
});

const ODD = "The Windows app said something that this Arbor doesn't understand. Are both up to date?";
const LOST = "The Windows app was gone before the sync was done.";
for (const [what, say, why] of [
	["takes before the list", [{ do: "take", id: 1, give: ["shop"] }], ODD], ["speaks another version", [{ ...HELLO, version: 2 }], ODD], ["has no salt", [{ ...HELLO, salt: "" }], ODD],
	["wants what nobody knows", [HELLO, { do: "dance" }], ODD], ["asks for no names", [HELLO, { do: "take", id: 1, give: "shop" }], ODD], ["speaks no JSON", ["made-up-secret, not JSON\n"], ODD],
	["speaks no UTF-8", [HELLO, "{\"do\":\"end\",\"says\":\"\xff\"}\n"], ODD], ["refuses", [{ do: "end", error: "A sync is running already." }], "A sync is running already."],
	["hears a no", [HELLO, { do: "end", error: "You said no in the Windows app." }], "You said no in the Windows app."],
	["ends at once", [null], LOST], ["ends after its number", [HELLO, null], LOST], ["breaks off within a line", [HELLO, "{\"do\":\"end\""], LOST],
] as [string, (object | string | null)[], string][])
	test(`an app that ${what} ends the sync, and nothing has changed`, async () => {
		const it = await open();
		await it.screen.add({ name: "shop", ...login("made-up-1") });
		for (const line of say) line === null ? it.quit(1) : it.line(line);
		await it.sync.start();
		if (what === "breaks off within a line") {
			await until(() => it.heard().length === 2);
			await new Promise((done) => setTimeout(done, 100)); // Until the half line is there.
			expect((await it.sync.state()).now?.step).toBe("asks");
			process.kill(it.began().pid);
		}
		await it.over();
		expect(await it.last()).toEqual({ says: why, bad: true, failed: [] });
		await until(() => isGone(it.began().pid));
		expect([await it.screen.reveal("shop", "password"), it.heard().some((one) => one.do === "took")]).toEqual(["made-up-1", false]);
	});

test("a line that doesn't end is given up after 4 MB", async () => {
	const long = await open();
	long.line("x".repeat(4 * 2 ** 20 + 70_000));
	await long.sync.start();
	await long.over();
	expect((await long.last())?.says).toBe(ODD);
}, 20_000);

test("an app that dies after a yes: what was done stays, and the page hears both", async () => {
	const it = await open();
	await listed(it);
	await took(it, { put: [{ name: "shop", ...login("made-up-1") }] });
	it.quit(1);
	await it.over();
	expect(await it.last()).toEqual({ says: `${LOST} What was synced before stays so.`, bad: true, failed: [] });
	expect(it.did.length).toBe(1);
});

test("a thousand entries go, and a cancel in the middle of them ends it at once", async () => {
	const it = await open();
	const names = Array.from({ length: 1000 }, (_, n) => `note-${n}`);
	const raw = await it.vault.raw("a test");
	raw.alone(() => names.forEach((name) => raw.write(name, { kind: "note", label: name, fields: { text: `made-up-${name}` } })));
	expect((await listed(it)).entries.length).toBe(1000);
	expect((await took(it, { give: names })).entries.length).toBe(1000);
	it.line({ do: "take", id: 9, remove: names });
	await until(async () => (await it.vault.names()).length < 990);
	await it.sync.cancel();
	await it.over();
	expect(await it.last()).toEqual({ says: "The sync was cancelled. What was synced before stays so.", bad: false, failed: [] });
	expect((await it.vault.names()).length).toBeGreaterThan(0);
	expect(it.did[0].changed.length).toBe(1000 - (await it.vault.names()).length);
}, 30_000);

test("one that never answers is ended, as is one that takes too long", async () => {
	const silent = await open({ patience: { first: 700, all: 60_000 } });
	await silent.sync.start();
	expect((await silent.sync.state()).now).toEqual({ step: "starts", number: "" });
	await silent.over();
	expect(await silent.last()).toEqual({ says: "The Windows app didn't answer.", bad: true, failed: [] });
	const slow = await open({ patience: { first: 60_000, all: 300 } });
	await listed(slow);
	await slow.over();
	expect((await slow.last())?.says).toContain("longer than ten minutes");
	for (const it of [silent, slow]) await until(() => !it.hasBegun() || isGone(it.began().pid));
});

test("a cancel and the end of Arbor end the app at once, a second start is refused, and a new one can begin", async () => {
	const it = await open();
	await listed(it);
	await expect(it.sync.start()).rejects.toThrow("already");
	await it.sync.seen("3 updated."); // A page that is late with it ends nothing.
	expect((await it.sync.state()).now?.step).toBe("asks");
	await it.sync.cancel();
	await it.over();
	expect(await it.last()).toBeNull();
	await until(() => isGone(it.began().pid));
	const closing = await open();
	await listed(closing);
	await closing.sync.close();
	await until(() => isGone(closing.began().pid));
	expect((await closing.sync.state()).now).toBeNull();
});

test("the app gets one argument and a plain environment; one that isn't there says what is missing", async () => {
	process.env.MADE_UP_API_KEY = "made-up-in-the-environment";
	ending.push(async () => delete process.env.MADE_UP_API_KEY);
	const it = await open();
	await listed(it);
	const { args, cwd, env } = it.began();
	expect([args, realpathSync(cwd), "MADE_UP_API_KEY" in env]).toEqual([["--vault-sync"], realpathSync(tmpdir()), false]);
	// As `windowsApp` says it. Under the vault's heading the line names what needs it.
	const none = await open({ app: async () => "This needs Arbor's Windows app, which isn't installed." });
	const why = "A sync needs Arbor's Windows app, which isn't installed.";
	expect(await none.sync.state()).toEqual({ can: false, why, now: null, last: null });
	await none.sync.start();
	await none.over();
	await none.sync.cancel(); // Pressed too late: what came of it is still told.
	expect(await none.last()).toEqual({ says: why, bad: true, failed: [] });
	await none.sync.seen("Another one."); // A page that is slow, and saw the one before.
	expect(await none.last()).toEqual({ says: why, bad: true, failed: [] });
	await none.sync.seen(why);
	expect(await none.last()).toBeNull();
	const wrong = await open({ app: async () => ({ file: join(tempFolder(), "gone.exe"), cwd: tmpdir() }) });
	await wrong.sync.start();
	await wrong.over();
	expect((await wrong.last())?.says).toBe("The Windows app couldn't be started.");
});
