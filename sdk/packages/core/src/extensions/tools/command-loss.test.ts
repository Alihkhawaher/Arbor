import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { findRunCommandsLoss } from "./command-loss";

let folder = "";
const loss = (command: unknown) =>
	findRunCommandsLoss({ commands: [command] }, folder, ["posix", "powershell"]);

beforeAll(() => {
	folder = mkdtempSync(path.join(tmpdir(), "command-loss-"));
	mkdirSync(path.join(folder, "sub"));
	for (const name of ["there.txt", "my file.txt", "sub/deep.txt"]) {
		writeFileSync(path.join(folder, name), "x");
	}
});
afterAll(() => rmSync(folder, { recursive: true, force: true }));

describe("findRunCommandsLoss", () => {
	it.each([
		"rm a",
		"Remove-Item -LiteralPath 'a b'",
		"dir C:\\temp\\; del x",
		'cmd /c "rd /s /q build"',
		"bash -c 'rm -rf x'",
		"ls | % { ri $_ }",
		"Re`move-Item x",
		"echo `rm x`",
		"find . -name a -delete",
		"/usr/bin/rm x",
		"C:\\tools\\rm.exe x",
		"python -c \"import shutil; shutil.rmtree('x')\"",
		"node -e \"require('fs').rmSync('x')\"",
		"[IO.File]::Delete('x')",
		"(Get-Item x).Delete()",
		"git clean -fd",
		"git -C x reset --hard",
		"git checkout -- .",
		"git branch -D old",
		"git push --force",
		"robocopy a b /MIR",
		"pwsh -EncodedCommand AAAA",
		"sqlite3 a.db 'DROP TABLE x'",
		"Remove-ItemProperty HKCU:\\x y",
		"sqlite3 a.db 'DELETE FROM x'",
		"redis-cli FLUSHALL",
		"npx prisma migrate reset",
		"git filter-branch --all",
	])("finds the delete in %s", (command) => {
		expect(loss(command)).toBeDefined();
	});

	it.each([
		["npm publish", "npm publish"],
		["npm run publish", "npm publish"],
		["cd sub && cargo publish --allow-dirty", "cargo publish"],
		["gh release create v1", "gh release create"],
		["gh pr merge 5 --squash", "gh pr merge"],
		["dotnet nuget push a.nupkg", "nuget push"],
	])("finds that %s publishes", (command, words) => {
		expect(loss(command)).toBe(words);
	});

	it.each([
		"npm publish --dry-run",
		"npm test",
		"gh pr view 5",
		"gh release list",
		"git push",
		"cargo build",
	])("lets %s go", (command) => {
		expect(loss(command)).toBeUndefined();
	});

	it.each([
		["echo x > there.txt", "> there.txt"],
		["echo x>there.txt", "> there.txt"],
		['echo x > "my file.txt"', "> my file.txt"],
		["cargo build &> there.txt", "> there.txt"],
		["cd sub && echo x > deep.txt", "> deep.txt"],
		["cd $somewhere; echo x > new.txt", "> new.txt"],
		["echo x > $file", "> $file"],
		['cmd /c "echo x > there.txt"', "> there.txt"],
		["bash -c 'cd sub; echo x > deep.txt'", "> deep.txt"],
		["git checkout HEAD there.txt", "git checkout"],
		["git -C sub checkout deep.txt", "git checkout"],
		["git checkout there.txt", "git checkout"],
		["git restore there.txt", "git restore"],
		["cp new.txt there.txt", "cp"],
		["mv there.txt sub/deep.txt", "mv"],
		["cp other/deep.txt sub", "cp"],
		["ls | tee there.txt", "tee"],
		["Set-Content -Path there.txt -Value x", "set-content"],
	])("finds what %s writes over", (command, words) => {
		expect(loss(command)).toBe(words);
	});

	it.each([
		"echo x > new.txt",
		"echo x >> there.txt",
		"cd sub && echo x > there.txt",
		"npm test 2>&1 | tail > new.txt",
		"npm test > $null 2>&1",
		"cat < there.txt",
		"echo 'x > there.txt'",
		"git status",
		"git reset HEAD~1",
		"git checkout main && npm run build",
		"git checkout -b new origin/main",
		"cp there.txt new.txt",
		"cp -n new.txt there.txt",
		"ls | tee -a there.txt",
		"docker run --rm x",
		"Remove-Variable x",
		"Get-Content rm.txt",
		"cat deleted.txt",
	])("lets %s pass", (command) => {
		expect(loss(command)).toBeUndefined();
	});

	it("reads each form of the tool's input", () => {
		const of = (input: unknown) => findRunCommandsLoss(input, folder);
		expect(of("rm a")).toBe("rm");
		expect(of({ command: "rm a" })).toBe("rm");
		expect(of({ command: "git", args: ["clean", "-f"] })).toBe("git clean");
		expect(of({ commands: ["ls", { command: "rm", args: ["a"] }] })).toBe("rm");
		expect(of({ cmd: "ls" })).toBeUndefined();
		expect(of(undefined)).toBeUndefined();
	});

	it("answers at once when shells stand in each other many times", () => {
		const started = performance.now();
		for (const shell of ["pwsh -Command ", "cmd /c ", "bash -c "]) {
			loss(`${shell.repeat(30)}ls`);
		}
		expect(performance.now() - started).toBeLessThan(2_000);
		// Deeper than it looks, it asks.
		expect(loss(`${"pwsh -Command ".repeat(30)}ls`)).toBe("pwsh");
	});
});
