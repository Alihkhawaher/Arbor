import { expect, test } from "bun:test";
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { madeUpContext, madeUpHost, tempFolder } from "../../testing";
import { Changes } from "../changes";
import { Commands } from "../commands";
import { onWindows } from "../files";
import { lookAt } from "../guard";
import { shellFor } from "../shells";
import { ALL } from "./commits";
import { Finder } from "./finder";
import { OwnPrivacy } from "./index";
import { type IsPublic, leavingOf } from "./leaving";

/** Put together here, so that no key stands in this file. */
const key = (start: string, length: number) => start + "a7Bq9Zx2Lm4Vt8Rk1Ws6Yd3Pf5Hj0Nc".repeat(5).slice(0, length);
const TOKEN = key("ghp" + "_", 36);
const OTHER = key("AI" + "za", 35);
const PASSWORD = ["Tr0ub4dor", "7Kite", "xq"].join("-");

const finder = (words = "", vault = new Map<string, string>()) => new Finder({ standsIn: async (text) => [...vault].flatMap(([name, value]) => {
	const from = text.indexOf(value);
	return from < 0 ? [] : [{ from, to: from + value.length, what: `the password of “${name}”` }];
}) }, words);
const kinds = async (text: string, toSomebody = false) => (await finder().look(text, toSomebody)).map(({ what }) => what);

test("what looks like a key or a person's data is found, with its line", async () => {
	const block = ["-----BEGIN " + "PRIVATE KEY-----", key("MII", 64), key("x", 64), "-----END " + "PRIVATE KEY-----"].join("\n");
	const all: [string, string][] = [
		[TOKEN, "a GitHub token"], [OTHER, "a Google key"], [block, "a private key"], [`password = "${PASSWORD}9x"`, "a password"], [`"apiKey": "${key("", 24)}"`, "a key"],
		[`postgres://hats:${PASSWORD}@db.shop.net/x`, "a password in an address"], ["IBAN DE68 2105 0170 0012 3456 78", "an IBAN"], ["4539 1488 0343 6467", "a card's number"],
		["Write to hazel.berg@shop.net", "a mail address"], ["Phone: 0171 2839405", "a telephone number"], ["+49 171 2839405", "a telephone number"],
		["C:\\Users\\hazelb\\x.txt", "a folder with a person's name"], ["/home/hazelb/x", "a folder with a person's name"], ["http://192.168.7.23:80", "an address inside a network"],
		["https://files.berg.lan/x", "a server inside a network"], ["passport no. K7391046", "an identity number"],
	];
	for (const [text, what] of all) expect([text.slice(0, 20), await kinds(`one\n${text}\nlast`)]).toEqual([text.slice(0, 20), [what]]);
	const [found] = await finder().look(`one\ntwo ${TOKEN}\n`);
	expect([found.line, found.value]).toEqual([2, TOKEN]);
	// What people write to each other, and files don't.
	expect(await kinds("The password is hats77!")).toEqual([]);
	for (const text of ["The password is hats77!", "Das Passwort ist: hats77!".replace("ist:", "="), "كلمة المرور هي hats77!"]) expect(await kinds(text, true)).toEqual(["a password"]);
});

test("examples, code and what everybody may know are left alone", async () => {
	const all = ["const token = getToken2(a);", "password = process.env.HATS_PASSWORD_2", "sk-your-key-goes-here-1234567890-abcdefgh", "sk-button-with-a-very-long-name-indeed-yes", "password: \"changeme\"",
		"postgres://user:password@localhost/x", "a@example.com, noreply@shop.net", "info@shop.net", "Copyright 2026 Hazel <hazel@berg.net>", "4242 4242 4242 4242", "+1 555 0100", "0123456789",
		"C:\\Users\\you\\x", "/home/runner/work", "https://shop.net/home/products/", "192.168.1.1, 10.0.0.0/8", "git@github.com:ana/hats.git", "icon@2x.png", "version 1.2.3-4567", "2026-12-31 10:11:12",
		"import { a } from \"@scope/name\"", "f47ac10b-58cc-4372-a567-0e02b2c3d479", "if (line.startsWith(\"-----BEGIN " + "PRIVATE KEY-----\")) return;"];
	for (const text of all) expect([text, await kinds(text)]).toEqual([text, []]);
});

