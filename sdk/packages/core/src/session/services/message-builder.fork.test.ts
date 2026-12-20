// Fork: keepOldReads (on unless the fork's settings file says false) leaves old file reads as they were.
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Message } from "@cline/shared";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { MessageBuilder } from "./message-builder";

const content = (v: number) => `export const x = ${v};\n`.repeat(40);

function read(id: string, v: number): Message[] {
	return [
		{
			role: "assistant",
			content: [
				{
					type: "tool_use",
					id,
					name: "read_files",
					input: { files: [{ path: "src/a.ts" }] },
				},
			],
		},
		{
			role: "user",
			content: [
				{
					type: "tool_result",
					tool_use_id: id,
					name: "read_files",
					content: JSON.stringify([{ path: "src/a.ts", result: content(v) }]),
				},
			],
		},
	];
}

const messages: Message[] = [
	{ role: "user", content: "task" },
	...read("t1", 1),
	...read("t2", 2),
];

describe("MessageBuilder, fork keepOldReads", () => {
	let dir: string;
	let previous: string | undefined;
	beforeEach(() => {
		previous = process.env.CLINE_DATA_DIR;
		dir = mkdtempSync(join(tmpdir(), "keep-old-reads-"));
		mkdirSync(join(dir, "settings"));
		process.env.CLINE_DATA_DIR = dir;
	});
	afterEach(() => {
		if (previous === undefined) delete process.env.CLINE_DATA_DIR;
		else process.env.CLINE_DATA_DIR = previous;
		rmSync(dir, { recursive: true, force: true });
	});

	it("keeps an old read as it was by default, even where Cline rewrites at once", () => {
		const result = new MessageBuilder({
			minOutdatedRewriteBytes: 0,
		}).buildForApi(messages);
		expect(JSON.stringify(result[2])).not.toContain("outdated");
		expect(JSON.stringify(result[2])).toContain("export const x = 1;");
	});

	it("is Cline's rewrite when the settings file turns it off", () => {
		writeFileSync(
			join(dir, "settings", "fix-cline-patches.json"),
			JSON.stringify({ cache: { keepOldReads: false } }),
		);
		const result = new MessageBuilder({
			minOutdatedRewriteBytes: 0,
		}).buildForApi(messages);
		expect(JSON.stringify(result[2])).toContain("outdated");
	});
});
