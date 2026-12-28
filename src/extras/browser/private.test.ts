import { afterAll, beforeAll, expect, test } from "bun:test";
import { existsSync, readdirSync } from "node:fs";
import { request } from "node:http";
import { join } from "node:path";
import { until } from "../testing.test";
import { fault, Hand, inBrowser, MadeUpWeb } from "./testing.test";
import { Way } from "./way";

const hits: string[] = [];
const hit = (name: string) => (_: unknown, answer: any) => (hits.push(name), answer.writeHead(200, { "access-control-allow-origin": "*" }).end("in here"));
const web: MadeUpWeb = new MadeUpWeb({
	"/": "<title>Shop</title><p>Tea</p><a href='/more' target=_blank>New tab</a><a href='/tea.csv' download>Get it</a>",
	"/more": "<p>More",
	"/login": (_, answer) => answer.writeHead(200, { "content-type": "text/html", "set-cookie": "who=ann" }).end("<p>In</p>"),
	"/who": (ask, answer) => answer.writeHead(200, { "content-type": "text/html" }).end(`<p>Cookie: ${ask.headers.cookie ?? "none"}`),
	"/tea.csv": (_, answer) => answer.writeHead(200, { "content-disposition": "attachment; filename=tea.csv" }).end("green;2"),
	"/on": (_, answer) => answer.writeHead(302, { location: web.at("/hit", "localhost") }).end(),
	"/hit": hit("page"), "/fetch": hit("fetch"), "/image": hit("image"), "/worker": hit("worker"), "/socket": hit("socket"), "/frame": hit("frame"), "/name": hit("name"),
	"/framed": (_, answer) => answer.writeHead(200, { "content-type": "text/html" }).end(`<iframe src="${web.at("/frame", "127.0.0.1")}"></iframe>`),
	"/reaches": (_, answer) => {
		const at = (path: string, host = "localhost") => web.at(path, host);
		answer.writeHead(200, { "content-type": "text/html" }).end(`<p id=p>Waits</p><img src="${at("/image")}"><script>
			const work = new Worker(URL.createObjectURL(new Blob(["fetch('${at("/worker")}', { mode: 'no-cors' }).then(() => 0, () => 0).then(() => postMessage(1))"])));
			const socket = new WebSocket("${at("/socket").replace("http", "ws")}");
			Promise.all([fetch("${at("/fetch")}").then((got) => got.text(), () => "no way"), fetch("${at("/name", "inside.example")}").then((got) => got.text(), () => "no way"),
				new Promise((done) => (work.onmessage = done)), new Promise((done) => (socket.onclose = done))]).then(([one, two]) => (p.textContent = "Got: " + one + ", " + two))</script>`);
	},
});

