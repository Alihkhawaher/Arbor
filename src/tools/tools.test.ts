import { afterAll, expect, test } from "bun:test";
import { existsSync, linkSync, mkdirSync, readdirSync, readFileSync, rmSync, statSync, symlinkSync, truncateSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { crc32, deflateRawSync, deflateSync } from "node:zlib";
import type { Args, Need, Tool } from "../api";
import { madeUpContext, tempFolder, type MadeUpContext } from "../testing";
import { Changes } from "./changes";
import { deleteTool, neverDeleted } from "./delete";
import { editTool, replaced, writeTool } from "./edit";
import { onWindows, slashes } from "./files";
import { officeText } from "./office";
import { pageText } from "./page";
import { pdfText } from "./pdf";
import { readTool } from "./read";
import { endWorkers, findTool, searchTool } from "./search";
import { plainTrash, windowsTrash, type Trash } from "./trash";

afterAll(endWorkers);
const changes = new Changes(tempFolder());
const call = async (tool: Tool, args: Args, context: MadeUpContext) => {
	const check = await tool.check(args, context);
	const result = await tool.run(args, context);
	return { ...result, needs: check.needs ?? [], check };
};
const why = (needs: Need[]) => needs.map((need) => `${need.always ? "! " : ""}${need.why}`).join("; ");
function project(files: Record<string, string | Buffer>): MadeUpContext {
	const context = madeUpContext();
	for (const [name, content] of Object.entries(files)) {
		mkdirSync(join(context.session.folder, name, ".."), { recursive: true });
		writeFileSync(join(context.session.folder, name), content);
	}
	return context;
}

/** A zip as Office writes one. */
function zip(files: Record<string, string>): Buffer {
	const [parts, list]: [Buffer[], Buffer[]] = [[], []];
	let at = 0;
	for (const [name, text] of Object.entries(files)) {
		const [bytes, title] = [Buffer.from(text), Buffer.from(name)];
		const packed = deflateRawSync(bytes);
		const head = Buffer.alloc(26);
		head.writeUInt16LE(20, 0);
		head.writeUInt16LE(8, 4);
		head.writeUInt32LE(crc32(bytes), 10);
		head.writeUInt32LE(packed.length, 14);
		head.writeUInt32LE(bytes.length, 18);
		head.writeUInt16LE(title.length, 22);
		const local = Buffer.concat([Buffer.from("PK\x03\x04"), head, title, packed]);
		const tail = Buffer.alloc(14);
		tail.writeUInt32LE(at, 10);
		list.push(Buffer.concat([Buffer.from("PK\x01\x02\x14\x00"), head, tail, title]));
		parts.push(local);
		at += local.length;
	}
	const listed = Buffer.concat(list);
	const end = Buffer.alloc(18);
	end.writeUInt16LE(list.length, 6);
	end.writeUInt32LE(listed.length, 8);
	end.writeUInt32LE(at, 12);
	return Buffer.concat([...parts, listed, Buffer.from("PK\x05\x06"), end]);
}

test("read_file", async () => {
	const read = readTool(changes);
	const context = project({
		"a.txt": "one\r\ntwo\r\nthree\r\n", "long.txt": Array.from({ length: 5_000 }, (_, n) => `line ${n + 1}`).join("\n"),
			"wide.txt": "x".repeat(60_000), "empty.txt": "",
		"d/b.txt": "b", "d/e/c.txt": "c", "a.bin": Buffer.from([1, 0, 2]), "old.txt": Buffer.from([0x63, 0x61, 0x66, 0xe9]),
			"p.png": "x", "x.log": "x", ".gitignore": "*.log\n",
	});
	const text = async (args: Args) => (await call(read, args, context)).text;
	expect(await text({ file_path: "a.txt" })).toBe("one\ntwo\nthree");
	expect(await text({ path: "a.txt", offset: "2", limit: 1 })).toBe("two\n[Lines 2 to 2 of 3. Read on with offset 3.]");
	expect(await text({ file_path: "a.txt", offset: 9 })).toContain("past the end");
	expect(await text({ files: [{ path: "a.txt" }] })).toBe("one\ntwo\nthree");
	expect((await text({ file_path: "long.txt" })).endsWith("line 2000\n[Lines 1 to 2000 of 5000. Read on with offset 2001.]")).toBe(true);
	expect((await text({ file_path: "wide.txt" })).length).toBeLessThan(50_000);
	expect(await text({ file_path: "empty.txt" })).toBe("[The file is empty.]");
	expect(await text({ file_path: "old.txt" })).toContain("café");
	expect(await text({ file_path: "d" })).toBe("b.txt\ne/");
	// What git ignores can be read when it is named: a log, what a build made.
	expect(await text({ file_path: "." })).toContain("x.log");
	expect(await text({ file_path: "x.log" })).toBe("x");
	expect((await call(read, { file_path: "p.png" }, context)).files).toEqual([join(context.session.folder, "p.png")]);
	for (const [name, message] of [["a.bin", "isn't text"], ["none.txt", "glob"]]) expect(call(read,
		{ file_path: name }, context), name).rejects.toThrow(message);
	expect(call(read, {}, context)).rejects.toThrow("file_path");
	const other = join(tempFolder(), "far.txt");
	writeFileSync(other, "far");
	const { needs } = await call(read, { file_path: other }, context);
	expect(why(needs)).toContain("Reads outside");
	context.host.yes.add(`one ${needs[0].again?.keys[0]}`);
	expect((await call(read, { file_path: other }, context)).needs).toEqual([]);
	if (onWindows) expect(why((await read.check({ file_path: "\\\\server\\a" }, context)).needs
		?? [])).toContain("! Reads from another computer");
});

test("documents", async () => {
	const pdf = (code: string) => {
		const packed = deflateSync(code).toString("latin1");
		return Buffer.from(`%PDF-1.4\n1 0 obj\n<</Type/Catalog/Pages 2 0 R>>\nendobj\n2 0 obj\n<</Type/Pages/Kids[3 0 R]>>\nendobj\n3 0 obj\n<</Type/Page/Contents 4 0 R/Resources<</Font<</F1 5 0 R>>>>>>\nendobj\n` +
			`4 0 obj\n<</Filter/FlateDecode/Length ${packed.length}>>\nstream\n${packed}\nendstream\nendobj\n5 0 obj\n<</Type/Font/Subtype/Type0/ToUnicode 6 0 R>>\nendobj\n` +
			"6 0 obj\n<<>>\nstream\n1 beginbfchar <0001> <0041> endbfchar 1 beginbfrange <0002> <0003> <0416> endbfrange\nendstream\nendobj\n", "latin1");
	};
	const context = project({
		"a.docx": zip({ "word/document.xml": "<w:p><w:r><w:t>One &amp; </w:t><w:t xml:space=\"preserve\">two</w:t></w:r></w:p><w:p><w:r><w:tab/><w:t>3</w:t></w:r></w:p>" }),
		"a.xlsx": zip({
			"xl/workbook.xml": '<sheet name="S" sheetId="1" r:id="r1"/>',
				"xl/_rels/workbook.xml.rels": '<Relationship Id="r1" Target="worksheets/sheet1.xml"/>',
				"xl/sharedStrings.xml": "<si><t>name</t></si>",
			"xl/worksheets/sheet1.xml": '<row r="1"><c r="A1" t="s"><v>0</v></c><c r="C1"><v>4</v></c></row>',
		}),
		"a.pptx": zip({ "ppt/slides/slide2.xml": "<a:p><a:t>second</a:t></a:p>",
			"ppt/slides/slide1.xml": "<a:p><a:t>first</a:t></a:p>" }),
		"a.pdf": pdf("BT /F1 12 Tf 1 0 0 1 72 700 Tm <00010002> Tj 0 -14 Td [<0003>-300<0001>] TJ ET"), "scan.pdf": pdf("q Q"),
			"bad.docx": "x",
	});
	const text = async (name: string) => (await call(readTool(changes), { file_path: name }, context)).text.replace(/\n\[.*\]$/, "");
	expect(await text("a.docx")).toBe("One & two\n\t3");
	expect(await text("a.xlsx")).toBe("# S\nname\t\t4");
	expect(await text("a.pptx")).toBe("# Slide 1\nfirst\n\n# Slide 2\nsecond");
	expect(await text("a.pdf")).toBe("AЖ\nЗ A");
	expect((await call(readTool(changes), { file_path: "scan.pdf" }, context)).files?.length).toBe(1);
	expect(text("bad.docx")).rejects.toThrow("can't be read");
});

test("a megabyte in one line", () => {
	const many = (part: string) => part.repeat(1_000_000 / part.length);
	const slow: string[] = [];
	const timed = (name: string, run: () => unknown) => {
		const start = process.cpuUsage().user; // Not the clock's: others may run beside it.
		run();
		const time = (process.cpuUsage().user - start) / 1_000;
		if (time > 4_000) slow.push(`${name}: ${Math.round(time)} ms`);
	};
	for (const part of ["a", "<w:t>a</w:t>", "<w:t ", "<w:t>", "<w:br ", "</w:tc>", "&", "&#1", " "]) {
		timed(`docx ${part}`, () => officeText(zip({ "word/document.xml": many(part) }), "docx"));
	}
	const book = { "xl/workbook.xml": '<sheet name="S" r:id="r"/>', "xl/_rels/workbook.xml.rels": '<Relationship Id="r" Target="s.xml"/>' };
	for (const part of ["<row>", '<row r="1"/>', '<row><c r="ZZ1"/></row>', "<c>", "<row ", "<si>", "<t>"]) {
		timed(`xlsx ${part}`, () => officeText(zip({ ...book, "xl/s.xml": many(part), "xl/sharedStrings.xml": many(part) }), "xlsx"));
		timed(`xlsx row ${part}`, () => officeText(zip({ ...book, "xl/s.xml": `<row>${many(part)}</row>` }), "xlsx"));
	}
	const start = "%PDF-1.4\n1 0 obj\n<</Type/Catalog/Pages 2 0 R>>\nendobj\n2 0 obj\n<</Kids[3 0 R]>>\nendobj\n3 0 obj\n<</Contents 4 0 R>>\nendobj\n4 0 obj\n<<>>\nstream\n";
	for (const part of ["(a) Tj ", "(", "\\(", "(\\(", "0 -14 Td (a) Tj ", "0 0 Td ( ) Tj ", "[(a)-300(b)] TJ ", "<41>", "<", " ", "(a b)\n", "1 ", "/"]) {
		timed(`pdf ${part}`, () => pdfText(Buffer.from(`${start}${many(part)}\nendstream\nendobj\n`, "latin1")));
	}
	for (const part of ["7 0 obj ", "7 0 obj\nendobj ", "stream\n", "/Encrypt ", "/Type "]) timed(`pdf file ${part}`, () => pdfText(Buffer.from(many(part), "latin1")));
	for (const part of ["a", "<", "<a", "<a>", "<a>b", "<a href=x>b</a>", "</a>", "<p>", "&", "<!--", "<pre>", "```\n", " ", "\n", '<a b="', '<a b=">', "<script>", "<title>", "<li>"]) {
		timed(`page ${part}`, () => pageText(many(part), "https://example.com/"));
	}
	expect(slow).toEqual([]);
}, 120_000);

test("the user sees all of what a yes is for", async () => {
	const context = project({ "a.txt": "" });
	const pattern = `${"a|".repeat(100)}secret`;
	for (const tool of [searchTool, findTool]) {
		expect(await tool.check({ pattern, path: homedir() }, context)).toMatchObject({ detail: pattern, detailKind: "text" });
		expect((await tool.check({ pattern: "a" }, context)).detail).toBeUndefined();
	}
	if (!onWindows) return;
	// Nothing on another computer is looked at before the yes, but what the call would put there is known.
	const file_path = "\\\\server\\share\\a";
	expect(await writeTool(changes).check({ file_path, content: "one\ntwo" }, context)).toMatchObject({ detail: "@@ -0,0 +1,2 @@\n+one\n+two", detailKind: "diff" });
	expect(await editTool(changes).check({ file_path, old_string: "one", new_string: "two", replace_all: true }, context))
		.toMatchObject({ title: "Edit //server/share/a, in every place", detail: "@@ -1 +1 @@\n-one\n+two", detailKind: "diff" });
});

test("write_file", async () => {
	const write = writeTool(changes);
	const context = project({ "a.txt": "\uFEFFone\r\ntwo\r\n" });
	const { folder } = context.session;
	const made = await call(write, { file_path: "x/y/new.txt", content: "1\n2\n" }, context);
	expect(made.text).toBe("Made x/y/new.txt with 2 lines.");
	expect(made.check.title).toBe("Make x/y/new.txt");
	expect(made.check.detail).toContain("+1");
	expect(made.needs[0].again?.keys).toEqual(["edit"]);
	expect(typeof made.check.inPlan).toBe("string");
	expect(call(write, { file_path: "a.txt", content: "x" }, context)).rejects.toThrow("haven't read it");
	await call(readTool(changes), { file_path: "a.txt" }, context);
	expect((await call(write, { file_path: "a.txt", content: "one\n2\n3\n" },
		context)).text).toBe("Replaced a.txt: it had 2 lines, now 3.");
	expect(readFileSync(join(folder, "a.txt"), "utf8")).toBe("\uFEFFone\r\n2\r\n3\r\n");
	await call(write, { file_path: "a.txt", content: "" }, context);
	writeFileSync(join(folder, "a.txt"), "changed by somebody");
	expect(call(write, { file_path: "a.txt", content: "x" }, context)).rejects.toThrow("haven't read it");
	expect(call(write, { file_path: "x", content: "x" }, context)).rejects.toThrow("folder");
	expect(call(write, { file_path: "b.txt" }, context)).rejects.toThrow("content");
	const always = async (path: string) => why((await write.check({ file_path: path, content: "x" }, context)).needs ?? []);
	expect(await always(".git/hooks/x")).toContain("! Changes a file of git's own");
	expect(await always(join(context.host.data, "settings.json"))).toContain("! Changes one of Arbor's own");
	expect(await always(join(context.host.data, "connectors", "a", "b.mjs"))).not.toContain("!");
	expect(await always(join(tempFolder(), "b.txt"))).toContain("Changes a file outside");
	// It comes beside and then into its place, but for a file with a second name.
	writeFileSync(join(folder, "one"), "1");
	const { ino } = statSync(join(folder, "one"), { bigint: true });
	await call(readTool(changes), { file_path: "one" }, context);
	await call(write, { file_path: "one", content: "2" }, context);
	expect(statSync(join(folder, "one"), { bigint: true }).ino).not.toBe(ino);
	linkSync(join(folder, "one"), join(folder, "two"));
	await call(write, { file_path: "one", content: "3" }, context);
	expect(readFileSync(join(folder, "two"), "utf8")).toBe("3");
	expect(readdirSync(folder).filter((name) => name.endsWith(".tmp"))).toEqual([]);
	const before = (name: string) => changes.since("one", 0).find(({ path }) => path === join(folder, name))?.copy;
	expect(changes.content("one", before("a.txt") as string).toString()).toBe("\uFEFFone\r\ntwo\r\n");
	expect(before("x/y/new.txt")).toBeNull();
});

test("edit", async () => {
	const edit = editTool(changes);
	const context = project({ "a.ts": "if (a) {\n\tb();\n}\n", "u.txt": Buffer.from("\uFEFFhi", "utf16le") });
	const done = await call(edit, { file_path: "a.ts", old_str: "\tb();\n", new_str: "\tb();\n\tc();\n" }, context);
	expect(done.text).toBe("Changed a.ts: 1 line new, 0 taken out, at line 3.");
	expect(done.check.detail).toContain("+\tc();");
	expect((await call(edit, { file_path: "new.ts", old_string: "", new_string: "x" }, context)).check.title).toBe("Make new.ts");
	for (const [args, message] of [
		[{ file_path: "none.ts", old_string: "a", new_string: "b" }, "glob"],
			[{ file_path: "a.ts", old_string: "", new_string: "b" }, "old_string"],
			[{ file_path: "a.ts", old_string: "a", new_string: "a" }, "the same"],
		[{ file_path: "a.ts", old_string: "a" }, "new_string"], [{ file_path: "u.txt", old_string: "a", new_string: "b" }, "UTF-16"],
	] as [Args, string][]) expect(call(edit, args, context), JSON.stringify(args)).rejects.toThrow(message);
});

test("how edit finds its place", () => {
	const cases: [text: string, old: string, now: string, wanted: string][] = [
		["a\r\nb\nc\r\n", "b\nc", "x\ny", "a\r\nx\r\ny\r\n"], ["a\r\nb\r\n", "a\r\nb", "c", "c\r\n"],
			["a\n  b  \nc\n", "a\n  b\nc", "x", "x\n"],
		["\tif (a) {\n\t\tb();\n\t}\n", "if (a) {\n\tb();\n}", "if (a) {\n\tc();\n\td();\n}", "\tif (a) {\n\t\tc();\n\t\td();\n\t}\n"],
			["a\nb\nc\n", "1: a\n2: b", "1: x\n2: b", "x\nb\nc\n"],
		["say “hi” – now\n", "say \"hi\" - now", "bye", "bye\n"], ["a\n\tb\nc\n", "  b\n", "", "a\nc\n"], ["$&\n", "$&", "$1", "$1\n"],
			["a", "a", "b", "b"],
	];
	for (const [text, old, now, wanted] of cases) expect(replaced(text, old, now, false, "a"), JSON.stringify(old)).toBe(wanted);
	expect(replaced("a b a\r\na", "a", "c\nd", true, "a")).toBe("c\r\nd b c\r\nd\r\nc\r\nd");
	const fails = (text: string, old: string) => () => replaced(text, old, "x", false, "a.txt");
	expect(fails("a\na", "a")).toThrow("2 times");
	expect(fails("aaa", "aa")).toThrow("2 times");
	expect(replaced("aaaa", "aa", "b", true, "a")).toBe("bb");
	expect(fails(" a b\n\ta b", "   a b")).toThrow("2 times but for its spaces");
	expect(fails("one\nfunction wanted(first) {\nthree\n", "function wanted(second) {")).toThrow("function wanted(first)");
	expect(fails("one", "zzz")).toThrow("read the file");
	const start = process.cpuUsage().user; // Not the clock's: others may run beside it.
	expect(fails("a b c\n".repeat(50_000), "a b d\n".repeat(200))).toThrow("isn't in");
	expect(process.cpuUsage().user - start).toBeLessThan(4_000_000);
});

test("delete_file", async () => {
	const context = project({ "a.txt": "gone", "d/b.txt": "b", "d/c/d.txt": "d", "e.txt": "e" });
	const { folder } = context.session;
	const bin = tempFolder();
	const at = (name: string) => join(folder, name);
	let refusal: string | null = null;
	const trash: Trash = { ...windowsTrash(bin), refuses: async () => refusal };
	const tool = deleteTool(changes, trash);
	expect((await call(tool, { file_path: "a.txt" }, context)).text).toBe("Moved a.txt to the recycle bin.");
	expect(context.told).toEqual([{ changed: [{ kind: "file", name: "a.txt", path: "a.txt", state: "gone", added: 0, removed: 1, kept: true }] }]);
	expect(existsSync(at("a.txt"))).toBe(false);
	const [info, moved] = readdirSync(bin).sort();
	expect(info.replace("$I", "$R")).toBe(moved);
	expect(readFileSync(join(bin, moved), "utf8")).toBe("gone");
	const record = readFileSync(join(bin, info));
	expect([Number(record.readBigUInt64LE(0)), Number(record.readBigUInt64LE(8)), record.toString("utf16le", 28)]).toEqual([2, 4,
		`${at("a.txt")}\0`]);
	await call(tool, { file_path: "d" }, context);
	expect(existsSync(at("d"))).toBe(false);
	writeFileSync(at("large.bin"), "");
	truncateSync(at("large.bin"), 101 * 2 ** 20);
	await call(tool, { file_path: "large.bin" }, context);
	expect(changes.since("one", 0).some(({ path }) => path === at("large.bin"))).toBe(false);
	refusal = "it is off";
	expect(tool.run({ file_path: "e.txt" }, context)).rejects.toThrow("Nothing was deleted");
	const forGood = await call(tool, { file_path: "e.txt" }, context);
	expect(why(forGood.needs)).toContain("! Deletes e.txt for good: it is off");
	expect(existsSync(at("e.txt"))).toBe(false);
	for (const [path, message] of [["none", "there is nothing"], ["*.txt", "without *"], [".", "session's own folder"],
		[homedir(), "user's own folder"], [join(folder, "/"), "session's own"]]) {
		expect(call(tool, { file_path: path }, context), path).rejects.toThrow(message);
	}
	expect(neverDeleted(onWindows ? "C:\\Windows\\a" : "/etc/a", context)).toContain("system");
	expect(neverDeleted(join(homedir(), "Documents"), context)).toContain("main folders");
	expect(neverDeleted(join(homedir(), "Documents", "a"), context)).toBeNull();
	expect(neverDeleted(context.host.data, context)).toContain("Arbor's own");
	const failing = deleteTool(changes, { ...trash, take: async () =>
		Promise.reject(Object.assign(new Error("x"), { code: "EBUSY" })) });
	writeFileSync(at("f.txt"), "");
	refusal = null;
	expect(call(failing, { file_path: "f.txt" }, context)).rejects.toThrow("still there: another program has it open");
	// The look at the bin failed: that is no delete for good, and still a question.
	const unseen = deleteTool(changes, { ...trash, refuses: async () => Promise.reject(new Error("the bin is odd")) });
	writeFileSync(at("g.txt"), "g");
	const moved2 = await call(unseen, { file_path: "g.txt" }, context);
	expect(why(moved2.needs)).toContain("! Moves g.txt to the recycle bin, which couldn't be looked at, so maybe it doesn't keep it: the bin is odd");
	expect(why(moved2.needs)).not.toContain("for good");
	expect(moved2.text).toBe("Moved g.txt to the recycle bin.");
	// Each bin gives back what came from a place last, and only what came since.
	for (const [n, one] of [windowsTrash(tempFolder()), plainTrash(tempFolder())].entries()) {
		if (n && process.platform === "darwin") continue; // Its bin writes down no place.
		const path = at("again.txt");
		writeFileSync(path, "x");
		const since = Date.now();
		await one.take(path);
		expect(await one.find(at("other.txt"), since)).toBeNull();
		expect(await one.find(path, since + 60_000)).toBeNull();
		const back = await one.find(path, since);
		writeFileSync(path, "mine");
		expect(back).toThrow("something else is at");
		expect(readFileSync(path, "utf8")).toBe("mine");
		rmSync(path);
		back?.();
		expect(readFileSync(path, "utf8")).toBe("x");
		expect(await one.find(path, since)).toBeNull();
	}
	const linux = plainTrash(bin);
	for (const _ of [1, 2]) {
		writeFileSync(at("f.txt"), "f");
		await linux.take(at("f.txt"));
	}
	expect(readdirSync(process.platform === "darwin" ? bin : join(bin, "files"))
		.filter((name) => name.startsWith("f"))).toEqual(["f 2.txt", "f.txt"]);
});

test.if(onWindows)("a damaged record in the recycle bin keeps nothing from going there", async () => {
	const context = project({ "a.bin": "" });
	const bin = tempFolder();
	truncateSync(join(context.session.folder, "a.bin"), 11 * 2 ** 20);
	writeFileSync(join(bin, "$ICUT.txt"), "short");
	mkdirSync(join(bin, "$IFOLDER"));
	// It answers, whatever this drive's bin is set to.
	expect(["object", "string"]).toContain(typeof (await windowsTrash(bin).refuses(join(context.session.folder, "a.bin"))));
});

test("grep_search and glob", async () => {
	const context = project({
		"a.ts": "one\r\nfoo(1)\nFOO(2) foo(3)\n", "src/b.ts": "foo(4)", "src/c.py": "foo(5)\nيوم", ".gitignore": "out/\n*.log\n",
			"out/d.ts": "foo(6)", "e.log": "foo(7)", "node_modules/p/i.js": "foo(8)",
		"f.bin": Buffer.from("foo(9)\0"), ".github/w.yml": "foo(11)",
			"big.txt": `${"x".repeat(1_500_000)}\nlast-one`, "w.txt": Buffer.from("\uFEFFwide foo(12)", "utf16le"),
	});
	try {
		symlinkSync(join(context.session.folder, "src"), join(context.session.folder, "linked"), "junction");
		writeFileSync(join(context.host.data, "outside.txt"), "foo(14)");
		symlinkSync(join(context.host.data, "outside.txt"), join(context.session.folder, "link.txt"));
	} catch {} // Not every system lets us.
	const search = async (args: Args) => (await call(searchTool, args, context)).text;
	expect(await search({ pattern: "foo\\(" })).toBe("6 matches in 5 files.\n.github/w.yml:1: foo(11)\na.ts:2: foo(1)\na.ts:3: FOO(2) foo(3)\nsrc/b.ts:1: foo(4)\nsrc/c.py:1: foo(5)\nw.txt:1: wide foo(12)");
	expect(await search({ pattern: "foo", glob: "*.ts" })).toContain("3 matches in 2 files");
	expect(await search({ pattern: "foo", glob: "src/**/*.{py,rs}" })).toContain("1 match in 1 file");
	expect(await search({ query: "foo", path: "src/b.ts" })).toBe("1 match in 1 file.\nsrc/b.ts:1: foo(4)");
	expect(await search({ pattern: "foo", path: "node_modules/p" })).toContain("i.js:1: foo(8)");
	expect(await search({ pattern: "foo", path: "out" })).toContain("out/d.ts:1");
	expect(await search({ pattern: "last-one$" })).toContain("big.txt:2: last-one");
	expect(await search({ pattern: "يوم" })).toContain("src/c.py:2");
	expect(await search({ pattern: "^$" })).toContain("match");
	expect(await search({ pattern: "zzz" })).toBe("No match for zzz in 8 files. Files that .gitignore names are left out.");
	expect(search({ pattern: "foo(" })).rejects.toThrow("Put a \\");
	expect(search({ pattern: "foo", path: "none" })).rejects.toThrow("glob");
	expect(await search({ pattern: "foo", path: "e.log" })).toContain("e.log:1: foo(7)");
	const find = async (args: Args) => (await call(findTool, args, context)).text.split("\n").sort();
	expect(await find({ pattern: "**/*.ts" })).toEqual(["a.ts", "src/b.ts"]);
	expect(await find({ pattern: "*.py" })).toEqual(["src/c.py"]);
	expect(await find({ pattern: "src/*" })).toEqual(["src/b.ts", "src/c.py"]);
	expect(await find({ pattern: `${slashes(context.session.folder)}/src/*.py` })).toEqual(["src/c.py"]);
	expect((await find({ pattern: "*.none" })).join()).toContain("No file fits");
	expect((await find({ pattern: "none/*.ts" })).join()).toContain("No file fits");
	context.stop();
	expect(search({ pattern: "foo" })).rejects.toThrow("stopped");
});

// Making the files takes minutes where a virus scanner looks at each: ARBOR_LARGE names a folder that has them, or will have.
test.skipIf(!process.env.ARBOR_LARGE)("50,000 files are searched in about a second", async () => {
	const folder = join(process.env.ARBOR_LARGE as string, "arbor-50000");
	const all = Array.from({ length: 50_000 }, (_, n) => join(folder, `a${n % 50}`, `b${n % 20}`, `file${Math.floor(n / 50)}.ts`));
	for (const path of all) {
		if (existsSync(path)) continue;
		mkdirSync(join(path, ".."), { recursive: true });
		writeFileSync(path, `${"export const some = 1;\n".repeat(60)}${path.endsWith("file7.ts") ? "needle here" : ""}`);
	}
	const context = madeUpContext({ folder });
	const times: number[] = [];
	for (let n = 0; n < 3; n++) {
		const start = performance.now();
		expect((await searchTool.run({ pattern: "needle h[a-z]+" }, context)).text).toContain("50 matches in 50 files");
		times.push(Math.round(performance.now() - start));
	}
	console.log(`50,000 files: ${times.join(", ")} ms`);
	expect(Math.min(...times)).toBeLessThan(1_500);
}, 600_000);
