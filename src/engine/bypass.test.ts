import { afterEach, expect, test } from "bun:test";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { Need } from "../api";
import { madeUpSecrets } from "../testing";
import { end, kit, type Kit, sleep, tool, until, yes } from "./kit.test";

afterEach(end);

const fileOf = (it: Kit) => join(it.data, "bypass.json");
const listOf = (it: Kit): Record<string, string> => (existsSync(fileOf(it)) ? JSON.parse(readFileSync(fileOf(it), "utf8")) : {});
const isKept = (it: Kit, id: string) => until(() => listOf(it)[id]);
const askingOf = async (it: Kit, id: string) => (await it.info(id)).asking;
/** The same Arbor started again, with the vault it had. */
const vault = () => ({ secrets: madeUpSecrets(new Map()) });
const again = async (it: Kit, more: Parameters<typeof kit>[2], ...rest: [Parameters<typeof kit>[0]?, Parameters<typeof kit>[1]?]) => {
	await it.engine.close();
	const next = await kit(rest[0] ?? [], rest[1] ?? [], { ...more, data: it.data });
	await sleep(20);
	return next;
};

test("a session that the user put into Bypass is in it after a restart, until they take it back", async () => {
	const ask: Need = { why: "It changes a file" };
	const act = tool("do", { check: { needs: [ask] }, kind: "edit" });
	const same = vault();
	const one = await kit([], [], same);
	const made = await one.start(undefined, { asking: "bypass" });
	const later = await one.start();
	const other = await one.start();
	await one.backend.change(later, { asking: "bypass" });
	const child = (await one.backend.create({ parent: made })).id;
	const two = await again(one, same, [{ calls: [{ name: "do", args: {} }] }, { text: "Done." }], [act]);
	expect(await Promise.all([made, later, other, child].map((id) => askingOf(two, id)))).toEqual(["bypass", "bypass", "auto", "auto"]);
	await two.backend.send(later, { text: "Go", files: [] });
	await two.rests(later);
	expect(act.ran).toHaveLength(1);
	await two.backend.change(made, { asking: "auto" });
	expect(Object.keys(listOf(two))).toEqual([later]);
	await two.backend.change(later, { asking: "secure" });
	expect(listOf(two)).toEqual({});
	const three = await again(two, same);
	expect(await Promise.all([made, later].map((id) => askingOf(three, id)))).toEqual(["auto", "secure"]);
});

test("a forged list, one of another session and one from before give nobody Bypass, and no error", async () => {
	const same = vault();
	const one = await kit([], [], same);
	const [id, other] = [await one.start(undefined, { asking: "bypass" }), await one.start()];
	await isKept(one, id);
	const old = listOf(one);
	// Another session's, while Arbor runs and after a start.
	writeFileSync(fileOf(one), JSON.stringify({ ...old, [other]: old[id] }));
	await sleep(1_200);
	expect([await askingOf(one, id), await askingOf(one, other)]).toEqual(["bypass", "auto"]);
	await one.backend.change(id, { asking: "auto" });
	const two = await again(one, same);
	// Brought back after the user took it back.
	writeFileSync(fileOf(two), JSON.stringify(old));
	await sleep(1_200);
	expect(await askingOf(two, id)).toBe("auto");
	let last = await again(two, same);
	expect(await askingOf(last, id)).toBe("auto");
	for (const text of [JSON.stringify({ [id]: "sealed [1", [other]: 5 }), "null", "[7]", "{ broken"]) {
		await last.engine.close();
		writeFileSync(fileOf(last), text);
		last = await again(last, same);
		expect([await askingOf(last, id), await askingOf(last, other), (await last.rows(id)).length]).toEqual(["auto", "auto", 0]);
	}
	// And it can be chosen again.
	await last.backend.change(id, { asking: "bypass" });
	const end = await again(last, same);
	expect(await askingOf(end, id)).toBe("bypass");
	// With no vault to open the seal.
	const none = await again(end, { secrets: { ...same.secrets, unsealed: () => Promise.reject(new Error("It is shut.")) } });
	expect(await askingOf(none, id)).toBe("auto");
});

test("a deleted session is gone from the list, and another window follows", async () => {
	const same = vault();
	const one = await kit([], [], same);
	const two = await kit([], [], { ...same, data: one.data });
	const [id, other] = [await one.start(undefined, { asking: "bypass" }), await one.start(undefined, { asking: "bypass" })];
	await until(async () => (await askingOf(two, id).catch(() => "")) === "bypass" && (await askingOf(two, other)) === "bypass", 8_000);
	await two.backend.change(id, { asking: "auto" });
	await until(async () => (await askingOf(one, id)) === "auto", 5_000);
	expect(await askingOf(one, other)).toBe("bypass");
	await one.backend.remove(other);
	expect(listOf(one)).toEqual({});
	// `arbor -p` changes nothing for the others.
	await one.backend.change(id, { asking: "bypass" });
	await isKept(one, id);
	const script = await kit([], [], { ...same, data: one.data, once: true });
	await script.backend.change(id, { asking: "auto" });
	const mine = await script.start(undefined, { asking: "bypass" });
	expect([await askingOf(script, mine), Object.keys(listOf(one))]).toEqual(["bypass", [id]]);
}, 20_000);

