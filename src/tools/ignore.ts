/** The rules of `.gitignore` files. */

import { existsSync, readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { entryAt, slashes, spelled } from "./files";

interface Rule {
	keeps: boolean; // `!name`
	folders: boolean; // `name/`
	whole: boolean; // It says where in the folder, so it is compared with the whole path from there.
	fits: RegExp;
}

/** The rules of one folder's files. Names without a wildcard and `*.end` are looked up, as nearly all are that. */
export interface Rules { folder: string; names: Map<string, number>; ends: Map<string, number>; list: Rule[]; others: number[] }

/** A pattern of `.gitignore` or of the tool `glob` as a regular expression over a path with "/". */
export function globPattern(pattern: string): string {
	let out = "";
	for (let at = 0; at < pattern.length; at++) {
		const sign = pattern[at];
		if (sign === "*" && pattern[at + 1] === "*") {
			while (pattern[at + 1] === "*") at++;
			const begins = at < 2 || pattern[at - 2] === "/";
			if (begins && pattern[at + 1] === "/") {
				at++;
				out += "(?:[^/]+/)*";
			} else out += ".*";
		} else if (sign === "*") out += "[^/]*";
		else if (sign === "?") out += "[^/]";
		else if (sign === "[") {
			const end = pattern.indexOf("]", at + 2);
			if (end < 0) out += "\\[";
			else {
				out += `[${pattern.slice(at + 1, end).replace(/^!/, "^").replace(/[\\[]/g, "\\$&")}]`;
				at = end;
			}
		} else if (sign === "\\" && at + 1 < pattern.length) out += escaped(pattern[++at]);
		else out += escaped(sign);
	}
	return out;
}

const escaped = (sign: string) => sign.replace(/[$()*+.?[\\\]^{|}/-]/g, "\\$&");

export function rulesOf(folder: string, text: string): Rules {
	const rules: Rules = { folder, names: new Map(), ends: new Map(), list: [], others: [] };
	for (const raw of text.split(/\r?\n/)) {
		let line = raw.trimEnd().replace(/^\uFEFF/, "");
		if (line.endsWith("\\") && line.length < raw.length) line += " ";
		if (!line || line.startsWith("#")) continue;
		const keeps = line.startsWith("!");
		if (keeps) line = line.slice(1);
		const folders = line.endsWith("/");
		if (folders) line = line.slice(0, -1);
		const whole = line.includes("/");
		const at = rules.list.length;
		try {
			rules.list.push({ keeps, folders, whole,
				fits: new RegExp(`^${globPattern(line.replace(/^\//, ""))}$`, process.platform === "linux" ? "" : "i") });
		} catch {
			continue; // Git takes such a line for one that fits nothing, too.
		}
		if (!whole && !/[*?[\\]/.test(line)) rules.names.set(spelled(line), at);
		else if (!whole && /^\*\.[\w-]+$/.test(line)) rules.ends.set(spelled(line.slice(1)), at);
		else rules.others.push(at);
	}
	return rules;
}

/** True: left out. False: kept by a `!`. Undefined: these rules say nothing of it. `path` is from the rules' folder on. */
function answer(rules: Rules, path: string, name: string, isFolder: boolean): boolean | undefined {
	const dot = name.lastIndexOf(".");
	const small = spelled(name);
	const found = [rules.names.get(small) ?? -1, (dot < 0 ? undefined : rules.ends.get(small.slice(dot))) ?? -1].filter(
		(at) => at >= 0 && (isFolder || !rules.list[at].folders),
	);
	let last = Math.max(-1, ...found);
	for (let n = rules.others.length - 1; n >= 0 && rules.others[n] > last; n--) {
		const { folders, whole, fits } = rules.list[rules.others[n]];
		if ((isFolder || !folders) && fits.test(whole ? path : name)) last = rules.others[n];
	}
	return last < 0 ? undefined : !rules.list[last].keeps;
}

/** Whether an entry is left out by the rules of its folder and those above it, the nearest last. */
export function isLeftOut(all: Rules[], path: string, name: string, isFolder: boolean): boolean {
	for (let at = all.length - 1; at >= 0; at--) {
		const said = answer(all[at], path.slice(all[at].folder.length + 1), name, isFolder);
		if (said !== undefined) return said;
	}
	return false;
}

/** The folder and those above it, up to the one with the repository; without one, only the folder itself. The highest first. */
export function projectFolders(folder: string): string[] {
	const folders: string[] = [];
	for (let at = folder; ; at = dirname(at)) {
		folders.unshift(at);
		if (existsSync(join(at, ".git"))) return folders;
		if (dirname(at) === at) return [folder];
	}
}

export function rulesIn(folder: string): Rules | null {
	const file = join(folder, ".gitignore");
	const text = entryAt(file)?.isFile() ? readFileSync(file, "utf8") : ""; // Git doesn't follow a link here either.
	return text.trim() ? rulesOf(slashes(folder).replace(/\/$/, ""), text) : null;
}
