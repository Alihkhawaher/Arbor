import { afterEach, expect, test } from "bun:test";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { Changed, Checkpoints, ModelRequest, Stayed } from "../api";
import { end, fails, type Kit, kit, sleep, tool, until } from "./kit.test";

afterEach(end);

const say = async (it: Kit, id: string, text: string) => {
	await it.backend.send(id, { text, files: [] });
	await it.rests(id);
};
/** The number of the message with these words. */
const at = async (it: Kit, id: string, text: string) => (await it.backend.open(id)).items.find((item) => item.type === "message" && item.text === text)!.id;
const answers = (count: number) => Array.from({ length: count }, (_, n) => ({ text: `a${n + 1}` }));
const words = ({ messages }: ModelRequest) => JSON.stringify(messages);
const BACK = { stayed: [], changed: [], mark: "" };
const file = (path: string, state: Changed["state"] = "changed"): Changed => ({ kind: "file", name: path, path, state, added: 1, removed: 1, kept: true });

test("what came after a restore leaves the chat when it is undone, and is there again when that is taken back", async () => {
	const it = await kit(answers(6));
	const id = await it.start("One");
	await it.rests(id);
	await say(it, id, "Two");
	const base = 'The chat is as it was before the message "Two"';
	await it.backend.restore(id, await at(it, id, "Two"), { files: false, chat: true });
	await say(it, id, "Three");
	await say(it, id, "Four");
	const [begin, two] = [["message: One", "text: a1"], ["message: Two", "text: a2"]];
	const since = [`note: ${base}`, "message: Three", "text: a3", "message: Four", "text: a4"];
	expect(await it.rows(id)).toEqual([...begin, ...since]);
	await it.backend.undoRestore(id);
	expect(await it.rows(id)).toEqual([...begin, ...two, `note: Undone: ${base}. The 2 messages after it left the chat`]);
	await it.backend.undoRestore(id);
	expect(await it.rows(id)).toEqual([...begin, ...since, `note: Again: ${base}`]);
	// The model has the same, also after a new start.
	await it.engine.close();
	const later = await kit(answers(3), [], { data: it.data });
	await say(later, id, "Five");
	expect(words(later.models.requests[0])).toContain("Four");
	expect(words(later.models.requests[0])).not.toContain("Two");
	await later.backend.undoRestore(id);
	await say(later, id, "Six");
	expect(words(later.models.requests[1])).toContain("Two");
	expect(words(later.models.requests[1])).not.toContain("Three");
	expect(await later.rows(id)).toEqual([...begin, ...two, `note: Undone: ${base}. The message after it left the chat`, "message: Six", "text: a2"]);
	// An item that left is no item of this chat, and one that stands is.
	await fails(later.backend.restore(id, 9_999, { files: false, chat: true }), "no such message");
});

test("two restores in a row: each can be undone right after it, and the undo goes to the last one", async () => {
	const it = await kit(answers(3));
	const id = await it.start("One");
	await it.rests(id);
	await say(it, id, "Two");
	await say(it, id, "Three");
	const has = async () => (await it.rows(id)).filter((row) => row.startsWith("message")).map((row) => row.slice(9));
	await it.backend.restore(id, await at(it, id, "Three"), { files: true, chat: true });
	await it.backend.undoRestore(id);
	expect(await has()).toEqual(["One", "Two", "Three"]);
	await it.backend.undoRestore(id);
	expect(await has()).toEqual(["One", "Two"]);
	await it.backend.restore(id, await at(it, id, "Two"), { files: true, chat: true });
	expect(await has()).toEqual(["One"]);
	await it.backend.undoRestore(id);
	expect(await has()).toEqual(["One", "Two"]);
	await it.backend.undoRestore(id);
	expect(await has()).toEqual(["One"]);
});

test("a chat that was never taken back has nothing to undo", async () => {
	const it = await kit(answers(1));
	const id = await it.start("One");
	await it.rests(id);
	await fails(it.backend.undoRestore(id), "nothing to take back");
	await fails(it.backend.rewind(id, null), "nothing to take back");
	await fails(it.backend.rewind(id, 77), "no such message");
});

