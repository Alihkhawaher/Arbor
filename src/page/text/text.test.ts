import { describe, expect, test } from "bun:test";
import { type Block, directionOf, filesIn, type Inline, leadsElsewhere, parse, parseInline, Reader, wordsOf } from "../../markdown";
import { Colored, colorLine, languageOf, type Piece } from "./colors";
import { compare, count, fold, isWhole, unified } from "./compare";
import { kindsOf } from "./copy";

/** A short way to write down what was read. */
const line = (list: Inline[]): string =>
	list
		.map((part) => {
			if (typeof part === "string") {
				return part;
			}
			switch (part.type) {
				case "strong": return `<b>${line(part.inside)}</b>`;
				case "em": return `<i>${line(part.inside)}</i>`;
				case "gone": return `<s>${line(part.inside)}</s>`;
				case "code": return `<c>${part.text}</c>`;
				case "link": return `<a ${part.to}>${line(part.inside)}</a>`;
				case "picture": return `<img ${part.from}|${part.about}>`;
				case "break": return "<br>";
			}
		})
		.join("");
const show = (blocks: Block[]): string =>
	blocks
		.map((block) => {
			switch (block.type) {
				case "paragraph": return `p(${line(block.inside)})`;
				case "heading": return `h${block.level}(${line(block.inside)})`;
				case "code": return `code:${block.language}(${block.text})`;
				case "quote": return `quote(${show(block.blocks)})`;
				case "rule": return "rule";
				case "list": {
					const items = block.items.map(({ ticked, blocks: inside }) => `${ticked === undefined ? "" : ticked ? "[x]" : "[ ]"}${show(inside)}`);
					return `${block.start === undefined ? "ul" : `ol${block.start}`}(${items.join("; ")})`;
				}
				case "table":
					return `table(${[block.head, ...block.rows].map((row) => row.map(line).join("|")).join(" / ")})`;
			}
		})
		.join(" ");

describe("inline", () => {
	const cases: [string, string][] = [
		["**bold** and *leaning*, __both__ _ways_", "<b>bold</b> and <i>leaning</i>, <b>both</b> <i>ways</i>"],
		["***all***", "<i><b>all</b></i>"],
		["**a *b* c**", "<b>a <i>b</i> c</b>"],
		["2 * 3 * 4 and snake_case_name", "2 * 3 * 4 and snake_case_name"],
		["*.ts and **/*.ts", "*.ts and **/*.ts"],
		["~~gone~~ and ~5", "<s>gone</s> and ~5"],
		["`a * b` and ``a ` b``", "<c>a * b</c> and <c>a ` b</c>"],
		["an ` alone", "an ` alone"],
		["[a **b**](https://x.org/a_(b) \"title\") c", "<a https://x.org/a_(b)>a <b>b</b></a> c"],
		["[file](src/a b.ts) [file](<src/a b.ts>)", "[file](src/a b.ts) <a src/a b.ts>file</a>"],
		["![shelf](a.png)", "<img a.png|shelf>"],
		["see https://x.org/a?b=1. And (https://x.org/b).", "see <a https://x.org/a?b=1>https://x.org/a?b=1</a>. And (<a https://x.org/b>https://x.org/b</a>)."],
		["<https://x.org> <me@x.org>", "<a https://x.org>https://x.org</a> <a mailto:me@x.org>me@x.org</a>"],
		["\\*not\\* C:\\temp", "*not* C:\\temp"],
		["one  \ntwo\nthree<br>four", "one  <br>two three<br>four"],
		["<b>x</b> <script>alert(1)</script>", "<b>x</b> <script>alert(1)</script>"],
		["[ ] and [x]", "[ ] and [x]"],
	];
	for (const [text, result] of cases) {
		test(text, () => expect(line(parseInline(text))).toBe(result));
	}

	test("what is begun shows as ended while it comes in", () => {
		expect(line(parseInline("a **bol", true))).toBe("a <b>bol</b>");
		expect(line(parseInline("a **", true))).toBe("a ");
		expect(line(parseInline("a `cod", true))).toBe("a <c>cod</c>");
		expect(line(parseInline("a [name](https://x", true))).toBe("a <a >name</a>");
		expect(line(parseInline("a ![name](https://x", true))).toBe("a ");
		expect(line(parseInline("a **bol"))).toBe("a **bol");
	});

	test("a text made to be slow isn't", () => {
		const since = performance.now();
		for (const bad of ["*a ", "[", "`", "**a", "_a_", "![", "<"]) {
			parseInline(bad.repeat(20_000));
		}
		expect(performance.now() - since).toBeLessThan(3000);
	});

	test("the direction is that of the first strong letter, code and addresses apart", () => {
		expect(directionOf("12 مرحبا hello")).toBe("rtl");
		expect(directionOf("hello مرحبا")).toBe("ltr");
		expect(directionOf(parseInline("`src/a.ts` هو الملف"))).toBe("rtl");
		expect(directionOf("https://x.org שלום")).toBe("rtl");
		expect(directionOf("1, 2, 3")).toBeUndefined();
	});
});

