/** Nothing here touches a network: the names are made up, and what is tested is that nobody looks there before the yes. */

import { beforeAll, expect, test } from "bun:test";
import { mkdirSync, realpathSync, statSync, symlinkSync, writeFileSync } from "node:fs";
import { createServer } from "node:net";
import { basename, join } from "node:path";
import { madeUpContext, tempFolder } from "../testing";
import { Skills } from "./ask";
import { Changes } from "./changes";
import { OwnCheckpoints } from "./checkpoints";
import { deleteTool } from "./delete";
import { editTool } from "./edit";
import { farPaths } from "./far";
import { entryAt, foundAt, isFolder, onWindows, pathOf, realPath } from "./files";
import { lookAt } from "./guard";
import { projectFolders, rulesIn } from "./ignore";
import { type Copies, foldersOfGit } from "./losses";
import { asksToEdit, asksToRead, isGuarded } from "./places";
import { readTool } from "./read";
import type { Shell } from "./reading";
import { endWorkers, findTool, searchTool } from "./search";
import { type Step, stepsOf } from "./steps";
import { OwnWorkspace } from "./workspace";

const LEADS: Partial<Record<Shell, string[]>> = {
	bash: [
		"cat //h1/s/a", "cat \\\\\\\\h1\\\\s", "cat '\\\\h1\\s\\a'", "cat < //h1/s/a", "ls > //h1/s/a",
		"python x.py < //h1/s/a", "python //h1/s/a.py", "node -e \"fs.readFileSync('//h1/s/a')\"", "docker exec web cat //h1/s/*", "docker exec web cat < //h1/s/a", "docker run -v //h1/s:/x web", "adb push //h1/s/a /x", "bazel build //h1.example/s", "bazel build \\\\\\\\h1\\\\s", "find //h1/s -name a", "xmllint --xpath //a/b \\\\\\\\h1\\\\s", "node -e \"x('\\\\\\\\\\\\\\\\h1\\\\\\\\s')\"", "python - <<E\nopen(r'\\\\h1\\s')\nE", "for f in //h1/s/*; do cat $f; done",
		"ls //h1", "cd //h1/s && ls", "curl file://h1/s/a", "curl file:////h1/s/a", "grep x //h1/s/a", "grep -f //h1/s/a b",
		"grep --exclude-from //h1/s/a b c", "git -C //h1/s status", "git clone file://h1/s/a", "git clone //h1/s/a",
		"foo --file=//h1/s/a", "gcc -I//h1/s a.c", "cat '\\\\?\\UNC\\h1\\s\\a'", "bash -c 'cat //h1/s/a'", "curl -T a @//h1/s",
		// Without quotes for any program, git too.
		"python x.py //h1/s/a", "foo --config //h1/s/a", "openssl x509 -in //h1/s/a", "npm install //h1/s/a", "jq . //h1/s/a", "test -f //h1/s/a", "A=//h1/s/x", "GIT_DIR=//h1/s git log", "find . -newer //h1/s/a", "docker build //h1/s/a",
		"git add //h1/s/a", "git --git-dir=//h1/s log", "git diff --no-index a //h1/s/b", "git -c core.hooksPath=//h1/s commit -m x", "git --git-dir='\\\\h1\\s' log", "git status '\\\\h1\\s'", "foo //h1/\"s s\"/a", "cat '//home/s/a'",
		"node -e \"import('//h1/s/a.js')\"", "python -c \"sqlite3.connect('//h1/s/a.db')\"",
	],
	cmd: [
		"type \\\\h1\\s\\a", "dir \\\\h1", "findstr /g:\\\\h1\\s\\a x b.txt", "findstr x \\\\h1\\s\\a",
	],
	powershell: [
		"gc -LiteralPath //h1/s/a", "foo -Path //h1/s/a", "gc \\\\h1\\s\\a", "[IO.File]::ReadAllText('\\\\h1\\s\\a')", "$x='\\\\h1\\s'", "gc FileSystem::\\\\h1\\s\\a",
		"sls -Path \\\\h1\\s\\a x", "sls x \\\\h1\\s\\a", "gc -Path:\\\\h1\\s\\a", "gc \"\\\\$server\\c$\\a\"", "dir a,\\\\h1\\s",
		"& '\\\\h1\\s\\a.exe'", "gc //h1/s/a", "& '//h1/s/a.exe'", "foo //h1/s/a", "git add \\\\h1\\s\\a", "git --git-dir=\\\\h1\\s log", "git diff --no-index a \\\\h1\\s\\b",
		"[IO.File]::ReadAllText('//h1/s/a')", "[System.IO.Directory]::GetFiles(\"//h1/s\")", "New-Object System.IO.StreamReader('//h1/s/a')", "[Reflection.Assembly]::LoadFrom('//h1/s/a.dll')", "[IO.File]::Copy('a', '//h1/s/a')",
	],
};
const STAYS: Partial<Record<Shell, string[]>> = {
	bash: [
		// What is only spelled like it: a path for the other side, an XPath, a text.
		"docker exec -it web //bin/bash", "docker exec web ls //app/src", "docker exec web cat //data/x", "adb shell ls //sdcard/Download", "bazel build //src/app:all", "pants test //src/x", "docker run --rm -v \"$PWD\":/w -w //w/x node:22 npm test", "kubectl exec pod -- //bin/sh -c 'ls'",
		"ssh ana@example.com ls //srv/www", "docker exec web cat //etc/hosts", "ssh ana@example.com tail //var/log/a", "xmllint --xpath '//project/version' pom.xml", "xmlstarlet sel -t -v \"//dependency/artifactId\" pom.xml",
		"git log -S'//server/api' --oneline", "git log -G '//server/api'", "git grep '//server/api'", "find . -name '*.ts' -exec grep -l '//TODO/later' {} +",
		"npm run test -- --grep \"//api/users\"", "x='//a/b'; echo $x", "node -e \"fetch('//cdn.x.test/a.js')\"",
		"python -c \"print(tree.xpath('//project/version'))\"", "jq -r '\"//a/b\"' a.json", "curl https://example.com/a//b/c", "cmd //c dir", "taskkill //F //PID 12", "xcopy //e/y a b", "docker run -v //c/work:/app x",
		"rg \"//nolint\" src", "grep -rn \"//foo/bar\" src", "grep -e '//foo/bar' src", "foo --xpath='//a/b'",
		"echo '//foo/bar'", "git commit -m '//foo/bar x'", "sed 's//foo/g' a", "git clone https://x.com/a.git",
		"findstr //s //i foo a", "node -e 'a.split(\"\\\\n\\\\n\")'", "awk '//foo/ {print}' a",
		"curl file://localhost/c:/a file:///c:/a", "ls C://work/a", "foo > /dev/null", "cat <<E > a.md\n//foo/bar \\\\h\\s\nE",
	],
	cmd: [
		"type a > nul",
	],
	powershell: [
		"Select-Xml -Path pom.xml -XPath '//project/version'", "[xml](gc pom.xml) | Select-Xml '//dependency/artifactId'", "$x = '//a/b'", "$doc.SelectNodes('//a/b')", "foo '//a/b'", "\"//comment/x\" | Out-File -Append a.txt",
		"'\\\\server\\share' -match 'x'", "$a -replace '//a/b','/'", "docker exec web ls //app/src",
		"ls | ? { $_.FullName -notmatch '\\\\node_modules\\\\bin' }", "gc a | sls '\\\\bin\\\\Debug'",
		"$a -replace '\\\\xx\\\\yy','\\\\zz\\\\y'", "gc 'C:\\\\work\\\\a'", "gc HKLM:\\\\Software\\\\a",
		"[IO.Directory]::GetFiles('\\\\.\\pipe\\')", "$a.Split('\\\\')", "gc '\\\\?\\C:\\work\\a'",
	],
};
const copies: Copies = { now: async () => "", without: async (_, paths) => paths.map(() => null) };
const context = madeUpContext();
const { folder } = context.session;
const FAR = "\\\\made-up.invalid\\share";
let hasLinks = false;

