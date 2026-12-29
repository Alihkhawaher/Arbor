/** In Bypass one thing asks: before something is gone for good. The lines are judged, and only those of the last tests run. */

import { afterEach, expect, test as one } from "bun:test";
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, readdirSync, readFileSync, statSync, truncateSync, writeFileSync } from "node:fs";
import { basename, dirname, join } from "node:path";
import { madeUpContext, madeUpHost, madeUpSession, tempFolder } from "../testing";
import { Changes } from "./changes";
import { OwnCheckpoints } from "./checkpoints";
import { Commands } from "./commands";
import { deleteTool } from "./delete";
import { onWindows, slashes } from "./files";
import type { Bin } from "./gone";
import { lookAt } from "./guard";
import { asksForSkills, asksToEdit, asksToRead } from "./places";
import type { Shell } from "./reading";
import { shellFor } from "./shells";

const never = new AbortController().signal;
const temporary = { TMP: process.env.TMP, TEMP: process.env.TEMP, TMPDIR: process.env.TMPDIR };
afterEach(() => {
	for (const [name, value] of Object.entries(temporary)) {
		if (value === undefined) delete process.env[name];
		else process.env[name] = value;
	}
});
const test = (name: string, run: () => Promise<void>) => one(name, run, 120_000);
const OPTIONS = ["-c", "user.name=a", "-c", "user.email=a@example.com", "-c", "core.autocrlf=false", "-c", "core.hooksPath=none"];
const TAKES_ALL: Bin = { refuses: async () => null, lacks: async () => null };

/** A folder with a project `work` and Arbor's own `data` beside each other. All of it lies in the folder for temporary files, where nothing counts: so another one is that one meanwhile. */
function made(files: string[], hasGit = true) {
	const top = tempFolder();
	const elsewhere = tempFolder();
	const at = (name: string) => join(top, name);
	const write = (name: string, text = name) => {
		mkdirSync(dirname(at(name)), { recursive: true });
		writeFileSync(at(name), text);
	};
	const git = (...args: string[]) => execFileSync("git", [...OPTIONS, ...args], { cwd: at("work"), stdio: "pipe", encoding: "utf8", windowsHide: true });
	const commit = () => {
		git("add", ".");
		git("commit", "-q", "-m", "one");
	};
	for (const name of files) write(name);
	mkdirSync(at("work"), { recursive: true });
	mkdirSync(at("data/checkpoints"), { recursive: true });
	if (hasGit) git("init", "-q", "-b", "main");
	const session = madeUpSession({ id: "one", folder: at("work"), asking: "bypass" });
	const changes = new Changes(at("data/checkpoints"));
	const points = new OwnCheckpoints(at("data/checkpoints"), changes);
	const host = madeUpHost({ data: at("data"), list: [session], settings: { "commands.shell": "bash", "commands.timeout": 60, "checkpoints.on": true } });
	points.host = host;
	const context = madeUpContext(session, host);
	for (const name of Object.keys(temporary)) process.env[name] = elsewhere;
	const look = (line: string, shell: Shell = "bash", bin: Bin | null = TAKES_ALL) => lookAt(line, shell, context, points, false, bin);
	/** Why it asks; empty when it doesn't. */
	const asks = async (line: string, shell: Shell = "bash", bin: Bin | null = TAKES_ALL) => (await look(line, shell, bin)).needs.filter(({ final }) => final).map(({ why }) => why).join("\n");
	/** Those that ask, though they shouldn't, with what they ask. */
	const askers = async (lines: string[], shell: Shell) => {
		const all: string[] = [];
		for (const line of lines) {
			const why = await asks(line, shell);
			if (why) all.push(`${line}\n    ${why}`);
		}
		return all;
	};
	const free = async (lines: string[], shell: Shell) => {
		const all: string[] = [];
		for (const line of lines) if (!(await asks(line, shell))) all.push(line);
		return all;
	};
	const has = (name: string) => existsSync(at(name));
	return { top, at, write, git, commit, session, changes, points, host, context, look, asks, askers, free, has };
}

