import { expect, test } from "bun:test";
import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { tempFolder } from "../testing";
import { oldFolder } from "./old";

test("the older Arbor's folder: its own, else the one before that, else none", async () => {
	const home = tempFolder();
	expect(oldFolder(home)).toBeUndefined();
	mkdirSync(join(home, ".arbor"));
	mkdirSync(join(home, ".cline", "data"), { recursive: true });
	expect(oldFolder(home)).toBeUndefined(); // Of Cline itself.
	mkdirSync(join(home, ".cline", "data", "arbor"));
	expect(oldFolder(home)).toBe(join(home, ".cline"));
	mkdirSync(join(home, ".arbor", "data"));
	expect(oldFolder(home)).toBe(join(home, ".arbor"));
});
