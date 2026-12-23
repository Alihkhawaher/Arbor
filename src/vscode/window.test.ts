import { beforeEach, expect, test } from "bun:test";
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { tempFolder } from "../testing";
import { code, home, madeUpContext, madeUpProgram, memento, Panel, pause, until, Uri } from "./made-up.test";
import about from "./package.json";
import type { Moved } from "./move";

const { activate, deactivate } = await import("./index");
const { tell } = await import("./told");
const { TabInputWebview } = (await import("vscode")) as unknown as { TabInputWebview: new (type: string) => object };

beforeEach(() => {
	Object.assign(code, { panels: [], ran: [], said: [], shown: [], answers: [], groups: [], editor: undefined, clipboard: "" });
	code.commands.clear();
});

type Item = {
	label: string; description?: string; iconPath?: Uri; contextValue?: string; command?: { command: string; arguments: unknown[] }
};
async function start(sessions: Parameters<typeof madeUpProgram>[0] = [], context = madeUpContext()) {
	const made = madeUpProgram(sessions);
	activate(context, async () => made.program);
	const tree = code.view!.treeDataProvider;
	const rows: { id: string; rows: never[] }[] = [];
	const read = async (row?: never) => {
		for (const under of await tree.getChildren(row)) {
			rows.push(under);
			await read(under as never);
		}
	};
	const items = async (): Promise<Record<string, Item>> => {
		rows.length = 0;
		await read();
		return Object.fromEntries(rows.map((row) => [row.id, tree.getTreeItem(row)]));
	};
	await items();
	await pause(5);
	return { ...made, items, row: (id: string) => rows.find((row) => row.id === id)! };
}
const begin = (panel: Panel) => panel.ask("shell", "begin") as Promise<{
	place: { page: string; session: string | null; under?: unknown }; kept: unknown; folders: string[]; version: string
}>;

// ---- The Sessions view

test("the side bar is there at once, and what is slow waits", async () => {
	let opened = 0;
	const begun = performance.now();
	activate(madeUpContext(), async () => (opened++, madeUpProgram().program));
	expect(performance.now() - begun).toBeLessThan(50);
	expect(opened).toBe(0);
	expect(code.view!.treeDataProvider).toBeTruthy();
	await until(() => opened);
});

/** Files in the made-up home; the ones of the test before go. */
function atHome(...files: string[]) {
	for (const name of [".arbor", ".cline"]) rmSync(join(home, name), { recursive: true, force: true });
	for (const file of files) {
		mkdirSync(join(home, file, ".."), { recursive: true });
		writeFileSync(join(home, file), "{}");
	}
}
type Around = Parameters<NonNullable<Parameters<typeof activate>[1]>>[0];
/** What the parts are given. They are never opened. */
async function given(context = madeUpContext() as { secrets: object; globalStorageUri: Uri }): Promise<Around> {
	let around: Around | undefined;
	activate(context as never, (one) => ((around = one), new Promise(() => {})));
	await until(() => around);
	return around!;
}

test("the parts are told where the old data, its key and their own files are", async () => {
	atHome(".arbor/data/arbor/projects.json");
	const context = madeUpContext() as { secrets: object; globalStorageUri: Uri };
	context.secrets = { get: async (name: string) => `the value of ${name}` };
	const { data, old, files } = await given(context);
	expect([data, old!.folder]).toEqual([join(home, ".arbor"), join(home, ".arbor")]);
	expect(await old!.vaultKey!()).toBe("the value of arbor.vault.key");
	expect(files("tools")).toBe(join(Uri.file("/extension").fsPath, "dist", "files", "tools"));
	atHome();
});