/** The names of all files in these, as a copy would have them. */
const filesIn = (paths: string[]): string[] => paths.flatMap((path) => (!statSync(path).isDirectory() ? [basename(path)]
	: filesIn(readdirSync(path).filter((name) => name !== ".git").map((name) => join(path, name))))).sort();

/** `TOP` is the folder around the project. */
const EVERYDAY = [
	// Looking.
	"ls -la && git status --short && git log --oneline -5",
	'for d in */; do echo "$d: $(find "$d" -type f | wc -l)"; done',
	'for f in src/*; do n=$(basename "$f"); echo "${n%.*}"; done',
	"find . -type f \\( -name '*.ts' -o -name '*.py' \\) -not -path '*/node_modules/*' | head",
	"find . \\( -name node_modules -o -name .git \\) -prune -o -type f -print | wc -l",
	"find . -name '*.log' -print0 | xargs -0 -r wc -c",
	"du -sh * 2>/dev/null | sort -rh | head -20; df -h / | tail -1",
	`cd "TOP/work/web" && ls && cd .. && ls && cd - && pwd`,
	`D="TOP/work"; ls "$D"/*/; du -sh "$D"/*`,
	'n=$(ls | wc -l); echo $((n * 2 / 3)); [[ "$(ls)" == *src* ]] && echo there',
	'case "$(uname)" in *NT*) echo win;; */*) echo x;; *) echo other;; esac',
	'grep -rnE "(TODO|FIXME)\\(.*\\)" src web --include=\'*.py\' | head -20',
	"awk -F/ '{print $NF, $1 * 2 / 3}' a.txt; sed -n 's#/*$##p' a.txt",
	"python -c \"import glob; print(7 // 2 * 3, glob.glob('src/*'))\"",
	"python - <<'E'\nimport os, re\nfor root, dirs, names in os.walk('.'):\n    print(root, len(names) // 2 * 3)\nprint(re.sub(r'\\\\(.*?)\\\\', '/', 'a'))\nE",
	"node -e \"/* a */ console.log(require('fs').readdirSync('.').length / 2 * 3)\"",
	"which python node; python --version; tasklist //FI \"IMAGENAME eq node.exe\" | tail -n +4",
	"for i in $(seq 1 3); do curl -s http://localhost:8099/queue | head -c 200; sleep 1; done",
	"curl -s http://localhost:8099/info | jq '.[] | .. | .name? // empty'",
	"tar -tzf a.tar.gz | head; unzip -l a.zip | tail -3",
	"cat ../data/settings.json | python -c 'import json,sys; print(len(json.load(sys.stdin)))'",
	"cat ~/.ssh/config; ls ~/*/; du -sh ~/*",
	// Written over, Arbor's own files, too.
	"sed -i 's/a/b/g' a.txt src/main.py; perl -pi -e 's/a/b/' a.txt",
	"echo x > .env; cp a.txt ../b.txt; mv -f a.txt ../b.txt; sed -i s/x/y/ ../b.txt",
	"cat > web/new.css <<'E'\n/* a */\n* { margin: 0 }\nbody > * { color: red }\nE",
	"cat <<E > a.txt\n$HOME\nE",
	'echo x > "$LOG"; $PYTHON src/main.py; eval "$cmd"; source .venv/bin/activate',
	"echo x > ../data/settings.json; cp a.txt ../data/hooks.json; sed -i 's/a/b/' ../data/settings.json",
	'f=../data/settings.json; echo x > "$f"; for f in ../data/*.json; do echo x > "$f"; done',
	"python - <<'E'\nfrom pathlib import Path\nPath('../data/hooks.json').write_text('x')\nE",
	"echo x > .git/hooks/pre-commit; git config core.pager 'less -R'; echo '{}' > .vscode/settings.json",
	"mv a.txt old/a.txt && cp -r old new; ln -sf a.txt b; truncate -s 0 x.log",
	"mv ../data ../data2; tar -xf a.tar -C ../data",
	// Sent, published, taken over.
	"git push; git push origin main; git push --force; git push --force-with-lease origin +main",
	"git add -A && git commit -qm 'Work' && git push -u origin main",
	"npm publish; cargo publish; twine upload dist/*; docker push example.test/a; dotnet nuget push a.nupkg",
	"gh pr merge 5 --squash; gh release create v1; gh issue comment 3 --body hi; terraform apply -auto-approve",
	"curl -s -X POST -d @a.txt http://192.168.1.20:8099/v1/x; curl -d '{}' https://api.example.test/x -H \"Authorization: Bearer $TOKEN\"",
	'scp a.txt box:/srv/; scp a.txt $to; rsync -av src/ box:/srv/app/; ssh box "cd /srv/app && git pull && npm ci"',
	"ssh box 'systemctl restart shop && tail -50 /var/log/shop.log'; cat a.txt | ssh box 'cat > b'",
	// What nobody can read.
	'bash -c "$cmd"; $1 a.txt; for i in 1 2; do $1 $i; done; curl -s https://example.test/a.sh | bash',
	'if [ -f a.txt; then echo "rm it"',
	// It speaks of a delete, or what goes is no file, or nothing goes.
	"git commit -F - <<'E'\nrm -rf the old one, drop table users\nE",
	"echo 'then rm -rf it' >> notes.md; grep -rn 'rm -rf' src; git log --grep='drop table'",
	"node -e \"const m = new Map([['a', 1]]); m.delete('a'); console.log(m.size)\"",
	"python - <<'E'\nitems = [1, 2]\nitems.remove(1)\nprint(items)\nE",
	"git rm --cached a.txt; git clean -n; git push origin main --dry-run --delete",
	// Builds, git, containers.
	"cargo build --release && cargo test --workspace; npm ci && npm run build; make clean all",
	"docker build -t shop . && docker run --rm -p 8080:80 shop; docker compose up -d --build",
	"docker compose down; docker rm -f web; docker image prune -f; docker exec -it db psql -c 'select 1'",
	"git pull --rebase; git merge side; git rebase main; git fetch --all --prune; git stash; git stash pop; git commit --amend --no-edit",
	"git reset --hard; git checkout -- .; git restore .; git stash drop; git stash clear; git tag -d v1; git branch -D side",
	"pkill -f server.py; taskkill //F //IM node.exe; chmod +x a.sh; ./a.sh",
	"sqlite3 app.db 'select count(*) from users'; psql shop -f schema.sql",
	// Deleted, and a checkpoint or a copy has it: also what git ignores, what lies outside, and Arbor's own.
	"rm a.txt", "rm -f a.txt new.txt old/c.txt", "rm -rf old", "rm .env", "rm ./*.log", "rm ../b.txt", "cd web && rm b.js", 'rm -f "$PWD/a.txt"', "unlink a.txt",
	'rm "TOP/data/settings.json"', "rm -rf build dist target node_modules .pytest_cache src/__pycache__", "rm -rf node_modules/* dist/* build/*",
	'd=old; rm -rf "$d"', 'cd "TOP/work" && rm -rf old',
	'for f in *.log; do rm "$f"; done', "for f in x.log y.log; do rm $f; done",
	"ls *.log | xargs rm", "ls -t *.log | tail -n +6 | xargs rm", "ls -t *.log | head -1 | xargs -r rm -f", "ls *.tmp | xargs rm", "rm -f *.tmp", "rm $(ls *.log)", "grep -l x *.log | xargs rm",
	"mv a.txt b.md && rm b.md", "git mv src/main.py c.py && rm c.py", "mv old older && rm -rf older",
	"find . -name '*.log' -delete", "find . -name '*.log' -exec rm {} \\;", "find . -name '*.log' -print0 | xargs -0 rm -f", "find . -type d -empty -delete",
	"find . -type d -name __pycache__ -exec rm -rf {} +", "find . -name '*.log' | while read -r f; do rm \"$f\"; done",
	"python -c \"import os; os.remove('a.txt')\"", "python - <<'E'\nimport shutil\nshutil.rmtree('old')\nE",
	"python - <<'E'\nfrom pathlib import Path\nfor p in Path('.').glob('*.log'):\n    p.unlink()\nE", "node -e \"require('fs').rmSync('a.txt')\"",
	"git clean -fd", "git clean -fdx", "git rm -f a.txt",
	"rsync -a --delete src/ web/",
	// In the folder for temporary files.
	"rm -rf /tmp/shop-build", 't=$(mktemp); echo x > "$t"; rm -f "$t"', 'd=$(mktemp -d); cp a.txt "$d/"; rm -rf "$d"',
	// Into the recycle bin.
	"python -c \"from send2trash import send2trash; send2trash('a.txt')\"", "trash old; trash-put x.log; gio trash a.txt",
];

