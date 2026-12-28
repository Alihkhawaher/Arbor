/** The repository in a folder that Arbor made for one session: by it a restore can take back what commands did there. */

import { existsSync, readdirSync, rmdirSync, rmSync } from "node:fs";
import { join } from "node:path";
import { entryAt, isFar } from "./files";
import { ask, git } from "./git";

/** In its settings, so that no repository of the user's is taken for one of these. */
const MARK = "arbor.made";

export async function beginIn(folder: string): Promise<void> {
	if (isFar(folder) || await ask(folder, "rev-parse", "--git-dir") !== null) return; // The user keeps all of them in one.
	// Without a template: that may bring hooks.
	const made = await git(folder, ["init", "-q", "--template="]).catch(() => null);
	if (made?.ok) await git(folder, ["config", "--local", MARK, "true"]);
}

/** Takes the folder away when nothing is in it but such a repository as `beginIn` left it. */
export async function clearIn(folder: string): Promise<void> {
	if (isFar(folder) || !entryAt(folder)?.isDirectory()) return;
	const own = join(folder, ".git");
	const isEmpty = () => readdirSync(folder).every((name) => name === ".git");
	if (!isEmpty()) return;
	if (existsSync(own)) {
		if (!entryAt(own)?.isDirectory() || !(await isUntouched(folder, own)) || !isEmpty()) return;
		rmSync(own, { recursive: true });
	}
	rmdirSync(folder); // Fails when something has come into it.
}

async function isUntouched(folder: string, own: string): Promise<boolean> {
	const files = readdirSync(own, { recursive: true, withFileTypes: true }).filter((one) => !one.isDirectory()).map(({ name }) => name);
	// A look by git alone may leave an index with nothing in it.
	if (files.some((name) => !["HEAD", "config", "index"].includes(name))) return false;
	const [settings, listed] = await Promise.all([ask(folder, "config", "--local", "--name-only", "--list"), ask(folder, "ls-files")]);
	const keys = settings?.split("\n").filter(Boolean) ?? [];
	return listed === "" && keys.includes(MARK) && keys.every((key) => key === MARK || /^(?:core|extensions)\./.test(key));
}
