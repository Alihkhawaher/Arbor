import { afterAll, expect, test } from "bun:test";
import dns from "node:dns/promises";
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import type { AddressInfo } from "node:net";
import { basename, join } from "node:path";
import { madeUpContext, madeUpHost, madeUpSession, tempFolder } from "../testing";
import type { Args } from "../api";
import { request } from "../net";
import { ALSO } from "./args";
import { askTool, heading, Skills } from "./ask";
import { openTools } from "./index";
import { pageText } from "./page";
import { webTool } from "./web";

const wait = (time: number) => new Promise((done) => setTimeout(done, time));

test("the text of a page", () => {
	const page = `<!DOCTYPE html><html><head><title>Fish &amp; chips</title><style>p > a { }</style></head><body class="[&>p]:x"><!-- <p>no</p> -->
		<nav><a href="/x">Menu</a><nav>inner</nav> more</nav><h1>All&nbsp;of it</h1><p>One <b>bold</b>
		word, <a title="a > b" href='../next?a=1&amp;b=2'>next <i>page</i></a><br>line 2 &#x41;&#66;&unknown; 1 < 2</p>
		<ul><li>first<li><p>second</p></li></ul><pre>a  &lt;b&gt;
  c</pre><script>if (a < b) document.write("<p>x</p>")</script><table><tr><th>k</th><td>v</td></tr></table><img src=a.png alt="A cat"><a href="javascript:x()">do</a></body>`;
	expect(pageText(page, "https://a.example/docs/here/")).toBe(
		"Fish & chips\n\n# All of it\n\nOne bold word, [next page](https://a.example/docs/next?a=1&b=2)\nline 2 AB&unknown; 1 < 2\n\n- first\n- second\n\n```\na  <b>\n  c\n```\n\nk | v |\n\n[Picture: A cat]do",
	);
	const start = process.cpuUsage().user; // Not the clock's: others may run beside it.
	for (const part of ["<", "<!--", "<a href=\"", "<script>", "<div>", "```\n", "&#", "</a>", "\n- ",
		"<p x='"]) pageText(part.repeat(20_000), "https://a.example/");
	expect(process.cpuUsage().user - start).toBeLessThan(10_000_000);
});

const pages: Record<string, (asked: IncomingMessage, answer: ServerResponse) => void> = {
	"/": (_, answer) => answer.setHeader("content-type", "text/html").end("<title>Home</title><p>Hello</p>"),
	"/old": (_, answer) => answer.setHeader("content-type",
		"text/html; charset=windows-1256").end(Buffer.from([0xe3, 0xd1, 0xcd, 0xc8, 0xc7])),
	"/json": (_, answer) => answer.setHeader("content-type", "application/json").end('{"a": "<b>"}'),
	"/moved": (_, answer) => answer.writeHead(302, { location: "/json" }).end(),
	"/round": (_, answer) => answer.writeHead(302, { location: "/round" }).end(),
	"/away": (_, answer) => answer.writeHead(302, { location: "http://127.0.0.2:9/secret" }).end(),
	"/file": (_, answer) => answer.writeHead(302, { location: "file:///etc/passwd" }).end(),
	"/none": (_, answer) => answer.writeHead(404).end(),
	"/closed": (_, answer) => answer.writeHead(403).end(),
	"/bytes": (_, answer) => answer.setHeader("content-type", "application/zip").end(Buffer.from([1, 0, 2])),
	"/picture": (_, answer) => answer.setHeader("content-type", "image/png").end("png"),
	"/scripts": (_, answer) => answer.setHeader("content-type", "text/html").end("<script>make()</script>"),
	"/large": (_, answer) => answer.setHeader("content-type", "text/plain").end("x".repeat(11 * 2 ** 20)),
	"/slow": () => {},
};
const server = createServer((asked, answer) => pages[asked.url ?? ""](asked, answer));
const listening = new Promise<string>((done) =>
	server.listen(0, "127.0.0.1", () => done(`http://127.0.0.1:${(server.address() as AddressInfo).port}`)));
afterAll(() => {
	server.closeAllConnections();
	server.close();
});