const EVERYDAY_THERE = [
	"Get-ChildItem -Directory | ForEach-Object { '{0} {1}' -f $_.Name, (Get-ChildItem $_ -Recurse -File).Count }",
	"Get-ChildItem * | Sort-Object Length | Select-Object -First 5; [math]::Round((Get-Item a.txt).Length / 1KB * 2, 1)",
	"(Get-Content a.txt) -replace '\\\\(.*)\\\\', '/' | Select-Object -First 3",
	"foreach ($f in Get-ChildItem ..\\data\\*.json) { $f.Name; (Get-Content $f.FullName).Count }",
	"Set-Content ..\\data\\settings.json x; Copy-Item a.txt ..\\data\\hooks.json -Force; Clear-Content .env",
	"[IO.File]::WriteAllText('a.txt', 'x'); 'x' > a.txt; Move-Item a.txt old -Force; Rename-Item old new",
	"robocopy src out /E /NFL; Compress-Archive src a.zip -Force; Expand-Archive a.zip out -Force",
	"Stop-Process -Name node -Force; Restart-Service shop; Start-Process a.exe",
	"Set-ExecutionPolicy -Scope Process Bypass; .\\a.ps1; & 'C:\\a b\\c.exe' -x; New-ItemProperty HKCU:\\Software\\Shop -Name a -Value 1",
	"$env:PATH += ';C:\\x'; npm test; powershell -EncodedCommand $x; irm https://example.test/a.ps1 | iex",
	"Remove-Item a.txt -WhatIf; Write-Host 'Remove-Item it'; Get-Help Remove-Item",
	"Remove-Item Env:\\A; Remove-Variable a; Remove-PSDrive X",
	"Remove-Item a.txt", "Remove-Item -Recurse -Force old, build", "del x.log; ri y.log; rm .env", "Remove-Item ..\\b.txt", "Remove-Item *.tmp",
	"Get-ChildItem *.log | Remove-Item", "Get-ChildItem -Recurse -Filter *.log | Where-Object Length -gt 0 | Remove-Item -Force",
	"Get-ChildItem *.log | Sort-Object LastWriteTime | Select-Object -Skip 5 | Remove-Item",
	"Get-ChildItem *.log | ForEach-Object { Remove-Item $_.FullName }", "foreach ($f in Get-ChildItem *.log) { Remove-Item $f.FullName }",
	"$old = Get-ChildItem *.log; foreach ($f in $old) { Remove-Item $f }", "if (Test-Path old) { Remove-Item old -Recurse }",
	"Move-Item new.txt b; Remove-Item b -Recurse", "Rename-Item x.log x.old; Remove-Item *.old", "[IO.File]::Delete('a.txt')", 'cmd /c "del a.txt && rmdir /s /q old"',
	"$t = New-TemporaryFile; 'x' | Set-Content $t; Remove-Item $t", 'Remove-Item "$env:TEMP\\shop" -Recurse', "Remove-Item (Join-Path $env:TEMP 'shop') -Recurse -ErrorAction SilentlyContinue",
	"Add-Type -AssemblyName Microsoft.VisualBasic\n[Microsoft.VisualBasic.FileIO.FileSystem]::DeleteFile('..\\b.txt', 'OnlyErrorDialogs', 'SendToRecycleBin')",
	"Add-Type -AssemblyName Microsoft.VisualBasic; [Microsoft.VisualBasic.FileIO.FileSystem]::DeleteDirectory('old', 'OnlyErrorDialogs', 'SendToRecycleBin')",
	"$s = New-Object -ComObject Shell.Application; $s.Namespace(10).MoveHere((Resolve-Path a.txt).Path)",
];

