import { afterEach, expect, test } from "bun:test";
import { statSync } from "node:fs";
import { tempFolder } from "../../testing";
import { letGo } from "../testing.test";
import { type Line, Store } from "./store";
import { wordsOf } from "./text";

const NOON = Date.UTC(2026, 5, 1, 12);
afterEach(letGo);

test("a hundred thousand entries", async () => {
	const file = tempFolder();
	const store = Store.open(file);
	const some = "the model reads a file and changes the parser so that build and test pass again في المشروع الجديد مع العميل".split(" ");
	let seed = 7;
	const random = (below: number) => (seed = (seed * 48_271) % 2_147_483_647) % below;
	const begun = performance.now();
	for (let n = 0; n < 100_000; n += 5_000) {
		const lines = Array.from({ length: 5_000 }, (_, i): Line => {
			const words = Array.from({ length: 10 + random(40) }, () => (random(4) ? some[random(some.length)] : `w${random(50_000).toString(36)}`));
			if (n + i === 1_234) words.push("quetzalcoatl", "الاسطرلاب", "q7");
			return { item: i, at: NOON + (n + i) * 60_000, kind: "answer", text: words.join(" ") };
		});
		store.add({ id: `s${n}`, title: "", folder: "", project: "", updated: 0 }, lines);
	}
	const wrote = performance.now() - begun;
	const times: string[] = [];
	const time = async (words: string, count: number) => {
		let held = 0;
		let last = performance.now();
		const watch = setInterval(() => {
			held = Math.max(held, performance.now() - last);
			last = performance.now();
		}, 1);
		const from = performance.now();
		const found = await store.search({ words: wordsOf(words), most: 41 });
		times.push(`${words || "(none)"} ${(performance.now() - from).toFixed(1)}`);
		clearInterval(watch);
		expect(found).toHaveLength(count);
		return performance.now() - from;
	};
	expect(await time("quetzal", 1)).toBeLessThan(200);
	expect(await time("اسطرلاب", 1)).toBeLessThan(200);
	expect(await time("model parser", 41)).toBeLessThan(500);
	expect(await time("العميل", 41)).toBeLessThan(500);
	expect(await time("q7", 41)).toBeLessThan(1_000);
	await time("q7 quetzal", 1);
	await time("", 41);
	const from = performance.now();
	store.counts();
	times.push(`counts ${(performance.now() - from).toFixed(1)}`);
	console.log(`100,000 entries, ${(statSync(store.file).size / 1e6).toFixed(0)} MB; written in ${(wrote / 1000).toFixed(0)} s; searches in ms: ${times.join(", ")}`);
	store.close();
	const without = Store.open(file, false);
	const slow = performance.now();
	expect(await without.search({ words: ["quetzalcoatl"], most: 5 })).toHaveLength(1);
	console.log(`Without FTS5 a rare word takes ${(performance.now() - slow).toFixed(0)} ms.`);
	without.close();
}, 180_000);
