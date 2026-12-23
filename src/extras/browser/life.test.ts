import { beforeAll, expect, test } from "bun:test";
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
		process.kill(first, "SIGKILL");
		await until(() => !one.tabs.pages.size);
		expect(await fault(one.use("read"))).toContain("No page is open");
		expect(await one.use("open", { url: web.at("/more") })).toContain("More of it");
		const last = [await pid(one), await pid(two)];
		await Promise.all([one.tabs.end(), two.tabs.end()]);
		await until(() => !last.some(alive));
		web.close();
	}, 40_000);
});
