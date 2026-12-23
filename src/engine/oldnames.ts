/** Files that were read under another name before. The user hears of each once; Arbor moves nothing by itself. */

import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { foldersOf, RULE_FILES, ruleText } from "./prompt";

const RULES = ".clinerules";
const SKILLS = "skills";
/** The name before, and what to do about it. */
export const OLD_NAMES = [
	[RULES, "Put its rules into AGENTS.md."],
	[
		".clineignore",
		"Arbor no longer keeps the files it names from the agent. Searches leave out what .gitignore names, but the agent can read such a file.",
	],
	[`.cline/${SKILLS}`, `Move it to .arbor/${SKILLS}.`],
] as const;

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

/** Those from the repository's root down to this folder, but for what is in its new place already. */
export function oldFiles(folder: string): { path: string; what: string }[] {
	const folders = foldersOf(folder);
	const rules = folders.flatMap((above) => RULE_FILES.map((name) => read(join(above, name))));
	const isMoved = (above: string, old: string) => {
		if (old === RULES) return oldRules(join(above, old)).every((text) => rules.some((rule) => rule.includes(text)));
		return old.endsWith(SKILLS) && existsSync(join(above, ".arbor", SKILLS));
	};
	return folders.flatMap((above) =>
		OLD_NAMES.filter(([old]) => existsSync(join(above, old)) && !isMoved(above, old))
			.map(([old, what]) => ({ path: join(above, old), what })),
	);
}

export const oldFilesNote = (files: { path: string; what: string }[]) =>
	`Arbor no longer reads these:\n${files.map(({ path, what }) => `- ${path}: ${what}`).join("\n")}`;
