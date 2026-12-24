import { expect, test as one } from "bun:test";
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import type { Item, SessionInfo, Tool, ToolKind } from "../api";
import { madeUpContext, madeUpHost, madeUpSession, tempFolder } from "../testing";
import { Skills } from "./ask";
import { Changes } from "./changes";
import { OwnCheckpoints } from "./checkpoints";
import { openTools } from "./index";
import { OwnWorkspace } from "./workspace";

const test = (name: string, run: () => Promise<void>) => one(name, run, 60_000);
const never = new AbortController().signal;

/** A project with sessions "a" and "b", and the user, who all change files in it. */
async function made(files: Record<string, string>, isGit = true) {
	const [top, data] = [tempFolder(), tempFolder()];
	const at = (name: string) => join(top, name);
	const git = (...args: string[]) => execFileSync("git", ["-c", "user.name=a", "-c", "user.email=a@example.com", "-c", "core.hooksPath=none", ...args],
		{ cwd: top, stdio: "pipe" }).toString();
	/** The user, or a command. */
	const write = (name: string, text: string | null) => {
		if (text === null) return rmSync(at(name), { recursive: true });
		mkdirSync(dirname(at(name)), { recursive: true });
		writeFileSync(at(name), text);
	};
	const text = (name: string) => (existsSync(at(name)) ? readFileSync(at(name), "utf8") : null);
	for (const [name, content] of Object.entries(files)) write(name, content);
	if (isGit) {
		git("init", "-q");
		git("config", "core.autocrlf", "false");
		git("add", "-A");
		git("commit", "-qm", "one");
	}
	const list: SessionInfo[] = ["a", "b"].map((id) => madeUpSession({ id, folder: top, state: "idle" }));
	const host = madeUpHost({ data, list, settings: { "checkpoints.on": true } });
	/** Arbor in a window; another one has its own. */
	const open = () => {
		const changes = new Changes(join(data, "checkpoints"));
		const points = new OwnCheckpoints(join(data, "checkpoints"), changes);
		const workspace = new OwnWorkspace(points, new Skills([]));
		points.host = workspace.host = host;
		return { changes, points, workspace };
	};
	const window = open();
	const info = (id: string) => list.find((session) => session.id === id) as SessionInfo;
	const session = (id: string, { changes, points, workspace } = window) => ({
		info: info(id),
		async begins(item: number) {
			await points.make(info(id), item, never);
			info(id).state = "working";
		},
		/** With a tool of Arbor's own. */
		writes(name: string, content: string | null) {
			changes.keep(id, at(name));
			write(name, content);
			changes.wrote(id, at(name));
		},
		async ends({ command = false } = {}) {
			info(id).state = "idle";
			points.ended(info(id), command);
			await points.rest();
		},
		back: async (item: number) => ((await points.restore(info(id), item))?.stayed ?? []).map(({ path, why }) => `${path} ${why}`).sort(),
		forth: async () => (await points.undo(info(id))).stayed.map(({ path, why }) => `${path} ${why}`).sort(),
		list: async () => (await workspace.changes(id)).map(({ path, state }) => `${path} ${state}`),
		change: (path: string) => workspace.change(id, path),
	});
	return { top, data, at, git, write, text, texts: (...names: string[]) => names.map(text), host, list, open, a: session("a"), b: session("b"), session };
}

