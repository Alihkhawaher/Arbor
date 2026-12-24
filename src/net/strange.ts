/** Paths that lead to another computer: Windows signs the user in there at the first look at one, so nobody may look unasked. */

import { homedir } from "node:os";
import { isAbsolute, relative } from "node:path";
import type { Program } from "../api";

/**
 * `\\server\share`, also with other slashes or as `\\?\UNC\…` and `file://server`. By its name alone: nothing is touched. Only Windows
 * has such names: elsewhere two slashes at the front are as good as one.
 */
const isFar = (path: string) => process.platform === "win32" && /^(?:[\\/]{2}|[\\/]\?\?[\\/]|file:)/i.test(path.trim());

function isInside(folder: string, path: string): boolean {
	const plain = (one: string) => (process.platform === "win32" ? one.toLowerCase() : one);
	const between = relative(plain(folder), plain(path));
	return !/^\.\.(?=$|[\\/])/.test(between) && !isAbsolute(between);
}

/**
 * Whether this path is on another computer and in none of the user's own folders there: what is open, their home, this session's
 * folder and those of the projects; and the folder of any session itself, but not what is in it. What happens by itself refuses such a path; what the user presses shows them where it leads first.
 */
export async function isStrange(path: string, { backend }: Pick<Program, "backend">, session: string | null, open: string[]): Promise<boolean> {
	if (!isFar(path)) return false;
	const own = (folder: string | undefined) => !!folder && isFar(folder) && isAbsolute(path) && isInside(folder, path);
	if ([homedir(), ...open].some(own)) return false;
	const sessions = await backend.sessions();
	if (sessions.some(({ id, folder }) => own(folder) && (id === session || isInside(path, folder)))) return false;
	// When their file is broken, none of them is known: then it is asked or refused, as for any other.
	return !(await backend.projects().catch(() => [])).some(({ folder }) => own(folder));
}
