/** What the old Arbor had in folders for every project: rules, which are one text here, and workflows and hooks, which are gone. */

import { readFile } from "node:fs/promises";
import { homedir } from "node:os";
import { basename, join } from "node:path";
import type { Rest } from "./move";
import { Broken, entries, ifThere, readJson } from "./moving";
import { object } from "./old";

/** `documents`: the user's folder of documents; `data`: Arbor's folder. */
export async function oldRules(documents: string, data: string): Promise<{ rules: string[]; left: Rest[] }> {
	const rules: string[] = [];
	const left: Rest[] = [];
	const state = await readJson(join(data, "data", "globalState.json")).catch((error) => {
		if (!(error instanceof Broken)) throw error;
		left.push({ what: "which of your rules were off", why: `${error.message} All of them are on now.` });
	});
	const switches = Object.entries(object(object(state).globalClineRulesToggles));
	const off = new Set(switches.filter(([, on]) => on === false).map(([file]) => plain(file)));

	for (const file of [...(await filesIn(join(documents, "Cline", "Rules"))), ...(await filesIn(join(data, "rules")))]) {
		if (!/\.(md|txt)$/i.test(file)) continue;
		const name = basename(file).replace(/\.\w+$/, "");
		const words = (await readFile(file, "utf8")).trim();
		if (off.has(plain(file))) left.push({ what: `the rule "${name}"`, why: `It was off. It is still in ${file}.` });
		else if (words) rules.push(`# ${name}\n\n${words}`);
	}
	const shared = join(homedir(), ".agents", "AGENTS.md");
	if ((await ifThere(readFile(shared, "utf8"), "")).trim()) {
		const why = `Other programs read ${shared} too. Put what Arbor should know into your rules.`;
		left.push({ what: "the rules in .agents", why });
	}
	return { rules, left };
}

export async function goneFolders(documents: string, data: string): Promise<Rest[]> {
	const left: Rest[] = [];
	for (const kind of ["workflows", "hooks"]) {
		for (const folder of [join(documents, "Cline", kind[0].toUpperCase() + kind.slice(1)), join(data, kind)]) {
			const names = (await filesIn(folder)).map((file) => basename(file));
			if (!names.length) continue;
			left.push({ what: `the ${kind}`, why: `This Arbor has none. They are in ${folder}: ${names.join(", ")}.` });
		}
	}
	return left;
}

/** Also those in folders below, in the order of their names. */
async function filesIn(folder: string): Promise<string[]> {
	const found: string[] = [];
	for (const entry of (await entries(folder)).sort((a, b) => (a.name < b.name ? -1 : 1))) {
		const path = join(folder, entry.name);
		found.push(...(entry.isDirectory() ? await filesIn(path) : [path]));
	}
	return found;
}

/** A path as it can be compared. */
const plain = (path: string) => (process.platform === "win32" ? path.replaceAll("\\", "/").toLowerCase() : path);
