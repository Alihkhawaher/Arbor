// .arborignore: the files a project keeps from the agent. Its lines are written as in a .gitignore, and
// "!include other-file" takes in the lines of another file. Cline's old name, .clineignore, still counts.
import { existsSync, readFileSync, realpathSync, statSync } from "node:fs";
import {
	basename,
	dirname,
	isAbsolute,
	join,
	relative,
	resolve,
} from "node:path";
import ignore, { type Ignore } from "ignore";

export const IGNORE_FILE_NAMES = [".arborignore", ".clineignore"] as const;

export interface IgnoreRules {
	/** The names of the ignore files found, for a message. */
	names: string;
	/** Whether the agent may not use this path. */
	keeps(path: string): boolean;
	/** Whether this path is one of the ignore files themselves, which only the user changes. */
	isIgnoreFile(path: string): boolean;
}

interface Layer {
	/** The folder's path as given and as it really is (a link, a short Windows name). */
	folders: string[];
	path: string;
	matcher: Ignore;
}

function realPath(path: string): string {
	try {
		return realpathSync.native(path);
	} catch {
		// Not there yet: its folder may still be a link into a kept folder.
		const parent = dirname(path);
		return parent === path ? path : join(realPath(parent), basename(path));
	}
}

function isFolder(path: string): boolean {
	return statSync(path, { throwIfNoEntry: false })?.isDirectory() === true;
}

function readLines(path: string): string {
	const folder = dirname(path);
	return readFileSync(path, "utf8")
		.split(/\r?\n/)
		.map((line) => {
			const included = line.trim().match(/^!include\s+(.+)$/)?.[1];
			if (!included) return line;
			const file = join(folder, included);
			return existsSync(file) ? readFileSync(file, "utf8") : "";
		})
		.join("\n");
}

/** The working folder and the folders above it, up to the one that holds the repository. */
function projectFolders(cwd: string): string[] {
	const folders: string[] = [];
	for (let folder = resolve(cwd); ; folder = dirname(folder)) {
		folders.push(folder);
		if (existsSync(join(folder, ".git"))) return folders;
		if (dirname(folder) === folder) return [resolve(cwd)];
	}
}

/** Reads the project's ignore files anew on each call, so a change counts at once. Undefined when it has none. */
export function loadIgnoreRules(cwd: string): IgnoreRules | undefined {
	const layers: Layer[] = [];
	const names = new Set<string>();
	for (const folder of projectFolders(cwd)) {
		for (const name of IGNORE_FILE_NAMES) {
			const path = join(folder, name);
			if (!existsSync(path)) continue;
			names.add(name);
			layers.push({
				folders: [...new Set([folder, realPath(folder)])],
				path: realPath(path),
				matcher: ignore().add(readLines(path)),
			});
		}
	}
	if (layers.length === 0) return undefined;

	const spellings = (path: string) => {
		const absolute = resolve(cwd, path);
		return [...new Set([absolute, realPath(absolute)])];
	};
	return {
		names: [...names].join(" and "),
		keeps(path) {
			for (const file of spellings(path)) {
				const slash = isFolder(file) ? "/" : "";
				for (const { folders, matcher } of layers) {
					for (const folder of folders) {
						const inside = relative(folder, file).replace(/\\/g, "/");
						if (
							!inside ||
							inside === ".." ||
							inside.startsWith("../") ||
							isAbsolute(inside)
						)
							continue;
						if (matcher.ignores(inside + slash)) return true;
					}
				}
			}
			return false;
		},
		isIgnoreFile(path) {
			const real = realPath(resolve(cwd, path)).toLowerCase();
			return layers.some((layer) => layer.path.toLowerCase() === real);
		},
	};
}
