import { beforeEach, expect, test } from "bun:test";
import { readdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { type First, MAIL, type Place } from "../api";
import { tempFolder } from "../testing";
import { code, madeUpContext, madeUpProgram, memento, Panel, pause, until, Uri } from "./made-up.test";
import about from "./package.json";

const { activate, deactivate } = await import("./index");
const { iconOf } = await import("./known");
const { TabInputWebview } = (await import("vscode")) as unknown as { TabInputWebview: new (type: string) => object };

beforeEach(() => {
	Object.assign(code, { panels: [], ran: [], said: [], shown: [], saves: [], answers: [], groups: [], does: {}, editor: undefined, clipboard: "" });
	code.commands.clear();
});

async function start(sessions: Parameters<typeof madeUpProgram>[0] = [], context = madeUpContext()) {
	const made = madeUpProgram(sessions);
	activate(context, async () => made.program);
	await pause(20);
	return made;
}
/** Opens a place from the side bar, as its page does. */
const go = async (place: Place, view = code.openSide()) => {
	await begin(view);
	await view.ask("shell", "openPlace", place);
};
const open = (session: string) => go({ page: "chat", session });
const begin = (panel: Panel) => panel.ask("shell", "begin") as Promise<{
	place: { page: string; session: string | null; under?: unknown }; kept: unknown; folders: string[]; version: string
}>;

// ---- The side bar

const said = (view: Panel) => view.events().flatMap((event) => (event.type === "front" ? [event.place] : []));
/** What stands in the page for its first drawing. */
const firstOf = (view: Panel): First | undefined => {
	const [, text] = /<script nonce="[^"]+">globalThis\.arborFirst = ([^]*?);<\/script>/.exec(view.loads.at(-1)!) ?? [];
	return text ? JSON.parse(text) : undefined;
};

test("the side bar is there at once, and what is slow waits", async () => {
	let opened = 0;
	const begun = performance.now();
	activate(madeUpContext(), async () => (opened++, madeUpProgram().program));
	expect(performance.now() - begun).toBeLessThan(50);
	expect(opened).toBe(0);
	const view = code.openSide();
	expect(firstOf(view)).toBeUndefined();
	expect(await begin(view)).toMatchObject({ place: { page: "sessions" }, kept: null, front: null, version: "9.9.9" });
	expect(opened).toBe(1);
	expect(code.side!.options.webviewOptions.retainContextWhenHidden).toBe(true);
});

test("a program that can't start says so, in the window and in a page", async () => {
	activate(madeUpContext(), async () => {
		throw new Error("the disk is full");
	});
	await code.run("arbor.new");
	await expect(begin(code.panels[0])).rejects.toThrow("the disk is full");
	await expect(begin(code.openSide())).rejects.toThrow("the disk is full");
	expect(code.said[0]).toContain("the disk is full");
});

test("the page has the list to draw from before it asks, whatever a name says", async () => {
	const title = "</script><script>alert(1)</script><!-- \u2028";
	const made = await start([{ id: "a", title }]);
	await made.program.backend.saveProject({ id: "", name: "Shop", folder: "/work/shop" });
	await pause(5);
	const view = code.openSide();
	expect(view.loads[0].match(/<\/script>/g)).toHaveLength(2);
	expect(view.loads[0]).not.toContain("<!--");
	const first = firstOf(view)!;
	expect(first.sessions.map((info) => info.title)).toEqual([title]);
	expect(first.projects.map(({ name }) => name)).toEqual(["Shop"]);
	expect(first.begun).toEqual((await begin(view)) as never);
});

test("a broken file of projects or providers hides no session", async () => {
	const { program } = madeUpProgram([{ id: "a", title: "One" }]);
	const fails = async () => Promise.reject(new Error("Arbor can't read projects.json: a comma is missing."));
	Object.assign(program.backend, { projects: fails, providers: fails });
	activate(madeUpContext(), async () => program);
	await pause(20);
	const view = code.openSide();
	expect(firstOf(view)!.sessions.map(({ id }) => id)).toEqual(["a"]);
	await begin(view);
	await expect(view.ask("backend", "projects")).rejects.toThrow("a comma is missing");
	await code.run("arbor.next");
	expect(code.panels[0].title).toBe("One");
	expect(code.said).toEqual([]);
});

