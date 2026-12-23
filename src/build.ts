/** `bun run build`: the extension, the page and the command line program, each one file in `dist/`. */

import { spawn } from "node:child_process";
import { rmSync } from "node:fs";
import { join } from "node:path";

const root = import.meta.dirname;
const dist = join(root, "dist");

/** `.cjs` and `.mjs` say what they are wherever they are put. Bun leaves the code as new as it is: Node 22 and Chromium 134 run it. */
const BUNDLES = [
	["vscode/index.ts", "--target=node", "--format=cjs", "--external=vscode", "--entry-naming=extension.cjs"],
	["cli/index.ts", "--target=node", "--format=esm", "--entry-naming=arbor.mjs"],
	["page/start.ts", "--target=browser", "--format=iife", "--entry-naming=page.[ext]"],
];

function bundle(args: string[]): Promise<void> {
	return new Promise((done, fail) => {
		const bun = spawn(process.execPath, ["build", ...args, "--minify", `--outdir=${dist}`], { cwd: root, stdio: ["ignore", "ignore", "inherit"] });
		bun.on("error", fail);
		bun.on("close", (code) => (code ? fail(new Error(`${args[0]} was not built`)) : done()));
	});
}

export async function build(): Promise<string> {
	rmSync(dist, { recursive: true, force: true });
	await Promise.all(BUNDLES.map(bundle));
	return dist;
}

if (import.meta.main) await build();
