/** Files that were read under another name before. The user hears of them once; Arbor renames nothing by itself. */

import { existsSync } from "node:fs";
import { join } from "node:path";
import { foldersOf } from "./prompt";

/** The name before, and the one now. */
export const OLD_NAMES = [
	[".clinerules", ".arborrules"],
	[".clineignore", ".arborignore"],
	[".cline/skills", ".arbor/skills"],
] as const;

/** Those from the repository's root down to this folder that have nothing under the new name beside them. */
export function oldFiles(folder: string): { path: string; name: string }[] {
	return foldersOf(folder).flatMap((above) =>
		OLD_NAMES.filter(([old, name]) => existsSync(join(above, old)) && !existsSync(join(above, name)))
			.map(([old, name]) => ({ path: join(above, old), name })),
	);
}

export const oldFilesNote = (files: { path: string; name: string }[]) =>
	`Arbor no longer reads these. Rename them, if they should go on to count:\n${files.map(({ path, name }) => `- ${path} → ${name}`).join("\n")}`;
