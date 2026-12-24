import { homedir } from "node:os";
import { afterEach, beforeEach, expect, test } from "bun:test";
import type { Program } from "../api";
import { isStrange } from "./strange";

let asked = 0;
const program = {
	backend: {
		sessions: async () => (asked++, [{ id: "a", folder: "//nas/work/hats" }, { id: "b", folder: "//nas/other" }]),
		projects: async () => (asked++, [{ folder: "//nas/projects/one" }, { folder: "/" }]),
	},
} as unknown as Program;
const strange = (path: string, session: string | null = null, open: string[] = []) => isStrange(path, program, session, open);

const system = process.platform;
const on = (platform: string) => Object.defineProperty(process, "platform", { value: platform });
beforeEach(() => void on("win32"));
afterEach(() => void on(system));

test("only Windows has such names: elsewhere two slashes at the front lead to a file of this computer", async () => {
	asked = 0;
	for (const platform of ["linux", "darwin"]) {
		on(platform);
		for (const path of ["//tmp/x.png", "//host/share/a.png", "\\\\host\\a.png"]) expect([platform, path, await strange(path)]).toEqual([platform, path, false]);
	}
	expect(asked).toBe(0);
});

test("the folder of any session opens from the list of all sessions, but nothing in it", async () => {
	for (const session of [null, "a"]) expect(await strange("//nas/other", session)).toBe(false);
	expect(await strange("//nas/other/")).toBe(false);
	for (const path of ["//nas/other/a.png", "//nas", "//nas/others"]) expect([path, await strange(path)]).toEqual([path, true]);
});

test("every way to write another computer's path is known, and one of this computer costs no question", async () => {
	for (const path of [
		"\\\\host\\share\\a.png", "//host/share/a.png", "\\/host/share/a.png", "/\\host\\share\\a.png", "file://host/share/a.png", "FILE:////host/a.png",
		"\\\\?\\UNC\\host\\share\\a.png", "\\\\.\\UNC\\host\\share\\a.png", "\\??\\UNC\\host\\share\\a.png", " //host/share/a.png",
	]) expect([path, await strange(path, "a", ["/", "C:\\", process.cwd()])]).toEqual([path, true]);
	asked = 0;
	for (const path of ["C:\\work\\a.png", "/work/a.png", "a.png", "src//a.png", `${homedir()}/a.png`]) expect([path, await strange(path)]).toEqual([path, false]);
	expect(asked).toBe(0);
});

test("the user's own folders on another computer aren't strange, and nothing beside them is let in", async () => {
	expect(await strange("//nas/work/hats/a.png", "a")).toBe(false);
	expect(await strange("//nas/projects/one/deep/a.png")).toBe(false);
	expect(await strange("//nas/open/a.png", null, ["//nas/open"])).toBe(false);
	for (const path of ["//nas/work/hats-2/a.png", "//nas/work/hats/../a.png", "//nas/other/a.png", "//evil/work/hats/a.png", "//nas/work"]) {
		expect([path, await strange(path, "a")]).toEqual([path, true]);
	}
	const lost = { backend: { ...program.backend, projects: async () => Promise.reject(new Error("projects.json is broken")) } };
	expect(await isStrange("//nas/work/hats/a.png", lost, "a", [])).toBe(false);
	expect(await isStrange("//nas/projects/one/a.png", lost, "a", [])).toBe(true);
	if (system === "win32") {
		expect(await strange("\\\\NAS\\Work\\Hats\\a.png", "a")).toBe(false);
		expect(await strange("\\\\?\\UNC\\nas\\work\\hats\\..\\..\\..\\evil\\share\\a.png", "a")).toBe(true);
	}
});