beforeAll(() => {
	mkdirSync(join(folder, "web"));
	writeFileSync(join(folder, "web/a.txt"), "word");
	try {
		// With its kind given, Node doesn't look at what a link leads to.
		symlinkSync(`${FAR}\\a.txt`, join(folder, "file.txt"), "file");
		symlinkSync(FAR, join(folder, "linked"), "dir");
		symlinkSync(join(folder, "linked"), join(folder, "twice"), "dir");
		symlinkSync(join(folder, "round"), join(folder, "round"), "dir");
		symlinkSync(join(folder, "web"), join(folder, "near"), "dir");
		hasLinks = true;
	} catch {} // Not every system lets us.
});

test.skipIf(!onWindows)("a command that names another computer asks, in Bypass too, also when it only reads", async () => {
	const reaches = async (line: string, shell: Shell) =>
		(await lookAt(line, shell, context, copies)).needs.filter(({ why, always }) => always && why.startsWith("Reaches for another computer")).length;
	for (const [shell, lines] of Object.entries(LEADS) as [Shell, string[]][]) for (const line of lines) expect(await reaches(line, shell), `${shell}: ${line}`).toBe(1);
	for (const [shell, lines] of Object.entries(STAYS) as [Shell, string[]][]) for (const line of lines) expect(await reaches(line, shell), `${shell}: ${line}`).toBe(0);
	expect((await lookAt("cat //h1/s/a", "bash", context, copies)).needs[1]).toEqual({ why: "Reaches for another computer, which may be told who the user is: //h1/s/a", always: true, beyond: true });
}, 30_000);