for (const isGit of [true, false]) {
	const how = isGit ? "" : ", without git";

	test(`only the session's own work goes back, and nothing is lost by it${how}`, async () => {
		const p = await made({ "greet.js": "0", "user.txt": "0", "committed.js": "0" }, isGit);
		await p.a.begins(1);
		p.a.writes("note.txt", "a1");
		await p.a.ends();
		await p.b.begins(1);
		for (const name of ["greet.js", "new.js", "committed.js"]) p.b.writes(name, "b1");
		if (isGit) p.git("commit", "-qm", "two", "committed.js");
		await p.b.ends();
		p.write("user.txt", "u1");
		const others = () => p.texts("greet.js", "new.js", "committed.js", "user.txt");
		expect(await p.a.list()).toEqual(["note.txt new"]);
		expect(await p.b.list()).toEqual(["committed.js changed", "greet.js changed", "new.js new"]);
		expect(await p.a.back(1)).toEqual([]);
		expect([p.text("note.txt"), ...others()]).toEqual([null, "b1", "b1", "b1", "u1"]);
		expect(await p.a.list()).toEqual([]);

		// An undo after more was changed: that stays.
		await p.b.begins(2);
		p.b.writes("greet.js", "b2");
		await p.b.ends();
		p.write("user.txt", "u2");
		expect(await p.a.forth()).toEqual([]);
		expect([p.text("note.txt"), ...others()]).toEqual(["a1", "b2", "b1", "b1", "u2"]);
		expect(p.a.forth()).rejects.toThrow("no restore");

		// Also of the very file that the restore took away.
		expect(await p.a.back(1)).toEqual([]);
		p.write("note.txt", "the user's");
		expect(await p.a.forth()).toEqual(["note.txt changed"]);
		expect(p.text("note.txt")).toBe("the user's");
	});

	test(`edits by hand, before and after the session's own${how}`, async () => {
		const p = await made({ "before.txt": "0", "after.txt": "0", "between.txt": "0", "twice.txt": "0" }, isGit);
		p.write("before.txt", "u");
		await p.a.begins(1);
		for (const name of ["before.txt", "after.txt", "made.txt", "between.txt", "twice.txt"]) p.a.writes(name, "a1");
		p.a.writes("twice.txt", "a2");
		await p.a.ends();
		p.write("after.txt", "u");
		p.write("made.txt", "u");
		p.write("between.txt", "u");
		await p.a.begins(3);
		p.a.writes("between.txt", "a3");
		await p.a.ends();
		expect(await p.a.back(1)).toEqual(["after.txt changed", "between.txt changed", "made.txt changed"]);
		expect(p.texts("before.txt", "after.txt", "made.txt", "between.txt", "twice.txt")).toEqual(["u", "u", "u", "a3", "0"]);
		expect(await p.a.forth()).toEqual([]);
		expect(p.text("twice.txt")).toBe("a2");
		expect(await p.a.back(3)).toEqual([]);
		expect(p.texts("between.txt", "twice.txt")).toEqual(["u", "a2"]);
		expect(await p.a.list()).toEqual(["after.txt changed", "before.txt changed", "between.txt changed", "made.txt new", "twice.txt changed"]);

		// Within a turn, between two changes of its own.
		await p.a.begins(5);
		p.a.writes("twice.txt", "a5");
		p.write("twice.txt", "u");
		p.a.writes("twice.txt", "a6");
		await p.a.ends();
		expect(await p.a.back(5)).toEqual(["twice.txt unclear"]);
		expect(p.text("twice.txt")).toBe("a6");
	});

	test(`two sessions at work at once${how}`, async () => {
		const p = await made({ "a.ts": "0", "b.ts": "0", "both.ts": "0", "old.ts": "0" }, isGit);
		await p.a.begins(1);
		await p.b.begins(1);
		p.a.writes("a.ts", "a");
		p.b.writes("b.ts", "b");
		p.a.writes("both.ts", "a");
		p.b.writes("both.ts", "b");
		await p.a.ends();
		await p.b.ends();
		expect([await p.a.list(), await p.b.list()]).toEqual([["a.ts changed", "both.ts changed"], ["b.ts changed", "both.ts changed"]]);
		expect(await p.a.back(1)).toEqual(["both.ts changed"]);
		expect(p.texts("a.ts", "b.ts", "both.ts")).toEqual(["0", "b", "b"]);
		await p.a.forth();
		expect(await p.b.back(1)).toEqual([]);
		expect(p.texts("a.ts", "b.ts", "both.ts")).toEqual(["a", "0", "a"]);
	});
}

