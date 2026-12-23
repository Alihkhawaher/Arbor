import { expect, test } from "bun:test";
import { importsOf, refusal } from "./check";

test("imports are found in every form, and only they", () => {
	const text = [
		'import a from "./a";',
		'import type { B } from "../b";',
		'import {\n\tc,\n\ttype D,\n} from "node:c";',
		'import "./e.css";',
		'export * from "./f";',
		'export type State = "idle" | "working";',
		'export const from = "nowhere";',
		'const g = await import("./g");',
	].join("\n");
	expect(importsOf(text)).toEqual(["./a", "../b", "node:c", "./e.css", "./f", "./g"]);
});

test("parts meet only in the contract", () => {
	const allowed: [string, string][] = [
		["engine/loop.ts", "../api"], ["engine/deep/loop.ts", "../../api"], ["engine/deep/loop.ts", "../store"], ["models/openai.ts", "../net"],
		["connect/mcp.ts", "node:child_process"], ["page/chat.tsx", "../view"], ["vscode/index.ts", "vscode"], ["cli/index.ts", "../engine"],
		["build.ts", "bun"], ["page/deep/menu.tsx", "../../view/icons"],
	];
	const refused: [string, string][] = [
		["engine/loop.ts", "../tools"], ["engine/loop.ts", "../api/chat"], ["api/chat.ts", "../engine"], ["page/chat.tsx", "../net"],
		["page/chat.tsx", "node:fs"], ["tools/files.ts", "vscode"], ["tools/files.ts", "glob"], ["cli/index.ts", "../engine/loop"], ["cli/index.ts", "../testing"], ["engine/loop.ts", "../view/icons"],
	];
	for (const [file, wanted] of allowed) expect(refusal(file, wanted), `${file} ${wanted}`).toBeNull();
	for (const [file, wanted] of refused) expect(refusal(file, wanted), `${file} ${wanted}`).toBeTruthy();
});
