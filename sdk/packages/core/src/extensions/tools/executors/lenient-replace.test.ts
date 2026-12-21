// Fork: the editor's forgiving replace.
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { createEditorExecutor } from "./editor";
import { lenientReplace } from "./lenient-replace";

const file = [
	"function a() {",
	"    const x = 1;   ",
	"    return x;",
	"}",
	"",
].join("\n");

describe("lenientReplace", () => {
	it("takes out read_files line numbers", () => {
		const result = lenientReplace(
			file,
			"2 |     const x = 1;   \n3 |     return x;",
			"2 |     const x = 2;\n3 |     return x;",
			"\n",
			"/a.ts",
		);
		expect(result.text).toBe(file.replace("const x = 1;   ", "const x = 2;"));
		expect(result.how).toBe(
			"matched with spaces at line ends ignored, line numbers taken out",
		);
	});

	it("ignores spaces at line ends", () => {
		const result = lenientReplace(
			file,
			"    const x = 1;",
			"    const x = 3;",
			"\n",
			"/a.ts",
		);
		expect(result.text).toContain("    const x = 3;\n    return x;");
		expect(result.how).toBe("matched with spaces at line ends ignored");
	});

	it("ignores indentation, and moves the new text to the file's", () => {
		const result = lenientReplace(
			file,
			"const x = 1;\nreturn x;",
			"const y = 1;\nif (y) {\n  return y;\n}",
			"\n",
			"/a.ts",
		);
		expect(result.text).toBe(
			[
				"function a() {",
				"    const y = 1;",
				"    if (y) {",
				"      return y;",
				"    }",
				"}",
				"",
			].join("\n"),
		);
		expect(result.how).toBe("matched with indentation ignored");
	});

	it("keeps the file's line ends", () => {
		const crlf = file.replace(/\n/g, "\r\n");
		const result = lenientReplace(
			crlf,
			"return x;",
			"return 0;",
			"\r\n",
			"/a.ts",
		);
		expect(result.text).toBe(crlf.replace("return x;", "return 0;"));
	});

	it("refuses a match in more than one place", () => {
		const twice = "  a\n  b\n  a\n";
		expect(lenientReplace(twice, "a", "c", "\n", "/t.txt").error).toContain(
			"matches more than one place",
		);
	});

	it("shows the closest lines when nothing matches", () => {
		const result = lenientReplace(
			file,
			"    const x = 1;\n    return y;\n}",
			"",
			"\n",
			"/a.ts",
		);
		expect(result.error).toContain("The closest lines (1-4) are below");
		expect(result.error).toContain(":\n" + file.split("\n")[0]);
		expect(result.error).not.toContain(" | ");
	});

	it("says so when nothing is close", () => {
		expect(
			lenientReplace(file, "nothing like it\nat all", "", "\n", "/a.ts").error,
		).toContain("not even with spaces ignored");
		expect(lenientReplace(file, "  \n", "", "\n", "/a.ts").error).toBe(
			"No replacement performed: text not found in /a.ts.",
		);
	});
});

describe("the SDK's editor with the forgiving replace", () => {
	it("edits the file and says how it matched", async () => {
		const dir = await mkdtemp(join(tmpdir(), "lenient-"));
		try {
			const path = join(dir, "a.ts");
			await writeFile(path, file);
			const editor = createEditorExecutor();
			const result = await editor(
				{ path, old_text: "const x = 1;\nreturn x;", new_text: "return 1;" },
				dir,
				{
					agentId: "a",
					conversationId: "c",
					iteration: 1,
				},
			);
			expect(String(result)).toContain("(matched with indentation ignored)");
			expect(await readFile(path, "utf8")).toBe(
				"function a() {\n    return 1;\n}\n",
			);
		} finally {
			await rm(dir, { recursive: true, force: true });
		}
	});
});
