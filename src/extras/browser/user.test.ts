import { afterAll, beforeAll, expect, test } from "bun:test";
import { existsSync, readFileSync } from "node:fs";
import { until } from "../testing.test";
import { fault, Hand, inBrowser, web } from "./testing.test";

inBrowser("the user and the browser", () => {
	const hand = new Hand();
	beforeAll(() => web.open());
	afterAll(async () => {
		await hand.tabs.end();
		web.close();
	});

	test("on a site it asks: once to use it, for what is sent, and each time to buy", async () => {
		const why = async (name: string, args: Record<string, unknown>) => {
			await hand.use("open", { url: web.at("/shop", "shop.example") });
			expect(hand.needs).toEqual([]);
			await hand.use(name, args);
			return hand.needs.map((need) => [need.why.split(" ")[0], need.always ?? false, need.again?.until ?? "never"].join(" "));
		};
		const uses = "Uses false project";
		expect(await why("act", { action: "click", target: "Turn" })).toEqual([uses]);
		expect(hand.needs[0].again?.keys).toEqual([`browser:shop.example:${web.port}`]);
		expect(await why("act", { action: "click", target: "Checkout" })).toEqual([uses]);
		expect(await why("act", { action: "type", target: "Search", text: "tea", submit: true })).toEqual([uses]);
		expect(await why("act", { action: "click", target: "Send it" })).toEqual([uses, "Sends true session"]);
		expect(await why("act", { action: "type", target: "[name=what]", text: "milk", submit: true })).toEqual([uses, "Sends true session"]);
		expect(await why("act", { action: "click", target: "Buy now" })).toEqual([uses, "May true never"]);
		expect(await why("run", { script: "fetch('/more').then((r) => r.status)" })).toEqual([uses, "Sends true session"]);
		expect(await why("run", { script: "document.title" })).toEqual([uses]);
		await hand.use("open", { url: web.at("/more") });
		await hand.use("run", { script: `fetch("${web.at("/more", "news.example")}").catch(() => 1); 2` });
		expect(hand.needs.map(({ why }) => why)).toEqual([`Sends something to news.example:${web.port}: the script below`]);
		expect(await why("act", { action: "scroll", text: "down" })).toEqual([]);
	}, 40_000);

	test("what was judged is what is done", async () => {
		await hand.use("open", { url: web.at("/shop", "shop.example") });
		const turn = { action: "click", target: "Turn" };
		const elsewhere = async () => void (await hand.tabs.current("one")?.go(web.at("/shop", "news.example")));
		expect(await fault(hand.whole("act", turn, hand.context(), elsewhere))).toContain("has changed since");
		await hand.use("open", { url: web.at("/shop", "shop.example") });
		expect(await fault(hand.whole("act", { action: "click", target: "body > button:last-of-type" }, hand.context(), async () => {
			await hand.tabs.current("one")?.run(`[...document.querySelectorAll("button")].at(-1).textContent = "Pay"; 1`);
		}))).toContain("has changed since");
	}, 40_000);

	test("the own network asks, and nothing is shown of it when a page only leads there", async () => {
		await hand.use("open", { url: web.at("/", "router.lan") });
		expect(hand.needs.map(({ why, once }) => [why, once])).toEqual([[`Opens router.lan:${web.port}, in your own network`, true]]);
		const two = hand.context("two");
		const text = await hand.use("open", { url: web.at("/moved") }, two);
		expect(text).toContain("in this computer's own network");
		expect(text).not.toContain("Tea shop");
		expect(await hand.use("read", {}, two)).toContain("Tea shop");
		expect(hand.needs[0].why).toContain("own network");
	}, 40_000);

	test("Plan mode looks and changes nothing", async () => {
		await hand.use("open", { url: web.at("/shop") });
		const plan = async (name: string, args: Record<string, unknown>) => (await hand.tools.tools.find((tool) => tool.name === `browser_${name}`)?.check(args, hand.context()))?.inPlan === true;
		expect(await Promise.all([plan("read", {}), plan("act", { action: "scroll" }), plan("storage", { action: "get", kind: "local" })])).toEqual([true, true, true]);
		expect(await Promise.all([plan("run", { script: "1" }), plan("act", { action: "click", target: "Turn" }), plan("storage", { action: "clear", kind: "local" })])).toEqual([false, false, false]);
	}, 40_000);

	test("passwords, session cookies and tokens stay hidden, from the memory too", async () => {
		await hand.use("open", { url: web.at("/shop") });
		await hand.use("act", { action: "type", target: "[name=secretword]", text: "open sesame" });
		await hand.use("act", { action: "click", target: "Send it" });
		expect(web.got.at(-1)).toBe("POST /order what=tea&secretword=open+sesame");
		const id = /#(\d+) POST/.exec(await hand.use("read", { what: "network" }))?.[1];
		const request = await hand.use("read", { what: "request", id });
		expect(request).toContain("what=tea");
		expect(request).not.toContain("sesame");
		const kept = hand.kept.map(({ text }) => text).join("\n");
		expect(kept).toContain("what=tea");
		expect(kept).not.toContain("sesame");
		await hand.use("open", { url: web.at("/login") });
		const cookies = await hand.use("storage", { action: "get", kind: "cookies" });
		expect(cookies).toContain("sid: (hidden, 12 characters)");
		expect(cookies).toContain("theme: dark");
		const local = await hand.use("storage", { action: "get", kind: "local" });
		expect(local).toContain('"lang": "ar"');
		expect(local).not.toContain("abcdefgh");
		await hand.use("storage", { action: "set", kind: "cookies", name: "theme", value: "light" });
		expect(await hand.use("storage", { action: "get", kind: "cookies", name: "theme" })).toContain("theme: light");
		await hand.use("storage", { action: "clear", kind: "local" });
		expect(await hand.use("storage", { action: "get", kind: "local" })).toBe("{}");
	}, 40_000);

	test("a picture is a file, and goes with the session", async () => {
		await hand.use("open", { url: web.at("/") });
		const { files = [] } = await hand.whole("read", { what: "screenshot" });
		expect(readFileSync(files[0]).subarray(0, 2).toString("hex")).toBe("ffd8");
		expect((await hand.whole("read", { what: "full_screenshot" })).files?.length).toBe(1);
		hand.tools.forget("one");
		expect(existsSync(files[0])).toBe(false);
	}, 40_000);

	test("the user watches and takes over; the model waits meanwhile", async () => {
		const { browser } = hand.tabs;
		const { id, session } = await browser.open(web.at("/draw"));
		expect(session).toBe(null);
		await until(async () => (await browser.pages()).find((page) => page.id === id && !page.loading && page.title === "Made up"));
		await browser.size(id, 500, 400, 1);
		const first = await until(() => browser.frame(id, 0));
		expect([first.width, first.height]).toEqual([500, 400]);
		expect(Buffer.from(first.jpeg, "base64").subarray(0, 2).toString("hex")).toBe("ffd8");
		await until(async () => (await browser.frame(id, first.version)) === null);
		const before = hand.host.told.length;
		const mouse = { type: "mouse", x: 300, y: 300, button: 0, clicks: 1, keys: 0 } as const;
		await browser.input(id, { ...mouse, what: "down" });
		await browser.input(id, { ...mouse, what: "up" });
		await until(() => hand.host.told.slice(before).some((event) => event.type === "frame" && event.page === id));
		expect(await until(() => browser.frame(id, first.version))).toBeTruthy();
		const page = hand.tabs.pages.get(id);
		expect(await page?.run("document.body.style.background")).toBe("red");
		await page?.run("document.querySelector('input').focus(); 1");
		for (const [key, code] of [["h", "KeyH"], ["ي", "KeyD"]]) for (const what of ["down", "up"] as const) await browser.input(id, { type: "key", what, key, code, keys: 0 });
		await browser.input(id, { type: "text", text: " there" });
		await until(async () => (await browser.pages()).some((page) => page.title === "hي there"));

		if (page) page.owner = "two";
		const start = Date.now();
		expect(await hand.use("act", { action: "click", target: "body" }, hand.context("two"))).toContain("The user has used the page");
		expect(Date.now() - start).toBeGreaterThan(3_000);
		await browser.go(id, { url: web.at("/more") });
		await until(async () => (await browser.pages()).some((page) => page.id === id && page.url.endsWith("/more") && page.back));
		await browser.go(id, "back");
		await until(async () => (await browser.pages()).some((page) => page.id === id && page.forward && page.url.endsWith("/draw")));
		await browser.close(id);
		await until(() => !hand.tabs.pages.has(id));
		expect(await fault(browser.frame(id, 0))).toContain("no longer open");
	}, 40_000);

	test("a session's pages go with it", async () => {
		await hand.use("open", { url: web.at("/") }, hand.context("two"));
		hand.tabs.forget("two");
		await until(() => !hand.tabs.current("two"));
	}, 40_000);
});
