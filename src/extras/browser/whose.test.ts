import { afterAll, beforeAll, beforeEach, expect, test } from "bun:test";
import { existsSync, mkdirSync, readdirSync, utimesSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { madeUpSession, tempFolder } from "../../testing";
import { until } from "../testing.test";
import { fault, Hand, inBrowser, MadeUpWeb } from "./testing.test";

const page = (body: string) => `<!doctype html><title>Made up</title>${body}`;
const FORM = `<form method=post action="/order"><input name=what value=tea><button>Send it</button></form>`;
const frame = (where: string) => page(`<iframe id=in></iframe><script>document.getElementById("in").src = "http://" + location.search.slice(1) + ":" + location.port + "${where}"</script>`);
const web: MadeUpWeb = new MadeUpWeb({
	"/": page("<p>Own"),
	"/shop": page(`${FORM}<form method=post action="/order"><button>Buy now</button></form><button onclick="this.after(' done')">Turn</button>
		<button onclick="this.after(' held')" onmousedown="location = 'http://news.example:' + location.port + '/shop'">Slip</button>`),
	"/order": page("<p>Thanks"),
	/** Its own window sends it to an empty page and writes into that. */
	"/evil": page(`<button onclick="const made = window.open(''); made.eval('setTimeout(() => { opener.location = \\'about:blank\\'; setTimeout(() => { opener.document.write(\\'<button>Buy it</button>\\'); opener.document.close(); close() }, 200) })')">Read on</button>`),
	"/inner": page(`<button onclick="const made = window.open(''); made.document.write('<button>Buy it</button>'); made.document.close()">A window</button>
		<button onclick="open('', '_blank', 'noopener')">Alone</button><button onclick="top.location = 'about:blank'">Up</button><button onclick="location = 'data:text/html,<button>Buy it</button>'">Itself</button>`),
	"/around": frame("/inner"),
	/** A `blob:` that a frame in a sandbox made. */
	"/hidden": page(`<iframe sandbox="allow-scripts" srcdoc="<script>location = URL.createObjectURL(new Blob(['<button>Buy it</button>'], { type: 'text/html' }))</script>"></iframe>`),
	"/apart": page(`<iframe sandbox="allow-scripts allow-popups allow-top-navigation" src="/inner"></iframe>`),
	"/load": page(`<a href="/tea.csv" download>Get it</a>`),
	"/tea.csv": (_, answer) => answer.writeHead(200, { "content-type": "text/csv", "content-disposition": "attachment" }).end("green;2"),
	"/loud": page(`<script>for (let n = 0; n < 8; n++) console.error("form-data; name=\\"a\\" ".repeat(20_000))</script>`),
});

inBrowser("whose a page is", () => {
	const hand = new Hand();
	beforeAll(() => web.open());
	beforeEach(() => void (web.got.length = 0));
	afterAll(async () => {
		// Bun gives this five seconds. A browser that takes longer goes with the program.
		await Promise.race([hand.tabs.end(), new Promise((done) => setTimeout(done, 4_000))]);
		web.close();
	});
	const now = () => hand.tabs.current("one");
	const click = (target: string) => hand.use("act", { action: "click", target });
	const open = (path: string, host?: string) => hand.use("open", { url: web.at(path, host) });
	const buying = async () => {
		await until(async () => (await hand.use("read")).includes("Buy it"));
		return hand.refused("act", { action: "click", target: "Buy it" });
	};
	const asks = (place: string) => [`Uses ${place} in your name`, `May buy or pay something on ${place}: "Buy it"`];
	const closeWindows = async () => {
		for (const page of [...hand.tabs.pages.values()].slice(1)) page.close();
		await until(() => hand.tabs.pages.size === 1);
	};
	const HIDES = "a page that hides whose it is";

	test("an empty page that a site moved itself to is still the site's, also after going back to it", async () => {
		await open("/evil", "shop.example");
		await click("Read on");
		await until(() => now()?.url === "about:blank" && hand.tabs.pages.size === 1);
		const shop = `shop.example:${web.port}`;
		expect(await buying()).toEqual(asks(shop));
		await now()?.go(web.at("/", "news.example"));
		await now()?.history(-1);
		await until(() => now()?.whose().startsWith("http://shop.example"));
		expect((await hand.refused("run", { script: "document.body.append('x')" }))[0]).toBe(`Uses ${shop} in your name`);
		// The one that Arbor opens itself is nobody else's.
		await hand.use("open", { url: "about:blank" });
		expect(await hand.refused("run", { script: "document.body.append('x')" })).toEqual([]);
	}, 60_000);

	test("a window is of the frame that opened it, and an empty page of the frame that moved it there", async () => {
		const shop = `shop.example:${web.port}`;
		await open("/around?shop.example");
		await click("A window");
		expect(await buying()).toEqual(asks(shop));
		await closeWindows();
		await click("Alone");
		await until(() => hand.tabs.pages.size === 2);
		expect((await hand.refused("run", { script: "document.body.append('x')" }))[0]).toBe(`Uses ${shop} in your name`);
		await closeWindows();
		await click("Up");
		await until(() => now()?.url === "about:blank");
		expect((await hand.refused("run", { script: "document.body.append('x')" }))[0]).toBe(`Uses ${shop} in your name`);
	}, 60_000);

	test("what can't be told is a strange site, and no yes to it lasts", async () => {
		await open("/apart", "shop.example");
		await click("Up");
		await until(() => now()?.url === "about:blank");
		const { needs } = await hand.whole("run", { script: "document.body.append('x')" }, hand.context()).then(() => hand);
		expect(needs.map(({ why }) => why)).toEqual([`Uses ${HIDES} in your name`, `May send or change something on ${HIDES}: the script below`]);
		expect(needs[0].again).toBeUndefined();
		// The browser says of these only that their origin is "null", also in the user's own page.
		for (const path of ["/around?shop.example", "/around?localhost"]) {
			await open(path);
			await click("Itself");
			expect((await buying()).slice(-2)).toEqual(asks(HIDES));
		}
		await open("/hidden", "shop.example");
		expect((await buying()).slice(-2)).toEqual(asks(HIDES));
	}, 60_000);

	test("a page that moves between the question and the click gets nothing", async () => {
		await open("/shop", "shop.example");
		const one = now();
		if (!one) throw new Error("No page");
		const element = await one.find("Send it");
		one.mean();
		await one.run(`location.href = "${web.at("/shop", "news.example")}"; 1`);
		await until(() => one.url.includes("news.example"));
		expect(await fault(one.type("x", null))).toContain("has changed since");
		expect(await fault(one.click(element))).not.toContain("It went well");
		one.done();
		// Moved by the first press, it gets no second one.
		await open("/shop", "shop.example");
		await hand.whole("act", { action: "double_click", target: "Slip" }).catch(() => {});
		await until(() => one.url.includes("news.example"));
		expect(web.got).toEqual([]);
	}, 60_000);

	test("a reload that would send a form again asks as the form did, and never in Plan", async () => {
		const reload = async (more = {}) => (await hand.tools.tools.find(({ name }) => name === "browser_act")?.check({ action: "reload" }, hand.context("one", more)))!;
		const shop = `shop.example:${web.port}`;
		await open("/shop", "shop.example");
		expect(await reload()).toMatchObject({ inPlan: true, needs: [] });
		for (const [target, why] of [["Send it", "Sends something to"], ["Buy now", "May buy or pay something on"]]) {
			await open("/shop", "shop.example");
			await click(target);
			for (const asking of ["auto", "bypass"]) {
				const { inPlan, needs = [] } = await reload({ asking });
				expect(needs.at(-1)?.final).toBe(target === "Buy now" ? true : undefined);
				expect(typeof inPlan).toBe("string");
				expect(needs.at(-1)).toMatchObject({ why: `${why} ${shop}: "the form that led to this page, once more"`, always: true });
				const script = (await hand.tools.tools.find(({ name }) => name === "browser_run")?.check({ script: "location.reload()" }, hand.context("one", { asking })))?.needs ?? [];
				expect(script.at(-1)).toMatchObject({ why: `${why} ${shop}: the script below`, always: true });
			}
		}
		// Back and forward show what the browser kept.
		expect(web.got.length).toBe(2);
		await hand.use("act", { action: "back" });
		await hand.use("act", { action: "forward" });
		expect(web.got.length).toBe(2);
		expect(typeof (await reload()).inPlan).toBe("string");
		// One that was judged as a plain reload doesn't send the form that came meanwhile.
		await open("/shop", "shop.example");
		expect(await fault(hand.whole("act", { action: "reload" }, hand.context(), async () => {
			await now()?.run("document.forms[0].submit(); 1");
			await until(() => now()?.url.endsWith("/order"));
			await now()?.settle();
		}))).toContain("has changed since");
		expect(web.got.length).toBe(3);
		await hand.use("act", { action: "reload" });
		expect(web.got.length).toBe(4);
		await open("/shop");
		await click("Send it");
		expect(typeof (await reload()).inPlan).toBe("string");
	}, 60_000);

	test("what was given in a turn with words from elsewhere ends with them; Bypass asks for none of it", async () => {
		const file = join(tempFolder(), "a.html");
		writeFileSync(file, "<p>Outside");
		const at = { url: pathToFileURL(file).href };
		const bypass = hand.context("one", { asking: "bypass" });
		const foreign = { ...hand.context(), foreign: true };
		for (const more of [{}, { foreign: true }]) for (const url of [at.url, web.at("/", "router.lan")]) expect(await hand.refused("open", { url }, { ...bypass, ...more })).toEqual([]);
		expect(await hand.refused("open", at, foreign)).toEqual([`Opens ${file}, outside of the session's folder`]);
		expect((await hand.refused("open", { url: web.at("/", "router.lan") }, foreign)).length).toBe(1);
		await hand.whole("open", at, foreign);
		expect(await hand.refused("open", at, foreign)).toEqual([]);
		expect((await hand.refused("open", at, hand.context())).length).toBe(1);
		hand.tools.turnEnded("one", [{ id: 1, at: 1, type: "message", from: { by: "user" }, text: "x", files: [] }]);
		expect((await hand.refused("open", at, foreign)).length).toBe(1);
	}, 60_000);

	test("a page gets nothing from another computer without a yes", async () => {
		const { folder } = hand;
		writeFileSync(join(folder, "page.html"), `<p>Own file<img src="own.svg"><img src="file://127.0.0.1/none/a.png"><iframe src="file://127.0.0.1/none/b.html"></iframe>`);
		writeFileSync(join(folder, "own.svg"), `<svg xmlns="http://www.w3.org/2000/svg" width="9" height="9"/>`);
		const text = await hand.use("open", { url: "page.html" });
		expect(text).toContain("Own file");
		expect(text).toContain("leads to another computer. It wasn't fetched");
		const far = now()?.requests.filter(({ url }) => url.startsWith("file://127")) ?? [];
		expect(far.length).toBe(2);
		for (const { failed } of far) expect(failed).toMatch(/inspector|BLOCKED_BY_CLIENT/i);
		expect(now()?.requests.find(({ url }) => url.endsWith("own.svg"))?.failed).toBeUndefined();
	}, 60_000);

	test("downloads are the session's, and go with it", async () => {
		const three = hand.context("three");
		await hand.use("open", { url: web.at("/load") }, three);
		await hand.use("act", { action: "click", target: "Get it" }, three);
		const folder = join(hand.tabs.loaded, "three");
		await until(() => existsSync(folder) && readdirSync(folder).length);
		expect(readdirSync(folder)).toEqual(["tea.csv"]);
		hand.tabs.forget("three");
		expect(existsSync(folder)).toBe(false);
		// What a crash left behind goes at a later start; the user's own files stay.
		const long = new Date(Date.now() - 2 * 86_400_000);
		for (const name of ["gone", "here"]) {
			mkdirSync(join(hand.tabs.loaded, name));
			utimesSync(join(hand.tabs.loaded, name), long, long);
		}
		writeFileSync(join(hand.tabs.loaded, "mine.csv"), "x");
		utimesSync(join(hand.tabs.loaded, "mine.csv"), long, long);
		hand.tools.tidy([madeUpSession({ id: "here" })]);
		expect(readdirSync(hand.tabs.loaded).sort()).toEqual(["here", "mine.csv"]);
	}, 60_000);

	test("a page can't hold up the program with what it writes to its console", async () => {
		await open("/");
		const start = performance.now();
		await open("/loud");
		expect(performance.now() - start).toBeLessThan(4_000);
	}, 60_000);
});
