/** `bun run build`: the extension, the page and the command line program, each one file in `dist/`, and what the parts bring along. */

import { spawn } from "node:child_process";
import { cpSync, existsSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";

const root = import.meta.dirname;
const dist = join(root, "dist");

/** `.cjs` and `.mjs` say what they are wherever they are put. Bun leaves the code as new as it is: Node 22 and Chromium 134 run it. */
const BUNDLES = [
	["cli/index.ts", "--target=node", "--format=esm", "--entry-naming=arbor.mjs"],
	["page/start.ts", "--target=browser", "--format=iife", "--entry-naming=page.[ext]"],
];

function bundle(args: string[], outdir: string): Promise<void> {
	return new Promise((done, fail) => {
		const bun = spawn(process.execPath, ["build", ...args, "--minify", `--outdir=${outdir}`], { cwd: root, stdio: ["ignore", "ignore", "inherit"] });
		bun.on("error", fail);
		bun.on("close", (code) => (code ? fail(new Error(`${args[0]} was not built`)) : done()));
	});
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

export async function build(): Promise<string> {
	rmSync(dist, { recursive: true, force: true });
	await Promise.all([bundleExtension("vscode/index.ts", dist), ...BUNDLES.map((args) => bundle(args, dist))]);
	copyFiles(root, dist);
	// Whoever shows the page asks for it, also when the page imports none.
	if (!existsSync(join(dist, "page.css"))) writeFileSync(join(dist, "page.css"), "");
	return dist;
}

if (import.meta.main) await build();