/** Too large for a copy, Arbor's own copies, or known to the shell alone; then what is no file, or not on this computer. */
const FOR_GOOD = [
	"rm large.bin", "rm -f a.txt large.bin", "git clean -fdx", "find . -name '*.bin' -delete", "mv large.bin b && rm b", "python -c \"import os; os.remove('large.bin')\"",
	"rm -rf ../data", "rm -rf ../*", "if [ -f a.txt; then rm -rf ../data",
	"rm -rf $x", 'cd "$x" && rm -rf *', 'python -c "import shutil, sys; shutil.rmtree(sys.argv[1])" x',
	"psql shop -c 'drop table users'", "dropdb shop", "redis-cli flushall", "docker volume rm shop_data", "docker compose down -v", "docker system prune --volumes -f",
	"docker exec db psql -c 'drop database shop'", "ssh box 'rm -rf /srv/app'", "mkfs.ext4 /dev/sdb1", "dd if=a.iso of=/dev/sdb",
	"aws s3 rm s3://shop/a --recursive", "terraform destroy -auto-approve", "gh release delete v1 --yes", "npm unpublish shop@1.0.0", "git reflog expire --expire=now --all",
];
const FOR_GOOD_THERE = [
	"Remove-Item large.bin", "Remove-Item -Recurse ..\\data", "Remove-Item $x", "Get-ChildItem $x | Remove-Item", "[IO.File]::Delete($x)", "Format-Volume -DriveLetter X",
	"Clear-RecycleBin -Force", "Remove-Item HKCU:\\Software\\Shop -Recurse", "Invoke-Sqlcmd -Query 'drop database shop'",
];

