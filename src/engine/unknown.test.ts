import { afterEach, expect, test } from "bun:test";
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { end, kit, tool, until } from "./kit.test";

afterEach(end);

/** Puts such a line behind the first line of this kind, or at the end. Later Arbors write kinds that this one doesn't know. */
function putIn(data: string, id: string, behind: string | null) {
	const path = join(data, "sessions", id, "log.jsonl");
	const lines = readFileSync(path, "utf8").trimEnd().split("\n");
	const at = behind ? lines.findIndex((line) => JSON.parse(line).t === behind) : lines.length - 1;
	expect(at).toBeGreaterThan(-1);
	const next = JSON.parse(lines[at]).next;
	const line = { next: behind ? next : next + 1, t: "changed", id: behind ? next : next, at: 1, item: 1, by: "bypass", changes: [{ kind: "rules", name: "Your rules", before: "a", after: "b" }] };
	lines.splice(at + 1, 0, JSON.stringify(line));
	writeFileSync(path, `${lines.join("\n")}\n`);
}

for (const behind of ["answer", "result", null]) test(`a line of a kind that this Arbor doesn't know, behind ${behind ?? "all"}: the chat goes on as if it weren't there`, async () => {
	const act = tool("act");
	const one = await kit([{ calls: [{ name: "act", args: {} }] }, { text: "Did it." }], [act]);
	const id = await one.start("Go");
	await one.rests(id);
	const rows = await one.rows(id);
	await one.engine.close();
	putIn(one.data, id, behind);
	const it = await kit([{ text: "More." }, { text: "And more." }], [act], { data: one.data });
	expect(await it.rows(id)).toEqual(rows);
	expect((await it.backend.chatFile(id, "markdown")).text).toContain("Did it.");
	await it.backend.send(id, { text: "On", files: [] });
	await until(async () => (await it.rows(id)).at(-1) === "text: More.");
	await it.rests(id);
	expect(it.models.requests[0].messages.map(({ role }) => role)).toEqual(["user", "model", "results", "model", "user"]);
	await it.backend.restore(id, (await it.backend.open(id)).items.findLast(({ type }) => type === "message")!.id, { files: false, chat: true });
	expect((await it.rows(id)).slice(0, rows.length)).toEqual(rows);
	await it.backend.undoRestore(id);
	expect(await it.rows(id)).toContain("text: More.");
});

test("such a line at the end doesn't take a finished plan its button", async () => {
	const one = await kit([{ text: "The plan." }], []);
	const id = await one.start("Plan it", { mode: "plan" });
	await one.rests(id);
	await one.engine.close();
	putIn(one.data, id, null);
	const it = await kit([{ text: "Done." }], [], { data: one.data });
	expect(await it.backend.carryOut(id, { text: "", files: [] })).toBe(true);
	await it.rests(id);
});

for (const behind of ["result", null]) test(`a chat with such a line, behind ${behind ?? "all"}, is made shorter like any other`, async () => {
	const act = tool("act", { run: async () => ({ ok: true, text: "some text of a file ".repeat(400) }) });
	const one = await kit([...Array(8).fill({ calls: [{ name: "act", args: {} }] }), { text: "Did it." }], [act]);
	const id = await one.start("Go");
	await one.rests(id);
	await one.engine.close();
	putIn(one.data, id, behind);
	const it = await kit([{ text: "SUMMARY" }, { text: "More." }], [act], { data: one.data });
	await it.backend.compact(id);
	await until(async () => (await it.rows(id)).includes("compacted: SUMMARY"));
	await it.rests(id);
	await it.backend.send(id, { text: "On", files: [] });
	await until(async () => (await it.rows(id)).at(-1) === "text: More.");
	expect(JSON.stringify(it.models.requests[1].messages[0])).toContain("SUMMARY");
});