test("the vault's values and the user's words are found in Base64, in pieces and in other files, too", async () => {
	const own = finder("Berg & Co, 北京", new Map([["Shop", PASSWORD]]));
	const what = "the password of “Shop”";
	const told = async (text: string) => (await own.look(text)).map(({ what }) => what);
	const coded = Buffer.from(`user:${PASSWORD}, and more`).toString("base64");
	expect(await told(PASSWORD)).toEqual([what]);
	expect(await told(coded)).toEqual([`${what}, written in Base64`]);
	expect(await told(Buffer.from(`${coded} ${coded}`).toString("base64"))).toEqual([`${what}, written in Base64`]);
	const [pieces] = await own.look(`const a = "${PASSWORD.slice(0, 6)}" + "${PASSWORD.slice(6)}";`);
	expect([pieces.what, pieces.raw]).toEqual([`${what}, in pieces`, `${PASSWORD.slice(0, 6)}" + "${PASSWORD.slice(6)}`]);
	expect(await told("berg & co, Bergen")).toEqual(["a word of your privacy list"]);
	expect((await own.lookIn(Buffer.from(`\ufeffa ${PASSWORD}`, "utf16le"))).map(({ what }) => what)).toEqual([what]);
	expect((await own.lookIn(Buffer.concat([Buffer.alloc(9), Buffer.from([1, 2, 200]), Buffer.from(PASSWORD + TOKEN)]))).map(({ what }) => what)).toEqual([what]);
	// A vault that can't be read: the shapes alone.
	const locked = new Finder({ standsIn: () => Promise.reject(new Error("locked")) }, "");
	expect((await locked.look(`${PASSWORD} ${TOKEN}`)).map(({ what }) => what)).toEqual(["a GitHub token"]);
});

/** A repository with a remote beside it. */
function repository(isSeen: IsPublic = async () => null) {
	const [top, bare] = [tempFolder(), tempFolder()];
	const git = (...args: string[]) => execFileSync("git", ["-c", "user.name=A", "-c", "user.email=a@example.com", "-c", "core.hooksPath=none", "-c", "core.autocrlf=false", ...args], { cwd: top, stdio: "pipe" }).toString().trim();
	const write = (name: string, text: string) => (mkdirSync(dirname(join(top, name)), { recursive: true }), writeFileSync(join(top, name), text));
	const commit = (message: string) => (git("add", "-A"), git("commit", "--allow-empty", "-m", message));
	execFileSync("git", ["init", "--bare", "-b", "main"], { cwd: bare, stdio: "pipe" });
	git("init", "-b", "main");
	git("config", "core.autocrlf", "false");
	// As some have it: the names of files begin otherwise.
	git("config", "diff.noprefix", "true");
	git("config", "diff.mnemonicPrefix", "true");
	const host = madeUpHost({ settings: { "privacy.words": "" } });
	const privacy = new OwnPrivacy(tempFolder(), isSeen);
	privacy.host = host;
	const context = madeUpContext({ folder: top, asking: "bypass" }, host);
	const steps = async (line: string) => (await lookAt(line, "bash", context, { now: async () => "", without: async (_, paths) => paths.map(() => null) })).steps;
	const holds = async (line: string, ...replies: string[]) => {
		context.replies = replies;
		context.asked = [];
		const read = await steps(line);
		return read ? privacy.holds(read.all, read.sure, line, context) : null;
	};
	return { top, bare, git, write, commit, host, privacy, context, steps, holds };
}

test("the commits of a repository are looked through: new lines, messages, names of files and other files", async () => {
	const { top, git, write, commit, privacy } = repository();
	write("a.txt", `one\ntwo ${TOKEN}\n`);
	commit("first");
	write("a.txt", "one\n");
	write(".env", "A=1\n");
	writeFileSync(join(top, "ä b.txt"), Buffer.from(`\ufeffx ${OTHER}`, "utf16le"));
	commit(`Call +49 171 2839405`);
	write("new.txt", "hazel.berg@shop.net\n");
	const { found, more, remotes } = await privacy.look(top);
	const [first, second] = git("log", "--reverse", "--format=%H").split("\n").map((id) => id.slice(0, 7));
	expect(found.map(({ place, what }) => `${place}: ${what}`).sort()).toEqual([
		`.env (commit ${second}): a file of settings with keys`, `a.txt, line 2 (commit ${first}): a GitHub token`, `ä b.txt, line 1 (commit ${second}): a Google key`,
		"new.txt, line 1: a mail address", `the message of commit ${second}: a telephone number`,
	].sort());
	expect([more, remotes]).toEqual([0, []]);
	expect(found.find(({ what }) => what === "a mail address")?.path).toBe(join(git("rev-parse", "--show-toplevel"), "new.txt"));
	expect(JSON.stringify(found)).not.toContain(TOKEN);
	// Fine is fine for good, and the file of it tells nothing.
	await privacy.fine(found.map(({ mark }) => mark));
	expect((await privacy.look(top)).found).toEqual([]);
}, 120_000); // Dozens of times git, each a program to start: slow on a busy computer.