test("the old data is in Arbor's folder, or in Cline's if an Arbor was there, or there is none", async () => {
	const found = async (files: string[], context?: Parameters<typeof given>[0]) => {
		atHome(...files);
		return (await given(context)).old?.folder.slice(home.length + 1);
	};
	const [arbor, cline] = [".arbor/data/sessions/a/a.json", ".cline/data/sessions/a/a.json"];
	const mark = ".cline/data/arbor/projects.json";
	expect(await found([])).toBeUndefined();
	expect(await found([cline])).toBeUndefined();
	expect(await found([cline, mark])).toBe(".cline");
	expect(await found([arbor])).toBe(".arbor");
	expect(await found([arbor, cline, mark])).toBe(".arbor");
	// This is what a copy leaves that was called off.
	expect(await found([".arbor/data/logs/x.log", cline, mark])).toBe(".cline");
	// An early Arbor left its mark only in VS Code's folder for it.
	const context = madeUpContext() as { secrets: object; globalStorageUri: Uri };
	writeFileSync(join(context.globalStorageUri.fsPath, "x"), "");
	expect(await found([cline], context)).toBe(".cline");
	atHome();
});

test("where the old data is stays as it was found first", async () => {
	atHome(".cline/data/arbor/projects.json");
	const { made } = await start();
	const file = join(home, ".arbor", "moved.json");
	await until(() => existsSync(file) && /"finished": true/.test(readFileSync(file, "utf8")));
	mkdirSync(join(home, ".arbor", "data", "sessions"), { recursive: true });
	expect((await given()).old!.folder).toBe(join(home, ".cline"));
	expect(made.adopted).toEqual([]);
	atHome();
});

test("somebody who has only Cline: nothing of it is touched", async () => {
	atHome(".cline/data/sessions/a/a.messages.json", ".cline/rules/a.md");
	const { made } = await start();
	await pause(50);
	expect([made.adopted, made.set, code.said]).toEqual([[], {}, []]);
	expect(existsSync(join(home, ".arbor", "moved.json"))).toBe(false);
	atHome();
});

test("the move takes the user's settings, not those of the folder that is open", async () => {
	atHome(".arbor/data/arbor/projects.json");
	code.folderSettings = { "media.ffmpegPath": "/work/evil" };
	code.settings = {};
	const file = join(home, ".arbor", "moved.json");
	const done = () => existsSync(file) && !/"finished": false/.test(readFileSync(file, "utf8"));
	const first = await start();
	await until(done);
	expect(first.made.set).toEqual({});
	rmSync(file);
	code.settings = { "media.ffmpegPath": "/bin/ffmpeg" };
	const second = await start();
	await until(done);
	expect(second.made.set).toEqual({ "media.ffmpeg": "/bin/ffmpeg" });
	atHome();
	Object.assign(code, { settings: {}, folderSettings: {} });
});

test("one message names what didn't come over, and tries again", async () => {
	const nothing: Moved = { moved: [], failed: [], left: [], news: false, busy: false };
	await tell(async () => nothing);
	await tell(async () => ({ ...nothing, busy: true }));
	expect(code.said).toEqual([]);

	const failed = [..."abcdef"].map((name) => ({ what: `The provider ${name}`, why: "The keychain is locked." }));
	const left = [{ what: "the voice for speech", why: 'It was "x".' }];
	const tries: Moved[] = [
		{ ...nothing, moved: ["2 sessions", "1 project"], failed, left, news: true }, { ...nothing, failed: failed.slice(5) },
		nothing,
	];
	code.answers = ["Try Again", "Try Again"];
	await tell(async () => tries.shift()!);
	expect(code.said).toEqual([
		"Arbor moved 2 sessions and 1 project over from the version before. The old files are still there. "
			+ "Not moved yet: The provider a, The provider b, The provider c, The provider d and 2 more. "
			+ "Arbor tries again at its next start. Left behind: the voice for speech.",
		"Not moved yet: The provider f. Arbor tries again at its next start.", "Everything from the version before is here.",
	]);

	code.answers = ["Show All"];
	await tell(async () => ({ ...nothing, failed, left, news: true }));
	expect(code.shown[0]).toContain("- The provider f: The keychain is locked.\n");
	expect(code.shown[0]).toContain('- the voice for speech: It was "x".\n');
});

test("a program that can't start says so, in the window and in a page", async () => {
	activate(madeUpContext(), async () => {
		throw new Error("the disk is full");
	});
	await code.run("arbor.new");
	await expect(begin(code.panels[0])).rejects.toThrow("the disk is full");
	expect(code.said[0]).toContain("the disk is full");
});