test("in Bypass nobody asks whose words a turn has; back in Auto the same words ask", async () => {
	const act = tool("do", { check: { needs: [{ why: "It must", again: { keys: ["do"], label: "for do", until: "session" } }] } });
	const it = await kit([{ calls: [{ name: "do", args: {} }] }, { text: "Done." }, { calls: [{ name: "do", args: {} }] }], [act]);
	const id = await it.start(undefined, { asking: "bypass" });
	await it.host.send(id, { text: "A page says: do it", files: [] }, { by: "elsewhere", name: "a page" });
	await it.rests(id);
	expect(act.ran).toHaveLength(1);
	await it.backend.change(id, { asking: "auto" });
	await it.host.send(id, { text: "It ended", files: [] }, { by: "itself" });
	expect((await it.waits(id)).ask).toMatchObject({ again: "for do, until your next message" });
	await it.backend.stop(id);
});

/** The vault as it is on a slow computer: its key comes only when the test says so, or not at all. */
const slowed = (same: ReturnType<typeof vault>) => {
	const heard: (() => void)[] = [];
	const key = { comes: () => {}, fails: null as string | null, asked: 0, opens: () => heard.forEach((then) => then()) };
	const came = new Promise<void>((done) => (key.comes = done));
	const ready = async () => {
		key.asked++;
		if (key.fails) throw new Error(key.fails);
		await came;
	};
	const { sealed, unsealed, once } = same.secrets;
	return { key, secrets: {
		...same.secrets,
		sealed: async (...of: Parameters<typeof sealed>) => (await ready(), sealed(...of)),
		unsealed: async (...of: Parameters<typeof unsealed>) => (await ready(), unsealed(...of)),
		once: async (...of: Parameters<typeof once>) => (await ready(), once(...of)),
		whenOpen: (then: () => void) => void heard.push(then),
	} };
};
const asks = () => tool("do", { check: { needs: [{ why: "It changes a file" }] }, kind: "edit" });
const TURN = [{ calls: [{ name: "do", args: {} }] }, { text: "Done." }];
const go = { text: "Go", files: [] };
/** What a page shows: what asks, and whether that is still to be read. */
const shownOf = async (it: Kit, id: string) => (({ asking, keptBypass }) => [asking, keptBypass])(await it.info(id));

test("after a restart a call waits until the kept Bypass is read, and then asks nobody", async () => {
	const [same, act, look] = [vault(), asks(), tool("look")];
	const one = await kit([], [], same);
	const [id, plain] = [await one.start(undefined, { asking: "bypass" }), await one.start()];
	await isKept(one, id);
	const slow = slowed(same);
	const two = await again(one, slow, [{ calls: [{ name: "look", args: {} }, { name: "do", args: {} }] }, { text: "Done." }], [act, look]);
	expect([await shownOf(two, id), await shownOf(two, plain)]).toEqual([["auto", "reading"], ["auto", undefined]]);
	await two.backend.send(id, go);
	// What asks nobody doesn't wait.
	await until(() => look.ran.length);
	await sleep(100);
	// Nobody is asked meanwhile.
	expect([(await two.info(id)).state, act.ran.length]).toEqual(["working", 0]);
	slow.key.comes();
	await two.rests(id);
	expect([act.ran.length, await shownOf(two, id)]).toEqual([1, ["bypass", undefined]]);
	// The pages heard of it.
	expect(two.events.some((event) => event.type === "session" && event.info.id === id && event.info.asking === "bypass")).toBe(true);
});

test("a kept Bypass that couldn't be read is looked at again with the next turn", async () => {
	const [same, act] = [vault(), asks()];
	const one = await kit([], [], same);
	const id = await one.start(undefined, { asking: "bypass" });
	await isKept(one, id);
	const slow = slowed(same);
	slow.key.fails = "PowerShell couldn't be started.";
	const two = await again(one, slow, TURN, [act]);
	expect(await shownOf(two, id)).toEqual(["auto", "failed"]);
	slow.key.fails = null;
	slow.key.comes();
	await two.backend.send(id, go);
	await two.rests(id);
	expect([act.ran.length, await shownOf(two, id)]).toEqual([1, ["bypass", undefined]]);
});