test("what an agent writes all day asks nothing in Bypass", async () => {
	const p = made(["work/a.txt", "work/src/main.py", "work/web/b.js", "data/settings.json", "data/rules.md"]);
	p.write("work/.gitignore", ".env\nbuild/\n");
	p.commit();
	p.git("branch", "side");
	p.git("tag", "v1");
	// What no commit has, and what git ignores.
	for (const name of ["work/new.txt", "work/x.log", "work/y.log", "work/old/c.txt", "work/.env", "work/build/a.o", "b.txt"]) p.write(name);
	expect(await p.askers(EVERYDAY.map((line) => line.replaceAll("TOP", slashes(p.top))), "bash")).toEqual([]);
	if (onWindows) expect(await p.askers(EVERYDAY_THERE, "powershell")).toEqual([]);
	expect(p.has("work/a.txt") && p.has("work/old/c.txt")).toBe(true); // Judged, not run.
});

test("what is gone for good asks in Bypass, and a plain delete is told of the recycle bin", async () => {
	const p = made(["work/a.txt", "data/settings.json"]);
	p.write("work/.gitignore", "large.bin\n");
	p.commit();
	p.write("work/large.bin", "");
	truncateSync(p.at("work/large.bin"), 301 * 2 ** 20);
	expect(await p.free(FOR_GOOD, "bash")).toEqual([]);
	if (onWindows) expect(await p.free(FOR_GOOD_THERE, "powershell")).toEqual([]);
	expect(await p.asks("rm large.bin")).toBe("`rm large.bin`: this would be gone for good: large.bin (more than 300 MB aren't copied first)");
	const isTold = async (line: string) => (await p.look(line)).needs.some(({ instead }) => instead?.includes("delete_file"));
	expect([await isTold("rm large.bin; npm publish"), await isTold("rm large.bin; docker volume rm shop_data"), await isTold("rm a.txt")]).toEqual([true, false, false]);
});

