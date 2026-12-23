import { expect, test } from "bun:test";
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { tempFolder } from "../testing";
import { hideIn, hider, JsonFile, pieceHider } from "./util";

const SECRET = "made-up-secret-1234567890";

test("a secret is found wherever a text is cut into pieces", () => {
	const text = `made-up ${SECRET}, ma${SECRET}made-up-secret and ${Buffer.from(SECRET).toString("base64")} made`;
	const whole = hider([SECRET])(text);
	expect(whole).not.toContain("1234567890");
	for (let first = 0; first <= text.length; first++) {
		for (const second of [first, Math.min(first + 7, text.length), text.length]) {
			const take = pieceHider(() => [SECRET]);
			const said = [text.slice(0, first), text.slice(first, second), text.slice(second), null].map((piece) => take(piece));
			expect(said.join("")).toBe(whole);
		}
	}
	// What can't be the beginning of one is given on at once.
	expect(pieceHider(() => [SECRET])("Working...\n")).toBe("Working...\n");
});

test("a secret is also taken out of the names of fields, and out of numbers", () => {
	const value = { [SECRET]: [1, { [`a ${SECRET}`]: SECRET }], pin: 12345678, on: true, none: null };
	expect(hideIn(value, hider([SECRET, "12345678"]))).toEqual({
		"[secret]": [1, { "a [secret]": "[secret]" }], pin: "[secret]", on: true, none: null,
	});
});

test("a file that can't be looked at is not taken for one that isn't there", () => {
	const locked = new JsonFile("a\0b"); // No system lets this be asked for, and it doesn't say that there is none.
	expect(locked.there).toBe(true);
	expect(() => locked.change((value) => void (value.a = 1))).toThrow("left as it is");
	const file = join(tempFolder(), "one.json");
	const one = new JsonFile(file);
	expect(one.there).toBe(false);
	one.change((value) => void (value.a = 1));
	writeFileSync(file, '{ "a": 22 }');
	expect(one.read()).toEqual({ a: 22 });
	expect(readFileSync(file, "utf8")).toBe('{ "a": 22 }');
});