describe("blocks", () => {
	const cases: [string, string, string][] = [
		["headings", "# One\ntext\n### Three ##\n#no", "h1(One) p(text) h3(Three) p(#no)"],
		["code", "```ts\nlet a\n\n  b\n```\nafter", "code:ts(let a\n\n  b) p(after)"],
		["code in tildes, ticks inside", "~~~\n```\n~~~", "code:(```)"],
		["code that never ends", "```\na", "code:(a)"],
		["a list", "- a\n- b\n\n- c", "ul(p(a); p(b); p(c))"],
		["a list in a list", "1. a\n   - b\n   - c\n2. d", "ol1(p(a) ul(p(b); p(c)); p(d))"],
		["indented by two, as models do", "1. a\n  - b\n2. d", "ol1(p(a) ul(p(b)); p(d))"],
		["code in a list", "1. a\n   ```sh\n   ls\n     x\n   ```\n2. b", "ol1(p(a) code:sh(ls\n  x); p(b))"],
		["ticks", "- [x] a\n- [ ] b", "ul([x]p(a); [ ]p(b))"],
		["a list right after a text", "Here:\n- a\n3. b", "p(Here:) ul(p(a)) ol3(p(b))"],
		["a year is no list", "It was in\n1984. A year", "p(It was in 1984. A year)"],
		["a quote", "> a\n> - b\nstill b\n\nc", "quote(p(a) ul(p(b still b))) p(c)"],
		["a heading's signs at its end", "## Two ##\n# C#\n# ##\n#no", "h2(Two) h1(C#) h1() p(#no)"],
		["empty lines in a list", "- a\n\n\n\n  b\n- c\n\n\nd", "ul(p(a) p(b); p(c)) p(d)"],
		["a rule", "a\n\n---\n***", "p(a) rule rule"],
		["a table", "| a | b |\n|:--|--:|\n| 1 | `x|y` |\n| 2 \\| 3 |", "table(a|b / 1|<c>x|y</c> / 2 | 3|)"],
		["a table right after a text", "Text\na | b\n--|--\n1 | 2\n\nend", "p(Text) table(a|b / 1|2) p(end)"],
		["no table", "a | b\nc", "p(a | b c)"],
		["windows' line ends", "a\r\n\r\nb", "p(a) p(b)"],
	];
	for (const [name, text, result] of cases) {
		test(name, () => expect(show(parse(text))).toBe(result));
	}

	const ALL = cases.map(([, text]) => text).join("\n\n");
	test("a text that comes in letter by letter ends as the whole one", () => {
		const reader = new Reader();
		for (let end = 1; end <= ALL.length; end++) {
			const blocks = reader.read(ALL.slice(0, end), true);
			// At every point the same as read at once.
			expect(show(blocks)).toBe(show(parse(ALL.slice(0, end), true)));
		}
		expect(show(reader.read(ALL, false))).toBe(show(parse(ALL)));
	});

	test("blocks that are finished stay the same objects", () => {
		const reader = new Reader();
		const text = "# One\n\nSome text.\n\n- a\n- b\n\nThe last";
		const before = reader.read(text, true);
		const after = reader.read(`${text} one grows`, true);
		expect(after.slice(0, 3).map((block, index) => block === before[index])).toEqual([true, true, true]);
		expect(show(after)).toMatch(/p\(The last one grows\)$/);
		expect(show(reader.read("Another", true))).toBe("p(Another)");
	});

	test("signs of what is only beginning are not shown", () => {
		expect(show(parse("| a | b |", true))).toBe("table(a|b)");
		expect(show(parse("| a | b |\n|--", true))).toBe("table(a|b)");
		expect(show(parse("```js\nlet a\n``", true))).toBe("code:js(let a)");
		expect(show(parse("``", true))).toBe("p()");
	});

	test("deep and long texts", () => {
		expect(show(parse(`${"> ".repeat(500)}a`))).toContain("a");
		const since = performance.now();
		parse("- a\n".repeat(20_000));
		parse(`${"  ".repeat(50)}- a\n`.repeat(2000));
		parse("- a\n\n".repeat(5000));
		expect(performance.now() - since).toBeLessThan(3000);
	});
});

