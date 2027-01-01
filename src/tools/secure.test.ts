import { beforeAll, expect, test } from "bun:test";
import { execFileSync } from "node:child_process";
import { mkdirSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { madeUpContext, tempFolder } from "../testing";
import { onWindows, slashes } from "./files";
import { lookAt } from "./guard";
import { asksToEdit, asksToRead } from "./places";
import type { Shell } from "./reading";
import { walk } from "./walk";
import { webTool } from "./web";

const context = madeUpContext({ asking: "secure" });
const { folder } = context.session;
const elsewhere = slashes(join(homedir(), "arbor-made-up-file"));
/** Refused, asked, or neither. */
const does = async (line: string, shell: Shell = "bash") => {
	const { needs } = await lookAt(line, shell, context, { now: async () => "", without: async (_, paths) => paths.map(() => null) });
	return needs.some(({ beyond }) => beyond) ? "refused" : needs.length ? "asks" : "runs";
};
const all = async (lines: string[], shell?: Shell) => Object.fromEntries(await Promise.all(lines.map(async (line) => [line, await does(line, shell)])));
const each = (lines: string[], what: string) => Object.fromEntries(lines.map((line) => [line, what]));

beforeAll(() => {
	mkdirSync(join(folder, "src"), { recursive: true });
	for (const name of ["a.txt", "src/b.ts"]) writeFileSync(join(folder, name), name);
	execFileSync("git", ["init", "-b", "main"], { cwd: folder, stdio: "pipe" });
	execFileSync("git", ["remote", "add", "origin", "https://github.com/ana/hats.git"], { cwd: folder, stdio: "pipe" });
});

test("in Secure a command that names an address is refused: the web, this computer's servers and its network", async () => {
	const lines = [
		"curl https://example.com/a", "curl example.com", "curl -s localhost:3000", "wget http://192.168.1.1/x", "ssh ana@example.com ls", "ping 10.0.0.7", "nc example.com 80",
		"git clone https://github.com/ana/hats", "git push origin main", "git remote add x git@github.com:ana/hats.git", "npm publish", "npm install https://example.com/a.tgz",
		"node -e \"fetch('http://localhost:3000')\"", "API=http://127.0.0.1:80 npm test", "npm run dev -- --host 0.0.0.0", "npm test && curl http://[::1]:3000", "echo x > /dev/tcp/127.0.0.1/80",
		"python - <<'E'\nimport urllib.request\nurllib.request.urlopen('http://localhost')\nE",
	];
	expect(await all(lines)).toEqual(each(lines, "refused"));
	const shell = ["irm http://localhost:3000", "iwr example.com", "Test-NetConnection 10.0.0.7"];
	expect(await all(shell, "powershell")).toEqual(each(shell, "refused"));
});

test("in Secure a command that names a path out of the project is refused, whatever was allowed before", async () => {
	context.host.yes.add(`${context.session.id} read:${homedir()}`);
	const lines = [
		`cat ${elsewhere}`, "ls ..", "cat ~/.ssh/config", "cd .. && npm test", "cd ~ && npm test", `cp a.txt ${elsewhere}`, `echo x > ${elsewhere}`, "echo x > ../new.txt", "mkdir ../new", "rm ../x",
		"npm run build --out=../x", `tar czf a.tgz ${elsewhere}`, "sed -i s/a/b/ ../a.txt", "arbor -p hello",
	];
	expect(await all(lines)).toEqual(each(lines, "refused"));
	if (onWindows) expect(await does("cat //server/share/a")).toBe("refused");
});

test("in Secure the lines that run without a question stay in the project, too: patterns, braces, links, pipes, variables", async () => {
	const there = tempFolder();
	writeFileSync(join(there, "c.txt"), "c");
	symlinkSync(there, join(folder, "way"), "junction");
	try {
		const lines = [
			"echo ~/.ssh/*", "printf %s ../there/*", "ls; echo ../[a-z]*", "echo $HOME/.none/*", "echo \"$HOME\"/*", "echo {~,..}/*", "echo src/../../there/*", "basename ../there/*", "true ../there/*", "ls way/", "cat way/c.txt", "cat wa*/c.txt",
			"grep -r x way/", "cd way; ls", "cat a.txt; cat ../b.txt; echo \"exit $?\"", "cat a.txt | head -5 ../b.txt", "git -C .. status", "head -5 < ../b.txt", "ls | xargs -I{} cat ../{}", "wc -l {a.txt,../b.txt}",
		];
		expect(await all(lines)).toEqual(each(lines, "refused"));
		const shell = [
			"Get-Content ..\\b.txt | Select-String x", "gci .. | Get-Content", "gci ~ -Name | sort", "Import-Csv ..\\a.csv | Get-Content", "gci way | sls x", "gc a.txt; $x = gc ../b.txt", "Get-Item .. | gci",
			"gc list.txt | Copy-Item -Destination ..\\web",
		];
		expect(await all(shell, "powershell")).toEqual(each(shell, "refused"));
	} finally {
		rmSync(join(folder, "way"));
	}
	const runs = ["cat a.txt | head -5; echo \"exit $?\"", "ls src/*", "wc -l {a.txt,src/b.ts}", "cd src; ls", "git log | head -3"];
	expect(await all(runs)).toEqual(each(runs, "runs"));
	expect(await does("Get-Content $HOME/.ssh/config", "powershell")).toBe("asks"); // Where that leads isn't told here.
	const shown = ["git log | Select-String x", "gci src | % FullName | gc", "gci src -Name | sort | measure"];
	expect(await all(shown, "powershell")).toEqual(each(shown, "runs"));
});

test("in Secure the work in the project goes on as in Auto: files, tests, git without a server", async () => {
	const reads = ["ls", "cat a.txt", "git status", "git log --oneline", "git diff", "grep -r http://localhost src", "rg localhost src"];
	expect(await all(reads)).toEqual(each(reads, "runs"));
	const asks = [
		"npm test", "bun test src", "npm run build", "git add a.txt", "git commit -m 'See https://example.com/1'", "git switch -c new", "echo http://localhost > a.txt", "sed -i /b/d a.txt", "mkdir -p src/new", "cp a.txt b.txt",
		"node src/b.ts > /dev/null", "cat > c.md <<'E'\nSee https://example.com\nE",
	];
	expect(await all(asks)).toEqual(each(asks, "asks"));
});

test("in Secure what can't be told asks each time, also where the user allowed all commands", async () => {
	context.host.yes.add(`${context.session.id} commands`);
	const lines = ["curl $URL", "cat $(node a.js)", "python -c 'import a; a.go()'"];
	expect(await all(lines)).toEqual(each(lines, "asks"));
	// A yes for a named one counts, as in Auto.
	const { needs } = await lookAt("npm test", "bash", context, { now: async () => "", without: async () => [] });
	expect(needs.map(({ again }) => again?.keys)).toEqual([["command:npm test"]]);
});

test("in Secure a file outside is refused by the file tools, and one that the user gave or in the folder isn't", async () => {
	expect(asksToRead(context, join(folder, "a.txt"))).toBeNull();
	expect(asksToEdit(context, join(folder, "a.txt")).beyond).toBeUndefined();
	const allowed = tempFolder();
	const other = join(allowed, "x");
	context.host.yes.add(`${context.session.id} edit:${allowed}`);
	for (const path of [other, join(context.host.data, "settings.json"), join(context.host.data, "connectors", "a.ts")]) {
		expect([path, asksToRead(context, path)?.beyond, asksToEdit(context, path).beyond]).toEqual([path, true, true]);
	}
	context.host.files.push(other);
	expect(asksToRead(context, other)).toBeNull();
});

test("what signs the user in to a subscription is read only after a question, in Bypass too, and from a folder above Arbor's as well", async () => {
	const home = tempFolder();
	const data = join(home, ".arbor");
	const [file, other] = [join(data, "accounts", "0123456789abcdef01234567", ".credentials.json"), join(data, "settings.json")];
	mkdirSync(join(file, ".."), { recursive: true });
	for (const path of [file, other]) writeFileSync(path, "made-up");
	writeFileSync(join(data, "accounts", ".gitignore"), "*\n");
	for (const where of [home, folder]) {
		const plain = madeUpContext({ asking: "bypass", folder: where });
		const at = { ...plain, host: { ...plain.host, data } };
		expect(asksToRead(at, file)).toMatchObject({ always: true, beyond: true, final: true });
		expect(asksToEdit(at, file)).toMatchObject({ always: true, beyond: true });
		for (const line of [`cat "${slashes(file)}"`, `cp "${slashes(file)}" a.txt`, `cat "${slashes(file)}" > a.txt`, `CLAUDE_CONFIG_DIR="${slashes(join(file, ".."))}" claude -p hi`,
			`cd "${slashes(data)}" && tar cf a.tar accounts`, "python -c \"open(Path.home() / '.arbor' / 'accounts' / 'a')\""]) {
			const { needs } = await lookAt(line, "bash", at, { now: async () => "", without: async (_, paths) => paths.map(() => null) });
			expect([line, needs.some(({ final }) => final)]).toEqual([line, true]);
		}
		// Nothing else of Arbor's asks in Bypass, as before.
		expect((await lookAt(`cp "${slashes(other)}" a.txt`, "bash", at, { now: async () => "", without: async (_, paths) => paths.map(() => null) })).needs).toEqual([]);
	}
	const found = (await walk(home, home, new AbortController().signal)).map((path) => path.slice(slashes(home).length));
	expect(found).toEqual(["/.arbor/settings.json"]);
});

test("in Secure a page of this computer or its network is refused, whatever was allowed before", async () => {
	context.host.yes.add(`${context.session.id} web:localhost:3000`);
	for (const url of ["http://localhost:3000", "http://192.168.1.1", "http://[::1]/"]) expect((await webTool.check({ url }, context)).needs?.[0].beyond).toBe(true);
	expect((await webTool.check({ url: "http://93.184.216.34/" }, context)).needs).toEqual([]);
});
