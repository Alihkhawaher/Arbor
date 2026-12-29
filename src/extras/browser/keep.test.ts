/** What a request sent goes into the vault, for a connector, and the model sees nothing of it. */

import { afterAll, beforeAll, expect, test } from "bun:test";
import { fault, Hand, inBrowser, MadeUpWeb } from "./testing.test";

const KEY = "made-up-key-0123456789";
const web: MadeUpWeb = new MadeUpWeb({
	"/": (_, answer) => answer.writeHead(200, { "content-type": "text/html", "set-cookie": ["sid=made-up-cookie-77; HttpOnly"] }).end(`<!doctype html><title>Shop</title><p>Tea</p><script>fetch("/stock", { headers: { "X-Api-Key": "${KEY}" } })</script>`),
	"/stock": (_, answer) => answer.writeHead(200, { "content-type": "application/json" }).end("[1]"),
});

inBrowser("a key of a site for a connector", () => {
	const hand = new Hand();
	const { vault } = hand.host;
	const NAME = "connectors/tea-shop/key";
	const context = hand.context();
	let number = "";
	const args = (more = {}) => ({ action: "keep", target: number, text: "x-api-key", name: NAME, ...more });
	const keep = (more = {}) => hand.whole("act", args(more), context);
	beforeAll(() => web.open());
	afterAll(async () => {
		await Promise.race([hand.tabs.end(), new Promise((done) => setTimeout(done, 4_000))]);
		web.close();
	});

	test("a header and a cookie go in, by their names; no answer has the value", async () => {
		await hand.use("open", { url: web.at("/", "shop.example") }, context);
		number = /#(\d+) GET .*\/stock/.exec(await hand.use("read", { what: "network" }, context))?.[1] ?? "";
		expect(await hand.use("read", { what: "request", id: Number(number) }, context)).toMatch(/x-api-key: \(hidden\)/i);
		const kept = await keep();
		expect(kept).toEqual({ ok: true, text: `Kept as "${NAME}" in the vault.` });
		expect(hand.needs.map(({ always, final }) => [always, final])).toEqual([[undefined, undefined]]);
		expect(hand.needs[0].why).toMatch(/^Puts "x-api-key" of .*shop\.example.* into the vault as "connectors\/tea-shop\/key": with it the connector tea-shop can act there/);
		expect(vault.get(NAME)).toBe(KEY);
		await keep({ text: "sid", name: "connectors/tea-shop/session" });
		expect(vault.get("connectors/tea-shop/session")).toBe("made-up-cookie-77");
		expect(JSON.stringify([context.told, hand.needs, hand.title])).not.toMatch(/made-up-(key|cookie)/);
		expect(context.told.flatMap(({ changed = [] }) => changed.map(({ state }) => state))).toEqual(["new", "new"]);
	}, 40_000);

	test("the same once more asks nothing new; another value in its place asks in Bypass too", async () => {
		await keep();
		expect(hand.needs.length).toBe(1);
		vault.set(NAME, "the user's own");
		await keep();
		expect(hand.needs.map(({ always, final }) => [always, final])).toEqual([[undefined, undefined], [true, true]]);
		expect(vault.get(NAME)).toBe(KEY);
		// It came into the vault while the user was asked: that wasn't what they said yes to.
		const between = hand.whole("act", args(), context, async () => void vault.set(NAME, "the user's own"));
		expect(await fault(between)).toContain("nothing was kept");
		expect(vault.get(NAME)).toBe("the user's own");
	}, 40_000);

	test("only for a connector, only what was sent, and neither in Plan nor in Secure", async () => {
		for (const name of ["provider/tea/key", "tea", "connectors/key", "connectors/tea-shop/a/b", ""]) expect(await fault(keep({ name }))).toContain("connectors/<connector>/<name>");
		const missing = await fault(keep({ text: "X-Other" }));
		expect(missing).toContain('sent no header "X-Other"');
		expect(missing).not.toContain(KEY);
		expect(await fault(keep({ target: "9999" }))).toContain("no request with this number");
		const act = hand.tools.tools.find(({ name }) => name === "browser_act");
		expect((await act?.check(args(), context))?.inPlan).toContain("In Plan mode");
		expect((await act?.check(args(), hand.context("one", { asking: "secure" })))?.needs).toEqual([{ why: "Uses the user's vault", beyond: true }]);
	}, 40_000);

	test("on the user's own page it needs no yes", async () => {
		await hand.use("open", { url: web.at("/") }, context);
		number = /#(\d+) GET .*\/stock/.exec(await hand.use("read", { what: "network" }, context))?.[1] ?? "";
		await keep({ name: "connectors/own/key" });
		expect(hand.needs).toEqual([]);
		expect(vault.get("connectors/own/key")).toBe(KEY);
	}, 40_000);
});
