import { beforeAll, expect, test } from "bun:test";
import type { ChildProcess } from "node:child_process";
import { readdirSync } from "node:fs";
import { endAll } from "../process";
import { until } from "../testing.test";
import { Page } from "./page";
import { fault, Hand, inBrowser, web } from "./testing.test";

inBrowser("the browser itself", () => {
	beforeAll(() => web.port || web.open());
	const alive = (pid: number) => {
		try {
			return process.kill(pid, 0);
		} catch {
			return false;
		}
	};
	const pid = async (hand: Hand) => (await (hand.tabs as unknown as { connection: Promise<{ pid: number }> }).connection).pid;

	test("one that dies is started anew, and two programs share a folder", async () => {
		const one = new Hand();
		const two = new Hand();
		Object.assign(two.tabs, { folder: one.folder });
		await web.open();
		await one.use("open", { url: web.at("/more") });
		await two.use("open", { url: web.at("/more") });
		const first = await pid(one);
		expect(await pid(two)).not.toBe(first);
		endAll({ pid: first, exitCode: null } as ChildProcess);
		await until(() => !one.tabs.pages.size);
		expect(await fault(one.use("read"))).toContain("No page is open");
		expect(await one.use("open", { url: web.at("/more") })).toContain("More of it");
		// A new page that never comes to life is changed for another one.
		const { lives } = Page.prototype;
		let dead = "";
		Page.prototype.lives = async function () {
			dead = this.id;
			Page.prototype.lives = lives;
			return false;
		};
		const { id } = await one.tabs.browser.open(web.at("/more"));
		expect([dead !== "", id === dead]).toEqual([true, false]);
		await until(() => !one.tabs.pages.has(dead));
		await one.tabs.browser.close(id);
		// Beside a chat it is the session's own page: its model hears of it once, and reads it without a question.
		const beside = await one.tabs.browser.open(web.at("/more"), "beside");
		expect(beside.session).toBe("beside");
		const context = one.context("beside");
		await until(async () => /More of it/.test(await one.use("read", {}, context)) || null);
		expect(one.needs).toEqual([]);
		expect((await one.tabs.browser.open(web.at("/"), "beside")).id).toBe(beside.id);
		await until(() => one.tabs.current("beside")?.title);
		expect(await one.use("read", {}, context)).toContain("The user opened");
		expect(await one.use("read", {}, context)).not.toContain("The user opened");
		one.tabs.forget("beside");
		// What the user downloads is theirs: it stays when the browser starts anew.
		await one.tabs.browser.open(web.at("/tea.csv"));
		const kept = () => readdirSync(one.folder, { recursive: true, encoding: "utf8" }).filter((name) => name.endsWith("tea list.csv"));
		await until(() => kept().length);
		// At the last page's end the browser goes too, and a page opened just then waits for it.
		void one.tabs.end();
		expect(await one.use("open", { url: web.at("/more") })).toContain("More of it");
		expect(kept().length).toBe(1);
		// Its profile is the first again: what the user is signed in to is still there.
		expect((await (one.tabs as unknown as { connection: Promise<{ profile: string }> }).connection).profile).toMatch(/profile$/);
		const last = [await pid(one), await pid(two)];
		await Promise.all([one.tabs.end(), two.tabs.end()]);
		await until(() => !last.some(alive));
		web.close();
	}, 40_000);
});
