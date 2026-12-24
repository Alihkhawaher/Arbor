/** All files of a folder but those that `.gitignore` leaves out. */

import { existsSync } from "node:fs";
import { readdir, stat } from "node:fs/promises";
import { basename, dirname, join } from "node:path";
import { isInside, realPath, slashes, upFrom } from "./files";
import { globPattern, isLeftOut, projectFolders, rulesIn, type Rules } from "./ignore";

const NEVER = new Set([".git", ".hg", ".svn", "node_modules"]);

/** Paths with "/", in no order. Folders end in "/" and are given only when asked for. `session`: the folder of who asks. */
export async function walk(folder: string, session: string, signal: AbortSignal, folders = false): Promise<string[]> {
	const above = existsSync(join(folder, ".git")) ? [] : projectFolders(folder).filter((path) => path !== folder);
	const rules = above.map(rulesIn).filter((one) => one !== null);
	// Who asks for a folder that is left out, such as one of a package, means it.
	const isMeant = upFrom(folder).some((path) => NEVER.has(basename(path))
		|| (path !== dirname(path) && isLeftOut(rules, slashes(path), basename(path), true)));
	// A link may lead to where a question would be asked.
	const own = [folder, session].map((one) => realPath(one));
	const isOwn = (path: string) => own.some((one) => isInside(one, realPath(path, one)));
	const found: string[] = [];
	const go = async (at: string, rules: Rules[]): Promise<void> => {
		const entries = await readdir(at, { withFileTypes: true }).catch(() => []); // Closed to us, or gone meanwhile.
		if (signal.aborted) throw new Error("The user stopped this call.");
		const here = entries.some(({ name }) => name === ".gitignore") ? [...rules, rulesIn(at)].filter((one) => one !== null) : rules;
		const inner: Promise<void>[] = [];
		for (const entry of entries) {
			const path = `${at}/${entry.name}`;
			const isFolder = entry.isDirectory();
			if (!isMeant && ((isFolder && NEVER.has(entry.name)) || isLeftOut(here, path, entry.name, isFolder))) continue;
			if (isFolder) {
				if (folders) found.push(`${path}/`);
				inner.push(go(path, here));
			} else if (entry.isFile()) found.push(path);
			else if (entry.isSymbolicLink() && isOwn(path)) inner.push(stat(path).then((there) => void (there.isFile() && found.push(path)), () => {}));
		}
		await Promise.all(inner);
	};
	await go(slashes(folder).replace(/\/$/, ""), rules);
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
