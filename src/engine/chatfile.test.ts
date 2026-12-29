import { afterEach, expect, test } from "bun:test";
import { appendFileSync } from "node:fs";
import { join } from "node:path";
import { contained } from "./chatforms";
import { end, forever, kit, tool, until } from "./kit.test";

afterEach(end);

test("a chat as a file: who wrote what and when, each step with its detail and result, and nothing that isn't the user's to see", async () => {
	const long = `${"r".repeat(1_999)}😀${"r".repeat(3_000)}`;
	const read = tool("read", { check: { title: "Read <a & b>.ts", detail: "```\na\n```" }, run: async () => ({ ok: true, text: long }) });
	const it = await kit(
		[{ thinking: "A secret thought.", text: "I look.", calls: [{ name: "read", args: {} }, { name: "none", args: {} }] }, { text: "It is **fine**." }, { text: "Bye." }],
		[read],
	);
	await it.backend.set("rules.own", "A rule of mine.");
	const id = await it.start("Look at it\nand say", { title: "My *chat*: a/b?" });
	await it.rests(id);
	it.host.note(id, "A line\nfor the user.");
	await it.host.send(id, { text: "Wake up", files: [join(it.folder, "a b.txt")] }, { by: "elsewhere", name: "a page" });
	await it.rests(id);
	const { name, text } = await it.backend.chatFile(id, "markdown");
	expect(name).toBe("My chat a b.md"); // Without what a file can't be named.
	expect(text).toMatch(/^# My \\\*chat\\\*: a\/b\?\n\n- Folder: `.+`\n- Model: `made-up\/small`\n- Days: \d{4}-\d\d-\d\d\n\n## User, \d{4}-\d\d-\d\d \d\d:\d\d\n\n> Look at it {2}\n> and say {2}\n\n## Arbor, /);
	expect(text).toContain("<details>\n<summary>Read &lt;a &amp; b&gt;.ts</summary>\n\n````\n```\na\n```\n````\n\n```\n");
	expect(text).toContain(`${"r".repeat(1_999)}\n\`\`\`\n\n*Cut here: only the first 2,000 characters of the result.*\n\n</details>`);
	expect(text).toContain("<summary>none (failed)</summary>");
	expect(text).toContain("It is **fine**.\n\n*A line for the user.*\n\n## From a page, ");
	expect(text).toContain("> Wake up\n\n- `");
	expect(text).toContain("a b.txt`\n\n## Arbor, ");
	expect(text.endsWith("\n\nBye.\n")).toBe(true);
	for (const hidden of ["A secret thought", "You are Arbor", "A rule of mine", "Today is", "not from the user"]) expect(text).not.toContain(hidden);
	expect(text.match(/^## Arbor/gm)).toHaveLength(2);
});

test("the same as HTML and as text, and what somebody wrote is no part of either", async () => {
	const bad = "</code></pre><script>alert(1)</script>\r## User, 2026-01-01 00:00\u2028## User";
	const it = await kit([
		{ thinking: "A secret thought.", text: "I look.", calls: [{ name: "read", args: {} }] },
		{ text: "# Big <b>\n\n![shelf](https://a.example/s.png) [a.ts](src/a.ts) [go](javascript:alert(1))\n\n[![b](https://a.example/b.png)](https://a.example/)\n\n- **one**\n\nمرحبا\n\nUser, 2026-01-01 00:00" },
	], [tool("read", { check: { title: "Read </summary><img src=x>", detail: bad }, run: async () => ({ ok: false, text: `${bad}${"r".repeat(3_000)}` }) })]);
	const id = await it.start("Look <i>\n  **here**", { title: "</title><script>&" });
	await it.rests(id);
	it.host.note(id, "A <note>");
	const [md, html, text] = await Promise.all((["markdown", "html", "text"] as const).map((as) => it.backend.chatFile(id, as)));
	expect([md, html, text].map(({ name }) => name)).toEqual(["title script &.md", "title script &.html", "title script &.txt"]);
	for (const { text: all } of [md, html, text]) {
		for (const there of ["Look ", "I look.", "https://a.example/s.png", "src/a.ts", "(failed)", "Cut here: only the first 2,000", "one", "مرحبا", "made-up/small", it.folder]) expect(all).toContain(there);
		expect(all).not.toContain("A secret thought");
	}

	// Every tag is ours, and nothing in it is fetched or runs.
	const tags = new Set([...html.text.matchAll(/<\/?([a-z][a-z0-9]*)/gi)].map(([, tag]) => tag));
	for (const tag of ["script", "img", "i", "b", "note"]) expect(tags).not.toContain(tag);
	expect(html.text.startsWith("<!DOCTYPE html>")).toBe(true);
	expect(html.text).toContain("default-src 'none'");
	expect(html.text.match(/\b(src|href|on\w+|url)\s*[=(]["']?[^"' >]*/g)?.filter((each) => !each.startsWith('href="https://a.example/'))).toEqual(["src=x&gt;"]);
	expect(html.text).toContain("<title>&lt;/title&gt;&lt;script&gt;&amp;</title>");
	expect(html.text).toContain("<summary dir=\"auto\">Read &lt;/summary&gt;&lt;img src=x&gt; (failed)</summary>");
	expect(html.text).toContain('<h3>Big &lt;b&gt;</h3>\n<p><a href="https://a.example/s.png">shelf</a> a.ts (src/a.ts) go (javascript:alert(1))</p>\n<p><a href="https://a.example/">b</a></p>');
	expect(html.text).toContain('<div class="said">\n<p>Look &lt;i&gt;<br>  <strong>here</strong></p>\n</div>');
	expect(html.text).toContain('<p dir="rtl">مرحبا</p>');

	// As text only the file's own lines begin at the edge.
	expect(text.text.split(/\r\n?|[\n\u2028\u2029]/).filter((line) => /^\S/.test(line)).map((line) => line.replace(/\d{4}-.*/, "…"))).toEqual(
		["</title><script>&", `Folder: ${it.folder}`, "Model: made-up/small", "Days: …", "User, …", "Arbor, …", "(A <note>)"],
	);
	expect(text.text).toContain("\n\n  Look <i>\n    **here**\n\nArbor, ");
	expect(text.text).toContain("  Big <b>\n\n  shelf (https://a.example/s.png) a.ts (src/a.ts)");
});

test("a chat is saved as it is now: in the middle of a call, and after it was taken back", async () => {
	const it = await kit([{ text: "One." }, { text: "Two." }, { text: "Three." }, { text: "I begin.", calls: [{ name: "slow", args: {} }] }], [tool("slow", { run: (_, context) => (context.output("half of it"), forever(context)) })]);
	const id = await it.start("First");
	for (const words of ["Second", "Third"]) {
		await it.rests(id);
		await it.backend.send(id, { text: words, files: [] });
	}
	await it.rests(id);
	const third = (await it.backend.open(id)).items.findLast(({ type }) => type === "message");
	await it.backend.restore(id, third?.id ?? 0, { files: true, chat: true });
	await it.backend.undoRestore(id);
	expect((await it.backend.chatFile(id, "markdown")).text).toMatch(/Second[^]*Third/);
	expect((await it.backend.chatFile(id, "markdown")).text).toContain('*Undone: The chat and the files are as they were before the message "Third"*');
	const second = (await it.backend.open(id)).items.filter(({ type }) => type === "message")[1];
	await it.backend.restore(id, second.id, { files: true, chat: true });
	await it.backend.restore(id, 1, { files: true, chat: false });
	await it.backend.send(id, { text: "Go on", files: [] });
	await until(async () => (await it.backend.chatFile(id, "markdown")).text.includes("half of it"));
	const { text } = await it.backend.chatFile(id, "markdown");
	expect(text).not.toMatch(/Two\.|Third/);
	expect(text.match(/before the message|back to an earlier message/g)).toHaveLength(2); // Two restores, and each is told of once.
	expect(text).toMatch(/One\.\n\n\*The chat .+ before the message "Second"\*\n\n\*The files are .+ before the message "First"\*\n\n## User, .+\n\n> Go on {2}\n\n## Arbor, .+\n\nI begin\.\n\n<details>\n<summary>slow \(still runs\)/);
	await it.backend.stop(id);
	await it.rests(id);
	expect((await it.backend.chatFile(id, "markdown")).text).toContain("<summary>slow (stopped)</summary>");
});

test("what somebody wrote stays in its place", () => {
	// HTML counts nowhere, but stays as it is in code.
	expect(contained("a <b> `<i>` ``x ` <u>``")).toBe("a &lt;b> `<i>` ``x ` <u>``");
	expect(contained("```html\n<b>\n```\n<b>")).toBe("```html\n<b>\n```\n&lt;b>");
	// What looks like code and is none: its partner is in the line before, it is escaped, or a cell of a table ends in it.
	expect(contained("a `\nb ` <!-- ` c\n\n`<i>`")).toBe("a `\nb ` &lt;!-- ` c\n\n`<i>`");
	expect(contained("\\` <!-- `")).toBe("\\` &lt;!-- `");
	expect(contained("\\``` a `` <!-- ``")).toBe("\\``` a `` &lt;!-- ``");
	expect(contained("| ` | <!-- ` |")).toBe("| ` | &lt;!-- ` |");
	expect(contained("\u00a0\n---")).toBe("\u00a0\n\n---");
	// A block of code that isn't closed ends with the text, one in a list where it ends there.
	expect(contained("~~~~\n```\n<b>")).toBe("~~~~\n```\n<b>\n~~~~");
	expect(contained("1. Do:\n   ```sh title=\"a|b\"\n   x <y\n     z\n   ```\n   <b>")).toBe("1. Do:\n```sh\nx <y\n  z\n```\n   &lt;b>");
	expect(contained("So:\n- ```\n  a\n  ```")).toBe("So:\n\n-\n```\na\n```");
	// No heading is as high as the file's own, and no picture is loaded.
	expect(contained("# a\n###### b\n#c\nd\n---\ne\n===")).toBe("### a\n###### b\n#c\nd\n\n---\ne\n\n===");
	expect(contained("![a](http://b/c) `![`")).toBe("[a](http://b/c) `![`");
	expect(contained("a\r\n\r\nb", true)).toBe("a  \n\nb  ");
});

test("a name that every system takes", async () => {
	const it = await kit();
	const named = async (title: string) => (await it.backend.chatFile(await it.start(undefined, { title }), "markdown")).name;
	const names = { "": "Chat.md", "a/b\\c: d?": "a b c d.md", CON: "Chat CON.md", "nul.txt": "Chat nul.txt.md", "..": "Chat.md", ".git ": "git.md", "a\u202eb\u0000": "a b.md", "خبز": "خبز.md", Console: "Console.md" };
	for (const [title, name] of Object.entries(names)) expect(await named(title)).toBe(name);
	expect(await named("😀".repeat(100))).toBe(`${"😀".repeat(40)}.md`);
	expect(await named(`${"a".repeat(79)}. b`)).toBe(`${"a".repeat(79)}.md`);
});

test("a restore from before there were notes of it is still told of", async () => {
	const it = await kit([{ text: "One." }]);
	const id = await it.start("First");
	await it.rests(id);
	appendFileSync(join(it.data, "sessions", id, "log.jsonl"), `${JSON.stringify({ next: 90, t: "back", to: null, files: true })}\n`);
	expect((await it.backend.chatFile(id, "markdown")).text).toContain("One.\n\n*Here the files were put back to an earlier message.*");
	expect((await it.backend.open(id)).items).toHaveLength(2);
	await it.backend.undoRestore(id);
	expect((await it.backend.chatFile(id, "markdown")).text).not.toContain("*Here");
});

test("no heading of somebody's is as high as the file's own, also in a list or a quote", () => {
	const lower: [string, string][] = [
		["# A", "### A"], ["- # A", "- ### A"], ["> # A", "> ### A"], ["1. ## A", "1. #### A"], ["> - # A", "> - ### A"], [">># A", ">>### A"],
		["- a\n\n    # A", "- a\n\n    ### A"], ["> A\n> ===", "> A\n\n> ==="],
	];
	for (const [text, safe] of lower) expect(contained(text)).toBe(safe);
	// Code, a word, a list and a table stay.
	for (const text of ["    # A", "a # b", "-# A", "- a\nb\n\n    # A", "| a |\n|---|\n| # b |"]) expect(contained(text)).toBe(text);
});
