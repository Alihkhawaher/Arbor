import { expect, test } from "bun:test";
import { spawn } from "node:child_process";
import { appendFileSync, existsSync, mkdirSync, readFileSync, rmdirSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { tempFolder } from "../testing";
import { fitArgs, readArgs } from "./args";
import { Lines, Programs, readBack, readOn, Shared } from "./disk";
import { type Entry, LogFile, readItems } from "./log";

const back = (path: string) => {
	const all: unknown[] = [];
	readBack(path, (line) => void all.push(line));
	return all.reverse();
};

test("arguments that are nearly JSON are read, those that were cut are not", () => {
	const good: [string, object][] = [
		["", {}],
		["null", {}],
		['{"a":1}', { a: 1 }],
		['```json\n{"a":1}\n```', { a: 1 }],
		['"{\\"a\\":1}"', { a: 1 }],
		['{"a":"C:\\Program Files\\x"}', { a: "C:\\Program Files\\x" }],
		['{"a":"one\ntwo"}', { a: "one\ntwo" }],
		['{"a":[1,2,],}', { a: [1, 2] }],
		['{"a":True,"b":None}', { a: true, b: null }],
		['{"a":"x"', { a: "x" }],
		['{"a":{"b":"x"}', { a: { b: "x" } }],
		['{"a":"x"}}', { a: "x" }],
		['{"a":"\\u0627\\u0644 \\d+"}', { a: "ال \\d+" }],
	];
	for (const [text, value] of good) expect(readArgs(text), text).toEqual(value);
	const bad = [
		'{"a":"x',
		'{"a":',
		'{"a',
		'{"a":12',
		'{"a":"x",',
		"[1]",
		"hello",
		'{"a":"x"} and more',
		"{'a':1}",
		'{"a": b c}',
		"[".repeat(5_000),
	];
	for (const text of bad) expect(() => readArgs(text), text.slice(0, 20)).toThrow();
	const schema = {
		type: "object",
		properties: {
			n: { type: "integer" },
			s: { type: "string" },
			l: { type: "array", items: { type: "number" } },
			b: { type: "boolean" },
		},
	};
	expect(fitArgs({ n: "5", s: "5", l: '["1", 2]', b: "true" }, schema)).toEqual({ n: 5, s: "5", l: [1, 2], b: true });
});

test("lines are read from both ends, over blocks, and past what a crash left", () => {
	const path = join(tempFolder(), "a.jsonl");
	const rows = Array.from({ length: 300 }, (_, n) => ({ n, text: "ä€😀".repeat(n * 7) }));
	const file = new Lines(path);
	file.add(...rows);
	file.close();
	expect(back(path)).toEqual(rows);
	appendFileSync(path, '{"n":300,"te');
	const { lines, end } = readOn(path, 0);
	expect(lines).toEqual(rows);
	expect(back(path)).toEqual(rows);
	const next = new Lines(path);
	next.add({ n: 301 });
	next.close();
	expect(back(path)).toEqual([...rows, { n: 301 }]);
	expect(readOn(path, end).lines).toEqual([{ n: 301 }]);
});

test("a chat cut at any byte opens with all the lines before", () => {
	const folder = tempFolder();
	const path = join(folder, "log.jsonl");
	const log = new LogFile(path);
	const note = (n: number): Entry => ({ t: "note", id: log.next++, at: n, level: "info", text: `note ${n} é` });
	for (let n = 0; n < 4; n++) log.add(note(n));
	log.close();
	const whole = readFileSync(path);
	const ends = [...whole].flatMap((byte, at) => (byte === 10 ? [at] : []));
	for (let cut = 0; cut <= whole.length; cut++) {
		const torn = join(folder, "torn.jsonl");
		writeFileSync(torn, whole.subarray(0, cut));
		// A line that is whole but for its line end counts.
		expect(readItems(torn, Number.POSITIVE_INFINITY, 10).items).toHaveLength(ends.filter((end) => end <= cut).length);
	}
}, 30_000);

test("changes that several make to one small file are all in it", async () => {
	const path = join(tempFolder(), "a.json");
	const script = `import { Shared } from ${JSON.stringify(join(import.meta.dirname, "disk.ts"))};
		const file = new Shared(process.argv[1], []);
		for (let n = 0; n < 40; n++) file.change((all) => [...all, process.argv[2] + n]);`;
	const runs = ["a", "b", "c"].map(
		(name) =>
			new Promise((done) => spawn(process.execPath, ["-e", script, path, name], { stdio: "inherit" }).on("close", done)),
	);
	expect(await Promise.all(runs)).toEqual([0, 0, 0]);
	expect(new Set(new Shared<string[]>(path, []).get()).size).toBe(120);
}, 20_000);

test("a session is claimed by one program at a time", () => {
	const data = tempFolder();
	const [one, two] = [new Programs(data), new Programs(data)];
	expect([one.alone(), one.claim(data), one.claim(data), two.claim(data)]).toEqual([false, true, true, false]);
	two.release(data);
	expect(two.claim(data)).toBe(false);
	one.release(data);
	expect(two.claim(data)).toBe(true);
	two.close();
	expect([one.alone(), one.claim(data)]).toEqual([true, true]);
	// A lock whose owner died before it wrote its name.
	writeFileSync(join(data, "lock"), "");
	expect(one.claim(data)).toBe(true);
	one.close();
});

test("a small file that can't be read right now is not taken for a broken one", () => {
	const path = join(tempFolder(), "settings.json");
	const shared = new Shared<Record<string, number>>(path, {});
	shared.change(() => ({ a: 1 }));
	// Reading a folder fails, as reading a file does that another program has locked.
	rmSync(path);
	mkdirSync(path);
	expect(() => shared.change((all) => ({ ...all, b: 2 }))).toThrow();
	expect(shared.get()).toEqual({ a: 1 });
	expect(existsSync(`${path}.broken`)).toBe(false);
	expect(existsSync(`${path}.lock`)).toBe(false);
	rmdirSync(path);
	writeFileSync(path, "{ broken");
	// One of the user's is never written over: they hear of it, and what was read before counts on.
	for (const text of ["{ broken", "null", "[]", '"a"']) {
		writeFileSync(path, text);
		expect(() => shared.change((all) => ({ ...all, b: 2 }))).toThrow(path);
		expect(() => shared.whole()).toThrow("Mend it");
		expect([shared.get(), readFileSync(path, "utf8")]).toEqual([{ a: 1 }, text]);
	}
	expect(new Shared(path, {}).get()).toEqual({});
	writeFileSync(path, '\uFEFF{"c":3}');
	expect(shared.change((all) => ({ ...all, b: 2 }))).toEqual({ c: 3, b: 2 });
	expect(shared.whole()).toEqual({ c: 3, b: 2 });
	expect(existsSync(`${path}.broken`)).toBe(false);
	// What Arbor can find out again gives way.
	const ours = new Shared<Record<string, number>>(join(tempFolder(), "models.json"), {}, true);
	writeFileSync(ours.path, "{ broken");
	expect(ours.change((all) => ({ ...all, b: 2 }))).toEqual({ b: 2 });
	expect(existsSync(`${ours.path}.broken`)).toBe(true);
});