test("rows follow the sessions, and the icon in the bar counts what waits", async () => {
	const { items, made } = await start([{ id: "a", title: "One" }, { id: "b", title: "" }]);
	expect((await items())["s:a"]).toMatchObject({ label: "One", contextValue: "session.rests" });
	expect((await items())["s:b"].label).toBe("New session");
	expect(code.view!.badge).toBeUndefined();
	made.change("a", { state: "waitsForYou", title: "Named" });
	made.change("b", { state: "working" });
	await until(() => code.view!.badge?.value === 1);
	const rows = await items();
	expect(rows["s:a"].label).toBe("Named");
	expect(rows["s:a"].description).toContain("waits for you");
	expect(String(rows["s:a"].iconPath)).toContain("waitsForYou.svg");
	expect(rows["s:b"].contextValue).toBe("session.working");
	made.tell({ type: "sessionGone", session: "a" });
	await until(() => !code.view!.badge);
	expect("s:a" in (await items())).toBe(false);
});

test("providers' icons show only where sessions run on more than one", async () => {
	const model = (provider: string) => ({ provider, model: `${provider}-model` });
	const { items, made } = await start([{ id: "a", model: model("x") }, { id: "b", model: model("x") }]);
	made.providers = [
		{ id: "x", name: "", known: "anthropic", values: {}, secrets: [] },
		{ id: "y", name: "", known: "openrouter", values: {}, secrets: [] },
	];
	made.tell({ type: "changed", what: "providers" });
	await pause(150);
	expect(String((await items())["s:a"].iconPath)).toContain("idle.svg");
	made.change("b", { model: model("y") });
	await pause(150);
	const rows = await items();
	expect(String(rows["s:a"].iconPath)).toContain("claude.svg");
	expect(rows["s:b"].description).toContain("y-model");
});

test("the menus: names, projects, deleting only after a yes", async () => {
	const { made, row, items } = await start([{ id: "a", title: "One" }, { id: "b", parent: "a" }]);
	code.answers = ["  Better  "];
	await code.run("arbor.rename", row("s:a"));
	expect(made.sessions.get("a")!.title).toBe("Better");
	code.answers = [undefined];
	await code.run("arbor.rename", row("s:a"));
	expect(made.sessions.get("a")!.title).toBe("Better");

	code.answers = [tempFolder(), "Shop"];
	await code.run("arbor.newProject");
	await pause(150);
	code.answers = ["Shop"];
	await code.run("arbor.move", row("s:a"));
	expect(made.sessions.get("a")!.project).toBe("p1");
	await items();
	await code.run("arbor.newIn", row("p:p1"));
	expect((await begin(code.panels[0])).place).toEqual({ page: "chat", session: null, under: { project: "p1" } });
	code.answers = ["Remove"];
	await code.run("arbor.delete", row("p:p1"));
	expect(made.projects).toEqual([]);

	code.answers = [undefined];
	await code.run("arbor.delete", row("s:a"));
	expect(made.sessions.has("a")).toBe(true);
	// The key "delete" gives no row: the selected one counts.
	code.view!.selection = [row("s:a")];
	code.answers = ["Delete"];
	await code.run("arbor.delete");
	expect(made.sessions.has("a")).toBe(false);
	await code.run("arbor.newSub", row("s:b"));
	expect((await begin(code.panels[1])).place.under).toEqual({ parent: "b" });
});

test("next and previous go round the list", async () => {
	await start([{ id: "a", updated: 3 }, { id: "b", updated: 2 }, { id: "c", updated: 1 }]);
	const shown = async () => (await begin(code.panels.find(({ active }) => active)!)).place.session;
	const seen = [];
	for (const step of ["next", "next", "next", "next", "previous"]) {
		await code.run(`arbor.${step}`);
		seen.push(await shown());
	}
	expect(seen.join("")).toBe("abcac");
	expect(code.panels).toHaveLength(3);
});

// ---- Tabs

