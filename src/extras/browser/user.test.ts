import { afterAll, beforeAll, expect, test } from "bun:test";
import { existsSync, mkdirSync, readdirSync, readFileSync, utimesSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import type { Item } from "../../api";
import { madeUpSession, tempFolder } from "../../testing";
import { until } from "../testing.test";
import { HAND } from "./page";
import { BrowserTools } from "./tools";
import { fault, Hand, inBrowser, web } from "./testing.test";

inBrowser("the user and the browser", () => {
	const hand = new Hand();
	beforeAll(() => web.open());
	afterAll(async () => {
		// Bun gives this five seconds. A browser that takes longer goes with the program.
		await Promise.race([hand.tabs.end(), new Promise((done) => setTimeout(done, 4_000))]);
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
		expect(await why("act", { action: "click", target: "Checkout" })).toEqual([uses, "May true never"]);
		for (const target of ["This one", "Delete"]) expect(await why("act", { action: "click", target })).toEqual([uses, "Sends true session"]);
		expect(await why("act", { action: "click", target: "Read on" })).toEqual([uses]);
		await hand.use("open", { url: web.at("/shop", "shop.example") });
		await hand.tabs.current("one")?.run(`document.querySelector("x-field").shadowRoot.querySelector("input").focus()`);
		expect(await hand.refused("act", { action: "press", text: "Enter" })).toContain(`Sends something to shop.example:${web.port}: "deep"`);
		expect(await why("act", { action: "type", target: "Search", text: "tea", submit: true })).toEqual([uses]);
		expect(await why("act", { action: "click", target: "Send it" })).toEqual([uses, "Sends true session"]);
		expect(await why("act", { action: "type", target: "[name=what]", text: "milk", submit: true })).toEqual([uses, "Sends true session"]);
		expect(await why("act", { action: "click", target: "Buy now" })).toEqual([uses, "May true never"]);
		expect(await why("run", { script: "fetch('/more').then((r) => r.status)" })).toEqual([uses, "May false session"]);
		expect(await why("run", { script: "document.title" })).toEqual([uses]);
		expect(await why("run", { script: "document.body.innerText.includes('Buy now')" })).toEqual([uses]);
		for (const script of ["window.app?.deleteItem(5)", "window.app = 5", "document.querySelector('button').click()"]) {
			expect(await why("run", { script })).toEqual([uses, "May false session"]);
			expect(hand.needs.at(-1)?.again).toEqual({ keys: [`browser.script:shop.example:${web.port}`], label: `for scripts on shop.example:${web.port} in this session`, until: "session" });
		}
		await hand.use("open", { url: web.at("/more") });
		await hand.use("run", { script: `fetch("${web.at("/more", "news.example")}").catch(() => 1); 2` });
		expect(hand.needs.map(({ why }) => why)).toEqual([`Sends something to news.example:${web.port}: the script below`]);
		expect(await why("act", { action: "scroll", text: "down" })).toEqual([]);
	}, 40_000);

	test("all that clicks is judged: typing, checking and keys with a target too", async () => {
		await hand.use("open", { url: web.at("/shop", "shop.example") });
		const buys = async (args: Record<string, unknown>) => (await hand.refused("act", args)).some((why) => why.startsWith("May buy"));
		for (const action of ["click", "double_click", "check", "uncheck"]) expect([action, await buys({ action, target: "Buy now" })]).toEqual([action, true]);
		expect(await buys({ action: "type", target: "Buy now", text: "x" })).toBe(true);
		expect(await buys({ action: "press", target: "Buy now", text: "Escape" })).toBe(true);
		expect(await buys({ action: "right_click", target: "Buy now" })).toBe(false);
		await hand.tabs.current("one")?.run(`[...document.querySelectorAll("button")].find((el) => el.textContent === "Buy now").focus(); 1`);
		for (const text of ["Enter", "Control+Enter", "shift + return", "Space", "Control+Space"]) expect([text, await buys({ action: "press", text })]).toEqual([text, true]);
		expect(await buys({ action: "type", text: "a b" })).toBe(true);
		expect(await buys({ action: "press", text: "Tab" })).toBe(false);
		await hand.tabs.current("one")?.run(`document.querySelector("[name=what]").focus(); 1`);
		expect(await hand.refused("act", { action: "press", text: "Control+Enter" })).toContain(`Sends something to shop.example:${web.port}: "what"`);
		// A line's end in a text is no Enter.
		const sent = web.got.length;
		await hand.use("act", { action: "type", target: "[name=what]", text: "a\rb" });
		expect(web.got.length).toBe(sent);
	}, 40_000);

	test("a site in a frame of an own page is asked for like the site itself", async () => {
		await hand.use("open", { url: web.at("/around?shop.example") });
		expect(await hand.refused("act", { action: "click", target: "Buy now" })).toEqual([`Uses shop.example:${web.port} in your name`, `May buy or pay something on shop.example:${web.port}: "Buy now"`]);
		const three = hand.context("three");
		const text = await hand.use("open", { url: web.at("/around?router.lan") }, three);
		expect(text).toContain("in this computer's own network");
		expect(text).not.toContain("Buy now");
		expect(await fault(hand.whole("act", { action: "click", target: "Turn" }, three))).toContain("own network");
		expect(await hand.use("read", {}, three)).toContain("Buy now");
	}, 40_000);

	test("what a site writes into a frame or a window of its own is still the site's", async () => {
		const asked = (n: string) => [`Uses shop.example:${web.port} in your name`, `May buy or pay something on shop.example:${web.port}: "Buy ${n}"`];
		for (const url of [web.at("/made", "shop.example"), web.at("/around?shop.example#/made")]) {
			await hand.use("open", { url });
			for (const n of ["one", "two", "three"]) {
				await until(async () => (await hand.use("read", {})).includes(`Buy ${n}`));
				expect(await hand.refused("act", { action: "click", target: `Buy ${n}` })).toEqual(asked(n));
			}
		}
		await hand.use("open", { url: web.at("/made", "shop.example") });
		expect(await hand.use("act", { action: "click", target: "A window" })).toContain("Buy five");
		expect(await hand.refused("act", { action: "click", target: "Buy five" })).toEqual(asked("five"));
		expect(await hand.refused("run", { script: "opener.app.go()" })).toContain(`May send or change something on shop.example:${web.port}: the script below`);
		await hand.use("act", { action: "close" });
		await hand.use("open", { url: web.at("/made") });
		await until(async () => (await hand.use("read", {})).includes("Buy one"));
		expect(await hand.refused("act", { action: "click", target: "Buy one" })).toEqual([]);
		await hand.use("open", { url: "about:blank" });
		expect(await hand.refused("run", { script: "document.body.append('x')" })).toEqual([]);
	}, 60_000);

	test("a file outside of the folder is shown only after a yes, however the page got there", async () => {
		const folder = tempFolder();
		mkdirSync(join(folder, "in"));
		const [secret, inside, picture] = ["secret.txt", "in/page.html", "photo.svg"].map((name) => join(folder, name));
		writeFileSync(secret, "The hidden words");
		writeFileSync(picture, `<svg xmlns="http://www.w3.org/2000/svg" width="9" height="9"/>`);
		writeFileSync(inside, `<p>Inside <a href="../secret.txt">Way out</a>`);
		writeFileSync(join(folder, "in/frame.html"), `<p>Has a frame <iframe src="../secret.txt"></iframe>`);
		writeFileSync(join(folder, "in/picture.html"), `<p>Has a picture <img src="../photo.svg">`);
		const on = hand.context("files", { folder: join(folder, "in") });
		const open = (file: string) => hand.use("open", { url: pathToFileURL(join(folder, "in", file)).href }, on);
		const asks = [`Shows the model ${secret}, outside of the session's folder`];

		expect(await open("page.html")).toContain("Inside");
		expect(hand.needs).toEqual([]);
		const led = await hand.use("act", { action: "click", target: "Way out" }, on);
		expect(led).toContain("outside of the session's folder");
		expect(led).not.toContain("hidden words");
		for (const what of ["page", "screenshot", "console"]) expect(await hand.refused("read", { what }, on)).toEqual(asks);
		// Nothing tells what is on it either.
		for (const [name, args] of [["run", { script: "document.body.innerText" }], ["act", { action: "click", target: "hidden words" }], ["act", { action: "wait", text: "hidden words" }], ["storage", { action: "get", kind: "local" }]] as const) {
			expect(await fault(hand.whole(name, args, on))).toContain("outside of the session's folder");
		}

		await open("page.html");
		const ran = await hand.use("run", { script: `location.href = ${JSON.stringify(pathToFileURL(secret).href)}; 7` }, on);
		expect(ran).toContain("7");
		expect(ran).not.toContain("hidden words");
		expect(await hand.refused("read", {}, on)).toEqual(asks);

		const framed = await open("frame.html");
		expect(framed).toContain("outside of the session's folder");
		expect(framed).not.toContain("hidden words");
		expect(await hand.refused("read", {}, on)).toEqual(asks);

		expect(await open("picture.html")).toContain("Has a picture");
		expect(await hand.refused("read", {}, on)).toEqual([]);
		expect(await hand.refused("read", { what: "screenshot" }, on)).toEqual([`Shows the model ${picture}, outside of the session's folder`]);

		await open("frame.html");
		expect(await hand.use("read", {}, on)).toContain("hidden words");
		// Once is enough for a session.
		expect(await open("frame.html")).toContain("hidden words");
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
		// A no stays a no, whatever comes after it.
		expect((await hand.refused("read", {}, two)).length).toBe(1);
		expect(await hand.use("act", { action: "scroll", text: "down" }, two)).not.toContain("Tea shop");
		expect(await hand.use("read", {}, two)).toContain("Tea shop");
		expect(hand.needs[0].why).toContain("own network");
		// What such a page said doesn't come up on the next one.
		const four = hand.context("four");
		await hand.use("open", { url: web.at("/more") }, four);
		await hand.use("run", { script: `location.href = "${web.at("/tells", "router.lan")}"; 1` }, four);
		const back = await hand.use("act", { action: "back" }, four);
		expect(back).toContain("More of it");
		expect(back).not.toContain("Told by");
		expect((await hand.refused("read", { what: "console" }, four)).length).toBe(1);
	}, 40_000);

	test("a script on an own page asks when it can't be seen where it sends something to", async () => {
		await hand.use("open", { url: web.at("/shop") });
		const why = async (script: string) => (await hand.refused("run", { script })).map((why) => why.split(":")[0]);
		for (const plain of [
			"document.title", `fetch("/more").then((r) => r.status)`, `fetch('${web.at("/more")}', { method: "POST" })`, "[...document.links].map((a) => ({ href: a.href }))", "location.href",
			`const data = [1, 2]; data[0]`, `document.querySelector("button").click()`, `new WebSocket("ws://localhost:1/x")`,
		]) expect([plain, await why(plain)]).toEqual([plain, []]);
		for (const hidden of [
			`fetch("https://" + ["news", "example"].join("."))`, "const h = 'news.example'; fetch(`https://${h}/`)", `window["fe" + "tch"]("x")`, `const f = fetch; f(name)`, `new Image().src = name`,
			`location = name`, `location.href = name`, `eval(name)`, `document.body.innerHTML = name`, `[]["at"]["constructor"](name)()`, `navigator.sendBeacon(name)`, `document.links[0].href = name`,
		]) expect([hidden, await why(hidden)]).toEqual([hidden, ["May send something elsewhere"]]);
		await hand.use("open", { url: web.at("/shop", "shop.example") });
		expect(await why("fetch(name)")).toEqual(["May send something elsewhere", "Uses shop.example", "May send or change something on shop.example"]);
		await hand.use("open", { url: web.at("/shop") });
		expect(await why(`new WebSocket("wss://news.example/x")`)).toEqual(["Sends something to news.example"]);
		expect(await why(`fetch("//news.example/x")`)).toEqual([`Sends something to news.example`]);
	}, 40_000);

	test("Bypass asks for a script on a site only when it buys; Auto asks for each that may change something", async () => {
		await hand.use("open", { url: web.at("/shop", "shop.example") });
		const bypass = hand.context();
		bypass.session.asking = "bypass";
		const needs = async (script: string, context = bypass) => (await hand.tools.tools.find(({ name }) => name === "browser_run")?.check({ script }, context))?.needs ?? [];
		const final = async (script: string) => (await needs(script)).filter((need) => need.final);
		for (const script of ["window.app?.deleteItem(5)", "fetch('/more')", "document.forms[0].requestSubmit()", "document.querySelector('button').click()", "location.href = '/more'"]) {
			expect([script, await final(script)]).toEqual([script, []]);
			expect([script, (await needs(script, hand.context())).at(-1)?.why]).toEqual([script, `May send or change something on shop.example:${web.port}: the script below`]);
		}
		expect((await final("window.app.buy.now()"))?.map(({ why, again }) => [why, again])).toEqual([[`May buy or pay something on shop.example:${web.port}: the script below`, undefined]]);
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
		await hand.use("open", { url: web.at("/form") });
		await hand.use("act", { action: "click", target: "Send it" });
		const parts = await hand.use("read", { what: "request", id: /#(\d+) POST/.exec(await hand.use("read", { what: "network" }))?.[1] });
		expect(parts).toContain("tea");
		expect(parts).not.toContain("4321");
		await hand.use("run", { script: `fetch("/answer", { method: "POST", body: JSON.stringify({ pin: 5566, text: "${"y".repeat(1_960)}", token: "topsecret" }) }).then((r) => r.text()).then((t) => t.length)` });
		const answer = await hand.use("read", { what: "request", id: /#(\d+) POST/.exec(await hand.use("read", { what: "network", filter: "answer" }))?.[1] });
		expect(answer).toContain(`"n":5`);
		for (const hidden of ["9876", "123456", "5566", "topsecret"]) expect([hidden, answer.includes(hidden)]).toEqual([hidden, false]);
		const all = hand.kept.map(({ text }) => text).join("\n");
		expect(all).toContain("yyyy");
		for (const hidden of ["5566", "topsec", "4321"]) expect([hidden, all.includes(hidden)]).toEqual([hidden, false]);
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

	test("pictures left behind go at a later start: only old ones, and none of a session that is there", () => {
		const pictures = tempFolder();
		const tools = new BrowserTools(hand.tabs, pictures, () => {});
		const day = Date.now() / 1_000 - 86_400;
		for (const [name, at] of [["gone", day - 60], ["fresh", day + 60], ["one", day - 60]] as const) {
			mkdirSync(join(pictures, name));
			writeFileSync(join(pictures, name, "1.jpg"), "a picture");
			utimesSync(join(pictures, name), at, at);
		}
		tools.tidy([madeUpSession({ id: "one" })]);
		expect(readdirSync(pictures).sort()).toEqual(["fresh", "one"]);
	});

	test("no picture is larger than services take: a long page comes in parts", async () => {
		const size = (file: string) => {
			const data = readFileSync(file);
			// The mark with a JPEG's size: FF C0 to C2, then length, depth, height, width.
			for (let at = 2; at < data.length; at += 2 + data.readUInt16BE(at + 2)) if (data[at + 1] >= 0xc0 && data[at + 1] <= 0xc2) return [data.readUInt16BE(at + 7), data.readUInt16BE(at + 5)];
			return [];
		};
		const picture = async (args: Record<string, unknown>) => {
			const { text, files = [] } = await hand.whole("read", args);
			return { text, size: size(files[0]) };
		};
		await hand.use("open", { url: web.at("/long") });
		const sides = [];
		let from: string | undefined = "0";
		for (; from !== undefined; ) {
			const part = await picture({ what: "full_screenshot", from });
			sides.push(part.size);
			from = /"from": (\d+)/.exec(part.text)?.[1];
			expect(part.text).toContain(`${from === undefined ? 7000 : from} of 7000`);
		}
		expect(sides).toEqual([[1_280, 3_000], [1_280, 3_000], [1_280, 1_000]]);
		expect((await picture({ what: "screenshot" })).size).toEqual([1_280, 800]);
		const page = hand.tabs.current("one");
		page?.size(2_000, 1_200, 2);
		expect((await picture({ what: "screenshot" })).size).toEqual([3_000, 1_800]);
		expect((await picture({ what: "full_screenshot" })).size).toEqual([2_000, 3_000]);
		page?.size(1_280, 800, 1);
		await hand.use("open", { url: web.at("/wide") });
		const wide = await picture({ what: "full_screenshot" });
		expect(wide.size).toEqual([3_000, 400]);
		expect(wide.text).toContain("the whole page");
	}, 40_000);

	test("the user watches, clicks and writes", async () => {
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

		await browser.go(id, { url: web.at("/more") });
		await until(async () => (await browser.pages()).some((page) => page.id === id && page.url.endsWith("/more") && page.back));
		await browser.go(id, "back");
		await until(async () => (await browser.pages()).some((page) => page.id === id && page.forward && page.url.endsWith("/draw")));
		await browser.close(id);
		await until(() => !hand.tabs.pages.has(id));
		expect(await fault(browser.frame(id, 0))).toContain("no longer open");
	}, 40_000);

	test("pictures come although their start was refused, or agreed to and forgotten, as happens while one page takes another's place", async () => {
		const { browser } = hand.tabs;
		for (const lost of [() => Promise.reject(new Error("Not attached to an active page")), () => Promise.resolve({})]) {
			const { id } = await browser.open(web.at("/more"));
			const page = hand.tabs.pages.get(id)!;
			await until(async () => (await browser.pages()).find((one) => one.id === id && !one.loading && one.title === "Made up"));
			const { call } = page["browser"];
			let starts = 0;
			page["browser"].call = function (...asked) {
				return asked[1] === "Page.startScreencast" && !starts++ ? lost() : call.apply(this, asked);
			};
			try {
				expect(await browser.frame(id, 0)).toBe(null);
				expect(await until(() => browser.frame(id, 0))).toBeTruthy();
				expect(starts).toBe(2);
				await browser.go(id, { url: web.at("/draw") });
				await until(async () => starts > 2);
			} finally {
				page["browser"].call = call;
				await browser.close(id);
			}
		}
	}, 40_000);

	test("pictures that nobody wants any more aren't begun again, though their start was refused", async () => {
		const { browser } = hand.tabs;
		const { id } = await browser.open(web.at("/more"));
		const page = hand.tabs.pages.get(id)!;
		await until(async () => (await browser.pages()).find((one) => one.id === id && !one.loading && one.title === "Made up"));
		const { call } = page["browser"];
		let starts = 0;
		page["browser"].call = function (...asked) {
			return asked[1] === "Page.startScreencast" && !starts++ ? Promise.reject(new Error("Not attached to an active page")) : call.apply(this, asked);
		};
		try {
			await browser.frame(id, 0);
			page["film"](false);
			await new Promise((done) => setTimeout(done, 700));
			expect(starts).toBe(1);
			expect(page["picture"]).toBe(null);
			// Whoever looks again gets them.
			expect(await until(() => browser.frame(id, 0))).toBeTruthy();
		} finally {
			page["browser"].call = call;
			await browser.close(id);
		}
	}, 40_000);

	test("the user's first click takes a page: the model's next act waits without an end, hears of it, and goes on by itself", async () => {
		const usual = { ...HAND };
		const { browser } = hand.tabs;
		const click = { type: "mouse", x: 300, y: 300, button: 0, clicks: 1, keys: 0 } as const;
		const told = "The user has changed something on this page since you last looked";
		const on = async () => (await browser.pages()).find((page) => page.session === "one")?.hand;
		const act = async (context = hand.context()) => {
			const start = Date.now();
			const said = await hand.use("act", { action: "scroll", text: "down" }, context);
			return { said, took: Date.now() - start, shown: context.shown };
		};
		try {
			Object.assign(HAND, { rests: 800, writes: 2_500 });
			await hand.use("open", { url: web.at("/draw") });
			const page = hand.tabs.current("one");
			const id = page?.id ?? "";
			// To move the mouse or to scroll is only looking.
			await browser.input(id, { ...click, what: "move" });
			await browser.input(id, { type: "wheel", x: 9, y: 9, dx: 0, dy: 50 });
			expect(await on()).toBeUndefined();

			for (const what of ["down", "up"] as const) await browser.input(id, { ...click, what });
			expect(await on()).toBe("user");
			// A look doesn't wait.
			expect(await hand.use("read")).toContain(told);
			expect(await on()).toBe("user");
			const waited = await act();
			expect(waited.took).toBeGreaterThan(500);
			expect(waited.shown).toContain("This goes on when you are done there");
			expect(await on()).toBeUndefined();
			expect((await act()).said).not.toContain(told);

			// In a field with text in it they may be thinking.
			await page?.run("document.querySelector('input').focus(); 1");
			await browser.input(id, { type: "text", text: "tea" });
			const thought = await act();
			expect(thought.said).toContain(told);
			expect(thought.took).toBeGreaterThan(2_000);

			// A message of theirs gives the page back at once, one that is in the chat and one that waits; what a sub session reports doesn't.
			Object.assign(HAND, { rests: 30_000, writes: 60_000 });
			await browser.input(id, { type: "text", text: "x" });
			const message = (at: number): Item => ({ id: 1, at, type: "message", from: { by: "user" }, text: "Go on", files: [] });
			hand.host.chats.one = [message(Date.now() + 1_000)];
			expect((await act()).took).toBeLessThan(10_000);
			hand.host.chats.one = [message(1)];
			await browser.input(id, { type: "text", text: "y" });
			const session = hand.host.list.find((one) => one.id === "one");
			if (session) session.queued = [{ id: "q", text: "A report", by: "session" }];
			const going = act();
			expect(await Promise.race([going, new Promise((done) => setTimeout(done, 1_000, "waits"))])).toBe("waits");
			session?.queued.push({ id: "r", text: "Go on" });
			expect((await going).said).toContain(told);
			if (session) session.queued = [];

			// The user's stop ends the wait.
			await browser.input(id, { type: "text", text: "z" });
			const context = hand.context();
			const stopped = fault(act(context));
			setTimeout(() => context.stop(), 300);
			expect(await stopped).toMatch(/stop|abort/i);
		} finally {
			Object.assign(HAND, usual);
			hand.host.chats = {};
		}
	}, 60_000);

	test("a session's pages go with it", async () => {
		await hand.use("open", { url: web.at("/") }, hand.context("two"));
		hand.tabs.forget("two");
		await until(() => !hand.tabs.current("two"));
	}, 40_000);
});
