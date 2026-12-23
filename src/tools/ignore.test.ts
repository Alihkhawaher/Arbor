import { expect, test } from "bun:test";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { tempFolder } from "../testing";
import { isLeftOut, keptIn, rulesOf } from "./ignore";

test("git's own rules", () => {
	const cases: [string, string, boolean][] = [
		["*.log", "a/b.log", true], ["*.log", "a/b.logs", false], ["/a.txt", "a.txt", true], ["/a.txt", "b/a.txt", false],
		["build/", "build/", true], ["build/", "build", false], ["build", "x/build/", true], ["a/b", "a/b", true],
			["a/b", "x/a/b", false],
		["**/deep", "x/y/deep", true], ["a/**", "a/x/y", true], ["a/**/z", "a/z", true], ["a/**/z", "a/b/c/z", true],
			["a?c", "abc", true],
		["[ab].txt", "b.txt", true], ["[!ab].txt", "b.txt", false], ["\\!a", "!a", true], ["\\#a", "#a", true], ["# a", "# a", false],
		["*.log\n!keep.log", "keep.log", false], ["!keep.log\n*.log", "keep.log", true], ["a b ", "a b", true],
			[".env*", ".env.local", true],
		["(x)+", "(x)+", true], ["*.tar.gz", "a.tar.gz", true],
	];
	for (const [rules, path, wanted] of cases) {
		const isFolder = path.endsWith("/");
		const whole = `/p/${path.replace(/\/$/, "")}`;
		expect(isLeftOut([rulesOf("/p", rules)], whole, whole.split("/").at(-1) as string, isFolder),
			`${rules} : ${path}`).toBe(wanted);
	}
	const nested = [rulesOf("/p", "*.txt"), rulesOf("/p/a", "!b.txt")];
	expect(isLeftOut(nested, "/p/a/b.txt", "b.txt", false)).toBe(false);
	expect(isLeftOut(nested.slice(0, 1), "/p/b.txt", "b.txt", false)).toBe(true);
});

test("what a project keeps from the agent", () => {
	const top = tempFolder();
	mkdirSync(join(top, ".git"));
	mkdirSync(join(top, "app", "private", "deep"), { recursive: true });
	writeFileSync(join(top, "more"), "secret.txt\n");
	writeFileSync(join(top, ".arborignore"), "!include more\n*.key\n");
	writeFileSync(join(top, "app", ".clineignore"), "private/\n");
	const kept = keptIn(join(top, "app"));
	const has = (path: string) => kept.has(join(top, path));
	expect(["app/private/deep/a.txt", "app/private", "app/a.key", "b.key", "secret.txt"]
		.map(has)).toEqual([true, true, true, true, true]);
	expect(["app/a.txt", "app", "private/a.txt"].map(has)).toEqual([false, false, false]);
	expect(keptIn(tempFolder()).has("a")).toBe(false);
});