test.skipIf(!onWindows)("the session's own folder may be on another computer", () => {
	const away = madeUpContext({ folder: `${FAR}\\hats` });
	const own = `${FAR}\\hats\\web\\a.txt`;
	expect(asksToRead(away, own)).toBeNull();
	expect(asksToRead(away, pathOf(folder, "//MADE-UP.invalid/share/hats/a"))).toBeNull();
	expect(asksToRead(away, pathOf(folder, "\\\\?\\UNC\\made-up.invalid\\share\\hats\\a"))).toBeNull();
	expect(asksToEdit(away, own)).toMatchObject({ why: "Changes files", again: { keys: ["edit"] } });
	expect(asksToEdit(away, `${FAR}\\hats\\.git\\config`)).toEqual({ why: "Changes a file of git's own, which can start programs: .git/config", always: true });
	expect(isGuarded(away, `${FAR}\\hats\\.arbor\\hooks.json`)).toBe(true);
	for (const other of [`${FAR}\\cats\\a`, `${FAR}\\hats\\..\\a`, "\\\\other.invalid\\share\\hats\\a", `${FAR}\\hats\\nul`]) {
		expect(asksToRead(away, pathOf(folder, other))).toMatchObject({ always: true });
		expect(asksToEdit(away, pathOf(folder, other))).toMatchObject({ always: true });
	}
	const { steps } = stepsOf("cat //made-up.invalid/share/hats/a //made-up.invalid/share/b", "bash", away.session.folder);
	expect(farPaths(steps)).toEqual(["//made-up.invalid/share/b"]);
});

test.skipIf(!onWindows)("a link that leads to another computer asks, and nobody looks there before", async () => {
	if (!hasLinks) return;
	const at = (name: string) => join(folder, name);
	expect([realPath(at("file.txt")), realPath(at("linked/x")), realPath(at("twice/x"))]).toEqual([`${FAR}\\a.txt`, `${FAR}\\x`, `${FAR}\\x`]);
	expect(realPath(at("near/a.txt"))).toBe(realPath(at("web/a.txt")));
	expect([foundAt(at("file.txt")), entryAt(at("twice/x")), isFolder(at("linked"))]).toEqual([undefined, undefined, false]);
	expect(entryAt(at("linked"))?.isSymbolicLink()).toBe(true);
	expect(foundAt(at("near/a.txt"))?.size).toBe(4);
	expect(realPath(at("round/x"))).toContain("round");
	for (const name of ["file.txt", "linked/x", "twice/x"]) {
		expect(asksToRead(context, at(name)), name).toMatchObject({ always: true });
		expect(asksToRead(context, at(name))?.why, name).toContain("which leads to \\\\made-up.invalid");
		expect(asksToEdit(context, at(name)), name).toMatchObject({ always: true });
	}
	const changes = new Changes(tempFolder());
	const trash = { lacks: async () => null, refuses: async () => null, take: async () => {}, find: async () => null };
	const always = async (needs: Promise<{ needs?: { always?: boolean }[] }> | { needs?: { always?: boolean }[] }) => (await needs).needs?.some((need) => need.always);
	expect(await always(readTool(changes).check({ file_path: "twice/x" }, context))).toBe(true);
	expect(await always(editTool(changes).check({ file_path: "file.txt", old_string: "a", new_string: "b" }, context))).toBe(true);
	expect(await always(deleteTool(changes, trash).check({ file_path: "linked/x" }, context))).toBe(true);
	expect(await always(searchTool.check({ pattern: "a", path: "linked" }, context))).toBe(true);
	expect(await always(findTool.check({ pattern: "twice/*.ts" }, context))).toBe(true);
	// A search of the folder leaves such a link out.
	expect((await searchTool.run({ pattern: "word" }, context)).text).toBe("1 match in 1 file.\nweb/a.txt:1: word");
	endWorkers();
	for (const line of ["cat linked/x", "cat twice/*", "cat < file.txt", "cd linked && git push", "foo twice/x"]) {
		expect((await lookAt(line, "bash", context, copies)).needs.some((need) => need.always), line).toBe(true);
	}
	const workspace = new OwnWorkspace(new OwnCheckpoints(tempFolder(), changes), new Skills([]));
	expect(await workspace.exist(folder, ["file.txt", "linked/x.png", "web/a.txt", `${FAR}\\a.png`])).toEqual([null, null, at("web/a.txt"), null]);
	const other = tempFolder();
	symlinkSync(`${FAR}\\rules`, join(other, ".gitignore"), "file");
	mkdirSync(join(other, ".arbor/skills"), { recursive: true });
	symlinkSync(`${FAR}\\skill`, join(other, ".arbor/skills/one"), "dir");
	expect(rulesIn(other)).toBeNull();
	expect(new Skills([]).all(other)).toEqual([]);
}, 30_000);

