// Fork: skills that ship with the app are searched first, so a skill found later with the same name (the user's) wins.
import { afterEach, describe, expect, it } from "vitest";
import {
	resolveSkillsConfigSearchPaths,
	setBundledSkillsDirectories,
} from "./paths";

describe("bundled skills", () => {
	afterEach(() => setBundledSkillsDirectories([]));

	it("adds nothing until the app names its folder", () => {
		const paths = resolveSkillsConfigSearchPaths("/made-up/workspace");
		expect(paths.some((p) => p.includes("made-up-app"))).toBe(false);
	});

	it("puts the app's folder first, before the workspace and the user's folders", () => {
		setBundledSkillsDirectories(["/made-up-app/skills"]);
		const paths = resolveSkillsConfigSearchPaths("/made-up/workspace");
		expect(paths[0]).toBe("/made-up-app/skills");
		expect(paths.length).toBeGreaterThan(1);
		expect(paths.slice(1).some((p) => p.includes("made-up-app"))).toBe(false);
	});
});
