import { expect, test } from "bun:test";
import { compare, decode, diffOf, lineEnd, linesOf, sizeOf } from "./text";

/** The new text, made from the old one and what `compare` says. */
function applied(old: string[], now: string[]): string[] {
	const out: string[] = [];
	let at = 0;
	for (const { from, to, begin, end } of compare(old, now)) {
		out.push(...old.slice(at, from), ...now.slice(begin, end));
		at = to;
	}
	return [...out, ...old.slice(at)];
}

test("a difference leads from the old text to the new one, whatever they are", () => {
	let seed = 7;
	const random = (most: number) => (seed = (seed * 48271) % 2147483647) % most;
	for (let n = 0; n < 500; n++) {
		const make = () => Array.from({ length: random(12) }, () => "abcd"[random(4)]);
		const [old, now] = [make(), make()];
		expect(applied(old, now)).toEqual(now);
	}
	expect(sizeOf(compare([..."abcdef"], [..."abxdef"]))).toEqual({ added: 1, removed: 1 });
	expect(sizeOf(compare([..."abcabba"], [..."cbabac"]))).toEqual({ added: 2, removed: 3 });
});

test("a large difference ends soon", () => {
	const [old, now] = [1, 2].map((salt) => Array.from({ length: 20_000 }, (_, n) => `${salt} ${n}`));
	const start = process.cpuUsage().user; // Not the clock's: others may run beside it.
	expect(applied(old, now)).toEqual(now);
	expect(process.cpuUsage().user - start).toBeLessThan(4_000_000);
});

test("the unified form", () => {
	const old = Array.from({ length: 20 }, (_, n) => `line ${n + 1}`);
	const now = old.with(1, "two").toSpliced(15, 1);
	expect(diffOf(old.join("\n"), now.join("\r\n"))).toBe(
		"@@ -1,5 +1,5 @@\n line 1\n-line 2\n+two\n line 3\n line 4\n line 5\n@@ -13,7 +13,6 @@\n line 13\n line 14\n line 15\n-line 16\n line 17\n line 18\n line 19",
	);
	expect(diffOf("", "a\n")).toBe("@@ -0,0 +1 @@\n+a");
	expect(diffOf("a\n", "a\r\n")).toBe("");
	// The user says yes to all of it.
	expect(diffOf("", "a\n".repeat(5_000)).split("\n")).toHaveLength(5_001);
});

test("encodings and line ends", () => {
	expect(decode(Buffer.from("مرحبا"))).toEqual({ text: "مرحبا", encoding: "UTF-8", mark: false });
	expect(decode(Buffer.from("\uFEFFa"))).toEqual({ text: "a", encoding: "UTF-8", mark: true });
	expect(decode(Buffer.from("\uFEFFhé", "utf16le"))?.text).toBe("hé");
	expect(decode(Buffer.from([0x63, 0x61, 0x66, 0xe9]))).toMatchObject({ text: "café", encoding: "an older Windows encoding" });
	expect(decode(Buffer.from([1, 0, 2]))).toBeNull();
	expect(lineEnd("a\r\nb\r\nc\n")).toBe("\r\n");
	expect(lineEnd("a")).toBe("\n");
	expect(linesOf("a\n\n")).toEqual(["a", ""]);
});
