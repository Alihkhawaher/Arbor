import { afterEach, expect, test } from "bun:test";
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { type ModelRequest, OWN } from "../api";
import { end, fails, forever, kit, type Kit, tool, until } from "./kit.test";

afterEach(end);

const never = new Promise<void>(() => {});
const queue = (it: Kit, id: string, ...texts: string[]) => Promise.all(texts.map((text) => it.backend.send(id, { text, files: [] })));
const roles = ({ messages }: ModelRequest) => messages.map(({ role }) => role);
const last = ({ messages }: ModelRequest) => {
	const one = messages.at(-1)!;
	return one.role === "user" ? one.text : "";
};

test("Send now breaks the answer off, keeps what was written, and all that waits goes in, in its order, in the same turn", async () => {
	const it = await kit([{ text: "I begin with", wait: never }, { text: "Done." }]);
	const id = await it.start("Go");
	await until(async () => (await it.rows(id)).includes("text: I begin with"));
	await queue(it, id, "Not that", "But this");
	expect((await it.info(id)).queued).toHaveLength(2);
	await it.backend.sendNow(id);
	expect(await it.rests(id)).toMatchObject({ state: "idle", queued: [] });
	expect(await it.rows(id)).toEqual(["message: Go", "text: I begin with", "message: Not that", "message: But this", "text: Done."]);
	const [, second] = it.models.requests;
	expect(roles(second)).toEqual(["user", "model", "user"]);
	expect(last(second)).toMatch(/Not that[^]*But this/);
	// It was one turn.
	expect(it.ended).toHaveLength(1);
});

test("a call that runs is stopped for it, and has its result before the messages", async () => {
	const it = await kit([{ calls: [{ name: "slow", args: {} }, { name: "slow", args: {} }] }, { text: "Fine." }], [tool("slow", { run: (_, context) => forever(context) })]);
	const id = await it.start("Go");
	await until(async () => (await it.tools(id)).some(({ state }) => state === "running"));
	await queue(it, id, "Stop that");
	await it.backend.sendNow(id);
	await it.rests(id);
	expect((await it.tools(id)).map(({ state }) => state)).toEqual(["stopped", "stopped"]);
	expect(roles(it.models.requests[1])).toEqual(["user", "model", "results", "user"]);
	expect((await it.rows(id)).at(-1)).toBe("text: Fine.");
});

test("a question that waits for the user ends unanswered, and nothing of its call is done", async () => {
	const risky = tool("risky", { kind: "command", check: { needs: [{ why: "It is risky" }] } });
	const it = await kit([{ calls: [{ name: "risky", args: {} }] }, { text: "Then not." }], [risky]);
	const id = await it.start("Go");
	await it.waits(id);
	await queue(it, id, "Do something else");
	await it.backend.sendNow(id);
	await it.rests(id);
	expect([risky.ran, (await it.tools(id))[0].state]).toEqual([[], "stopped"]);
});

test("a stop right after it stays a stop", async () => {
	const it = await kit([{ text: "Begun", wait: never }, { text: "Never read" }]);
	const id = await it.start("Go");
	await until(async () => (await it.rows(id)).includes("text: Begun"));
	await queue(it, id, "More");
	const sent = it.backend.sendNow(id);
	const stopped = it.backend.stop(id);
	await Promise.all([sent, stopped]);
	await it.rests(id);
	const rows = await it.rows(id);
	expect(rows.at(-1)).toBe("note: Stopped.");
	expect(rows.filter((row) => row === "message: More")).toHaveLength(1);
	expect(it.models.requests).toHaveLength(1);
});

test("with nothing that waits it does nothing, and at rest what waits begins a turn", async () => {
	let go = () => {};
	const wait = new Promise<void>((done) => (go = done));
	const it = await kit([{ text: "a", wait }, { text: "b" }]);
	const id = await it.start("Go");
	await until(async () => (await it.rows(id)).includes("text: a"));
	await it.backend.sendNow(id);
	go();
	await it.rests(id);
	expect(await it.rows(id)).toEqual(["message: Go", "text: a"]);
	await it.backend.sendNow(id);
	expect(it.models.requests).toHaveLength(1);
	await fails(it.backend.sendNow("nobody"), "");
});

