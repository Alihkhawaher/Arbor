/** Opens the real page in the installed browser, with a made-up program behind it, joined as VS Code joins them. */

import { spawnSync } from "node:child_process";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { type Port, type Program, serve, type ToPage, type ToProgram } from "../api";
import { styles } from "../build";
import type { Browser } from "./browser";
import { begins } from "./themes";

const root = join(import.meta.dirname, "..");
/** Where it is built, with the pictures beside it. Not in the repository. */
export const LOOK = join(root, "../.tools/look");
const built = new Map<string, string>();

/** One file for a page in a theme, that needs nothing from anywhere. */
function pageFile(entry: string, theme: string): string {
	const out = join(LOOK, "built");
	const name = entry.replace(/\W+/g, "-");
	if (!built.has(entry)) {
		const { status, stderr } = spawnSync(
			process.execPath, ["build", join(root, entry), "--target=browser", "--format=iife", `--outdir=${out}`, `--entry-naming=${name}.js`],
			{ cwd: root, encoding: "utf8", windowsHide: true },
		);
		if (status) throw new Error(stderr);
		const script = readFileSync(join(out, `${name}.js`), "utf8").replace(/<\/script/g, "<\\/script");
		const code = "acquireVsCodeApi = () => ({ postMessage: (message) => toProgram(JSON.stringify(message)) });";
		built.set(entry, `<script>${code}</script><script>${script}</script>`);
	}
	mkdirSync(out, { recursive: true });
	const file = join(out, `${name}-${theme}.html`);
	writeFileSync(file, begins(theme, styles(join(root, "page"))) + built.get(entry));
	return `file:///${file.replace(/\\/g, "/").replace(/^\//, "")}`;
}

const leaving = new WeakMap<Browser, () => void>();
let visits = 0;

/** Shows this program's page and waits until it is drawn. The one before is gone then. */
export async function openPage(browser: Browser, program: Program | null, theme = "dark", entry = "page/start.ts"): Promise<void> {
	leaving.get(browser)?.();
	let asked = 0;
	browser.settled = () => !program || asked === 0;
	const port: Port<ToPage, ToProgram> = {
		send: (message) => void browser.run(`void dispatchEvent(new MessageEvent("message", { data: ${JSON.stringify(message)} }))`).catch(() => {}).then(() => "answer" in message && asked && asked--),
		receive() {},
	};
	if (program) leaving.set(browser, serve(program, port));
	await browser.hear("toProgram", (text) => {
		const message = JSON.parse(text) as ToProgram;
		// A new page's first question. What the one before still asked gets no answer that arrives.
		if (message.call === "begin") asked = 0;
		asked++;
		port.receive(message);
	});
	await browser.open(`${pageFile(entry, theme)}?${visits++}`, "document.querySelector('main')?.childElementCount > 0");
	await browser.frame();
}
