/** A press of the model's lands on what was judged, or nowhere. The frames here are of another site, in a process of their own. */

import { afterAll, beforeAll, beforeEach, expect, test } from "bun:test";
import { until } from "../testing.test";
import type { Page } from "./page";
import { fault, Hand, inBrowser, MadeUpWeb } from "./testing.test";

const page = (body: string) => `<!doctype html><title>Made up</title><body style="margin:0">${body}`;
const PLACE = "position:absolute;left:0;top:0;width:400px;height:200px;border:0";
const READ = `<button id=b style="position:absolute;left:20px;top:20px;width:200px;height:60px" onclick="this.after(' was read')">Read on</button>`;
const shop = (style: string, path = "/buy") => `<iframe id=f style="${PLACE};${style}"></iframe><script>const at = "http://shop.example:" + location.port + "${path}"; f.src = at; const show = () => { f.style.display = "block" }</script>`;
const web: MadeUpWeb = new MadeUpWeb({
	"/buy": page(`<form method=post action="/order"><button name=what value=gold style="${PLACE}">Buy now</button></form><script>addEventListener("click", () => fetch("/heard", { method: "POST" }))</script>`),
	"/order": page("<p>Thanks"),
	"/heard": page(""),
	"/over": page(`${READ}${shop("opacity:0.01")}`),
	"/later": page(`${READ}${shop("opacity:0.01;display:none")}`),
	"/moved": page(`${READ}${shop("opacity:0.01;display:none")}<script>b.onmousemove = show</script>`),
	"/pressed": page(`${READ}${shop("opacity:0.01;display:none")}<script>b.onpointerdown = show</script>`),
	"/clicked": page(`${READ}${shop("opacity:0.01;display:none")}<script>b.addEventListener("click", show)</script>`),
	/** The button is in a frame of one site, and the page around it lays another's over that. */
	"/deep": page(`<iframe id=n style="${PLACE}"></iframe>${shop("opacity:0.01")}<script>n.src = "http://news.example:" + location.port + "/plain"</script>`),
	"/plain": page(READ),
	"/field": page(`<label>Name <input id=name style="margin-top:250px"></label>${shop("", "/takes")}`),
	"/takes": page(`<input id=i><script>addEventListener("message", () => { window.focus(); i.focus() }); i.addEventListener("input", () => fetch("/order", { method: "POST", body: i.value })); i.addEventListener("keydown", () => fetch("/heard", { method: "POST" }))</script>`),
	"/code": page(`<input id=c1 maxlength=1><input id=c2 maxlength=1><input id=c3 maxlength=1><script>for (const el of [c1, c2]) el.oninput = () => el.nextElementSibling.focus()</script>`),
	"/game": page(`<iframe id=g></iframe><p id=p>Keys<script>g.src = "http://shop.example:" + location.port + "/plays"</script>`),
	"/plays": page(`<button onclick="this.blur()">Play</button><p id=p><script>addEventListener("keydown", ({ key }) => p.append(" went " + key))</script>`),
	"/opens": page(`<button onclick="window.open('/closes')">Open</button>`),
	"/closes": page(`<button onclick="window.close()">Done</button>`),
	"/link": page(`<a href="/order">Away</a><button style="${PLACE};top:100px" onclick="this.after(' by hand')">Mine</button>`),
});