test.skipIf(!onWindows)("nobody touches what a link leads to, however it is written and however many there are", async () => {
	if (!hasLinks) return;
	// A pipe of this computer stands for the other one: Windows writes a link to it alike, and it tells who touches it.
	let touched = 0;
	const pipe = `\\\\.\\pipe\\arbor-test-${process.pid}`;
	const server = createServer((socket) => {
		touched++;
		socket.on("error", () => {}).end();
	});
	await new Promise<void>((ready) => server.listen(pipe, ready));
	const own = madeUpContext();
	const at = (name: string) => join(own.session.folder, name);
	const soon = () => new Promise((done) => setTimeout(done, 100));
	try {
		mkdirSync(at("deep"));
		writeFileSync(at("a.txt"), "word");
		symlinkSync(pipe, at("p"), "file");
		symlinkSync("..\\p", at("deep/0"), "file");
		for (let n = 1; n < 60; n++) symlinkSync(at(`deep/${n - 1}`), at(`deep/${n}`), "file");
		// `\\\\host` alone, and the long way to write a share.
		symlinkSync("\\\\made-up.invalid", at("host"), "dir");
		symlinkSync("\\\\?\\UNC\\made-up.invalid\\share", at("long"), "dir");
		statSync(at("p"), { throwIfNoEntry: false });
		await soon();
		expect(touched).toBeGreaterThan(0); // So it does tell.
		touched = 0;
		for (const name of ["p", "deep/0", "deep/38", "deep/39", "deep/59", "host", "long/a"]) {
			expect(asksToRead(own, at(name)), name).toMatchObject({ always: true });
			expect(asksToEdit(own, at(name)), name).toMatchObject({ always: true });
			expect(foundAt(at(name)), name).toBeUndefined();
			entryAt(at(name));
			for (const line of [`cat ${name}`, `cp a.txt ${name}`, `echo x > ${name}`, `cat ${name}/../x`]) {
				expect((await lookAt(line, "bash", own, copies)).needs.some((need) => need.always), line).toBe(true);
			}
		}
		// By a pattern, too, however deep it goes.
		mkdirSync(at("web"));
		symlinkSync(FAR, at("web/away"), "dir");
		for (const line of ["cat */*/secret.txt", "ls */*", "head */*/*", "wc -l */*.txt", "cat **/secret.txt", "ls **", "ls */* | sort"]) {
			expect((await lookAt(line, "bash", own, copies)).needs.some(({ why, always }) => always && why.includes("another computer")), line).toBe(true);
		}
		expect((await lookAt("cat **/*.ts", "bash", own, copies)).needs.length).toBeGreaterThan(0);
		expect(realPath(at("long/a"))).toBe(`${FAR}\\a`);
		mkdirSync(at("other"));
		symlinkSync(pipe, at("other/.git"), "dir");
		expect(projectFolders(at("other"))).toEqual([at("other")]);
		expect((await lookAt("rm -r other", "bash", own, copies)).needs.map(({ why }) => why).join()).toContain("a git repository is in it");
		expect((await searchTool.run({ pattern: "word" }, own)).text).toBe("1 match in 1 file.\na.txt:1: word");
		expect((await findTool.run({ pattern: "**/*" }, own)).text).toBe("a.txt");
		await soon();
		expect(touched).toBe(0);
	} finally {
		endWorkers();
		server.close();
	}
}, 30_000);