describe("colours for code", () => {
	const paint = (language: string, text: string) =>
		new Colored()
			.read(text, language)
			.map((pieces) => pieces.map(([kind, word]) => (kind ? `<${kind} ${word}>` : word)).join(""))
			.join("\n");
	const cases: [string, string, string][] = [
		["ts", 'const a = "x\\"y" // 1', '<word const> a = <string "x\\"y"> <remark // 1>'],
		["js", "a /* b\nc */ return 0x1F", "a <remark /* b>\n<remark c */> <word return> <number 0x1F>"],
		["tsx", "`a\nb` + constant", "<string `a>\n<string b`> + constant"],
		["python", '@app\ndef f():\n  """a\n  b"""\n  # c', '<name @app>\n<word def> f():\n  <string """a>\n<string   b""">\n  <remark # c>'],
		["rust", "fn a<'b>(c: char) { 'x' }", "<word fn> a<<name 'b>>(c: <word char>) { <string 'x'> }"],
		["json", '{"a": "b", "c": -1.5e3}', '{<name "a">: <string "b">, <name "c">: -<number 1.5e3>}'],
		["sql", "SELECT a from b -- c", "<word SELECT> a <word from> b <remark -- c>"],
		["html", '<a href="x">&amp;</a><!-- b', '<word <a> <name href>=<string "x"><word >><number &amp;><word </a>><remark <!-- b>'],
		["css", "a:hover { color: #fff }", "a:hover { <name color>: <number #fff> }"],
		["yaml", "a: true # b\nurl: x#y", "<name a>: <word true> <remark # b>\n<name url>: x#y"],
		["bash", 'echo "$A" $B --all#', '<word echo> <string "$A"> <name $B> <name --all>#'],
		["ps1", "Get-Item $a -Force", "<word Get-Item> <name $a> <name -Force>"],
		["unknown", "if (a) 1", "if (a) 1"],
		["constructor", "a", "a"],
	];
	for (const [language, text, result] of cases) {
		test(language, () => expect(paint(language, text)).toBe(result));
	}

	test("nothing is lost, in any language", () => {
		const text = "a \"b 'c `d /* e <!-- f # g // h $i @j 12 '''\nk */ --> ''' l \"\"\" m";
		for (const language of "ts c java json py rust go swift php rb sh ps1 sql html css yaml toml docker diff md".split(" ")) {
			let going = 0;
			for (const each of text.split("\n")) {
				let pieces: Piece[];
				[pieces, going] = colorLine(language, each, going);
				expect(pieces.map(([, word]) => word).join("")).toBe(each);
			}
		}
	});

	test("only new lines are read", () => {
		const colored = new Colored();
		const before = colored.read("let a = 1\nlet b", "ts");
		const after = colored.read("let a = 1\nlet b = 2", "ts");
		expect(after[0]).toBe(before[0]);
		expect(after[1]).not.toBe(before[1]);
	});

	test("the language of a file", () => {
		expect(["src/a.test.ts", "C:\\x\\Dockerfile", "README", "a.PY"].map(languageOf)).toEqual(["ts", "docker", "", "py"]);
	});
});

