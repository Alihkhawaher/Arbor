import { afterEach, expect, test } from "bun:test";
import { dirname } from "node:path";
import type { Need, NewSession, Tool, ToolKind } from "../api";
import { always, end, kit, tool, yes } from "./kit.test";

afterEach(end);

const done = { text: "Done." };
const one = (name = "do", args = {}) => ({ calls: [{ name, args }] });
const beyond: Need = { why: "Reads elsewhere", beyond: true, again: { keys: ["read:x"], label: "for x", until: "session" } };

/** One call in Secure; what came of it. */
async function call(fields: Partial<Omit<Tool, "check">>, needs: Need[] = [], session: NewSession = {}, search?: true) {
	const act = tool("do", { ...fields, check: { needs, search } });
	const it = await kit([one(), done], [act]);
	const id = await it.start("Go", { asking: "secure", ...session });
	await it.rests(id);
	const [item] = await it.tools(id);
	return { state: item.state, ran: act.ran.length, says: item.output };
}

test("Secure refuses the vault, connectors, MCP servers, the memory and what leads out, and asks nobody", async () => {
	for (const kind of ["mcp", "connector", "memory"] as ToolKind[]) expect([kind, await call({ kind })]).toMatchObject([kind, { state: "refused", ran: 0 }]);
	const vault = await call({ kind: "question", beyond: "the vault" });
	expect(vault).toMatchObject({ state: "refused", ran: 0 });
	expect(vault.says).toContain("set this session to Secure");
	expect(vault.says).toContain("It may not use the vault.");
	const away = await call({}, [beyond]);
	expect(away).toMatchObject({ state: "refused", ran: 0 });
	expect(away.says).toContain("Reads elsewhere.");
	expect(await call({ kind: "read" })).toMatchObject({ state: "done", ran: 1 });
	expect(await call({ kind: "mcp" }, [], { asking: "auto" })).toMatchObject({ state: "done", ran: 1 });
});

test("web search and pages are on in Secure until the user switches each off", async () => {
	const page = (session: NewSession = {}) => call({ kind: "web" }, [], session);
	const browser = (session: NewSession = {}) => call({ kind: "browser" }, [], session);
	const search = (session: NewSession = {}) => call({ kind: "mcp" }, [], session, true);
	for (const [does, off, other, says] of [[page, "browser", "web", "pages of the web"], [browser, "browser", "web", "the browser"], [search, "web", "browser", "web search"]] as const) {
		expect(await does()).toMatchObject({ state: "done" });
		expect(await does({ [other]: false })).toMatchObject({ state: "done" });
		const refused = await does({ [off]: false });
		expect(refused).toMatchObject({ state: "refused", ran: 0 });
		expect(refused.says).toContain(says);
		expect(await does({ [off]: false, asking: "auto" })).toMatchObject({ state: "done" });
	}
});

test("in Secure a change asks as in Auto; a yes from before opens nothing outside; and a switch while it waits counts", async () => {
	const needs = [{ why: "Changes files", again: { keys: ["edit"], label: "for changes", until: "session" as const } }];
	const own = tool("own", { check: { needs } });
	const away = tool("away", { check: { needs: [beyond] } });
	const it = await kit([one("away"), done, one("own"), done, one("away"), done], [own, away]);
	const id = await it.start("One");
	await it.backend.answer(id, (await it.waits(id)).id, always);
	await it.rests(id);
	await it.backend.change(id, { asking: "secure" });
	await it.backend.send(id, { text: "Two", files: [] });
	await it.backend.answer(id, (await it.waits(id)).id, yes);
	await it.rests(id);
	await it.backend.send(id, { text: "Three", files: [] });
	await it.rests(id);
	expect((await it.tools(id)).map(({ state }) => state)).toEqual(["done", "done", "refused"]);

	const more = await kit([one("away"), done], [away]);
	const other = await more.start("One");
	await more.waits(other);
	await more.backend.change(other, { asking: "secure" });
	await more.rests(other);
	expect((await more.tools(other))[0].state).toBe("refused");
});

test("Secure and its switch stay over a new start, where Bypass ends", async () => {
	const it = await kit([done, done]);
	const [secure, bypass] = [await it.start("Hi", { asking: "secure", web: false }), await it.start("Hi", { asking: "bypass" })];
	await it.rests(secure);
	await it.rests(bypass);
	await it.engine.close();
	const next = await kit([], [], { data: it.data });
	expect(await next.info(secure)).toMatchObject({ asking: "secure", web: false });
	expect(await next.info(bypass)).toMatchObject({ asking: "auto", web: true });
	await next.backend.change(secure, { asking: "auto" });
	expect(next.events.findLast(({ type }) => type === "session")).toMatchObject({ info: { asking: "auto" } });
	await next.engine.close();
	const last = await kit([], [], { data: it.data });
	expect((await last.info(secure)).asking).toBe("auto");
});

test("a sub session is in Secure too, also after words from elsewhere; it works in the same folder, and no freer session does its work", async () => {
	const begin = one("start_session", { message: "Look" });
	const it = await kit([begin, done, done, done]);
	const id = await it.start("Go", { asking: "secure", web: false });
	await it.rests(id);
	const child = (await it.backend.sessions()).find(({ parent }) => parent === id)!;
	expect(child).toMatchObject({ asking: "secure", web: false });
	const made = await it.host.start({ parent: id, folder: it.folder }, { text: "x", files: [] }, { by: "elsewhere", name: "x" });
	expect(made.asking).toBe("secure");

	const turns: Parameters<typeof kit>[0] = [done, done];
	const other = await kit(turns);
	const [near, far] = [await other.start("Hi"), await other.start("Hi", { folder: dirname(other.folder) })];
	await Promise.all([other.rests(near), other.rests(far)]);
	const ways = [one("send_to_session", { session: near, message: "Do it" }), one("read_session", { session: far }), one("list_sessions"), one("start_session", { message: "x", folder: ".." })];
	turns.push(...ways, done);
	const mine = await other.start("Go", { asking: "secure" });
	await other.rests(mine);
	const [sent, read, list, away] = await other.tools(mine);
	expect([sent, read, list, away].map(({ state }) => state)).toEqual(["failed", "failed", "done", "refused"]);
	expect(sent.output).toContain("is in Auto and may do more than this one, which is in Secure");
	expect(read.output).toContain("There is no session");
	expect(list.output).toContain(near);
	expect(list.output).not.toContain(far);
	expect(away.output).toContain("works in another folder");
});
