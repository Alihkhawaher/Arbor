import { afterEach, expect, test } from "bun:test";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { tempFolder } from "../testing";
import { end, kit } from "./kit.test";
import { OLD_NAMES } from "./oldnames";
import { readRules } from "./prompt";

afterEach(end);

const [rules, ignore, skills] = OLD_NAMES;
const put = (path: string, text: string) => {
	mkdirSync(dirname(path), { recursive: true });
	writeFileSync(path, text);
};

test("a project's rules are a file or a folder; what has the old name is no longer read", () => {
	const root = tempFolder();
	const inner = join(root, "inner");
	mkdirSync(join(root, ".git"));
	put(join(root, ".arborrules"), "Rule of the file.");
	put(join(inner, ".arborrules", "a.md"), "Rule a.");
	put(join(inner, ".arborrules", "b.txt"), "Rule b.");
	put(join(inner, ".arborrules", "c.png"), "No rule.");
	put(join(inner, rules[0]), "Old rule.");
	const text = readRules("", inner);
	const places = ["Rule of the file.", "Rule a.", "Rule b."].map((rule) => text.indexOf(rule));
	expect(places.every((place, n) => place > (places[n - 1] ?? 0))).toBe(true);
	expect(text).not.toContain("No rule.");
	expect(text).not.toContain("Old rule.");
});

test("files with an old name are told of once in each project, also after a restart, and stay as they are", async () => {
	const turns = Array(8).fill({ text: "Yes." });
	const it = await kit(turns);
	const folder = tempFolder();
	const inner = join(folder, "inner");
	mkdirSync(join(folder, ".git"));
	put(join(folder, rules[0]), "Be kind.");
	put(join(folder, ignore[0]), "secret");
	put(join(folder, ignore[1]), "secret"); // This one has its new name already.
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
		`- ${join(folder, rules[0])} → .arborrules`,
		`- ${join(inner, skills[0])} → .arbor/skills`,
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