test("several pictures go with one message, in their order", async () => {
	const it = await kit([{ text: "Seen." }]);
	const files = ["a.png", "b.jpg", "c.webp"].map((name) => join(it.folder, name));
	for (const file of files) writeFileSync(file, file);
	const id = await it.start();
	await it.backend.send(id, { text: "Compare", files });
	await it.rests(id);
	const [message] = it.models.requests[0].messages;
	expect(message.role === "user" && message.files.map((file) => file.slice(file.lastIndexOf(".")))).toEqual([".png", ".jpg", ".webp"]);
	expect((await it.backend.open(id)).items[0]).toMatchObject({ files });
});

test("what is only shown to the user goes to no model, and stays with its caption and address", async () => {
	const show = { caption: "The page", url: "http://localhost/" };
	const it = await kit([{ calls: [{ name: "show", args: {} }] }, { text: "ok" }], [tool("show", { run: async () => ({ ok: true, text: "Shown.", files: [picture], show }) })]);
	const picture = join(it.folder, "page.png");
	writeFileSync(picture, "a picture");
	const id = await it.start("Show it");
	await it.rests(id);
	const [row] = await it.tools(id);
	expect(row).toMatchObject({ show, state: "done" });
	expect(row.files).toHaveLength(1);
	expect(it.models.requests[1].messages.flatMap((one) => (one.role === "results" ? one.results : []))).toMatchObject([{ text: "Shown.", files: [] }]);
});

test("how much stays after a cut: the session's own, else the settings', else by how fast the server reads", async () => {
	const usage = (readSpeed: number, cached = 0) => ({ prompt: 10_000, cached, readSpeed });
	const speeds = [usage(90_000), usage(3_000), usage(50, 9_900), usage(300)];
	const it = await kit(speeds.map((usage) => ({ text: "ok", usage })), [], { context: 1_000_000 });
	const id = await it.start();
	const now = async () => (await it.rests(id), it.backend.context(id));
	const next = async (text: string) => (await it.backend.send(id, { text, files: [] }), now());
	/** What it read in half a minute over so many requests. */
	const read = (count: number) => {
		const all = speeds.slice(0, count).map(({ prompt, cached, readSpeed }) => ({ tokens: prompt - cached, speed: readSpeed }));
		return (all.reduce((sum, { tokens }) => sum + tokens, 0) / all.reduce((sum, { tokens, speed }) => sum + tokens / speed, 0)) * 30;
	};
	// Nobody knows how fast it is; then it is so fast that a quarter of the room is the most.
	expect((await now()).stays).toBe(30_000);
	const { stays, mostStays, compactAt } = await next("1");
	expect(Math.abs(stays * 2 - mostStays)).toBeLessThan(2);
	expect(mostStays).toBeLessThan(compactAt / 2);
	// Slower, with a short one that hardly counts; then so slow that the least stays.
	expect(Math.abs((await next("2")).stays - read(2))).toBeLessThan(2);
	expect(Math.abs((await next("3")).stays - read(3))).toBeLessThan(2);
	expect((await next("4")).stays).toBe(30_000);
	await it.backend.set(OWN.stays, 80_000);
	expect((await now()).stays).toBe(80_000);
	await it.backend.change(id, { stays: 5_000 });
	expect([(await now()).stays, (await it.info(id)).stays]).toEqual([5_000, 5_000]);
	await it.backend.change(id, { stays: 900_000 });
	expect((await now()).stays).toBe((await now()).mostStays);
	await fails(it.backend.change(id, { stays: -1 }), "a number of tokens");
	await it.backend.change(id, { stays: null });
	expect((await now()).stays).toBe(80_000);
});