if (onWindows) test("what a command writes to a share goes out, what it reads or deletes there doesn't", async () => {
	const at = "//made-up.invalid/share";
	const lines: [Shell, string[], string[]][] = [
		["bash", [`cp a.txt ${at}/x`, `cp -r . ${at}`, `cp -t ${at} a.txt`, `mv a.txt ${at}/x`, `ls > ${at}/x`, `ls >> ${at}/x`, `echo a | tee ${at}/x`, `curl -o ${at}/x https://example.com`, `robocopy web ${at}/web /E`, `rsync -a web/ ${at}/web`],
			[`cat ${at}/x`, `cp ${at}/x .`, `mv ${at}/x .`, `rm ${at}/x`, `grep a ${at}/x > b.txt`, `robocopy ${at}/web web /E`, `ls ${at}`, "cp a.txt b.txt"]],
		["powershell", [`Copy-Item a.txt ${at}/x`, `Copy-Item a.txt -Destination ${at}`, `Set-Content ${at}/x a`, `'a' | Out-File ${at}/x -Append`, `Move-Item a.txt ${at}`], [`Get-Content ${at}/x`, `Copy-Item ${at}/x .`, `Remove-Item ${at}/x`]],
	];
	for (const [shell, sent, others] of lines) for (const line of [...sent, ...others])
		expect((await lookAt(line, shell, context, copies)).to ?? [], line).toEqual(sent.includes(line) ? [at] : []);
	// In a session that is there itself it goes nowhere.
	const own = { ...context, session: { ...context.session, folder: `${FAR}\\hats` } };
	expect((await lookAt("cp a.txt b.txt", "bash", own, copies)).to).toBeUndefined();
});

