import { expect, test } from "bun:test";
import { hasReturns, importsOf, refusal } from "./check";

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
		["connect/mcp.ts", "node:child_process"], ["page/chat.tsx", "../view"], ["vscode/index.ts", "vscode"], ["program/index.ts", "../engine"],
		["cli/index.ts", "../program"], ["cli/main.ts", "../package.json"],
		["build.ts", "bun"], ["page/deep/menu.tsx", "../../view/icons"], ["engine/chat.ts", "../markdown"], ["page/deep/text.tsx", "../../markdown"],
	];
	const refused: [string, string][] = [
		["engine/loop.ts", "../tools"], ["engine/loop.ts", "../api/chat"], ["api/chat.ts", "../engine"], ["page/chat.tsx", "../net"],
		["page/chat.tsx", "node:fs"], ["engine/chat.ts", "../markdown/blocks"], ["markdown/blocks.ts", "node:fs"], ["markdown/blocks.ts", "../page"], ["markdown/blocks.ts", "../net"], ["tools/files.ts", "../markdown"], ["tools/files.ts", "vscode"], ["tools/files.ts", "glob"], ["program/index.ts", "../engine/loop"], ["cli/index.ts", "../engine"], ["program/index.ts", "../cli"], ["engine/loop.ts", "../program"], ["cli/index.ts", "../testing"], ["engine/loop.ts", "../view/icons"],
	];
	for (const [file, wanted] of allowed) expect(refusal(file, wanted), `${file} ${wanted}`).toBeNull();
	for (const [file, wanted] of refused) expect(refusal(file, wanted), `${file} ${wanted}`).toBeTruthy();
});

test("files that go out as they are have LF alone, when they are texts", () => {
	expect(hasReturns(Buffer.from("a\r\nb"))).toBe(true);
	expect(hasReturns(Buffer.from("a\nb"))).toBe(false);
	expect(hasReturns(Buffer.from([13, 10, 0, 1]))).toBe(false);
});