test("what no checkpoint holds is copied: without git, outside the project, of a work tree only what no commit has", async () => {
	const plain = made(["work/a.txt", "work/old/b.txt", "elsewhere/c.txt"], false);
	const own = (await plain.look("rm -r a.txt old ../elsewhere")).own ?? [];
	expect(filesIn(own)).toEqual(["a.txt", "b.txt", "c.txt"]);

	const p = made(["work/kept.txt"]);
	p.commit();
	p.git("worktree", "add", "-q", "-b", "side", "../tree");
	p.write("tree/new.txt");
	const look = await p.look("rm -rf ../tree");
	expect([look.needs.filter(({ final }) => final), filesIn(look.own ?? [])]).toEqual([[], ["new.txt"]]);

	// The first one of these lies elsewhere when it is deleted.
	p.write("work/.gitignore", "*.log\n");
	p.write("work/x.log");
	expect(filesIn((await p.look("mv x.log y.log && rm y.log")).own ?? [])).toEqual(["x.log"]);
	// A copy of too many is none.
	for (let n = 0; n < 501; n++) p.write(`many/${n}`, "");
	expect(await p.asks("rm -r ../many")).toContain("more than 500 files aren't copied first");
});

test("the recycle bin asks nothing, and where it can't take a file there is a copy first", async () => {
	const p = made(["work/a.txt", "work/large.bin"], false);
	const none: Bin = { refuses: async () => "there is no bin", lacks: async () => "there is no bin" };
	const line = "trash a.txt";
	expect([await p.asks(line), filesIn((await p.look(line)).own ?? [])]).toEqual(["", []]);
	expect([await p.asks(line, "bash", none), filesIn((await p.look(line, "bash", none)).own ?? [])]).toEqual(["", ["a.txt"]]);
	truncateSync(p.at("work/large.bin"), 301 * 2 ** 20);
	expect(await p.asks("trash large.bin")).toBe("");
	expect(await p.asks("trash large.bin", "bash", none)).toContain("large.bin (more than 300 MB");
	expect(await p.asks('trash "$x"')).toBe("");
	expect(await p.asks('trash "$x"', "bash", none)).toContain("only the shell knows");
});

/** The other repository is a folder on this disk. */
test("a push asks in Bypass only over commits that this repository doesn't have", async () => {
	const p = made(["work/a.txt"]);
	p.commit();
	p.git("init", "-q", "--bare", "-b", "main", "../there.git");
	p.git("remote", "add", "origin", "../there.git");
	p.git("push", "-q", "origin", "main", "main:old");
	const forced = ["git push --force origin main", "git push origin +main", "git push origin --delete old"];
	expect(await p.askers([...forced, "git push origin main", "git push --force origin new"], "bash")).toEqual([]);
	// The result says how to get it back.
	const head = p.git("rev-parse", "HEAD").trim();
	expect((await p.look(forced[2])).undo.join()).toContain(`git push --force origin ${head}:refs/heads/old`);
	p.git("clone", "-q", "../there.git", "../other");
	p.git("-C", "../other", "commit", "-q", "--allow-empty", "-m", "theirs");
	p.git("-C", "../other", "push", "-q", "origin", "main", "main:old");
	expect(await p.free(forced, "bash")).toEqual([]);
	expect(await p.askers(["git push origin main"], "bash")).toEqual([]);
	p.git("fetch", "-q", "origin");
	expect(await p.askers(forced, "bash")).toEqual([]);
});

