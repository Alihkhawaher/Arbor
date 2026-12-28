import { afterAll, beforeAll, expect, test } from "bun:test";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { tempFolder } from "../../testing";
import { OwnRules, read } from "./own";
import { fault, Hand, inBrowser, MadeUpWeb } from "./testing.test";

const rules = (...lines: string[]) => {
	const file = join(tempFolder(), "rules.txt");
	writeFileSync(file, lines.join("\n"));
	return new OwnRules(file);
};
const why = (line: string) => {
	try {
		read(line);
		return "";
	} catch (error) {
		return (error as Error).message;
	}
};

test("an address: by its host, its start, its end, parts of it, its kind and its site", () => {
	const judge = (rule: string, url: string, type = "Script", page = "https://shop.example/a") => rules(rule).judge(url, type, page) === rule;
	for (const [rule, yes, no] of [
		["||ads.example^", "https://x.ads.example:8443/a", "https://ads.example.org/a"],
		["||ads.example^", "https://ads.example", "https://myads.example/a"],
		["||ads.example/a*z^", "https://ads.example/a/b/z?1", "https://ads.example/b/a/zz"],
		["|https://ads.", "https://ads.example/", "http://x.example/?https://ads."],
		["/banner.png|", "https://x.example/banner.png", "https://x.example/banner.png?2"],
		["/ads/*.gif?size=", "https://x.example/ads/1.gif?size=2", "https://x.example/ads/1xgif?size=2"],
	]) expect([rule, judge(rule, yes), judge(rule, no)]).toEqual([rule, true, false]);
	const url = "https://cdn.ads.example/x";
	expect([judge("||ads.example^$script,image", url), judge("||ads.example^$image", url), judge("||ads.example^$~script", url), judge("||ads.example^$xhr", url, "Fetch")]).toEqual([true, false, false, true]);
	const on = (rule: string, page: string) => judge(rule, url, "Script", page);
	expect([on("||ads.example^$domain=shop.example|~m.shop.example", "https://www.shop.example/"), on("||ads.example^$domain=shop.example|~m.shop.example", "https://m.shop.example/"), on("||ads.example^$domain=shop.example", "https://news.example/")]).toEqual([true, false, false]);
	expect([on("||ads.example^$third-party", "https://www.ads.example/"), on("||ads.example^$3p", "https://shop.co.uk/"), on("||ads.example^$~third-party", "https://www.ads.example/")]).toEqual([false, true, true]);
	const both = rules("||ads.example^", "@@||cdn.ads.example^");
	expect([both.judge(url, "Script", ""), both.judge("https://ads.example/", "Script", ""), both.judge("https://other.example/", "Script", "")]).toEqual(["", "||ads.example^", undefined]);
	// The browser asks about at least as much.
	expect(rules("||ads.example^a?b*c^", "@@||x.example^", "##.ad").watch).toEqual(["*ads.example*a\\?b*c*"]);
});

test("a place on a page: where it is hidden, and where not", () => {
	expect(rules("##.ad", "shop.example,~m.shop.example##div > .banner", "news.example#@#.ad", "###top", "#@##top").places).toEqual([
		["#top", [], ["*"]], ["div > .banner", ["shop.example"], ["m.shop.example"]], [".ad", [], ["news.example"]],
	]);
	for (const place of [".a, .b", "#x .y", "a[href*=\"ad(s\"]", "[data-x]", "div:not(.a, [b='c']) > p", ":is(h1, h2):has(> .ad)", "li:nth-child(2n + 1)", ".md\\:ad", "*", "x-ad::before"]) expect([place, why(`##${place}`)]).toEqual([place, ""]);
});

test("what can't be read is refused with the reason", () => {
	for (const [line, reason] of [
		["", "no rule in it"], ["! a comment", "no rule in it"], ["*", "nearly every address"], ["||a^", "nearly every address"], ["two words", "no spaces"],
		["||ads.example^$popup", '"$popup" isn\'t known'], ["||ads.example^$document", "A whole page"], ["||ads.example^$domain=shop.example/a", "is no site"], ["/ad[sx]+/", "regular expression"],
		["shop.example/path##.ad", "is no site"], ["shop.*##.ad", "is no site"], ["##+js(set, a, 1)", "run no scripts"], ["##^script", "run no scripts"], ["##.a:has-text(ad)", ":has-text("], ["##.a:not(.b", ":not("],
		["##.a[b", "no CSS selector"], ["##..a", "no CSS selector"], ["##.a{} .b", "no CSS selector"], ["#?#.a", '"#?#" isn\'t known'], ["# a comment", "no rule in it"], ["a.example#?#.a", '"#?#" isn\'t known'], ["||ads.example^\n||b.example^", "one line"],
	]) expect(why(line)).toContain(reason);
});