test("a message from before the chat was made shorter: all of it is sent word for word again, and the summary comes back with the undo", async () => {
	const it = await kit([...answers(3), { text: "THE SUMMARY" }, ...answers(3)]);
	const id = await it.start("One");
	await it.rests(id);
	await say(it, id, `Two ${"long ".repeat(9_000)}`);
	await say(it, id, "Three");
	const second = (await it.backend.open(id)).items.filter(({ type }) => type === "message")[1].id;
	await it.backend.compact(id);
	await it.rests(id);
	const isShort = (await it.backend.open(id)).items.some(({ type }) => type === "compacted");
	await it.backend.restore(id, second, { files: false, chat: true });
	await say(it, id, "Else");
	const sent = words(it.models.requests.at(-1)!);
	expect(sent).toContain("One");
	expect(sent).toContain("a1");
	expect(sent).not.toContain("THE SUMMARY");
	await it.backend.undoRestore(id);
	expect((await it.backend.open(id)).items.some(({ type }) => type === "compacted")).toBe(isShort);
	expect(isShort).toBe(true);
});

test("a look tells what goes back, what stays and what no copy takes back, and changes nothing", async () => {
	const stayed: Stayed[] = [{ path: "big.bin", why: "noCopy" }];
	const ask: (number | null)[] = [];
	const run = (command: string) => ({ calls: [{ name: "shell", args: { command } }] });
	const shell = tool("shell", { kind: "command", check: ({ command }) => ({ title: String(command), detail: String(command), detailKind: "command", inPlan: true, changes: String(command).startsWith("ls") ? [] : undefined,
		...(String(command).includes("push") && { to: ["example.com"] }) }) });
	const it = await kit([{ text: "a" }, run("ls -la"), run("git push origin main"), run("npm install hats"), run("node build.js"), run("node test.js"), { text: "b" }, { text: "c" }], [shell], {
		checkpoints: { look: async (_, item) => (ask.push(item), { stayed, changed: [file("a.ts"), file("b.ts", "gone")] }) },
	});
	const id = await it.start("One", { asking: "bypass" });
	await it.rests(id);
	await say(it, id, "Two");
	const [two, rows] = [await at(it, id, "Two"), await it.rows(id)];
	const seen = await it.backend.rewind(id, two);
	expect(seen).toEqual({
		back: [file("a.ts"), file("b.ts", "gone")], stays: stayed, why: "",
		beyond: ["Sent data to example.com", "Ran “git push origin main”", "Ran “npm install hats”", "Ran 2 other commands: only what changed in the session's folder can go back"],
	});
	expect([await it.rows(id), it.copies.filter((one) => !one.startsWith("make"))]).toEqual([rows, []]);
	// From before the first message there is the same and no more.
	expect((await it.backend.rewind(id, await at(it, id, "One"))).beyond).toEqual(seen.beyond);
	await it.backend.restore(id, two, { files: true, chat: true }, seen);
	// The way forth: nothing came since.
	expect(await it.backend.rewind(id, null)).toMatchObject({ beyond: [], why: "" });
	await say(it, id, "Three");
	expect((await it.backend.rewind(id, null)).beyond).toEqual([]);
	expect(ask).toEqual([two, await at(it, id, "One"), two, null, null]);
});

test("without a copy a look says why no file can go back, and the chat still can", async () => {
	let look: Checkpoints["look"] = async () => null;
	const it = await kit(answers(2), [], { checkpoints: { look: (...given) => look(...given) } });
	const id = await it.start("One");
	await it.rests(id);
	expect(await it.backend.rewind(id, 1)).toEqual({ back: [], stays: [], beyond: [], why: "There is no copy of the files from before this message." });
	look = () => Promise.reject(new Error("Git is missing."));
	expect((await it.backend.rewind(id, 1)).why).toBe("Git is missing.");
	await it.backend.restore(id, 1, { files: false, chat: true });
	expect((await it.backend.rewind(id, null)).why).toContain("Only the chat went back");
});

