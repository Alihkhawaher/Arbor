import { afterAll, beforeEach, expect, test } from "bun:test";
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { homedir, tmpdir } from "node:os";
import { basename, dirname, join, parse } from "node:path";
import { onWindows } from "./files";
import { Hand } from "./hand";
import { plainTrash, windowsTrash } from "./trash";

const all = realpathSync.native(mkdtempSync(join(tmpdir(), "arbor-hand-")));
afterAll(() => rmSync(all, { recursive: true, force: true }));
let n = 0;
let top = "";
let bin = "";
let hand: Hand;
beforeEach(() => {
	const own = join(all, String(++n));
	[top, bin] = [join(own, "top"), join(own, "bin")];
	for (const folder of [top, bin, join(own, "data")]) mkdirSync(folder, { recursive: true });
	// A bin of its own, never the user's.
	const trash = onWindows ? windowsTrash(bin) : plainTrash(bin);
	hand = new Hand(join(own, "data"), { lacks: async () => null, refuses: async (path) => (basename(path) === "large" ? "it is too large" : null), take: (path) => trash.take(path), find: async () => null });
});
const at = (...names: string[]) => join(top, ...names);
function write(files: Record<string, string>): void {
	for (const [name, text] of Object.entries(files)) {
		mkdirSync(dirname(at(name)), { recursive: true });
		writeFileSync(at(name), text);
	}
}
const text = (name: string) => readFileSync(at(name), "utf8");
const why = (does: Promise<unknown>) => does.then(() => "", (error: Error) => error.message);

test("places: the user's folders, then the drives", async () => {
	const places = await hand.places();
	expect(places[0]).toEqual({ path: homedir(), name: basename(homedir()), drive: false });
	expect(places.filter(({ drive }) => drive).map(({ path }) => path.toLowerCase())).toContain(parse(process.cwd()).root.toLowerCase());
});

test("a list says what each is", async () => {
	write({ "a.txt": "four", ".b": "", "web/c.ts": "" });
	symlinkSync(at("web"), at("there"), "junction");
	symlinkSync(at("gone"), at("lost"), "junction");
	if (onWindows) execFileSync("attrib", ["+h", at("a.txt")]);
	const { found, more } = await hand.list(top);
	expect(more).toBe(false);
	expect(found.map(({ name, folder, link, hidden, size }) => [name, folder, link, hidden, size]).sort()).toEqual([
		[".b", false, false, true, 0], ["a.txt", false, false, onWindows, 4], ["lost", false, true, false, 0], ["there", true, true, false, 0], ["web", true, false, false, 0]]);
	expect(found.every(({ path, name, changed }) => path === at(name) && changed > 0)).toBe(true);
	expect(await why(hand.list(at("no")))).toBe(`${at("no")} can't be shown: it isn't there.`);
	expect(await why(hand.list("web"))).toBe("web is no whole path.");
});

test("git's marks, and none of a repository's programs is started", async () => {
	const git = (...args: string[]) => execFileSync("git", ["-c", "user.name=A", "-c", "user.email=a@example.com", ...args], { cwd: top, stdio: "pipe" });
	write({ "a.txt": "a", "same.txt": "a", "web/deep/b.txt": "b", "gone.txt": "", ".gitignore": "*.log\nout/\n" });
	git("init", "-q");
	git("add", ".");
	git("commit", "-qm", "one");
	expect(await hand.marks(top)).toEqual({});
	write({ "a.txt": "changed", "web/deep/b.txt": "changed", "new.txt": "", "added.txt": "", "x.log": "", "out/deep/y.txt": "", "fresh/z/a.txt": "", "web/x.log": "", "it's ü.txt": "" });
	rmSync(at("gone.txt"));
	git("add", "added.txt");
	const { "gone.txt": gone, ...marks } = await hand.marks(top);
	expect(gone).toBe("M");
	expect(marks).toEqual({ "a.txt": "M", web: "M", "new.txt": "U", "added.txt": "A", "x.log": "I", out: "I", fresh: "U", "it's ü.txt": "U" });
	expect(await hand.marks(at("web"))).toEqual({ deep: "M", "x.log": "I" });
	expect(await hand.marks(at("out", "deep"))).toEqual({ "y.txt": "I" });
	expect(await hand.marks(at("fresh"))).toEqual({ z: "U" });
	// A look at a folder that came from elsewhere starts nothing.
	write({ ".gitattributes": "* filter=a=b\n" });
	git("config", "filter.a=b.clean", `sh -c 'touch "${at("ran").replaceAll("\\", "/")}"; cat'`);
	git("config", "filter.a=b.required", "true");
	write({ "same.txt": "b" });
	expect((await hand.marks(top))["same.txt"]).toBe("M");
	expect(existsSync(at("ran"))).toBe(false);
	expect(await hand.marks(all)).toEqual({});
});

test("a search goes by the name, the nearest first, and a new one ends the one before", async () => {
	write({ "one/two/hat-red.txt": "", "Hat.md": "", "one/hats/x": "", ".git/hat": "", "node_modules/p/hat.js": "" });
	const names = async (words: string) => (await hand.search(top, words, "a")).found.map(({ name }) => name);
	expect((await names("hat"))[0]).toBe("Hat.md");
	expect((await names("hat")).sort()).toEqual(["Hat.md", "hat", "hat-red.txt", "hat.js", "hats"]);
	expect(await names("red HAT")).toEqual(["hat-red.txt"]);
	expect((await names("hat*.*")).sort()).toEqual(["Hat.md", "hat-red.txt", "hat.js"]);
	expect(await names(" ")).toEqual([]);
	const [first, second] = await Promise.all([hand.search(top, "hat", "a"), hand.search(top, "hat", "a")]);
	expect([first.more, second.more]).toEqual([true, false]);
	mkdirSync(at("many"));
	for (let n = 0; n < 510; n++) writeFileSync(at("many", `cap${n}`), "");
	const { found, more } = await hand.search(top, "cap", "a");
	expect([found.length, more]).toEqual([500, true]);
});

