import { afterEach, expect, test } from "bun:test";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { tempFolder } from "../testing";
import { end, kit } from "./kit.test";
import { OLD_NAMES, oldFiles } from "./oldnames";
import { readRules } from "./prompt";

afterEach(end);

const [rules, ignore, skills] = OLD_NAMES;
const put = (path: string, text: string) => {
	mkdirSync(dirname(path), { recursive: true });
	writeFileSync(path, text);
};

test("a project's rules are in AGENTS.md and CLAUDE.md, from the repository's root down", () => {
	const root = tempFolder();
	const inner = join(root, "inner");
	mkdirSync(join(root, ".git"));
	put(join(root, "CLAUDE.md"), "Rule of the root.");
	put(join(inner, "AGENTS.md"), "---\nfor: others\n---\nRule a.");
	put(join(inner, "CLAUDE.md"), "Rule b.");
	put(join(inner, rules[0]), "Old rule.");
	const text = readRules("", inner);
	const places = ["Rule of the root.", "Rule a.", "Rule b."].map((rule) => text.indexOf(rule));
	expect(places.every((place, n) => place > (places[n - 1] ?? 0))).toBe(true);
	expect(text).not.toContain("for: others");
	expect(text).not.toContain("Old rule.");
});

test("old rules are told of as long as one of them isn't in AGENTS.md or CLAUDE.md", () => {
	const root = tempFolder();
	const inner = join(root, "inner");
	mkdirSync(join(root, ".git"));
	const old = join(inner, rules[0]);
	const told = () => oldFiles(inner).map(({ path }) => path);
	put(join(old, "a.md"), "---\npaths: x\n---\n# One\r\n\r\nBe kind.\r\n");
	put(join(old, "more", "b.txt"), "Be quick.");
	put(join(old, "c.png"), "No rule.");
	expect(told()).toEqual([old]);
	put(join(inner, "AGENTS.md"), "# All\n\n# One\n\nBe kind.\n\nMore.");
	expect(told()).toEqual([old]);
	put(join(root, "CLAUDE.md"), "Be quick.\n");
	expect(told()).toEqual([]);
	put(join(root, rules[0]), "Be brief.");
	expect(told()).toEqual([join(root, rules[0])]);
	put(join(root, "CLAUDE.md"), "Be quick. Be brief.");
	expect(told()).toEqual([]);
});

test("files with an old name are told of once in each project, also after a restart, and stay as they are", async () => {
	const turns = Array(8).fill({ text: "Yes." });
	const it = await kit(turns);
	const folder = tempFolder();
	const inner = join(folder, "inner");
	mkdirSync(join(folder, ".git"));
	put(join(folder, rules[0]), "Be kind.");
	put(join(folder, "AGENTS.md"), "Be quick.");
	put(join(folder, ignore[0]), "secret");
	put(join(folder, skills[0], "two", "SKILL.md"), "Another");
	put(join(folder, ".arbor/skills/two/SKILL.md"), "Another"); // In its new place already.
	put(join(inner, skills[0], "one", "SKILL.md"), "A skill");
	const notes = async (one: typeof it, where: string) => {
		const id = await one.start("Go", { folder: where });
		await one.rests(id);
		await one.backend.send(id, { text: "Again", files: [] });
		await one.rests(id);
		return (await one.rows(id)).filter((row) => row.startsWith("note"));
	};
	const [note, ...others] = await notes(it, inner);
	expect(others).toEqual([]);
	expect(note.split("\n").slice(1)).toEqual([
		`- ${join(folder, rules[0])}: Put its rules into AGENTS.md.`,
		`- ${join(folder, ignore[0])}: Arbor no longer keeps the files it names from the agent. Searches leave out what .gitignore names, but the agent can read such a file.`,
		`- ${join(inner, skills[0])}: Move it to .arbor/skills.`,
	]);
	expect(await notes(it, folder)).toEqual([]);
	await it.engine.close();
	const again = await kit(turns, [], { data: it.data });
	expect(await notes(again, inner)).toEqual([]);
	const other = tempFolder();
	put(join(other, ignore[0]), "x");
	expect(await notes(again, other)).toHaveLength(1);
	expect(readFileSync(join(folder, rules[0]), "utf8")).toBe("Be kind.");
});