test("a vault that fails to give the filter's key loses nothing: what was called fine stays so, and the key isn't replaced", async () => {
	const host = madeUpHost({ settings: { "privacy.words": "" } });
	const { get, set, names } = host.secrets;
	const begin = () => Object.assign(new OwnPrivacy(join(host.data, "privacy")), { host });
	const marks = async (of: OwnPrivacy, text: string) => (await of.find(text)).map(({ mark }) => mark);
	const first = begin();
	await first.fine(await marks(first, TOKEN));
	const kept = host.vault.get("arbor/privacy");
	expect([await marks(first, TOKEN), typeof kept]).toEqual([[], "string"]);
	// After a start the vault fails once.
	const next = begin();
	host.secrets.get = async () => Promise.reject(new Error("It is shut."));
	const [token, other] = [await marks(next, TOKEN), await marks(next, OTHER)];
	expect([token.length, other.length, host.vault.get("arbor/privacy")]).toEqual([1, 1, kept]);
	// What the user calls fine meanwhile counts here, also when the vault opens before they say so.
	host.secrets.get = get;
	expect(await marks(next, TOKEN)).toEqual([]);
	await next.fine(other);
	expect([await marks(next, OTHER), host.vault.get("arbor/privacy")]).toEqual([[], kept]);
	// It is there, but asks each time: that is no missing one either.
	host.secrets.get = async () => null;
	expect([(await marks(begin(), TOKEN)).length, host.vault.get("arbor/privacy")]).toEqual([1, kept]);
	// Two looks at the same time make one key, and one that couldn't be written is tried again.
	host.vault.clear();
	host.secrets.names = async () => [...host.vault.keys()];
	host.secrets.set = async () => Promise.reject(new Error("The disk is full."));
	const last = begin();
	const [mark] = await marks(last, TOKEN);
	Object.assign(host.secrets, { get, set, names });
	expect(await Promise.all([marks(last, TOKEN), marks(last, TOKEN)])).toEqual([[mark], [mark]]);
	expect(host.vault.has("arbor/privacy")).toBe(true);
});

test("taking out writes commits, tags and files anew, and keeps the old ones here", async () => {
	const { top, bare, git, write, commit, privacy } = repository();
	write("a.txt", "clean\n");
	commit("clean");
	const clean = git("rev-parse", "HEAD");
	write("a.txt", `key ${TOKEN} end\n`);
	write(".env", `KEY=${TOKEN}\n`);
	commit(`With ${TOKEN}`);
	git("tag", "-a", "v1", "-m", "The first");
	git("tag", "light");
	const old = git("rev-parse", "HEAD");
	git("remote", "add", "origin", bare);
	git("push", "origin", "main", "v1");
	write("a.txt", `key ${TOKEN} end\nnot yet committed\n`);
	const { found, remotes } = await privacy.look(top);
	expect(remotes).toEqual(["origin"]);
	const told = await privacy.takeOut(top, found.map(({ mark }) => mark), true);
	expect(told).not.toContain(TOKEN);
	expect(git("log", "-p", "--branches", "--tags", "--remotes")).not.toContain(TOKEN);
	expect(git("show", "HEAD:a.txt")).toBe("key REMOVED end");
	expect(git("log", "-1", "--format=%s")).toBe("With REMOVED");
	expect(git("rev-parse", "HEAD~1")).toBe(clean);
	expect(git("ls-files")).toBe("a.txt");
	// The files stay, and what wasn't committed does as well.
	expect(readFileSync(join(top, "a.txt"), "utf8")).toBe("key REMOVED end\nnot yet committed\n");
	expect(existsSync(join(top, ".env"))).toBe(true);
	expect(git("status", "--porcelain")).toBe("M a.txt");
	// A tag with a message has its own name within, too.
	expect(git("cat-file", "tag", "v1")).toContain("\ntag v1\n");
	expect(git("describe")).toBe("v1");
	expect(git("tag").split("\n").sort()).toEqual(["light", "v1"]);
	expect(git("for-each-ref", "--format=%(refname) %(objectname)", "refs/arbor/before-taking-out")).toContain(`refs/heads/main ${old}`);
	expect(git("for-each-ref", "refs/arbor/taken-out")).toBe("");
	expect(git("ls-remote", "origin", "refs/heads/main").split("\t")[0]).toBe(git("rev-parse", "HEAD"));
	expect(git("ls-remote", "--refs", "origin", "refs/tags/v1").split("\t")[0]).toBe(git("rev-parse", "v1"));
}, 120_000);