describe("before and after", () => {
	const show = (before: string, after: string) => compare(before, after).map(({ kind, text }) => `${{ same: " ", added: "+", removed: "-" }[kind]}${text}`);
	test("lines that changed", () => {
		expect(show("a\nb\nc\n", "a\nx\nc\nd\n")).toEqual([" a", "-b", "+x", " c", "+d"]);
		expect(show("", "a\n")).toEqual(["+a"]);
		expect(show("a", "")).toEqual(["-a"]);
		expect(show("a\r\nb", "a\nb")).toEqual([" a", " b"]);
	});
	test("both texts can be read out of it, whatever they are", () => {
		let seed = 7;
		const random = (most: number) => (seed = (seed * 16807) % 2147483647) % most;
		for (let round = 0; round < 300; round++) {
			const make = () => Array.from({ length: random(12) }, () => "abcd"[random(4)]).join("\n");
			const [before, after] = [make(), make()];
			const lines = compare(before, after, 10);
			const of = (gone: string) => lines.filter(({ kind }) => kind !== gone);
			expect(of("added").map(({ text }) => text).join("\n")).toBe(before);
			expect(of("removed").map(({ text }) => text).join("\n")).toBe(after);
			expect(of("added").map(({ old }) => old)).toEqual(of("added").map((_, index) => index + 10));
			expect(of("removed").map(({ now }) => now)).toEqual(of("removed").map((_, index) => index + 10));
		}
	});
	test("what is the same is folded, but not a single line", () => {
		const before = Array.from({ length: 20 }, (_, index) => `line ${index}`);
		const after = before.with(10, "new");
		const list = fold(compare(before.join("\n"), after.join("\n")));
		expect(list.map((each) => (each.kind === "hidden" ? each.lines.length : each.kind))).toEqual([7, "same", "same", "same", "removed", "added", "same", "same", "same", 6]);
		expect(fold(compare("0\n1\n2\n3\na", "0\n1\n2\n3\nb"))[0].kind).toBe("same");
	});
	test("two texts with nothing in common, quickly", () => {
		const since = performance.now();
		const text = (name: string) => Array.from({ length: 5000 }, (_, index) => `${name} ${index}`).join("\n");
		expect(count(compare(text("a"), text("b")))).toEqual({ added: 5000, removed: 5000 });
		expect(performance.now() - since).toBeLessThan(1000);
	});
});

test("the names of files in a text", () => {
	const names = (text: string) => filesIn(text).map(({ at, name }) => (expect(text.slice(at, at + name.length)).toBe(name), name));
	expect(names("See src/a.ts:12-15, C:\\x\\b.md, ~/c.json and ../d/e.test.ts. Not 1.5 or this/that.")).toEqual(["src/a.ts:12-15", "C:\\x\\b.md", "~/c.json", "../d/e.test.ts"]);
	expect(names("اقرأ الملف ملاحظات.md:3 (.env.local)")).toEqual(["ملاحظات.md:3", ".env.local"]);
	expect(names(`${"a".repeat(400)}.ts b.ts`)).toEqual(["b.ts"]);
});

test("what a cut change says about its rest is shown", () => {
	const [{ lines }] = unified("--- a/x.ts\n+++ b/x.ts\n@@ -1,3 +1,200 @@\n a\n+b\n… 197 more lines");
	expect(lines.at(-1)).toEqual({ kind: "hidden", lines: [], words: "… 197 more lines" });
});

test("no text takes long, whatever its 100,000 letters are", () => {
	const SIZE = 100_000;
	const of = (piece: string, begin = "", end = "") => begin + piece.repeat(Math.ceil(SIZE / piece.length)) + end;
	const texts = [
		`${"*a ".repeat(30_000)}${"b* ".repeat(30_000)}`, `${"**a ".repeat(30_000)}${"b** ".repeat(30_000)}`, `${"[".repeat(900)}a${"](b)".repeat(900)}`,
		..."a0.-/\\#*_~`|[]()<>!:&=+ \t\n@\"'{".split("").flatMap((letter) => [of(letter), of(letter, "a ", " b"), of(letter, "# a", "b"), of(letter, "- ", "x")]),
		..."a-|a.|a/|a:|a@a.|x.y |../|a b |* a|*a |**a |_a |*a_ |` |`a``b |``` |[a](|[a](b |[a]|![|<a|<a@a.|<br|https://a)|https://((|http |\\a|\\\n|a  \n|:-|--|- |- a\n\n|- a\n|> |> a\n|1. a\n\n\n|# a\n|``|~~a |&amp;|0xab,".split("|").map((piece) => of(piece)),
		...["| a ", "|-", "|---", "a|b\n", "a|b\n--|--\n", "|`"].map((piece) => of(piece)),
		`a|b\n-${" ".repeat(SIZE)}:`, `\`\`\`${" ".repeat(SIZE)}\``, `a${" ".repeat(SIZE)}b\nc`, `\` ${"x".repeat(SIZE)}\``, `- a${"\n".repeat(SIZE)}b`, `[a](${" ".repeat(SIZE)}`,
		`${"[a](".repeat(SIZE / 4)}\nb`, `${"![a](".repeat(SIZE / 5)}\nb`, `[${"a.".repeat(900)}](https://b.example) `.repeat(50),
		`${"~".repeat(SIZE)}\``, `http://${")".repeat(1990)} `.repeat(SIZE / 2000), `[a](${" ".repeat(1990)}\n\n`.repeat(SIZE / 2000),
		of("a"), of("\u0627"), of("1.1.1."), of("a."), of("\u0627."), of("a-"),
	];
	const slow: string[] = [];
	for (const text of texts) {
		for (const [name, read] of [["read", () => parse(text)], ["growing", () => parse(text, true)], ["files", () => filesIn(text)], ["host", () => leadsElsewhere(text, "https://e.example/")]] as const) {
			const since = performance.now();
			read();
			const took = performance.now() - since;
			if (took > 400) slow.push(`${name} ${Math.round(took)} ms: ${JSON.stringify(text.slice(0, 12))} … ${JSON.stringify(text.slice(-4))}`);
		}
	}
	expect(slow).toEqual([]);
}, 120_000);

