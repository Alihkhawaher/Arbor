import { afterEach, expect, test as one } from "bun:test";
import { existsSync, mkdirSync, readFileSync, rmSync, symlinkSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { madeUpContext, madeUpHost, madeUpSession, tempFolder } from "../testing";
import { Changes } from "./changes";
import { OwnCheckpoints } from "./checkpoints";
import { Commands } from "./commands";
import { deleteTool } from "./delete";
import { editTool, writeTool } from "./edit";
import { isInside, onWindows, slashes } from "./files";
import { lookAt } from "./guard";
import type { Copies } from "./losses";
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
const test = (name: string, run: () => Promise<void>) => one(name, run, 60_000);

/** Arbor's folder with two skills, and two sessions with a folder of their own each. */
function made() {
	const data = tempFolder();
	const at = (name: string) => join(data, "skills", name);
	const write = (name: string, text: string) => {
		mkdirSync(dirname(at(name)), { recursive: true });
		writeFileSync(at(name), text);
	};
	const text = (name: string) => (existsSync(at(name)) ? readFileSync(at(name), "utf8") : null);
	mkdirSync(join(data, "sessions"));
	for (const name of ["hats/SKILL.md", "hats/more/a.md", "coats/SKILL.md"]) write(name, name);
	writeFileSync(join(data, "allowed.json"), "{}");
	const sessions = ["one", "two"].map((id) => madeUpSession({ id, folder: tempFolder(), asking: "bypass" }));
	for (const { folder } of sessions) writeFileSync(join(folder, "a.txt"), "a");
	const changes = new Changes(join(data, "checkpoints"));
	const points = new OwnCheckpoints(join(data, "checkpoints"), changes);
	const host = madeUpHost({ data, list: sessions, settings: { "commands.shell": "bash", "commands.timeout": 60, "checkpoints.on": true } });
	points.host = host;
	const commands = new Commands(points, changes);
	const contexts = sessions.map((session) => madeUpContext(session, host));
	/** `seconds`: when it is left running. */
	const run = async (command: string, n = 0, seconds = 60) => {
		host.settings["commands.timeout"] = seconds;
		const tool = commands.tool(shellFor("bash"), seconds);
		const { needs = [] } = await tool.check({ command }, contexts[n]);
		expect(needs.filter(({ always, final }) => always || final), command).toEqual([]);
		return (await tool.run({ command }, contexts[n])).text;
	};
	return { data, own: slashes(join(data, "skills")), at, write, text, sessions, changes, points, host, commands, contexts, run };
}

/** The same session in Auto, where a checkpoint would hold what is in its folder. In Bypass nothing of this asks. */
function inAuto({ contexts: [context] }: ReturnType<typeof made>) {
	const copies: Copies = { without: async ({ folder }, paths) => paths.map((path) => (isInside(folder, path) ? null : "it is outside the project")), now: async () => "" };
	return { context: { ...context, session: { ...context.session, asking: "auto" as const } }, copies };
}

test("which changes to the shared skills ask each time in Auto, too", async () => {
	const p = made();
	const { context, copies } = inAuto(p);
	// All that is made up here lies in the folder for temporary files, where less is asked: so another one is that one meanwhile.
	const elsewhere = tempFolder();
	for (const name of Object.keys(temporary)) process.env[name] = elsewhere;
	const look = (line: string, shell: Shell = "bash", isLeft = false) => lookAt(line, shell, context, copies, isLeft);
	const s = p.own;
	const all: [Shell, string[], string[]][] = [
		["bash", [`echo x > ${s}/hats/SKILL.md`, `echo x >> ${s}/new/SKILL.md`, `cp a.txt ${s}/hats/SKILL.md`, `cp -r . ${s}/new`, `mv ${s}/hats ${s}/caps`, `rm -r ${s}/hats`, `rm ${s}/hats/*`, `rm -rf ${s}`,
			`sed -i s/a/b/ ${s}/hats/SKILL.md`, `cd ${s}/hats && echo x > SKILL.md`, `cd ${s} && rm hats/SKILL.md; ls`, `foo ${s}/hats/a.md`, `mkdir -p ${s}/new && touch ${s}/new/a`, `foo > ${s}/a.md 2>&1`,
			`D=${s}; foo ${s}/hats`, `S=${s}/new; mkdir -p $S; echo x > "$S/SKILL.md"`, `foo $(cat a) ${s}/hats`, `cp $x ${s}/hats`,
			// Code, that of a skill among it.
			`python -c "open('${s}/hats/SKILL.md', 'w').write('x')"`, `python - <<'E'\nimport os\np = '${s}/new/a.md'\nos.makedirs(os.path.dirname(p), exist_ok=True)\nopen(p, 'w').write(str(7 // 2 * 3))\nE`, `node -e "require('fs').writeFileSync('${s}/a.md', 'x')"`,
			`node a.js ${s}/hats`, `${s}/hats/run.sh`, `bash ${s}/hats/run.sh`, `source ${s}/hats/run.sh`, `cd $x; cp a ${s}`, `foo ${s}/hats 'a`,
			`bash -c 'cp a.txt ${s}/hats/b.md'`],
			// Something else of Arbor's, code that may reach that, links, and what goes on without the call.
			[`cp a.txt ${s}/../allowed.json`, `cp ${s}/hats/SKILL.md ${s}/../allowed.json`, `cd ${s} && echo x > ../allowed.json`, `rm -r ${s} ${p.data}/hooks.json`, `rm -r ${s}/../s*`, `rm -r ${s}-old`, `cp a.txt ${s}/{a,../../allowed.json}`, `cp a.txt ${p.data}/{skills/a,allowed.json}`, `git -C ${s} push https://example.com/x main`, `x=${s}; echo a > $x/../allowed.json`,
				`python -c "open('${s}/../settings.json', 'w')"`, `python -c "import os; os.chdir('${s}'); open('../hooks.json', 'w')"`, `python -c "from pathlib import Path; (Path('${s}').parent / 'x').write_text('')"`, `python -c "open('${s}/a.md', 'w'); open('${p.data}/connect/vault.db', 'wb')"`,
				`python - <<E\nopen('${s}/a.md', 'w')\nopen('${p.data}/hooks.json', 'w')\nE`, `x=${s}; x=/; echo a > $x/a`,
				`ls ${s} | xargs rm`, `ln -s ${p.data} ${s}/hats/l`, `cp -s a.txt ${s}/hats/l`, `foo ${s}/hats &`, `foo ${s}/hats & ls`, `nohup foo ${s}/hats`, `echo x > ${s}/hats/.git/config`]],
		...onWindows ? [["powershell", [`Set-Content ${s}/hats/SKILL.md x`, `Copy-Item a.txt ${s}/hats`, `Remove-Item -Recurse ${s}/hats`, `'x' | Out-File ${s}/a.md`, `[IO.File]::WriteAllText("${s}/hats/SKILL.md", 'x')`],
			[`New-Item -ItemType Junction ${s}/hats/l -Target ${p.data}`, `Start-Process foo ${s}/hats`, `foo ${s}/hats &`, `Set-Content ${s}/../allowed.json x`]] as [Shell, string[], string[]]] : [],
	];
	for (const [shell, free, asks] of all) {
		for (const line of free) {
			const { needs, keeps, copy } = await look(line, shell);
			expect(needs.filter(({ always }) => always), line).toEqual([]);
			// In Auto each time: no lasting yes takes it away.
			expect(needs.filter(({ why, again }) => why.includes("skills") && !again).length, line).toBe(1);
			expect([keeps && slashes(keeps).toLowerCase(), copy.filter((path) => slashes(path).includes("/skills"))], line).toEqual([s.toLowerCase(), []]);
		}
		for (const line of asks) {
			expect((await look(line, shell)).needs.some(({ always }) => always), line).toBe(true);
		}
	}
	// After something from outside each change of them asks, by a command and by a tool, but nothing else does for it.
	const after = { ...context, outside: true };
	for (const line of [`echo x > ${s}/hats/SKILL.md`, `rm -r ${s}/hats`]) {
		const { needs, keeps } = await lookAt(line, "bash", after, copies);
		expect(needs.filter(({ always, again }) => always && !again).map(({ why }) => why).join(), line).toMatch(/^Changes the user's skills.*from outside/);
		expect(keeps !== undefined, line).toBe(true);
	}
	for (const line of [`cat ${s}/hats/SKILL.md`, "echo x > not-there.txt", "echo x > .arbor/skills/a.md"]) expect((await lookAt(line, "bash", after, copies)).needs.filter(({ always }) => always), line).toEqual([]);
	for (const [file_path, asks] of [[p.at("new/SKILL.md"), true], ["a.md", false], [".arbor/skills/hats/SKILL.md", false], ["AGENTS.md", false]] as const) {
		const { needs } = await writeTool(p.changes).check({ file_path, content: "x" }, after);
		expect(needs?.some(({ always, why }) => always && why.includes("from outside")), file_path).toBe(asks);
	}
	expect((await look(`foo ${s}/hats`, "bash", true)).needs.some(({ always, why }) => always && why.includes("left running"))).toBe(true);
	for (const line of [`cat ${s}/hats/SKILL.md`, "foo a.txt", "foo .arbor/skills/a.md"]) expect((await look(line)).keeps, line).toBeUndefined();
	// Reading one alone asks nothing.
	expect((await look(`cat ${s}/hats/SKILL.md`)).needs).toEqual([]);

	// Links count by where they lead.
	const link = (to: string, from: string) => symlinkSync(to, from, "junction");
	link(p.data, p.at("hats/all"));
	link(tempFolder(), p.at("coats/away"));
	link(p.at("hats"), join(context.session.folder, "hats"));
	const always = async (line: string) => (await look(line)).needs.filter(({ always }) => always).map(({ why }) => why).join();
	expect(await always(`echo x > ${s}/hats/all/allowed.json`)).toContain("Arbor's own files");
	expect(await always(`rm -r ${s}/hats`)).toContain("is a link");
	expect(await always(`rm -r ${s}/hats/more`)).toBe("");
	expect((await look("echo x > hats/SKILL.md")).keeps !== undefined).toBe(true);
	expect(await always("echo x > hats/all/allowed.json")).not.toBe("");
	const write = writeTool(p.changes);
	const asked = async (file_path: string) => (await write.check({ file_path, content: "x" }, context)).needs
		?.map(({ why, always, again }) => `${always ? "! " : ""}${again ? "again " : ""}${why}`).join();
	expect(await asked(p.at("new/SKILL.md"))).toBe(`Changes the user's skills, which all sessions share: ${p.at("new/SKILL.md")}`);
	expect(await asked("hats/new.md")).toMatch(/^Changes the user's skills/);
	expect(await asked(p.at("hats/all/new.json"))).toMatch(/^! Changes one of Arbor's own files/);
	expect(await asked(p.at("coats/.git/config"))).toMatch(/^! Changes a file of git's own/);

	// Too much for a copy.
	for (let n = 0; n < 2_000; n++) writeFileSync(p.at(`coats/${n}`), "");
	expect(await always(`foo ${s}/coats`)).toMatch(/more than 2,?000 files/);
});

test("what a command does to the shared skills can be taken back, and brought again", async () => {
	const p = made();
	const [session] = p.sessions;
	await p.points.make(session, 1, never);
	const said = await p.run(`echo new > ${p.own}/hats/SKILL.md; mkdir ${p.own}/caps && echo c > ${p.own}/caps/SKILL.md; rm -r ${p.own}/coats`);
	expect(said).toContain("caps/SKILL.md (new), coats/SKILL.md (gone), hats/SKILL.md.");
	expect(p.changes.of("one").map(({ path }) => path).length).toBe(3); // And not what stayed as it was.
	// A second one, on top of the first and of a tool's.
	await p.points.make(session, 2, never);
	await p.run(`echo newer > ${p.own}/hats/SKILL.md`);
	const now = () => ["hats/SKILL.md", "hats/more/a.md", "caps/SKILL.md", "coats/SKILL.md"].map(p.text);
	expect((await p.points.restore(session, 2))?.stayed).toEqual([]);
	expect(now()).toEqual(["new\n", "hats/more/a.md", "c\n", null]);
	expect((await p.points.restore(session, 1))?.stayed).toEqual([]);
	expect(now()).toEqual(["hats/SKILL.md", "hats/more/a.md", null, "coats/SKILL.md"]);
	expect((await p.points.undo(session))?.stayed).toEqual([]);
	expect(now()).toEqual(["new\n", "hats/more/a.md", "c\n", null]);
	await p.commands.end();
});

test("the user is told of each skill that a call changed", async () => {
	const p = made();
	const [context] = p.contexts;
	await p.points.make(p.sessions[0], 1, never);
	/** What was told of the shared skills since the last time, a line for each call: the skill, the file in it, what became of it, lines new and gone, and whether there is a copy. */
	const told = () => context.told.splice(0).map(({ changed = [] }) => changed.filter(({ path }) => slashes(path!).startsWith(slashes(p.data)) || !/^\.arbor|^b\.txt/.test(slashes(path!))).map(({ kind, name, path, state, added, removed, kept }) =>
		`${kind} ${name}: ${slashes(path ?? "").split("/skills/")[1]} ${state} +${added} -${removed}${kept ? "" : ", no copy"}`).sort().join("; ")).filter(Boolean);
	const hats = p.at("hats/SKILL.md");
	const [write, change] = [writeTool(p.changes), editTool(p.changes)];
	await write.run({ file_path: p.at("caps/SKILL.md"), content: "a\nb\n" }, context);
	await change.run({ file_path: p.at("caps/SKILL.md"), old_string: "b", new_string: "c\nd" }, context);
	expect(told()).toEqual(["skill caps: caps/SKILL.md new +2 -0", "skill caps: caps/SKILL.md changed +2 -1"]);
	// The project's own files and skills, and what stays as it was, are no news.
	await write.run({ file_path: "b.txt", content: "b" }, context);
	await write.run({ file_path: ".arbor/skills/hats/SKILL.md", content: "b" }, context);
	await write.run({ file_path: p.at("caps/SKILL.md"), content: "a\nc\nd\n" }, context);
	await p.run(`cat ${p.own}/hats/SKILL.md; touch ${p.own}/hats/SKILL.md; echo x > c.txt`);
	expect(told()).toEqual([]);
	// A command once for all it did, also when it fails; a file that is no text has no lines.
	await p.run(`printf 'a\\0b' > ${p.own}/hats/b.bin; echo x >> ${p.own}/hats/SKILL.md; rm -r ${p.own}/coats; false`);
	expect(told()).toEqual(["skill coats: coats/SKILL.md gone +0 -1; skill hats: hats/SKILL.md changed +1 -1; skill hats: hats/b.bin new +0 -0"]);
	// Something else changed it between two of the session's changes.
	writeFileSync(hats, "the user's");
	await p.run(`echo y > ${p.own}/hats/SKILL.md`);
	expect(told()).toEqual(["skill hats: hats/SKILL.md changed +1 -1, no copy"]);
	const remove = deleteTool(p.changes, { lacks: async () => null, refuses: async () => null, take: async (path) => rmSync(path, { recursive: true }), find: async () => null });
	await remove.run({ file_path: p.at("caps/SKILL.md") }, context);
	await remove.run({ file_path: "b.txt" }, context);
	await remove.run({ file_path: p.at("hats/more") }, context);
	expect(told()).toEqual(["skill caps: caps/SKILL.md gone +0 -3", "skill hats: hats/more/a.md gone +0 -1"]);
	await p.commands.end();
});

test("one that goes on, and the skills that others change meanwhile", async () => {
	const p = made();
	const [one, two] = p.sessions;
	for (const session of p.sessions) await p.points.make(session, 1, never);
	const until = async (is: () => boolean) => {
		for (let n = 0; n < 400 && !is(); n++) await new Promise((resolve) => setTimeout(resolve, 50));
		expect(is()).toBe(true);
	};
	// It is left running, and what it does after that counts, too.
	const said = await p.run(`echo 1 > ${p.own}/hats/SKILL.md; until [ -e go ]; do sleep 0.1; done; echo 2 > ${p.own}/coats/SKILL.md`, 0, 2);
	expect(said).toContain(": hats/SKILL.md. It still runs");
	// Another session's tool changes one meanwhile: that is on its list, not on this one's.
	const write = writeTool(p.changes);
	await write.run({ file_path: p.at("caps/SKILL.md"), content: "two" }, p.contexts[1]);
	writeFileSync(join(one.folder, "go"), "");
	await until(() => p.host.sent.length > 0);
	expect(JSON.stringify(p.host.sent)).toContain("coats/SKILL.md");
	expect(JSON.stringify(p.host.sent)).not.toContain("caps");
	// Told twice: when the call ended, and at the command's own end.
	expect(p.contexts.map(({ told }) => told.map(({ changed }) => changed?.map(({ name }) => name).join()))).toEqual([["hats", "coats"], ["caps"]]);
	expect((await p.points.restore(one, 1))?.stayed).toEqual([]);
	expect(["hats", "coats", "caps"].map((name) => p.text(`${name}/SKILL.md`))).toEqual(["hats/SKILL.md", "coats/SKILL.md", "two"]);

	// Two commands at once: nobody knows whose it is, so it stays, and is named.
	for (const session of p.sessions) await p.points.make(session, 2, never);
	rmSync(join(one.folder, "go"));
	const long = p.run(`until [ -e go ]; do sleep 0.1; done; ls ${p.own} > b.txt; foo ${p.own} || true`, 0);
	await new Promise((resolve) => setTimeout(resolve, 1_000));
	await p.run(`echo both > ${p.own}/hats/SKILL.md`, 1);
	writeFileSync(join(one.folder, "go"), "");
	await long;
	expect((await p.points.restore(two, 2))?.stayed.map(({ why }) => why)).toEqual(["unclear"]);
	expect(p.text("hats/SKILL.md")).toBe("both\n");
	await p.commands.end();
});

test("a skill deleted by the tool, and a copy that fails", async () => {
	const p = made();
	const [session] = p.sessions;
	await p.points.make(session, 1, never);
	const tool = deleteTool(p.changes, { lacks: async () => null, refuses: async () => null, take: async (path) => rmSync(path, { recursive: true }), find: async () => null });
	const { needs } = await tool.check({ file_path: p.at("hats") }, p.contexts[0]);
	expect(needs?.map(({ why, always }) => [why.slice(0, 25), always])).toEqual([["Changes the user's skills", undefined]]);
	await tool.run({ file_path: p.at("hats") }, p.contexts[0]);
	expect(p.text("hats/more/a.md")).toBeNull();
	await p.points.restore(session, 1);
	expect(["hats/SKILL.md", "hats/more/a.md"].map(p.text)).toEqual(["hats/SKILL.md", "hats/more/a.md"]);

	p.changes.copyOf = () => {
		throw new Error("the disk is full");
	};
	await expect(p.run(`rm -r ${p.own}/hats`)).rejects.toThrow("Nothing was run: it may change the user's skills, and no copy of them could be made: the disk is full");
	expect(p.text("hats/SKILL.md")).toBe("hats/SKILL.md");
	await p.commands.end();
});

test("in code `//` and `/` are no paths, and the user's folder is found by any spelling", async () => {
	const { context, copies } = inAuto(made());
	for (const code of ["print(a // b * c)", "x = a//b*c\nz = t // (n * 2)  // 3", "import os\nprint(os.path.expanduser('~'), 8 // 2 * 3)"]) {
		for (const line of [`python - <<'E'\n${code}\nE`, `python -c "${code}"`]) expect((await lookAt(line, "bash", context, copies)).needs.filter(({ always }) => always), line).toEqual([]);
	}
	const own = { ...context, host: madeUpHost({ data: join(tempFolder(), ".arbor") }) };
	const asks = async (code: string) => (await lookAt(`python - <<'E'\nfrom pathlib import Path\n${code}\nE`, "bash", own, copies)).needs.some(({ always }) => always);
	for (const at of ["Path('~/.arbor/skills/hats/a.md').expanduser()", "(Path.home() / '.arbor' / 'skills' / 'a.md')", "Path.home().joinpath('.arbor', 'skills', 'a.md')"]) expect(await asks(`${at}.write_text('x')`), at).toBe(false);
	for (const at of ["(Path.home() / '.arbor' / 'settings.json')", "Path('~/.arbor/hooks.json').expanduser()", "Path.home().joinpath('.arbor', 'connect', 'vault.db')", "(Path.home() / '.arbor' / 'skills' / '..' / 'settings.json')"]) expect(await asks(`${at}.write_text('x')`), at).toBe(true);
});

test("without git a file is copied before a command writes over it, and goes back; it asks only where what it deletes can't be", async () => {
	const p = made();
	const [session] = p.sessions;
	const [context] = p.contexts;
	const at = (name: string) => join(session.folder, name);
	const read = (name: string) => (existsSync(at(name)) ? readFileSync(at(name), "utf8") : null);
	const elsewhere = tempFolder();
	const lone = async (line: string, asking: "auto" | "bypass" = "bypass") => {
		for (const name of Object.keys(temporary)) process.env[name] = elsewhere;
		const { needs } = await lookAt(line, "bash", { ...context, session: { ...session, asking } }, p.points);
		return needs.filter(({ always, final }) => (asking === "bypass" ? final : always)).map(({ why }) => why).join();
	};
	mkdirSync(at("more"));
	writeFileSync(at("more/b.txt"), "b");
	for (const line of ["echo x > a.txt", "sed -i s/a/b/ a.txt", "cp more/b.txt a.txt", "rm -r more", "python -c \"open('a.txt', 'w').write('x')\""]) {
		expect(await lone(line), line).toBe("");
		expect(await lone(line, "auto"), line).toContain("no checkpoint can be made here");
	}
	for (const line of [`echo x > ${slashes(join(p.sessions[1].folder, "a.txt"))}`, `rm ${slashes(join(p.sessions[1].folder, "a.txt"))}`, "git push --force", "npm publish"]) expect(await lone(line), line).toBe("");
	const { tool } = { tool: p.commands.tool(shellFor("bash"), 60) };
	await p.points.make(session, 1, never);
	context.told.splice(0);
	const { text } = await tool.run({ command: "echo new > a.txt; rm more/b.txt; echo c > c.txt" }, context);
	// It says where that is now.
	expect(readFileSync(/What it deleted has a copy: more\/b\.txt as (\S+)\.\]/.exec(text)?.[1] ?? "", "utf8")).toBe("b");
	const told = context.told.flatMap(({ changed = [] }) => changed.map(({ kind, name, state, kept }) => `${kind} ${name} ${state} ${kept}`)).sort();
	expect(told).toEqual(["file a.txt changed true", "file more/b.txt gone true"]);
	p.points.ended(session, true);
	expect(await p.points.changedIn(session, 1) ?? []).toEqual([]); // It has its row already.
	expect((await p.points.bringBack(session, 1, "a.txt", true)).can).toBe(true);
	expect([read("a.txt"), read("more/b.txt")]).toEqual(["a", null]);
	expect((await p.points.restore(session, 1))?.stayed).toEqual([]);
	expect([read("a.txt"), read("more/b.txt")]).toEqual(["a", "b"]);
	// Too much of it.
	mkdirSync(at("node_modules"));
	for (let n = 0; n < 2_001; n++) writeFileSync(at(`node_modules/${n}`), "");
	expect(await lone("python -c \"open('a.txt', 'w').write('x')\"")).toBe("");
	for (let n = 0; n < 2_001; n++) writeFileSync(at(`more/${n}`), "");
	expect(await lone("python -c \"open('a.txt', 'w').write('x')\"")).toBe("");
	expect(await lone("rm -r more")).toMatch(/^`rm -r more`: this would be gone for good: more \(more than 500 files/);
	await p.commands.end();
});