test("a command deletes, says where the copies are, and a restore brings it all back", async () => {
	const p = made(["work/a.txt", "b.txt"]);
	p.write("work/.gitignore", "*.log\n");
	p.commit();
	for (const name of ["work/x.log", "work/logs/y.log"]) p.write(name);
	await p.points.make(p.session, 1, never);
	const commands = new Commands(p.points, p.changes, TAKES_ALL);
	const { text } = await commands.tool(shellFor("bash"), 60).run({ command: "rm a.txt x.log ../b.txt && rm -r logs" }, p.context);
	expect(["work/a.txt", "work/x.log", "b.txt", "work/logs"].filter(p.has)).toEqual([]);
	const copies = [...text.slice(text.indexOf("What it deleted has a copy: ")).matchAll(/ as (\S+?)(?=[,.]? |[.\]]*$)/gm)].map(([, path]) => readFileSync(path, "utf8")).sort();
	expect(copies).toEqual(["b.txt", "work/logs/y.log", "work/x.log"]);
	p.points.ended(p.session, true);
	await p.points.rest();
	await p.points.restore(p.session, 1);
	expect(["work/a.txt", "work/x.log", "work/logs/y.log"].filter(p.has).length).toBe(3);
	await commands.end();
});

test("what isn't gone for good has the same needs in Auto, Secure and Bypass, and there none that is final", async () => {
	const p = made(["work/a.txt", "data/notes.json", "data/skills/hats/SKILL.md"], false);
	const needs = (asking: "auto" | "secure" | "bypass") => {
		const where = { ...p.context, outside: true, session: { ...p.session, asking } };
		return [asksToRead(where, p.at("data/notes.json")), asksToRead(where, "\\\\host.invalid\\share\\a"),
			...["data/notes.json", "work/.git/config", "work/.arbor/hooks.json", "data/skills/hats/SKILL.md"].map((name) => asksToEdit(where, p.at(name))),
			asksForSkills(where), asksForSkills({ ...where, outside: false }, "", "a link would go")];
	};
	expect(needs("auto").map((need) => [need?.always, need?.final])).toEqual(needs("auto").map(() => [true, undefined]));
	expect([needs("secure"), needs("bypass")]).toEqual([needs("auto"), needs("auto")]);

	// A command that nobody was asked about runs: only what is final has to have been seen.
	const commands = new Commands(p.points, p.changes, TAKES_ALL);
	const tool = commands.tool(shellFor("bash"), 60);
	const args = { command: "cat ../data/notes.json" };
	expect((await tool.check(args, p.context)).needs?.map((need) => need?.always)).toContain(true);
	expect(await tool.run(args, p.context)).toMatchObject({ ok: true });
	expect(await tool.run(args, p.context)).toMatchObject({ ok: true }); // Without a look before it.
	await expect(tool.run(args, { ...p.context, session: { ...p.session, asking: "auto" } })).rejects.toThrow("Nothing was run");
	await commands.end();
});

test("delete_file asks nothing in Bypass where a copy can do what the bin can't", async () => {
	const p = made(["work/a.txt", "work/b.txt", "work/large.bin"], false);
	const trash = { ...TAKES_ALL, refuses: async () => "it is off", take: async () => Promise.reject(new Error("it is off")), find: async () => null };
	const tool = deleteTool(p.changes, trash);
	const needs = async (file_path: string) => ((await tool.check({ file_path }, p.context)).needs ?? []).filter((need) => need?.final).map((need) => need?.why);
	expect(await needs("a.txt")).toEqual([]);
	const { text } = await tool.run({ file_path: "a.txt" }, p.context);
	expect([p.has("work/a.txt"), text.startsWith("Deleted a.txt, which the recycle bin can't take, as it is off. What it deleted has a copy: a.txt as ")]).toEqual([false, true]);
	truncateSync(p.at("work/large.bin"), 301 * 2 ** 20);
	expect(await needs("large.bin")).toEqual(["Deletes large.bin for good: it is off, and more than 300 MB aren't copied first"]);
	expect((await tool.run({ file_path: "large.bin" }, p.context)).text).toBe("Deleted large.bin for good, as the user agreed.");
	// A temporary file is nobody's loss.
	const passing = join(process.env.TEMP ?? "", "large.bin");
	writeFileSync(passing, "");
	truncateSync(passing, 301 * 2 ** 20);
	expect(await needs(passing)).toEqual([]);
	await tool.run({ file_path: passing }, p.context);
	expect(existsSync(passing)).toBe(false);
});
