import { afterAll, beforeAll, expect, test } from "bun:test";
import { spawn } from "node:child_process";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { tempFolder } from "../../testing";
import { until } from "../testing.test";
import { App, PATIENT, type Shared } from "./app";
import { fault, Hand, inBrowser, MadeUpWeb } from "./testing.test";

/** A made-up Windows app. What it has stands in a file, which a test changes as the other Arbor would; what it hears in another. `how`: "now", so many ms, "never", "silent" after its hello, "writes" for long, "ends" at the first request. */
const PROGRAM = `
import { appendFileSync, readFileSync, writeFileSync } from "node:fs";
import { createInterface } from "node:readline";
const [folder, how] = process.argv.slice(2), has = () => JSON.parse(readFileSync(folder + "/has.json", "utf8"));
const put = (now) => (writeFileSync(folder + "/has.json", JSON.stringify(now)), now);
const under = (url, name) => { const { hostname } = new URL(url); return hostname === name || hostname.endsWith("." + name); };
const script = 'if (location.protocol === "http:") { let first = true; const tell = (more) => arborTell(JSON.stringify({ hides: location.href, ...more }));'
	+ 'globalThis.arborHide = (css) => { const sheet = new CSSStyleSheet(); sheet.replaceSync(css); document.adoptedStyleSheets.push(sheet); if (first) setTimeout(() => tell({ words: [".late"] })); first = false }; tell() }';
const does = {
	hello: () => ({ version: 1, script, ...has() }),
	judge: ({ page, url, kind, lists }) => {
		const { sites, rules } = has();
		if (sites.some((site) => under(page, site))) return { goes: true };
		const rule = rules.find(({ rule }) => rule.startsWith("||") && under(url, rule.slice(2, -1)))?.rule;
		if (rule) return { goes: false, network: new URL(url).hostname, rule };
		if (lists === false || under(page, "localhost")) return { goes: true };
		if (url.includes("/kit.js")) return { goes: false, network: "kit.example", instead: { type: "text/javascript", body: Buffer.from("document.body.append(' In its place.')").toString("base64") } };
		return under(url, "listed.example") || (kind === "Popup" && url.includes("/pop")) ? { goes: false, network: "listed.example" } : { goes: true };
	},
	hide: ({ words, lists }) => ({ css: lists === false ? null : words ? ".late { display: none !important }" : ".listed { display: none !important }" }),
	"let in": ({ page, is }) => { const now = has(), name = page.replace(/^www\\./, ""); now.sites = now.sites.filter((site) => site !== name); if (is) now.sites.push(name); return { sites: put(now).sites }; },
	add: ({ rule, by, site }) => { const now = has(); if (rule.includes("$wrong")) return { error: "The app says what is wrong." }; if (!now.rules.some((one) => one.rule === rule)) now.rules.push({ rule, by, site }); return { rules: put(now).rules }; },
	take: ({ rule }) => { const now = has(); now.rules = now.rules.filter((one) => one.rule !== rule); return { rules: put(now).rules }; },
	look: has,
};
writeFileSync(folder + "/begun.json", JSON.stringify({ pid: process.pid, env: Object.keys(process.env) }));
createInterface({ input: process.stdin }).on("line", (line) => {
	appendFileSync(folder + "/heard.txt", line + "\\n");
	const { id, do: what, ...more } = JSON.parse(line);
	if (how === "never" || (how === "silent" && what !== "hello")) return;
	if (how === "writes" && what === "add") Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 900);
	if (how === "ends" && what === "judge") process.exit(1);
	setTimeout(() => process.stdout.write(JSON.stringify({ id, ...does[what](more) }) + "\\n"), Number(how) || 0);
}).on("close", () => process.exit(0));
`;

