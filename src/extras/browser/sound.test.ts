import { afterAll, beforeAll, expect, test } from "bun:test";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { tempFolder } from "../../testing";
import { madeIn } from "./sound";
import { fault, Hand, inBrowser, web } from "./testing.test";

test("the extension is nothing but a name and an empty page, and what another program made of it doesn't stay", () => {
	const folder = join(tempFolder(), "sound");
	expect(madeIn(folder)).toBe(folder);
	const manifest = join(folder, "manifest.json");
	expect(Object.keys(JSON.parse(readFileSync(manifest, "utf8"))).sort()).toEqual(["incognito", "manifest_version", "name", "version"]);
	expect(readFileSync(join(folder, "page.html"), "utf8")).not.toMatch(/script/i);
	const was = readFileSync(manifest, "utf8");
	writeFileSync(manifest, was.replace("}", ', "permissions": ["tabs"] }'));
	madeIn(folder);
	expect(readFileSync(manifest, "utf8")).toBe(was);
	expect(existsSync(join(folder, "page.html"))).toBe(true);
	// Where a file is in its way there is none: then all is silent.
	expect(madeIn(join(folder, "page.html"))).toBe("");
});

/** What a page of a site can do to be heard, and what comes of it. */
const NOISE = `(async () => {
	const made = new Audio(), placed = document.body.appendChild(document.createElement("video"));
	made.muted = false; made.autoplay = true; placed.play().catch(() => {});
	const tones = new AudioContext(), tone = new OscillatorNode(tones), loud = new AnalyserNode(tones);
	const same = tone.connect(loud).connect(tones.destination) === tones.destination;
	loud.disconnect(tones.destination);
	const words = new SpeechSynthesisUtterance(" "); speechSynthesis.speak(words);
	return [made.muted, placed.muted, same, words.volume].join();
})()`;

inBrowser("the sound of pages", () => {
	const hands: Hand[] = [];
	const hand = () => hands[hands.push(new Hand()) - 1];
	beforeAll(() => web.open());
	afterAll(async () => {
		await Promise.race([Promise.all(hands.map(({ tabs }) => tabs.end())), new Promise((done) => setTimeout(done, 4_000))]);
		web.close();
	});

	test("each page is muted by itself before it begins, and only the user's word lets one be heard", async () => {
		const own = hand(), { tabs } = own;
		await own.use("open", { url: web.at("/windows") });
		await own.use("open", { url: web.at("/more") }, own.context("two"));
		/** The tabs that the browser itself says are heard, but for the extension's own page. */
		const heard = () => tabs["sound"]?.["run"]("(async () => { const own = (await chrome.tabs.getCurrent()).id; return (await chrome.tabs.query({ muted: false })).map(({ id }) => id).filter((id) => id !== own) })()");
		const pages = () => tabs.browser.pages();
		expect((await pages()).map(({ sound }) => sound)).toEqual([false, false]);
		expect(await heard()).toEqual([]);
		// No script stands in its way: the tab itself is mute.
		expect(await tabs.current("one")?.run(NOISE)).toBe("false,false,true,1");

		const [first, other] = await pages();
		await tabs.browser.sound(first.id, true);
		expect((await pages()).map(({ sound }) => sound)).toEqual([true, false]);
		expect(await heard()).toEqual([tabs.pages.get(first.id)?.tab]);
		// It stays so on its next page. A window that it opens is a page of its own.
		await own.use("open", { url: web.at("/windows") });
		expect((await heard()).length).toBe(1);
		await own.use("act", { action: "click", target: "New window" });
		expect((await pages()).map(({ sound }) => sound)).toEqual([true, false, false]);
		expect((await heard()).length).toBe(1);
		await tabs.browser.sound(first.id, false);
		expect(await heard()).toEqual([]);
		await tabs.browser.sound(other.id, true);
		expect(await heard()).toEqual([tabs.pages.get(other.id)?.tab]);
	}, 60_000);

	test("a private page is silent for good, by a script in it", async () => {
		const own = hand(), { tabs } = own;
		const secure = own.context("one", { asking: "secure" });
		await own.use("open", { url: web.at("/more", "shop.example") }, secure);
		const page = tabs.current("one");
		expect(page?.info).toMatchObject({ incognito: true });
		expect(page?.info.sound).toBeUndefined();
		expect(await page?.run(NOISE)).toBe("true,true,true,0");
		expect(await fault(tabs.browser.sound(page?.id ?? "", true))).toContain("stays silent");
	}, 60_000);

	test("a browser that doesn't take the extension is silent as a whole, without a toggle", async () => {
		const own = hand(), { tabs } = own;
		writeFileSync(join(own.folder, "sound"), "A file is in its way");
		await own.use("open", { url: web.at("/more") });
		const page = tabs.current("one");
		expect(page?.info.sound).toBeUndefined();
		expect(await page?.run(NOISE)).toBe("true,true,true,0");
		expect(await fault(tabs.browser.sound(page?.id ?? "", true))).toContain("stays silent");
	}, 60_000);
});
