import { describe, expect, test } from "bun:test";
import { read, WrongUse } from "./args";
import { Box } from "./box";
import { type Key, type KeyName, Keys } from "./keys";
import { clean, columns, cut, honest, paintAll, Prose, wrap } from "./text";

const plain = (spans: Parameters<typeof wrap>[0], width: number, hang = 0) => wrap(spans, width, hang).map(paintAll);

describe("text", () => {
	test("no text steers the terminal, and what is hidden is shown where it counts", () => {
		expect(clean("a\x1b[31mred\x1b[0m\x1b]0;title\x07b\r\nc\x07\x9bd\te")).toBe("aredb\ncd    e");
		expect(honest("rm \u202Eabc\u200B")).toBe("rm <U+202E>abc<U+200B>");
	});
	test("columns", () => {
		expect(columns("abc")).toBe(3);
		expect(columns("مرحبا")).toBe(5);
		expect(columns("مَرحبًا")).toBe(5);
		expect(columns("日本")).toBe(4);
		expect(columns("e\u0301👩‍👩‍👧")).toBe(3);
	});
	test("wraps between words, with the hang of a list, and breaks what has no spaces", () => {
		expect(plain([["", "one two three four"]], 9)).toEqual(["one two", "three", "four"]);
		expect(plain([["", "- one two three"]], 9, 2)).toEqual(["- one two", "  three"]);
		expect(plain([["", "abcdefghij kl"]], 4)).toEqual(["abcd", "efgh", "ij", "kl"]);
		expect(plain([["", "  in"]], 9)).toEqual(["  in"]);
	});
	test("cuts to a width and says so", () => {
		expect(paintAll(cut([["", "abc"], ["", "def"]], 6))).toBe("abcdef");
		expect(paintAll(cut([["", "abc"], ["", "def"]], 5))).toBe("abcd…");
		expect(paintAll(cut([["", "abc"], ["", "def"]], 3))).toBe("ab…");
	});
	test("a row of a streamed text is given once and stays right, however it is cut into pieces", () => {
		const text = "\n# Head of it\nSome **bold words that go on** and `code **x**` with 2 ** 3 and src/**/*.ts here.\n\n```ts\nconst  a = 1;\n```\n1. a list with a long line in it\nend\n\n";
		const whole = new Prose();
		const wanted = [...whole.add(text, 30), ...whole.end()];
		expect(wanted[0]).toBe("Head of it");
		expect(wanted.join(" ")).toContain("bold words that go on and code **x** with 2 ** 3 and src/**/*.ts here.");
		expect(wanted).toContain("const  a = 1;");
		expect(wanted.at(-1)).toBe("end");
		for (const size of [1, 2, 3, 5, 11]) {
			const prose = new Prose();
			const given: string[] = [];
			for (let at = 0; at < text.length; at += size) given.push(...prose.add(text.slice(at, at + size), 30));
			expect([...given, ...prose.end()]).toEqual(wanted);
		}
	});
});

describe("keys", () => {
	const read = async (...chunks: string[]) => {
		const got: Key[] = [];
		const keys = new Keys((key) => got.push(key));
		for (const chunk of chunks) keys.feed(chunk);
		await new Promise((done) => setTimeout(done, 60));
		return got.map(({ name, text }) => (name === "text" || name === "paste" ? `${name}:${text}` : name));
	};
	test("names, also when a sequence comes in two pieces", async () => {
		expect(await read("a", "\r", "\x1b[A", "\x1b", "[B", "\x1bOC", "\x1b\r", "\x03")).toEqual(["text:a", "enter", "up", "down", "right", "newline", "interrupt"]);
	});
	test("a lone Escape is one", async () => {
		expect(await read("\x1b")).toEqual(["escape"]);
		expect(await read("\x1b\x1b[A")).toEqual(["escape", "up"]);
	});
	test("what is pasted is never an Enter", async () => {
		expect(await read("\x1b[200~a\nb", "c\x1b[201~d")).toEqual(["paste:a\nbc", "text:d"]);
		expect(await read("one\rtwo\r")).toEqual(["text:one", "newline", "text:two", "newline"]);
		expect(await read("one\r")).toEqual(["text:one", "enter"]);
	});
	test("a key that nobody knows is passed over", async () => {
		expect(await read("\x1b[15~x")).toEqual(["text:x"]);
	});
});

describe("the box", () => {
	const press = (box: Box, ...names: (KeyName | `=${string}`)[]) => {
		for (const name of names) box.key(name[0] === "=" ? { name: "text", text: name.slice(1) } : { name: name as KeyName, text: "" });
		return box;
	};
	test("writes, moves and removes by letters and words", () => {
		const box = press(new Box(), "=one two three", "wordLeft", "backWord", "=2 ", "home", "delete", "=O", "end", "back");
		expect(box.text).toBe("One 2 thre");
		expect(press(new Box(), "=a👩‍👩‍👧é", "left", "back").text).toBe("aé");
		expect(press(new Box(), "=مرحبا بك", "backWord").text).toBe("مرحبا ");
	});
	test("rows, and up and down in them before the earlier messages", () => {
		const box = new Box();
		box.history = ["old", "newer"];
		press(box, "=abcdef", "newline", "=xy");
		box.draw(7);
		expect(box.draw(7)).toEqual({ rows: ["› abcd", "  ef", "  xy"], cursor: [2, 4] });
		press(box, "up", "up");
		expect(box.at).toBe(2);
		expect(press(box, "up").text).toBe("abcdef\nxy");
		box.set("");
		box.draw(40);
		expect(press(box, "up").text).toBe("newer");
		expect(press(box, "up").text).toBe("old");
		expect(press(box, "up").text).toBe("old");
		expect(press(box, "down", "down").text).toBe("");
	});
	test("a secret is neither shown nor kept", () => {
		const box = press(new Box(true), "=abc");
		expect(box.draw(20).rows).toEqual(["› •••"]);
		expect(box.take()).toBe("abc");
		expect(box.history).toEqual([]);
	});
	test("a long text shows the part around the cursor", () => {
		const box = press(new Box(), ...Array.from({ length: 30 }, (_, at) => [`=${at}`, "newline"] as const).flat());
		const { rows, cursor } = box.draw(20);
		expect(rows).toHaveLength(10);
		expect(cursor).toEqual([9, 2]);
	});
});

describe("the words after arbor", () => {
	test("commands and options", () => {
		expect(read(["fix", "it"], "/w")).toMatchObject({ command: "chat", words: ["fix", "it"], folder: "/w" });
		expect(read(["-p", "web", "--json", "--allow", "npm test", "--allow=ls"])).toMatchObject({ command: "script", words: ["web"], json: true, allow: ["npm test", "ls"] });
		expect(read(["web", "--port", "4000", "--no-open"])).toMatchObject({ command: "web", port: 4000, open: false });
		expect(read(["--", "-p"])).toMatchObject({ command: "chat", words: ["-p"] });
		expect(read(["-p", "x", "--help"]).command).toBe("help");
		expect(read([]).bypass).toBe(false);
	});
	test("what is wrong is said, not guessed", () => {
		for (const wrong of [["--yes"], ["-m"], ["--port", "0", "web"], ["--allow", "x"], ["sessions", "x"], ["web", "--bypass"], ["-c", "-r", "a"], ["--plan=1"], ["--thinking", "much"]]) {
			expect(() => read(wrong)).toThrow();
			try { read(wrong); } catch (error) { expect(error).toBeInstanceOf(WrongUse); }
		}
	});
});
