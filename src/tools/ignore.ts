/** The rules of `.gitignore` files, and of `.arborignore`: what a project keeps from the agent. */

import { existsSync, readFileSync, statSync } from "node:fs";
import { dirname, join, relative } from "node:path";
import { isInside, realPath, slashes, spelled } from "./files";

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
		let line = raw.replace(/^\uFEFF/, "").replace(/(?<!\\)\s+$/, "");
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

/** The text of an ignore file, with those it takes in by `!include name`. */
function lines(file: string): string {
	const text = existsSync(file) ? readFileSync(file, "utf8") : "";
	return text.replace(/^!include[ \t]+(.+?)[ \t]*$/gm, (_, other: string) => {
		const path = join(dirname(file), other);
		return existsSync(path) ? readFileSync(path, "utf8") : "";
	});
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

export const rulesIn = (folder: string, names: string[]): Rules | null => {
	const text = names.map((name) => lines(join(folder, name))).join("\n");
	return text.trim() ? rulesOf(slashes(folder).replace(/\/$/, ""), text) : null;
};

/** `.clineignore` is what users have from before. */
export const KEPT_BY = [".arborignore", ".clineignore"];

export interface Kept {
	/** Whether the project keeps this path from the agent. */
	has(path: string): boolean;
	/** The rules, for a walk that begins in the project's folder. */
	rules: Rules[];
}

/** Read anew for each call, so that a change counts at once. */
export function keptIn(folder: string): Kept {
	const rules = projectFolders(folder).map((at) => rulesIn(at, KEPT_BY)).filter((one) => one !== null);
	const has = (path: string): boolean => {
		for (const { folder: top } of rules) {
			if (!isInside(top, path)) continue;
			const parts = slashes(relative(top, path)).split("/").filter(Boolean);
			for (let n = 1; n <= parts.length; n++) {
				const at = `${top}/${parts.slice(0, n).join("/")}`;
				const isFolder = n < parts.length || isFolderAt(at);
				if (isLeftOut(rules.filter((one) => isInside(one.folder, at)), at, parts[n - 1], isFolder)) return true;
			}
		}
		return false;
	};
	return { rules, has: (path) => rules.length > 0 && (has(path) || has(realPath(path))) };
}

const isFolderAt = (path: string) => statSync(path, { throwIfNoEntry: false })?.isDirectory() === true;
