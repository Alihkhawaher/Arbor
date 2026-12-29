import { afterEach, expect, test } from "bun:test";
import { existsSync, mkdirSync, readdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import { fits, isOutside, type ToolItem } from "../api";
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
		"memory_search", "memory_read", "browser_open", "browser_act", "browser_read", "browser_run", "browser_storage", "browser_ads", "show_visual", "continue_later", "schedule",
	]);
	// What the browser and the memory give can have words of a page in it, also a new tool of theirs.
	expect(tools.filter(isOutside)).toEqual(tools.filter(({ kind }) => kind === "browser" || kind === "memory"));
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

test("only a program that stays lets schedules go off: not `arbor -p`, not the plain terminal", async () => {
	const began: boolean[] = [];
	for (const [once, chat] of [[true, false], [false, true], [false, false]]) {
		const host = madeUpHost({ settings: { "memory.on": false } });
		const { source, schedules } = openExtras(host.data, undefined, once, chat);
		// It was due an hour ago.
		mkdirSync(join(host.data, "extras", "schedules"), { recursive: true });
		const due = { id: "a", name: "Mail", on: true, when: "* * * * *", folder: host.data, message: { text: "x", files: [] }, since: Date.now() - 3_600_000 };
		writeFileSync(join(host.data, "extras", "schedules", "a.json"), JSON.stringify(due));
		source.start?.(host);
		await sleep(5_500);
		expect((await schedules.list()).length).toBe(1);
		began.push(host.started.length > 0);
		await source.stop?.();
	}
	expect(began).toEqual([false, false, true]);
}, 30_000);