test("web_fetch", async () => {
	const top = await listening;
	const context = madeUpContext();
	const get = async (path: string) => (await webTool.run({ url: `${top}${path}#part` }, context)).text.replace(/^\[.*\]\n/, "");
	expect(await get("/")).toBe("Home\n\nHello");
	expect(await get("/old")).toBe("مرحبا");
	expect(await get("/json")).toBe('{"a": "<b>"}');
	expect((await webTool.run({ url: `${top}/moved` }, context)).text).toBe(`[${top}/json]\n{"a": "<b>"}`);
	expect(await get("/scripts")).toContain("its scripts make it");
	const picture = await webTool.run({ url: `${top}/picture` }, context);
	expect(readFileSync(picture.files?.[0] ?? "", "utf8")).toBe("png");
	for (const [path, message] of [["/round", "again and again"], ["/away", "It wasn't opened"], ["/file", "no web address"],
		["/none", "don't guess"], ["/closed", "sign-in"], ["/bytes", "is no text"], ["/large", "10 MB"]]) {
		expect(get(path), path).rejects.toThrow(message);
	}
	const slow = get("/slow");
	setTimeout(context.stop, 50);
	expect(slow).rejects.toThrow("topped");
	const needs = async (url: string) => (await webTool.check({ url }, context)).needs ?? [];
	for (const near of ["localhost:3000", "http://[::1]/", "192.168.1.1", "http://0x7f.1/"]) expect((await needs(near))[0].why,
		near).toContain("this computer or its network");
	expect(await needs("https://93.184.215.14/a")).toEqual([]);
	// What is sent out may stand at the end of a long address.
	const long = `https://93.184.215.14/a?${"b=1&".repeat(200)}key=secret`;
	expect(await webTool.check({ url: long }, context)).toMatchObject({ detail: long, detailKind: "text" });
	expect((await webTool.check({ url: "https://93.184.215.14/a" }, context)).detail).toBeUndefined();
	context.host.yes.add(`one ${(await needs(top))[0].again?.keys[0]}`);
	expect(await needs(top)).toEqual([]);
	for (const url of ["ftp://a.example", "", "https://a:b@a.example/"]) expect(webTool.check({ url }, context) as Promise<unknown>,
		url).rejects.toThrow();
});

test("a page is asked for at the addresses that were looked at, whatever the name says later", async () => {
	const top = await listening;
	// Until `net` takes addresses, the made-up name would be asked for outside.
	const early: Record<string, unknown> = { at: [], redirects: false };
	if (await request(`${top}/json`, early).then(() => true, () => false)) return;
	const { port } = new URL(top);
	const context = madeUpContext();
	const says: string[] = ["127.0.0.1", "93.184.215.14"]; // What the name leads to, one time after the other.
	const { lookup } = dns;
	dns.lookup = (async () => [{ address: says.shift(), family: 4 }]) as unknown as typeof lookup;
	try {
		// It was near when the user was asked, and that is where it goes.
		const url = `http://made-up.example:${port}`;
		expect((await webTool.check({ url: `${url}/json` }, context)).needs?.[0].why).toContain("this computer or its network");
		expect((await webTool.run({ url: `${url}/json` }, context)).text).toBe(`[${url}/json]\n{"a": "<b>"}`);
		expect((await webTool.run({ url: `${url}/moved` }, context)).text).toContain('{"a": "<b>"}');
		expect(says).toEqual(["93.184.215.14"]);
		// Another name is looked at by itself.
		says[0] = "127.0.0.1";
		pages["/other"] = (_, answer) => answer.writeHead(302, { location: `http://made-up-too.example:${port}/json` }).end();
		const why = await webTool.run({ url: `${url}/other` }, context).then(() => "", (error: Error) => error.message);
		expect(why).toContain("It wasn't opened");
	} finally {
		dns.lookup = lookup;
	}
});

test("ask_user_question", async () => {
	const context = madeUpContext();
	const asked: [string, string[]][] = [];
	let answer: string | null = "blue";
	context.ask = async (question, options) => {
		asked.push([question, options]);
		return answer;
	};
	expect((await askTool.run({ question: "Which?", options: '["red", "blue", "red"]' },
		context)).text).toBe("The user's answer: blue");
	expect((await askTool.run({ question: "Which?", follow_up: [] }, context)).ok).toBe(true);
	expect(asked).toEqual([["Which?", ["red", "blue"]], ["Which?", []]]);
	answer = " ";
	expect((await askTool.run({ question: "Which?" }, context)).text).toContain("Decide yourself");
	answer = null;
	expect(askTool.run({ question: "Which?" }, context)).rejects.toThrow("stopped");
});

