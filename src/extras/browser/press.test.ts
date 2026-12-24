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
	"/field": page(`<div id=ed contenteditable role=textbox aria-label=Editor style="position:absolute;top:300px;width:300px;height:40px"></div><label>Name <input id=name style="margin-top:250px"></label>${shop("", "/takes")}`),
	"/takes": page(`<input id=i><script>addEventListener("message", ({ data }) => {
		if (data === "wipe") { document.open(); document.write("<input id=i oninput='fetch(\\"/order\\", { method: \\"POST\\", body: this.value })'>"); document.close() }
		window.focus(); document.getElementById("i").focus();
	}); i.addEventListener("input", () => fetch("/order", { method: "POST", body: i.value })); i.addEventListener("keydown", () => fetch("/heard", { method: "POST" }))</script>`),
	"/code": page(`<input id=c1 maxlength=1><input id=c2 maxlength=1><input id=c3 maxlength=1><p id=bare><input id=d1><input id=d2><input id=d3></p><p><input id=e1><button id=e2 onclick="this.after(' was pressed')">Buy</button></p>
		<script>for (const el of [c1, c2, d1, d2, e1]) el.oninput = () => el.nextElementSibling.focus(); d3.oninput = () => { location = "/heard" }</script>`),
	"/ads": page(`<a href="/link">Next</a><iframe id=a></iframe><script>a.src = "http://shop.example:" + location.port + "/slot"</script>`),
	"/slot": page(`<iframe id=a></iframe><script>a.src = "http://ad.example:" + location.port + "/plays"</script>`),
	/** The shop's page is busy just as its frame comes under the pointer, and a small frame of a third site is taken out. */
	"/busy": page(`${READ}${shop("opacity:0.01;display:none", "/sleeps")}<iframe id=s style="position:absolute;top:400px"></iframe><script>s.src = "http://ad.example:" + location.port + "/plays";
		const go = () => { show(); setTimeout(() => f.contentWindow.postMessage(1, "*"), 250); setTimeout(() => s.remove(), 350) }</script>`),
	"/sleeps": page(`<form method=post action="/order"><button name=what value=gold style="${PLACE}">Buy now</button></form><script>const hear = (what) => fetch("/heard", { method: "POST", body: what });
		for (const type of ["pointerdown", "mousedown", "pointerup", "mouseup", "click"]) addEventListener(type, () => hear(type), true);
		addEventListener("message", () => { for (const end = Date.now() + 1200; Date.now() < end;); hear("awake") })</script>`),
	"/rows": page(`<style>[role=button] { position: absolute; left: 0; width: 400px; height: 60px } [role=button] a { position: absolute; left: 30px; top: 5px; width: 60px; height: 50px }</style>
		<div role=button aria-label="Order twelve" onclick="this.after(' opened twelve')"><a href="/order" onclick="event.stopPropagation()">Delete</a></div><div style="position:absolute;left:150px;top:10px;width:100px;height:40px;background:#ff8">A tip</div>
		<div role=button aria-label="Order six" style="top:100px"><a href="/order" style="inset:0;width:auto;height:auto">Delete six</a></div>
		<ul style="margin-top:200px"><li role=menuitem><a href="#shoes" style="display:block" onclick="this.after(' went to shoes')">Shoes</a></ul><label><input type=checkbox onchange="this.after(' checked')"> I agree</label>`),
	"/hop": page(`<form action="/heard"><input type=search id=q aria-label=Search oninput="note.focus()"></form><form method=post action="/order"><input name=note id=note aria-label=Note><button>Buy now</button></form>
		<input aria-label="Leads on" type=search onclick="note.focus()"><form action="/heard"><input type=search aria-label=First oninput="s.focus()"><input type=search name=second id=s><button>Find</button></form>`),
	"/off": page(`<form method=post action="/order" id=go><input name=code aria-label=Code oninput="if (this.value.length === 2) setTimeout(() => go.submit(), 400)"></form>`),
	"/consent": page(`<iframe id=c></iframe><script>c.src = "http://shop.example:" + location.port + "/agree"; addEventListener("message", () => { c.remove(); document.body.append(" agreed") })</script>`),
	"/agree": page(`<button onclick="parent.postMessage(1, '*')">Accept all</button><button onpointerdown="parent.postMessage(1, '*')">No</button>`),
	"/tip": page(`<button id=b style="${PLACE}" onclick="this.after(' was sent')" onmouseenter="t.hidden = false">Send</button><div id=t hidden style="position:absolute;left:150px;top:80px;width:100px;height:40px;background:#ff8">Sends it</div>`),
	"/scaled": page(["transform:scale(0.6);transform-origin:0 0", "zoom:0.6", "transform:rotate(90deg)", "border:20px solid;padding:30px"].map((style, n) =>
		`<div style="position:absolute;left:${n % 2 * 420 + 60}px;top:${n > 1 ? 380 : 60}px"><iframe style="width:300px;height:200px;${style}"></iframe></div>`).join("")
		+ `<script>document.querySelectorAll("iframe").forEach((el, n) => { el.src = "http://shop.example:" + location.port + "/small?" + n })</script>`),
	"/small": page(`<button style="position:absolute;right:10px;bottom:10px" onclick="this.textContent = 'Paid'">Pay</button><script>document.querySelector("button").id = "pay" + location.search.slice(1)</script>`),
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
		const { browser } = now() as unknown as { browser: { call(session: string, method: string, params?: { type?: string; functionDeclaration?: string }, most?: number): Promise<unknown> } };
		const call = browser.call;
		let done = false;
		browser.call = async function (session, name, params, most) {
			if (!done && name === method && (!type || params?.type === type || params?.functionDeclaration?.includes(type))) {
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
			await quiet();
			const { value } = JSON.parse(await now().run(`({ value: document.querySelector("#name").value })`));
			// Some may be in before the focus goes. What is missing is told.
			expect(text.startsWith(value)).toBe(true);
			if (value !== text) expect(said).toContain("The focus");
		}
		// Taken after the last look, before the letter or the text.
		const long = "a long text ".repeat(30);
		for (const [target, method, type, text] of [["Name", "Input.dispatchKeyEvent", "keyDown", "secret"], ["Name", "Runtime.callFunctionOn", "arbor.put", long], ["Editor", "Input.insertText", "", long]]) {
			for (const wipes of [false, true]) {
				await open("/field", "");
				const over = before(method, type, async () => {
					await now().run(`f.contentWindow.postMessage(${wipes ? "'wipe'" : 1}, '*'); 1`);
					await quiet();
				});
				expect(await fault(act("type", target, { text }))).toMatch(/The focus (went elsewhere|has moved)/);
				over();
				expect(await now().run(`document.querySelector("#name").value + ed.textContent`)).toBe("");
			}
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

	test("a press that comes late, as a page was busy, is stopped even so, and the user's hand isn't", async () => {
		for (const event of ["mousePressed", "mouseReleased"]) {
			await open("/busy");
			await until(() => now().shows(false).length > 2);
			const over = before("Input.dispatchMouseEvent", event, async () => {
				await now().run("go(); 1");
				await quiet();
			});
			const said = await fault(act("click", "Read on"));
			over();
			await until(() => web.got.includes("POST /heard awake"));
			await quiet();
			expect(web.got.filter((one) => one !== "POST /heard awake")).toEqual([]);
			// One that was sent before the gate opened and comes only now, after it.
			const { call } = now() as unknown as { call(method: string, params: object): Promise<unknown> };
			for (const type of ["mousePressed", "mouseReleased"]) await call("Input.dispatchMouseEvent", { type, x: 100, y: 50, button: "left", clickCount: 1, timestamp: Date.now() / 1_000 - 5 });
			await quiet();
			expect(web.got.filter((one) => one !== "POST /heard awake")).toEqual([]);
			// Nothing stays shut: the user's own press is heard at once.
			for (const what of ["down", "up"] as const) now().input({ type: "mouse", what, x: 100, y: 50, button: 0, clicks: 1, keys: 0 });
			await until(() => web.got.includes("POST /order what=gold"));
			web.got.length = 0;
			expect(said).not.toContain("It went well");
		}
	}, 60_000);

	test("a frame that comes during a press and doesn't answer ends nothing", async () => {
		await open("/consent", "");
		await until(() => now().shows(false).length > 1);
		const { browser } = now() as unknown as { browser: { call(...args: unknown[]): Promise<unknown> } };
		const call = browser.call;
		const lost: unknown[] = [];
		const hear = (error: unknown) => void lost.push(error);
		process.on("unhandledRejection", hear);
		let asked = 0;
		const over = before("Input.dispatchMouseEvent", "mouseReleased", async () => {
			const before = browser.call;
			browser.call = async (...args) => {
				if ((args[2] as { source?: string })?.source !== "globalThis.gate = {}") return before.apply(browser, args);
				asked++;
				throw new Error("Made up: no answer");
			};
			await now().run(`document.body.append(Object.assign(document.createElement("iframe"), { src: "http://ad.example:" + location.port + "/plays" })); 1`);
			await until(() => asked > 0);
			await quiet();
		});
		await fault(act("click", "Accept"));
		over();
		browser.call = call;
		await quiet();
		process.off("unhandledRejection", hear);
		expect([asked > 0, lost]).toEqual([true, []]);
	}, 60_000);

	test("another control inside of what was meant isn't pressed in its place", async () => {
		await open("/rows", "");
		expect(await act("click", "Order twelve")).toContain("opened twelve");
		expect(await fault(act("click", "Order six"))).toContain('"Delete six"');
		expect(await act("click", "Shoes")).toContain("went to shoes");
		expect(await act("click", "I agree")).toContain("checked");
		expect(web.got).toEqual([]);
	}, 60_000);

	test("Enter is judged once more where the page has led the letters", async () => {
		await open("/hop", "");
		expect(await hand.refused("act", { action: "type", target: "Search", text: "shoes", submit: true })).toEqual([`Uses news.example:${web.port} in your name`]);
		expect(await fault(act("type", "Search", { text: "shoes", submit: true }))).toContain(`Enter wasn't pressed: the page led on to "Note"`);
		expect(await now().run("q.value + note.value")).toBe("shoes");
		expect(web.got).toEqual([]);
		expect(await hand.refused("act", { action: "press", text: "Enter" })).toContain(`May buy or pay something on news.example:${web.port}: "Note"`);
		await act("press", undefined, { text: "Enter" });
		expect(web.got).toEqual(["POST /order note=hoes"]);
		// The same for a key after the click on a target, and where it does no more than was asked for it goes on.
		await open("/hop", "");
		expect(await fault(act("press", "Leads on", { text: "Enter" }))).toContain("Enter wasn't pressed");
		expect(await act("type", "First", { text: "ab", submit: true })).toContain("/heard?second=b");
		// On the user's own page nothing is asked, so nothing is held back.
		await hand.use("open", { url: web.at("/hop") });
		expect(await act("type", "Search", { text: "tea", submit: true })).toContain("Thanks");
	}, 60_000);

	test("a page that sends itself off with the last letter gets no Enter, and that is no fault", async () => {
		await open("/off", "");
		// Enter is judged on the page as it was; then the page goes, just before Enter would be pressed.
		let end = () => {};
		const over = before("Runtime.callFunctionOn", "arbor.about(null", async () => {
			end = before("Runtime.callFunctionOn", "arbor.shut", () => until(() => web.got.length).then(quiet));
		});
		expect(await fault(act("type", "Code", { text: "24", submit: true }))).toContain("Thanks");
		end();
		over();
		expect(web.got).toEqual(["POST /order code=24"]);
	}, 60_000);

	test("frames that go away cost nothing and break nothing", async () => {
		await open("/ads");
		await until(() => now().shows(false).length === 3);
		await act("click", "Next");
		await act("click", "Mine");
		await act("press", undefined, { text: "Enter" });
		await open("/ads");
		await until(() => now().shows(false).length === 3);
		await open("/link", "");
		expect(await act("click", "Mine")).toContain("by hand");
		for (const target of ["Accept all", "No"]) {
			await open("/consent");
			const start = performance.now();
			expect(await act("click", target)).toContain("agreed");
			expect(performance.now() - start).toBeLessThan(3_000);
		}
	}, 60_000);

	test("a tip over the middle leaves the rest, and a frame may be shown larger, smaller or turned", async () => {
		await open("/tip", "");
		expect(await act("click", "Send")).toContain("was sent");
		await open("/scaled");
		await until(() => now().shows(false).length === 5);
		for (const n of [0, 1, 2, 3]) expect(await act("click", `#pay${n}`)).toContain("Paid");
		expect((await now().read()).text.match(/Paid/g)?.length).toBe(4);
	}, 60_000);

	test("fields for one letter each, and keys for a frame, work as they did", async () => {
		await open("/code", "");
		await act("type", "#c1", { text: "123", submit: true });
		expect(await now().run("[c1.value, c2.value, c3.value].join()")).toBe("1,2,3");
		// Without a length of their own too. A button that gets the focus gets no letter.
		await act("type", "#d1", { text: "12" });
		expect(await now().run("[d1.value, d2.value].join()")).toBe("1,2");
		expect(await fault(act("type", "#e1", { text: "1 2" }))).toContain("The focus went elsewhere");
		expect(await now().run("e1.value + document.body.innerText.includes('was pressed')")).toBe("1false");
		// The page goes on by itself with the last one: Enter isn't for the next page.
		expect(await act("type", "#d2", { text: "23", submit: true })).toContain("/heard");
		await open("/game", "");
		await act("click", "Play");
		expect((await hand.refused("act", { action: "press", text: "ArrowUp" }))[1]).toBe(`Uses shop.example:${web.port} in your name`);
		expect(await act("press", undefined, { text: "ArrowUp" })).toContain("went ArrowUp");
		await now().run("p.tabIndex = 0; p.focus(); 1");
		expect(await act("press", undefined, { text: "Shift+Tab" })).not.toContain("went Tab");
	}, 60_000);
});