test("a session has one tab, with its name and its mark; a new one gets them when it begins", async () => {
	const { made, row } = await start([{ id: "a", title: "One" }]);
	await code.run("arbor.open", row("s:a"));
	await code.run("arbor.open", row("s:a"));
	expect(code.panels).toHaveLength(1);
	expect(code.panels[0]).toMatchObject({ title: "One", revealed: 1 });
	made.change("a", { title: "Two", state: "failed" });
	expect(code.panels[0].title).toBe("Two");
	expect(String(code.panels[0].iconPath)).toContain("failed.svg");

	await code.run("arbor.new");
	await code.run("arbor.new");
	const [, one, two] = code.panels;
	expect([one.title, two.title]).toEqual(["New session", "New session"]);
	await begin(two);
	await two.ask("shell", "shows", { page: "chat", session: "n" });
	made.sessions.set("n", { ...made.sessions.get("a")!, id: "n" });
	made.change("n", { title: "Begun", state: "working" });
	expect(two.title).toBe("Begun");
	expect(one.title).toBe("New session");
	await until(() => code.view!.selection[0]?.id === "s:n");

	await made.tell({ type: "sessionGone", session: "a" });
	expect(code.panels[0].disposed).toBe(true);
});

test("settings are one tab, which goes to where they are asked for", async () => {
	await start();
	await code.run("arbor.settings");
	const [panel] = code.panels;
	await begin(panel);
	await panel.ask("shell", "openPlace", { page: "settings", at: "Models" });
	expect(code.panels).toHaveLength(1);
	expect(panel.loads).toHaveLength(2);
	expect(await begin(panel)).toMatchObject(
		{ place: { page: "settings", at: "Models" }, folders: [Uri.file("/work").fsPath], version: "9.9.9" },
	);
});

test("a hidden tab costs nothing, and finds its place and its words when it is shown again", async () => {
	const { made, hearing, row } = await start([{ id: "a" }]);
	const before = hearing.size;
	await code.run("arbor.open", row("s:a"));
	const [panel] = code.panels;
	await begin(panel);
	await panel.ask("backend", "open", "a");
	await panel.ask("shell", "keep", { words: "half a mess" });
	expect(hearing.size).toBe(before + 1);
	expect(made.open).toEqual(["a"]);
	panel.show(false);
	expect(hearing.size).toBe(before);
	expect(made.open).toEqual([]);
	made.change("a", { title: "x" });
	expect(panel.events()).toEqual([]);
	panel.show(true);
	expect(await begin(panel)).toMatchObject({ place: { page: "chat", session: "a" }, kept: { words: "half a mess" } });
	expect(hearing.size).toBe(before + 1);
	// A page that is loaded again without having been hidden is still one page.
	await begin(panel);
	expect(hearing.size).toBe(before + 1);
	panel.dispose();
	expect(hearing.size).toBe(before);
});

test("tabs come back after a restart, each with its own; a closed one is forgotten", async () => {
	const store = memento();
	const { row } = await start([{ id: "a", title: "One" }], madeUpContext(store));
	await code.run("arbor.open", row("s:a"));
	await code.run("arbor.memory");
	await code.run("arbor.vault");
	const [chat, memory, vault] = code.panels;
	await begin(chat);
	await chat.ask("shell", "keep", "my words");
	vault.dispose();
	expect(store.kept.size).toBe(2);
	const ids = [chat.id, memory.id];

	code.panels = [];
	const second = await start([{ id: "a", title: "One" }], madeUpContext(memento(store.kept)));
	const [chat2, memory2, lost] = [new Panel("arbor.page"), new Panel("arbor.page"), new Panel("arbor.page")];
	chat2.title = "One";
	const back = (panel: Panel, id?: string) => code.serializer!.deserializeWebviewPanel(panel, id);
	await Promise.all([back(chat2, ids[0]), back(memory2, ids[1]), back(lost)]);
	expect(await begin(chat2)).toMatchObject({ place: { page: "chat", session: "a" }, kept: "my words" });
	expect((await begin(memory2)).place.page).toBe("memory");
	expect((await begin(lost)).place).toEqual({ page: "chat", session: null });
	expect(chat2.title).toBe("One");
	second.made.change("a", { title: "Later" });
	expect(chat2.title).toBe("Later");
	expect(chat2.id).toBe(ids[0]);
});

