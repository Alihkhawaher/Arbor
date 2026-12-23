import { beforeAll, expect, test } from "bun:test";
import type { ChildProcess } from "node:child_process";
import { endAll } from "../process";
import { until } from "../testing.test";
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
		// At the last page's end the browser goes too, and a page opened just then waits for it.
		void one.tabs.end();
		expect(await one.use("open", { url: web.at("/more") })).toContain("More of it");
		// Its profile is the first again: what the user is signed in to is still there.
		expect((await (one.tabs as unknown as { connection: Promise<{ profile: string }> }).connection).profile).toMatch(/profile$/);
		const last = [await pid(one), await pid(two)];
		await Promise.all([one.tabs.end(), two.tabs.end()]);
		await until(() => !last.some(alive));
		web.close();
	}, 40_000);
});