export function madeUpApp(how = "now", has: Partial<Shared> = {}) {
	const folder = tempFolder();
	writeFileSync(join(folder, "app.mjs"), PROGRAM);
	const read = (name: string) => (existsSync(join(folder, name)) ? readFileSync(join(folder, name), "utf8") : "");
	const put = (now: Partial<Shared>) => writeFileSync(join(folder, "has.json"), JSON.stringify({ sites: [], rules: [], ...now }));
	put(has);
	return {
		folder, put, program: { file: process.execPath, cwd: dirname(process.execPath), args: [join(folder, "app.mjs"), folder, how] },
		has: () => JSON.parse(read("has.json")) as Shared,
		begun: () => JSON.parse(read("begun.json") || "null") as { pid: number; env: string[] } | null,
		heard: (what?: string) => read("heard.txt").split("\n").filter(Boolean).map((line) => JSON.parse(line)).filter((one) => !what || one.do === what),
	};
}
const runs = (pid = 0) => {
	try {
		return process.kill(pid, 0);
	} catch {
		return false;
	}
};
const met = (made: ReturnType<typeof madeUpApp>, ended = () => {}) => new Promise<App>((done) => App.start(made.program, done, ended));

test("a silent app holds up nobody for long, and isn't asked for a while", async () => {
	const made = madeUpApp("silent");
	const app = await met(made);
	expect(app.awake).toBe(true);
	const waited = async () => {
		expect(await app.ask("judge", {})).toBe(null);
		return performance.now();
	};
	// The second one came later. When the first gives up, it doesn't wait on.
	const [one, two] = await Promise.all([waited(), new Promise((done) => setTimeout(done, 150)).then(waited)]);
	expect(two - one).toBeLessThan(50);
	expect(app.awake).toBe(false);
	app.end();
	await until(() => !runs(made.begun()?.pid));
});

test("while it writes a rule down no request waits for that, and right afterwards it is asked again", async () => {
	const app = await met(madeUpApp("writes"));
	const added = app.ask("add", { rule: "||own.example^", by: "user", site: "" }, PATIENT);
	expect(await app.ask("judge", { page: "http://shop.example/", url: "http://own.example/", kind: "Script" })).toBe(null);
	expect(app.awake).toBe(false);
	expect((await added)?.rules.length).toBe(1);
	expect(app.awake).toBe(true);
	expect(await app.ask("judge", { page: "http://shop.example/", url: "http://own.example/", kind: "Script" })).toMatchObject({ goes: false, rule: "||own.example^" });
	app.end();
});

test("one that never says hello, isn't there, or says what nobody can read, isn't asked", async () => {
	for (const program of [madeUpApp("never").program, { file: join(tempFolder(), "none.exe"), cwd: dirname(process.execPath), args: [] }, { file: process.execPath, cwd: dirname(process.execPath), args: ["-e", "console.log('what?')"] }]) {
		let ended = 0;
		const app = App.start(program, () => expect("met").toBe("never"), () => ended++);
		expect(app.awake).toBe(false);
		if (program.args.at(-1) !== "never") await until(() => ended === 1);
		app.end();
		expect(ended).toBe(1);
		expect(await app.ask("judge", {})).toBe(null);
	}
});

test("it gets none of our keys, and ends with us, also when we are killed", async () => {
	const made = madeUpApp();
	const child = spawn(process.execPath, ["-e", `import { App } from ${JSON.stringify(resolve(import.meta.dirname, "app.ts"))}; App.start(${JSON.stringify(made.program)}, () => console.log("met"), () => {}); setInterval(() => {}, 1000)`],
		{ stdio: ["ignore", "pipe", "inherit"], windowsHide: true, env: { ...process.env, MADE_UP_API_KEY: "made-up" } });
	await new Promise((done) => child.stdout.once("data", done));
	const { pid, env } = made.begun() ?? { pid: 0, env: [] };
	expect(env.filter((name) => /KEY|TOKEN|ARBOR|SECRET/i.test(name))).toEqual([]);
	expect(runs(pid)).toBe(true);
	child.kill("SIGKILL");
	await until(() => !runs(pid));
});