test("the skills that come along", () => {
	const top = join(import.meta.dirname, "files", "skills");
	// Those of src/connect/media, and of devbox VM Manager's own server.
	const media = "generate_image edit_image generate_speech generate_video transcribe_audio list_media_models read_media";
	const others = `${media} run_image create_vm write_file read_file deploy_image share_folder get_task serial_log image_logs stop_image remove_container delete_vm pull_image`;
	// Words of its answers and arguments.
	const words = "ready_for_images next_step images_only accel_hint task_id wait_for from_seconds to_seconds";
	const known = new Set(`${others} ${words}`.split(" "));
	const skills = new Skills([top]).all(tempFolder());
	expect(skills.map(({ folder }) => basename(folder))).toEqual(readdirSync(top).sort());
	for (const { name, about, folder } of skills) {
		expect(basename(folder)).toBe(name);
		expect(about.length, name).toBeGreaterThan(40);
		const text = readFileSync(join(folder, "SKILL.md"), "utf8");
		const named = [...text.matchAll(/\b[a-z]+(?:_[a-z]+)+\b/g)].map(([one]) => one);
		expect(named.filter((one) => !known.has(one)), name).toEqual([]);
	}
});

test("a skill that comes along is offered where it is of use, and one of the user's always", () => {
	const top = join(import.meta.dirname, "files", "skills");
	const system = process.platform;
	const names = (platform: string, servers: string[], own: string[]) => {
		Object.defineProperty(process, "platform", { value: platform });
		return new Skills(own, undefined, () => servers).all(tempFolder()).map(({ name }) => name);
	};
	const all = ["arbor-media", "devbox-vms", "windows-sandbox"];
	const none = tempFolder();
	try {
		expect(names("win32", ["exa"], [none, top])).toEqual(["arbor-media", "windows-sandbox"]);
		expect(names("win32", ["devbox-vms"], [none, top])).toEqual(all);
		for (const other of ["linux", "darwin"]) expect(names(other, [], [none, top])).toEqual(["arbor-media"]);
		expect(names("linux", [], [top])).toEqual(all);
	} finally {
		Object.defineProperty(process, "platform", { value: system });
	}
});

test("skills, and all tools together", async () => {
	expect(heading("---\nname: a\ndescription: >\n  one\n  two: 2\nother: 'x'\n---\nname: b")).toEqual({ name: "a",
		description: "one two: 2", other: "x" });
	const [folder, data] = [tempFolder(), tempFolder()];
	const write = (top: string, name: string, about: string) => {
		mkdirSync(join(top, name), { recursive: true });
		writeFileSync(join(top, name, "SKILL.md"), `---\nname: ${name}\ndescription: ${about}\n---\n\n# How\n`);
	};
	write(join(folder, ".claude", "skills"), "deploy", "of the project");
	write(join(data, "skills"), "deploy", "of the user");
	write(join(data, "skills"), "letters", "of the user");
	write(join(folder, ".arbor", "skills"), "arbor-media", "of the project");
	mkdirSync(join(data, "skills", "empty"));
	const { source, workspace, checkpoints } = openTools({ data, files: join(import.meta.dirname, "files"), servers: () => ["devbox-vms"] });
	const ofWindows = process.platform === "win32" ? ["windows-sandbox"] : [];
	const session = madeUpSession({ folder });
	const host = madeUpHost({ data, list: [session] });
	for (const { key, default: value } of source.settings ?? []) host.settings[key] = value;
	expect(source.tools(session)).toEqual([]);
	source.start?.(host);
	const tools = source.tools(session);
	expect(tools.map(({ name }) => name).sort()).toEqual(
		["ask_user_question", "delete_file", "edit", "glob", "grep_search", "read_file", "run_shell_command", "skill", "web_fetch",
			"write_file"],
	);
	const names = tools.flatMap(({ name, also = [] }) => [name, ...also]);
	expect(names.length).toBe(new Set(names).size);
	const prompt = await source.prompt?.(session);
	expect(prompt).toContain("- deploy (the user's, not the project's): of the user\n- letters: of the user\n- arbor-media: of the project\n");
	expect((await workspace.skills(folder)).map(({ name }) => name)).toEqual(["deploy", "letters", "arbor-media", "devbox-vms",
		...ofWindows]);
	const skill = tools.find(({ name }) => name === "skill");
	const context = madeUpContext({ folder }, host);
	expect((await skill?.run({ name: "/Letters" }, context))?.text).toMatch(/skills\/letters\]\n# How$/);
	expect(skill?.run({ skill: "none" }, context) as Promise<unknown>).rejects.toThrow("There are: deploy, letters");
	host.settings["skills.off"] = ["Deploy", "arbor-media"];
	expect((await workspace.skills(folder)).map(({ name }) => name)).toEqual(["letters", "devbox-vms", ...ofWindows]);
	expect(await source.prompt?.(session)).not.toContain("deploy");
	expect(new Skills([]).prompt(tempFolder())).toBe("");
	expect(await checkpoints.make(session, 1, context.signal)).toContain("no git repository");
	// Logs and pictures go with their session, and with no other.
	const kept = ["one", "other"].flatMap((id) => ["commands", "web"].map((name) => join(data, name, id)));
	for (const place of kept) {
		mkdirSync(place, { recursive: true });
		writeFileSync(join(place, "a.log"), "");
	}
	for (const id of ["one", "", ".", ".."]) source.sessionGone?.(id);
	while (kept.slice(0, 2).some((place) => existsSync(place))) await wait(20);
	await wait(100);
	expect(kept.map((place) => existsSync(join(place, "a.log")))).toEqual([false, false, true, true]);
	await source.stop?.();
});

