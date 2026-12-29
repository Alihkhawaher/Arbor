import { afterEach, expect, test } from "bun:test";
import { mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { type MadeUpContext, madeUpContext, madeUpHost, madeUpSession, tempFolder } from "../../testing";
import type { Fields } from "../util";
import { vaultKey } from "../vault/key";
import { VaultStore } from "../vault/store";
import { vaultTools } from "../vault/tools";
import { argumentFault, kindOf, manifestOf } from "./format";
import { yesKey } from "./guards";
import { BEFORE } from "./shelf";
import { ConnectorTools } from "./tools";

const FILES_OF_THIS = join(import.meta.dirname, "..", "files");
const SECRET = "made-up-secret-1234567890";
const ending: (() => unknown)[] = [];
afterEach(async () => {
	for (const end of ending.splice(0).reverse()) await end();
	// It lets go of a closed database's file only then.
	(globalThis as unknown as { Bun: { gc(now: boolean): void } }).Bun.gc(true);
});

/** A whole connector, with every guard. */
const ACTIONS = `
import { appendFileSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
const text = (description) => ({ type: "string", description });
const one = (name, kind, more, run) => ({
	name, kind, description: "Does what " + name + " says, for a test.",
	input: { type: "object", properties: { id: text("Which one") } },
	guide: { when: "In tests.", returns: "What it did.", watch: "Look twice.", example: { id: "a" } }, run, ...more,
});
const did = (ctx, what) => (appendFileSync(join(ctx.dataDir, "did"), what + "\\n"), { did: what });
export const actions = [
	one("show", "read", {}, async ({ id }, ctx) => {
		ctx.log("looking at", { id });
		if (id === "bad") throw new Error("There is no bad.");
		if (id === "hang") await new Promise((done) => setTimeout(done, 60_000));
		if (id === "crash") process.exit(7);
		if (id === "env") return Object.keys(process.env);
		return { id, seen: ctx.settings.get("seen", 0) };
	}),
	one("save", "write", {}, async ({ id }, ctx) => (ctx.settings.set("seen", 5), did(ctx, "save " + id))),
	one("wipe", "destructive", {
		guard: { why: "It is gone for good.", after: [{ action: "show", same: ["id"], minutes: 5 }] },
	}, async ({ id }, ctx) => did(ctx, "wipe " + id)),
	one("pay", "write", { guard: "It pays real money." }, async (_args, ctx) => did(ctx, "pay")),
	one("ship", "write", {
		guard: async ({ id }) => id === "test" || (id === "odd" ? undefined : id + " is live."),
	}, async ({ id }, ctx) => did(ctx, "ship " + id)),
	one("whisper", "read", { timeoutSeconds: 20 }, async ({ id }, ctx) => {
		if (id === "set") return ctx.secrets.set("token", "${SECRET}-new");
		if (id === "set-shared") return ctx.secrets.set("other/token", "x");
		const key = await ctx.secrets.get(id === "cut" ? "token" : id ?? "token", "The key of the test service");
		if (id === "cut") {
			console.log("x".repeat(3985) + key);
			process.stdout.write("half " + key.slice(0, 14));
			await new Promise((done) => setTimeout(done, 200));
			process.stdout.write(key.slice(14) + " whole ");
			await new Promise((done) => setTimeout(done, 200));
			return { [key]: 1, list: [{ ["the " + key]: key }] };
		}
		console.log("key", key);
		if (id === "leak/error") throw new Error("Wrong key " + key);
		return {
			key, base64: Buffer.from("user:" + key).toString("base64"),
			address: "https://x/?k=" + encodeURIComponent(key), length: key.length,
		};
	}),
];
`;
const TESTS = `
import assert from "node:assert/strict";
import test from "node:test";
import { actions } from "../actions.mjs";
test("show, save, wipe, pay, ship and whisper are there", () => assert.equal(actions.length, 6));
test("the guard of ship", async () => assert.equal(await actions[4].guard({ id: "test" }), true));
`;
const FILES = {
	"connector.json": JSON.stringify({ title: "Shop", summary: "Things of a made-up shop.", rules: ["Only for tests."] }),
	"actions.mjs": ACTIONS,
	"GUIDE.md": "How to use the shop.", "tests/shop.test.mjs": TESTS,
};

function world() {
	const data = tempFolder();
	const vault = new VaultStore(
		data, undefined, () => {}, (file, mayMake) => vaultKey(file, mayMake, "linux", async () => ({ code: 1, out: "" })),
	);
	ending.push(() => vault.close());
	writeFileSync(join(data, "connectors-kept.json"), `{ "quick-checks": {} }`); // It was there already and was taken away.
	const connectors = new ConnectorTools({ folder: join(data, "connectors"), data, files: FILES_OF_THIS, node: "node" }, vault);
	const host = madeUpHost({ settings: { "connectors.time": 20 } });
	connectors.start(host);
	const put = (files: Record<string, string>, name = "shop") => {
		for (const [file, text] of Object.entries(files)) {
			const path = join(data, "connectors", name, file);
			mkdirSync(join(path, ".."), { recursive: true });
			writeFileSync(path, text);
		}
	};
	const context = (session = "one"): MadeUpContext => {
		const made = madeUpContext({ id: session }, host);
		made.askSecret = async (name, why) => {
			made.asked.push(`${name}: ${why}`);
			const typed = made.replies.shift();
			if (typed) await vault.set(name, typed, "you");
			return !!typed;
		};
		return made;
	};
	const tool = (name: string) => connectors.tools().find((one) => one.name === `connectors_${name}`)!;
	return {
		data, vault, connectors, host, put, context,
		async call(name: string, args: Fields, at = context()) {
			await tool(name).check(args, at); // As the engine does, with the same arguments.
			const { ok, text } = await tool(name).run(args, at);
			return ok ? text : `NO ${text}`;
		},
		check: async (name: string, args: Fields, session = "one") => tool(name).check(args, madeUpContext({ id: session }, host)),
		did: () => {
			try {
				return readFileSync(join(data, "connectors-data/shop/did"), "utf8").trim().split("\n");
			} catch {
				return [];
			}
		},
	};
}

const shop = (action: string, id?: string) => ({ name: "shop", action, args: id === undefined ? {} : { id } });

test("a new connector doesn't run before its tests passed, a changed one neither", async () => {
	const at = world();
	expect(await at.call("find", {})).toContain("build one");
	at.put(FILES);
	expect(await at.call("find", { query: "shop" })).toContain("Run connectors_test for shop first");
	expect(await at.call("read", shop("show"))).toContain("NO shop doesn't run now");
	expect((await at.check("test", { name: "shop" })).needs?.[0]).toMatchObject({ allowedBy: "approvals.connectors" });
	expect(await at.call("test", { name: "shop" })).toContain("It lacks nothing by the rules.");
	expect(await at.call("read", shop("show", "a"))).toContain('"id": "a"');

	at.put({ "actions.mjs": ACTIONS.replace("There is no bad.", "Nothing bad here.") });
	expect(await at.call("read", shop("show", "a"))).toContain("was changed since its tests passed");
	at.put({ "tests/shop.test.mjs": TESTS.replace("length, 6", "length, 7") });
	expect(await at.call("test", { name: "shop" })).toMatch(/NO The tests of shop did not pass[^]*7/);
	expect(await at.call("read", shop("show", "a"))).toContain("NO");
	at.put(FILES);
	expect(await at.call("read", shop("show", "a"))).toContain('"id": "a"'); // As it was when it passed.
	expect(at.host.told[0]).toEqual({ type: "changed", what: "connectors" });
	const did: unknown[] = [];
	at.host.userDid = (...told) => void did.push(told);
	await at.connectors.setOn("shop", false);
	expect(did).toMatchObject([["Switched the connector shop off", [{ kind: "connector", name: "shop", before: "On", after: "Off" }]]]);
}, 30_000);

test("actions run in a process of their own: log, faults, a crash, a time limit, a stop, no keys around", async () => {
	const at = world();
	at.put(FILES);
	process.env.MADE_UP_API_KEY = SECRET;
	await at.call("test", { name: "shop" });
	const context = at.context();
	expect(await at.call("read", shop("show", "a"), context)).toContain(
		"Watch for this with shop:\n- Only for tests.\n- Look twice."
	);
	expect(context.shown).toBe('looking at {"id":"a"}\n');
	expect(await at.call("read", shop("show", "a"), context)).not.toContain("Watch for this");
	const [env, bad, crash] = await Promise.all(["env", "bad", "crash"].map((id) => at.call("read", shop("show", id))));
	delete process.env.MADE_UP_API_KEY;
	expect(env).not.toContain("MADE_UP_API_KEY");
	expect(bad).toMatch(/NO Error: There is no bad\.[^]*looking at[^]*Arguments:/);
	expect(crash).toContain("ended without an answer (exit code 7)");
	expect(await at.call("read", shop("show", undefined))).toContain('"seen": 0');
	expect(await at.call("read", { ...shop("show"), args: { od: 1 } })).toContain('there is no argument "od"');
	expect(await at.call("read", { ...shop("show"), args: '{"id":"b"}' })).toContain('"id": "b"');

	const stopped = at.call("read", shop("show", "hang"), context);
	setTimeout(() => context.stop(), 300);
	expect(await stopped).toContain("NO Stopped.");
	at.host.settings["connectors.time"] = -4.5; // The start has five seconds on top.
	expect(await at.call("read", shop("show", "hang"))).toContain("wasn't done");
}, 30_000);

test("the first change gives the guide, then asks, and destructive ones always ask", async () => {
	const at = world();
	at.put(FILES);
	await at.call("test", { name: "shop" });
	expect(await at.call("read", shop("save", "a"))).toContain("call it with connectors_act");
	// It only gives the guide: no failure, and the row doesn't say that it saved something.
	expect(await at.check("act", shop("save", "a"))).toEqual({ title: "Read how Shop works", inPlan: true, changes: [] });
	const first = await at.call("act", shop("save", "a"));
	expect(first.startsWith("Nothing was done yet")).toBe(true);
	expect(first).toContain("How to use the shop.");
	expect(at.did()).toEqual([""].filter(Boolean));
	const check = await at.check("act", shop("save", "a"));
	expect(check.title).toBe("Shop: save");
	expect(check.inPlan).toContain("Plan mode only reads");
	expect(check.changes).toBeUndefined();
	expect(check.needs).toEqual([{
		why: "Changes something with the connector Shop", allowedBy: "approvals.connectors",
		again: {
			keys: [
				yesKey("shop", { name: "save", kind: "write", about: "Does what save says, for a test.", input: {}, guide: {} }),
			],
			label: "for save of Shop", until: "ever",
		},
	}]);
	expect(await at.call("act", shop("save", "a"))).toContain("save a");
	// Another session hasn't read it.
	expect(await at.call("act", shop("save", "a"), at.context("two"))).toContain("Nothing was done yet");
	expect(await at.call("read", shop("show", "a"))).toContain('"seen": 5');

	await at.call("read", shop("show", "a"));
	const wipe = await at.check("act", shop("wipe", "a"));
	expect(wipe.needs).toEqual([{ why: "Shop: this can't be taken back", always: true, final: true }]);
}, 30_000);

test("what couldn't run when it was judged doesn't run later in the same answer, as nobody was asked", async () => {
	const at = world();
	at.put(FILES);
	await at.call("test", { name: "shop" });
	const tool = (name: string) => at.connectors.tools().find((one) => one.name === `connectors_${name}`)!;
	/** All calls of an answer are looked at before the first runs. */
	const answer = async (...calls: [string, Fields][]) => {
		const context = at.context();
		const needs = await Promise.all(calls.map(async ([name, args]) => (await tool(name).check(args, context)).needs));
		const [texts, went]: [string[], boolean[]] = [[], []];
		for (const [name, args] of calls) {
			const { ok, text } = await tool(name).run(args, context);
			texts.push(text);
			went.push(ok);
		}
		return { needs, texts, went };
	};
	const two = await answer(["act", shop("save", "a")], ["act", shop("save", "b")]);
	expect(two.needs).toEqual([undefined, undefined]);
	expect(two.went).toEqual([true, false]);
	expect(two.texts[0]).toContain("How to use the shop.");
	expect(two.texts[1]).toContain("the user wasn't asked");
	at.connectors.forget("one");
	expect((await answer(["guide", { name: "shop" }], ["act", shop("save", "a")])).texts[1]).toContain("the user wasn't asked");
	// The guard held it when it was judged; the step before it lets it go.
	expect((await answer(["read", shop("show", "a")], ["act", shop("wipe", "a")])).texts[1]).toContain("the user wasn't asked");
	expect(at.did()).toEqual([]);
	const asked = await answer(["act", shop("wipe", "a")]);
	expect(asked.needs[0]?.length).toBe(1);
	expect(asked.texts[0]).toContain("wipe a");
}, 30_000);

test("every guard holds: steps for the same thing, its own check, and blocked", async () => {
	const at = world();
	at.put(FILES);
	await at.call("test", { name: "shop" });
	await at.call("guide", { name: "shop" });
	expect(await at.call("act", shop("wipe", "a"))).toContain(
		"First, in this session:\n- shop.show (the same id, within 5 minutes)"
	);
	await at.call("read", shop("show", "b"));
	await at.call("read", shop("show", "bad"));
	expect(await at.call("act", shop("wipe", "a"))).toContain("held back");
	expect(await at.call("act", shop("wipe", "bad"))).toContain("held back"); // That look failed.
	expect((await at.check("act", shop("wipe", "a"))).needs).toBeUndefined(); // Nobody is asked for what won't run.
	expect(await at.call("act", shop("wipe", "b"))).toContain("wipe b");
	expect(await at.call("act", shop("pay"))).toMatch(/is blocked[^]*It pays real money/);
	expect(await at.call("act", shop("ship", "live"))).toContain("said no, and nothing was done.\nlive is live.");
	expect(await at.call("act", shop("ship", "odd"))).toContain("Its own check must pass first.");
	expect(await at.call("act", shop("ship", "test"))).toContain("ship test");
	expect(at.did()).toEqual(["wipe b", "ship test"]);
	at.connectors.forget("one");
	await at.call("guide", { name: "shop" });
	expect(await at.call("act", shop("wipe", "b"))).toContain("held back");
}, 30_000);

test("a guard that lost something asks each time, until the user agreed", async () => {
	const at = world();
	at.put(FILES);
	await at.call("test", { name: "shop" });
	at.put({
		"actions.mjs": ACTIONS.replace(
			', minutes: 5 }] }', ' }], blocked: false }',
		).replace('{ guard: "It pays real money." }', "{}"),
	});
	expect(await at.call("test", { name: "shop" })).toContain("passed");
	await at.call("guide", { name: "shop" });
	const pay = await at.check("act", shop("pay"));
	expect(pay.needs?.[0]).toMatchObject({
		always: true, why: "This action has less of a guard than before. Before: Blocked: it doesn't run. Why: It pays real money.",
	});
	expect((await at.check("act", shop("pay"))).needs?.length).toBe(2);
	expect(await at.call("act", shop("pay"))).toContain("pay");
	expect((await at.check("act", shop("pay"))).needs?.length).toBe(1);
	await at.call("read", shop("show", "a"));
	expect((await at.check("act", shop("wipe", "a"))).needs?.length).toBe(2);
}, 30_000);

test("secrets: its own, shared ones, none of Arbor's; asked for once, and in no result", async () => {
	const at = world();
	at.put(FILES);
	await at.call("test", { name: "shop" });
	expect((await at.connectors.list())[0].missing).toEqual([]); // Its code doesn't name them.
	const context = at.context();
	expect(await at.call("read", shop("whisper"), context)).toContain("the user didn't give it");
	context.replies.push(SECRET);
	const said = await at.call("read", shop("whisper"), context);
	expect(context.asked.at(-1)).toBe("connectors/shop/token: The key of the test service");
	expect(said).toContain(`"length": ${SECRET.length}`);
	for (const form of [SECRET, Buffer.from(`user:${SECRET}`).toString("base64").slice(8, 30)])
		expect(said + context.shown).not.toContain(form);
	expect(context.shown).toContain("key [secret]");
	await at.vault.set("weather/key", SECRET, "you");
	await at.vault.set("provider/one/key", SECRET, "you");
	await at.vault.set("connectors/other/token", SECRET, "you");
	await at.vault.set("leak/error", SECRET, "you");
	expect(await at.call("read", shop("whisper", "weather/key"))).toContain("[secret]");
	expect(await at.call("read", shop("whisper", "leak/error"))).toContain("Wrong key [secret]");
	await at.vault.screen().change("weather/key", { ask: true });
	const [no, yes] = [at.context(), at.context()];
	[no.replies, yes.replies] = [["no"], ["yes"]];
	expect(await at.call("read", shop("whisper", "weather/key"), no)).toContain("didn't allow the use");
	expect(await at.call("read", shop("whisper", "weather/key"), yes)).toContain("[secret]");
	expect([no.asked, yes.asked]).toEqual([["weather/key"], ["weather/key"]]);
	for (const name of ["provider/one/key", "connectors/other/token", "mcp/x/sign-in"])
		expect(await at.call("read", shop("whisper", name))).toContain("not for connectors");
	expect(await at.call("read", shop("whisper", "set-shared"))).toContain("only under plain names");
	await at.call("read", shop("whisper", "set"));
	expect(await at.vault.get("connectors/shop/token", "a test")).toBe(`${SECRET}-new`);
	expect(
		(await at.vault.log(null)).some(
			({ who, session, did }) => who === "the connector shop" && session === "one" && did === "read"
		)
	).toBe(true);
	for (const file of readdirSync(at.data))
		if (file.endsWith(".json")) expect(readFileSync(join(at.data, file), "utf8")).not.toContain(SECRET);
}, 30_000);

test("a secret is in no name of a field, and in no text that was cut or came in pieces", async () => {
	const at = world();
	at.put(FILES);
	await at.vault.set("connectors/shop/token", SECRET, "a test");
	await at.call("test", { name: "shop" });
	const context = at.context();
	const text = await at.call("read", shop("whisper", "cut"), context);
	expect(text).toContain('"[secret]": 1');
	expect(text).toContain('"the [secret]": "[secret]"');
	expect(context.shown).toContain("half [secret] whole");
	for (const said of [text, context.shown]) expect(said).not.toContain(SECRET.slice(0, 8));
}, 30_000);

test("what a connector lacks is named by the rules' numbers, and a wrong guard makes an action uncallable", async () => {
	const at = world();
	at.put({
		"actions.mjs": `export const actions = [
			{
				name: "delete_it", kind: "read", description: "x", input: { properties: { id: { type: "string" } } },
				guide: { example: { id: 5 } }, run: () => 1,
			},
			{ name: "odd", guard: { why: "x", blockd: true }, run: () => 1 },
			{ name: "Bad Name", run: 5 },
			{
				name: "go", kind: "read", description: "Goes on to the next one",
				guard: { why: "x", after: [{ action: "nowhere" }] }, input: {}, run: () => 1,
			},
		];`,
		"tests/a.test.mjs": 'import test from "node:test"; test("odd", () => {});',
	}, "bare");
	const said = await at.call("test", { name: "bare" });
	for (const gap of [
		"S1 connector.json", "S2 GUIDE.md", "S3 delete_it", "S5 delete_it: a description of id",
		"S6 delete_it: in its guide: when, returns, watch", "S6 delete_it: an example that fits",
		"S7 delete_it", "S8 delete_it: a guard", 'odd: its guard is wrong: it knows no "blockd"',
		"Bad Name: its name must be lower_snake_case; run(args, ctx) is missing", "S8 go: a step that is there: nowhere",
	]) expect(said).toContain(gap);
	expect(await at.call("act", { name: "bare", action: "odd" })).toContain("can't be called");
	expect((await at.connectors.list())[0].actions[0]).toMatchObject({ name: "delete_it", kind: "destructive" });
	await at.connectors.setOn("bare", false);
	expect(await at.call("read", { name: "bare", action: "delete_it" })).toContain("turned it off");
	expect((await at.connectors.list())[0].on).toBe(false);
	expect(await at.call("read", { name: "../bare", action: "x" })).toContain("There is no connector");
	at.put({ "connector.json": '{"kinds": {"go": "red"}}' }, "bare");
	await at.connectors.setOn("bare", true);
	expect(await at.call("test", { name: "bare" })).toContain("the kind of go must be read, write or destructive");
}, 30_000);

/** A connector with this code before its actions, whose action `show` gives what `run` is. */
const small = (run: string, more = "", action = "") => ({
	"connector.json": "{}", "tests/a.test.mjs": 'import test from "node:test"; test("made up", () => {});',
	"actions.mjs": `${more}
export const actions = [{ name: "show", kind: "read", description: "Shows it.", input: {}, ${action} run: ${run} }];`,
});
const show = (name: string, action = "show") => ({ name, action, args: {} });

test("code that the tests don't count for isn't loaded, however it is asked for", async () => {
	const at = world();
	at.put({ "do.mjs": 'export const what = () => "shared";', "do.cjs": 'exports.what = () => "shared";' }, "_shared");
	const outside = "isn't loaded: nobody would notice";
	at.put(small("() => what()", 'import { what } from "../_shared/do.mjs";'), "one");
	expect(await at.call("test", { name: "one" })).toContain(outside);
	at.put(small("() => what()", 'import { what } from "made-up-package";'), "two");
	at.put(
		{ "package.json": '{"exports": "./i.mjs"}', "i.mjs": "export const what = () => 1;" }, "two/node_modules/made-up-package",
	);
	expect(await at.call("test", { name: "two" })).toContain(outside);
	const calls = {
		three: small('async () => (await import("../_shared/do.mjs")).what()'),
		four: small(
			'() => createRequire(import.meta.url)("../_shared/do.cjs").what()', 'import { createRequire } from "node:module";',
		),
	};
	for (const [name, files] of Object.entries(calls)) {
		at.put(files, name);
		expect(await at.call("test", { name })).toContain("passed");
		expect(await at.call("read", show(name))).toContain(outside);
	}
	at.put({
		...small("() => what() + more.what()", 'import { what } from "./_lib/a.mjs"; import more from "./_lib/b.cjs";'),
		"_lib/a.mjs": 'export const what = () => "own ";', "_lib/b.cjs": 'exports.what = () => "code";',
	}, "five");
	expect(await at.call("test", { name: "five" })).toContain("passed");
	expect(await at.call("read", show("five"))).toContain("own code");
}, 60_000);

test("a secret that a call got is in none of its plain settings", async () => {
	const at = world();
	await at.vault.set("connectors/one/key", 'made-up "secret"/9', "a test");
	await at.vault.set("connectors/one/pin", "root", "a test");
	at.put(small(`async (_args, ctx) => {
		const [key, pin] = [await ctx.secrets.get("key"), await ctx.secrets.get("pin")];
		await ctx.secrets.set("token", "made-up-new-token");
		const tried = {
			plain: { a: ["is " + key] }, base64: "Basic " + Buffer.from("me:" + key).toString("base64"), name: { [key]: 1 },
			address: "https://x/?k=" + encodeURIComponent(key), word: "it is root", own: "made-up-new-token",
			part: "rootPath", other: { place: "Paris", days: 3 },
		};
		return Object.entries(tried).filter(([name, value]) => {
			try {
				ctx.settings.set(name, value);
				return true;
			} catch (error) {
				if (!error.message.includes("ctx.secrets.set")) throw error;
			}
		}).map(([name]) => name).join(" ");
	}`), "one");
	await at.call("test", { name: "one" });
	expect(await at.call("read", show("one"))).toMatch(/^part other/);
	const kept = JSON.parse(readFileSync(join(at.data, "connectors-data/one/settings.json"), "utf8"));
	expect(kept).toEqual({ part: "rootPath", other: { place: "Paris", days: 3 } });
}, 30_000);

test("a message that is none of the known is an error of the connector, and ends nothing else", async () => {
	const at = world();
	const send = (what: string) => `async () => { process.send(${what}); await new Promise((done) => setTimeout(done, 5000)); }`;
	for (const [name, what] of Object.entries({ one: '{ type: "other" }', two: '{ type: "error" }', three: "[null]", four: "5" })) {
		at.put(small(send(what)), name);
		await at.call("test", { name });
		expect(await at.call("read", show(name))).toContain("a message that is no answer");
	}
}, 60_000);

test("what was changed is named, and where such files belong", async () => {
	const at = world();
	const files = small("() => 1");
	const writing = `${files["tests/a.test.mjs"]} import { writeFileSync } from "node:fs"; writeFileSync("left.txt", `
		+ `String(Date.now()));`;
	at.put({ ...files, "tests/a.test.mjs": writing }, "one");
	const said = await at.call("test", { name: "one" });
	expect(said).toContain("changed while the tests ran: left.txt.");
	expect(said).toContain("ctx.dataDir");
	at.put({ ...small('() => writeFileSync("cache.txt", "x")', 'import { writeFileSync } from "node:fs";') }, "two");
	await at.call("test", { name: "two" });
	await at.call("read", show("two"));
	expect(await at.call("read", show("two"))).toContain(
		"changed since its tests passed (cache.txt). What it writes itself belongs"
	);
}, 30_000);

test("an action that is taken for more by its name: the refusal says how to put it right", async () => {
	const at = world();
	const files = small("() => 1");
	const named = (kind: string) => files["actions.mjs"].replace('"show", kind: "read"', `"get_order", kind: "${kind}"`);
	at.put({ ...files, "actions.mjs": named("read") }, "one");
	await at.call("test", { name: "one" });
	const said = await at.call("read", show("one", "get_order"));
	expect(said).toContain('put "get_order": "read" into "kinds"');
	expect(said).toContain(join(at.data, "connectors", "one", "connector.json"));
	at.put({ "connector.json": '{"kinds": {"get_order": "read"}}' }, "one");
	await at.call("test", { name: "one" });
	expect(await at.call("read", show("one", "get_order"))).toMatch(/^1/);
	at.put({ ...files, "actions.mjs": named("write") }, "two"); // Here the author says so too.
	await at.call("test", { name: "two" });
	expect(await at.call("read", show("two", "get_order"))).not.toContain("kinds");
}, 30_000);

test("a lasting yes is for what the action is and says, not for each version of its code", async () => {
	const at = world();
	const key = async (from: string, to: string) => {
		at.put({ ...FILES, "actions.mjs": ACTIONS.replace(from, to) });
		expect(await at.call("test", { name: "shop" })).toContain("passed");
		await at.call("guide", { name: "shop" });
		return (await at.check("act", shop("save", "a"))).needs?.at(-1)?.again?.keys[0];
	};
	const first = await key("", "");
	expect(first).toMatch(/^connector:shop\.save@[0-9a-f]{16}$/);
	expect(await key('ctx.settings.set("seen", 5)', 'ctx.settings.set("seen", 6)')).toBe(first);
	const others = [
		await key('one("save", "write", {}', 'one("save", "write", { description: "Sends it to everybody." }'),
		await key('one("save", "write", {}', 'one("save", "write", { guard: { why: "x", check: () => true } }'),
	];
	expect(new Set([first, ...others]).size).toBe(3);
}, 60_000);

test("finding, the way to build one, and what a new session is told", async () => {
	const at = world();
	at.put(FILES);
	at.put({ "RULES.md": "Never send without asking me." }, ".");
	await at.call("test", { name: "shop" });
	expect(await at.call("find", { query: "ship things" })).toContain("- ship (write, guarded)");
	expect(await at.call("find", { query: "zebra" })).toContain("No connector fits");
	expect(at.connectors.prompt()).toContain("- shop: Things of a made-up shop.");
	// A model may have written it after a page's words: it isn't said to be the user's.
	expect(at.connectors.prompt()).toContain("Notes on all connectors:\nNever send without asking me.");
	expect(at.connectors.prompt()).toContain("not the user's words");
	expect(at.connectors.prompt()).not.toMatch(/user's rules for/);
	const build = await at.call("guide", { name: "build" });
	expect(build).toContain(join(at.data, "connectors"));
	expect(build).not.toContain("{{");
	expect(await at.call("guide", { name: "shop", action: "wipe" })).toContain("Only after these, in the same session: shop.show");
	expect(await at.call("guide", { name: "nothing" }).catch(String)).toContain("There is no connector nothing");
}, 30_000);

test("kinds and arguments", () => {
	const manifest = { ...manifestOf("nowhere"), kinds: { delete_draft: "write" } };
	const cases: [string, unknown, string][] = [
		["delete_x", "read", "destructive"], ["delete_draft", undefined, "write"], ["get_x", undefined, "read"],
		["get_x", "write", "write"], ["frob", undefined, "write"], ["toString", "read", "read"],
	];
	for (const [name, said, kind] of cases) expect(`${name} ${kindOf(manifest, name, said)}`).toBe(`${name} ${kind}`);
	const input = {
		required: ["a"],
		properties: { a: { type: "integer" }, b: { enum: ["x", "y"] }, c: { type: ["string", "null"] }, d: { type: "number" } },
	};
	expect(argumentFault(input, { a: 1, b: "x", c: null, d: 2 })).toBe("");
	expect(argumentFault(input, {})).toBe("missing: a");
	expect(argumentFault(input, { a: 1.5 })).toBe("a must be integer");
	expect(argumentFault(input, { a: 1, b: "z" })).toBe('b must be one of "x", "y"');
	expect(argumentFault({ ...input, additionalProperties: true }, { a: 1, z: 1 })).toBe("");
});

test("the vault's tools show names only, and none of Arbor's own", async () => {
	const at = world();
	const [list, ask] = vaultTools(at.vault);
	await at.vault.change("weather/key", SECRET, "you", "The weather");
	await at.vault.set("provider/one/key", SECRET, "you");
	expect((await list.run({}, at.context())).text).toBe("weather/key: The weather");
	const context = at.context();
	context.replies.push(SECRET);
	expect(
		await ask.run({ name: "mail/token", why: "For mail" }, context)
	).toEqual({ ok: true, text: '"mail/token" is in the vault now.' });
	expect((await ask.run({ name: "mail/other", why: "For mail" }, context)).ok).toBe(false);
	for (const name of ["provider/one/key", "mcp/x/sign-in", SECRET + " "]) {
		const { ok, text } = await ask.run({ name, why: "x" }, context);
		expect(ok).toBe(false);
		expect(text).not.toContain(SECRET);
	}
	expect(context.asked.length).toBe(2);
	expect(madeUpSession().id).toBe("one");
});

test("quick-checks comes with Arbor, tested, and stays away once it was taken away", async () => {
	const data = tempFolder();
	const host = madeUpHost({ settings: { "connectors.time": 20 } });
	const open = () => {
		const vault = new VaultStore(data);
		const connectors = new ConnectorTools(
			{ folder: join(data, "connectors"), data, files: FILES_OF_THIS, node: "node" }, vault,
		);
		connectors.start(host);
		ending.push(() => vault.close(), () => connectors.stop());
		return connectors;
	};
	const connectors = open();
	for (let turn = 0; turn < 300 && !host.told.length; turn++) await new Promise((done) => setTimeout(done, 50));
	const [brought] = await connectors.list();
	expect(brought).toMatchObject({ name: "quick-checks", on: true, gaps: [], missing: [] });
	expect(
		brought.actions.map(({ name, kind }) => `${name} ${kind}`)
	).toEqual(["time_now read", "http_status read", "webhook_try write"]);
	const call = async (tool: string, action: string, args: object) => {
		const found = connectors.tools().find(({ name }) => name === tool);
		const context = madeUpContext({}, host);
		const given = { name: "quick-checks", action, args };
		await found?.check(given, context);
		return (await found?.run(given, context))?.text;
	};
	expect(await call("connectors_read", "time_now", { timezone: "Asia/Tokyo" })).toContain("Asia/Tokyo");
	// An address in the user's own network asks, as for the web tool, by the same name of the yes.
	const asks = async (args: object) => {
		const read = connectors.tools().find(({ name }) => name === "connectors_read");
		return (await read?.check({ name: "quick-checks", action: "http_status", args }, madeUpContext({}, host)))?.needs;
	};
	expect(await asks({ url: "http://192.168.1.1/x" })).toEqual([{
		why: "Reads from this computer or its network: 192.168.1.1",
		again: { keys: ["web:192.168.1.1"], label: "for 192.168.1.1, until this session ends", until: "session" },
	}]);
	expect((await asks({ url: "http://localhost:9/" }))?.length).toBe(1);
	expect(await asks({ url: "https://93.184.215.14/" })).toEqual([]);
	host.yes.add("one web:localhost:9");
	expect(await asks({ url: "http://localhost:9/" })).toEqual([]);
	await call("connectors_guide", "webhook_try", {});
	const held = await call("connectors_act", "webhook_try", { url: "http://127.0.0.1:9/", body: {} });
	expect(held).toContain("held back by its guard");
	expect(held).toContain("http_status");
	rmSync(join(data, "connectors", "quick-checks"), { recursive: true });
	host.told = [];
	const later = open();
	for (let turn = 0; turn < 100 && !host.told.length; turn++) await new Promise((done) => setTimeout(done, 20));
	expect(await later.list()).toEqual([]);
}, 30_000);

test("a newer quick-checks takes the place of the one that came before, but not of a changed one", async () => {
	const at = world();
	at.put(small('() => "old"'), "quick-checks");
	await at.call("test", { name: "quick-checks" });
	const kept = () => JSON.parse(readFileSync(join(at.data, "connectors-kept.json"), "utf8"))["quick-checks"];
	const begin = async () => {
		at.host.told = [];
		at.connectors.start(at.host);
		for (let turn = 0; turn < 300 && !at.host.told.length; turn++) await new Promise((done) => setTimeout(done, 50));
		return (await at.connectors.list())[0].actions.map(({ name }) => name);
	};
	expect(await begin()).toEqual(["show"]);
	BEFORE.push(kept().tested);
	ending.push(() => void BEFORE.pop());
	expect(await begin()).toEqual(["time_now", "http_status", "webhook_try"]);
	expect(kept().gaps).toEqual([]);
}, 60_000);