inBrowser("the private browser of Secure", () => {
	const hand = new Hand();
	const secure = (session = "one", more = {}) => hand.context(session, { asking: "secure", ...more });
	const shop = (path: string) => web.at(path, "shop.example");
	const now = async () => (await hand.tabs.browser.pages()).map(({ session, incognito }) => [session, incognito ?? false]);
	beforeAll(() => web.open());
	afterAll(async () => (await hand.tabs.end(), web.close()));

	test("it has no sign-ins of the others, each session its own, and all is gone with its page", async () => {
		await hand.use("open", { url: shop("/login") });
		await hand.use("open", { url: shop("/login") }, secure("two"));
		expect(await now()).toEqual([["one", false], ["two", true]]);
		expect(await hand.use("open", { url: shop("/who") }, secure("two"))).toContain("Cookie: who=ann");
		const kept = hand.kept.length;
		expect(await hand.use("open", { url: shop("/who") }, secure("three"))).toContain("Cookie: none");
		expect(hand.kept.length).toBe(kept); // The memory hears nothing of it.
		hand.tabs.current("two")?.close();
		await until(() => !hand.tabs.current("two"));
		expect(await hand.use("open", { url: shop("/who") }, secure("two"))).toContain("Cookie: none");
		expect(await hand.use("open", { url: shop("/who") })).toContain("Cookie: who=ann");
		// To Secure: the usual page closes.
		hand.tabs.suit(secure().session);
		await until(() => !hand.tabs.current("one"));
	}, 60_000);

	test("this computer, its network and files are refused, whatever was allowed; a page that leads there isn't shown", async () => {
		const context = secure();
		for (const url of [web.at("/hit"), web.at("/hit", "127.0.0.1"), web.at("/hit", "router.lan"), "http://192.168.1.1/", join(hand.folder, "a.html")]) {
			context.host.yes.add(`one browser:${URL.canParse(url) ? new URL(url).host : ""}`);
			const { needs = [] } = await hand.tools.tools[0].check({ url }, context);
			expect([url, needs.map(({ beyond }) => beyond)]).toEqual([url, [true]]);
		}
		expect((await hand.tools.tools[0].check({ url: shop("/") }, context)).needs).toEqual([]);
		expect((await hand.refused("show", { url: web.at("/hit", "router.lan") }, context)).length).toBe(1);
		expect(await hand.refused("show", { url: shop("/") }, context)).toEqual([]);
		expect(await hand.use("open", { url: shop("/on") }, context)).toContain("The session is in Secure, so you don't see it.");
		expect(hits).toEqual([]);
	}, 60_000);

	test("nothing in a page gets there either: requests, pictures, frames, workers, sockets, and a name that leads there", async () => {
		await hand.use("open", { url: shop("/reaches") }, secure());
		expect(await hand.use("act", { action: "wait", text: "Got:" }, secure())).toContain("Got: no way, no way");
		expect(await hand.use("open", { url: shop("/framed") }, secure())).toContain("you don't see it");
		expect(hits).toEqual([]);
	}, 60_000);

	test("a window of the page is private too, nothing is downloaded, and all close when the choice or the switch changes", async () => {
		await hand.use("open", { url: shop("/") }, secure());
		expect(await hand.use("act", { action: "click", target: "Get it" }, secure())).toContain("tea.csv wasn't downloaded: a private page keeps no files.");
		expect(existsSync(hand.tabs.loaded) ? readdirSync(hand.tabs.loaded) : []).toEqual([]);
		await hand.use("act", { action: "click", target: "New tab" }, secure());
		const own = async () => (await now()).filter(([session]) => session === "one");
		await until(async () => (await own()).length === 2);
		expect(await own()).toEqual([["one", true], ["one", true]]);
		// Right after the switch, before they are gone, they are nobody's to use.
		expect(await fault(hand.use("read", {}, hand.context()))).toContain("No page is open");
		hand.tabs.suit({ ...secure().session, asking: "auto" });
		await until(async () => !(await own()).length);
		await hand.use("open", { url: shop("/") }, secure());
		hand.tabs.suit({ ...secure().session, web: false });
		expect((await own()).length).toBe(1);
		hand.tabs.suit({ ...secure().session, browser: false });
		await until(async () => !(await own()).length);
	}, 60_000);
});

test("the way out alone: only to the internet, for pages and for lines that it can't read", async () => {
	const inner = new MadeUpWeb({ "/": "Hello" });
	await inner.open();
	const to: string[] = [];
	const { connect } = await import("node:net");
	const way = new Way(async (name) => [{ address: name.startsWith("in") ? "::ffff:10.0.0.5" : "93.184.216.34", family: name.startsWith("in") ? 6 : 4 }], ({ host, port }) => (to.push(`${host}:${port}`), connect(inner.port, "127.0.0.1")));
	const { port } = new URL(await way.open());
	const ask = (path: string, method = "GET") => new Promise<number>((done, fail) => {
		const asked = request({ host: "127.0.0.1", port, path, method, headers: { host: "x" } }, (answer) => (answer.resume(), done(answer.statusCode ?? 0)));
		asked.on("connect", (answer, socket) => (socket.destroy(), done(answer.statusCode ?? 0))).on("error", fail).end();
	});
	expect([await ask("http://shop.example/"), await ask("shop.example:443", "CONNECT")]).toEqual([200, 200]);
	for (const host of ["localhost:1", "127.0.0.1:1", "2130706433:1", "[::1]:1", "192.168.1.1:1", "router.lan:1", "inside.example:1"])
		expect([host, await ask(`http://${host}/`), await ask(host, "CONNECT")]).toEqual([host, 502, 502]);
	expect(to).toEqual(["shop.example:80", "shop.example:443"]);
	await way.close();
	inner.close();
});
