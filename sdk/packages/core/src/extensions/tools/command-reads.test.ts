import { describe, expect, it } from "vitest";
import { findUnknownCommand } from "./command-reads";

const inPowerShell = (command: string) =>
	findUnknownCommand(command, "powershell.exe");
const inBash = (command: string) => findUnknownCommand(command, "/bin/bash");
const inCmd = (command: string) => findUnknownCommand(command, "cmd.exe");

describe("findUnknownCommand", () => {
	it.each([
		"Get-ChildItem -Recurse -Filter *.rs | Select-Object FullName, Length | Sort-Object Length -Descending",
		"Get-ChildItem | Select-Object Name, @{N='KB';E={[math]::Round($_.Length / 1KB, 1)}} | Format-Table -AutoSize",
		"Get-ChildItem | Select-Object @{Name = 'Size'; Expression = { $_.Length }}, Name",
		'$files = Get-ChildItem -Recurse; $files.Count; foreach ($f in $files) { "$($f.Name)=$($f.Length)" }',
		"$x = 'deploy'; $y=\"deploy\"; $n = 5; $x -replace 'a', 'b'",
		"if (Test-Path a.txt) { 'there' } else { 'not there' }",
		"(Get-Content package.json | ConvertFrom-Json).version",
		"(Get-Date).AddDays(-1).ToString('yyyy')",
		"Join-Path (Get-Location) src",
		"Write-Host (Get-Date) done",
		"[IO.File]::ReadAllText('a.txt').Substring(0, 10)",
		"[Console]::OutputEncoding = [System.Text.Encoding]::UTF8; Get-Content a.txt",
		"Get-Content ${env:TEMP}\\a.txt",
		"1..5 | ForEach-Object { $_ * 2 }",
		"Get-ChildItem | % FullName",
		"try { Get-Item a } catch { Write-Output 'none' }",
		"& git status",
		"& 'C:\\Program Files\\Git\\cmd\\git.exe' status",
		"'it runs deploy' | Select-String run",
		"return $x",
		"rg -n powershell src",
		"Select-String -Path a.md -Pattern 'wsl', cmd",
		"git log --grep=bash -c",
		"node --version; cargo -V; python -V; npm -v",
		"cargo +nightly test -p tools -- --nocapture",
		"cargo clippy --all-targets -- -D warnings",
		"cargo fmt --check",
		"cargo fmt -- --check",
		"npm test; npm run lint; npm run test:unit; yarn build; pnpm typecheck",
		"npm --prefix web run type-check",
		"npx tsc --noEmit",
		"npx --yes eslint src",
		"python -m pytest -q --fixtures",
		"python -X utf8 -c 'print(1)'",
		"uv pip list",
		"docker compose ps",
		"gh pr view 5; gh search issues x",
		"make",
		"git --no-pager diff --stat HEAD~1",
		"git -c core.quotepath=false log",
		"git branch -a; git branch --show-current; git branch --contains abc; git branch --list 'x*'",
		"git tag; git tag -n5 v1; git tag -l 'v*' --sort=-creatordate",
		"git remote -v; git remote show origin; git remote get-url origin; git remote",
		"git config user.name; git config --get-regexp alias; git config --global --list; git config list",
		"git reflog",
		"tar -tzf a.tgz; tar tf a.tar; tar --list -f a.tar",
		"7z l a.7z; unzip -l a.zip",
		"certutil -hashfile a.bin SHA256",
		"schtasks /query; reg query HKCU\\Software",
		"curl -s -H 'Accept: application/json' https://x.test; curl -sI https://x.test; curl -X GET https://x.test",
		"Invoke-RestMethod https://x.test -Method Get",
		"command -v git",
		"bash -c 'for f in *.txt; do cat \"$f\"; done'",
		"bash -c 'if [ -f a ]; then echo $(cat a) there; fi'",
		"wsl -e ls",
		"wsl -l -v",
	])("knows %s in PowerShell", (command) => {
		expect(inPowerShell(command)).toBeUndefined();
	});

	it.each([
		"cargo fmt",
		"cargo fix --allow-dirty",
		"cargo clippy --fix",
		"git config user.name x",
		"git config --unset user.name",
		"git config set user.name x",
		"git branch new",
		"git branch -m old new",
		"git branch --set-upstream-to origin/main",
		"git tag v1",
		"git tag -a v1 -m x",
		"git remote add o https://x.test",
		"git remote set-url origin https://x.test",
		"git diff --output=a.txt",
		"git diff --output a.txt",
		"git log --output=a.txt",
		"tar -xf a.tar",
		"tar xzf a.tgz",
		"tar czf a.tgz src",
		"7z x a.7z",
		"7z a a.7z src",
		"certutil -urlcache -f https://x.test a",
		"certutil -decode a b",
		"setx PATH x",
		"schtasks /create /tn x /tr y",
		"& ([scriptblock]::Create('ni a'))",
		"[scriptblock]::Create('ni a').Invoke()",
		"$b = [scriptblock]::Create('ni a'); & $b",
		"deploy",
		"deploy --version now",
		".\\build.ps1",
		"./gradlew test",
		". .\\profile.ps1",
		"C:\\work\\test.exe",
		"cargo run",
		"npm run deploy",
		"npm run lint:fix",
		"npm run lint -- --fix",
		"npm audit fix",
		"npm config set x y",
		"make install",
		"python build.py",
		"python build.py -c x",
		"cat a.py | python",
		"node build.js",
		"node -r ./a.js b.js",
		"perl -Ilib script.pl",
		"pwsh -File check.ps1",
		"bash build.sh",
		"bash -c './build.sh'",
		"cmd /c build.bat",
		"python -m http.server",
		"python -m json.tool a.json b.json",
		"awk -f a.awk b",
		"npx cowsay hi",
		"npx prettier --write .",
		"tsc",
		"go env -w GOFLAGS=x",
		"docker run x",
		"gh pr merge 5",
		"git -c core.pager='touch a' log",
		"git -c alias.st='!touch a' st",
		"git grep -O x",
		"git fetch origin main:main",
		"git reflog expire --all",
		"find . -name x -fprint a.txt",
		"find . -name x -exec ./change {} \\;",
		"fd x -x touch",
		"sed -n 'w out.txt' a.txt",
		"sed 's/a/b/w out.txt' a.txt",
		"uniq a.txt b.txt",
		"curl -d x=1 https://x.test",
		"curl -sX POST https://x.test",
		"curl -XPUT https://x.test",
		"tar --get -f a.tar",
		"curl -X DELETE https://x.test",
		"Invoke-RestMethod https://x.test -Method Post -Body $b",
		"Start-Process notepad a.txt",
		"Start-Process git -ArgumentList status -RedirectStandardOutput a.txt",
		"wsl --shutdown",
		"(Get-Item a.txt).MoveTo('b.txt')",
		"(Get-Item a.txt).IsReadOnly = $true",
		"$f = Get-Item a.txt; $f.IsReadOnly = $true",
		"$f.LastWriteTime=Get-Date",
		"Get-ChildItem | % Delete",
		"Get-ChildItem | ForEach-Object { $_.CopyTo('x') }",
		"& $program x",
		"$x = deploy",
		"return deploy",
		"Stop-Process -Name x",
		"Set-ExecutionPolicy Bypass",
		"Import-Module x",
		"New-Object IO.StreamWriter a.txt",
		// What gives a program to a variable, or a text its own command.
		"$a, $b = deploy",
		"[string] $x = deploy",
		"$x = $y = deploy",
		"@{ a = deploy }",
		"@{a=deploy}",
		'"$(deploy)"',
		'@"\n$(deploy)\n"@',
		".'deploy'",
		"Start-Process $program",
		"Start-Process -Wait deploy",
		"$f.'Delete'()",
		"curl https://x.test -Method Post",
	])("refuses %s in PowerShell", (command) => {
		expect(inPowerShell(command)).toBeDefined();
	});

	it.each([
		"ls -la; cd src && cat a.ts | head -n 5",
		"find . -type f -exec grep -l TODO {} +",
		"for f in *.log; do echo $f; done",
		'while read -r l; do echo "$l"; done < a.txt',
		"FOO=bar ls",
		"V=$(git describe) && echo $V",
		"V=$(git describe) W=$(pwd) git status",
		"echo $(cat a) there $((3 > 2))",
		"echo \"$(grep 'a;b' x.txt | wc -l) lines\"",
		"diff <(ls a) <(ls b)",
		"python3 <<'EOF'\nx = 10\nprint(x > 5)\nEOF",
		"bash <<'EOF'\nls\nEOF",
		"node --test",
		"./node_modules/.bin/tsc --noEmit",
		"pnpm --filter web test",
		"bun -e 'console.log(1)'",
		"/usr/bin/git status",
		"make check 2>&1 | tail -n 50",
		"sudo ls; timeout 30 npm test",
	])("knows %s in bash", (command) => {
		expect(inBash(command)).toBeUndefined();
	});

	it.each([
		"deploy",
		"./build.sh",
		"bash < build.sh",
		"python < build.py",
		"bash <<< deploy",
		"bash <(cat build.sh)",
		"bash <<'EOF'\ndeploy\nEOF",
		"V=$(git describe) ./build.sh",
		"V=$(git describe) deploy",
		"case ls in a) deploy;; esac",
		"xargs deploy < a.txt",
		"echo $(deploy)",
		'echo "$(deploy)"',
		"$program x",
		"source a.sh",
		"go build",
		"npm test -- -u",
		"pnpm --filter web run deploy",
		"osascript -e 'do shell script \"deploy\"'",
	])("refuses %s in bash", (command) => {
		expect(inBash(command)).toBeDefined();
	});

	it("reads cmd as cmd does", () => {
		for (const command of [
			'dir /b "C:\\a b\\" & type a.txt',
			'"C:\\Program Files\\Git\\cmd\\git.exe" status',
			'findstr /c:"it\'s" a.txt | sort',
		]) {
			expect(inCmd(command), command).toBeUndefined();
		}
		for (const command of [
			'"C:\\work\\deploy.exe" x',
			"build.bat",
			"echo 'a & deploy'",
			"echo a # & deploy",
			"dep^loy",
		]) {
			expect(inCmd(command), command).toBeDefined();
		}
		// To PowerShell the first is a text.
		expect(inPowerShell("cmd /c '\"C:\\work\\deploy.exe\" x'")).toBeDefined();
	});

	it("names what is not known", () => {
		for (const [command, reason] of [
			["cargo test; deploy now", "`deploy`"],
			["git config user.name x", "`git config user.name x`"],
			["cargo fmt", "`cargo fmt`"],
			["(Get-Item a).MoveTo('b')", "the method `MoveTo`"],
			["$f.IsReadOnly = $true", "a change of `$f.IsReadOnly`"],
			["bash -c 'deploy x'", "`deploy`"],
			[
				".\\build.ps1 x",
				"the project's or another folder's own program `.\\build.ps1`",
			],
		]) {
			expect(inPowerShell(command), command).toBe(reason);
		}
	});

	it("doesn't read the words of a program as a shell does", () => {
		const of = (command: string, args: string[]) =>
			findUnknownCommand({ command, args }, "/bin/bash");
		expect(of("git", ["status"])).toBeUndefined();
		expect(of("grep", [">", "file.txt"])).toBeUndefined();
		expect(of("deploy", ["x"])).toBe("`deploy`");
	});
});