inBrowser("with the Windows app", () => {
	const page = (body: string) => `<!doctype html><title>Shop</title>${body}`;
	const got: string[] = [];
	const say = (text: string) => (ask: any, answer: any) => (got.push(`${ask.headers.host.split(":")[0]}${ask.url}`), answer.writeHead(200, { "content-type": "text/javascript" }).end(text));
	const web: MadeUpWeb = new MadeUpWeb({
		"/": page(`<p class=listed>Buy shoes</p><p class=banner>Our own</p><p>Tea</p><script>
			const add = (host, path) => document.body.append(Object.assign(document.createElement("script"), { src: "http://" + host + ":" + location.port + path }));
			add("x.listed.example", "/ad.js"); add("cdn.example", "/kit.js"); add("own.example", "/own.js"); add("ad.doubleclick.net", "/big.js");
			setTimeout(() => document.body.insertAdjacentHTML("beforeend", "<p class=late>Buy more</p>"), 50)</script><iframe src="javascript:''"></iframe>`),
		"/ad.js": say("document.body.append(' An ad.')"), "/kit.js": say("document.body.append(' The kit.')"), "/own.js": say("document.body.append(' Own ran.')"), "/big.js": say("document.body.append(' A big one.')"),
		"/opens": page(`<button onclick="window.open('/pop')">Pop</button><button onclick="window.open('/fine')">Fine</button>`), "/pop": page("An ad's window"), "/fine": page("A fine window"),
	});
	const hands: Hand[] = [];
	const handWith = (made: ReturnType<typeof madeUpApp>, settings = {}) => {
		const hand = new Hand();
		Object.assign(hand.host.settings, settings);
		hand.host.set = (key, value) => ((hand.host.settings[key] = value), hand.tabs.settled());
		hand.tabs.find = async () => made.program;
		hands.push(hand);
		return hand;
	};
	/** Opens an empty page, so that the app has said hello before the one that counts. */
	const ready = async (hand: Hand) => {
		await hand.tabs.browser.open("about:blank");
		await until(() => hand.tabs["app"]?.there);
		await hand.tabs["alike"]["turn"];
	};
	const shop = (path = "/", host = "shop.example") => web.at(path, host);
	const info = (hand: Hand) => hand.tabs.current("one")?.info.ads;
	const end = (hand: Hand) => Promise.race([hand.tabs.end(), new Promise((done) => setTimeout(done, 4_000))]);
	beforeAll(() => web.open());
	afterAll(async () => {
		await Promise.all(hands.map(end));
		web.close();
	});

	test("its lists count: for requests, what stands in their place, hidden places and windows; and it ends with the browser", async () => {
		const made = madeUpApp();
		const hand = handWith(made);
		await ready(hand);
		const said = await hand.use("open", { url: shop() });
		expect(said).toMatch(/In its place\./);
		expect(said).not.toMatch(/An ad|The kit|Buy shoes/);
		// It alone decides: its lists here don't have this one.
		expect(said).toContain("A big one.");
		expect(said).toContain("ad networks (listed.example, kit.example)");
		expect(info(hand)).toEqual({ count: 2, by: [{ name: "listed.example", count: 1 }, { name: "kit.example", count: 1 }], shown: false });
		await until(async () => !(await hand.use("read")).includes("Buy more"));
		expect(made.heard("judge").find(({ url }) => url.includes("/ad.js"))).toMatchObject({ page: shop(), from: shop(), kind: "Script" });
		expect(made.heard("judge").some(({ url }) => url === shop())).toBe(false);

		await hand.use("open", { url: shop("/opens") });
		await hand.use("act", { action: "click", target: "Pop" });
		await until(() => hand.tabs.of("one").length === 1 && info(hand)?.count === 1);
		expect(await hand.use("act", { action: "click", target: "Fine" })).toContain("A fine window");
		expect(hand.tabs.of("one").length).toBe(2);
		await end(hand);
		await until(() => !runs(made.begun()?.pid));
	}, 60_000);

	test("own rules and sites: one set for both, whoever changes it", async () => {
		const made = madeUpApp();
		const hand = handWith(made);
		await ready(hand);
		const { browser } = hand.tabs;
		await browser.addRule("||own.example^", "shop.example");
		expect(made.has().rules).toEqual([{ rule: "||own.example^", by: "user", site: "shop.example" }]);
		// The app reads more than we do, and says itself what is wrong.
		expect((await browser.addRule("||pop.example^$popup", "")).text).toBe("||pop.example^$popup");
		expect(await fault(browser.addRule("||a.example^$wrong", ""))).toBe("The app says what is wrong.");
		expect((await browser.rules()).map(({ text }) => text)).toEqual(["||pop.example^$popup", "||own.example^"]);
		expect(await hand.use("open", { url: shop() })).not.toContain("Own ran");
		expect(info(hand)?.by.find(({ name }) => name === "||own.example^")?.count).toBe(1);
		// With the switch off, and on the user's own pages, only the own rules count.
		hand.host.settings["browser.ads"] = false;
		for (const url of [shop(), web.at("/")]) {
			const said = await hand.use("open", { url });
			expect(said).toContain("An ad.");
			expect(said).not.toContain("Own ran");
		}
		hand.host.settings["browser.ads"] = true;
		// The other Arbor takes the rule away and lets a site in: with the next page.
		made.put({ sites: ["news.example"], rules: [] });
		await hand.use("open", { url: shop() });
		await until(async () => !(await browser.rules()).length);
		expect(hand.host.settings["browser.adsShown"]).toEqual(["news.example"]);
		expect(await hand.use("open", { url: shop("/", "news.example") })).toContain("An ad.");
		expect(info(hand)?.shown).toBe(true);
		await hand.use("ads", { action: "on" });
		expect(made.has().sites).toEqual([]);
		// What the app can't follow stays here, whatever else changes.
		hand.tabs.own.put("||a.example^$wrong", "user", "");
		await hand.use("ads", { action: "off" });
		await hand.use("ads", { action: "on" });
		await hand.use("open", { url: shop() });
		await hand.tabs["alike"]["turn"];
		expect((await browser.rules()).map(({ text }) => text)).toEqual(["||a.example^$wrong"]);
		expect(made.has().rules).toEqual([]);
		// In the settings.
		hand.host.set("browser.adsShown", ["https://www.tea.example/a"]);
		await until(() => made.has().sites.includes("tea.example"));
		hand.host.set("browser.adsShown", []);
		await until(() => !made.has().sites.length);
	}, 60_000);

	test("a private page's site is let in here alone, and told to nobody", async () => {
		const made = madeUpApp();
		const hand = handWith(made);
		await ready(hand);
		const secure = hand.context("two", { asking: "secure" });
		expect(await hand.use("open", { url: shop() }, secure)).not.toContain("An ad.");
		const before = made.heard("judge").length;
		expect(await hand.use("ads", { action: "off" }, secure)).toContain("An ad.");
		expect(made.heard("let in")).toEqual([]);
		expect(made.heard("judge").length).toBe(before);
		expect(JSON.stringify(hand.host.settings)).not.toContain("shop.example");
	}, 60_000);

	test("what was here goes over once; when the app is gone, what it had last counts; a new one gets all", async () => {
		const made = madeUpApp("now", { sites: ["there.example"], rules: [{ rule: "||there.example^", by: "agent", site: "" }] });
		const hand = handWith(made, { "browser.adsShown": ["https://here.example/a"] });
		const { browser } = hand.tabs;
		await browser.addRule("||own.example^", "");
		await ready(hand);
		expect(made.has()).toEqual({ sites: ["there.example", "here.example"], rules: [{ rule: "||there.example^", by: "agent", site: "" }, { rule: "||own.example^", by: "user", site: "" }] });
		expect(hand.host.settings["browser.adsShown"]).toEqual(["https://here.example/a", "there.example"]);
		expect((await browser.rules()).map(({ text, by }) => [text, by])).toEqual([["||there.example^", "model"], ["||own.example^", "user"]]);
		expect(readFileSync(join(hand.folder, "before-windows-app.txt"), "utf8")).toMatch(/here\.example\/a\n! by the user, [^\n]+\n\|\|own\.example\^\n$/);
		await end(hand);
		// Changed on both sides while the browser was closed: each change counts, and nothing comes back.
		await browser.removeRule("||there.example^");
		hand.host.settings["browser.adsShown"] = ["there.example", "new.example"];
		made.put({ sites: ["here.example", "there.example"], rules: [{ rule: "||there.example^", by: "agent", site: "" }] });
		await ready(hand);
		expect(made.has()).toEqual({ sites: ["there.example", "new.example"], rules: [] });
		expect([hand.host.settings["browser.adsShown"], await browser.rules()]).toEqual([["there.example", "new.example"], []]);
		await end(hand);
		// Taken off this computer.
		hand.tabs.find = async () => "Taken off.";
		expect(await hand.use("open", { url: shop("/", "new.example") })).toContain("A big one.");
		expect(await hand.use("open", { url: shop() })).not.toContain("A big one.");
		await end(hand);
		const other = madeUpApp();
		hand.tabs.find = async () => other.program;
		await ready(hand);
		expect(other.has().sites).toEqual(["there.example", "new.example"]);
	}, 60_000);

	test("nothing waits until it is found, and a window that was there before is no ad's", async () => {
		const made = madeUpApp();
		const hand = handWith(made);
		let found = () => {};
		hand.tabs.find = () => new Promise((done) => (found = () => done(made.program)));
		await hand.use("open", { url: shop("/opens") });
		expect(await hand.use("act", { action: "click", target: "Fine" })).toContain("A fine window");
		found();
		await until(() => hand.tabs["app"]?.there);
		await hand.tabs["alike"]["turn"];
		const window = hand.tabs.current("one");
		await window?.go(shop("/pop"));
		expect(await hand.use("read")).toContain("An ad's window");
		expect(hand.tabs.of("one").length).toBe(2);
		expect(made.heard("judge").some(({ kind }) => kind === "Popup")).toBe(false);
	}, 60_000);

	test("no request is held up for good: not when something goes wrong, nor when the browser ends meanwhile", async () => {
		const hand = handWith(madeUpApp());
		await ready(hand);
		const judge = hand.tabs["judge"];
		let asked = 0;
		Object.assign(hand.tabs, { judge: async () => (asked++, Promise.reject(new Error("Made up"))) });
		expect(await hand.use("open", { url: shop() })).toContain("An ad.");
		await hand.use("open", { url: shop("/opens") });
		const before = asked;
		expect(await hand.use("act", { action: "click", target: "Pop" })).toContain("An ad's window");
		expect(asked).toBeGreaterThan(before);
		Object.assign(hand.tabs, { judge });
		const page = hand.tabs.current("one");
		for (const odd of ["", "what?", "null", "7", '{"words":7}', '{"hides":{},"words":[null]}']) await page?.["hide"]("gone", 1, odd);

		const other = madeUpApp("silent");
		const silent = handWith(other);
		await ready(silent);
		const opened = silent.use("open", { url: shop() }).catch(() => {});
		await until(() => other.heard("judge").length);
		const begun = Date.now();
		await end(silent);
		await opened;
		expect(Date.now() - begun).toBeLessThan(5_000);
		await until(() => !runs(other.begun()?.pid));
	}, 60_000);

	test("without a word from it, or when it ends, the short list and the own rules count as before", async () => {
		for (const how of ["never", "silent", "ends"]) {
			const made = madeUpApp(how);
			const hand = handWith(made);
			await hand.tabs.browser.addRule("||own.example^", "");
			if (how !== "never") {
				await hand.tabs.browser.open("about:blank");
				await until(() => hand.tabs["app"]?.there);
			}
			const said = await hand.use("open", { url: shop() });
			expect([how, said.includes("An ad."), said.includes("A big one."), said.includes("Own ran")]).toEqual([how, true, false, false]);
			expect(info(hand)?.by.map(({ name }) => name).sort()).toEqual(["doubleclick.net", "||own.example^"]);
			await hand.tabs.browser.addRule("shop.example##.banner", "");
			expect(await hand.use("read")).not.toContain("Our own");
			await end(hand);
		}
	}, 90_000);
});
