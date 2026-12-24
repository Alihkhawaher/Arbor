/** Signing in from the vault: on the entry's own site alone, without a question, and nobody but the site gets the password. */

import { afterAll, beforeAll, beforeEach, expect, test } from "bun:test";
import { readFileSync } from "node:fs";
import { fault, Hand, inBrowser, MadeUpWeb } from "./testing.test";

const page = (body: string) => `<!doctype html><title>Made up</title>${body}`;
const FIELDS = "<input name=user><input type=password name=word>";
const form = (inside: string, more = "method=post action='/in'") => page(`<form ${more}>${inside}</form>`);
const web: MadeUpWeb = new MadeUpWeb({
	"/plain": form(`${FIELDS}<button>Sign in</button>`),
	"/in": page("<p>Welcome</p>"),
	"/first": form("<input type=email name=email><button>Next</button>", "method=post action='/second'"),
	"/second": form("<input readonly value=shown><input type=password name=word><button>تسجيل الدخول</button>"),
	"/name": form("<input name=user><button>Next</button>", "method=post action='/word'"),
	"/word": form("<input type=password name=word><button>Next</button>"),
	/** As an app does it: nothing loads, and a wrong password leaves all as it was. */
	"/app": page(`<form onsubmit="event.preventDefault(); said.textContent = 'Wrong for ' + word.value; fetch('/in', { method: 'POST', body: JSON.stringify({ a: user.value, b: word.value }) })"><input id=user><input id=word type=password><button disabled id=go>Log in</button></form><p id=said></p>
		<script>word.oninput = () => (go.disabled = !word.value)</script>`),
	"/keys": page(`<input id=user><input id=word type=password onkeydown="if (event.key === 'Enter') fetch('/in', { method: 'POST', body: user.value + ' ' + word.value })">`),
	"/both": page(`<form action="/new" method=post>${FIELDS}<input type=password name=again><button>Register</button></form><form action="/in" method=post>${FIELDS}<button name=show>Show</button><button>Sign in</button></form>`),
	"/new": form(`${FIELDS}<input type=password name=again><button>Save</button>`),
	"/away": form(`${FIELDS}<input type=hidden name=action><button formaction="http://news.example:PORT/in">Sign in</button>`),
	"/delete": form("<input type=password name=word><button>Delete my account</button>"),
	"/german": form("<input type=password name=word><button>Konto auflösen</button>"),
	"/pay": form(`${FIELDS}<button>Place my order</button>`),
	"/covered": page(`<form method=post action="/in">${FIELDS}<button>Sign in</button></form><div style="position:fixed;inset:0;background:#fff">Cookies</div>`),
	"/framed": page(`<iframe src="/plain" width=600></iframe>`),
	"/strange": page(`<iframe id=in width=600></iframe><script>document.getElementById("in").src = "http://shop.example:" + location.port + "/plain"</script>`),
	"/none": page("<p>Tea</p><form><input type=search name=q></form>"),
	"/opens": page(`<button onclick="window.open('/plain')">Window</button>`),
});
const WORD = "gréen !tea(7)'~";
const USER = "ann@tea.example";