test("what was folded is there again: after the view was put elsewhere, and after a restart", async () => {
	const store = memento();
	await start([{ id: "a" }], madeUpContext(store));
	const view = code.openSide();
	await begin(view);
	await view.ask("shell", "keep", { p1: false });
	view.dispose();
	expect(await begin(code.openSide())).toMatchObject({ kept: { p1: false } });
	await start([{ id: "a" }], madeUpContext(memento(store.kept)));
	const later = code.openSide();
	expect(firstOf(later)!.begun.kept).toEqual({ p1: false });
	await begin(later);
	await later.ask("shell", "keep", null);
	expect(store.kept.size).toBe(0);
});

test("the number at the icon counts what waits: before the page was opened, with it, and after it", async () => {
	const { made } = await start([{ id: "a", state: "waitsForYou" }, { id: "b" }]);
	expect(code.count.badge).toEqual({ value: 1, tooltip: "1 session waits for you" });
	made.change("b", { state: "waitsForYou" });
	expect(code.count.badge).toEqual({ value: 2, tooltip: "2 sessions wait for you" });
	const view = code.openSide();
	expect([code.count.badge, view.badge?.value]).toEqual([undefined, 2]);
	view.show(false);
	made.tell({ type: "sessionGone", session: "a" });
	expect(view.badge?.value).toBe(1);
	view.dispose();
	expect(code.count.badge?.value).toBe(1);
	const other = code.openSide();
	made.change("b", { state: "working" });
	expect([code.count.badge, other.badge]).toEqual([undefined, undefined]);
});

test("the side bar hears what the tab in front shows, also while a file is looked at", async () => {
	const { made } = await start([{ id: "a" }, { id: "b" }]);
	const view = code.openSide();
	await begin(view);
	for (const session of ["a", "b"]) await view.ask("shell", "openPlace", { page: "chat", session });
	const [a, b] = code.panels;
	b.show(true, false);
	a.show(false);
	expect(said(view)).toEqual([{ page: "chat", session: "a" }, { page: "chat", session: "b" }]);
	expect(await begin(view)).toMatchObject({ front: { page: "chat", session: "b" } });
	b.dispose();
	expect(said(view).at(-1)).toBeNull();
	a.show(true);
	await code.run("arbor.settings");
	expect(said(view).slice(-2)).toEqual([{ page: "chat", session: "a" }, { page: "settings", at: "" }]);
	made.tell({ type: "sessionGone", session: "a" });
	expect(said(view)).toHaveLength(5);
});

test("a view that is gone hears nothing more, and the next one all", async () => {
	const { made, hearing } = await start([{ id: "a" }]);
	const before = hearing.size;
	const one = code.openSide();
	await begin(one);
	const two = code.openSide();
	one.dispose();
	await begin(two);
	expect(hearing.size).toBe(before + 1);
	made.change("a", { title: "Later" });
	expect([one, two].map((view) => view.events().filter(({ type }) => type === "session").length)).toEqual([0, 1]);
});

test("a session's name, project and end, for the one in front", async () => {
	const { made } = await start([{ id: "a", title: "One" }, { id: "b", parent: "a" }]);
	await code.run("arbor.rename");
	expect(code.said).toEqual(["Arbor: No session is open in front."]);
	await open("a");
	code.answers = ["  Better  "];
	await code.run("arbor.rename");
	expect(made.sessions.get("a")!.title).toBe("Better");
	code.answers = [undefined];
	await code.run("arbor.rename");
	expect(made.sessions.get("a")!.title).toBe("Better");

	code.answers = ["$(add) New Project...", tempFolder(), "Shop"];
	await code.run("arbor.move");
	expect(made.sessions.get("a")!.project).toBe("p1");
	await pause(5);
	code.answers = ["$(close) No Project"];
	await code.run("arbor.move");
	expect(made.sessions.get("a")!.project).toBeNull();
	code.answers = ["Shop"];
	await code.run("arbor.move");
	expect(made.sessions.get("a")!.project).toBe("p1");

	code.answers = [undefined];
	await code.run("arbor.delete");
	expect(made.sessions.has("a")).toBe(true);
	code.answers = ["Delete"];
	await code.run("arbor.delete");
	expect(made.sessions.has("a")).toBe(false);
	expect(code.panels[0].disposed).toBe(true);
});

