import { expect, test } from "bun:test";
import { isLeftOut, rulesOf } from "./ignore";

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