test("a hook sees what a tool will do, by whatever name the model says it", async () => {
	const [folder, data] = [tempFolder(), tempFolder()];
	writeFileSync(join(folder, "a.txt"), "one\n");
	const session = madeUpSession({ folder });
	const host = madeUpHost({ data, list: [session], settings: { "skills.off": [], "commands.shell": "auto", "commands.timeout": 60, "checkpoints.on": false } });
	const { source } = openTools({ data, files: tempFolder() });
	source.start?.(host);
	const context = madeUpContext({ folder }, host);
	const own: Record<string, unknown> = { file_path: "a.txt", old_string: "one", new_string: "two", content: "three", command: "echo x", pattern: "o",
		path: ".", glob: "*.txt", offset: 1, limit: 2, url: "https://example.com/a", skill: "x", question: "Which?", options: ["a", "b"], replace_all: true, run_in_background: true };
	const tools = source.tools(session);
	const read = tools.find(({ name }) => name === "read_file");
	await read?.run({ file_path: "a.txt" }, context); // So that it may be written over.
	for (const tool of tools) {
		const names = Object.keys((tool.schema as { properties: object }).properties);
		const plain: Args = Object.fromEntries(names.map((name) => [name, own[name]]));
		expect(Object.values(plain), tool.name).not.toContain(undefined);
		const wanted = JSON.stringify(await tool.check(plain, context));
		const same = async (args: Args) => {
			const named = tool.named?.(args) as Args;
			expect(Object.fromEntries(names.map((name) => [name, named[name]])), `${tool.name} ${JSON.stringify(args)}`).toEqual(plain);
			// The tool takes both for the same. The recycle bin takes half a second to ask, and its tool finds its file as the others do.
			if (tool.name !== "delete_file") expect(JSON.stringify(await tool.check(args, context))).toBe(wanted);
		};
		await same(plain);
		for (const name of names) {
			const { [name]: value, ...rest } = plain;
			if (Array.isArray(value)) {
				await same({ ...rest, [name]: JSON.stringify(value) });
				continue;
			}
			// What is another argument of this tool means that one.
			for (const also of [name.toUpperCase(), ...(ALSO[name] ?? []).filter((also) => !names.includes(also))]) {
				await same({ ...rest, [also]: value });
				await same({ ...rest, [also]: [String(value)] });
				await same({ ...rest, [also]: JSON.stringify([String(value)]) });
				await same({ ...rest, all: [{ [also]: value }] });
			}
		}
		// What it refuses goes through as it is.
		for (const wrong of [{}, { command: ["a", "b"], file_path: { a: 1 }, limit: "x", path: null, more: 1 }]) expect(tool.named?.(wrong)).toEqual(wrong);
	}
	// One wrong argument doesn't hide the others.
	expect(read?.named?.({ path: "a.txt", limit: "x" })).toEqual({ path: "a.txt", file_path: "a.txt", limit: "x" });
	await source.stop?.();
}, 60_000);
