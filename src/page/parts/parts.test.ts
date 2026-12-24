import { describe, expect, test } from "bun:test";
import { type Color, contrast, fit, readColor } from "../look";
import { kindOf } from "./file-icon";
import { byLetter, nextIndex, typing } from "./keys";
import { Heights, placeBeside } from "./places";

test("a file's kind is known by its name's end, and by a few whole names", () => {
	const kinds = { "a.b.TS": "typescript", "types.d.ts": "typescript", "LICENSE": "text", "Dockerfile": "script", ".gitignore": "settings", ".env.local": "settings", ".prettierrc.json": "data", "seeds.tar.gz": "archive", "رسالة.pdf": "pdf", "notes": "file", "md": "file", "x.": "file", "x.constructor": "file" };
	expect(Object.fromEntries(Object.keys(kinds).map((name) => [name, kindOf(name)]))).toEqual(kinds as never);
});

describe("where rows are", () => {
	const keys = (count: number, from = 0) => Array.from({ length: count }, (_, index) => `k${index + from}`);
	test("known heights and guessed ones", () => {
		const heights = new Heights(10);
		heights.setKeys(keys(5));
		expect(heights.total).toBe(50);
		expect(heights.setHeight("k1", 30)).toBe(true);
		expect(heights.setHeight("k1", 30)).toBe(false);
		expect([0, 1, 2, 3].map((index) => heights.top(index))).toEqual([0, 10, 40, 50]);
		expect([-5, 0, 9, 10, 39, 40, 69, 999].map((y) => heights.find(y))).toEqual([0, 0, 0, 1, 1, 2, 4, 4]);
	});
	test("heights stay with their rows when rows come before, go or move", () => {
		const heights = new Heights(10);
		heights.setKeys(keys(3));
		heights.setHeight("k2", 100);
		heights.setKeys(["new", ...keys(3)]);
		expect([heights.index("k2"), heights.top(3), heights.total]).toEqual([3, 30, 130]);
		heights.setKeys(["k2", "k0"]);
		expect([heights.index("k1"), heights.top(1), heights.total]).toEqual([-1, 100, 110]);
		heights.setKeys(["k0", "k1", "k2"]);
		expect(heights.total).toBe(120);
	});
	test("an empty list", () => {
		const heights = new Heights(10);
		heights.setKeys([]);
		expect([heights.total, heights.find(100)]).toEqual([0, 0]);
	});
	test("the same as adding up, whatever happens", () => {
		let seed = 3;
		const random = (most: number) => (seed = (seed * 16807) % 2147483647) % most;
		const heights = new Heights(7);
		const known = new Map<string, number>();
		let list: string[] = [];
		for (let round = 0; round < 500; round++) {
			if (random(3) === 0) {
				list = Array.from(new Set(Array.from({ length: random(30) }, () => `k${random(40)}`)));
				heights.setKeys(list);
			} else if (list.length) {
				const key = list[random(list.length)];
				known.set(key, 1 + random(50));
				heights.setHeight(key, known.get(key) as number);
			}
			const at = random(list.length + 1);
			const sum = list.slice(0, at).reduce((all, key) => all + (known.get(key) ?? 7), 0);
			expect(heights.top(at)).toBe(sum);
		}
	});
});

describe("keys", () => {
	test("arrows go round, Home and End to the ends", () => {
		expect(nextIndex("ArrowDown", 2, 3)).toBe(0);
		expect(nextIndex("ArrowUp", 0, 3)).toBe(2);
		expect(nextIndex("ArrowDown", -1, 3)).toBe(0);
		expect(nextIndex("ArrowUp", -1, 3)).toBe(2);
		expect(nextIndex("ArrowRight", 0, 3)).toBe(-1);
		expect(nextIndex("ArrowRight", 0, 3, true)).toBe(1);
		expect(nextIndex("End", 0, 3)).toBe(2);
		expect(nextIndex("PageDown", 0, 30)).toBe(10);
		expect(nextIndex("ArrowDown", 0, 0)).toBe(-1);
	});
	test("a letter goes to the next that begins with it", () => {
		const words = ["Rename", "Delete", "Remove"];
		expect(byLetter("r", 0, words)).toBe(2);
		expect(byLetter("R", 2, words)).toBe(0);
		expect(byLetter("x", 0, words)).toBe(-1);
		expect(byLetter("Enter", 0, words)).toBe(-1);
	});
	test("letters typed quickly are the beginning of a name; one again and again goes on", () => {
		const words = ["Rename", "Delete", "Remove", "Rest"];
		const type = (text: string) => {
			const find = typing();
			return [...text].reduce((at, letter) => find(letter, at, words), 1);
		};
		expect([type("r"), type("ren"), type("res"), type("rr"), type("rrr"), type("rex")]).toEqual([2, 0, 3, 3, 0, -1]);
	});
});

test("a menu stays on the page", () => {
	const room = { width: 300, height: 400 };
	const at = (left: number, top: number) => ({ left, top, right: left + 20, bottom: top + 20 });
	expect(placeBeside(at(10, 10), { width: 100, height: 100 }, room)).toEqual({ left: 10, top: 34 });
	expect(placeBeside(at(280, 10), { width: 100, height: 100 }, room)).toEqual({ left: 192, top: 34 });
	expect(placeBeside(at(280, 10), { width: 100, height: 100 }, room, true)).toEqual({ left: 192, top: 34 });
	expect(placeBeside(at(10, 350), { width: 100, height: 100 }, room)).toEqual({ left: 10, top: 246 });
	expect(placeBeside(at(10, 200), { width: 100, height: 390 }, room).top).toBe(8);
});

describe("colours that can be read", () => {
	test("contrast", () => {
		expect(contrast([0, 0, 0], [255, 255, 255])).toBeCloseTo(21);
		expect(contrast([255, 255, 255], [118, 118, 118])).toBeCloseTo(4.54, 1);
	});
	test("one that is good stays", () => expect(fit([0, 0, 0], [[255, 255, 255]])).toEqual([0, 0, 0]));
	test("one that isn't is moved until it is, on every ground", () => {
		for (const ground of [[253, 246, 227], [31, 31, 31], [45, 43, 85], [128, 128, 128]] as Color[]) {
			const grounds: Color[] = [ground, ground.map((value) => value * 0.92) as Color];
			const color = fit([101, 123, 131], grounds);
			const worst = (tried: Color) => Math.min(...grounds.map((each) => contrast(tried, each)));
			// On a middle grey not even black or white has more than 4.48: then it is that.
			const best = Math.max(worst([0, 0, 0]), worst([255, 255, 255]));
			expect(worst(color)).toBeGreaterThan(Math.min(4.5, best) - 0.001);
		}
	});
	test("what a browser says about a colour", () => {
		expect(readColor("rgb(1, 2, 3)")).toEqual([1, 2, 3]);
		expect(readColor("rgba(1, 2, 3, 0.5)")).toEqual([1, 2, 3]);
		expect(readColor("color(srgb 0.2 0.4 1)")).toEqual([51, 102, 255]);
		expect(readColor("color(srgb 0.2 1e-2 1 / 0.5)")[1]).toBeCloseTo(2.55);
	});
});