test("a push stops until the user said what to do, in Bypass too", async () => {
	const { git, write, commit, holds, context, privacy, top } = repository();
	git("remote", "add", "origin", "https://github.com/ana/hats.git");
	write("a.txt", "clean\n");
	commit("one");
	expect(await holds("git push origin main")).toBeNull();
	expect(context.asked).toEqual([]);
	write("a.txt", `key ${TOKEN}\n`);
	commit("two");
	expect(await holds("git status && git push --dry-run origin main")).toBeNull();
	expect(await holds("git push origin main", "Don't send it")).toContain("a.txt, line 1");
	expect(context.asked.length).toBe(1);
	expect(await holds("git push origin main", "Ask Ana first")).toContain("Ask Ana first");
	// The tool itself asks it, with the list, and runs nothing.
	const commands = new Commands({ now: async () => "", without: async (_, paths) => paths.map(() => null) }, new Changes(tempFolder()), null, privacy);
	context.host.settings["commands.shell"] = onWindows ? "powershell" : "bash";
	[context.replies, context.asked] = [["Don't send it"], []];
	const tool = commands.tool(shellFor(context.host.settings["commands.shell"] as string), 60);
	const args = { command: "git push origin main" };
	await tool.check(args, context);
	const { ok, text } = await tool.run(args, context);
	expect([ok, text.split(":")[0]]).toEqual([false, "Nothing was sent"]);
	expect(context.asked.length).toBe(1);
	const taken = await holds("git push origin main", "Take it out");
	expect(taken).toContain("Nothing was sent yet");
	expect(taken).not.toContain(TOKEN);
	expect(git("show", "HEAD:a.txt")).toBe("key REMOVED");
	expect(await holds("git push origin main")).toBeNull();

	// What the same line commits first, and only that.
	write("b.txt", `${OTHER}\n`);
	write("c.txt", "c\n");
	expect(await holds("git add c.txt && git commit -m c && git push")).toBeNull();
	expect(await holds("git add -A && git commit -m c && git push", "Don't send it")).toContain("b.txt, line 1");
	expect(await holds("git add c.txt && git commit -m 'For hazel.berg@shop.net' && git push", "Don't send it")).toContain("the command: a mail address");
	expect(await holds("git add -A && git commit -m c && git push", "All of it is fine, send it")).toBeNull();
	expect(await holds("git add -A && git commit -m c && git push")).toBeNull();
	expect((await privacy.look(top)).found).toEqual([]);
}, 120_000);

test("a private repository isn't looked through, and what a remote has isn't new", async () => {
	const { git, write, commit, holds, context } = repository(async (place) => !place.endsWith("/own"));
	git("remote", "add", "origin", "https://github.com/ana/own.git");
	write("a.txt", `key ${TOKEN}\n`);
	commit("one");
	expect(await holds("git push origin main")).toBeNull();
	git("remote", "add", "all", "https://github.com/ana/hats.git");
	git("update-ref", "refs/remotes/all/main", "HEAD");
	write("b.txt", "clean\n");
	commit("two");
	expect(await holds("git push all main")).toBeNull();
	expect(context.asked).toEqual([]);
	// Everybody will see all of it from then on.
	expect(await holds("gh repo edit --visibility public", "Don't send it")).toContain("a.txt, line 1");
}, 120_000);

test("a folder that becomes a repository, a package and a release are looked through as well", async () => {
	const { git, write, commit, holds, steps, context } = repository();
	const fresh = join(context.session.folder, "..", `fresh-${Date.now()}`);
	mkdirSync(fresh);
	writeFileSync(join(fresh, "a.txt"), `${TOKEN}\n`);
	expect(await holds(`cd '${fresh.replaceAll("\\", "/")}' && git init && git add . && git commit -m a && git remote add origin https://github.com/ana/x.git && git push -u origin main`, "Don't send it")).toContain("a.txt, line 1");
	write("package.json", JSON.stringify({ name: "hats", version: "1.0.0", files: ["dist.txt"] }));
	write("dist.txt", `${TOKEN}\n`);
	write("other.txt", `${OTHER}\n`);
	commit("one");
	const told = await holds("npm publish", "Don't send it");
	expect(told).toContain("dist.txt, line 1");
	expect(told).not.toContain("other.txt");
	git("remote", "add", "origin", "https://github.com/ana/hats.git");
	expect(await holds("gh release create v1 'dist.txt#For all' --notes 'Call +49 171 2839405'", "Don't send it")).toContain("the command: a telephone number");
	const { all, sure } = (await steps("gh repo create ana/new --public --source . --push"))!;
	expect((await leavingOf(all, sure, "", context.session, async () => false))?.commits.map(({ words }) => words)).toEqual([ALL]);
}, 120_000);

test("a question to an adviser is looked through, with the names as well", async () => {
	const { privacy } = repository();
	const found = await privacy.find(`Why does it fail?\n${TOKEN}\n`);
	expect(found.map(({ what, place, path }) => [what, place, path])).toEqual([["a GitHub token", "line 2", null]]);
	await privacy.fine([found[0].mark]);
	expect(await privacy.find(TOKEN)).toEqual([]);
}, 120_000);