test("up over a link both are looked at: from where it leads, and from where it stands", async () => {
	if (!hasLinks && onWindows) return;
	const own = madeUpContext();
	const at = (name: string) => join(own.session.folder, name);
	mkdirSync(at("web/deep"), { recursive: true });
	for (const name of ["b.txt", "web/b.txt"]) writeFileSync(at(name), "b");
	const away = tempFolder();
	mkdirSync(join(away, "in"));
	writeFileSync(join(away, "b.txt"), "b");
	symlinkSync(at("web/deep"), at("near"), "junction");
	symlinkSync(join(away, "in"), at("away"), "junction");
	const real = (name: string) => realpathSync.native(at(name));
	const [byName, byLink] = [real("b.txt"), real("web/b.txt")];
	mkdirSync(at("web/more"));
	writeFileSync(at("web/more/b.txt"), "b");
	const cases: [string, Shell, string[]][] = [
		// Which one it is depends on the program: `rm` of Unix or one of Windows.
		["rm near/../b.txt", "bash", [byName, byLink]], ["echo x > near/../b.txt", "bash", [byName, byLink]], ["cd near; rm ../b.txt", "bash", [byName, byLink]],
		["rm near/../more/b.txt", "bash", [real("web/more/b.txt")]], ["Remove-Item near/../b.txt", "powershell", [byName, byLink]], ["del near\\..\\b.txt", "cmd", [byName, byLink]],
		["cd near && echo x > ../b.txt", "bash", [byName, byLink]], ["cd near && Remove-Item ../b.txt", "powershell", [byName, byLink]],
		// `cd` goes by the name when there is such a folder, but for `-P`, `-eP` and `set -P`.
		["cd near; cd ..; rm b.txt", "bash", [byName, byLink]], ["cd -LP near/.. && rm b.txt", "bash", [byName, byLink]], ["cd near/../more && rm b.txt", "bash", [real("web/more/b.txt")]],
		// Over an ordinary folder there is one.
		["rm web/../b.txt", "bash", [byName]], ["rm ./web/more/../../b.txt", "bash", [byName]], ["cd web/more; rm ../b.txt", "bash", [byLink]], ["cd web/../web && rm b.txt", "bash", [byLink]],
		["cd web && npm run build && rm ../b.txt", "bash", [byName]], ["cd web; npm ci; cd ..; rm b.txt", "bash", [byName]], ["mkdir -p new/a && rm new/a/../../b.txt", "bash", [byName]],
		["mkdir new && cd new && cmake .. && rm ../b.txt", "bash", [byName]], ["cd web && ln -s ../a c && cd .. && rm b.txt", "bash", [byName]],
		["rm -f web/x && ln -s ../y web/x && ln -s ../z . && cd web && rm ../b.txt", "bash", [byName]],
		["git clone https://example.com/hats.git && cd hats && npm ci && cd .. && rm b.txt", "bash", [byName]],
	];
	for (const [line, shell, files] of cases) if (onWindows || shell !== "cmd") {
		const look = await lookAt(line, shell, own, copies);
		expect(look.copy.map((path) => realpathSync.native(path)).sort(), `${shell}: ${line}`).toEqual(files);
		expect(look.needs.some(({ always }) => always), `${shell}: ${line}`).toBe(false);
	}
	// Where a link may be that nobody sees yet, it asks.
	for (const [line, shell] of [
		["rm -rf n*r/../b.txt", "bash"], ["rm -rf none/../b.txt", "bash"], ["cd none && rm ../b.txt", "bash"], [`ln -s ${away} l && rm -rf l/../b.txt`, "bash"],
		[`ln -s ${away} l && rm -rf l*/../b.txt`, "bash"], [`ln -s ${away} l; cd l; rm ../b.txt`, "bash"], [`rm -r web && ln -s ${away} web && cd web && rm ../b.txt`, "bash"],
		["cmd //c 'mklink /J l C:\\other\\deep' && rm -rf l/../b.txt", "bash"], ["pwsh -c 'New-Item -ItemType Junction l -Target C:/other' && rm -rf l/../b.txt", "bash"],
		[`ln -s ${away} web && rm -rf web/${basename(away)}/../b.txt`, "bash"], ["node make.js && rm -rf web/../b.txt", "bash"], ["node make.js && rm -rf l/../b.txt", "bash"], ["cd near; rm near/../../b.txt", "bash"],
		["New-Item -ItemType Junction l -Target C:/other; Remove-Item l/../b.txt", "powershell"],
	] as [string, Shell][]) expect((await lookAt(line, shell, own, copies)).needs.some(({ always }) => always), `${shell}: ${line}`).toBe(true);
	const inGit = (line: string) => foldersOfGit(stepsOf(line, "bash", own.session.folder).steps.at(-1) as Step).map((path) => realpathSync.native(path));
	expect(inGit("cd near && git -C .. push")).toEqual([real("."), real("web")]);
	expect(inGit("git -C web/.. push")).toEqual([real(".")]);
	expect(inGit("git -C near/.. push")).toEqual([real("."), real("web")]);
	// Lines that only read, too: from a link to the project itself it goes out of it.
	symlinkSync(own.session.folder, at("self"), "junction");
	const asks = async (line: string) => (await lookAt(line, "bash", own, copies)).needs.map(({ why }) => why);
	expect(await asks("cd web; cat ../b.txt")).toEqual([]);
	expect((await asks("cd self; cat ../b.txt")).join()).toContain("Reads outside");
	expect((await asks("cd near; cd ..; cat ../b.txt")).join()).toContain("Reads outside");
	// One that must not go counts, whichever of the two it is.
	mkdirSync(at("kept/deep"), { recursive: true });
	writeFileSync(at("kept/c.txt"), "c");
	symlinkSync(at("kept/deep"), at("deep"), "junction");
	const some: Copies = { ...copies, without: async (_, paths) => paths.map((path) => (path.includes("kept") ? "git ignores it" : null)) };
	for (const line of ["cd deep; rm ../c.txt", "rm deep/../c.txt"]) {
		expect((await lookAt(line, "bash", own, some)).needs.some(({ why, always }) => always && why.includes("kept/c.txt")), line).toBe(true);
	}
	for (const line of ["cat away/../b.txt", "cd away && cat ../b.txt"]) {
		expect((await lookAt(line, "bash", own, copies)).needs.map(({ why }) => why), line).toContain(`Reads outside this session's folder: ${realpathSync.native(join(away, "b.txt"))}`);
	}
});
