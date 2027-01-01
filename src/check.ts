/** `bun run check`: the rules of `docs/README.md` that a program can see, then the types. The commit hook runs it too. */

import { spawn } from "node:child_process";
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";

/** Every part, with the lines it may have, tests apart. */
const LIMITS: Record<string, number> = {
	api: 1552, "net+models": 3917, engine: 8060, tools: 11200, connect: 6440, extras: 6540, view: 2360, page: 10915, markdown: 700, vscode: 2560, cli: 2660, program: 220,
};
/** Besides `api`, what a part may take from others, always from their `index.ts`. `program` puts them together, and these two run it. */
const RUNNERS = ["vscode", "cli"];
const isTest = (file: string) => /\.test\.tsx?$|^testing\//.test(file);

/** Why this file may not import that; null when it may. */
export function refusal(file: string, wanted: string): string | null {
	const [part] = file.split("/");
	if (!file.includes("/")) return null;
	if (wanted === "vscode" || wanted.startsWith("node:")) {
		if (wanted === "vscode" && part !== "vscode") return "only src/vscode knows VS Code";
		return ["api", "page", "view", "markdown"].includes(part) ? "a page has neither Node nor VS Code" : null;
	}
	if (!wanted.startsWith(".")) return "no packages";
	const path = join(file, "..", wanted).replaceAll("\\", "/").replace(/\/index(\.ts)?$/, "");
	const [other, inside] = path.split("/");
	if (other === part) return null;
	if (inside && other !== "view") return `take it from src/${other} itself, not from a file in it`;
	if (other === "testing") return "it is for tests only";
	if (other === "api" || (part === "program" && !RUNNERS.includes(other))) return null;
	if (RUNNERS.includes(part) && ["program", "package.json"].includes(other)) return null;
	if (other === "view" && part === "page") return null;
	if (other === "markdown" && ["engine", "page"].includes(part)) return null;
	if (other === "net" && !["api", "page", "view", "markdown"].includes(part)) return null;
	return "parts meet only in src/api";
}

export function importsOf(text: string): string[] {
	const found = text.matchAll(
		/^(?:import|export)\s+(?:[\w$*\s,{}]+?\sfrom\s+)?["']([^"'\n]+)["']|\bimport\(\s*["']([^"'\n]+)["']/gm,
	);
	return [...found].map((match) => match[1] ?? match[2]);
}

/** Whether a text has carriage returns; a picture or another file with zeros in it is no text. */
export const hasReturns = (bytes: Uint8Array) => bytes.includes(13) && !bytes.includes(0);

function rules(root: string): string[] {
	const wrong: string[] = [];
	const lines: Record<string, number> = {};
	for (const entry of readdirSync(root, { recursive: true, encoding: "utf8" })) {
		const file = entry.replaceAll("\\", "/");
		if (/^[^/]+\/files\/./.test(file)) {
			// They go out as they are (`build.ts`): no part's code.
			if (statSync(join(root, file)).isFile() && hasReturns(readFileSync(join(root, file)))) wrong.push(`${file}: its lines must end with LF alone`);
			continue;
		}
		if (/(^|\/)(node_modules|dist)\//.test(file) || !/\.(ts|tsx|css|md|json|html)$/.test(file)) continue;
		const text = readFileSync(join(root, file), "utf8");
		if (text.includes("\r")) wrong.push(`${file}: its lines must end with LF alone`);
		if (isTest(file) || !/\.(tsx?|css)$/.test(file)) continue;
		const [part] = file.split("/");
		const name = part === "net" || part === "models" ? "net+models" : part;
		if (name in LIMITS) lines[name] = (lines[name] ?? 0) + text.split("\n").length - 1;
		for (const wanted of file.endsWith(".css") ? [] : importsOf(text)) {
			const why = refusal(file, wanted);
			if (why) wrong.push(`${file}: "${wanted}": ${why}`);
		}
	}
	for (const [part, count] of Object.entries(lines)) {
		if (count > LIMITS[part]) wrong.push(`src/${part} has ${count} lines, ${LIMITS[part]} at most`);
	}
	const all = Object.values(lines).reduce((sum, count) => sum + count, 0);
	const each = Object.entries(lines).map(([part, count]) => `${part} ${count}/${LIMITS[part]}`);
	console.log(`Lines, tests apart: ${each.join(", ")}; ${all} in all`);
	return wrong;
}

function types(root: string, project: string): Promise<string> {
	return new Promise((done) => {
		const compiler = spawn(process.execPath, [join(root, "node_modules/typescript/bin/tsc"), "-p", project], { cwd: root });
		let said = "";
		compiler.stdout.on("data", (text) => (said += text));
		compiler.stderr.on("data", (text) => (said += text));
		compiler.on("close", (code) => done(code ? said || `tsc ended with ${code}` : ""));
	});
}

if (import.meta.main) {
	const root = import.meta.dirname;
	const wrong = rules(root);
	if (existsSync(join(root, "node_modules/typescript"))) {
		wrong.push(...(await Promise.all([types(root, "."), types(root, "view"), types(root, "page")])).filter(Boolean));
	} else {
		console.log("The types were not checked: run `bun install` in src first.");
	}
	if (wrong.length) console.error(wrong.join("\n"));
	process.exitCode = wrong.length ? 1 : 0;
}