test("what commands do goes back when nobody else was at work", async () => {
	const p = await made({ "a.ts": "0", "gone.ts": "0", "dir/x.ts": "0", ".gitignore": "*.log\n" });
	await p.a.begins(1);
	p.write("a.ts", "c");
	p.write("x/new.ts", "c");
	p.write("gone.ts", null);
	p.a.writes("dir/x.ts", "a");
	p.a.writes("own.log", "a");
	await p.a.ends({ command: true });
	expect(await p.a.list()).toEqual(["a.ts changed", "dir/x.ts changed", "gone.ts gone", "own.log new", "x/new.ts new"]);
	expect(await p.a.change("own.log")).toEqual({ before: null, after: "a" });
	p.write("user.ts", "u");
	expect(await p.a.back(1)).toEqual([]);
	expect(p.texts("a.ts", "gone.ts", "dir/x.ts", "own.log", "user.ts")).toEqual(["0", "0", "0", null, "u"]);
	expect(existsSync(p.at("x"))).toBe(false);
	expect(await p.a.forth()).toEqual([]);
	expect(p.texts("a.ts", "gone.ts", "dir/x.ts", "own.log", "x/new.ts")).toEqual(["c", null, "a", "a", "c"]);

	// A restore, then more work, then back to before both.
	await p.a.back(1);
	await p.a.begins(4);
	p.write("a.ts", "d");
	await p.a.ends({ command: true });
	expect(await p.a.back(4)).toEqual([]);
	expect(p.text("a.ts")).toBe("0");
	await p.a.begins(6);
	p.a.writes("a.ts", "e");
	await p.a.ends();
	expect(await p.a.back(1)).toEqual([]);
	expect(p.texts("a.ts", "gone.ts", "user.ts")).toEqual(["0", "0", "u"]);
});

test("what a command did while another session was at work stays, and is named", async () => {
	const others: Record<string, (p: Awaited<ReturnType<typeof made>>) => Promise<unknown>> = {
		"it began before and goes on": async (p) => p.b.begins(1),
		"it began and ended meanwhile": async (p) => {
			await p.a.begins(1);
			await p.b.begins(1);
			await p.b.ends();
		},
		"in another window": async (p) => {
			const b = p.session("b", p.open());
			await p.a.begins(1);
			await b.begins(1);
			await b.ends();
		},
		"a command of it still runs": async (p) => p.b.info.jobs.push({ id: "1", kind: "command", title: "", since: 0, until: null, log: null }),
		"in a folder below": async (p) => {
			mkdirSync(p.at("sub"));
			Object.assign(p.b.info, { folder: p.at("sub"), state: "waitsForYou" });
		},
	};
	await Promise.all(Object.entries(others).map(async ([name, work]) => {
		const p = await made({ "a.ts": "0", "c.ts": "0" });
		await work(p);
		if (!name.includes("mean") && !name.includes("window")) await p.a.begins(1);
		p.a.writes("a.ts", "a");
		p.write("c.ts", "c");
		p.write("new.ts", "c");
		await p.a.ends({ command: true });
		expect(await p.a.list(), name).toEqual(["a.ts changed"]);
		expect(await p.a.back(1), name).toEqual(["c.ts unclear", "new.ts unclear"]);
		expect(p.texts("a.ts", "c.ts", "new.ts"), name).toEqual(["0", "c", "c"]);
	}));

	// One that rests, or works elsewhere, or that this one started, is no other.
	const p = await made({ "c.ts": "0" });
	p.list.push(madeUpSession({ id: "c", folder: tempFolder() }), madeUpSession({ id: "d", folder: p.top, parent: "a" }));
	await p.a.begins(1);
	p.write("c.ts", "c");
	await p.a.ends({ command: true });
	expect(await p.a.back(1)).toEqual([]);
	expect(p.text("c.ts")).toBe("0");
});

test("a turn is over at once, also while its files are still looked at", async () => {
	for (const isOther of [false, true]) {
		const p = await made({ "c.ts": "0" });
		const b = isOther ? p.session("b", p.open()) : p.b;
		await p.a.begins(1);
		const asked = [p.a.list(), p.a.list(), p.a.list()]; // A page wants to know what it changed.
		const ended = p.a.ends();
		await new Promise((resolve) => setTimeout(resolve, 5));
		await b.begins(1);
		p.write("c.ts", "b");
		await Promise.all([ended, ...asked]);
		await b.ends({ command: true });
		expect(await b.list()).toEqual(["c.ts changed"]);
		expect(await b.back(1)).toEqual([]);
		expect(p.text("c.ts")).toBe("0");
	}
});

