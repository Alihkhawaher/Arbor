import { expect, test as one } from "bun:test";
import { execFile, spawn } from "node:child_process";
import { existsSync, mkdirSync, readdirSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { promisify } from "node:util";
import { madeUpContext, madeUpHost, madeUpSession, tempFolder } from "../testing";
import { Skills } from "./ask";
import { Changes } from "./changes";
import { OwnCheckpoints } from "./checkpoints";
import { Commands } from "./commands";
import { onWindows } from "./files";
import { shellFor } from "./shells";
import { plainTrash, windowsTrash, type Trash } from "./trash";
import { OwnWorkspace } from "./workspace";

const never = new AbortController().signal;
const test = (name: string, run: () => Promise<void>) => one(name, run, 60_000);
const OPTIONS = ["-c", "user.name=a", "-c", "user.email=a@example.com", "-c", "core.autocrlf=false", "-c", "core.hooksPath=none"];
const git = async (folder: string, ...args: string[]) =>
	(await promisify(execFile)("git", [...OPTIONS, ...args], { cwd: folder, encoding: "utf8", windowsHide: true })).stdout;

/** A project, with a repository unless told otherwise, and everything that works on it. */
async function made(files: Record<string, string>, { repository = true, commit = true, sub = "" } = {}) {
	const top = tempFolder();
	const data = tempFolder();
	const at = (name: string) => join(top, name);
	const write = (name: string, text: string) => {
		mkdirSync(join(at(name), ".."), { recursive: true });
		writeFileSync(at(name), text);
	};
	const text = (name: string) => (existsSync(at(name)) ? readFileSync(at(name), "utf8") : null);
	for (const [name, content] of Object.entries(files)) write(name, content);
	if (repository) {
		await git(top, "init", "-q");
		await git(top, "config", "core.autocrlf", "false"); // Whatever this computer has.
		if (commit) {
			await git(top, "add", "-A");
			await git(top, "commit", "-q", "-m", "one");
		}
	}
	const session = madeUpSession({ id: "one", folder: sub ? at(sub) : top });
	const changes = new Changes(join(data, "checkpoints"));
	// A bin of its own, never the user's, and with no question to Windows about it.
	const bin = tempFolder();
	const trash: Trash = { ...(onWindows ? windowsTrash(bin) : plainTrash(bin)), refuses: async () => null };
	const points = new OwnCheckpoints(join(data, "checkpoints"), changes, trash);
	const host = madeUpHost({ data, list: [session] });
	host.settings["checkpoints.on"] = true;
	points.host = host;
	const workspace = new OwnWorkspace(points, new Skills([]));
	workspace.host = host;
	const tool = (name: string, content: string | null) => {
		changes.keep("one", at(name));
		if (content === null) rmSync(at(name));
		else write(name, content);
		changes.wrote("one", at(name));
	};
	const ends = async (isUnseen: boolean) => {
		points.ended(session, isUnseen);
		await points.rest();
	};
	return { ends, trash, top, data, at, write, text, session, changes, points, host, workspace, tool, state: async () =>
		(await git(top, "status", "--porcelain=v2", "--branch")) + (await git(top, "stash", "list")) };
}

test("restore and undo leave the user's repository as it is", async () => {
	const p = await made({ "a.txt": "1\r\n", "d/b.txt": "b", "gone.txt": "g", ".gitignore": "*.log\n" });
	p.write("a.txt", "staged");
	await git(p.top, "add", "a.txt");
	p.write("a.txt", "mine\r\n");
	p.write("new.txt", "not in git");
	mkdirSync(p.at(".git/hooks"), { recursive: true });
	for (const hook of ["pre-commit", "post-checkout", "post-index-change"]) p.write(`.git/hooks/${hook}`,
		"#!/bin/sh\ntouch hook-ran\n");
	const before = [await p.state(), readFileSync(p.at(".git/index")).toString("hex")];
	expect(await p.points.make(p.session, 4, never)).toBeNull();
	expect([await p.state(), readFileSync(p.at(".git/index")).toString("hex")]).toEqual(before);
	const objects = await git(p.top, "count-objects", "-v");
	p.write("a.txt", "changed");
	p.write("x/y/z.txt", "made");
	p.write("e.log", "ignored, by a command");
	rmSync(p.at("gone.txt"));
	rmSync(p.at("new.txt"));
	expect(await p.points.make(p.session, 9, never)).toBeNull();
	p.write("a.txt", "again");
	await p.points.restore(p.session, 4);
	expect(["a.txt", "gone.txt", "new.txt", "x/y/z.txt", "e.log", "d/b.txt"]
		.map(p.text)).toEqual(["mine\r\n", "g", "not in git", null, "ignored, by a command", "b"]);
	expect(existsSync(p.at("x"))).toBe(false);
	expect(await p.state()).toBe(before[0]);
	await p.points.undo(p.session);
	expect(["a.txt", "gone.txt", "new.txt", "x/y/z.txt"].map(p.text)).toEqual(["again", null, null, "made"]);
	await p.points.restore(p.session, 9);
	expect(p.text("a.txt")).toBe("changed");
	expect(await git(p.top, "count-objects", "-v")).toBe(objects);
	expect(existsSync(p.at("hook-ran"))).toBe(false);
	expect(await p.points.restore(p.session, 5)).toBeNull();
	await p.points.forget("one");
	expect(readdirSync(join(p.data, "checkpoints"))).toEqual([]);
});

test("repositories of every state", async () => {
	const states: Record<string, (p: Awaited<ReturnType<typeof made>>) => unknown> = {
		"without a commit": () => {},
		"no branch": (p) => git(p.top, "checkout", "-q", "--detach"),
		"in a merge that can't be ended": async (p) => {
			await git(p.top, "checkout", "-q", "-b", "other");
			p.write("a.txt", "other");
			await git(p.top, "commit", "-qam", "two");
			await git(p.top, "checkout", "-q", "-");
			p.write("a.txt", "here");
			await git(p.top, "commit", "-qam", "three");
			expect(git(p.top, "merge", "other")).rejects.toThrow();
		},
		"another repository in it": async (p) => {
			mkdirSync(p.at("inner"));
			await git(p.at("inner"), "init", "-q");
			p.write("inner/i.txt", "i");
			await git(p.at("inner"), "add", "-A");
			await git(p.at("inner"), "commit", "-q", "-m", "i");
		},
		"a worktree": () => {}, "line ends turned": (p) => git(p.top, "config", "core.autocrlf", "true"),
		"a split index": (p) => git(p.top, "update-index", "--split-index"), "a lock of git's own": (p) =>
			p.write(".git/index.lock", ""),
		"unusual names": (p) => p.write("ü ö/ß '1'.txt", "u"),
	};
	await Promise.all(Object.entries(states).map(async ([name, prepare]) => {
		const p = await made({ "a.txt": "1\n2\r\n" }, { commit: name !== "without a commit" });
		await prepare(p);
		if (name === "a worktree") {
			await git(p.top, "worktree", "add", "-q", p.at("tree"));
			p.session.folder = p.at("tree");
		}
		const file = join(p.session.folder, "a.txt");
		if (name === "line ends turned") writeFileSync(file, "1\r\n2\r\n");
		const first = readFileSync(file);
		expect(await p.points.make(p.session, 1, never), name).toBeNull();
		writeFileSync(file, "changed");
		writeFileSync(join(p.session.folder, "b.txt"), "new");
		await p.points.make(p.session, 2, never);
		await p.points.restore(p.session, 1);
		expect(readFileSync(file).toString(), name).toBe(first.toString());
		expect(existsSync(join(p.session.folder, "b.txt")), name).toBe(false);
		if (name === "unusual names") expect(p.text("ü ö/ß '1'.txt")).toBe("u");
		if (name === "another repository in it") expect(p.text("inner/i.txt")).toBe("i");
	}));
});

test("it heals, and says what it can't do", async () => {
	const p = await made({ "a.txt": "1", "b.txt": "b" });
	const own = (name: string) => join(p.data, "checkpoints", "one", name);
	await p.points.make(p.session, 1, never);
	writeFileSync(own("index.lock"), "");
	p.write("a.txt", "2");
	expect(await p.points.make(p.session, 2, never)).toBeNull();
	writeFileSync(own("index"), "damaged");
	p.write("a.txt", "3");
	expect(await p.points.make(p.session, 3, never)).toBeNull();
	await p.points.restore(p.session, 2);
	expect(p.text("a.txt")).toBe("2");
	rmSync(own("objects"), { recursive: true });
	expect(p.points.restore(p.session, 3)).rejects.toThrow("damaged");
	expect(p.text("a.txt")).toBe("2");

	const large = await made({ "a.txt": "1" });
	writeFileSync(large.at("large.bin"), Buffer.alloc(101 * 2 ** 20));
	expect(await large.points.make(large.session, 1, never)).toContain("large.bin");
	expect(await large.points.make(large.session, 2, never)).toBeNull();
	expect(await large.points.without(large.session,
		[large.at("large.bin"), large.top])).toEqual(["large.bin is too large for a checkpoint",
		"large.bin is too large for a checkpoint"]);
	rmSync(large.at("large.bin"));
	writeFileSync(large.at("large.bin"), Buffer.alloc(101 * 2 ** 20));
	expect(large.points.now(large.session, [large.top], never)).rejects.toThrow("large.bin");
	expect(await large.points.now(large.session, [large.at("a.txt")], never)).toContain("git's tree");
	rmSync(large.at("large.bin"));
	for (let n = 0; n < 60; n++) large.write(`many/${n}.txt`, `${n}\n`);
	large.write("a.txt", "2");
	expect(await large.points.make(large.session, 3, never)).toBeNull();
	rmSync(large.at("many"), { recursive: true });
	large.write("many", "a file now");
	await large.points.restore(large.session, 3);
	expect([large.text("many/59.txt"), large.text("a.txt")]).toEqual(["59\n", "2"]);
	await large.points.undo(large.session);
	expect(large.text("many")).toBe("a file now");

	const broken = await made({ "a.txt": "1" });
	await broken.points.make(broken.session, 1, never);
	for (const [name, text] of [["state.json", '{"trees":{'], ["before.json", ""]]) {
		writeFileSync(join(broken.data, "checkpoints", "one", name), text);
	}
	broken.changes.keep("one", broken.at("a.txt"));
	expect(broken.changes.of("one")).toHaveLength(1);
	expect(await broken.points.make(broken.session, 2, never)).toBeNull();
	broken.write("a.txt", "2");
	await broken.points.restore(broken.session, 2);
	expect(broken.text("a.txt")).toBe("1");

	const off = await made({ "a.txt": "1" });
	off.host.settings["checkpoints.on"] = false;
	expect(await off.points.make(off.session, 1, never)).toBeNull();
	expect(await off.points.restore(off.session, 1)).toBeNull();
});

test("a folder in a repository, and what git doesn't hold", async () => {
	const p = await made({ "sub/a.txt": "1", "other.txt": "o", ".gitignore": "*.log\ndist/\n", "sub/k.log": "log",
		"sub/dist/x.js": "x" }, { sub: "sub" });
	await p.points.make(p.session, 1, never);
	p.write("sub/a.txt", "2");
	p.write("other.txt", "the user's");
	p.tool("sub/k.log", "changed");
	p.tool("sub/own.log", "new");
	expect(await p.workspace.changes("one")).toEqual([
		{ path: "a.txt", state: "changed", added: 1, removed: 1 }, { path: "k.log", state: "changed", added: 1, removed: 1 },
			{ path: "own.log", state: "new", added: 1, removed: 0 },
	]);
	expect(await p.workspace.change("one", "a.txt")).toEqual({ before: "1", after: "2" });
	expect(await p.workspace.change("one", "k.log")).toEqual({ before: "log", after: "changed" });
	expect(p.workspace.change("one", "../other.txt")).rejects.toThrow("no such file");
	await p.points.restore(p.session, 1);
	expect(["sub/a.txt", "other.txt", "sub/k.log", "sub/own.log"].map(p.text)).toEqual(["1", "the user's", "log", null]);
	await p.points.undo(p.session);
	expect(["sub/a.txt", "sub/k.log", "sub/own.log"].map(p.text)).toEqual(["2", "changed", "new"]);
	const outside = join(tempFolder(), "a");
	writeFileSync(outside, "");
	const without = (...names: string[]) => p.points.without(p.session, names.map(p.at));
	expect(await without("sub/a.txt", "sub/k.log", "sub/dist", "sub/dist/x.js", "sub")).toEqual([null, "git ignores it", null, null,
		"git ignores sub/k.log"]);
	// Two folders deep in one that git ignores, `ls-files --directory` ends with an error of its own.
	for (const name of ["sub/dist/assets/more/x.js", "sub/private/many/more/1.txt"]) p.write(name, "");
	p.write(".gitignore", "*.log\ndist/\nprivate/\n");
	expect(await without("sub/dist/assets/more/x.js", "sub/dist/assets/more", "sub/dist/assets/none/x.js")).toEqual([null, null, null]);
	expect(await without("sub/private/many/more/1.txt", "sub/private/many/more", "sub/private")).toEqual(["git ignores it",
		"git ignores it", "git ignores it"]);
	expect(await p.points.without(p.session, [outside])).toEqual(["it is outside the project"]);
	expect(await p.points.now(p.session, [p.top], never)).toContain("git's tree");
});

test("many files are asked about together, with the same answers as one by one", async () => {
	const p = await made({ "sub/a.txt": "1", ".gitignore": "*.log\ndist/\nprivate/\n", "sub/inner/x.txt": "", "top.txt": "" }, { sub: "sub" });
	await git(p.at("sub/inner"), "init", "-q");
	for (const name of ["sub/k.log", "sub/dist/x.js", "sub/private/deep/1.txt", "sub/new/n.txt", "sub/new/n.log", "b.txt"]) p.write(name, "");
	const paths = ["sub", "sub/a.txt", "sub/k.log", "sub/none.txt", "sub/dist", "sub/dist/x.js", "sub/private", "sub/private/deep/1.txt", "sub/new", "sub/new/n.txt", "sub/inner", "sub/inner/x.txt",
		"top.txt", "b.txt", "../elsewhere.txt"].map(p.at);
	const alone: (string | null)[] = [];
	for (const path of paths) alone.push(...await p.points.without(p.session, [path]));
	expect(await p.points.without(p.session, paths)).toEqual(alone);
	expect(alone.filter((one) => one === null)).toHaveLength(7);
	const many = Array.from({ length: 700 }, (_, n) => `sub/many/a-file-with-a-rather-long-name-${n}.txt`);
	for (const name of many) p.write(name, name);
	const points = p.points as unknown as { run(...args: unknown[]): Promise<unknown> };
	const run = points.run.bind(points);
	let programs = 0;
	points.run = (...args) => (programs++, run(...args));
	expect(new Set(await p.points.without(p.session, many.map(p.at)))).toEqual(new Set([null]));
	expect(programs).toBeLessThan(20);
	expect(await p.points.now(p.session, many.map(p.at), never)).toContain("git's tree");
});

if (onWindows) test("names that git has in another case than the disk", async () => {
	const files = ["UP/Lower.TXT", "UP/Same.txt", "UP/\u0645\u0644\u0641.txt", "UP/\u0645\u0644\u0641 two.txt", "Readme.md", "Same.md", "\u0636/One.txt", "\u0636/Two.txt", "\u00c9B/Low.txt", "\u00c9B/Same.txt",
		"\u00c9.txt", "\u03a9.txt", "\u0416.txt", "x.txt", "web/a.txt", "web/Upper.txt"];
	const p = await made(Object.fromEntries(files.map((name) => [name, "1"])), { sub: "web" });
	const turned = (from: string, to: string) => {
		renameSync(p.at(from), p.at("between"));
		renameSync(p.at("between"), p.at(to));
	};
	for (const [from, to] of [["UP", "up"], ["Readme.md", "README.md"], ["Same.md", "SAME.md"], ["\u0636/One.txt", "\u0636/ONE.txt"], ["\u0636/Two.txt", "\u0636/TWO.txt"], ["\u00c9B", "\u00c9b"], ["\u00c9.txt", "\u00e9.txt"],
		["\u03a9.txt", "\u03c9.txt"], ["\u0416.txt", "\u0436.txt"], ["web/Upper.txt", "web/UPPER.txt"]]) turned(from, to);
	const changed = ["up/Lower.TXT", "up/\u0645\u0644\u0641.txt", "README.md", "\u0636/ONE.txt", "\u00c9b/Low.txt", "\u00e9.txt", "\u03c9.txt", "\u0436.txt"];
	for (const name of changed) p.write(name, "changed");
	const same = ["up/Same.txt", "up/\u0645\u0644\u0641 two.txt", "SAME.md", "\u0636/TWO.txt", "\u00c9b/Same.txt", "x.txt", "web/a.txt", "web/UPPER.txt"];
	const folders = ["up", "\u0636", "\u00c9b"];
	const all = [...changed, ...folders, ...same];
	const answers = await p.points.without(p.session, all.map(p.at));
	for (const [at, name] of all.entries()) {
		const isKept = at >= changed.length + folders.length;
		if (isKept) expect(answers[at], name).toBeNull();
		else expect(answers[at], name).toContain("has changes that git doesn't hold");
		for (const some of [[name], [name, "x.txt"], ["web/a.txt", name, "x.txt"]]) expect((await p.points.without(p.session, some.map(p.at)))[some.indexOf(name)], some.join()).toBe(answers[at]);
	}

	// A session in such a folder: its checkpoint has the changes that no commit has, and a restore finds its own.
	const q = await made({ "UP/a.txt": "1", "UP/Sub/b.txt": "1", "x.txt": "1", ".gitignore": "*.log\n" }, { sub: "UP" });
	q.write("UP/kept.log", "1");
	await git(q.top, "add", "-f", "UP/kept.log");
	renameSync(q.at("UP"), q.at("between"));
	renameSync(q.at("between"), q.at("up"));
	const session = { ...q.session, folder: q.at("up") };
	for (const name of ["up/a.txt", "up/Sub/b.txt", "up/kept.log"]) q.write(name, "mine");
	expect(await q.points.make(session, 1, never)).toBeNull();
	const names = ["up/a.txt", "up/sub/b.txt", "up/new.txt", "x.txt"];
	expect(await q.points.without(session, names.map(q.at))).toEqual([null, null, null, null]);
	expect(await q.points.now(session, ["up/a.txt", "up/kept.log", "x.txt"].map(q.at), never)).toContain("git's tree");
	q.write("up/a.txt", "by a command");
	rmSync(q.at("up/Sub"), { recursive: true });
	q.write("up/new.txt", "new");
	q.points.ended(session, true);
	expect((await q.points.restore(session, 1))?.stayed).toEqual([]);
	expect(names.map(q.text)).toEqual(["mine", "mine", null, "1"]);
});

test("a command that deletes deep in a folder that git ignores", async () => {
	const deep = ["1.js", "a/1.js", "a/2.js", "a/b/1.js", "a/b/2.js", "a/b/c/1.js", "a/b/c/2.js"];
	const p = await made({ "a.txt": "1", ".gitignore": "dist/\nprivate/\n",
		...Object.fromEntries(["dist", "private"].flatMap((top) => deep.map((name) => [`${top}/${name}`, "x"]))) });
	const context = madeUpContext(p.session, p.host);
	Object.assign(p.host.settings, { "commands.shell": "bash", "commands.timeout": 60 });
	const commands = new Commands(p.points, p.changes);
	const tool = commands.tool(shellFor("bash"), 60);
	/** What warns, and what is asked when `rm` is allowed in this project. */
	const asks = async (command: string) => {
		const { needs = [] } = await tool.check({ command }, context);
		const [warns, asked] = [needs.filter(({ always }) => always), needs.filter(({ again }) => again?.keys.join() !== "command:rm")];
		expect(asked).toEqual(warns);
		return asked.map(({ why }) => why);
	};
	for (const names of ["a/1.js", "a/b/1.js", "a/b/c/1.js", "a/*.js", "a/b/*.js", "a/b/c/*"]) {
		// What a build makes again: nothing is asked, and it runs.
		expect(await asks(`rm dist/${names}`), names).toEqual([]);
		expect(await tool.run({ command: `rm dist/${names}` }, context), names).toMatchObject({ ok: true });
		// What nothing makes again asks, for the right reason.
		const [why, ...others] = await asks(`rm private/${names}`);
		expect(why, names).toContain("this would be gone for good: private/a/");
		expect(why, names).toContain("(git ignores it)");
		expect(others, names).toEqual([]);
	}
	expect(["dist", "private"].map((top) => deep.filter((name) => p.text(`${top}/${name}`) !== null))).toEqual([["1.js"], deep]);
	await commands.end();
});

test("a restore that fails halfway, many files, and submodules", async () => {
	const p = await made({ "a.txt": "1", "b.txt": "b" });
	await p.points.make(p.session, 1, never);
	p.write("a.txt", "2");
	const own = p.points as unknown as { put: (...args: unknown[]) => Promise<void> };
	const { put } = own;
	const breaks = () => void (own.put = async () => {
		own.put = put;
		rmSync(p.at("a.txt"));
		throw new Error("locked");
	});
	// All that it did by then is taken back at once.
	breaks();
	await expect(p.points.restore(p.session, 1)).rejects.toThrow(/^Nothing was taken back\..*a\.txt \(locked\)/);
	expect(p.text("a.txt")).toBe("2");
	await expect(p.points.undo(p.session)).rejects.toThrow("no restore");
	await p.points.restore(p.session, 1);
	breaks();
	await expect(p.points.undo(p.session)).rejects.toThrow("Nothing was taken back");
	expect(p.text("a.txt")).toBe("1");
	await p.points.undo(p.session);
	expect(p.text("a.txt")).toBe("2");

	// Together their names are longer than a command line may be.
	await p.points.make(p.session, 2, never);
	for (let n = 0; n < 600; n++) p.changes.keep("one", p.at(`${"long-name-".repeat(9)}${n}`));
	p.tool("b.txt", "changed");
	await p.points.restore(p.session, 1);
	expect(["a.txt", "b.txt"].map(p.text)).toEqual(["1", "b"]);

	p.write("libs/sub/s.txt", "s");
	await git(p.at("libs/sub"), "init", "-q");
	await git(p.at("libs/sub"), "add", "-A");
	await git(p.at("libs/sub"), "commit", "-q", "-m", "s");
	const commit = (await git(p.at("libs/sub"), "rev-parse", "HEAD")).trim();
	await git(p.top, "update-index", "--add", "--cacheinfo", `160000,${commit},libs/sub`);
	expect(await p.points.without(p.session, ["libs", "libs/sub", "libs/sub/s.txt", "a.txt"].map(p.at))).toEqual(["there is another repository in it",
		"there is another repository in it", "it is in another repository", null]);
});

test("when a restore fails and can't be put back either, the next try and its undo go by how it was before the first", async () => {
	for (const undoes of [true, false]) {
		const p = await made({ "a.txt": "1", "gone.txt": "1" });
		await p.points.make(p.session, 1, never);
		for (const name of ["a.txt", "gone.txt", "made.txt"]) p.write(name, "2");
		await p.ends(true);
		const all = () => ["a.txt", "gone.txt", "made.txt"].map(p.text);
		const own = p.points as unknown as { put: () => Promise<void> };
		const { put } = own;
		own.put = async () => {
			p.write("a.txt", "1");
			throw new Error("locked");
		};
		await expect(p.points.restore(p.session, 1)).rejects.toThrow("Some files went back");
		expect(all()).toEqual(["1", "2", "2"]);
		own.put = put;
		if (!undoes) {
			expect((await p.points.restore(p.session, 1))?.stayed).toEqual([]);
			expect(all()).toEqual(["1", "1", null]);
		}
		expect((await p.points.undo(p.session))?.stayed).toEqual([]);
		expect(all()).toEqual(["2", "2", "2"]);
	}
});

test("a restore that the program didn't live to end can be done again, and undone", async () => {
	for (const undoes of [false, true]) {
		const p = await made({ "a.txt": "1", "b.txt": "1", "c.txt": "1", "d.txt": "1" });
		await p.points.make(p.session, 1, never);
		for (const name of ["a.txt", "b.txt", "c.txt", "made.txt"]) p.write(name, "2");
		p.points.ended(p.session, true);
		await p.points.rest();
		await p.points.make(p.session, 2, never);
		p.tool("d.txt", "2");
		p.points.ended(p.session, false);
		await p.points.rest();
		const all = () => ["a.txt", "b.txt", "c.txt", "made.txt", "d.txt"].map(p.text);
		(p.points as unknown as { put: () => Promise<void> }).put = () => {
			p.write("a.txt", "1");
			return new Promise(() => {});
		};
		void p.points.restore(p.session, 1);
		while (p.text("a.txt") !== "1") await new Promise((done) => setTimeout(done, 20));
		// The next program knows only what is on the disk. Meanwhile the user changed one.
		p.write("c.txt", "mine");
		const next = new OwnCheckpoints(join(p.data, "checkpoints"), new Changes(join(p.data, "checkpoints")));
		next.host = p.host;
		const mine = [{ path: "c.txt", why: "changed" as const }];
		if (undoes) expect((await next.undo(p.session))?.stayed).toEqual(mine);
		else {
			expect((await next.restore(p.session, 1))?.stayed).toEqual(mine);
			expect(all()).toEqual(["1", "1", "mine", null, "1"]);
			await next.undo(p.session);
		}
		expect(all()).toEqual(["2", "2", "mine", "2", "2"]);
	}
});

one.if(onWindows)("a file that another program has open is named, and no other goes back without it", async () => {
	for (const share of ["None", "Read"]) {
		const p = await made({ "a.txt": "1", "b.txt": "1" });
		await p.points.make(p.session, 1, never);
		for (const name of ["a.txt", "b.txt", "made.txt"]) p.write(name, "2");
		p.points.ended(p.session, true);
		await p.points.rest();
		const holds = async (...names: string[]) => {
			const child = spawn("powershell", ["-NoProfile", "-Command", `${names.map((name) => `$x += ,[IO.File]::Open('${p.at(name)}', 'Open', 'Read', '${share}')`).join("; ")}; 'held'; Start-Sleep 60`], { windowsHide: true });
			await new Promise((done) => child.stdout.once("data", done));
			return () => new Promise((done) => {
				child.once("exit", done);
				child.kill();
			});
		};
		const all = () => ["a.txt", "b.txt", "made.txt"].map(p.text);
		let free = await holds("a.txt", "made.txt");
		for (let n = 0; n < 2; n++) await expect(p.points.restore(p.session, 1)).rejects.toThrow(/Another program has these open.*: (?:a\.txt, made|made\.txt, a)\.txt/);
		await free();
		expect(all()).toEqual(["2", "2", "2"]);
		expect((await p.points.restore(p.session, 1))?.stayed).toEqual([]);
		expect(all()).toEqual(["1", "1", null]);
		free = await holds("b.txt");
		await expect(p.points.undo(p.session)).rejects.toThrow("Another program has these open");
		await free();
		expect(all()).toEqual(["1", "1", null]);
		expect((await p.points.undo(p.session))?.stayed).toEqual([]);
		expect(all()).toEqual(["2", "2", "2"]);
	}
}, 120_000);

test("line ends that git would turn", async () => {
	const p = await made({ "a.txt": "1\n2\r\n" });
	p.write("crlf.txt", "a\r\nb\r\n");
	await git(p.top, "config", "core.autocrlf", "true");
	await git(p.top, "add", "crlf.txt"); // Git's own copy of it has no returns.
	p.write(".gitattributes", "*.up filter=up\n");
	await git(p.top, "config", "filter.up.clean", "git hash-object --stdin");
	p.write("b.up", "as it is");
	await p.points.make(p.session, 1, never);
	p.tool("a.txt", "3\n");
	p.write("crlf.txt", "a\r\nc\r\n");
	rmSync(p.at("b.up"));
	expect(await p.workspace.changes("one")).toEqual([
		{ path: "a.txt", state: "changed", added: 1, removed: 2 }, { path: "b.up", state: "gone", added: 0, removed: 1 },
			{ path: "crlf.txt", state: "changed", added: 1, removed: 1 },
	]);
	expect(await p.workspace.change("one", "crlf.txt")).toEqual({ before: "a\nb\n", after: "a\nc\n" });
	await p.points.restore(p.session, 1);
	expect(["a.txt", "crlf.txt", "b.up"].map(p.text)).toEqual(["1\n2\r\n", "a\r\nb\r\n", "as it is"]);
	await p.points.undo(p.session);
	expect(p.text("a.txt")).toBe("3\n");
	// What a command did between the message and the tool's change goes, too.
	await p.points.make(p.session, 2, never);
	p.write("a.txt", "by a command");
	p.tool("a.txt", "by a tool");
	await p.points.restore(p.session, 2);
	expect(p.text("a.txt")?.trim()).toBe("3");
});

for (const [setting, how] of [["true", "at once"], ["true", "after a message"], ["input", "after an early 5.0.2"], ["true", "after a commit"], ["false", "after a commit"], ["input", "after a commit"], ["eol=lf", "after a commit"]])
	test(`a turn that 5.0.1 wrote down goes back with its line ends, ${setting}, ${how}`, async () => {
	const p = await made({}, { commit: false });
	const [crlf, lf] = ["1\r\n2\r\n", "1\n2\n"];
	const isByRule = setting === "eol=lf";
	const autocrlf = isByRule ? "true" : setting;
	const users = (...args: string[]) => git(p.top, "-c", `core.autocrlf=${autocrlf}`, "-c", "core.safecrlf=false", ...args);
	await git(p.top, "config", "core.autocrlf", autocrlf);
	await git(p.top, "config", "filter.turn.clean", "tr a-z A-Z");
	await git(p.top, "config", "filter.turn.smudge", "tr A-Z a-z");
	const old: Record<string, string> = { "a.cmd": crlf, "a.sh": lf, "b.cmd": crlf, "b.sh": lf, "gone.cmd": crlf, "gone.sh": lf, "a.bin": "a\0\nb\n", "a.turn": "small\n", "both.txt": "1\r\n2\n" };
	const fresh = { "new.cmd": `${crlf}new\r\n`, "new.sh": `${lf}new\n` };
	for (const [name, text] of Object.entries({ ".gitattributes": `${isByRule ? "* text=auto eol=lf\n" : ""}*.turn filter=turn\n`, ...old })) p.write(name, text);
	await new Promise((done) => setTimeout(done, 1_500)); // Else git doesn't trust the sizes in its index.
	await users("add", "-A");
	await git(p.top, "commit", "-q", "-m", "one");
	for (const [name, text] of Object.entries(fresh)) p.write(name, text);
	// As 5.0.1 did it: all goes into a copy of the user's index, byte for byte, and no list says what was turned before.
	const own = join(p.data, "checkpoints", "one");
	mkdirSync(join(own, "objects"), { recursive: true });
	writeFileSync(join(own, "index"), readFileSync(p.at(".git/index")));
	const env = { ...process.env, GIT_INDEX_FILE: join(own, "index"), GIT_OBJECT_DIRECTORY: join(own, "objects"), GIT_ALTERNATE_OBJECT_DIRECTORIES: p.at(".git/objects"),
		GIT_ATTR_SOURCE: "4b825dc642cb6eb9a060e54bf8d69288fbee4904" };
	const take = async () => {
		await promisify(execFile)("git", ["-c", "core.autocrlf=false", "add", "-A"], { cwd: p.top, env, windowsHide: true });
		return (await promisify(execFile)("git", ["write-tree"], { cwd: p.top, env, windowsHide: true })).stdout.trim();
	};
	const from = await take();
	const now: Record<string, string | null> = { "a.cmd": `${crlf}3\r\n`, "a.sh": `${lf}3\n`, "b.cmd": "3\n", "b.sh": "3\r\n", "gone.cmd": null, "gone.sh": null, "a.bin": "c\0", "a.turn": "other\n", "both.txt": "3\r\n3\r\n", "new.cmd": "3\n", "new.sh": "3\r\n" };
	const change = () => Object.entries(now).forEach(([name, text]) => (text === null ? rmSync(p.at(name)) : p.write(name, text)));
	change();
	writeFileSync(join(own, "state.json"), JSON.stringify({ turns: [{ item: 1, began: 1, ended: 2, by: 1, from, to: await take(), out: null, plain: false, alone: true }], undo: null, told: [] }));
	if (how === "after an early 5.0.2") writeFileSync(join(own, "turned"), ""); // Which kept no index of 5.0.1's.
	if (how === "after a message") {
		await p.points.make(p.session, 2, never);
		p.points.ended(p.session, true);
		await p.points.rest();
	}
	// Then no index knows the old files any more: they end as git gives them, and never as they do now.
	const isLost = how === "after a commit";
	if (isLost) {
		await users("add", "-A");
		await git(p.top, "commit", "-q", "-m", "two");
	}
	const byGit = (text: string) => (setting === "false" || text.includes("\0") ? text : text.replace(/\r?\n/g, setting === "true" ? "\r\n" : "\n"));
	const wanted = Object.fromEntries(Object.entries(old).map(([name, text]) => [name, isLost || name === "both.txt" ? byGit(text) : text]));
	const all = () => Object.fromEntries(Object.keys(now).map((name) => [name, p.text(name)]));
	for (let n = 0; n < 2; n++) {
		expect((await p.points.restore(p.session, 1))?.stayed).toEqual([]);
		expect(all()).toEqual({ ...wanted, ...fresh });
		expect((await p.points.undo(p.session))?.stayed).toEqual([]);
		expect(all()).toEqual(now);
	}
});

test("what lies beside the session's folder has a copy only in git", async () => {
	const p = await made({ "app/a.txt": "1", "lib/b.txt": "1", "lib/c.txt": "1" }, { sub: "app" });
	p.write("lib/c.txt", "2");
	p.write("lib/new.txt", "1");
	const none = "it is outside this session's folder, and has changes that git doesn't hold";
	expect(await p.points.without(p.session, ["app/a.txt", "lib/b.txt", "lib/c.txt", "lib/new.txt", "lib"].map(p.at))).toEqual([null, null, none, none, none]);
});

for (const how of ["false", "true", "input"]) test(`a restore gives back the very bytes, autocrlf ${how}`, async () => {
	const p = await made({}, { commit: false });
	await git(p.top, "config", "core.autocrlf", how);
	await git(p.top, "config", "filter.turn.clean", "tr a-z A-Z");
	await git(p.top, "config", "filter.turn.smudge", "tr A-Z a-z");
	const texts: Record<string, string> = { "lf.sh": "1\n2\n", "crlf.txt": "1\r\n2\r\n", "both.txt": "1\r\n2\n", "none.txt": "1", "empty.txt": "",
		"lf.unix": "1\n2\n", "crlf.unix": "1\r\n2\r\n", "lf.dos": "1\n2\n", "crlf.dos": "1\r\n2\r\n", "a.turn": "Mixed\n", "bin.raw": "a\0\r\nb\n" };
	const rules = "*.unix text eol=lf\n*.dos text eol=crlf\n*.turn filter=turn\n";
	const all = Object.fromEntries(["same/", "changed/", "new/"].flatMap((folder) => Object.entries(texts).map(([name, text]) => [folder + name, text])));
	p.write(".gitattributes", rules);
	for (const [name, text] of Object.entries(all)) if (!name.startsWith("new/")) p.write(name, text);
	const users = (...args: string[]) => git(p.top, "-c", `core.autocrlf=${how}`, "-c", "core.safecrlf=false", ...args);
	await users("add", "-A");
	await git(p.top, "commit", "-q", "-m", "one");
	for (const name of Object.keys(texts)) p.write(`changed/${name}`, all[`changed/${name}`] += texts[name].endsWith("\r\n") ? "3\r\n" : "3\n");
	for (const name of Object.keys(texts)) p.write(`new/${name}`, texts[name]);
	const bytes = () => Object.fromEntries(Object.keys(all).map((name) => [name, p.text(name)]));
	const state = await users("status", "--porcelain=v2");
	// By a command that changes them, one that deletes them and one that turns only their line ends.
	const deeds: ((name: string) => void)[] = [(name) => p.write(name, "other\n"), (name) => rmSync(p.at(name)),
		(name) => p.write(name, all[name].includes("\r") ? all[name].replaceAll("\r", "") : all[name].replaceAll("\n", "\r\n"))];
	for (const [turn, deed] of deeds.entries()) {
		await p.points.make(p.session, turn + 1, never);
		for (const name of Object.keys(all)) deed(name);
		p.points.ended(p.session, true);
		const after = bytes();
		expect((await p.points.restore(p.session, turn + 1))?.stayed).toEqual([]);
		expect(bytes()).toEqual(all);
		await p.points.undo(p.session);
		expect(bytes()).toEqual(after);
		await p.points.restore(p.session, turn + 1);
		expect(bytes()).toEqual(all);
	}
	expect(await users("status", "--porcelain=v2")).toBe(state);
});

test("a file that git holds as a pointer comes back through the user's git", async () => {
	const p = await made({}, { commit: false });
	// Stands for git-lfs: what is committed names the content, which lies elsewhere.
	const pointer = "version https://git-lfs.github.com/spec/v1\noid sha256:1\nsize 7\n";
	writeFileSync(join(p.data, "pointer"), pointer);
	const at = (name: string) => join(p.data, name).replaceAll("\\", "/");
	await git(p.top, "config", "filter.lfs.clean", `cat > /dev/null; cat "${at("pointer")}"`);
	await git(p.top, "config", "filter.lfs.smudge", `cat > /dev/null; printf content`);
	p.write(".gitattributes", "*.big filter=lfs\n");
	p.write("a.big", "content");
	await git(p.top, "add", "-A");
	await git(p.top, "commit", "-q", "-m", "one");
	await p.points.make(p.session, 1, never);
	rmSync(p.at("a.big"));
	p.points.ended(p.session, true);
	expect((await p.points.restore(p.session, 1))?.stayed).toEqual([]);
	expect(p.text("a.big")).toBe("content");
	// Changed, it is a file like any other.
	p.write("a.big", "mine");
	await p.points.make(p.session, 2, never);
	p.write("a.big", "worse");
	p.points.ended(p.session, true);
	await p.points.restore(p.session, 2);
	expect(p.text("a.big")).toBe("mine");
});

test("a session in a folder of a repository copies only what lies in it", async () => {
	const p = await made({ "sub/a.txt": "1", "b.txt": "b" }, { sub: "sub" });
	p.write("b.txt", "changed elsewhere");
	p.write("other/new.txt", "new elsewhere");
	p.write("sub/new.txt", "new");
	await p.points.make(p.session, 1, never);
	const objects = join(p.data, "checkpoints", "one", "objects");
	const held = readdirSync(objects, { recursive: true, withFileTypes: true }).filter((one) => one.isFile());
	const env = { ...process.env, GIT_OBJECT_DIRECTORY: objects };
	const texts = await Promise.all(held.map(async ({ parentPath, name }) => {
		const { stdout } = await promisify(execFile)("git", ["cat-file", "-p", parentPath.slice(-2) + name], { cwd: p.top, env, windowsHide: true });
		return stdout;
	}));
	expect(texts).toContain("new");
	expect(texts.filter((text) => text.includes("elsewhere"))).toEqual([]);
	for (const name of ["sub/new.txt", "sub/a.txt", "b.txt"]) p.write(name, "worse");
	p.points.ended(p.session, true);
	await p.points.restore(p.session, 1);
	expect(["sub/new.txt", "sub/a.txt", "b.txt"].map(p.text)).toEqual(["new", "1", "worse"]);
});

test("without a repository", async () => {
	const p = await made({ "a.txt": "1", "b.txt": "b" }, { repository: false });
	expect(await p.points.make(p.session, 1, never)).toContain("no git repository");
	p.tool("a.txt", "2");
	p.tool("c/n.txt", "n");
	p.write("b.txt", "by a command");
	expect(await p.points.make(p.session, 5, never)).toBeNull();
	p.tool("a.txt", "3");
	p.tool("b.txt", null);
	expect((await p.workspace.changes("one"))
		.map(({ path, state }) => `${path} ${state}`)).toEqual(["a.txt changed", "b.txt gone", "c/n.txt new"]);
	await p.points.restore(p.session, 5);
	expect(["a.txt", "b.txt", "c/n.txt"].map(p.text)).toEqual(["2", "by a command", "n"]);
	await p.points.restore(p.session, 1);
	expect(["a.txt", "b.txt", "c/n.txt"].map(p.text)).toEqual(["1", "by a command", null]);
	await p.points.undo(p.session);
	expect(["a.txt", "c/n.txt"].map(p.text)).toEqual(["2", "n"]);
	expect(p.points.now(p.session, [p.top], never)).rejects.toThrow("no git repository");
	expect(await p.points.without(p.session, [p.at("a.txt")])).toEqual(["no checkpoint can be made here"]);
});

test("a restore takes nothing away that was there, whatever git ignored then or ignores now", async () => {
	const large = "x".repeat(101 * 2 ** 20);
	const p = await made({ "a.txt": "1", ".gitignore": ".env\n*.log\n", ".env": "key", "logs/a.log": "log", "venv/.gitignore": "*\n",
		"venv/lib.py": "lib", "note.txt": "one", "data.db": "" }, { commit: false });
	p.write("data.db", large);
	p.write("inner/i.txt", "i");
	await git(p.at("inner"), "init", "-q");
	await p.points.make(p.session, 1, never);
	p.write(".gitignore", "note.txt\n");
	rmSync(p.at("venv/.gitignore"));
	rmSync(p.at("inner/.git"), { recursive: true });
	for (const [name, text] of [["data.db", "small"], ["note.txt", "two"], ["later.log", "l"], ["logs/new.txt", "n"], ["a.txt", "2"]]) p.write(name, text);
	const all = ["a.txt", ".env", "logs/a.log", "venv/lib.py", "data.db", "inner/i.txt", "later.log", "note.txt", "logs/new.txt"];
	const before = all.map(p.text);
	await p.points.restore(p.session, 1);
	expect(all.map(p.text)).toEqual(["1", "key", "log", "lib", "small", "i", "l", "one", null]);
	expect(p.text(".gitignore")).toBe(".env\n*.log\n");
	await p.points.undo(p.session);
	expect(all.map(p.text)).toEqual(before);
	// Of what is too large by now there is no copy: it stays as it is.
	p.write("note.txt", large);
	await p.points.restore(p.session, 1);
	expect([p.text("note.txt")?.length, p.text("a.txt")]).toEqual([large.length, "1"]);
});

test("files that the user's own git doesn't look at", async () => {
	const p = await made({ "a.txt": "1", "b.txt": "1", "c.txt": "1", ".gitignore": "*.key\n", "x.key": "1" });
	await git(p.top, "update-index", "--assume-unchanged", "a.txt");
	await git(p.top, "update-index", "--skip-worktree", "b.txt");
	const marks = await git(p.top, "ls-files", "-v");
	for (const name of ["a.txt", "b.txt"]) p.write(name, "2");
	await p.points.make(p.session, 1, never);
	await git(p.top, "add", "-f", "x.key");
	expect(await p.points.without(p.session, [p.at("x.key")])).toEqual([null]);
	const said = await p.points.now(p.session, [p.at("x.key")], never);
	const [, tree] = /tree (\w+)/.exec(said) as RegExpExecArray;
	const env = { ...process.env, GIT_ALTERNATE_OBJECT_DIRECTORIES: join(p.data, "checkpoints", "one", "objects") };
	expect((await promisify(execFile)("git", ["ls-tree", "--name-only", tree], { cwd: p.top, env, encoding: "utf8" })).stdout).toContain("x.key");
	for (const name of ["a.txt", "b.txt"]) p.write(name, "3");
	await p.points.restore(p.session, 1);
	expect(["a.txt", "b.txt", "x.key"].map(p.text)).toEqual(["2", "2", "1"]);
	expect(await git(p.top, "ls-files", "-v", "a.txt", "b.txt", "c.txt", ".gitignore")).toBe(marks);
});

test("files for the screens", async () => {
	const p = await made({ "src/main.ts": "", "src/domain.ts": "", "docs/main menu.md": "", "x.log": "", ".gitignore": "*.log\n" });
	expect(await p.workspace.find(p.top, "main", 10)).toEqual(["src/main.ts", "docs/main menu.md", "src/domain.ts"]);
	expect(await p.workspace.find(p.top, "smts", 1)).toEqual(["src/main.ts"]);
	expect(await p.workspace.find(p.top, "", 3)).toHaveLength(3);
	expect(await p.workspace.find(p.top, "x.log", 10)).toEqual([]);
	expect(await p.workspace.exist(p.top, ["src/main.ts", "none.ts", "x.log", p.at("src")])).toEqual([p.at("src/main.ts"), null,
		p.at("x.log"), p.at("src")]);
	expect(p.workspace.changes("none")).rejects.toThrow("isn't there");
});

const row = (name: string, state: string, added: number, removed: number, kind = "file", path = name) => ({ kind, name, path, state, added, removed, kept: true });
/** What it says, without the time of day. */
const bring = async ({ points, session }: Awaited<ReturnType<typeof made>>, from: number | string, path: string, does: boolean) => {
	const way = await points.bringBack(session, from, path, does);
	return { ...way, says: way.says.replace(/\d\d:\d\d/, "14:55") };
};
const byPath = (rows: { path: string | null }[] | null | undefined) => rows?.toSorted((a, b) => (String(a.path) < String(b.path) ? -1 : 1));

test("changedIn: what a turn's commands changed, without what the tools told", async () => {
	const p = await made({ "a.txt": "1\n2\n", "gone.txt": "g\n", "both.txt": "b\n", "AGENTS.md": "x\n", ".gitignore": "*.log\n" });
	await p.points.make(p.session, 1, never);
	expect(await p.points.changedIn(p.session, 1)).toBeNull(); // It runs.
	p.tool("tool.txt", "by a tool\n");
	p.tool("both.txt", "by a tool\n");
	p.write("both.txt", "by a tool\nand a command\n");
	p.write("a.txt", "1\n3\n4\n");
	p.write(".arbor/skills/deploy/SKILL.md", "s\n");
	p.write("AGENTS.md", "y\n");
	p.write("e.log", "ignored");
	rmSync(p.at("gone.txt"));
	await p.ends(true);
	expect(byPath(await p.points.changedIn(p.session, 1))).toEqual([row("deploy", "new", 1, 0, "skill", ".arbor/skills/deploy/SKILL.md"),
		row("AGENTS.md", "changed", 1, 1, "rules"), row("a.txt", "changed", 2, 1), row("both.txt", "changed", 0, 0), row("gone.txt", "gone", 0, 1)]);
	await p.points.make(p.session, 5, never);
	p.tool("a.txt", "z\n");
	await p.ends(false);
	expect(await p.points.changedIn(p.session, 5)).toEqual([]);
	expect(await p.points.changedIn(p.session, 7)).toBeNull();
	const plain = await made({ "a.txt": "1" }, { repository: false });
	await plain.points.make(plain.session, 1, never);
	plain.write("a.txt", "2");
	await plain.ends(true);
	expect(await plain.points.changedIn(plain.session, 1)).toBeNull();
});

test("bringBack: one file, told first, and back again by its mark", async () => {
	const p = await made({ "a.txt": "1\n", "b.txt": "b\n" });
	await p.points.make(p.session, 1, never);
	p.write("a.txt", "2\n");
	p.write("b.txt", "c\n");
	p.write("d/new.txt", "n\n");
	expect(await bring(p, 1, "a.txt", true)).toMatchObject({ can: false, says: "The session works just now. Stop it, or wait until it is through." });
	await p.ends(true);
	await p.points.make(p.session, 4, never);
	p.tool("a.txt", "3\n");
	await p.ends(false);
	const state = () => readFileSync(join(p.data, "checkpoints", "one", "state.json"), "utf8");
	const before = state();
	const told = await bring(p, 1, "a.txt", false);
	expect(told).toEqual({ can: true, says: "Back to before your message of 14:55. Its later changes go too.", change: "@@ -1 +1 @@\n-1\n+2" });
	expect([p.text("a.txt"), state()]).toEqual(["3\n", before]);
	const done = await bring(p, 1, "a.txt", true);
	expect(done).toEqual({ ...told, mark: "2" });
	expect(["a.txt", "b.txt", "d/new.txt"].map(p.text)).toEqual(["1\n", "c\n", "n\n"]);
	expect(await bring(p, 1, "a.txt", false)).toMatchObject({ can: false, says: "It is as it was then already." });
	const again = await bring(p, done.mark ?? "", "a.txt", true);
	expect(again).toMatchObject({ can: true, says: "Back to before the restore of 14:55.", change: "@@ -1 +1 @@\n-3\n+1" });
	expect(p.text("a.txt")).toBe("3\n");
	// One that wasn't there goes, with its folder.
	expect(await bring(p, 1, "d/new.txt", true)).toMatchObject({ can: true, says: "It goes, as it wasn't there before your message of 14:55." });
	expect(existsSync(p.at("d"))).toBe(false);
	// Somebody else's change stays.
	p.write("b.txt", "mine\n");
	expect(await bring(p, 1, "b.txt", true)).toEqual({ can: false, says: "Something else changed it since, so it stays as it is.", change: "@@ -1 +1 @@\n-b\n+c" });
	expect(p.text("b.txt")).toBe("mine\n");
	for (const [from, name] of [[1, "none.txt"], [9, "a.txt"], ["99", "a.txt"], ["x", "a.txt"]] as const)
		expect(await bring(p, from, name, true)).toEqual({ can: false, says: "There is no copy of how it was then.", change: "" });
});

test("bringBack keeps the undo of the last whole restore, and what a restore changed is told", async () => {
	const p = await made({ "a.txt": "1\n", "b.txt": "b\n" });
	await p.points.make(p.session, 1, never);
	p.write("a.txt", "2\n");
	p.write("b.txt", "c\nd\n");
	await p.ends(true);
	const restored = await p.points.restore(p.session, 1);
	expect({ ...restored, changed: byPath(restored?.changed) }).toMatchObject({ stayed: [], mark: "1", changed: [row("a.txt", "changed", 1, 1), row("b.txt", "changed", 1, 2)] });
	expect(await bring(p, restored?.mark ?? "", "a.txt", true)).toMatchObject({ can: true });
	expect(["a.txt", "b.txt"].map(p.text)).toEqual(["2\n", "b\n"]);
	expect(await p.points.undo(p.session)).toMatchObject({ stayed: [], changed: [row("b.txt", "changed", 2, 1)] });
	expect(["a.txt", "b.txt"].map(p.text)).toEqual(["2\n", "c\nd\n"]);
});

test("bringBack without git: by the tools' copies, and a folder out of the bin", async () => {
	const p = await made({ "a.txt": "1\n", "d/b.txt": "b" }, { repository: false });
	await p.points.make(p.session, 1, never);
	p.tool("a.txt", "2\n");
	await p.trash.take(p.at("d"));
	await p.ends(false);
	expect(await bring(p, 1, "a.txt", true)).toMatchObject({ can: true, change: "@@ -1 +1 @@\n-1\n+2" });
	expect(p.text("a.txt")).toBe("1\n");
	const told = await bring(p, 1, "d", false);
	expect([told, existsSync(p.at("d"))]).toEqual([{ can: true, says: "Back out of the recycle bin.", change: "" }, false]);
	const done = await bring(p, 1, "d", true);
	expect(p.text("d/b.txt")).toBe("b");
	expect(await bring(p, done.mark ?? "", "d", true)).toMatchObject({ can: true, says: "It goes into the recycle bin again." });
	expect(existsSync(p.at("d"))).toBe(false);
	// Something else is in its place now.
	p.write("d", "a file");
	expect(await bring(p, 1, "d", true)).toMatchObject({ can: false });
	expect(p.text("d")).toBe("a file");
	expect(await bring(p, "bin", ".", true)).toMatchObject({ can: false, says: "It can't go into the recycle bin: the session's own folder is in it." });
	expect(existsSync(p.top)).toBe(true);
});

test("look: which files a restore would take back and which stay, and nothing is changed by it", async () => {
	const p = await made({ "a.txt": "1\n", "b.txt": "b\n", "c.txt": "c\n", "gone.txt": "g\n", "ends.txt": "1\n2\n" });
	expect(await p.points.look(p.session, 1)).toBeNull();
	await p.points.make(p.session, 1, never);
	p.write("a.txt", "2\n");
	p.write("d/new.txt", "n\n");
	rmSync(p.at("gone.txt"));
	p.write("ends.txt", "1\r\n2\r\n");
	p.write("b.txt", "by hand, while a command ran\n");
	p.tool("c.txt", "by a tool\n");
	p.write("large.bin", "x".repeat(101 * 2 ** 20)); // More than a copy may have.
	await p.ends(true);
	p.write("a.txt", "mine\n");
	const all = () => ["a.txt", "b.txt", "c.txt", "d/new.txt", "gone.txt", "ends.txt"].map(p.text);
	const before = all();
	const look = await p.points.look(p.session, 1);
	expect({ ...look, changed: byPath(look?.changed) }).toEqual({ stayed: [{ path: "a.txt", why: "changed" }, { path: "large.bin", why: "noCopy" }],
		changed: [row("b.txt", "changed", 1, 1), row("c.txt", "changed", 1, 1), row("d/new.txt", "gone", 0, 1), row("ends.txt", "changed", 0, 0), row("gone.txt", "new", 1, 0)] });
	expect(all()).toEqual(before);
	expect(await p.points.look(p.session, null)).toBeNull(); // Nothing was taken back, so there is nothing to undo.
	const done = await p.points.restore(p.session, 1);
	expect({ stayed: done?.stayed, changed: done?.changed }).toEqual({ stayed: look?.stayed ?? [], changed: look?.changed ?? [] });
	expect(all()).toEqual(["mine\n", "b\n", "c\n", null, "g\n", "1\n2\n"]);
});

test("look without git, by the tools' copies", async () => {
	const p = await made({ "a.txt": "1\n" }, { repository: false });
	await p.points.make(p.session, 1, never);
	p.tool("a.txt", "2\n3\n");
	p.tool("new.txt", "n\n");
	await p.ends(false);
	expect(byPath((await p.points.look(p.session, 1))?.changed)).toEqual([row("a.txt", "changed", 1, 2), row("new.txt", "gone", 0, 1)]);
	expect(["a.txt", "new.txt"].map(p.text)).toEqual(["2\n3\n", "n\n"]);
});

test("an undo after more turns names what goes and what stays, and can be taken back in turn", async () => {
	const p = await made({ "a.txt": "1\n", "b.txt": "1\n" });
	await p.points.make(p.session, 1, never);
	p.write("a.txt", "2\n");
	await p.ends(true);
	await p.points.restore(p.session, 1);
	await p.points.make(p.session, 3, never);
	p.write("b.txt", "3\n");
	p.write("later.txt", "3\n");
	p.write("mine.txt", "3\n");
	await p.ends(true);
	p.write("mine.txt", "by the user\n");
	const all = () => ["a.txt", "b.txt", "later.txt", "mine.txt"].map(p.text);
	const before = all();
	const look = await p.points.look(p.session, null);
	expect({ stayed: look?.stayed, changed: byPath(look?.changed) }).toEqual({ stayed: [{ path: "mine.txt", why: "changed" }],
		changed: [row("a.txt", "changed", 1, 1), row("b.txt", "changed", 1, 1), row("later.txt", "gone", 0, 1)] });
	expect(all()).toEqual(before);
	for (let n = 0; n < 2; n++) {
		expect((await p.points.undo(p.session))?.stayed).toEqual(n ? [] : [{ path: "mine.txt", why: "changed" }]);
		expect(all()).toEqual(n ? before : ["2\n", "1\n", null, "by the user\n"]);
	}
});

test("undo since a moment: what began then goes, once or again, and an older restore can still be undone", async () => {
	const p = await made({ "a.txt": "1" });
	await p.points.make(p.session, 1, never);
	p.write("a.txt", "2");
	await p.ends(true);
	await p.points.restore(p.session, 1);
	await new Promise((done) => setTimeout(done, 20));
	const since = Date.now();
	expect(await p.points.undo(p.session, since)).toBeNull();
	await p.points.undo(p.session);
	expect(p.text("a.txt")).toBe("2");
	for (let n = 0; n < 2; n++) {
		expect((await p.points.undo(p.session, since))?.stayed).toEqual([]);
		expect(p.text("a.txt")).toBe("1");
	}
	await p.points.undo(p.session);
	expect(p.text("a.txt")).toBe("2");
});

test("the folder of a new session has a repository of its own, which goes with it when nothing else is in it", async () => {
	const folder = async (fill: (at: (name: string) => string) => unknown = () => {}, begins = true) => {
		const own = join(tempFolder(), "Fix the hats");
		mkdirSync(own);
		if (begins) await p.points.begin(own);
		await fill((name) => join(own, name));
		await p.points.clear(own);
		return existsSync(own);
	};
	const p = await made({ "a.txt": "1" });
	expect([await folder(), await folder(() => {}, false)]).toEqual([false, false]);
	expect(await folder((at) => git(at("."), "status"))).toBe(false);
	const kept: Record<string, (at: (name: string) => string) => unknown> = {
		"a file": (at) => writeFileSync(at("a.txt"), ""), "a folder": (at) => mkdirSync(at("a")), "a hook": (at) => (mkdirSync(at(".git/hooks")), writeFileSync(at(".git/hooks/pre-commit"), "")),
		"a commit": (at) => git(at("."), "commit", "-q", "--allow-empty", "-m", "one"), "a remote": (at) => git(at("."), "remote", "add", "origin", "../other"),
	};
	for (const [what, fill] of Object.entries(kept)) expect(await folder(fill), what).toBe(true);
	expect(await folder((at) => git(at("."), "init", "-q"), false)).toBe(true); // The user's own.
	// None within another one, and none when the user wants no checkpoints.
	mkdirSync(p.at("inner"));
	await p.points.begin(p.at("inner"));
	expect(existsSync(p.at("inner/.git"))).toBe(false);
	p.host.settings["checkpoints.on"] = false;
	expect(await folder((at) => expect(existsSync(at(".git"))).toBe(false))).toBe(false);

	// What a command does there goes back, though there is no commit.
	const own = await made({}, { repository: false });
	await own.points.begin(own.top);
	expect(await own.points.make(own.session, 1, never)).toBeNull();
	own.write("made.txt", "by a command");
	await own.ends(true);
	expect((await own.points.restore(own.session, 1))?.stayed).toEqual([]);
	expect(own.text("made.txt")).toBeNull();
	await own.points.clear(own.top);
	expect(existsSync(own.top)).toBe(false);
});