test("when more files would stay than the user saw, nothing is done", async () => {
	let stayed: Stayed[] = [{ path: "a.ts", why: "changed" }];
	const it = await kit(answers(2), [], { checkpoints: { look: async () => ({ stayed, changed: [] }) } });
	const id = await it.start("One");
	await it.rests(id);
	const [seen, rows] = [await it.backend.rewind(id, 1), await it.rows(id)];
	stayed = [...stayed, { path: "b.ts", why: "changed" }];
	await fails(it.backend.restore(id, 1, { files: true, chat: true }, seen), "more files would stay as they are now: b.ts. Look again.");
	expect([await it.rows(id), it.copies]).toEqual([rows, ["make 1"]]);
	// Fewer are no reason, and for the chat alone it doesn't matter.
	stayed = [];
	await it.backend.restore(id, 1, { files: true, chat: true }, seen);
	expect(it.copies).toEqual(["make 1", "restore 1"]);
});

test("when the files can't all go back, those that did are put forth again, and the chat stays", async () => {
	const undone: (number | undefined)[] = [];
	let isStuck = false;
	const it = await kit(answers(2), [], { checkpoints: {
		restore: () => Promise.reject(new Error("a.ts is open in another program.")),
		undo: async (_, since) => {
			undone.push(since);
			if (isStuck) throw new Error("b.ts is open, too.");
			return BACK;
		},
	} });
	const id = await it.start("One");
	await it.rests(id);
	const [rows, before] = [await it.rows(id), Date.now()];
	await fails(it.backend.restore(id, 1, { files: true, chat: true }), "a.ts is open in another program.");
	expect(undone).toHaveLength(1);
	expect(undone[0]! >= before).toBe(true);
	expect(existsSync(join(it.data, "rewinds", `${id}.json`))).toBe(false);
	isStuck = true;
	await fails(it.backend.restore(id, 1, { files: true, chat: true }), "can't be as they were yet: b.ts is open, too.");
	// The next start tries it again.
	expect(existsSync(join(it.data, "rewinds", `${id}.json`))).toBe(true);
	expect(await it.rows(id)).toEqual(rows);
	await it.engine.close();
	const later = await kit(answers(1), [], { data: it.data, checkpoints: { undo: async (_, since) => (undone.push(since), BACK) } });
	await until(async () => (await later.rows(id)).at(-1)?.startsWith("note: Arbor ended while it took this session back"));
	expect(undone).toHaveLength(3);
	expect(undone[2]).toBe(undone[1]);
	expect(existsSync(join(it.data, "rewinds", `${id}.json`))).toBe(false);
});

test("what a crash left half done is put back at the next start, the rules too, but not what was through", async () => {
	const first = await kit(answers(2));
	const [half, through] = [await first.start("One"), await first.start("Two")];
	for (const id of [half, through]) await first.rests(id);
	await first.backend.restore(through, 1, { files: true, chat: true });
	await first.backend.set("rules.own", "Then.");
	await first.engine.close();
	const folder = join(first.data, "rewinds");
	mkdirSync(folder, { recursive: true });
	writeFileSync(join(folder, `${half}.json`), JSON.stringify({ since: 5, rules: ["Then.", "Now."] }));
	writeFileSync(join(folder, `${through}.json`), JSON.stringify({ since: 5 }));
	writeFileSync(join(folder, "gone.json"), "{}");
	const undone: string[] = [];
	const later = await kit(answers(2), [], { data: first.data, checkpoints: { undo: async ({ id }, since) => (undone.push(`${id} ${since}`), BACK) } });
	await until(() => ["gone", half, through].every((name) => !existsSync(join(folder, `${name}.json`))));
	expect(undone).toEqual([`${half} 5`]);
	expect((await later.backend.settings()).values["rules.own"]).toBe("Now.");
	await until(async () => (await later.rows(half)).length === 3);
	expect((await later.rows(half)).at(-1)).toContain("the chat and the files are as they were before");
	expect(await later.rows(through)).toEqual(['note: The chat and the files are as they were before the message "Two"']);
	await say(later, half, "On");
	expect((await later.rows(half)).at(-1)).toBe("text: a1");
});