test("the file: who added each and where; what a person wrote in it stays", () => {
	const file = join(tempFolder(), "rules.txt");
	const own = new OwnRules(file);
	expect(own.list()).toEqual([]);
	expect(existsSync(file)).toBe(false);
	own.add(" ||ads.example^ ", "user", "shop.example");
	const added = own.add("##.banner", "model", "");
	expect(added).toMatchObject({ id: "##.banner", text: "##.banner", by: "model", site: "" });
	expect(Math.abs(Date.now() - added.at)).toBeLessThan(120_000);
	expect(readFileSync(file, "utf8")).toMatch(/^! by the user, \d{4}-\d\d-\d\d \d\d:\d\d, shop\.example\n\|\|ads\.example\^\n! by the agent, [\d-]+ [\d:]+\n##\.banner\n$/);
	// A person writes into it while Arbor runs.
	writeFileSync(file, `! mine\n@@||cdn.example^\nnot to be read $$$ at all\n${readFileSync(file, "utf8")}`);
	expect(own.list().map(({ text, by, site, at }) => [text, by, site, at > 0])).toEqual([["##.banner", "model", "", true], ["||ads.example^", "user", "shop.example", true], ["@@||cdn.example^", "user", "", false]]);
	expect(() => own.add("||ads.example^", "model", "")).toThrow("such a rule already");
	expect(() => own.remove("||doubleclick.net^")).toThrow("@@||cdn.example^");
	own.remove("||ads.example^");
	expect(readFileSync(file, "utf8")).toMatch(/^! mine\n@@\|\|cdn\.example\^\nnot to be read \$\$\$ at all\n! by the agent, .+\n##\.banner\n$/);
	expect(new OwnRules(file).list().length).toBe(2);
});

inBrowser("own rules on a page", () => {
	const page = (body: string) => `<!doctype html><title>Shop</title>${body}`;
	const web: MadeUpWeb = new MadeUpWeb({
		"/": page(`<h1>Shop</h1><p class=banner>Buy shoes</p><p id=note>A note</p><script src="/stats.js"></script><script>
			const add = (host, path) => document.body.append(Object.assign(document.createElement("script"), { src: "http://" + host + ":" + location.port + path }));
			add("ad.doubleclick.net", "/ad.js"); add("cdn.example", "/kit.js")</script>`),
		"/stats.js": "document.body.append(' Counted.')", "/ad.js": "document.body.append(' An ad.')", "/kit.js": "document.body.append(' The kit.')",
	});
	const hand = new Hand();
	const at = () => web.at("/", "shop.example");
	beforeAll(() => web.open());
	afterAll(async () => {
		await Promise.race([hand.tabs.end(), new Promise((done) => setTimeout(done, 4_000))]);
		web.close();
	});
	const ads = (action: string, rule?: string) => hand.use("ads", { action, ...(rule && { rule }) });
	const info = () => hand.tabs.current("one")?.info.ads;

	test("the agent sees what was left out, lets it in for the site and keeps it out again, without a question", async () => {
		const said = await hand.use("open", { url: at() });
		expect(said).toContain("Counted. The kit.");
		expect(said).toContain('browser_ads lets them in: with "off"');
		expect(info()).toEqual({ count: 1, by: [{ name: "doubleclick.net", count: 1 }], shown: false });
		expect(await ads("look")).toContain("- doubleclick.net: 1");
		const off = await ads("off");
		expect(hand.needs).toEqual([]);
		expect(off).toContain("An ad.");
		expect(off).toContain("Everything is let in on shop.example now.");
		expect(info()).toEqual({ count: 0, by: [], shown: true });
		expect(hand.host.settings["browser.adsShown"]).toEqual(["shop.example"]);
		expect(await ads("on")).not.toContain("An ad.");
		expect(hand.host.settings["browser.adsShown"]).toEqual([]);
		// The user's button does the same.
		const { browser } = hand.tabs;
		const [{ id }] = await browser.pages();
		await browser.showAds(id, true);
		expect((await browser.pages())[0].ads?.shown).toBe(true);
		await browser.showAds(id, false);
		expect(await hand.use("open", { url: web.at("/") })).toContain("An ad.");
		expect(info()).toBeUndefined();
	}, 60_000);

	test("an own rule leaves out, lets through and hides, at once or with the next load", async () => {
		await hand.use("open", { url: at() });
		expect(await ads("add", "shop.example##.banner")).toContain("hidden at once");
		expect(await hand.use("read")).not.toContain("Buy shoes");
		await ads("add", "/stats.js$script");
		await hand.tabs.browser.addRule("@@||doubleclick.net^", "shop.example");
		const own = await hand.use("open", { url: at() });
		expect(own).toContain("An ad.");
		expect(own).toContain("The kit.");
		expect(own).not.toMatch(/Counted|Buy shoes/);
		expect(info()?.by).toEqual([{ name: "/stats.js$script", count: 1 }]);
		expect((await hand.tabs.browser.rules()).map(({ text, by, site }) => [text, by, site])).toEqual([
			["@@||doubleclick.net^", "user", "shop.example"], ["/stats.js$script", "model", "shop.example"], ["shop.example##.banner", "model", "shop.example"],
		]);
		expect(await ads("look")).toMatch(/\/stats\.js\$script \(yours.*\n- shop\.example##\.banner/);
		// Where all is let in, own rules do nothing either.
		const off = await ads("off");
		for (const word of ["Counted", "Buy shoes"]) expect(off).toContain(word);
		expect(await ads("add", "###note")).toContain("It does nothing on shop.example now");
		await ads("on");
		await ads("remove", "shop.example##.banner");
		const read = await hand.use("read");
		expect(read).toContain("Buy shoes");
		expect(read).not.toContain("A note");
		expect(await fault(ads("add", "##.a:has-text(x)"))).toContain("more than a style can do");
		expect(await fault(ads("remove", "||nowhere.example^"))).toContain("no own rule");
	}, 60_000);

	test("a private page writes down nowhere where it was", async () => {
		const secure = hand.context("two", { asking: "secure" });
		await hand.use("open", { url: at() }, secure);
		const before = JSON.stringify(hand.host.settings);
		expect(await hand.use("ads", { action: "off" }, secure)).toContain("Everything is let in");
		expect(JSON.stringify(hand.host.settings)).toBe(before);
		expect(secure.told).toEqual([]);
		await hand.use("ads", { action: "add", rule: "||private.example^" }, secure);
		expect((await hand.tabs.browser.rules())[0]).toMatchObject({ text: "||private.example^", site: "" });
	}, 60_000);
});