test("a turn whose end nobody saw", async () => {
	const p = await made({ "a.ts": "0", "c.ts": "0" });
	await p.a.begins(1);
	p.a.writes("a.ts", "a");
	p.write("c.ts", "c");
	const later = p.session("a", p.open()); // Arbor was ended, and is opened again.
	expect(await later.list()).toEqual(["a.ts changed"]);
	await later.begins(2);
	await later.ends();
	expect(await later.back(1)).toEqual(["c.ts unclear"]);
	expect(p.texts("a.ts", "c.ts")).toEqual(["0", "c"]);
});

test("a file where a folder was, and a folder where a file was", async () => {
	const p = await made({ "many/1.txt": "1", "many/2.txt": "2", "file": "f" });
	await p.a.begins(1);
	p.write("many", null);
	p.write("file", null);
	await p.a.ends({ command: true });
	p.write("many", "the user's");
	p.write("file/mine.txt", "the user's");
	expect(await p.a.back(1)).toEqual(["file changed", "many/1.txt changed", "many/2.txt changed"]);
	expect(p.texts("many", "file/mine.txt")).toEqual(["the user's", "the user's"]);
	p.write("many", null);
	p.write("file", null);
	expect(await p.a.back(1)).toEqual([]);
	expect(p.texts("many/1.txt", "many/2.txt", "file")).toEqual(["1", "2", "f"]);
});

test("a turn that changes nothing takes no room, and one with Arbor's own tools asks git nothing at its end", async () => {
	const p = await made({ "a.ts": "0" });
	const objects = () => readdirSync(join(p.data, "checkpoints", "a", "objects"), { recursive: true }).length;
	await p.a.begins(1);
	const before = objects();
	await p.a.ends({ command: true });
	expect(objects()).toBe(before);
	await p.a.begins(2);
	p.a.writes("a.ts", "a");
	p.write("user.ts", "u");
	await p.a.ends();
	expect(objects()).toBe(before);
	expect(await p.a.back(2)).toEqual([]);
	expect(p.texts("a.ts", "user.ts")).toEqual(["0", "u"]);
});

test("the parts together: a hook that turns what a tool wrote, and calls that don't say what they change", async () => {
	const p = await made({ "a.ts": "0", "c.ts": "0" });
	Object.assign(p.host.settings, { "commands.shell": "bash", "commands.timeout": 60, "skills.off": [] });
	const { source, checkpoints, commands, workspace } = openTools({ data: p.data, files: p.data });
	source.start?.(p.host);
	const info = p.a.info;
	const write = source.tools(info).find(({ name }) => name === "edit") as Tool;
	const context = { ...madeUpContext(info, p.host), session: info };
	const items = (kind: ToolKind) => [{ type: "tool", kind }] as Item[];
	const turn = async (item: number, kind: ToolKind, work: () => unknown) => {
		await checkpoints.make(info, item, never);
		await work();
		source.turnEnded?.(info, items(kind));
	};
	await turn(1, "edit", async () => {
		await write.run({ file_path: "a.ts", old_string: "0", new_string: "a" }, context);
		await commands.run("printf formatted > a.ts", { shell: await commands.shell(), session: info, input: "", seconds: 30, most: 1_000, signal: never });
	});
	expect(await workspace.changes("a")).toMatchObject([{ path: "a.ts", state: "changed" }]);
	expect(await workspace.change("a", "a.ts")).toEqual({ before: "0", after: "formatted" });
	await turn(2, "mcp", () => p.write("c.ts", "by a server's tool"));
	expect((await checkpoints.restore(info, 1))?.stayed).toEqual([]);
	expect(p.texts("a.ts", "c.ts")).toEqual(["0", "0"]);
	// What only reads changes nothing: the user did it.
	await turn(3, "read", () => p.write("c.ts", "the user's"));
	expect((await checkpoints.restore(info, 3))?.stayed).toEqual([]);
	expect(p.text("c.ts")).toBe("the user's");
	// Nor does a hook count that ran before this turn.
	await commands.run("true", { shell: await commands.shell(), session: info, input: "", seconds: 30, most: 1_000, signal: never });
	await turn(4, "read", () => p.write("c.ts", "the user's own"));
	expect((await checkpoints.restore(info, 4))?.stayed).toEqual([]);
	expect(p.text("c.ts")).toBe("the user's own");
	await source.stop?.();
});