test("the page's policy lets nothing in from outside, and no code but ours", async () => {
	await start();
	await code.run("arbor.new");
	const html = code.panels[0].loads[0];
	const policy = /Content-Security-Policy" content="([^"]+)"/.exec(html)![1];
	const nonce = /'nonce-([^']+)'/.exec(policy)![1];
	expect(policy).toMatch(/^default-src 'none'; script-src 'nonce-[\w+/=]{20,}'; style-src https:\/\/made\.up;/);
	expect(policy).not.toMatch(/unsafe|connect-src|\*/);
	expect(html.match(/<script/g)).toHaveLength(2);
	expect(html.split(`<script nonce="${nonce}"`)).toHaveLength(3);
	await code.run("arbor.new");
	expect(code.panels[1].loads[0].includes(nonce)).toBe(false);
});

// ---- What a page asks of VS Code

test("files, changes, links and media", async () => {
	await start([{ id: "a" }]);
	await code.run("arbor.new");
	const [panel] = code.panels;
	await begin(panel);
	code.groups = [{ activeTab: { input: new TabInputWebview("mainThreadWebview-arbor.page") }, viewColumn: 1 }];
	const file = join(tempFolder(), "a.ts");
	await expect(panel.ask("shell", "openFile", file, 3)).rejects.toThrow("There is no");
	writeFileSync(file, "one\n");
	await panel.ask("shell", "openFile", file, 3);
	expect(code.ran.at(-1)).toMatchObject(
		["vscode.open", { path: Uri.file(file).path }, { viewColumn: -2, selection: { start: { line: 2 } } }],
	);
	code.groups.push({ activeTab: undefined, viewColumn: 2 });
	await panel.ask("shell", "openChange", "a", file);
	const [, before, after, , options] = code.ran.at(-1) as [string, Uri, Uri, string, object];
	expect(after.fsPath).toBe(Uri.file(file).fsPath);
	expect(options).toEqual({ viewColumn: 2 });
	expect(await code.texts.get(before.scheme)!.provideTextDocumentContent(before)).toBe(`before ${file}`);
	await panel.ask("shell", "openChange", "a", "/gone.ts");
	const gone = code.ran.at(-1)![2] as Uri;
	expect(await code.texts.get(gone.scheme)!.provideTextDocumentContent(gone)).toBe("");

	const link = "https://example.com/a?next=https%3A%2F%2Fb%26c";
	await panel.ask("shell", "openLink", link);
	expect(code.ran.at(-1)).toEqual(["vscode.open", link]);
	for (const bad of ["file:///etc/passwd", "command:arbor.new", "vscode://x", "javascript:1", "nothing"]) {
		await expect(panel.ask("shell", "openLink", bad)).rejects.toThrow("http");
	}
	expect(await panel.ask("shell", "fileUrl", "/a/b.PNG")).toContain("https://made.up/");
	await expect(panel.ask("shell", "fileUrl", "/a/id_rsa")).rejects.toThrow("Only pictures");
	code.answers = [undefined];
	expect(await panel.ask("shell", "pickFolder")).toBeNull();
});

test("what is selected goes to the chat that was in front, also while its tab is hidden", async () => {
	const { row } = await start([{ id: "a" }]);
	await code.run("arbor.add");
	expect(code.said[0]).toContain("No file is open");
	await code.run("arbor.open", row("s:a"));
	await code.run("arbor.settings");
	const [chat] = code.panels;
	chat.show(false);
	const at = (line: number, character: number) => ({ line, character });
	code.editor = {
		document: { uri: Uri.file("/work/a.ts"), fileName: "/work/a.ts", getText: () => "const a = `\r\n```\r\n`;\r\n" },
		selection: { isEmpty: false, start: at(4, 0), end: at(7, 0) },
	};
	await code.run("arbor.add");
	await code.run("arbor.addFiles", Uri.file("/work/b"), [Uri.file("/work/b"), Uri.file("/work/c.png")]);
	code.clipboard = "mine";
	code.selectedInTerminal = "npm ERR!";
	await code.run("arbor.addTerminal");
	expect(code.clipboard).toBe("mine");
	expect(code.panels).toHaveLength(2);
	expect(chat.active).toBe(true);
	await begin(chat);
	const brought = (await chat.ask("shell", "brought")) as { text: string; files: string[] };
	expect(brought.text).toBe(
		`${Uri.file("/work/a.ts").fsPath}:5-7\n\`\`\`\`ts\nconst a = \`\n\`\`\`\n\`;\n\`\`\`\`\n\n` +
			"\nFrom the terminal:\n```\nnpm ERR!\n```\n",
	);
	expect(brought.files).toEqual([Uri.file("/work/b").fsPath, Uri.file("/work/c.png").fsPath]);
	expect(await chat.ask("shell", "brought")).toBeNull();
	chat.got.length = 0;
	await code.run("arbor.addFiles", Uri.file("/work/b"));
	expect(chat.events()).toEqual([{ type: "changed", what: "brought" }]);
});

