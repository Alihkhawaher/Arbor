/** The page's parts in a real browser, by keys and mouse, in the installed Edge or Chrome without a window. Skipped where there is none. */
import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { join } from "node:path";
import { Browser, browserPath, buildDemo } from "./browser";

const inPage = test.skipIf(!browserPath);

describe("the page", () => {
	let browser: Browser;
	let address = "";
	let visit = 0;
	const open = async (screen: string, theme = "dark", query = "") => {
		await browser.open(`${address}?${visit++}${query}#${screen},${theme}`);
		await browser.frame();
	};
	const run = <T,>(code: string) => browser.run<T>(code);
	/** The name of what has the keyboard. */
	const focused = () => run<string>("(document.activeElement.getAttribute('aria-label') ?? document.activeElement.textContent).trim().slice(0, 60)");

	beforeAll(async () => {
		if (!browserPath) return;
		address = await buildDemo(join(import.meta.dirname, "../../.tools/look/test"));
		browser = await Browser.start();
		await browser.size(900, 800);
	}, 30_000);
	afterAll(async () => {
		await browser?.close();
	}, 30_000);

	inPage("a menu: arrows, letters, Esc gives the keyboard back", async () => {
		await open("parts");
		await run("document.querySelector('[aria-label=More]').focus()");
		await browser.key("Enter");
		await browser.until("document.querySelector('[role=menu]')");
		expect(await focused()).toBe("RenameF2");
		await browser.key("ArrowUp");
		expect(await focused()).toBe("Delete");
		await browser.key("k");
		expect(await focused()).toBe("Keep at the top");
		await browser.key("Escape");
		expect(await run("document.querySelector('[role=menu]')")).toBeNull();
		expect(await focused()).toBe("More");
		await browser.click("[aria-label=More]");
		await browser.until("document.querySelector('[role=menu]')");
		await browser.click("h2");
		expect(await run("document.querySelector('[role=menu]')")).toBeNull();
	});

	inPage("a choice: search, arrows, Enter, and Esc changes nothing", async () => {
		await open("parts");
		const name = () => run<string>("document.querySelector('[role=combobox]').textContent");
		expect(await name()).toBe("wren-8b");
		await run("document.querySelector('[role=combobox]').focus()");
		await browser.key("ArrowDown");
		await browser.until("document.activeElement.placeholder === 'Find'");
		await browser.type("vis");
		expect(await run("document.querySelectorAll('[role=option]').length")).toBe(1);
		await browser.key("Escape");
		expect(await name()).toBe("wren-8b");
		await browser.key("Enter");
		await browser.type("lighthouse small");
		expect(await run("document.querySelector('.item.on .cut').textContent")).toBe("lighthouse-small");
		await browser.key("ArrowDown");
		await browser.key("Enter");
		expect(await name()).toBe("lighthouse-small-fast");
		expect(await focused()).toBe("Model: lighthouse-small-fast");
	});

	inPage("one stop for the Tab key in a segmented choice and in tabs; arrows choose", async () => {
		await open("parts");
		await run("document.querySelector('[role=radio][aria-checked=true]').focus()");
		await browser.key("ArrowRight");
		expect(await run("document.querySelector('[role=radio][aria-checked=true]').textContent")).toBe("Three");
		expect(await run("[...document.querySelectorAll('[role=radio]')].map((each) => each.tabIndex).join()")).toBe("-1,-1,0");
		await run("document.querySelector('[role=tab]').focus()");
		await browser.key("End");
		expect(await run("document.querySelector('[role=tab][aria-selected=true]').textContent")).toBe("Browser");
	});

	inPage("a dialog keeps the keyboard, stands on Cancel, and gives it back", async () => {
		await open("parts");
		await run("document.querySelector('.button.risky').focus()");
		await browser.key("Enter");
		await browser.until("document.querySelector('dialog[open]')");
		expect(await focused()).toBe("CancelEsc");
		await browser.key("Escape");
		await browser.until("!document.querySelector('dialog')");
		expect(await focused()).toBe("Delete");
	});

	inPage("a secret is dots until it is asked for", async () => {
		await open("parts");
		const type = () => run("document.querySelector('[aria-label=Key]').type");
		expect(await type()).toBe("password");
		await browser.click("[aria-label=Show]");
		expect(await type()).toBe("text");
	});

	inPage("a tip comes at once by the keyboard and goes with Esc", async () => {
		await open("parts");
		await run("document.querySelector('.button.risky').focus()");
		await browser.key("Tab");
		await browser.until("document.querySelector('.tip')?.textContent === 'Settings  Ctrl ,'");
		await browser.key("Escape");
		await browser.until("!document.querySelector('.tip')");
	});

	inPage("arrows go from row to row, a branch and a folded group included", async () => {
		await open("chats");
		await run("document.querySelector('.row.on > button').focus()");
		await browser.key("ArrowDown");
		expect(await focused()).toMatch(/^Longer loans in winter/);
		await browser.key("End");
		expect(await focused()).toBe("Read the old catalogue");
		await run("document.querySelector('.group > button').click()");
		await browser.frame();
		expect(await run("document.querySelectorAll('.row').length")).toBe(4);
	});

	inPage("a question is not answered by what was being typed as it came, then by Enter and Esc", async () => {
		const answer = () => run("document.body.dataset.answer ?? null");
		const wait = () => run("new Promise((done) => setTimeout(done, 550))");
		await open("chat");
		await browser.key("Enter");
		expect(await answer()).toBeNull();
		await wait();
		await browser.key("Enter");
		expect(await answer()).toBe("yes");
		await browser.key("Escape");
		expect(await answer()).toBe("no");
		// Enter in a box with text is for the text.
		await run("document.querySelector('.composer textarea').focus()");
		await browser.type("no, wait");
		await run("delete document.body.dataset.answer");
		await browser.key("Enter");
		expect(await answer()).toBeNull();
	});

	inPage("every text can be read in every theme", async () => {
		const poor = `(() => {
			const rgb = (text) => { const list = text.replace(/^\\w+\\((srgb)?/, "").match(/[\\d.e-]+/g).map(Number); return text.startsWith("color(") ? [...list.slice(0, 3).map((each) => each * 255), list[3] ?? 1] : [...list.slice(0, 3), list[3] ?? 1]; };
			const light = (color) => color.slice(0, 3).map((each) => (each /= 255) <= 0.04045 ? each / 12.92 : ((each + 0.055) / 1.055) ** 2.4).reduce((sum, each, at) => sum + each * [0.2126, 0.7152, 0.0722][at], 0);
			const found = [];
			const walk = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
			while (walk.nextNode()) {
				const at = walk.currentNode.parentElement;
				if (!walk.currentNode.data.trim() || !at.checkVisibility({ opacityProperty: true })) continue;
				let ground = at;
				while (ground && rgb(getComputedStyle(ground).backgroundColor)[3] < 1) ground = ground.parentElement;
				const two = [light(rgb(getComputedStyle(at).color)), light(rgb(getComputedStyle(ground ?? document.body).backgroundColor))].sort((a, b) => b - a);
				const contrast = (two[0] + 0.05) / (two[1] + 0.05);
				if (contrast < 4.45) found.push(at.className + " " + walk.currentNode.data.trim().slice(0, 30) + " " + contrast.toFixed(2));
			}
			return found;
		})()`;
		await open("chat");
		for (const theme of await run<string[]>("themes")) {
			for (const screen of ["chat", "answer", "parts", "chats"]) {
				await open(screen, theme);
				expect({ theme, screen, poor: await run(poor) }).toEqual({ theme, screen, poor: [] });
			}
		}
	}, 60_000);

	const box = "document.querySelector('.long-list > [tabindex]')";
	const toEnd = `${box}.scrollHeight - ${box}.clientHeight - ${box}.scrollTop`;
	/** Which row is at the upper edge, and where it is. */
	const first = () =>
		run<{ row: string; at: number }>(`(() => { const top = ${box}.getBoundingClientRect().top;
			const row = [...document.querySelectorAll(".long-row")].find((each) => each.getBoundingClientRect().bottom > top + 1);
			return { row: row.getAttribute("aria-posinset"), text: row.textContent.slice(0, 30), at: Math.round(row.getBoundingClientRect().top - top) }; })()`);

	inPage("a long list draws few rows, follows its end, and lets the reader go", async () => {
		await open("long", "dark", "&rows=10000");
		expect(await run("document.querySelectorAll('.long-row').length")).toBeLessThan(80);
		expect(await run<number>(toEnd)).toBeLessThan(2);
		for (let piece = 0; piece < 20; piece++) {
			await run("piece()");
			await browser.frame();
			expect(await run<number>(toEnd)).toBeLessThan(2);
		}
		await browser.wheel(".long-list", -400);
		await browser.until("document.querySelector('[aria-label=\"To the end\"]')");
		await browser.run("new Promise((done) => setTimeout(done, 300))");
		const before = await first();
		for (let piece = 0; piece < 20; piece++) {
			await run("piece()");
			await browser.frame();
		}
		expect(await first()).toEqual(before);
		await browser.click("[aria-label='To the end']");
		await browser.frame();
		expect(await run<number>(toEnd)).toBeLessThan(2);
	}, 20_000);

	inPage("what the reader looks at stays when something above it changes", async () => {
		await open("long", "dark", "&rows=2000");
		await run(`${box}.scrollTop = 30000`);
		await browser.frame();
		await browser.frame();
		const before = await first();
		// Rows go and come far above; then one that is drawn, just above the edge, grows.
		await run("change((all) => all.slice(300))");
		await browser.frame();
		const less = await first();
		expect([less.at, Number(less.row)]).toEqual([before.at, Number(before.row) - 300]);
		await run(`(() => { const top = ${box}.getBoundingClientRect().top;
			const above = [...document.querySelectorAll(".long-row")].filter((each) => each.getBoundingClientRect().bottom < top);
			above.at(-1).firstChild.style.paddingBottom = "137px"; })()`);
		await browser.frame();
		await browser.frame();
		expect(await first()).toEqual(less);
	});

	inPage("scrolling up through rows nobody has seen never jumps", async () => {
		await open("long", "dark", "&rows=3000");
		// By hand in steps: each must move what is seen by just as much.
		const jumps = await run<number[]>(`(async () => {
			const box = ${box}, jumps = [];
			for (let step = 0; step < 150; step++) {
				const top = box.getBoundingClientRect().top;
				const row = [...document.querySelectorAll(".long-row")].find((each) => each.getBoundingClientRect().bottom > top + 1);
				const before = row.getBoundingClientRect().top;
				box.scrollTop -= 90;
				await new Promise((done) => requestAnimationFrame(() => setTimeout(done)));
				if (row.isConnected) jumps.push(Math.abs(row.getBoundingClientRect().top - before - 90));
			}
			return jumps;
		})()`);
		expect(jumps.length).toBeGreaterThan(100);
		expect(Math.max(...jumps)).toBeLessThan(1.5);
	}, 20_000);

	inPage("a row with the keyboard stays, however far one scrolls", async () => {
		await open("long", "dark", "&rows=2000");
		await run("document.querySelector('.long-row button').focus()");
		const name = await focused();
		await run(`${box}.scrollTop = 0`);
		await browser.frame();
		expect(await focused()).toBe(name);
	});

	inPage("300 pieces of an answer at the end of 10,000 rows: no frame takes long", async () => {
		await open("long", "dark", "&rows=10000");
		await run("new Promise((done) => setTimeout(done, 500))");
		const took = await run<{ longest: number; middle: number; work: number }>(`(async () => {
			const frames = [], work = [];
			let last = performance.now();
			for (let count = 0; count < 300; count++) {
				const start = performance.now();
				piece();
				await new Promise((done) => requestAnimationFrame(() => setTimeout(() => { work.push(performance.now() - start); done(); })));
				const now = performance.now();
				frames.push(now - last);
				last = now;
			}
			const sorted = frames.sort((a, b) => a - b);
			return { longest: sorted.at(-1), middle: sorted[150], work: Math.max(...work) };
		})()`);
		console.log(`300 pieces: the longest frame ${took.longest.toFixed(1)} ms, the middle one ${took.middle.toFixed(1)} ms`);
		expect(took.longest).toBeLessThan(50);
		expect(await run<number>(toEnd)).toBeLessThan(2);
	}, 30_000);

	inPage("nothing complained", () => expect(browser.complaints).toEqual([]));
});