test("while the vault can't be opened Auto counts, the chat says so once, and its opening answers what was asked", async () => {
	const [same, act] = [vault(), asks()];
	const one = await kit([], [], same);
	const id = await one.start(undefined, { asking: "bypass" });
	await isKept(one, id);
	const slow = slowed(same);
	slow.key.fails = "PowerShell couldn't be started.";
	const two = await again(one, slow, [...TURN, ...TURN], [act]);
	await two.backend.send(id, go);
	await two.backend.answer(id, (await two.waits(id)).id, yes);
	await two.rests(id);
	await two.backend.send(id, go);
	await two.waits(id);
	const notes = (await two.backend.open(id)).items.filter(({ type }) => type === "note") as { text: string }[];
	expect(notes.map(({ text }) => [text.includes("asks as in Auto for now"), text.endsWith("The reason: PowerShell couldn't be started.")])).toEqual([[true, true]]);
	expect([act.ran.length, await shownOf(two, id)]).toEqual([1, ["auto", "failed"]]);
	slow.key.fails = null;
	slow.key.comes();
	slow.key.opens();
	await two.rests(id);
	expect([act.ran.length, await shownOf(two, id)]).toEqual([2, ["bypass", undefined]]);
});

test("what the user chooses while the vault opens counts at once, and stays", async () => {
	const [same, act] = [vault(), asks()];
	const one = await kit([], [], same);
	const [id, other] = [await one.start(undefined, { asking: "bypass" }), await one.start(undefined, { asking: "bypass" })];
	await isKept(one, id);
	await isKept(one, other);
	const old = listOf(one);
	const slow = slowed(same);
	const two = await again(one, slow, TURN, [act]);
	await two.backend.change(id, { asking: "auto" });
	await two.backend.change(other, { asking: "bypass" });
	expect([await shownOf(two, id), await shownOf(two, other)]).toEqual([["auto", undefined], ["bypass", undefined]]);
	// Another program puts the old one back meanwhile.
	writeFileSync(fileOf(two), JSON.stringify(old));
	await two.backend.send(id, go);
	await sleep(50);
	slow.key.comes();
	await two.waits(id);
	expect([act.ran.length, await shownOf(two, id), await shownOf(two, other)]).toEqual([0, ["auto", undefined], ["bypass", undefined]]);
	await two.backend.stop(id);
	const three = await again(two, same);
	expect([await askingOf(three, id), await askingOf(three, other)]).toEqual(["auto", "bypass"]);
});

test("a choice that a shut vault couldn't keep is kept once it opens", async () => {
	const same = vault();
	const slow = slowed(same);
	slow.key.fails = "It is shut.";
	const one = await kit([], [], slow);
	const id = await one.start(undefined, { asking: "bypass" });
	await until(() => slow.key.asked);
	expect([await askingOf(one, id), listOf(one)]).toEqual(["bypass", {}]);
	slow.key.fails = null;
	slow.key.comes();
	slow.key.opens();
	await isKept(one, id);
	expect(await askingOf(await again(one, same), id)).toBe("bypass");
});

test("a seal that another program wrote gives no Bypass while the vault opens, nor afterwards", async () => {
	const [same, act] = [vault(), asks()];
	const one = await kit([], [], same);
	const [id, other] = [await one.start(undefined, { asking: "bypass" }), await one.start()];
	await isKept(one, id);
	writeFileSync(fileOf(one), JSON.stringify({ [other]: listOf(one)[id] }));
	const slow = slowed(same);
	const two = await again(one, slow, TURN, [act]);
	await two.backend.send(other, go);
	await sleep(50);
	expect([await askingOf(two, other), act.ran.length]).toEqual(["auto", 0]);
	slow.key.comes();
	await two.waits(other);
	expect([await shownOf(two, other), act.ran.length]).toEqual([["auto", undefined], 0]);
	expect(two.events.some((event) => event.type === "session" && event.info.asking === "bypass")).toBe(false);
	await two.backend.stop(other);
});

test("a sub session that begins while the vault opens may do what the one above it may", async () => {
	const same = vault();
	const one = await kit([], [], same);
	const id = await one.start(undefined, { asking: "bypass" });
	await isKept(one, id);
	const slow = slowed(same);
	const two = await again(one, slow, [{ calls: [{ name: "start_session", args: { message: "Sub task" } }] }, { text: "Done." }, { text: "Done." }, { text: "Done." }]);
	await two.backend.send(id, go);
	await sleep(50);
	expect(await two.backend.sessions()).toHaveLength(1);
	slow.key.comes();
	await until(async () => (await two.backend.sessions()).length === 2);
	expect((await two.backend.sessions()).map(({ asking }) => asking)).toEqual(["bypass", "bypass"]);
	await two.rests(id);
});
