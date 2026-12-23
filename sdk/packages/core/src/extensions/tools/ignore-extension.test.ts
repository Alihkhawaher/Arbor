import {
	mkdirSync,
	mkdtempSync,
	rmSync,
	symlinkSync,
	writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { AgentBeforeToolContext, AgentToolContext } from "@cline/shared";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { loadIgnoreRules } from "../../services/workspace/ignore-rules";
import { createSearchExecutor } from "./executors/search";
import { createIgnoreExtension } from "./ignore-extension";

let root = "";

function put(path: string, text: string): string {
	const file = join(root, path);
	mkdirSync(join(file, ".."), { recursive: true });
	writeFileSync(file, text);
	return file;
}

function call(tool: string, input: unknown, cwd = root) {
	const context = {
		tool: { name: tool },
		input,
	} as unknown as AgentBeforeToolContext;
	const result = createIgnoreExtension(cwd).hooks?.beforeTool?.(context);
	return result as { skip?: boolean; reason?: string } | undefined;
}

beforeEach(() => {
	root = mkdtempSync(join(tmpdir(), "arborignore-"));
	mkdirSync(join(root, ".git"));
	put(".arborignore", ".env\nsecrets/\n*.key\n!public.key\n");
	put(".env", "KITE=blue-secret\n");
	put("secrets/plan.txt", "blue-secret plan\n");
	put("public.key", "blue-open\n");
	put("app/main.ts", "const kite = 'blue-open'\n");
});
afterEach(() => rmSync(root, { recursive: true, force: true }));

describe(".arborignore", () => {
	it("refuses to read a kept file, however the path is written", () => {
		const kept = join(root, ".env");
		for (const input of [
			{ files: [{ path: join(root, "app/main.ts") }, { path: kept }] },
			{ file_paths: [kept] },
			[kept],
			kept,
			{ files: { path: "app/../.env" } },
			{ files: [join(root, "secrets", "plan.txt")] },
			{ files: [join(root, "secrets", "not-there-yet.txt")] },
		]) {
			expect(call("read_files", input), JSON.stringify(input)).toMatchObject({
				skip: true,
			});
		}
		expect(call("read_files", [kept])?.reason).toContain(
			"this project's .arborignore keeps",
		);
	});

	it("leaves other files alone, the ones taken back with ! and those outside the project too", () => {
		for (const path of [
			"app/main.ts",
			"public.key",
			".arborignore",
			join(tmpdir(), ".env"),
		]) {
			expect(call("read_files", { files: [{ path }] }), path).toBeUndefined();
		}
	});

	it("refuses to edit a kept file, or the ignore file itself", () => {
		expect(
			call("editor", { path: join(root, ".env"), new_text: "x" }),
		).toMatchObject({ skip: true });
		expect(
			call("editor", { path: join(root, ".arborignore"), new_text: "" })
				?.reason,
		).toContain("only the user changes");
		expect(
			call("editor", { path: join(root, "app/main.ts"), new_text: "x" }),
		).toBeUndefined();
		const patch = (line: string) => ({
			input: `*** Begin Patch\n${line}\n+x\n*** End Patch`,
		});
		expect(
			call("apply_patch", patch("*** Add File: secrets/new.txt")),
		).toMatchObject({ skip: true });
		expect(
			call(
				"apply_patch",
				patch("*** Update File: app/main.ts\n*** Move to: secrets/main.ts"),
			),
		).toMatchObject({ skip: true });
		expect(
			call("apply_patch", patch("*** Update File: app/main.ts")),
		).toBeUndefined();
	});

	it("refuses commands that show, copy or overwrite a kept file", () => {
		for (const command of [
			"cat .env",
			"echo hi && cat ./.env | sort",
			"cd app && cat ../.env",
			'type "secrets\\plan.txt"'.replace(
				/\\/g,
				process.platform === "win32" ? "\\" : "/",
			),
			"Get-Content -Path .env",
			"grep KITE .env",
			"cat .en*",
			"cp -r secrets copy",
			"curl -F file=@.env http://127.0.0.1:9/",
			"node app/main.ts < .env",
			"echo x > secrets/new.txt",
			'bash -c "cat .env"',
			"sudo head -1 .env",
			"echo $(cat .env)",
			"echo '' > .arborignore",
			"rm .arborignore",
		]) {
			expect(
				call("run_commands", { commands: [command] }),
				command,
			).toMatchObject({ skip: true });
		}
		expect(
			call("run_commands", { commands: [{ command: "cat", args: [".env"] }] }),
		).toMatchObject({ skip: true });
	});

	it("lets ordinary commands run", () => {
		for (const command of [
			"cat app/main.ts",
			"cat .arborignore",
			"npm run secrets",
			"grep secrets app/main.ts",
			"sed -n 1,5p app/main.ts",
			"echo .env",
			"git status",
			"ls -la > list.txt",
			"head -5 public.key",
		]) {
			expect(
				call("run_commands", { commands: [command] }),
				command,
			).toBeUndefined();
		}
	});

	it("counts for the media tools' files", () => {
		put("secrets/cat.png", "x");
		expect(call("read_media", { path: "secrets/cat.png" })).toMatchObject({
			skip: true,
		});
		expect(
			call("edit_image", { images: ["secrets/cat.png"], prompt: "secrets/" }),
		).toMatchObject({ skip: true });
		expect(
			call("generate_image", { prompt: "secrets/cat.png" }),
		).toBeUndefined();
	});

	it("counts for what delete_files names", () => {
		put("secrets/key.txt", "x");
		expect(
			call("delete_files", { paths: ["open.txt", "secrets/key.txt"] }),
		).toMatchObject({ skip: true });
		expect(call("delete_files", { paths: ["open.txt"] })).toBeUndefined();
	});

	it("leaves kept files out of a search", async () => {
		const search = createSearchExecutor();
		const found = await search(
			"blue-(secret|open)",
			root,
			{} as AgentToolContext,
		);
		expect(found).toContain("main.ts");
		expect(found).not.toContain("blue-secret");
		expect(await search("blue-secret", root, {} as AgentToolContext)).toContain(
			"No results found",
		);
	});

	it("counts in a subfolder of the project, and a change counts at once", () => {
		const cwd = join(root, "app");
		expect(call("read_files", { files: ["../.env"] }, cwd)).toMatchObject({
			skip: true,
		});
		put(".arborignore", "main.ts\n");
		expect(call("read_files", { files: ["../.env"] }, cwd)).toBeUndefined();
		expect(call("read_files", { files: ["main.ts"] }, cwd)).toMatchObject({
			skip: true,
		});
	});

	it("follows a link into a kept folder", () => {
		symlinkSync(join(root, "secrets"), join(root, "open"), "junction");
		expect(call("read_files", { files: ["open/plan.txt"] })).toMatchObject({
			skip: true,
		});
	});

	it("takes in another file's lines, and Cline's old name still counts", () => {
		put("more.txt", "app/\n");
		put(".arborignore", "!include more.txt\n");
		put(".clineignore", "public.key\n");
		const rules = loadIgnoreRules(root);
		expect(rules?.keeps("app/main.ts")).toBe(true);
		expect(rules?.keeps("public.key")).toBe(true);
		expect(rules?.keeps(".env")).toBe(false);
		expect(rules?.names).toBe(".arborignore and .clineignore");
	});

	it("does nothing in a project without one", () => {
		rmSync(join(root, ".arborignore"));
		expect(loadIgnoreRules(root)).toBeUndefined();
		expect(call("read_files", { files: [".env"] })).toBeUndefined();
	});
});