test("no line of code takes long", () => {
	const slow: string[] = [];
	for (const language of ["ts", "c", "java", "json", "py", "rs", "go", "swift", "php", "rb", "sh", "ps1", "sql", "html", "css", "yaml", "toml", "docker", "diff", "md"]) {
		for (const piece of ["a", "a-", "a.", "a:", "0", "-", " ", "\"", "'", "`", "\\", "/", "#", "@", "$", "${", "<", "&", "=", "(", "[", "for (", "A-B", "case ", "* ", "::", "x ", "0."]) {
			const line = piece.repeat(Math.floor(2000 / piece.length));
			const since = performance.now();
			new Colored().read(`${line}\n`.repeat(50), language);
			const took = performance.now() - since;
			if (took > 400) slow.push(`${language} ${Math.round(took)} ms: ${JSON.stringify(piece)}`);
		}
	}
	expect(slow).toEqual([]);
}, 120_000);

test("the words of a line", () => expect(wordsOf(parseInline("a **b `c`** [d](e)"))).toBe("a b c d"));

test("a word that is a keyword only in places has its colour only there", () => {
	const words = (line: string, language = "ts") =>
		colorLine(language, line, 0)[0].filter(([kind]) => kind === "word").map(([, text]) => text).join(" ");
	expect(words('import { a as b, type C } from "./c";')).toBe("import as type from");
	expect(words("export type From = { type: string; from: Date };")).toBe("export type");
	expect(words("function due(from: Date, as: number, of = get(set)) {")).toBe("function");
	expect(words("for (const each of list) (each as Row).type = from;")).toBe("for const of as");
	expect(words("get size() { return this.from.catch(type); }")).toBe("get return this");
	expect(words("match value:", "python")).toBe("match");
	expect(words("case = match.group(1)", "python")).toBe("");
	expect(words("public int Size { get; set; }", "cs")).toBe("public int get set");
	expect(words("var data = record.open(by);", "java")).toBe("var");
});

test("a change in unified form", () => {
	const diff = "--- a/src/due.ts\n+++ b/src/due.ts\n@@ -3,3 +3,4 @@ function\n a\n--- b\n+c\n+d\n e\n@@ -20 +21 @@\n-x\n+y\n\\ No newline at end of file\n--- /dev/null\n+++ b/new.ts\n@@ -0,0 +1 @@\n+one\n";
	const [due, added] = unified(diff);
	expect(due.path).toBe("src/due.ts");
	expect(due.lines.map((line) => (line.kind === "hidden" ? "..." : `${line.kind[0]}${line.old},${line.now} ${line.text}`))).toEqual(
		["s3,3 a", "r4,4 -- b", "a5,4 c", "a5,5 d", "s5,6 e", "...", "r20,21 x", "a21,21 y", "..."],
	);
	expect([added.path, added.lines.length]).toEqual(["new.ts", 1]);
	expect(unified("words only")).toEqual([]);
	expect([diff, `${diff}… 12 more lines`].map(isWhole)).toEqual([true, false]);
	// A line of the change itself may begin so.
	expect(isWhole("--- a/x\n+++ b/x\n@@ -1,1 +1,2 @@\n a\n+… 12 more lines")).toBe(true);
});