test("another program that is just taking a session back is left alone", async () => {
	let go = () => {};
	const wait = new Promise<void>((done) => (go = done));
	const one = await kit(answers(1), [], { checkpoints: { restore: async () => (await wait, BACK) } });
	const id = await one.start("One");
	await one.rests(id);
	const done = one.backend.restore(id, 1, { files: true, chat: true });
	await until(() => existsSync(join(one.data, "rewinds", `${id}.json`)));
	const two = await kit([], [], { data: one.data });
	await sleep(30);
	expect(two.copies).toEqual([]);
	go();
	await done;
	expect(await one.rows(id)).toEqual(['note: The chat and the files are as they were before the message "One"']);
});

test("the files of messages that came after a restore go with its undo, and what stays is named", async () => {
	const it = await kit(answers(4), [], { checkpoints: { undo: async () => ({ ...BACK, stayed: [{ path: "a.ts", why: "changed" }] }) } });
	const id = await it.start("One");
	await it.rests(id);
	await it.backend.restore(id, 1, { files: true, chat: true });
	await say(it, id, "Two");
	expect(await it.backend.undoRestore(id)).toEqual(["a.ts"]);
	expect((await it.rows(id)).at(-1)).toBe('note: Undone: The chat and the files are as they were before the message "One". The message after it left the chat. Left as it is, since something else changed it: a.ts');
	expect((await it.info(id)).usage).toBeNull();
});

test("messages that wait go on waiting, and a session that works is left alone", async () => {
	let go = () => {};
	const wait = new Promise<void>((done) => (go = done));
	const it = await kit([{ text: "a1" }, { text: "a2", wait }]);
	const id = await it.start("One");
	await it.rests(id);
	await it.backend.send(id, { text: "Two", files: [] });
	await until(async () => (await it.info(id)).state === "working");
	await fails(it.backend.restore(id, 1, { files: false, chat: true }), "working");
	await fails(it.backend.rewind(id, 1), "working");
	go();
	await it.rests(id);
	const folder = join(it.data, "sessions", id, "log.jsonl");
	const before = readFileSync(folder, "utf8");
	await it.backend.restore(id, await at(it, id, "Two"), { files: false, chat: true });
	// The chat's file only grows.
	expect(readFileSync(folder, "utf8").startsWith(before)).toBe(true);
});

test("the report of a sub session that the chat knows nothing of any more comes only when that part is there again", async () => {
	let go = () => {};
	const wait = new Promise<void>((done) => (go = done));
	let main = "";
	const its = [{ text: "a1" }, { calls: [{ name: "start_session", args: { message: "Count the hats", title: "Hats" } }] }, { text: "It counts." }, { text: "Good." }];
	const it = await kit(Array(5).fill(({ session }: ModelRequest) => (session === main || !main ? its.shift()! : { text: "Forty hats.", wait })));
	const id = (main = await it.start("One", { asking: "bypass" }));
	await it.rests(id);
	await it.backend.send(id, { text: "Two", files: [] });
	await until(async () => (await it.info(id)).state === "waitsForOthers");
	const seen = await it.backend.rewind(id, await at(it, id, "Two"));
	expect(seen.beyond).toEqual(["Started the session “Hats”, which goes on with its work"]);
	await it.backend.restore(id, await at(it, id, "Two"), { files: false, chat: true });
	const rows = await it.rows(id);
	go();
	const hats = (await it.backend.sessions()).find(({ title }) => title === "Hats")!.id;
	await it.rests(hats);
	await sleep(30);
	expect(await it.rows(id)).toEqual(rows);
	await it.backend.undoRestore(id);
	await until(async () => (await it.rows(id)).some((row) => row.includes("Forty hats.")));
	await it.rests(id);
});
