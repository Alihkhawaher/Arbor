/** A card of the vault in a payment form: filled in and never sent, and neither number nor code comes back to the model. */

import { afterAll, beforeAll, beforeEach, expect, test } from "bun:test";
import { fault, Hand, inBrowser, MadeUpWeb } from "./testing.test";

const page = (body: string) => `<!doctype html><title>Made up</title>${body}`;
const web: MadeUpWeb = new MadeUpWeb({
	"/plain": page(`<form method=post action="/paid"><input name=email type=email><input name=a autocomplete=cc-number><input name=b autocomplete=cc-name>
		<input name=c autocomplete=cc-exp><input name=d type=password autocomplete=cc-csc><button>Weiter</button></form>
		<input id=copy aria-label=Copy><form method=post action="/news"><button>Subscribe</button></form>`),
	"/paid": page("<p>Thanks, paid with 1234</p>"),
	/** As an app does it: no form, lists for the date, and a picture of the card that is drawn as it is typed. */
	"/app": page(`<label>Card number <input id=n></label><label>Expiry month <select id=m><option value="">-<option value=1>January<option value=8>August</select></label>
		<label>Expiry year <select id=y><option>2028<option>2029</select></label><label>Security code <input id=s></label><p id=drawn></p>
		<button onclick="console.log('sends ' + s.value); fetch('/paid', { method: 'POST', body: JSON.stringify([n.value, m.value, y.value, s.value]) })">Pay now</button>
		<script>n.oninput = () => (drawn.textContent = 'Your card: ' + n.value.replace(/(.{4})(?=.)/g, '$1 '))</script>`),
	"/arabic": page(`<form method=post action="/paid"><label>رقم البطاقة <input name=n></label><label>تاريخ الانتهاء <input name=u placeholder="MM/YYYY"></label><label>رمز الأمان <input name=c></label><button>ادفع</button></form>`),
	"/small": page(`<form><input name=n autocomplete=cc-number maxlength=4><input name=c autocomplete=cc-csc></form>`),
	"/late": page(`<form><input name=n autocomplete=cc-number><select name=y autocomplete=cc-exp-year><option>2031</select></form>`),
	"/away": page(`<form method=post action="http://news.example:PORT/paid"><input name=n autocomplete=cc-number><input name=c autocomplete=cc-csc><button>Pay</button></form>`),
	"/gift": page(`<form><label>Gift card number <input name=n></label><label>Security code <input name=c></label></form>`),
	"/strange": page(`<iframe id=in width=600></iframe><script>document.getElementById("in").src = "http://news.example:" + location.port + "/plain"</script>`),
	"/both": page(`<form method=post action="/in"><input name=user><input type=password name=word><button>Sign in</button></form><form method=post action="/paid"><input name=n autocomplete=cc-number><input name=c type=password autocomplete=cc-csc></form>`),
});
const NUMBER = "4000 0012 3456 1234", DIGITS = "4000001234561234", CODE = "907";
const FORMS = [NUMBER, DIGITS, "4000-0012", "4000+0012", "4000%200012", "40000012", CODE];

