/** Files that were read under another name before. The user hears of them once; Arbor moves nothing by itself. */

import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { foldersOf, RULE_FILES, ruleText } from "./prompt";

/** The name before, and the place now. */
export const OLD_NAMES = [
	[".clinerules", "AGENTS.md"],
	[".clineignore", ".arborignore"],
	[".cline/skills", ".arbor/skills"],
] as const;
const [[RULES]] = OLD_NAMES;

const read = (path: string) => {
	try {
		return ruleText(readFileSync(path, "utf8")).replace(/\s+/g, " ");
	} catch {
		return "";
	}
};

/** The rules in such a file, or in a folder of them. */
function oldRules(path: string): string[] {
	if (!statSync(path, { throwIfNoEntry: false })?.isDirectory()) return [read(path)];
	const names = readdirSync(path, { recursive: true, encoding: "utf8" });
	return names.filter((name) => /\.(md|txt)$/i.test(name)).map((name) => read(join(path, name)));
}

/** Those from the repository's root down to this folder whose content isn't in the new place yet. */
export function oldFiles(folder: string): { path: string; now: string }[] {
	const folders = foldersOf(folder);
	const rules = folders.flatMap((above) => RULE_FILES.map((name) => read(join(above, name))));
	const isMoved = (above: string, old: string, now: string) =>
		old === RULES
			? oldRules(join(above, old)).every((text) => rules.some((rule) => rule.includes(text)))
			: existsSync(join(above, now));
	return folders.flatMap((above) =>
		OLD_NAMES.filter(([old, now]) => existsSync(join(above, old)) && !isMoved(above, old, now))
			.map(([old, now]) => ({ path: join(above, old), now })),
	);
}

export const oldFilesNote = (files: { path: string; now: string }[]) =>
	`Arbor no longer reads these. If they should go on to count, move what is in them:\n${files.map(({ path, now }) => `- ${path} → ${now}`).join("\n")}`;