test("new ones and new names, and nothing is written over", async () => {
	write({ "a.txt": "a", "b.txt": "b" });
	expect(await hand.make(top, "c.txt", false)).toBe(at("c.txt"));
	expect(await hand.make(top, " web ", true)).toBe(at("web"));
	expect(await why(hand.make(top, "a.txt", false))).toBe("a.txt is there already.");
	expect(await why(hand.make(top, "web", true))).toBe("web is there already.");
	for (const name of ["", "..", "a/b", ...(onWindows ? ["a:b", "a?", "x.", "nul", "con.txt"] : [])]) expect(await why(hand.make(top, name, false)), name).not.toBe("");
	expect(await why(hand.rename(at("a.txt"), "b.txt"))).toContain("b.txt is there already.");
	expect([text("a.txt"), text("b.txt")]).toEqual(["a", "b"]);
	expect(await hand.rename(at("a.txt"), "A.txt")).toBe(at("A.txt"));
	expect(readdirSync(top)).toContain("A.txt");
	expect(await hand.rename(at("web"), "net")).toBe(at("net"));
	expect(await why(hand.rename(at("no"), "x"))).toBe("It isn't there any more.");
});

test("copies and moves", async () => {
	write({ "a.txt": "a", "to/a.txt": "old", "web/b/c.txt": "c", "web/d.txt": "d" });
	expect(await hand.put([at("a.txt")], at("to"), "move", "w")).toEqual({ done: [], not: [{ path: at("a.txt"), why: "a.txt is there already." }] });
	expect((await hand.put([at("a.txt")], at("to"), "copy", "w")).done).toEqual([at("to", "a (2).txt")]);
	expect([text("a.txt"), text("to/a.txt"), text("to/a (2).txt")]).toEqual(["a", "old", "a"]);
	// What is in a folder that is named as well goes with it.
	expect((await hand.put([at("web"), at("web", "d.txt")], at("to"), "copy", "w")).done).toEqual([at("to", "web")]);
	expect([text("to/web/b/c.txt"), text("web/b/c.txt")]).toEqual(["c", "c"]);
	expect((await hand.put([at("web")], top, "copy", "w")).done).toEqual([at("web (2)")]);
	expect((await hand.put([at("web")], at("web", "b"), "copy", "w")).not[0].why).toBe("It can't go into itself.");
	expect((await hand.put([at("web")], at("web"), "move", "w")).not[0].why).toBe("It can't go into itself.");
	expect((await hand.put([at("web (2)")], at("to"), "move", "w")).done).toEqual([at("to", "web (2)")]);
	expect(existsSync(at("web (2)"))).toBe(false);
	// Stopped: nothing in halves.
	const work = hand.put([at("web"), at("a.txt")], at("to"), "copy", "w");
	await hand.stop("w");
	const { done, not } = await work;
	expect([done, not.map(({ why }) => why)]).toEqual([[], ["You stopped it before.", "You stopped it before."]]);
	expect(readdirSync(at("to")).sort()).toEqual(["a (2).txt", "a.txt", "web", "web (2)"]);
	// A link is copied as one.
	symlinkSync(at("web"), at("there"), "junction");
	expect((await hand.put([at("there")], at("to"), "copy", "w")).done).toEqual([at("to", "there")]);
	expect((await hand.list(at("to"))).found.find(({ name }) => name === "there")?.link).toBe(true);
});

test("the bin takes it, or it stays", async () => {
	write({ "a.txt": "a", "web/b.txt": "b", large: "much", "keep/x.txt": "x" });
	symlinkSync(at("keep"), at("there"), "junction");
	const { done, not } = await hand.bin([at("a.txt"), at("web"), at("large"), at("there"), at("no")], "w");
	expect(done).toEqual([at("a.txt"), at("web"), at("there")]);
	expect(not.map(({ why }) => why)).toEqual(["The recycle bin can't keep it, and Arbor deletes nothing for good: it is too large.", "It isn't there any more."]);
	expect(readdirSync(top).sort()).toEqual(["keep", "large"]);
	expect(text("keep/x.txt")).toBe("x");
	const kept = onWindows ? readdirSync(bin).filter((name) => name.startsWith("$R")) : readdirSync(process.platform === "darwin" ? bin : join(bin, "files"));
	expect(kept.length).toBe(3);
});

test("what is never changed", async () => {
	const data = join(dirname(top), "data");
	mkdirSync(join(data, "tasks", "one"), { recursive: true });
	writeFileSync(join(data, "settings.json"), "{}");
	// Only names: the bin of this test would take nothing of them, as each is refused before.
	const system = onWindows ? process.env.SystemRoot as string : "/usr";
	for (const path of [parse(top).root, homedir(), dirname(homedir()), join(homedir(), "Documents"), system, join(system, "made-up"), data, dirname(data), join(data, "settings.json"), join(data, "tasks")]) {
		expect(await why(hand.rename(path, "made-up")), path).toContain("Arbor leaves ");
	}
	for (const folder of [data, system]) expect(await why(hand.make(folder, "made-up", true)), folder).toContain("Nothing is put into ");
	expect(await hand.make(join(data, "tasks"), "two", true)).toBe(join(data, "tasks", "two"));
	expect(await hand.rename(join(data, "tasks", "one"), "three")).toBe(join(data, "tasks", "three"));
});