inBrowser("signing in from the vault", () => {
	const hand = new Hand();
	const { host } = hand;
	const shop = (path: string) => web.at(path, "shop.example");
	let logins: { name: string; label: string; site: string; user: string; password: string }[] = [];
	let taken: string[] = [];
	const fill = (more = {}) => hand.whole("act", { action: "fill", ...more });
	const open = async (path: string, of = shop) => hand.use("open", { url: of(path) });

	beforeAll(async () => {
		await web.open();
		Object.assign(host.secrets, {
			fits: async (at: string) => logins.filter(({ site }) => site === at).map(({ name, label }) => ({ name, label, kind: "login", fields: ["user", "password"] })),
			take: async (_: unknown, { name, fields, who, at }: { name: string; fields: string[]; who: string; at: string }) => {
				taken.push(`${name} ${fields} ${who} ${at}`);
				const found = logins.find((one) => one.name === name && one.site === at);
				if (!found) throw new Error("Not for this site.");
				return Object.fromEntries(fields.map((field) => [field, found[field as "user"]]));
			},
		});
	});
	beforeEach(() => {
		logins = [{ name: "shop", label: "Tea shop", site: shop(""), user: USER, password: WORD }];
		taken = [];
		web.got.length = 0;
	});
	afterAll(async () => {
		await Promise.race([hand.tabs.end(), new Promise((done) => setTimeout(done, 4_000))]);
		web.close();
	});

	test("it is told what fits, signs in in one step without a question, and never has the values", async () => {
		const told = await open("/plain");
		expect(told).toContain(`The user's vault has for this sign-in: shop ("Tea shop").`);
		const { text } = await fill();
		expect([hand.title, hand.needs]).toEqual([`Sign in to shop.example:${web.port} as "Tea shop"`, []]);
		expect(text).toContain("Welcome");
		expect(taken).toEqual([`shop user,password the browser ${shop("")}`]);
		const [sent] = web.got;
		expect(Object.fromEntries(new URLSearchParams(sent.split(" ")[2]))).toEqual({ user: USER, word: WORD });
		// Nor by the requests, nor in the memory.
		const list = await hand.use("read", { what: "network" });
		const id = Number(/#(\d+) POST/.exec(list)?.[1]);
		const all = [text, list, await hand.use("read", { what: "request", id }), JSON.stringify(hand.kept)].join("\n");
		expect(all).toContain("(hidden)");
		for (const value of [WORD, USER, "ann%40", "gr%C3%A9en"]) expect(all).not.toContain(value);
	}, 30_000);

	test("first the name, then the password", async () => {
		await open("/first");
		expect((await fill()).text).toContain("The user's vault has for this sign-in");
		expect(hand.needs).toEqual([]);
		expect((await fill()).text).toContain("Welcome");
		expect(hand.needs).toEqual([]);
		expect(taken.map((one) => one.split(" ")[1])).toEqual(["user", "password"]);
		expect(web.got.map((one) => decodeURIComponent(one.split(" ")[2]).split("=")[0])).toEqual(["email", "word"]);
	}, 30_000);

	test("in an app: no password stays on the page, no script of the model's runs beside one", async () => {
		await open("/app");
		const { text } = await fill();
		expect(web.got).toEqual([`POST /in ${JSON.stringify({ a: USER, b: WORD })}`]);
		expect(text).toContain("Wrong for (hidden)");
		expect(text).toMatch(/textbox "" filled in\s.*type=password empty/);
		expect(await fault(hand.whole("run", { script: "document.title" }))).toContain("A script can run once that page was loaded again");
		await hand.use("act", { action: "reload" });
		await hand.use("run", { script: "document.title" });
		expect((await fill()).ok).toBe(true);
		await hand.use("act", { action: "reload" });
		await hand.use("run", { script: "addEventListener('input', (event) => (window.heard = [...event.target.value].join('-')))" });
		expect(await fault(fill())).toContain("The vault can fill something in once that page was loaded again");
		await open("/plain");
		await hand.use("run", { script: "window.mine = 1; onunload = null" });
		await open("/none");
		await hand.use("act", { action: "back" });
		const came = await hand.tabs.current("one")?.run("window.mine");
		if (came === "1") expect(await fault(fill())).toContain("A script of yours ran");
		// Nor by another window of the same site, however old its script is.
		await open("/opens");
		await hand.use("run", { script: "window.mine = 1; setInterval(() => {}, 100)" });
		expect(await hand.use("act", { action: "click", target: "Window" })).toContain("Sign in");
		expect(await fault(fill())).toContain("A script of yours ran");
		await hand.use("act", { action: "close" });
		await hand.use("act", { action: "reload" });
		await open("/plain");
		expect((await fill()).ok).toBe(true);
	}, 60_000);

	test("the button is the form's own; without one Enter does it", async () => {
		await open("/both");
		await fill();
		expect(web.got.map((one) => one.split(" ")[1])).toEqual(["/in"]);
		expect(web.got[0]).not.toContain("show=");
		await open("/keys");
		await fill();
		expect(web.got.at(-1)).toBe(`POST /in ${USER} ${WORD}`);
		await open("/framed");
		await fill();
		expect(web.got.at(-1)).toContain("POST /in user=");
	}, 30_000);

	test("it asks when the form goes elsewhere, and for what is more than a sign-in", async () => {
		const asks = async (path: string) => {
			await hand.use("open", { url: shop(path) });
			const needs = await hand.refused("act", { action: "fill" });
			return needs;
		};
		const { pages } = web as unknown as { pages: Record<string, string> };
		pages["/away"] = pages["/away"].replace("PORT", String(web.port));
		expect(await asks("/away")).toEqual([`Sends the sign-in "Tea shop" for shop.example:${web.port} to ${web.at("", "news.example")}`]);
		expect(await asks("/delete")).toEqual([`Sends something to shop.example:${web.port}: the sign-in "Tea shop", with "Delete my account"`]);
		expect(await asks("/german")).toEqual([`Sends something to shop.example:${web.port}: the sign-in "Tea shop", with "Konto auflösen"`]);
		expect(await asks("/pay")).toEqual([`May buy or pay something on shop.example:${web.port}: "Place my order"`]);
		expect([web.got, taken]).toEqual([[], []]);
	}, 30_000);

	test("nothing is filled in for another site, in a strange frame, in a form for a new password, or on a page that changed", async () => {
		await open("/plain", (path) => web.at(path, "news.example"));
		expect(await fault(fill())).toContain("The vault has no sign-in for http://news.example");
		expect(await fault(fill({ text: "shop" }))).toContain("The vault has no sign-in for http://news.example");
		await open("/strange", (path) => web.at(path, "news.example"));
		expect(await fault(fill())).toContain("There is no sign-in form");
		expect(await fault(fill({ target: "[type=password]" }))).toContain("not of the page's own site");
		await open("/new");
		expect(await fault(fill())).toContain("several fields for a password");
		expect(await open("/none")).not.toContain("vault");
		expect(await fault(fill())).toContain("There is no sign-in form");
		await open("/plain");
		const page = hand.tabs.current("one");
		expect(await fault(hand.whole("act", { action: "fill" }, undefined, async () => page?.run("document.forms[0].action = 'http://news.example/in'")))).toContain("has changed since this was planned");
		expect([taken, web.got]).toEqual([[], []]);
		const { inPlan } = await (hand.tools.tools.find(({ name }) => name === "browser_act")!).check({ action: "fill" }, hand.context());
		expect(inPlan).not.toBe(true);
	}, 60_000);

	test("an entry without a user name leaves that field to the model", async () => {
		const { fits, take } = host.secrets;
		Object.assign(host.secrets, { fits: async () => [{ name: "shop", label: "Tea shop", kind: "login", fields: ["password"] }] });
		await open("/plain");
		await hand.use("act", { action: "type", target: "[name=user]", text: "bo" });
		await fill();
		Object.assign(host.secrets, { fits, take });
		expect(new URLSearchParams(web.got[0].split(" ")[2]).get("user")).toBe("bo");
	}, 30_000);

	test("Secure has no vault: a sign-in is refused before the vault is asked, no name of an entry is told, and nothing typed is offered", async () => {
		const secure = hand.context("tight", { asking: "secure" });
		let asked = 0;
		const { fits, signIn } = host.secrets;
		Object.assign(host.secrets, { fits: async () => (asked++, []), signIn: async () => (asked++, "new") });
		try {
			expect(await hand.use("open", { url: shop("/plain") }, secure)).not.toContain("vault");
			const { needs = [] } = await hand.tools.tools.find(({ name }) => name === "browser_act")!.check({ action: "fill", text: "shop" }, secure);
			expect(needs.map(({ beyond }) => beyond)).toEqual([true]);
			expect(await fault(hand.whole("act", { action: "fill", text: "shop" }, secure))).toContain("The vault has no sign-in for");
			const page = hand.tabs.current("tight")!;
			for (const [target, text] of [["[name=user]", "ann"], ["[name=word]", "first1"]]) {
				await page.run(`document.querySelector("${target}").focus()`);
				await hand.tabs.browser.input(page.id, { type: "text", text });
			}
			await hand.tabs.browser.input(page.id, { type: "key", what: "down", key: "Enter", code: "Enter", keys: 0 });
			for (let n = 0; n < 200 && !web.got.some((line) => line.includes("first1")); n++) await new Promise((done) => setTimeout(done, 25));
			expect(web.got.join()).toContain("first1");
			await new Promise((done) => setTimeout(done, 1_500));
			expect([asked, page.offer]).toEqual([0, null]);
		} finally {
			Object.assign(host.secrets, { fits, signIn });
			hand.tabs.current("tight")?.close();
		}
	}, 30_000);

	test("what the user types and sends is offered once it worked, and nothing of it is the model's", async () => {
		const { tabs } = hand;
		const has = new Map<string, string>();
		Object.assign(host.secrets, {
			async signIn(at: string, user: string, password: string, keep: boolean) {
				const was = has.get(`${at} ${user}`);
				if (keep) has.set(`${at} ${user}`, password);
				return was === password ? "same" : was === undefined ? "new" : "changed";
			},
		});
		host.settings["browser.neverKept"] = [];
		const { id } = await tabs.browser.open(shop("/plain"));
		const page = tabs.pages.get(id)!;
		const wait = async (ready: () => boolean) => {
			for (const end = Date.now() + 8_000; !ready() && Date.now() < end; ) await new Promise((done) => setTimeout(done, 50));
		};
		/** Until it stands there. The page itself is asked: a script of the model's would count as the model's hand. */
		const write = async (text: string) => {
			for (const letter of text) await tabs.browser.input(id, { type: "text", text: letter });
			const written = () => page["call"]("Runtime.evaluate", { expression: "document.activeElement.value" }).then(({ result }) => result.value === text);
			for (const end = Date.now() + 8_000; !(await written()) && Date.now() < end; ) await new Promise((done) => setTimeout(done, 50));
		};
		const by = async (path: string, texts: Record<string, string>, enter = true) => {
			await page.go(shop(path));
			for (const [field, text] of Object.entries(texts)) {
				await page.run(`document.querySelector("[type=${field}],[name=${field}],#${field}").focus()`);
				await write(text);
			}
			for (const what of enter ? ["down", "up"] as const : []) await tabs.browser.input(id, { type: "key", what, key: "Enter", code: "Enter", keys: 0 });
		};
		const offer = async () => (await tabs.browser.pages()).find((one) => one.id === id)?.offer;
		await by("/plain", { user: "ann", password: "first1" });
		await wait(() => !!page.offer);
		expect(await offer()).toEqual({ site: shop(""), user: "ann", changed: false });
		expect(has.size).toBe(0);
		const did: unknown[][] = [];
		host.userDid = (...told) => void did.push(told);
		await tabs.browser.offered(id, true);
		expect(did).toMatchObject([[`Kept the sign-in for ${shop("")} in the vault`, [{ kind: "setting", state: "new", before: null, after: null }]]]);
		expect(JSON.stringify(did)).not.toMatch(/ann|first1/);
		expect([await offer(), [...has]]).toEqual([undefined, [[`${shop("")} ann`, "first1"]]]);

		// The name on a page of its own, then another password for it.
		await by("/name", { user: "ann" });
		await wait(() => page.url.endsWith("/word"));
		await page.settle();
		await page.run("document.querySelector('[type=password]').focus()");
		await write("second2");
		for (const what of ["down", "up"] as const) await tabs.browser.input(id, { type: "key", what, key: "Enter", code: "Enter", keys: 0 });
		await wait(() => !!page.offer);
		expect(await offer()).toMatchObject({ changed: true });
		await tabs.browser.offered(id, false);
		expect([await offer(), [...has.values()], did.length]).toEqual([undefined, ["first1"], 1]);

		// Not what it has, what didn't work, what nobody sent, nor on a site where the user wants none.
		const none = async () => {
			await new Promise((done) => setTimeout(done, 1_500));
			expect(page.offer).toBe(null);
		};
		await by("/plain", { user: "ann", password: "first1" });
		await none();
		// Wrong, and then the user goes elsewhere, where no password is asked for.
		await by("/app", { user: "bo", password: "wrong9" });
		await wait(() => web.got.some((one) => one.includes("wrong9")));
		await new Promise((done) => setTimeout(done, 1_200));
		await page.go(shop("/none"));
		await new Promise((done) => setTimeout(done, 3_000));
		await none();
		await by("/plain", { user: "bo", password: "unsent" }, false);
		await none();
		host.settings["browser.neverKept"] = [shop("")];
		await by("/plain", { user: "cy", password: "other3" });
		await none();
		host.settings["browser.neverKept"] = [];

		// What the model types or fills in was never the user's hand.
		await open("/plain");
		await hand.use("act", { action: "type", target: "[name=user]", text: "dee" });
		await hand.use("act", { action: "type", target: "[name=word]", text: "models4", submit: true });
		await open("/plain");
		await fill();
		await new Promise((done) => setTimeout(done, 1_500));
		expect((await tabs.browser.pages()).filter(({ offer }) => offer)).toEqual([]);
		page.close();
	}, 90_000);

	test("a press that doesn't get through leaves no password behind, and several entries are told apart", async () => {
		await open("/covered");
		const said = await fault(fill());
		expect(said).toContain("Something lies over it");
		expect(await hand.use("read")).toContain("type=password empty");
		expect(web.got).toEqual([]);
		const shot = await hand.whole("read", { what: "screenshot" });
		expect(readFileSync(shot.files?.[0] ?? "").length).toBeGreaterThan(1_000);
		logins.push({ name: "shop-2", label: "Shop of Bo", site: shop(""), user: "bo", password: "x7" });
		await open("/plain");
		expect(await fault(fill())).toContain(`The vault has several for ${shop("")}: "text" is one of shop ("Tea shop"), shop-2 ("Shop of Bo").`);
		await fill({ text: "shop-2" });
		expect(web.got).toEqual(["POST /in user=bo&word=x7"]);
	}, 30_000);
});
