/** What the old Arbor had in folders for every project: rules, which are one text here, and workflows and hooks, which stay. */

import { existsSync } from "node:fs";
import { readdir, readFile, stat } from "node:fs/promises";
import { homedir } from "node:os";
import { join, resolve } from "node:path";
import type { Rest } from "./move";
import { Broken, entries, ifThere, readJson } from "./moving";
import { object } from "./old";

/** `documents`: where a folder `Cline` may be; `old`: the one above the old Arbor's `data`. `from`: the folders that had some. */
export async function oldRules(documents: string[], old: string): Promise<{ rules: string[]; from: string[]; left: Rest[] }> {
	const left: Rest[] = [];
	const state = await readJson(join(old, "data", "globalState.json")).catch((error) => {
		if (!(error instanceof Broken)) throw error;
		left.push({ what: "which of your rules were off", why: `${error.message} Only those that say so themselves are off.` });
	});
	const switches = Object.entries(object(object(state).globalClineRulesToggles));
	const off = new Set(switches.filter(([, on]) => on === false).map(([file]) => plain(file)));

	/** From the text to it with its name: the same one in two folders comes once. */
	const rules = new Map<string, string>();
	const from: string[] = [];
	for (const folder of places(documents, old, "rules")) {
		for (const name of await filesIn(folder)) {
			if (!/\.(md|markdown|txt)$/i.test(name)) continue;
			const file = join(folder, name);
			const { head, words } = parts(await readFile(file, "utf8"));
			const title = name.replace(/\.\w+$/, "");
			if (!words) continue;
			if (off.has(plain(file)) || /^disabled:\s*["']?true\b/im.test(head)) {
				left.push({ what: `the rule "${title}"`, why: `It was off. It is still in ${file}.` });
			} else if (/^(paths|globs?):/im.test(head)) {
				const why = `It was only for certain files, and your rules here are for all of them. It is still in ${file}.`;
				left.push({ what: `the rule "${title}"`, why });
			} else if (!rules.has(words)) {
				rules.set(words, `# ${title}\n\n${words}`);
				if (!from.includes(folder)) from.push(folder);
			}
		}
	}
	const shared = join(homedir(), ".agents", "AGENTS.md");
	if ((await ifThere(readFile(shared, "utf8"), "")).trim()) {
		const why = `Other programs read ${shared} too. Put what Arbor should know into your rules.`;
		left.push({ what: "the rules in .agents", why });
	}
	return { rules: [...rules.values()], from, left };
}

const INSTEAD = {
	workflows: "In Arbor a skill does the same now.", hooks: "Arbor has hooks of another form now: see the guide on hooks.",
};

export async function goneFolders(documents: string[], old: string): Promise<Rest[]> {
	const left: Rest[] = [];
	for (const kind of ["workflows", "hooks"] as const) {
		for (const folder of places(documents, old, kind)) {
			const names = await filesIn(folder);
			if (!names.length) continue;
			left.push({ what: `the ${kind}`, why: `${INSTEAD[kind]} The old ones are in ${folder}: ${names.join(", ")}.` });
		}
	}
	return left;
}

/** Each folder once. */
function places(documents: string[], old: string, kind: string): string[] {
	const all = [join(old, kind), ...documents.map((folder) => join(folder, "Cline", kind[0].toUpperCase() + kind.slice(1)))];
	return [...new Map(all.map((folder) => [plain(folder), folder])).values()];
}

/** The names of the files in a folder, in their order, not of those in folders below. A link to a file is one. */
async function filesIn(folder: string): Promise<string[]> {
	const names: string[] = [];
	for (const { name } of await entries(folder)) {
		if ((await ifThere(stat(join(folder, name)), null))?.isFile()) names.push(name);
	}
	return names.sort();
}

/** The old tasks, also in folders below. This Arbor's own templates stand in folders of the same place, with a guide and no head. */
export async function oldTasks(old: string): Promise<Rest[]> {
	const folder = join(old, "tasks");
	const names: string[] = [];
	for (const name of (await ifThere(readdir(folder, { recursive: true }), [])).map((name) => name.replaceAll("\\", "/")).sort()) {
		if (!name.endsWith(".md") || existsSync(join(folder, name.split("/")[0], "GUIDE.md"))) continue;
		if (parts(await readFile(join(folder, name), "utf8").catch(() => "")).head) names.push(name);
	}
	if (!names.length) return [];
	return [{ what: "the tasks", why: `This Arbor has no list of tasks. The old ones are in ${folder}: ${names.join(", ")}.` }];
}

/** What stands between two lines of `---` at the top says when a rule counts. */
export function parts(content: string): { head: string; words: string } {
	const [all = "", head = ""] = /^\uFEFF?---[ \t]*\r?\n(?:([\s\S]*?)\r?\n)?---[ \t]*(?:\r?\n|$)/.exec(content) ?? [];
	return { head, words: content.slice(all.length).replace(/^\uFEFF/, "").trim() };
}

/** A path as it can be compared. */
const plain = (path: string) => (process.platform === "win32" ? resolve(path).toLowerCase() : resolve(path));
