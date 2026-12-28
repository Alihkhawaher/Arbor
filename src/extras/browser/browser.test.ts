import { afterAll, beforeAll, expect, test } from "bun:test";
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { tempFolder } from "../../testing";
import { until } from "../testing.test";
import { fault, Hand, inBrowser, web } from "./testing.test";

inBrowser("in a browser", () => {
	const hand = new Hand();
	beforeAll(() => web.open());
	afterAll(async () => {
		// Bun gives this five seconds. A browser that takes longer goes with the program.
		await Promise.race([hand.tabs.end(), new Promise((done) => setTimeout(done, 4_000))]);
		web.close();
	});

	test("a page is read with marks, and used by number, selector or text", async () => {
		const text = await hand.use("open", { url: web.at("/") });
		expect(text).toContain("(answered 200)");
		expect(text).toContain(`# Tea shop\nGreen tea,\nfresh\n[1] link "More" -> /more [2] button "Save"`);
		for (const part of ['textbox "Name" value="Ann"', 'checkbox "News" unchecked', 'value="Small" of: Small, Large', "One | Two", 'button "In the shadow"', "شاي أخضر", "filled in", "Nothing went wrong"]) {
			expect(text).toContain(part);
		}
		expect(text).not.toContain("hunter22");
		expect(text).not.toContain("Not seen");
		expect(hand.needs).toEqual([]);
		expect(await hand.use("act", { action: "click", target: "2" })).toContain("saved");
		expect(await hand.use("act", { action: "type", target: "Name", text: "Zoë ليلى" })).toContain('value="Zoë ليلى"');
		expect(await hand.use("act", { action: "type", target: "Name", text: "" })).toContain('"Name" value=""');
		expect(await hand.use("act", { action: "check", target: "News" })).toContain('"News" checked');
		expect(await hand.use("act", { action: "check", target: "#news" })).toContain('"News" checked');
		expect(await hand.use("act", { action: "uncheck", target: "#news" })).toContain('"News" unchecked');
		expect(await hand.use("act", { action: "select", target: "#size", text: "Large" })).toContain('value="Large"');
		expect(await hand.use("act", { action: "type", target: "#day", text: "2026-12-31" })).toContain("2026-12-31");
		expect(await fault(hand.use("act", { action: "click", target: "Nowhere" }))).toContain('Nothing on the page is "Nowhere"');
		expect(await hand.use("read", { filter: "tea" })).toContain("# Tea shop\nGreen tea,");
		expect(await hand.use("act", { action: "click", target: "More" })).toContain("More of it");
		expect(await hand.use("act", { action: "back" })).toContain("Tea shop");
		expect(await fault(hand.use("act", { action: "back" }))).toContain("no page before");
	}, 40_000);

	test("scripts run, and what fails is told once", async () => {
		const text = await hand.use("open", { url: web.at("/wrong") });
		for (const part of ["Console, error: Bad {a: 1}", "uncaught error: Error: Oh", "was answered 404 Not Found: GET"]) expect(text).toContain(part);
		expect(text).not.toContain("fine");
		expect(await hand.use("read")).toContain("Nothing went wrong");
		expect(await hand.use("read", { what: "console" })).toContain("log: fine");
		const network = await hand.use("read", { what: "network", filter: "json" });
		expect(network).toMatch(/^#\d+ GET 404 Fetch \d+ ms .*gone\.json$/);
		expect(await hand.use("read", { what: "request", id: Number(/\d+/.exec(network)?.[0]) })).toContain("Not here");
		expect(await hand.use("run", { script: "document.title" })).toBe("Made up");
		expect(await hand.use("run", { script: "const a = await Promise.resolve([1, 2]); a.map((n) => n * 2)" })).toBe("[\n 2,\n 4\n]");
		expect(await hand.use("run", { script: "return 5" })).toBe("5");
		expect(await fault(hand.use("run", { script: "nothing.here" }))).toContain("nothing is not defined");
		expect(hand.kept.map(({ text }) => text).join("\n")).toMatch(/GET 404 Fetch .*gone\.json/);
	}, 40_000);

	test("a page is shown to the user as a picture; the model gets its title, its address, and what is wrong on a page of this computer", async () => {
		await hand.use("open", { url: web.at("/more") });
		const { ok, text, files = [], show } = await hand.whole("show", { url: web.at("/") });
		expect([ok, text, hand.needs]).toEqual([true, `The user sees it in the chat: Made up, ${web.at("/")}`, []]);
		expect(show).toEqual({ caption: "Made up", url: web.at("/") });
		expect([...readFileSync(files[0]).subarray(0, 2)]).toEqual([0xff, 0xd8]);
		// The model's own page is still the one before, and no screen lists the other one.
		expect(await hand.use("read")).toContain("More of it");
		await until(() => hand.tabs.pages.size === 1);
		expect((await hand.whole("show", { url: web.at("/wrong"), caption: "Not yet right" })).show?.caption).toBe("Not yet right");
		expect(await hand.use("show", { url: web.at("/wrong") })).toContain("What went wrong on it:\n- Console, error: Bad");
		// A page of others tells nothing of that, and one in the user's network asks nothing, as the model sees nothing of it.
		expect(await hand.use("show", { url: web.at("/wrong", "shop.example") })).not.toContain("wrong on it");
		await hand.use("show", { url: web.at("/", "router.lan") });
		expect(hand.needs).toEqual([]);
		// A file has what lies beside it; one outside of the folder asks, as reading it does.
		writeFileSync(join(hand.folder, "tea.js"), "document.title = 'From beside'");
		writeFileSync(join(hand.folder, "tea.html"), "<script src=tea.js></script>");
		expect(await hand.use("show", { url: "tea.html" })).toContain("From beside, file://");
		expect(hand.needs).toEqual([]);
		const other = join(tempFolder(), "other.html");
		writeFileSync(other, "<title>Other</title>");
		expect((await hand.refused("show", { url: other }))[0]).toContain("outside of the session's folder");
		expect(await fault(hand.use("show", { url: web.at("/tea.csv") }))).toContain("a download and no page");
		await until(() => hand.tabs.pages.size === 1);
	}, 60_000);

	test("frames are read and clicked, also those of another site", async () => {
		const text = await hand.use("open", { url: web.at("/frames") });
		const far = /\[(\d+)\] button "Press me on 127\.0\.0\.1"/.exec(text)?.[1];
		expect(text).toContain("Outside");
		expect(await hand.use("act", { action: "click", target: "Press me on localhost" })).toContain("Pressed localhost");
		expect(await hand.use("act", { action: "click", target: far })).toContain("Pressed 127.0.0.1");
	}, 40_000);

	test("a new window is followed, and there can't be many", async () => {
		await hand.use("open", { url: web.at("/windows") });
		const text = await hand.use("act", { action: "click", target: "New tab" });
		expect(text).toContain("More of it");
		expect(text).toContain("in a new window");
		expect(await hand.use("act", { action: "close" })).toContain("New window");
		const first = hand.tabs.current("one");
		for (let n = 0; n < 12; n++) await first?.run("open('/more'); 1");
		await until(() => first?.news.length);
		expect(hand.tabs.pages.size).toBeLessThan(11);
		let last = "";
		while (hand.tabs.pages.size > 1) last = await hand.use("act", { action: "close" });
		expect(last).toContain("one more window");
	}, 40_000);

	test("a download is kept under a safe name", async () => {
		await hand.use("open", { url: web.at("/load") });
		let text = await hand.use("act", { action: "click", target: "Get it" });
		// On a busy computer its end comes only with a later look.
		await until(async () => text.includes("Downloaded: ") || (text += await hand.use("read")).includes("Downloaded: "));
		const path = /Downloaded: (.*?) \(7 bytes\)/.exec(text)?.[1] ?? text;
		expect(path).toMatch(/[\\/]tea list\.csv$|[\\/]_?tea list\.csv$/);
		expect(readFileSync(path, "utf8")).toBe("green;2");
		text = await hand.use("open", { url: web.at("/tea.csv") });
		await until(async () => text.includes("Downloaded: ") || (text += await hand.use("read")).includes("Downloaded: "));
	}, 40_000);

	test("a question box doesn't hold up the page: no, or yes when the call says so", async () => {
		await hand.use("open", { url: web.at("/asks") });
		const text = await hand.use("act", { action: "click", target: "Ask" });
		for (const part of ["it was no", 'said: "Hello"', 'asked: "Sure?". It got a no']) expect(text).toContain(part);
		expect(await hand.use("act", { action: "click", target: "Ask", accept: true })).toContain("it was yes");
	}, 40_000);

	test("a page that hangs is freed, and one that never comes is given up by a stop", async () => {
		await hand.use("open", { url: web.at("/hangs") });
		expect(await fault(hand.use("act", { action: "click", target: "Hang" }))).toContain("was stopped");
		expect(await hand.use("read")).toContain("Still here");
		const context = hand.context();
		const waits = fault(hand.use("open", { url: web.at("/silent") }, context));
		setTimeout(() => context.stop(), 300);
		expect(await waits).toBe("Stopped.");
		expect(await hand.use("open", { url: web.at("/more") })).toContain("More of it");
		expect(await fault(hand.use("open", { url: "http://localhost:47111" }))).toContain("nothing answers there");
	}, 40_000);

	test("a page that hangs doesn't hold up the next one, in the same place and still signed in", async () => {
		await hand.use("open", { url: web.at("/more") }, hand.context("two"));
		for (const go of ["open", "back", "reload"]) {
			await hand.use("open", { url: web.at("/more") });
			await hand.use("open", { url: web.at("/hangs") });
			const page = hand.tabs.current("one");
			await page?.run("document.cookie = 'signed=in; max-age=600'; setTimeout(() => { for (;;); }, 50); 1");
			await new Promise((done) => setTimeout(done, 300));
			if (go === "open") await hand.use("open", { url: web.at("/more?next") });
			else await (go === "back" ? page?.history(-1) : page?.reload());
			await page?.settle();
			const text = await hand.use("read");
			expect(text).toContain(go === "reload" ? "Still here" : "More of it");
			expect(page?.crashed).toBe(false);
			expect(await hand.use("run", { script: "document.cookie" })).toContain("signed=");
			expect(hand.tabs.current("one")).toBe(page);
		}
		// Another session's page of the same site goes on.
		expect(await hand.use("read", {}, hand.context("two"))).toMatch(/More of it[^]*Nothing went wrong/);
	}, 60_000);

	test("what lies over a button is named", async () => {
		await hand.use("open", { url: web.at("/covered") });
		expect(await fault(hand.use("act", { action: "click", target: "Under" }))).toContain('lies over it: "Accept cookies"');
	}, 40_000);
});
