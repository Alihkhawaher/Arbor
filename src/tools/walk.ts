/** All files of a folder but those that `.gitignore` leaves out or the project keeps from the agent. */

import { existsSync } from "node:fs";
import { readdir, stat } from "node:fs/promises";
import { basename, dirname, join } from "node:path";
import { isInside, realPath, slashes, upFrom } from "./files";
import { globPattern, isLeftOut, keptIn, KEPT_BY, projectFolders, rulesIn, type Rules } from "./ignore";

const BY_GIT = [".gitignore"];
const NEVER = new Set([".git", ".hg", ".svn", "node_modules"]);

const rulesOfAll = (folders: string[], names: string[]) =>
	folders.map((folder) => rulesIn(folder, names)).filter((rules) => rules !== null);

/** Paths with "/", in no order. Folders end in "/" and are given only when asked for. `session`: the folder of who asks. */
export async function walk(folder: string, session: string, signal: AbortSignal, folders = false): Promise<string[]> {
	const above = existsSync(join(folder, ".git")) ? [] : projectFolders(folder).filter((path) => path !== folder);
	// What the session's project keeps holds for a repository within it, too.
	const [top] = projectFolders(session);
	const kept = rulesOfAll(upFrom(folder).slice(1).reverse().filter((path) => isInside(top, path) || above.includes(path)), KEPT_BY);
	const byGit = rulesOfAll(above, BY_GIT);
	// Who asks for a folder that is left out, such as one of a package, means it.
	const isMeant = upFrom(folder).some((path) => NEVER.has(basename(path))
		|| (path !== dirname(path) && isLeftOut(byGit, slashes(path), basename(path), true)));
	// A link may lead to where a question would be asked, or to what is kept.
	const own = [folder, session].map(realPath);
	const held = keptIn(session);
	const isOwn = (path: string) => own.some((one) => isInside(one, realPath(path))) && !held.has(path);
	const found: string[] = [];
	const go = async (at: string, kept: Rules[], byGit: Rules[]): Promise<void> => {
		const entries = await readdir(at, { withFileTypes: true }).catch(() => []); // Closed to us, or gone meanwhile.
		if (signal.aborted) throw new Error("The user stopped this call.");
		const names = new Set(entries.filter(({ name }) => name.startsWith(".")).map(({ name }) => name));
		const withOwn = (files: string[], rules: Rules[]) =>
			(files.some((name) => names.has(name)) ? [...rules, rulesIn(at, files)].filter((one) => one !== null) : rules);
		const [keptHere, gitHere] = [withOwn(KEPT_BY, kept), withOwn(BY_GIT, byGit)];
		const inner: Promise<void>[] = [];
		for (const entry of entries) {
			const path = `${at}/${entry.name}`;
			const isFolder = entry.isDirectory();
			if (isLeftOut(keptHere, path, entry.name, isFolder)
				|| (!isMeant && ((isFolder && NEVER.has(entry.name)) || isLeftOut(gitHere, path, entry.name, isFolder)))) continue;
			if (isFolder) {
				if (folders) found.push(`${path}/`);
				inner.push(go(path, keptHere, gitHere));
			} else if (entry.isFile()) found.push(path);
			else if (entry.isSymbolicLink()) inner.push(stat(path)
				.then((there) => void (there.isFile() && isOwn(path) && found.push(path)), () => {}));
		}
		await Promise.all(inner);
	};
	await go(slashes(folder).replace(/\/$/, ""), kept, byGit);
	return found;
}

/** `a.{ts,tsx}` as `a.ts` and `a.tsx`. */
export function unfolded(pattern: string): string[] {
	const [all, before, inside, after] = /^([^{]*)\{([^{}]*,[^{}]*)\}(.*)$/s.exec(pattern) ?? [];
	return all === undefined ? [pattern] : inside.split(",").slice(0, 50)
		.flatMap((one) => unfolded(`${before}${one}${after}`)).slice(0, 500);
}

/** Whether a path from the folder on fits a pattern. One without a "/" is a name in any folder. */
export function fitting(pattern: string): (path: string) => boolean {
	const plain = slashes(pattern).replace(/^\.?\//, "").replace(/\/$/, "/**");
	const one = new RegExp(`^(?:${unfolded(plain).map(globPattern).join("|")})$`, "i");
	return plain.includes("/") ? (path) => one.test(path) : (path) => one.test(path.slice(path.lastIndexOf("/") + 1));
}
