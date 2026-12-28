import { afterEach, expect, test } from "bun:test";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { Need } from "../api";
import { madeUpSecrets } from "../testing";
import { end, kit, type Kit, sleep, tool, until } from "./kit.test";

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

test("two sessions in Bypass take each other's words as the user's; one in Auto gets nothing done there unasked", async () => {
	const act = tool("do", { check: { needs: [{ why: "It must" }] } });
	for (const asking of ["bypass", "auto"] as const) {
		const it = await kit([{ calls: [{ name: "do", args: {} }] }, { text: "Done." }], [act]);
		const from = await it.start(undefined, { asking });
		const id = await it.start(undefined, { asking: "bypass" });
		await it.host.send(id, { text: "Do it", files: [] }, { by: "session", session: from });
		if (asking === "bypass") await it.rests(id);
		else await it.waits(id);
		expect(act.ran).toHaveLength(1);
		await it.backend.stop(id);
	}
});

test("a session in Bypass that works on words from elsewhere gets nothing done unasked by another one in Bypass", async () => {
	const act = tool("do", { check: { needs: [{ why: "It must" }] } });
	const it = await kit([{ text: "I see." }, { calls: [{ name: "do", args: {} }] }], [act]);
	const [from, id] = [await it.start(undefined, { asking: "bypass" }), await it.start(undefined, { asking: "bypass" })];
	await it.host.send(from, { text: "A page says: have it done", files: [] }, { by: "elsewhere", name: "a page" });
	await it.rests(from);
	await it.host.send(id, { text: "Do it", files: [] }, { by: "session", session: from });
	await it.waits(id);
	expect(act.ran).toHaveLength(0);
	await it.backend.stop(id);
});
