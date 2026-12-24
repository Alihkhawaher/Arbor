/** `bun run build`: the extension, the page and the command line program, each one file in `dist/`, and what the parts bring along. */

import { spawn } from "node:child_process";
import { copyFileSync, cpSync, existsSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { LICENSES } from "./vscode/pack";

const root = import.meta.dirname;
const dist = join(root, "dist");

/** `.cjs` and `.mjs` say what they are wherever they are put. Bun leaves the code as new as it is: Node 22.13 and Chromium 134 run it. */
const BUNDLES = [
	["cli/index.ts", "--target=node", "--format=esm", "--entry-naming=arbor.mjs"],
	["page/start.ts", "--target=browser", "--format=iife", "--loader=.css:text", "--entry-naming=page.js"],
];

function bundle(args: string[], outdir: string): Promise<void> {
	return new Promise((done, fail) => {
		const bun = spawn(process.execPath, ["build", ...args, "--minify", `--outdir=${outdir}`], { cwd: root, stdio: ["ignore", "ignore", "inherit"] });
		bun.on("error", fail);
		bun.on("close", (code) => (code ? fail(new Error(`${args[0]} was not built`)) : done()));
	});
}

/** Bun writes the folder a file was built in for `import.meta.url` in CommonJS: wrong everywhere else, and nobody's business. */
export function refusePaths(folder: string): void {
	const ways = [root, root.replaceAll("\\", "/"), root.replaceAll("\\", "\\\\")];
	for (const file of readdirSync(folder).filter((name) => /\.(css|[cm]?js)$/.test(name))) {
		const made = readFileSync(join(folder, file), "utf8");
		if (ways.some((way) => made.includes(way))) throw new Error(`${file} has the path of this folder in it`);
	}
}

/**
 * VS Code gives its proxy and the user's certificates only to who asks for these four without "node:". Everybody's source has the
 * prefix all the same; it is taken off here, in the extension alone.
 */
export const bareNames = (code: string) => code.replace(/\b(require|import)\((["'`])node:(https?|net|tls)\2\)/g, "$1($2$3$2)");

export async function bundleExtension(entry: string, outdir: string): Promise<void> {
	await bundle([entry, "--target=node", "--format=cjs", "--external=vscode", "--entry-naming=extension.cjs"], outdir);
	const made = join(outdir, "extension.cjs");
	writeFileSync(made, bareNames(readFileSync(made, "utf8")));
}

/** `src/<part>/files/` goes to `files/<part>/`, byte for byte. */
export function copyFiles(from: string, outdir: string): void {
	for (const part of readdirSync(from)) {
		const files = join(from, part, "files");
		if (part !== "node_modules" && part !== "dist" && existsSync(files)) cpSync(files, join(outdir, "files", part), { recursive: true });
	}
}

/** The page's stylesheets one after the other, by their names. Bun would write `light-dark()` anew for older browsers, with names of its own. */
export function styles(folder: string): string {
	const files = readdirSync(folder, { recursive: true, encoding: "utf8" }).filter((file) => file.endsWith(".css")).sort();
	return files.map((file) => readFileSync(join(folder, file), "utf8")).join("\n");
}

export async function build(): Promise<string> {
	rmSync(dist, { recursive: true, force: true });
	await Promise.all([bundleExtension("vscode/index.ts", dist), ...BUNDLES.map((args) => bundle(args, dist))]);
	copyFiles(root, dist);
	writeFileSync(join(dist, "page.css"), styles(join(root, "page")));
	for (const [name, from] of Object.entries(LICENSES)) copyFileSync(join(root, from), join(dist, name));
	refusePaths(dist);
	return dist;
}

if (import.meta.main) await build();