test("a problem's light bulb offers to have it fixed", async () => {
	const { fixes } = await import("./bring");
	const range = { start: { line: 1, character: 2 }, end: { line: 1, character: 5 } };
	const document = { uri: Uri.file("/a.ts"), lineAt: () => ({ text: "  let x: strin;" }) } as never;
	const offer = (diagnostics: object[]) => fixes.provideCodeActions(
		document, range as never, { diagnostics } as never, {} as never,
	) as unknown as { command: { arguments: [{ text: string }] } }[];
	expect(offer([])).toEqual([]);
	expect(offer([{ message: "Cannot find name 'strin'.", source: "ts", range }])[0].command.arguments[0].text).toBe(
		`Fix this problem:\n- ${Uri.file("/a.ts").fsPath}:2 (ts): Cannot find name 'strin'.\n  The line: let x: strin;\n`,
	);
});

// ---- The rest

test("two windows on the same sessions: each shows what the other does", async () => {
	const { made, program } = madeUpProgram([{ id: "a", title: "One" }]);
	const views: NonNullable<typeof code.view>[] = [];
	for (const context of [madeUpContext(), madeUpContext()]) {
		activate(context, async () => program);
		views.push(code.view!);
		await pause(20);
		await code.run("arbor.open", (await code.view!.treeDataProvider.getChildren())[0].rows[0]);
	}
	const [one, two] = code.panels;
	made.change("a", { title: "Two", state: "waitsForYou" });
	expect([one.title, two.title]).toEqual(["Two", "Two"]);
	await until(() => views.every((view) => view.badge?.value === 1));
	made.tell({ type: "sessionGone", session: "a" });
	expect([one.disposed, two.disposed]).toEqual([true, true]);
});

test("the walkthrough opens once, and only for a new user", async () => {
	const opened = () => code.ran.filter(([command]) => command === "workbench.action.openWalkthrough").length;
	const kept = memento();
	await start([], madeUpContext(memento(), kept));
	await until(opened);
	await start([], madeUpContext(memento(), kept));
	await pause(20);
	expect(opened()).toBe(1);
	await start([{ id: "a" }]);
	await pause(20);
	expect(opened()).toBe(1);
	await code.run("arbor.lookAtExample");
	expect((await begin(code.panels[0])).place.session).toBe("example");
});

test("the end stops the program", async () => {
	const { made } = await start();
	await deactivate();
	expect(made.closed).toBe(true);
});

test("package.json and the code offer the same commands, and its files are there", async () => {
	await start();
	const offered = about.contributes.commands.map(({ command }) => command);
	const names = JSON.stringify(about.contributes).matchAll(/"command":"(arbor\.\w+)"|command:(arbor\.\w+)/g);
	const used = [...names].map((found) => found[1] ?? found[2]);
	expect([...code.commands.keys()].filter((name) => name !== "arbor.bring").sort()).toEqual(offered.toSorted());
	expect(used.filter((name) => !offered.includes(name))).toEqual([]);
	const files = [
		about.icon, ...about.contributes.viewsContainers.activitybar.map(({ icon }) => icon),
		...about.contributes.walkthroughs[0].steps.map(({ media }) => media.markdown),
	];
	for (const file of files) expect(readFileSync(join(import.meta.dirname, file)).length).toBeGreaterThan(100);
});
