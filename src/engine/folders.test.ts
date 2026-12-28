import { afterEach, expect, test } from "bun:test";
import { existsSync, mkdirSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { basename, dirname, join } from "node:path";
import { OWN } from "../api";
import { tempFolder } from "../testing";
import { baseOf, makeFolder, nameOf } from "./folders";
import { end, fails, kit } from "./kit.test";

afterEach(end);

test("a folder has the first words of the message as its name, in any language, fit for Windows", () => {
	const names: [string, string][] = [
		["Fix the login page", "Fix the login page"],
		["\n\n  Fix\tthe   login page.  \nand then more", "Fix the login page"],
		["أصلح صفحة الدخول من فضلك", "أصلح صفحة الدخول من فضلك"],
		["What is <b> in src/a:b?", "What is b in src a b"],
		["CON", "Session CON"], ["nul.txt is odd", "Session nul.txt is odd"], ["console", "console"], ["com1", "Session com1"],
		["", "New session"], ["???\n...", "New session"], ["../../etc", "etc"], ["--help me", "help me"], ["~/notes", "notes"],
		["Costs $HOME and %PATH% `id`", "Costs HOME and PATH id"],
		["word ".repeat(40), "word word word word word word word word word word word word"],
		["x".repeat(200), "x".repeat(60)],
	];
	for (const [words, name] of names) expect(nameOf(words)).toBe(name);
	// No letter is cut in two.
	expect(nameOf("👩‍💻".repeat(50))).not.toMatch(/\p{Cs}/u);
	expect(baseOf("")).toBe(join(homedir(), "Arbor"));
	expect(baseOf(" ")).toBe(join(homedir(), "Arbor"));
});

test("one that is taken gets a number, and what is there stays as it is", () => {
	const base = join(tempFolder(), "new", "ones");
	mkdirSync(join(base, "Hats"), { recursive: true });
	writeFileSync(join(base, "Hats 2"), "a file");
	expect([makeFolder(base, "Hats"), makeFolder(base, "Hats"), makeFolder(base, "Caps")].map((path) => basename(path))).toEqual(["Hats 3", "Hats 4", "Caps"]);
	expect(readdirSync(base).toSorted()).toEqual(["Caps", "Hats", "Hats 2", "Hats 3", "Hats 4"]);
	const file = join(tempFolder(), "file");
	writeFileSync(file, "");
	expect(() => makeFolder(file, "Hats")).toThrow("Choose another folder for new sessions in the settings");
});

test("a new session without a project has a folder of its own, with git, which goes with it only when it is empty", async () => {
	const told: string[] = [];
	const base = join(tempFolder(), "mine");
	const it = await kit([{ text: "a" }, { text: "b" }], [], { checkpoints: {
		begin: async (folder) => void told.push(`begin ${basename(folder)}`),
		clear: async (folder) => (told.push(`clear ${basename(folder)}`), rmSync(folder, { recursive: true })),
	} });
	await it.backend.set(OWN.folder, base);
	expect(existsSync(base)).toBe(false);
	const one = await it.backend.create({ first: "Sell hats\nand caps" });
	expect(one).toMatchObject({ folder: join(base, "Sell hats"), project: null });
	const two = await it.backend.create({ first: "Sell hats", project: null });
	expect(basename(two.folder)).toBe("Sell hats 2");
	expect(told).toEqual(["begin Sell hats", "begin Sell hats 2"]);
	// A folder, a project or a parent is a place already.
	const project = await it.backend.saveProject({ id: "", name: "Shop", folder: it.folder });
	expect((await it.backend.create({ first: "x", project: project.id })).folder).toBe(it.folder);
	const child = await it.backend.create({ first: "x", parent: one.id });
	expect(child.folder).toBe(one.folder);
	const beside = await it.backend.create({ folder: two.folder });
	// Who else works there keeps it.
	await it.backend.remove(two.id);
	await it.backend.remove(beside.id);
	expect(existsSync(two.folder)).toBe(true);
	await it.backend.remove(one.id);
	expect(told.slice(2)).toEqual(["clear Sell hats"]);
	// One of a schedule, too.
	const from = { by: "schedule", id: "s1", name: "Morning" } as const;
	const made = await it.host.start({}, { text: "Count the hats", files: [] }, from);
	expect(made.folder).toBe(join(base, "Count the hats"));
	await it.rests(made.id);
	await fails(it.host.start({ model: { provider: "gone", model: "x" } }, { text: "Never", files: [] }, from), "is not set up any more");
	expect(readdirSync(dirname(made.folder))).not.toContain("Never");
});

test("a session begins also where its folder can get no git, and none is left behind when it can't begin", async () => {
	const base = tempFolder();
	const cleared: string[] = [];
	const it = await kit([], [], { checkpoints: { begin: () => Promise.reject(new Error("No git")), clear: async (folder) => void cleared.push(folder) } });
	await it.backend.set(OWN.folder, base);
	expect(existsSync((await it.backend.create({ first: "Hats" })).folder)).toBe(true);
	const late = await kit([], [], { checkpoints: { begin: async () => void (late.engine.close()), clear: async (folder) => void cleared.push(basename(folder)) } });
	await late.backend.set(OWN.folder, base);
	await fails(late.backend.create({ first: "Late" }), "Arbor is closing.");
	expect(cleared).toEqual(["Late"]);
});
