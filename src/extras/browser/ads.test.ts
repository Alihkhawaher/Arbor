import { afterAll, beforeAll, beforeEach, describe, expect, test } from "bun:test";
import type { IncomingMessage, ServerResponse } from "node:http";
import { fits } from "../../api";
import { until } from "../testing.test";
import { networkOf, SETTINGS } from "./ads";
import { Hand, MadeUpWeb } from "./testing.test";

test("which requests are ads", () => {
	const ad = (url: string, page = "https://news.example/a", on: unknown = true, kept: string[] = []) => !!networkOf(url, page, (key) => (key === "browser.ads" ? on : kept) as boolean | string[]);
	expect(ad("https://securepubads.g.doubleclick.net/tag.js")).toBe(true);
	expect(ad("https://doubleclick.net/x")).toBe(true);
	expect(ad("https://AD.DoubleClick.net.:8443/x")).toBe(true);
	// Only the address itself counts, not what stands in it.
	expect(ad("https://notdoubleclick.net/x")).toBe(false);
	expect(ad("https://doubleclick.net.example/x")).toBe(false);
	expect(ad("https://news.example/go?to=https://ad.doubleclick.net/x")).toBe(false);
	// A firm that has ads and consent questions: only its ads go.
	for (const host of ["api.w.inmobi.com", "sync.inmobi.com"]) expect(ad(`https://${host}/x`)).toBe(true);
	for (const host of ["cmp.inmobi.com", "api.cmp.inmobi.com", "www.inmobi.com"]) expect(ad(`https://${host}/x`)).toBe(false);
	// Google's tools for ads show some; its other pages go without.
	for (const page of ["https://ads.google.com/aw/ads", "https://admanager.google.com/1#home"]) expect(ad("https://tpc.googlesyndication.com/x", page)).toBe(false);
	for (const page of ["https://www.google.com/search", "https://ads.google.com.example/"]) expect(ad("https://tpc.googlesyndication.com/x", page)).toBe(true);
	// The user's own pages, a network's own, and what the user has said.
	for (const page of ["http://localhost:3000/", "file:///C:/page.html", "http://192.168.1.4/", "http://printer/", "http://shop.lan/", "http://wiki.corp/", "https://www.doubleclick.net/"]) expect(ad("https://ad.doubleclick.net/x", page)).toBe(false);
	expect(ad("https://ad.doubleclick.net/x", undefined, false)).toBe(false);
	for (const kept of ["news.example", "www.news.example", "https://news.example/some/page", "example"]) expect(ad("https://ad.doubleclick.net/x", undefined, true, [kept])).toBe(false);
	for (const kept of ["ws.example", "other.example", "no address at all"]) expect(ad("https://ad.doubleclick.net/x", undefined, true, [kept])).toBe(true);
	for (const setting of SETTINGS) expect(fits(setting, setting.default)).toBe(true);
});

