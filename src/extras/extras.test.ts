import { afterEach, expect, test } from "bun:test";
import { existsSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { fits, type ToolItem } from "../api";
import { madeUpContext, madeUpHost, madeUpSession } from "../testing";
import { openExtras } from "./index";
import { letGo, until } from "./testing.test";

afterEach(letGo);

test("the part as a whole: tools, settings, memory, and an end that waits", async () => {
	const host = madeUpHost({ settings: { "memory.on": true } });
	const { source, memory, browser } = openExtras(host.data);
	source.start?.(host);
	const session = madeUpSession();
	const tools = source.tools(session);
	expect(tools.map(({ name }) => name)).toEqual([
		"memory_search", "memory_read", "browser_open", "browser_act", "browser_read", "browser_run", "browser_storage", "continue_later", "schedule",
	]);
	for (const tool of tools) {
		expect(JSON.stringify(tool.schema).length + tool.about.length).toBeLessThan(2_200);
		expect(tool.schema).toMatchObject({ type: "object", additionalProperties: false });
	}
	for (const setting of source.settings ?? []) expect(fits(setting, setting.default)).toBe(true);
	// Nothing is made before it is used.
	expect(existsSync(join(host.data, "extras"))).toBe(false);
	expect(await browser.pages()).toEqual([]);

	const step: ToolItem = {
		id: 2, at: Date.now(), type: "tool", tool: "x", kind: "command", state: "done", title: "npm test", detail: "", detailKind: "command", written: 0, ask: null,
		output: "all green", files: [], session: null, took: 1, cut: false,
	};
	source.turnEnded?.(session, [{ id: 1, at: Date.now(), type: "text", text: "Hello from the turn" }, step]);
	await until(async () => (await memory.search({ words: "green" }, null)).found.length);
	const later = tools.at(-2);
	await later?.run({ note: "x", minutes: 5 }, madeUpContext({}, host));
	expect(readdirSync(join(host.data, "extras")).sort()).toEqual(["memory", "timers"]);
	source.sessionGone?.(session.id);
	expect(host.jobs).toEqual([]);
	// What was said stays findable after its session is gone, until the user has it forgotten.
	expect((await memory.counts()).entries).toBe(2);
	await source.stop?.();
});