test("beside a link stands where it really leads, when its name says another address", () => {
	const cases: [name: string, to: string, beside: string | null][] = [
		["https://good.example", "https://evil.example/a", "evil.example"],
		["good.example", "https://evil.example", "evil.example"],
		["Sign in at https://good.example.", "https://good.example@evil.example/", "evil.example"],
		["https://good.example/a", "https://good.example/b", "https://good.example/b"],
		["https://good.example/", "https://good.example", null],
		["www.good.example", "https://good.example/deep/page", null],
		["the notes", "https://a.example", null],
		["g\u043e\u043ed.example", "https://good.example", "good.example"],
		["Sign in at good.example", "https://evil.example/", "evil.example"],
		["good.example.", "https://evil.example/", "evil.example"],
		["good.example \u2014 docs", "https://evil.example/", "evil.example"],
		["good.example\u200b", "https://evil.example/", "evil.example"],
		["good\u2024example", "https://evil.example/", "evil.example"],
		["good\u3002example/a.html now", "https://evil.example/", "evil.example"],
		["10.0.0.1", "https://evil.example/", "evil.example"],
		["https://good.example/a and evil.example", "https://good.example/a", "good.example"],
		["the notes", "https://good.example@evil.example/", "evil.example"],
		["https://good.example@evil.example/", "https://good.example@evil.example/", "evil.example"],
		["http://localhost:3000/a/b.html", "http://localhost:3000/a/b.html", null],
		["good.example/a/b.html", "https://good.example/a/b.html", null],
		["version 1.2.3, e.g.", "https://good.example/", null],
	];
	for (const [name, to, beside] of cases) expect([name, leadsElsewhere(name, to)]).toEqual([name, beside]);
});

describe("a whole message for the clipboard", () => {
	const text = (words: string, own = false) => kindsOf("text", words, own)["text/plain"];
	const html = (words: string, own = false) => kindsOf("html", words, own)["text/plain"];
	test("as text: no marks, but points, numbers, lines of code and cells", () => {
		expect(text("## The **cause**\n\nIn `a.ts` it is _so_, see [the notes](https://a.example/b) and https://b.example.")).toBe("The cause\n\nIn a.ts it is so, see the notes (https://a.example/b) and https://b.example.");
		expect(text("3. One\n4. Two\n   - under it\n\n- [x] done\n- [ ] open")).toBe("3. One\n4. Two\n   • under it\n\n☑ done\n☐ open");
		expect(text("```ts\nif (a) {\n\tgo();\n}\n```\n\n> Said\n\n---\n\n| A | B |\n|---|--:|\n| 1 | **2** |")).toBe("if (a) {\n    go();\n}\n\nSaid\n\nA\tB\n1\t2");
	});
	test("as HTML: what is in a message is never a tag, an address of its own or a picture that is fetched", () => {
		expect(html("A <b onclick=x> & \"c\"\n\n[go](javascript:alert(1)) [on](https://a.example/?a=1&b=2)\n\n![shelf](https://a.example/s.png)"))
			.toBe('<p>A &lt;b onclick=x&gt; &amp; &quot;c&quot;</p>\n<p>go <a href="https://a.example/?a=1&amp;b=2">on</a></p>\n<p>shelf</p>');
		expect(html("```\n<script>\n```")).toBe("<pre><code>&lt;script&gt;</code></pre>");
		expect(html("مرحبا\n\n2. a\n3. b\n\n| A |\n|--:|\n| 1 |")).toBe('<p dir="rtl">مرحبا</p>\n<ol start="2">\n<li>a</li>\n<li>b</li>\n</ol>\n<table>\n<thead><tr><th style="text-align: right">A</th></tr></thead>\n<tbody>\n<tr><td style="text-align: right">1</td></tr>\n</tbody>\n</table>');
	});
	test("formatted: HTML for Word and mail, and the Markdown as its plain text", () => {
		const { "text/html": dressed, "text/plain": plain } = kindsOf("formatted", "`a`\n\n| A |\n|---|\n| 1 |", false);
		expect(plain).toBe("`a`\n\n| A |\n|---|\n| 1 |");
		expect(dressed).toContain('<code style="font-family: Consolas, monospace">a</code>');
		expect(dressed).toContain('<table border="1"');
	});
	test("what the user typed keeps its lines, and as text its signs too", () => {
		const typed = "Look at **this**\n  and <that>\n\n- x";
		expect(text(typed, true)).toBe(typed);
		expect(html(typed, true)).toBe("<p>Look at <strong>this</strong><br>  and &lt;that&gt;</p>\n<ul>\n<li>x</li>\n</ul>");
		expect(html("So:\n```sh\na \\\n  b\n```\nand\nthen", true)).toBe("<p>So:</p>\n<pre><code>a \\\n  b</code></pre>\n<p>and<br>then</p>");
		// A reply to pieces: quotations, as the page shows them.
		expect(html("> One\n>\n> two\n\nWhy?", true)).toBe("<blockquote>\n<p>One</p>\n<p>two</p>\n</blockquote>\n<p>Why?</p>");
		expect(text("> One\n\nWhy?", true)).toBe("> One\n\nWhy?");
	});
});