describe("a page with ads", () => {
	/** What was fetched, as "host/path". */
	const got: string[] = [];
	const say = (type: string, body: string) => (ask: IncomingMessage, answer: ServerResponse) => {
		got.push(`${ask.headers.host?.split(":")[0]}${ask.url}`);
		answer.writeHead(200, { "content-type": type }).end(body);
	};
	const web: MadeUpWeb = new MadeUpWeb({
		"/": `<!doctype html><title>News</title><h1>News</h1><button onclick="this.after(' was read')">Read on</button><script>
			const add = (tag, host, path) => document.body.append(Object.assign(document.createElement(tag), { src: "http://" + host + ":" + location.port + path }));
			add("iframe", "ad.doubleclick.net", "/frame"); add("script", "ad.doubleclick.net", "/script"); add("img", "ad.doubleclick.net", "/picture");
			add("iframe", "far.example", "/there"); add("iframe", "doubleclick.net.example", "/frame"); add("script", "far.example", "/script?doubleclick.net");</script>`,
		"/there": (_, answer) => void answer.writeHead(302, { location: `http://ad.doubleclick.net:${web.port}/frame?led` }).end(),
		/** A page whose frames still load, for good, as they are taken away or as it is left itself. */
		"/loads": `<!doctype html><title>Loads</title><div id=box></div><button onclick="box.innerHTML = ''; this.after(' are away')">Away</button><a href="/empty">Go on</a><script>
			const add = () => { for (const host of ["one", "two", "three"]) box.append(Object.assign(document.createElement("iframe"), { src: "http://" + host + ".example:" + location.port + "/pictures" })) }</script>`,
		"/pictures": '<!doctype html><img src="/never?1"><img src="/never?2">', "/never": () => {},
		"/works": "<!doctype html><title>Works</title><script>new Worker('/worker.js')</script>",
		"/worker.js": (_, answer) => void answer.writeHead(200, { "content-type": "text/javascript" }).end(`
			const ask = (host) => fetch("http://" + host + ":" + location.port + "/frame?worker", { mode: "no-cors" }).catch(() => {}); ask("ad.doubleclick.net").then(() => ask("far.example"));`),
		"/empty": "<!doctype html>", "/frame": say("text/html", "<!doctype html><p>Buy shoes"), "/script": say("text/javascript", "document.body.append(' Script ran.')"), "/picture": say("image/png", ""),
	});
	const hand = new Hand();
	beforeAll(() => web.open());
	afterAll(async () => {
		await Promise.race([hand.tabs.end(), new Promise((done) => setTimeout(done, 4_000))]);
		web.close();
	});
	beforeEach(() => {
		Object.assign(hand.host.settings, { "browser.ads": true, "browser.adsShown": [] });
		got.length = 0;
	});
	/** What the browser still loads, as far as Arbor knows: for that it waits. */
	const open = () => hand.tabs.current("one")?.requests.filter(({ took }) => took === undefined).map(({ url }) => new URL(url).pathname);
	const ads = () => got.filter((one) => one.startsWith("ad.doubleclick.net")).sort();
	const ALL = ["/frame", "/frame?led", "/picture", "/script"].map((path) => `ad.doubleclick.net${path}`);

	test("goes without them, and the model hears it once", async () => {
		const said = await hand.use("open", { url: web.at("/", "news.example") });
		expect(ads()).toEqual([]);
		expect(open()).toEqual([]);
		expect(got.sort()).toEqual(["doubleclick.net.example/frame", "far.example/script?doubleclick.net"]);
		expect(said).toContain("Arbor left out what this page wanted from ad networks (doubleclick.net): no fault of the page.");
		// Nothing of it is a fault, and no word of the browser's own stands in their place.
		expect(said).not.toMatch(/failed|blocked|refused/i);
		expect(said.match(/Buy shoes/g)?.length).toBe(1);
		const again = await hand.use("act", { action: "click", target: "Read on" });
		expect(again).toContain("was read");
		expect(again).not.toContain("Arbor left out");
		expect(await hand.use("read", { what: "network" })).toMatch(/GET left out \(ad\) Script/);
		expect(await hand.use("open", { url: web.at("/?2", "news.example") })).not.toContain("Arbor left out");
	}, 60_000);

	test("what a frame still loads as it is taken away, or as the page is left, isn't waited for", async () => {
		for (const [name, then] of [["Away", "are away"], ["Go on", "/empty"]]) {
			await hand.use("open", { url: web.at("/loads", "news.example") });
			await hand.tabs.current("one")?.run("add()");
			await until(() => open()?.filter((path) => path === "/never").length === 6);
			expect(await hand.use("act", { action: "click", target: name })).toContain(then);
			expect(open()).toEqual([]);
		}
	}, 60_000);

	test("a worker's script isn't waited for once it is there, and the worker runs, without ads too", async () => {
		await hand.use("open", { url: web.at("/works", "news.example") });
		expect(open()).toEqual([]);
		for (let tries = 0; tries < 100 && !got.includes("far.example/frame?worker"); tries++) await new Promise((done) => setTimeout(done, 20));
		expect(got).toEqual(["far.example/frame?worker"]);
		expect(await hand.use("read", { what: "network" })).toMatch(/GET came Script/);
	}, 60_000);

	test("keeps them where the user wants that, and a network's own page opens", async () => {
		for (const settings of [{ "browser.ads": false }, { "browser.adsShown": ["news.example"] }]) {
			Object.assign(hand.host.settings, { "browser.ads": true }, settings);
			got.length = 0;
			expect(await hand.use("open", { url: web.at("/", "news.example") })).not.toContain("Arbor left out");
			expect(ads()).toEqual(ALL);
		}
		Object.assign(hand.host.settings, { "browser.ads": true, "browser.adsShown": [] });
		got.length = 0;
		await hand.use("open", { url: web.at("/") });
		expect(ads()).toEqual(ALL);
		expect(await hand.use("open", { url: web.at("/frame", "ad.doubleclick.net") })).toContain("Buy shoes");
	}, 60_000);
});