inBrowser("a card of the vault", () => {
	const hand = new Hand();
	const { secrets } = hand.host;
	const shop = (path: string) => web.at(path, "shop.example");
	const BLUE = { number: NUMBER, holder: "Ann Tea", until: "08/29", code: CODE };
	let cards: Record<string, Record<string, string>>;
	let taken: string[];
	const fill = (more = {}) => hand.whole("act", { action: "fill", ...more });
	const open = (path: string) => hand.use("open", { url: shop(path) });

	beforeAll(async () => {
		await web.open();
		const { pages } = web as unknown as { pages: Record<string, string> };
		pages["/away"] = pages["/away"].replace("PORT", String(web.port));
		Object.assign(secrets, {
			fits: async () => Object.entries(cards).map(([name, fields]) => ({ name, label: `My ${name}`, kind: "card", fields: Object.keys(fields) })),
			take: async (_: unknown, { name, fields, who, at }: { name: string; fields: string[]; who: string; at: string }) => {
				taken.push(`${name} ${fields} ${who} ${at}`);
				return Object.fromEntries(fields.map((field) => [field, cards[name][field]]));
			},
		});
	});
	beforeEach(() => {
		[cards, taken] = [{ blue: BLUE }, []];
		web.got.length = 0;
	});
	afterAll(async () => {
		await Promise.race([hand.tabs.end(), new Promise((done) => setTimeout(done, 4_000))]);
		web.close();
	});
	/** The last question: before it one may stand for using the site at all. */
	const asked = async (action: string, more = {}) => (await hand.refused("act", { action, ...more })).at(-1);
	const clean = (text: string) => {
		for (const form of FORMS) expect(text).not.toContain(form);
		return text;
	};

	test("it is filled in and not sent; whatever sends that form pays, and the model reads neither number nor code", async () => {
		expect(await open("/plain")).toContain(`The user's vault has for this payment form: blue ("My blue").`);
		const { text } = await fill({ text: "blue" });
		expect([hand.title, hand.needs]).toEqual([`Fill in the card "My blue" on shop.example:${web.port}`, []]);
		expect(clean(text)).toContain(`The card "My blue" is filled in: number, holder, until, code. Nothing was sent.`);
		expect([taken, web.got]).toEqual([[`blue number,holder,until,code the browser ${shop("")}`], []]);
		expect(text.match(/" (type=password )?filled in/g)).toHaveLength(4);
		// No way around: by a script, a picture, or the clipboard.
		expect(await fault(hand.whole("run", { script: "document.title" }))).toContain("The vault has filled something in");
		for (const what of ["screenshot", "full_screenshot"]) expect(await fault(hand.whole("read", { what }))).toContain("there is no picture of it");
		await hand.use("act", { action: "click", target: "[name=a]" });
		for (const key of ["Control+A", "Control+C"]) await hand.use("act", { action: "press", text: key });
		await hand.use("act", { action: "click", target: "#copy" });
		expect(clean(await hand.use("act", { action: "press", text: "Control+V" }))).toMatch(/"Copy" value="(?!.*\d{3})/);

		expect(await asked("click", { target: "Subscribe" })).toBe(`Sends something to shop.example:${web.port}: "Subscribe"`);
		expect(await asked("click", { target: "Weiter" })).toBe(`May buy or pay something on shop.example:${web.port}: "Weiter"`);
		expect(await asked("press", { target: "[name=a]", text: "Enter" })).toBe(`May buy or pay something on shop.example:${web.port}: "a"`);
		expect(web.got).toEqual([]);
		const after = await hand.use("act", { action: "click", target: "Weiter" });
		expect(after).toContain("Thanks, paid with 1234");
		expect(Object.fromEntries(new URLSearchParams(web.got[0].split(" ")[2]))).toEqual({ email: "", a: DIGITS, b: "Ann Tea", c: "08/29", d: CODE });
		const list = await hand.use("read", { what: "network" }), id = Number(/#(\d+) POST/.exec(list)?.[1]);
		const sent = await hand.use("read", { what: "request", id });
		expect(sent).toContain("(hidden: a card of the vault stands on the page)");
		clean([after, list, sent, JSON.stringify(hand.kept)].join("\n"));
		// It is another page now.
		expect((await hand.whole("read", { what: "screenshot" })).files).toHaveLength(1);
	}, 60_000);

	test("an app without a form: lists for the date, what it draws of the number and what it logs", async () => {
		await open("/app");
		const { text } = await fill();
		expect(clean(text)).toContain("Your card: (hidden)");
		expect(await asked("click", { target: "Pay now" })).toBe(`May buy or pay something on shop.example:${web.port}: "Pay now"`);
		const after = await hand.use("act", { action: "click", target: "Pay now" });
		expect(web.got).toEqual([`POST /paid ${JSON.stringify([DIGITS, "8", "2029", CODE])}`]);
		const told = await hand.use("read", { what: "console" });
		expect(told).toContain("sends (hidden)");
		clean([after, told, await hand.use("read", { what: "network" }), JSON.stringify(hand.kept)].join("\n"));
	}, 60_000);

	test("words in Arabic, a long year, and what the vault doesn't have is the user's to type", async () => {
		cards = { blue: { number: DIGITS, until: "08/29" } };
		await open("/arabic");
		expect((await fill()).text).toContain(`filled in: number, until. Nothing was sent. The vault doesn't have its code: the user types that in`);
		await hand.use("act", { action: "click", target: "ادفع" });
		expect(Object.fromEntries(new URLSearchParams(web.got[0].split(" ")[2]))).toEqual({ n: DIGITS, u: "08/2029", c: "" });
	}, 30_000);

	test("nothing at all where a part doesn't fit, in a strange frame, for a gift card, or on a form that is another one by then", async () => {
		await open("/small");
		expect(clean(await fault(fill()))).toContain("The field for the card's number doesn't take what the vault has, so nothing was filled in");
		await open("/late");
		expect(clean(await fault(fill()))).toContain("The field for the card's year doesn't take");
		expect(await hand.use("read")).toMatch(/textbox "n" empty/);
		taken = [];
		for (const path of ["/gift", "/strange"]) {
			expect(await open(path)).not.toContain("payment form");
			expect(await fault(fill({ text: "blue" }))).toContain("There is no sign-in form");
		}
		await open("/plain");
		const now = hand.tabs.current("one");
		expect(await fault(hand.whole("act", { action: "fill" }, undefined, async () => now?.run("document.forms[0].action = 'http://news.example/paid'")))).toContain("has changed since this was planned");
		expect([taken, web.got]).toEqual([[], []]);
		await open("/plain");
		const { take } = secrets;
		secrets.take = async (...given) => (await now?.run("document.forms[0].remove()"), take(...given));
		expect(await fault(fill())).toContain("There is no sign-in form");
		secrets.take = take;
		await open("/away");
		expect(await hand.refused("act", { action: "fill" })).toEqual([`Fills in the card "My blue" on shop.example:${web.port}, in a form that goes to ${web.at("", "news.example")}`]);
	}, 60_000);

	test("a card for a form that goes elsewhere asks in Bypass once: here, or by the vault's own switch", async () => {
		await open("/away");
		const needs = async () => (await hand.tools.tools.find(({ name }) => name === "browser_act")!.check({ action: "fill" }, hand.context("one", { asking: "bypass" }))).needs;
		expect(await needs()).toMatchObject([{ always: true, final: true }]);
		const { fits } = secrets;
		secrets.fits = async (at) => (await fits(at)).map((one) => ({ ...one, asks: true as const }));
		const asked = await needs();
		secrets.fits = fits;
		expect(asked).toMatchObject([{ always: true }]);
		expect(asked?.[0].final).toBeUndefined();
	}, 60_000);

	test("several cards are told apart, a sign-in beside it stays one, and Secure has neither", async () => {
		cards.red = BLUE;
		await open("/plain");
		expect(await fault(fill())).toContain(`The vault has several cards: "text" is one of blue ("My blue"), red ("My red").`);
		expect(await fault(fill({ text: "green" }))).toContain(`no card "green"`);
		await open("/both");
		expect(await fault(fill())).toContain("The vault has no sign-in for");
		expect((await fill({ text: "red" })).text).toContain(`"My red" is filled in: number, code`);
		await hand.use("act", { action: "reload" });
		const act = hand.tools.tools.find(({ name }) => name === "browser_act")!;
		expect((await act.check({ action: "fill", text: "red" }, hand.context("one", { asking: "secure" }))).needs?.[0].beyond).toBe(true);
		cards = {};
		await open("/plain");
		expect(await fault(fill())).toContain("The vault has no card for");
	}, 60_000);
});
