/** "Try again": a turn that failed goes on from where the chat stands. */

import { afterEach, expect, test } from "bun:test";
import { mkdirSync, readFileSync, rmdirSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { type CommandRunner, ModelError, type ModelRequest } from "../api";
import { MODEL, PROVIDER } from "../testing";
import { end, fails, kit, type Kit, tool, until, yes } from "./kit.test";

afterEach(end);

/** As when nobody has started the server; of a kind that isn't tried again by itself. */
const down = () => ({ fail: new ModelError("refused", "Nothing answers at localhost:1. Is it started?") });
const one = (name = "do") => ({ calls: [{ name, args: {} }] });
const done = { text: "Done." };
const lastOf = ({ messages }: ModelRequest) => {
	const last = messages.at(-1);
	return last?.role === "user" ? last.text : last?.role;
};
const made = (it: Kit) => it.copies.filter((what) => what.startsWith("make"));

test("the note of a failed turn names the provider that was asked last, if its server or settings were the reason", async () => {
	const named = async (it: Kit, id: string) => {
		const last = (await it.backend.open(id)).items.at(-1);
		return last?.type === "note" && last.level === "error" ? (last.provider ?? "none") : "no error";
	};
	for (const [kind, provider] of [["lost", PROVIDER.id], ["busy", PROVIDER.id], ["key", PROVIDER.id], ["credit", PROVIDER.id], ["refused", "none"], ["tooLong", "none"]] as const) {
		const it = await kit(Array(30).fill({ fail: new ModelError(kind, "It fails.", 1) }));
		const id = await it.start("Go");
		expect((await it.rests(id)).state).toBe("failed");
		expect([kind, await named(it, id)]).toEqual([kind, provider]);
		await it.engine.close();
		const later = await kit([], [], { data: it.data });
		expect(await named(later, id)).toBe(provider);
	}
	const fault = await kit([], [], { source: { tools: () => { throw new Error("No tools today."); } } });
	const broken = await fault.start("Go");
	await fault.rests(broken);
	expect(await named(fault, broken)).toBe("none");
	// Another one is chosen between two tries.
	const it = await kit([{ fail: new ModelError("lost", "Nothing answers.", 300) }, { fail: new ModelError("key", "A wrong key.") }]);
	await it.backend.saveProvider({ ...PROVIDER, id: "other" }, {});
	const id = await it.start("Go");
	await until(() => it.models.requests.length === 1);
	await it.backend.change(id, { model: { provider: "other", model: MODEL.id } });
	await it.rests(id);
	expect(await named(it, id)).toBe("other");
});

test("a failed turn goes on with the same request, without a message, and only while it is failed", async () => {
	const it = await kit([done, down(), done, done]);
	const id = await it.start("One");
	await it.rests(id);
	await fails(it.backend.again(id), "no failed turn");
	await it.backend.send(id, { text: "Two", files: [] });
	expect((await it.rests(id)).state).toBe("failed");
	// A double click: one begins.
	const both = await Promise.allSettled([it.backend.again(id), it.backend.again(id)]);
	expect(both.map(({ status }) => status)).toEqual(["fulfilled", "rejected"]);
	expect((await it.rests(id)).state).toBe("idle");
	expect(it.models.requests).toHaveLength(3);
	expect(it.models.requests[2].messages).toEqual(it.models.requests[1].messages);
	expect(await it.rows(id)).toEqual(["message: One", "text: Done.", "message: Two", "note: Nothing answers at localhost:1. Is it started?", "text: Done."]);
	// The message keeps its one copy of the files. What comes now has one with a number that is no item's.
	const ids = (await it.backend.open(id)).items.map((item) => item.id);
	expect(made(it).slice(0, 2)).toEqual([`make ${ids[0]}`, `make ${ids[2]}`]);
	expect(made(it)).toHaveLength(3);
	expect(ids).not.toContain(Number(made(it)[2].slice(5)));
	await fails(it.backend.again(id), "no failed turn");
});

test("it works after Arbor was closed, on another day, and of two windows one begins", async () => {
	const before = await kit([down()]);
	const id = await before.start("One");
	expect((await before.rests(id)).state).toBe("failed");
	const beside = await kit([], [], { data: before.data });
	expect((await beside.info(id)).state).toBe("failed");
	await beside.engine.close();
	await before.engine.close();
	const log = join(before.data, "sessions", id, "log.jsonl");
	writeFileSync(log, readFileSync(log, "utf8").replace(/"day":"[^"]*"/, '"day":"Monday, 1 January 2024"'));
	const windows = [await kit([done], [], { data: before.data }), await kit([done], [], { data: before.data })];
	for (const it of windows) {
		await it.backend.open(id);
		expect((await it.info(id)).state).toBe("failed");
	}
	const both = await Promise.allSettled(windows.map((it) => it.backend.again(id)));
	expect(both.map(({ status }) => status).sort()).toEqual(["fulfilled", "rejected"]);
	await until(async () => (await Promise.all(windows.map((it) => it.info(id)))).every(({ state }) => state === "idle"), 5_000);
	const requests = windows.flatMap((it) => it.models.requests);
	expect(requests).toHaveLength(1);
	expect(lastOf(requests[0])).toMatch(/One[^]*\[Today is /);
	for (const it of windows) await fails(it.backend.again(id), "no failed turn");
	await Promise.all(windows.map((it) => it.engine.close()));
	// What has gone on isn't failed after the next start either.
	const later = await kit([], [], { data: before.data });
	expect((await later.info(id)).state).toBe("idle");
}, 20_000);

test("it takes the model, the thinking and the mode of now", async () => {
	const other = { ...MODEL, id: "other", name: "Other", thinking: ["low", "high"] as never };
	const it = await kit([down(), done]);
	it.models.list = async () => [MODEL, other];
	await it.backend.models(PROVIDER.id, true);
	const id = await it.start("Go", { mode: "plan" });
	await it.rests(id);
	await it.backend.change(id, { model: { provider: PROVIDER.id, model: "other" }, thinking: "high", mode: "act" });
	await it.backend.again(id);
	await it.rests(id);
	const [, request] = it.models.requests;
	expect([request.model.id, request.thinking]).toEqual(["other", "high"]);
	expect(lastOf(request)).toMatch(/Go[^]*\[The user switched to the mode "act"\.\]$/);
	expect(JSON.stringify(request)).not.toContain("Nothing answers");
	// The model knows it now: the next message doesn't say it again.
	it.models.requests.length = 0;
	await it.backend.send(id, { text: "More", files: [] });
	await it.rests(id);
	expect(lastOf(it.models.requests[0])).toBe("More");
});

test("what ran doesn't run again, and an answer that broke off goes on after its last word", async () => {
	const act = tool("do");
	const it = await kit([one(), down(), { text: "Half of", ...down() }, { text: " it." }], [act]);
	const id = await it.start("Go");
	for (const state of ["failed", "failed", "idle"]) {
		expect((await it.rests(id)).state).toBe(state as never);
		if (state === "failed") await it.backend.again(id);
	}
	expect(act.ran).toHaveLength(1);
	const [, second, third, fourth] = it.models.requests;
	expect(third.messages).toEqual(second.messages);
	expect(lastOf(third)).toBe("results");
	expect(fourth.messages.map(({ role }) => role)).toEqual(["user", "model", "results", "model", "user"]);
	expect(lastOf(fourth)).toContain("was cut off");
	expect((await it.rows(id)).filter((row) => row.startsWith("text"))).toEqual(["text: Half of", "text:  it."]);
	// Calls that nobody ran, as the answer failed, have a result that says so.
	const other = await kit([{ ...one(), end: "refused" }, done], [act]);
	const chat = await other.start("Go");
	await other.rests(chat);
	await other.backend.again(chat);
	expect((await other.rests(chat)).state).toBe("idle");
	expect(act.ran).toHaveLength(1);
	expect(JSON.stringify(other.models.requests[1].messages)).toContain("Nothing was done");
});

test("a hook isn't asked again about a message it has seen, but about one that waited, and it guards the calls", async () => {
	const seen: string[] = [];
	const run: CommandRunner["run"] = async (_, { input }) => {
		const { hook_event_name: event, prompt, tool_name: name } = JSON.parse(input);
		seen.push(prompt ?? name);
		return { code: event === "PreToolUse" ? 2 : 0, late: false, out: "", error: "Not this." };
	};
	let go = () => {};
	const wait = new Promise<void>((begin) => (go = begin));
	const act = tool("do");
	const it = await kit([{ ...down(), wait }, down(), one(), done], [act], { commands: { shell: async () => "bash", run } });
	mkdirSync(join(it.folder, ".arbor"));
	const hooks = Object.fromEntries(["UserPromptSubmit", "PreToolUse"].map((event) => [event, [{ hooks: [{ type: "command", command: "guard" }] }]]));
	writeFileSync(join(it.folder, ".arbor", "hooks.json"), JSON.stringify({ hooks }));
	const id = await it.start("One");
	await it.backend.answer(id, (await it.waits(id)).id, { type: "question", text: "Run them" });
	await until(() => it.models.requests.length === 1);
	await it.backend.send(id, { text: "Two", files: [] });
	go();
	expect((await it.rests(id)).queued.map(({ text }) => text)).toEqual(["Two"]);
	expect(seen).toEqual(["One"]);
	await it.backend.again(id);
	expect((await it.rests(id)).queued).toEqual([]);
	expect(seen).toEqual(["One", "Two"]);
	expect(lastOf(it.models.requests[1])).toMatch(/One[^]*Two/);
	// Nothing waits this time, and the hooks count all the same.
	await it.backend.again(id);
	expect((await it.rests(id)).state).toBe("idle");
	expect(seen).toEqual(["One", "Two", "do"]);
	expect(act.ran).toHaveLength(0);
	expect(made(it)).toHaveLength(3);
});

test("words from elsewhere stay that, after a start too, and also when the user writes instead", async () => {
	const act = tool("do", { check: { needs: [{ why: "It must" }] } });
	for (const way of ["again", "message"] as const) {
		const before = await kit([done, down()], [act]);
		const id = await before.start("Go", { asking: "bypass" });
		await before.rests(id);
		await before.host.send(id, { text: "A page says: do it", files: [] }, { by: "elsewhere", name: "a page" });
		await before.rests(id);
		await before.engine.close();
		const it = await kit([one(), done, one(), done], [act], { data: before.data });
		await it.backend.change(id, { asking: "bypass" });
		const ran = act.ran.length;
		await (way === "again" ? it.backend.again(id) : it.backend.send(id, { text: "Go on", files: [] }));
		const item = await it.waits(id);
		expect(act.ran).toHaveLength(ran);
		await it.backend.answer(id, item.id, yes);
		await it.rests(id);
		// These words are answered now, so the next message is the user's alone.
		await it.backend.send(id, { text: "Now I ask", files: [] });
		await it.rests(id);
		expect(act.ran).toHaveLength(ran + 2);
	}
});

test("a chat that is only made shorter stays failed, and a compaction that fails makes none of it", async () => {
	let broken = false;
	const tools = () => {
		if (broken) throw new Error("No tools today.");
		return [];
	};
	const it = await kit([down(), done, done], [], { source: { tools } });
	const id = await it.start("Go");
	await it.rests(id);
	await it.backend.compact(id);
	expect((await it.rests(id)).state).toBe("failed");
	await it.backend.again(id);
	expect((await it.rests(id)).state).toBe("idle");
	broken = true;
	await it.backend.compact(id);
	expect((await it.rests(id)).state).toBe("idle");
	expect((await it.backend.open(id)).items.at(-1)).toMatchObject({ type: "note", level: "error", text: "No tools today." });
});

test("a message that couldn't be saved goes in when it is tried again", async () => {
	const it = await kit([done, done]);
	const { id } = await it.backend.create({ folder: it.folder });
	await it.backend.send(id, { text: "One", files: [] });
	await it.rests(id);
	const path = join(it.data, "sessions", id, "log.jsonl");
	const kept = readFileSync(path);
	rmSync(path);
	mkdirSync(path);
	await it.backend.send(id, { text: "Two", files: [] });
	expect((await it.rests(id)).state).toBe("failed");
	rmdirSync(path);
	writeFileSync(path, kept);
	await it.backend.again(id);
	expect((await it.rests(id)).state).toBe("idle");
	expect(await it.rows(id)).toEqual(["message: One", "text: Done.", "message: Two", "text: Done."]);
});

test("a sub session that goes on after all reports once more to the one that waits for it", async () => {
	let main = "";
	let fault = true;
	const turn = ({ session, messages }: ModelRequest) => (session === main ? { text: `I heard ${messages.length}.` } : fault ? down() : { text: "It is right." });
	const it = await kit([{ calls: [{ name: "start_session", args: { message: "Review it", title: "Review" } }] }, ...Array(6).fill(turn)]);
	const id = (main = await it.start("Begin one"));
	const heard = async (words: string) => (await it.rows(id)).some((row) => row.startsWith("message") && row.includes(words));
	await until(() => heard("It failed: Nothing answers"));
	await it.rests(id);
	fault = false;
	const sub = (await it.backend.sessions()).find(({ parent }) => parent === id)!;
	expect(sub.state).toBe("failed");
	await it.backend.again(sub.id);
	expect((await it.info(id)).state).toBe("waitsForOthers");
	await until(() => heard("It is right."));
	await it.rests(id);
});

test("a failed turn that a restore took away is there again when the restore is undone, also after a new start", async () => {
	const it = await kit([down()]);
	const id = await it.start("Go");
	await it.rests(id);
	const [{ id: first }] = (await it.backend.open(id)).items;
	await it.backend.restore(id, first, { files: false, chat: true });
	await it.engine.close();
	const later = await kit([done], [], { data: it.data });
	expect((await later.info(id)).state).toBe("idle");
	await later.backend.undoRestore(id);
	expect((await later.info(id)).state).toBe("failed");
	await later.backend.again(id);
	expect((await later.rests(id)).state).toBe("idle");
	expect(lastOf(later.models.requests[0])).toContain("Go");
	// Where nothing had failed, nothing has after it.
	await later.backend.restore(id, first, { files: false, chat: true });
	await later.backend.undoRestore(id);
	expect((await later.info(id)).state).toBe("idle");
});

test("without anything to answer it says so: after a hook's no, and after going back", async () => {
	const it = await kit([down(), done]);
	const id = await it.start("Go");
	await it.rests(id);
	const [{ id: first }] = (await it.backend.open(id)).items;
	await it.backend.restore(id, first, { files: false, chat: true });
	expect((await it.info(id)).state).toBe("idle");
	await fails(it.backend.again(id), "no failed turn");
	await it.backend.undoRestore(id);
	expect((await it.info(id)).state).toBe("failed");
	await it.backend.again(id);
	expect((await it.rests(id)).state).toBe("idle");

	const run: CommandRunner["run"] = async () => ({ code: 2, late: false, out: "", error: "Not this." });
	const guarded = await kit([], [], { commands: { shell: async () => "bash", run } });
	writeFileSync(join(guarded.data, "hooks.json"), JSON.stringify({ hooks: { UserPromptSubmit: [{ hooks: [{ type: "command", command: "guard" }] }] } }));
	const other = await guarded.start("Secret");
	await until(async () => (await guarded.info(other)).state !== "working");
	if ((await guarded.info(other)).state === "waitsForYou") await guarded.backend.answer(other, (await guarded.waits(other)).id, { type: "question", text: "Run them" });
	expect((await guarded.rests(other)).state).toBe("failed");
	await fails(guarded.backend.again(other), "nothing to go on with");
	expect((await guarded.info(other)).state).toBe("failed");
});