test("next and previous go round the list, also while the side bar was never opened", async () => {
	await start([{ id: "a", title: "", updated: 3 }, { id: "b", title: "Two", updated: 2 }, { id: "c", title: "Three", updated: 1 }]);
	const shown = async () => (await begin(code.panels.find(({ active }) => active)!)).place.session;
	const seen = [];
	for (const step of ["next", "next", "next", "next", "previous"]) {
		await code.run(`arbor.${step}`);
		seen.push(await shown());
	}
	expect(seen.join("")).toBe("abcac");
	expect(code.panels).toHaveLength(3);
	code.answers = ["New session"];
	await code.run("arbor.find");
	expect(await shown()).toBe("a");
});

test("a tab has its provider's icon only where sessions run on more than one", async () => {
	const model = (provider: string) => ({ provider, model: `${provider}-model` });
	const { made } = await start([{ id: "a", model: model("x") }, { id: "b", model: model("x") }]);
	made.providers = ["anthropic", "openrouter"].map((known, at) => ({ id: "xy"[at], name: "", known, values: {}, secrets: [] }));
	made.tell({ type: "changed", what: "providers" });
	await pause(5);
	await open("a");
	expect(String(code.panels[0].iconPath)).toContain("idle.svg");
	made.change("b", { model: model("y") });
	made.change("a", {});
	expect(String(code.panels[0].iconPath)).toContain("claude.svg");
	made.change("a", { state: "waitsForYou" });
	expect(String(code.panels[0].iconPath)).toContain("waitsForYou.svg");
});

test("a provider's icon", () => {
	const icon = (known: string, url = "", local = false) =>
		iconOf({ id: "", name: "", known, values: { url }, secrets: [] }, { id: known, name: "", about: "", local, keyPage: "", fields: [] });
	expect(["anthropic", "openrouter", "google", "vertex", "azure", "groq"].map((known) => icon(known))).toEqual([
		"claude", "openrouter", "gemini", "gemini", "openai", "cloud",
	]);
	const own = (...urls: string[]) => urls.map((url) => icon("custom", url)).join();
	expect(own("http://localhost:1/v1", "http://192.168.1.5", "http://nas/v1", "http://[::1]:8")).toBe("local,local,local,local");
	expect(own("https://api.example.com/v1", "http://172.40.0.1", "nonsense")).toBe("cloud,cloud,cloud");
	expect(icon("ollama", "", true)).toBe("local");
});

// ---- Tabs

test("a session has one tab, with its name and its mark; a new one gets them when it begins", async () => {
	const { made } = await start([{ id: "a", title: "One" }]);
	await open("a");
	await open("a");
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

	await made.tell({ type: "sessionGone", session: "a" });
	expect(code.panels[0].disposed).toBe(true);
});

