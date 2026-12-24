import { expect, test } from "bun:test";
import { wordsOf } from "./spelling";

const words = (text: string) => wordsOf(text).map(({ word }) => word);

test("words are looked at, names and code aren't", () => {
	expect(words("Plese make the hat biger, and don’t tset it (yet)!")).toEqual(["Plese", "make", "the", "hat", "biger", "and", "don’t", "tset", "it", "yet"]);
	expect(words("اكتب رسالة قصيرة، ثم send it")).toEqual(["اكتب", "رسالة", "قصيرة", "ثم", "send", "it"]);
	expect(words("Look at @src/haat.ts, @\"my haat file.txt\" and /relase or /\"my skil\" now")).toEqual(["Look", "at", "and", "or", "now"]);
	expect(words("see https://exmple.com exmple.com me@exmple.com C:\\Haats ~/haats and/or haat.ts")).toEqual(["see"]);
	expect(words("run `npm isntall` then\n```js\nconst haat = 1\n```\nand `git psuh`")).toEqual(["run", "then", "and"]);
	expect(words("an open fence\n```\nhaat")).toEqual(["an", "open", "fence"]);
	expect(words("myHaat HTTPS my_haat haat2 v٣ --forse -q a well-knwon A")).toEqual(["well", "knwon"]);
	const text = "one  two\n\tthree";
	expect(wordsOf(text).every(({ word, from, to }) => text.slice(from, to) === word)).toBe(true);
	expect(words(`${"x".repeat(200_000)} ok`)).toEqual(["ok"]);
});