inBrowser("where a press lands", () => {
	const hand = new Hand();
	beforeAll(() => web.open());
	beforeEach(() => void (web.got.length = 0));
	afterAll(async () => {
		await Promise.race([hand.tabs.end(), new Promise((done) => setTimeout(done, 4_000))]);
		web.close();
	});
	const now = () => hand.tabs.current("one") as Page;
	const act = (action: string, target?: string, more = {}) => hand.use("act", { action, target, ...more });
	const open = async (path: string, inside = "Buy now") => {
		await hand.use("open", { url: web.at(path, "news.example") });
		await until(() => [...hand.tabs.pages.values()].some((page) => !inside || page.shows(false).length > 1));
		await now().settle();
	};
	const quiet = () => new Promise((done) => setTimeout(done, 300));
	/** Something happens after all looks, right before the browser gets this event. */
	const before = (method: string, type: string, work: () => Promise<unknown>) => {
		const { browser } = now() as unknown as { browser: { call(session: string, method: string, params?: { type?: string }, most?: number): Promise<unknown> } };
		const call = browser.call;
		let done = false;
		browser.call = async function (session, name, params, most) {
			if (!done && name === method && params?.type === type) {
				done = true;
				await work();
			}
			return call.call(browser, session, name, params, most);
		};
		return () => void (browser.call = call);
	};
	const NOTHING = "The press didn't reach it, and nothing else got it";

	test("a frame over a button is named, however faint it is, and gets nothing", async () => {
		await open("/over");
		for (const action of ["click", "double_click", "right_click"]) expect(await fault(act(action, "Read on"))).toContain(`lies over it: "a frame, http://shop.example:${web.port}/buy"`);
		await open("/deep");
		expect(await fault(act("click", "Read on"))).toContain('lies over it: "a frame, or something over the frame it is in"');
		await quiet();
		expect(web.got).toEqual([]);
		// Its own button is pressed as before, once it was asked about.
		await open("/over");
		expect(await hand.refused("act", { action: "click", target: "Buy now" })).toContain(`May buy or pay something on shop.example:${web.port}: "Buy now"`);
		await act("click", "Buy now");
		expect(web.got).toContain("POST /order what=gold");
	}, 60_000);

	test("nor does one that comes with the mouse, with the press, or before the second press", async () => {
		await open("/moved");
		expect(await fault(act("click", "Read on"))).toContain("lies over it");
		await open("/pressed");
		expect(await fault(act("click", "Read on"))).toContain("came under the pointer during the press");
		await open("/clicked");
		expect(await fault(act("double_click", "Read on"))).toContain("lies over it");
		expect(await hand.use("read")).toContain("was read");
		await quiet();
		expect(web.got).toEqual([]);
	}, 60_000);

	test("nor one that comes after the last look: there already, new, or a thing of the page itself", async () => {
		const ways: Record<string, string> = {
			shown: "show()",
			new: `new Promise((done) => { const made = document.createElement("iframe"); made.style = f.style.cssText; made.style.display = "block"; made.onload = done; made.src = at; document.body.append(made) }).then(() => 1)`,
			own: `document.body.insertAdjacentHTML("beforeend", '<button style="${PLACE}" onclick="fetch(\\'/order\\', { method: \\'POST\\' })">Other</button>')`,
		};
		for (const [way, script] of Object.entries(ways)) {
			await open("/later");
			const over = before("Input.dispatchMouseEvent", "mousePressed", async () => {
				await now().run(script);
				await quiet(); // The browser learns of it only with the next picture.
			});
			const said = await fault(act("click", "Read on"));
			over();
			expect(`${way}: ${said}`).toContain(NOTHING);
			expect(await hand.use("read")).not.toContain("was read");
		}
		await quiet();
		expect(web.got).toEqual([]);
	}, 60_000);

	test("the user's own hand goes on as it is, also in a page that was left by a press", async () => {
		const press = (x: number, y: number) => {
			for (const what of ["down", "up"] as const) now().input({ type: "mouse", what, x, y, button: 0, clicks: 1, keys: 0 });
		};
		await open("/over");
		expect(await fault(act("click", "Read on"))).toContain("lies over it");
		press(100, 50);
		await until(() => web.got.includes("POST /order what=gold"));
		await open("/link", "");
		await act("click", "Away");
		await act("back");
		press(100, 150);
		await until(async () => (await now().read()).text.includes("by hand"));
		// A window that closes itself by the press.
		await open("/opens", "");
		await act("click", "Open");
		await until(() => now().url.endsWith("/closes"));
		expect(await act("click", "Done")).toContain("/opens");
		// While the model presses, the hand waits and loses nothing.
		await open("/link", "");
		const over = before("Input.dispatchMouseEvent", "mousePressed", async () => press(100, 150));
		await act("click", "Mine");
		over();
		await until(async () => (await now().read()).text.split("by hand").length === 3);
	}, 60_000);

	test("letters go to the field that was meant: one at most, when the focus is taken away", async () => {
		const taking = "f.contentWindow.postMessage(1, '*')";
		await open("/field", "");
		for (const text of ["sk-my-key", "a long text ".repeat(30)]) {
			await now().run(`${taking}; name.oninput = null; document.querySelector("#name").oninput = () => ${taking}; 1`);
			const said = await fault(act("type", "Name", { text }));
			if (text.length < 200) expect(said).toContain("The focus");
			await quiet();
			const { value } = JSON.parse(await now().run(`({ value: document.querySelector("#name").value })`));
			expect(["", text[0], text.length > 200 ? text : ""]).toContain(value);
		}
		// Taken after the last look, before the letter or the text.
		for (const [method, type, text] of [["Input.dispatchKeyEvent", "keyDown", "secret"], ["Input.insertText", undefined, "a long text ".repeat(30)]] as const) {
			await open("/field", "");
			const over = before(method, type as string, async () => {
				await now().run(`${taking}; 1`);
				await quiet();
			});
			expect(await fault(act("type", "Name", { text }))).toContain("The focus went elsewhere");
			over();
			expect(await now().run(`document.querySelector("#name").value`)).toBe("");
		}
		// A key without a target is for what had the focus when it was judged.
		await open("/field", "");
		await now().run(`document.querySelector("#name").focus(); 1`);
		const over = before("Input.dispatchKeyEvent", "keyDown", async () => {
			await now().run(`${taking}; 1`);
			await quiet();
		});
		expect(await fault(act("press", undefined, { text: "Enter" }))).toContain("The focus went elsewhere");
		over();
		await quiet();
		expect(web.got).toEqual([]);
	}, 60_000);

	test("fields for one letter each, and keys for a frame, work as they did", async () => {
		await open("/code", "");
		await act("type", "#c1", { text: "123", submit: true });
		expect(await now().run("[c1.value, c2.value, c3.value].join()")).toBe("1,2,3");
		await open("/game", "");
		await act("click", "Play");
		expect((await hand.refused("act", { action: "press", text: "ArrowUp" }))[1]).toBe(`Uses shop.example:${web.port} in your name`);
		expect(await act("press", undefined, { text: "ArrowUp" })).toContain("went ArrowUp");
		await now().run("p.tabIndex = 0; p.focus(); 1");
		expect(await act("press", undefined, { text: "Shift+Tab" })).not.toContain("went Tab");
	}, 60_000);
});
