import { expect, test } from "bun:test";
import { execFileSync } from "node:child_process";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { tempFolder } from "../testing";
import { Skills } from "./ask";
import { Changes } from "./changes";
import { OwnCheckpoints } from "./checkpoints";
import { OwnPrivacy } from "./privacy";
import { OwnWorkspace } from "./workspace";

test("a session without a folder yet gets nothing of the folder that Arbor runs in", async () => {
	const [here, shared] = [tempFolder(), tempFolder()];
	const skill = (folder: string, name: string) => {
		mkdirSync(join(folder, name), { recursive: true });
		writeFileSync(join(folder, name, "SKILL.md"), `---\nname: ${name}\ndescription: About ${name}\n---\nText`);
	};
	skill(join(here, ".arbor/skills"), "coats");
	skill(shared, "hats");
	writeFileSync(join(here, "a.txt"), "a");
	execFileSync("git", ["init", "-q"], { cwd: here, windowsHide: true });
	const store = tempFolder();
	const workspace = new OwnWorkspace(new OwnCheckpoints(store, new Changes(store)), new Skills([shared]));
	const privacy = new OwnPrivacy(tempFolder());
	const names = async (folder: string) => (await workspace.skills(folder)).map(({ name }) => name);
	const whole = join(here, "a.txt");
	const was = process.cwd();
	process.chdir(here);
	try {
		expect(await names("")).toEqual(["hats"]);
		expect(await names(here)).toEqual(["hats", "coats"]);
		expect([await workspace.find("", "a", 9), await workspace.find(here, "a.txt", 1)]).toEqual([[], ["a.txt"]]);
		expect(await workspace.exist("", ["a.txt", "./a.txt", whole])).toEqual([null, null, whole]);
		await expect(privacy.look("")).rejects.toThrow("No folder");
		await expect(privacy.takeOut("", [], false)).rejects.toThrow("No folder");
	} finally {
		process.chdir(was);
	}
});