test("the browser opens beside the chat it is asked from, one tab for each session", async () => {
	await start([{ id: "a" }, { id: "b" }]);
	await code.run("arbor.browser");
	expect(code.panels.map(({ column }) => column)).toEqual([-1]);
	await code.run("arbor.new");
	const chat = code.panels[1];
	await begin(chat);
	await chat.ask("shell", "openPlace", { page: "browser", id: null, session: "a" });
	await chat.ask("shell", "openPlace", { page: "browser", id: "p1", session: "a" });
	await chat.ask("shell", "openPlace", { page: "browser", id: null, session: "b" });
	expect(code.panels.map(({ column }) => column)).toEqual([-1, -1, -2, -2]);
	expect((await begin(code.panels[2])).place).toEqual({ page: "browser", id: "p1", session: "a" });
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
	const { made, hearing } = await start([{ id: "a" }]);
	await open("a");
	const before = hearing.size;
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
	await start([{ id: "a", title: "One" }], madeUpContext(store));
	await open("a");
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

test("a tab that VS Code hasn't given back yet is looked at, and gets no second one", async () => {
	const store = memento();
	const sessions = ["a", "b", "c"].map((id) => ({ id, title: id === "c" ? "Other" : "Same name" }));
	const { made } = await start(sessions, madeUpContext(store));
	for (const id of ["a", "b", "c"]) await open(id);
	const old = code.panels.map(({ id }) => id);
	// It has another name since, which the sleeping tab doesn't show.
	made.sessions.get("b")!.title = "Later";

	/** After a restart: two groups, and Arbor's tabs come back only when they are looked at. */
	const again = async (does = true) => {
		code.panels = [];
		const tab = (label: string) => ({ label, input: new TabInputWebview("mainThreadWebview-arbor.page") });
		const file = { label: "Same name", input: {} };
		code.groups = [{ viewColumn: 1, tabs: [file, tab("Other")] }, { viewColumn: 2, tabs: [tab("Same name"), tab("Same name")] }];
		const looked: string[] = [];
		const back = new Set<string>();
		let group = 1;
		code.does["workbench.action.focusFirstEditorGroup"] = () => (group = 1);
		code.does["workbench.action.focusSecondEditorGroup"] = () => (group = 2);
		code.does["workbench.action.openEditorAtIndex"] = (index: number) => {
			looked.push(`${group}.${index}`);
			const id = old[group === 1 ? 2 : index];
			if (!does || back.has(id)) return;
			back.add(id);
			const panel = new Panel("arbor.page");
			code.panels.push(panel);
			setTimeout(() => code.serializer!.deserializeWebviewPanel(panel, id), 10);
		};
		await start([...made.sessions.values()], madeUpContext(memento(new Map(store.kept))));
		return looked;
	};
	const places = () => Promise.all(code.panels.map(async (panel) => (await begin(panel)).place.session));
	const looked = await again();
	const view = code.openSide();
	await begin(view);
	await Promise.all([1, 2].map(() => view.ask("shell", "openPlace", { page: "chat", session: "c" })));
	expect([await places(), looked[0]]).toEqual([["c"], "1.1"]);
	await open("b");
	expect(looked.slice(-2)).toEqual(["2.0", "2.1"]);
	expect((await places()).sort()).toEqual(["a", "b", "c"]);
	expect(code.panels.at(-1)!.active).toBe(true);
	// A new session is never one from before.
	const before = looked.length;
	await code.run("arbor.new");
	expect([looked.length, code.panels.length]).toEqual([before, 4]);

	// It was closed before it came back, or it doesn't come: a new one.
	const closed = await again();
	code.groups = [];
	await open("c");
	expect([closed, await places()]).toEqual([[], ["c"]]);
	const never = await again(false);
	await open("c");
	expect([never, await places()]).toEqual([["1.1"], ["c"]]);
});

test("a tab that was left before it could say which it is comes back by its name, if only one has it", async () => {
	const store = memento();
	const sessions = ["Hats", "Twice", "Twice"].map((title, at) => ({ id: "abc"[at], title }));
	await start(sessions, madeUpContext(store));
	for (const id of ["a", "b", "c"]) await open(id);
	code.panels = [];
	await start(sessions, madeUpContext(memento(store.kept)));
	const back = async (title: string) => {
		const panel = new Panel("arbor.page");
		panel.title = title;
		await code.serializer!.deserializeWebviewPanel(panel, undefined);
		return (await begin(panel)).place.session;
	};
	expect([await back("Hats"), await back("Hats"), await back("Twice")]).toEqual(["a", null, null]);

	// 5.0.5 kept no name. It is the session's of now; of one that isn't known any tab could be the one.
	const older = async (...entries: [session: string, title?: string][]) => {
		const kept = memento();
		for (const [session, title] of entries) await kept.update(`tab of ${session}`, { place: { page: "chat", session }, state: null, title });
		await start(sessions, madeUpContext(kept));
		return back("Hats");
	};
	expect([await older(["a"]), await older(["b", "Hats"], ["c"])]).toEqual(["a", "b"]);
	expect([await older(["b", "Hats"], ["a"]), await older(["b", "Hats"], ["gone"]), await older(["gone"])]).toEqual([null, null, null]);
});

test("looking for a tab that isn't back passes by those that are, and what is kept of a closed one goes", async () => {
	const store = memento();
	const sessions = ["a", "b"].map((id) => ({ id, title: "Same name" }));
	await start(sessions, madeUpContext(store));
	for (const id of ["a", "b"]) await open(id);
	const [a, b] = code.panels.map(({ id }) => id);
	const tab = () => ({ label: "Same name", input: new TabInputWebview("mainThreadWebview-arbor.page") });

	// Only the first is back, and it is in front of the other one, or behind it.
	const looked: number[] = [];
	let front = 0;
	const again = async () => {
		front = 0;
		const tabs = [0, 1].map((at) => ({ ...tab(), get isActive() { return front === at; } }));
		Object.assign(code, { panels: [], groups: [{ viewColumn: 1, tabs }] });
		const kept = memento(new Map(store.kept));
		await start(sessions, madeUpContext(kept));
		const back = async (id: string) => {
			const panel = new Panel("arbor.page");
			panel.title = "Same name";
			code.panels.push(panel);
			await code.serializer!.deserializeWebviewPanel(panel, id);
			panel.show(true);
			front = id === a ? 0 : 1;
		};
		await back(a);
		looked.length = 0;
		const view = code.openSide();
		await begin(view);
		return { kept, back, click: () => view.ask("shell", "openPlace", { page: "chat", session: "b" }) };
	};
	const one = await again();
	code.does["workbench.action.openEditorAtIndex"] = async (index: number) => {
		looked.push(index);
		if (index === 0) code.panels[0].show(true);
		else {
			code.panels[0].show(false);
			setTimeout(() => one.back(b), 10);
		}
	};
	const begun = performance.now();
	await one.click();
	expect(performance.now() - begun).toBeLessThan(500);
	expect([looked, code.panels.map(({ id }) => id)]).toEqual([[1], [a, b]]);

	// VS Code tells late that the first is no longer in front, or that it is.
	for (const behind of [false, true]) {
		const slow = await again();
		if (behind) {
			code.panels[0].show(false);
			front = -1;
		}
		code.does["workbench.action.openEditorAtIndex"] = (index: number) => {
			looked.push(index);
			front = index;
			setTimeout(() => code.panels[0].show(index === 0), 60);
			if (index === 1) setTimeout(() => slow.back(b), 90);
		};
		await slow.click();
		expect([looked, code.panels.map(({ id }) => id)]).toEqual([behind ? [0, 1] : [1], [a, b]]);
	}

	// The second was closed before it was back, and nobody saw it: no tab is looked at, and two clicks at once make one.
	const two = await again();
	code.groups = [{ viewColumn: 1, tabs: [tab()] }];
	await Promise.all([two.click(), two.click()]);
	expect([looked, code.panels.length]).toEqual([[], 2]);
	// One that never comes: the same.
	const three = await again();
	code.does["workbench.action.openEditorAtIndex"] = () => code.panels[0].show(false);
	await Promise.all([three.click(), three.click()]);
	expect(code.panels).toHaveLength(2);

	// A later click counts: what was still looked for stays behind, also when it comes back after that.
	for (const comes of [true, false]) {
		const late = await again();
		code.does["workbench.action.openEditorAtIndex"] = (index: number) => {
			if (index === 0) return code.panels[0].show(true);
			code.panels[0].show(false);
			if (comes) setTimeout(() => late.back(b), 60);
		};
		const first = late.click();
		await pause(40);
		await code.run("arbor.settings");
		await first;
		await pause(80);
		const settings = code.panels.find(({ title }) => title === "Arbor Settings")!;
		expect([code.panels.length, settings.revealed]).toEqual([comes ? 3 : 2, 0]);
		expect(code.panels.filter(({ revealed }) => revealed)).toEqual([]);
	}

	// What is kept goes with the last tab of that name.
	const four = await again();
	code.groups = [{ viewColumn: 1, tabs: [tab()] }];
	code.closing.fire({ closed: [tab()] });
	expect([...four.kept.kept.keys()].sort()).toEqual([`tab ${a}`, `tab ${b}`].sort());
	code.groups = [{ viewColumn: 1, tabs: [{ label: "Same name", input: {} }] }];
	code.closing.fire({ closed: [tab()] });
	expect([...four.kept.kept.keys()]).toEqual([`tab ${a}`]);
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
	await panel.ask("shell", "openLink", MAIL);
	expect(code.ran.at(-1)).toEqual(["vscode.open", MAIL]);
	for (const bad of ["file:///etc/passwd", "mailto:someone@example.org", `${MAIL}?body=x`, "command:arbor.new", "vscode://x", "javascript:1", "nothing"]) {
		await expect(panel.ask("shell", "openLink", bad)).rejects.toThrow("http");
	}
	expect(await panel.ask("shell", "fileUrl", "/a/b.PNG")).toContain("https://made.up/");
	await expect(panel.ask("shell", "fileUrl", "/a/id_rsa")).rejects.toThrow("Only pictures");
	code.answers = [undefined];
	expect(await panel.ask("shell", "pickFolder")).toBeNull();
});

/** Only Windows has such names. */
const onWindows = process.platform === "win32" ? test : test.skip;
onWindows("a file on another computer is opened only after a yes that names it, and never by itself", async () => {
	const far = (path: string) => `\\\\?\\${path}`;
	const [mine, other] = [tempFolder(), tempFolder()];
	for (const folder of [mine, other]) writeFileSync(join(folder, "a.png"), "picture");
	await start([{ id: "a", folder: far(mine) }]);
	await code.run("arbor.new");
	const [panel] = code.panels;
	await begin(panel);
	const strange = [far(join(other, "a.png")), "\\\\made-up.invalid\\share\\a.png", "//made-up.invalid/share/a.png", "\\\\?\\UNC\\made-up.invalid\\share\\a.png"];
	for (const path of [...strange, "file://made-up.invalid/a.png"]) await expect(panel.ask("shell", "fileUrl", path)).rejects.toThrow("another computer");
	expect(code.said).toEqual([]);

	// No is an end without a word: that the last three aren't there was never found out.
	const ran = code.ran.length;
	for (const path of strange) await panel.ask("shell", "openFile", path, null);
	await panel.ask("shell", "openChange", "a", strange[0]);
	expect(code.said).toEqual([...strange, strange[0]].map((path) => `${path} is on another computer.`));
	expect(code.ran.length).toBe(ran);
	code.answers = ["Open", "Open"];
	await panel.ask("shell", "openFile", strange[0], null);
	await panel.ask("shell", "openChange", "a", strange[0]);
	expect(code.ran.slice(ran).map(([name]) => name)).toEqual(["vscode.open", "vscode.diff"]);

	// The session's own folder is there, and nobody asks.
	code.said = [];
	await panel.ask("shell", "shows", { page: "chat", session: "a" });
	expect(await panel.ask("shell", "fileUrl", far(join(mine, "a.png")))).toContain("https://made.up/");
	await panel.ask("shell", "openFile", far(join(mine, "a.png")), null);
	await panel.ask("shell", "openChange", "a", "a.png");
	expect(code.said).toEqual([]);
	expect((code.ran.at(-1)![2] as Uri).path).toBe(Uri.file(far(join(mine, "a.png"))).path);
});

test("a change is shown from its name in the session's folder, with the file itself on the right", async () => {
	const folder = tempFolder();
	writeFileSync(join(folder, "a.ts"), "one\n");
	await start([{ id: "a", folder }]);
	await code.run("arbor.new");
	await begin(code.panels[0]);
	await code.panels[0].ask("shell", "openChange", "a", "a.ts");
	expect(code.ran.at(-1)![2]).toMatchObject({ scheme: "file", path: Uri.file(join(folder, "a.ts")).path });
});

test("a chat is saved where the user says, whole or not at all, and can be opened", async () => {
	await start([{ id: "a" }]);
	await code.run("arbor.new");
	const [panel] = code.panels;
	await begin(panel);
	const folder = tempFolder();
	const file = join(folder, "hats.md");
	writeFileSync(file, "What was there");
	code.answers = [undefined];
	expect(await panel.ask("shell", "saveChat", "a", "markdown")).toBeNull();
	expect((code.saves[0] as { defaultUri: Uri }).defaultUri.path).toBe("/work/Hats, 24 December.md");
	expect([code.said, readFileSync(file, "utf8")]).toEqual([[], "What was there"]);
	expect(code.saves.map((each) => (each as { filters: unknown }).filters)).toEqual([{ Markdown: ["md"] }]);

	code.answers = [file, "Open"];
	expect(await panel.ask("shell", "saveChat", "a", "markdown")).toBeNull();
	expect(readFileSync(file, "utf8")).toBe(`# Hats\n\n${"Green. قبعة\n".repeat(3)}`);
	await until(() => code.ran.length);
	expect(code.said).toEqual([`The chat is saved in ${Uri.file(file).fsPath}.`]);
	expect(code.ran.at(-1)).toMatchObject(["vscode.open", { path: Uri.file(file).path }, { viewColumn: -2 }]);
	expect(readdirSync(folder)).toEqual(["hats.md"]);

	code.said = [];
	code.answers = [join(folder, "gone", "hats.md")];
	await expect(panel.ask("shell", "saveChat", "a", "markdown")).rejects.toThrow("The chat could not be saved");
	await expect(panel.ask("shell", "saveChat", "none", "markdown")).rejects.toThrow("This session is gone.");
	expect([code.said, readdirSync(folder), code.saves.length]).toEqual([[], ["hats.md"], 3]);
});

test("what is selected goes to the chat that was in front, also while its tab is hidden", async () => {
	await start([{ id: "a" }]);
	await code.run("arbor.add");
	expect(code.said[0]).toContain("No file is open");
	await open("a");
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
	const views: Panel[] = [];
	for (const context of [madeUpContext(), madeUpContext()]) {
		activate(context, async () => program);
		await pause(20);
		views.push(code.openSide());
		await go({ page: "chat", session: "a" }, views.at(-1));
	}
	const [one, two] = code.panels;
	made.change("a", { title: "Two", state: "waitsForYou" });
	expect([one.title, two.title]).toEqual(["Two", "Two"]);
	expect(views.map((view) => view.badge?.value)).toEqual([1, 1]);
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

test("the walkthrough covers no page that is open already, and doesn't come later either", async () => {
	const opened = () => code.ran.filter(([command]) => command === "workbench.action.openWalkthrough").length;
	/** A new user whose program is slow to start. `meanwhile` is what happens until it is there. */
	const slow = async (kept: ReturnType<typeof memento>, meanwhile: () => unknown) => {
		const { program } = madeUpProgram([]);
		let ready = () => {};
		const there = new Promise<void>((done) => (ready = done));
		activate(madeUpContext(memento(), kept), async () => (await there, program));
		await meanwhile();
		ready();
		await pause(20);
	};
	// One that was opened just now: VS Code doesn't list it yet.
	const kept = memento();
	await slow(kept, () => code.run("arbor.new"));
	expect([code.panels.length, opened(), kept.get("welcomed")]).toEqual([1, 0, true]);
	await start([], madeUpContext(memento(), kept));
	expect(opened()).toBe(0);
	// One from before a restart that nobody has looked at yet: only VS Code knows it.
	const tab = (type: string) => [{ viewColumn: 1, tabs: [{ label: "A tab", input: new TabInputWebview(`mainThreadWebview-${type}`) }] }];
	await slow(memento(), () => (code.groups = tab("arbor.page")));
	expect(opened()).toBe(0);
	// A tab of somebody else's doesn't count.
	await slow(memento(), () => (code.groups = tab("other.page")));
	expect(opened()).toBe(1);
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
	expect(about.contributes.views.arbor.map(({ id }) => id)).toEqual(["arbor.sessions", "arbor.count"]);
	const files = [
		about.icon, ...about.contributes.viewsContainers.activitybar.map(({ icon }) => icon),
		...about.contributes.walkthroughs[0].steps.map(({ media }) => media.markdown),
	];
	for (const file of files) expect(readFileSync(join(import.meta.dirname, file)).length).toBeGreaterThan(100);
});
