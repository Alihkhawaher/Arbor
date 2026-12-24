import { expect, test } from "bun:test";
import { join } from "node:path";
import { openSpelling, startHelper } from "./spelling";

const FILE = join(import.meta.dirname, "files", "spelling.cs");

/** A helper that says of every word with "x" that it is wrong. */
function madeUp(languages = ["en-US", "ar-SA", "ar-EG", "de-DE"]) {
	const made = { starts: 0, ends: 0, asked: [] as string[][], fails: "", gone: () => {} };
	const start: typeof startHelper = async (_, gone) => {
		made.starts++;
		made.gone = gone;
		if (made.fails) throw new Error(made.fails);
		return {
			languages, end: () => (made.ends++, gone()),
			ask: async (...parts) => (made.asked.push(parts), parts[0] === "wrong" ? parts.slice(2).filter((word) => /[xس]/.test(word)) : parts[0] === "meant" ? ["hat", "hot"] : []),
		};
	};
	return { made, spelling: openSpelling(FILE, start) };
}

test("each word goes to the first of the user's languages with its letters, and nothing else gets into a line", async () => {
	const { made, spelling } = madeUp();
	expect(await spelling.misspelled(["haxt", "make", "رسالة", "шапка", "a\tb", "a\nadd\ten-US\tb", ""])).toEqual(["haxt", "رسالة"]);
	expect(made.asked).toEqual([["wrong", "en-US", "haxt", "make"], ["wrong", "ar-SA", "رسالة"]]);
	expect([await spelling.meant("haxt"), await spelling.meant("шапка"), await spelling.meant("a\tb")]).toEqual([["hat", "hot"], [], []]);
	expect(made.starts).toBe(1);
});

test("a word is right from now on: for a while, or in the system's dictionary", async () => {
	const { made, spelling } = madeUp();
	await spelling.spellsRight("haxt", false);
	expect([await spelling.misspelled(["haxt", "boxs"]), made.asked]).toEqual([["boxs"], [["wrong", "en-US", "boxs"]]]);
	await spelling.spellsRight("رسالة", true);
	await spelling.spellsRight("a\tb", true);
	expect(made.asked.slice(1)).toEqual([["add", "ar-SA", "رسالة"]]);
});

test("its program is there while it is needed; one that can't begin is not tried again", async () => {
	const { made, spelling } = madeUp();
	spelling.rest();
	expect(made.starts).toBe(0);
	await Promise.all([spelling.misspelled(["one"]), spelling.misspelled(["two"])]);
	expect(made.starts).toBe(1);
	spelling.rest();
	await new Promise((done) => setTimeout(done, 1));
	expect(made.ends).toBe(1);
	expect([await spelling.misspelled(["xs"]), made.starts]).toEqual([["xs"], 2]);
	// It ended by itself.
	made.gone();
	expect([await spelling.misspelled(["xs"]), made.starts]).toEqual([["xs"], 3]);

	const other = madeUp();
	other.made.fails = "No.";
	expect([await other.spelling.misspelled(["xs"]), await other.spelling.misspelled(["xs"]), await other.spelling.meant("xs"), other.made.starts]).toEqual([null, null, [], 1]);
	expect(await openSpelling(FILE, null).misspelled(["xs"])).toBeNull();
});

test("a helper that can't be started says so and ends", async () => {
	let gone = 0;
	const { SystemRoot } = process.env;
	process.env.SystemRoot = join(import.meta.dirname, "nowhere");
	try {
		expect(await startHelper(FILE, () => void gone++).catch((error) => error.message)).toContain("doesn't answer");
	} finally {
		if (SystemRoot === undefined) delete process.env.SystemRoot;
		else process.env.SystemRoot = SystemRoot;
	}
	expect(gone).toBeGreaterThan(0);
});

/** Nothing is added here: that would be the user's own dictionary. */
test.skipIf(process.platform !== "win32")("Windows' own checker knows wrong from right", async () => {
	let ended = () => {};
	const end = new Promise<void>((done) => (ended = done));
	const helper = await startHelper(FILE, ended);
	try {
		expect(helper.languages.length).toBeGreaterThan(0);
		if (!helper.languages.includes("en-US")) return;
		expect(await helper.ask("wrong", "en-US", "make", "biger", "don’t", "hat", "tset")).toEqual(["biger", "tset"]);
		expect(await helper.ask("meant", "en-US", "biger")).toContain("bigger");
		// `rejects` would hold up the answer that it waits for.
		expect(await helper.ask("wrong", "xx-XX", "make").catch((error) => [error.message.slice(0, 26)])).toEqual(["Windows' spelling checker:"]);
		if (helper.languages.includes("ar-SA")) expect(await helper.ask("wrong", "ar-SA", "كتاب", "مدرصة")).toEqual(["مدرصة"]);
		expect(await helper.ask("wrong", "en-US", "make")).toEqual([]);
	} finally {
		helper.end();
		await end;
	}
}, 30_000);
