/** The page in a real browser, by keys and mouse, with a made-up program behind it: in the installed Edge or Chrome without a window. Skipped where there is none. */
import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import type { AddressInfo } from "node:net";
import { homedir } from "node:os";
import { join } from "node:path";
import { Browser, browserPath } from "./browser";
import { startWeb } from "../cli/web";
import { openConnect } from "../connect";
import { SERVICES } from "../connect/mcp/search";
import { openEngine } from "../engine";
import { openExtras } from "../extras";
import { models as allModels } from "../models";
import { openArbor } from "../program";
import { openTools } from "../tools";
import { Hand } from "../tools/hand";
import { MODEL, madeUpModels, PROVIDER, tempFolder } from "./index";
import { openPage, pageFolder } from "./page";
import { type BrowserInput, type BrowserPage, type Item, ModelError, type ModelInfo, type Place, type Rewind, type VaultSync } from "../api";
import { ANSWER, ask, command, EDIT, GONE, lastCall, longChat, type MadeUpLibrary, madeUpLibrary, manyModels, numbered, say, strangeSchedule, strangeTimer, tool } from "./library";
import { THEMES } from "./themes";

delete (SERVICES as Partial<typeof SERVICES>).firecrawl; // It is real, and a new Arbor asks it for its tools.

type SyncState = Awaited<ReturnType<VaultSync["state"]>>;

/** Longer than anything here waits for: a test that runs out of time takes the browser from all that follow. */
const inPage = (name: string, run: () => unknown, longest = 20_000) => test.skipIf(!browserPath)(name, run, longest);

describe("the page", () => {
	let browser: Browser;
	let made: MadeUpLibrary;
	/** The parts on their wall, or a session with this program behind it. */
	const parts = (theme = "dark") => openPage(browser, null, theme, "testing/parts.tsx");
	const open = (session: string | null, set?: (program: MadeUpLibrary) => void, theme?: string) => openAt({ page: "chat", session }, set, theme);
	const openAt = async (place: Place, set?: (program: MadeUpLibrary) => void, theme = "dark") => {
		made = madeUpLibrary(place);
		set?.(made);
		await openPage(browser, made, theme);
		await browser.rest();
	};
	const run = <T,>(code: string) => browser.run<T>(code);
	/** Presses one of the buttons under what going back would do, once it is known. */
	const goBack = async (words: string) => {
		const button = `[...document.querySelectorAll('dialog:has(.rewind) .foot .button:not([disabled])')].find((each) => each.querySelector('.cut').textContent === ${JSON.stringify(words)})`;
		await browser.until(button);
		await run(`${button}.click()`);
	};
	/** The name of what has the keyboard. */
	const focused = () => run<string>("(document.activeElement.getAttribute('aria-label') ?? document.activeElement.textContent).trim().slice(0, 60)");

	beforeAll(async () => {
		if (!browserPath) return;
		browser = await Browser.start();
		await browser.size(900, 800);
	}, 60_000);
	afterAll(async () => {
		await browser?.close();
	}, 30_000);

	inPage("a menu: arrows, letters, Esc gives the keyboard back", async () => {
		await parts();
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
		await parts();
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
		await parts();
		await run("document.querySelector('[role=radio][aria-checked=true]').focus()");
		await browser.key("ArrowRight");
		expect(await run("document.querySelector('[role=radio][aria-checked=true]').textContent")).toBe("Three");
		expect(await run("[...document.querySelectorAll('[role=radio]')].map((each) => each.tabIndex).join()")).toBe("-1,-1,0");
		await run("document.querySelector('[role=tab]').focus()");
		await browser.key("End");
		expect(await run("document.querySelector('[role=tab][aria-selected=true]').textContent")).toBe("Browser");
	});

	inPage("a dialog keeps the keyboard, stands on Cancel, and gives it back", async () => {
		await parts();
		await run("document.querySelector('.button.risky').focus()");
		await browser.key("Enter");
		await browser.until("document.querySelector('dialog[open]')");
		expect(await focused()).toBe("CancelEsc");
		await browser.key("Escape");
		await browser.until("!document.querySelector('dialog')");
		expect(await focused()).toBe("Delete");
	});

	inPage("a secret is dots until it is asked for", async () => {
		await parts();
		const type = () => run("document.querySelector('[aria-label=Key]').type");
		expect(await type()).toBe("password");
		await browser.click("[aria-label=Show]");
		expect(await type()).toBe("text");
	});

	inPage("a tip comes at once by the keyboard and goes with Esc", async () => {
		await parts();
		await run("document.querySelector('.button.risky').focus()");
		await browser.key("Tab");
		await browser.until("document.querySelector('.tip')?.textContent === 'Settings  Ctrl ,'");
		await browser.key("Escape");
		await browser.until("!document.querySelector('.tip')");
	});

	inPage("the tip of a session says its new name as soon as it has one", async () => {
		await openAt({ page: "sessions" }, (program) => program.update("done", { title: "" }));
		await run("[...document.querySelectorAll('.tree .title')].find((each) => each.textContent === 'New session').id = 'fresh'");
		// Else the list takes the keyboard a moment after the window has it, and a tip that is about to come goes with that.
		await run("document.querySelector('.tree > [tabindex=\"0\"]').focus()");
		await browser.hover("#fresh");
		await browser.until("document.querySelector('.tip')?.textContent.startsWith('New session')");
		made.update("done", { title: "Seeds for spring" });
		await browser.until("document.querySelector('.tip')?.textContent.startsWith('Seeds for spring')");
	});

	inPage("arrows go from row to row, a branch and a folded group included", async () => {
		await parts();
		await run("document.querySelector('.row.on > button').focus()");
		await browser.key("ArrowDown");
		expect(await focused()).toMatch(/^Longer loans in winter/);
		await browser.key("End");
		expect(await focused()).toBe("Read the old catalogue");
		await run("document.querySelector('.group > button').click()");
		await browser.frame();
		expect(await run("document.querySelectorAll('.row').length")).toBe(2);
	});

	const wait = (ms: number) => run(`new Promise((done) => setTimeout(done, ${ms}))`);
	const inBrowser = (program: MadeUpLibrary) => void (program.begins.where = "browser");
	const type = async (text: string) => {
		await run("document.querySelector('.composer textarea').focus()");
		await browser.type(text);
	};

	inPage("a question is not answered by what was being typed as it came, then by Enter, Ctrl+Enter or Esc", async () => {
		const answers: [keys: string, yes: boolean, again: boolean][] = [["Enter", true, false], ["Ctrl+Enter", true, true], ["Escape", false, false]];
		for (const [keys, yes, again] of answers) {
			await open("late");
			await wait(550);
			await browser.key(keys);
			await browser.rest();
			expect(lastCall(made, "backend.answer")).toEqual(["late", 9, { type: "approval", yes, again, words: "" }]);
			expect(await run("document.querySelector('.ask')")).toBeNull();
		}
		await openPage(browser, madeUpLibrary({ page: "chat", session: "winter" }));
		made = madeUpLibrary();
		await openPage(browser, made);
		await browser.until("document.querySelector('.ask')");
		await browser.key("Enter");
		expect(lastCall(made, "backend.answer")).toBeUndefined();
	});

	inPage("where a question warns, Enter alone allows nothing, not even on the button: Ctrl+Enter does, or a click", async () => {
		const warns = (program: MadeUpLibrary) => void (program.chats.late = numbered([command("rm notes.txt", { state: "waits", ask: { type: "approval", why: ["This would be gone for good: notes.txt"], again: "in this session", warns: true } })]));
		const short = () => run<string | null>("document.querySelector('.ask .short')?.textContent ?? null");
		const keys = () => run("[...document.querySelectorAll('.ask .button')].map((each) => each.querySelector('kbd')?.textContent ?? '')");
		await open("late", warns);
		await wait(550);
		expect([await keys(), await short()]).toEqual([["Ctrl Enter", "", "Esc"], null]);
		await browser.key("Enter");
		await browser.rest();
		expect([answers(), await short()]).toEqual([[], "Enter alone isn't enough for this. Press Ctrl+Enter, or the button."]);
		await run("document.querySelector('.ask .go').focus()");
		await browser.key("Enter");
		await browser.rest();
		expect(answers()).toEqual([]);
		// Nor on the one for good, which says yes to more; Shift+Enter neither.
		const focus = (index: number) => run(`document.querySelectorAll(".ask .buttons > .button")[${index}].focus()`);
		for (const index of [0, 1]) {
			await open("late", warns);
			await wait(550);
			await focus(index);
			for (const key of ["Enter", "Shift+Enter"]) await browser.key(key);
			await browser.rest();
			expect([answers(), await short()]).toEqual([[], "Enter alone isn't enough for this. Press Ctrl+Enter, or the button."]);
			// Space is the key for a button, and no habit.
			await browser.key(" ");
			await browser.rest();
			expect(lastCall(made, "backend.answer")?.[2]).toEqual({ type: "approval", yes: true, again: index === 1, words: "" });
		}
		// "Reject" is no yes: Enter presses it.
		await open("late", warns);
		await wait(550);
		await focus(2);
		await browser.key("Enter");
		await browser.rest();
		expect(lastCall(made, "backend.answer")?.[2]).toEqual({ type: "approval", yes: false, again: false, words: "" });
		// What only opens the lines that are folded opens them.
		await open("late", (program) => void (program.chats.late = numbered([command(Array(60).fill("rm notes.txt").join("\n"), { state: "waits", ask: { type: "approval", why: ["Gone for good"], again: null, warns: true } })])));
		await browser.until("document.querySelector('.ask .more-lines button')");
		await run("document.querySelector('.ask .more-lines button').focus()");
		await browser.key("Enter");
		await browser.rest();
		expect([answers(), await short(), await run("document.querySelector('.ask .more-lines')")]).toEqual([[], null, null]);
		await open("late", warns);
		await wait(550);
		await browser.key("Ctrl+Enter");
		await browser.rest();
		expect(lastCall(made, "backend.answer")).toEqual(["late", 1, { type: "approval", yes: true, again: false, words: "" }]);
		await open("late", warns);
		await browser.click(".ask .go");
		expect(lastCall(made, "backend.answer")?.[2]).toEqual({ type: "approval", yes: true, again: false, words: "" });
		await open("late", warns);
		await wait(550);
		await browser.key("Escape");
		expect(lastCall(made, "backend.answer")?.[2]).toEqual({ type: "approval", yes: false, again: false, words: "" });
	});

	inPage("words in the message box answer what waits: a no with its reason, or an answer of one's own", async () => {
		await open("late");
		await wait(550);
		await type("Use the small test first");
		await browser.key("Enter");
		await browser.rest();
		expect(lastCall(made, "backend.answer")).toEqual(["late", 9, { type: "approval", yes: false, again: false, words: "Use the small test first" }]);
		expect(await run("document.querySelector('.composer textarea').value")).toBe("");
		await open("winter");
		await type("Only those of members");
		await browser.key("Enter");
		await browser.rest();
		expect(lastCall(made, "backend.answer")).toEqual(["winter", 4, { type: "question", text: "Only those of members" }]);
		await open("winter");
		await browser.click(".answers .button:last-child");
		expect(lastCall(made, "backend.answer")?.[2]).toEqual({ type: "question", text: "Both" });
	});

	const ALLOW = { type: "approval" as const, why: ["Runs a command"], again: "for `npm test`" };
	const WAITS = { state: "waits" as const, ask: ALLOW };
	const answers = () => made.calls.filter(([call]) => call === "backend.answer").map(([, , item]) => item);
	const inBox = () => run("document.querySelector('.composer textarea').value");

	inPage("the half second begins anew when the keys come to the next question, or the question changes", async () => {
		await open("late", (program) => (program.chats.late = numbered([command("npm test", WAITS), command("npm run build", WAITS)])));
		await wait(550);
		await browser.key("Enter");
		await browser.key("Enter");
		expect(answers()).toEqual([1]);
		await wait(550);
		made.change("late", { type: "set", id: 2, fields: { detail: "npm run clean", ask: { ...ALLOW, why: ["Deletes files"] } } });
		await browser.frame();
		await browser.key("Enter");
		expect(answers()).toEqual([1]);
		await wait(550);
		await browser.key("Enter");
		expect(answers()).toEqual([1, 2]);
	});

	inPage("nothing is allowed that is out of sight: the first press brings it, however far away it is", async () => {
		for (const top of ["box.scrollHeight - box.clientHeight - 700", "0"]) {
			await open("late", (program) => (program.chats.late = [...longChat(300), ...numbered([command("npm test", WAITS)], 301)]));
			await run(`{ const box = document.querySelector(".long-list > [tabindex]"); box.scrollTop = ${top}; }`);
			await browser.rest();
			await wait(550);
			const seen = () => run("(() => { const card = document.querySelector('.ask').getBoundingClientRect(), box = document.querySelector('.long-list').getBoundingClientRect(); return card.top >= box.top && card.bottom <= box.bottom; })()");
			expect(await seen()).toBe(false);
			await browser.key("Enter");
			await browser.rest();
			expect(answers()).toEqual([]);
			expect(await seen()).toBe(true);
			await wait(550);
			await browser.key("Ctrl+Enter");
			expect(answers()).toEqual([301]);
		}
	});

	inPage("a command is allowed only when all of it is here, and says how many of its lines are out of sight", async () => {
		const whole = `echo one${"\n".repeat(31)}&& rm -r notes`;
		let give = () => {};
		made = madeUpLibrary({ page: "chat", session: "late" });
		made.chats.late = numbered([command("echo one", { ...WAITS, detail: "echo one", cut: true })]);
		const item = { ...made.chats.late[0], detail: whole, cut: false } as Item;
		made.backend = { ...made.backend, item: () => new Promise((done) => (give = () => done(item))) };
		await openPage(browser, made);
		await browser.until("document.querySelector('.ask')");
		await wait(550);
		await browser.key("Enter");
		expect(answers()).toEqual([]);
		expect(await run("document.querySelector('.ask .go').disabled")).toBe(true);
		give();
		await browser.until("document.querySelector('.more-lines')");
		expect(await run("document.querySelector('.ask .go').disabled")).toBe(false);
		expect(await run("document.querySelector('.more-lines').textContent")).toBe("22 more lines");
		await browser.click(".more-lines button");
		await browser.rest();
		expect(await run("document.querySelector('.more-lines')")).toBeNull();
		expect(await run("document.querySelector('.long').clientHeight")).toBe(32 * 20);
		await wait(550);
		await browser.key("Enter");
		await browser.rest();
		await wait(550);
		await browser.key("Enter");
		expect(answers()).toEqual([1]);
	});

	inPage("nothing folded is allowed: the first press opens it, the next one counts, by keys and by the mouse", async () => {
		const folded = () => run<boolean>("Boolean(document.querySelector('.more-lines'))");
		const long = (program: MadeUpLibrary) => void (program.chats.late = numbered([command("x", { ...WAITS, detail: Array.from({ length: 60 }, (_, line) => `echo ${line}`).join("\n") })]));
		const click = () => browser.click(".ask .go");
		for (const [allow, again] of [[() => browser.key("Enter"), false], [() => browser.key("Ctrl+Enter"), true], [click, false]] as const) {
			await open("late", long);
			await wait(550);
			expect(await folded()).toBe(true);
			await allow();
			await browser.rest();
			expect([answers(), await folded()]).toEqual([[], false]);
			// Pressed twice in a hurry is pressed once.
			await allow();
			expect(answers()).toEqual([]);
			await wait(550);
			await allow();
			expect(lastCall(made, "backend.answer")).toEqual(["late", 1, { type: "approval", yes: true, again, words: "" }]);
		}
		// A no needs nothing to be open.
		await open("late", long);
		await wait(550);
		await browser.key("Escape");
		expect(lastCall(made, "backend.answer")?.[2]).toMatchObject({ yes: false });
	});

	inPage("the files that would be gone stand one in a line under the reason, and are folded and opened like the rest", async () => {
		const ask = { type: "approval" as const, why: ["Runs a command", GONE], again: null };
		const buttons = () => run("[...document.querySelectorAll('.more-lines')].map((each) => each.textContent)");
		for (const [detail, folded] of [["rm drafts/*", ["11 more lines"]], [`rm drafts/*${"\necho".repeat(14)}`, ["5 more lines", "11 more lines"]]] as const) {
			await open("late", (program) => void (program.chats.late = numbered([command("x", { ...WAITS, detail, ask })])));
			await wait(550);
			expect(await run("[...document.querySelectorAll('.ask .why')].map((each) => each.textContent)")).toEqual(["Runs a command", GONE.split("\n\n")[0].replaceAll("`", "")]);
			expect(await buttons()).toEqual([...folded]);
			// One press opens all of it.
			await browser.key("Enter");
			await browser.rest();
			expect([answers(), await buttons()]).toEqual([[], []]);
			expect(await run("[...document.querySelectorAll('.ask .long')].at(-1).clientHeight")).toBe(21 * 20);
			await wait(550);
			await browser.key("Enter");
			expect(answers()).toEqual([1]);
		}
	});

	inPage("only Enter and Ctrl+Enter allow, and once: not with Shift or Alt, nor while Enter is held on the button", async () => {
		await open("late");
		await wait(550);
		const press = (keys: string, at: string) => run<boolean>(`document.querySelector(${JSON.stringify(at)}).dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", bubbles: true, cancelable: true, ${keys} }))`);
		for (const keys of ["shiftKey: true", "altKey: true", "ctrlKey: true, shiftKey: true"]) expect(await press(keys, "main")).toBe(true);
		// On a button the browser itself would press it: that is what is taken away.
		for (const keys of ["shiftKey: true", "altKey: true", "repeat: true"]) expect(await press(keys, ".ask .go")).toBe(false);
		expect(await press("", ".ask .go")).toBe(true);
		expect(answers()).toEqual([]);
		await browser.key("Enter");
		expect(answers()).toEqual([9]);
	});

	inPage("a long change is there to its last line, and one that lacks a part can't be allowed", async () => {
		const added = (lines: number, says = "") => `--- /dev/null\n+++ b/a.txt\n@@ -0,0 +1,900 @@\n${"+x\n".repeat(lines)}${says}`;
		const edit = (detail: string) => (program: MadeUpLibrary) => void (program.chats.late = numbered([tool("edit", "Write a.txt", { ...WAITS, detail, detailKind: "diff" })]));
		await open("late", edit(added(900)));
		expect(await run("[document.querySelectorAll('.ask .line').length, document.querySelectorAll('.ask .unfold').length]")).toEqual([900, 0]);
		expect(await run("document.querySelector('.ask .go').disabled")).toBe(false);
		await open("late", edit(added(400, "… 500 more lines")));
		await wait(550);
		await browser.key("Enter");
		await wait(550);
		await browser.key("Enter");
		expect([answers(), await run("document.querySelector('.ask .go').disabled")]).toEqual([[], true]);
		expect(await run("document.querySelector('.ask').textContent")).toContain("A part of this change is missing here");
		await press("Reject");
		expect(answers()).toEqual([1]);
	});

	const HOOKS = (commands: string) => tool("question", "Hooks in /made-up/hooks.json", {
		tool: "hooks", state: "waits", detail: commands, detailKind: "text",
		ask: { type: "question", question: `This project's hooks are new to you. They are in /made-up/hooks.json. Run them?\n\n${commands}`, options: ["Run them", "Not now"] },
	});

	inPage("the user's own commands stand in their question letter by letter, and run only when all were open", async () => {
		const odd = "Stop: del *.tmp *.log \\\\server\\a _b_ [x](https://a.example) `c` <br> a\u202eb";
		await open("late", (program) => (program.chats.late = numbered([HOOKS(odd)])));
		expect(await run("document.querySelector('.ask .command').textContent")).toBe(odd.replace("\u202e", "<U+202E>"));
		await press("Run them");
		expect(lastCall(made, "backend.answer")?.[2]).toEqual({ type: "question", text: "Run them" });
		for (const [answer, presses] of [["Run them", 2], ["Not now", 1]] as const) {
			await open("late", (program) => (program.chats.late = numbered([HOOKS(Array.from({ length: 40 }, (_, line) => `Stop: echo ${line}`).join("\n"))])));
			for (let time = 1; time <= presses; time++) {
				expect(answers()).toEqual([]);
				await press(answer);
				await wait(550);
			}
			expect(lastCall(made, "backend.answer")?.[2]).toEqual({ type: "question", text: answer });
		}
	});

	inPage("a change to the user's rules is a line in the corner that takes no keyboard and goes by itself; its line in the chat leads on", async () => {
		await open("late", (program) => (program.chats.late = numbered([
			command("npm test", {}), { type: "note", level: "info", text: "Your rules were changed.", item: 1, change: "c1" } as never,
			{ type: "note", level: "info", text: "While you were away your rules were changed, in \"Night\".", session: "tests", item: 2 } as never,
		])));
		await type("I ty");
		const news = () => run<string | null>("document.querySelector('.news')?.textContent ?? null");
		made.tell({ type: "notice", session: "tests", text: "Your rules were changed.", item: 2 });
		await browser.until("document.querySelector('.news')");
		await browser.type("pe on");
		expect([await inBox(), await news()]).toEqual(["I type on", "Your rules were changed.Show"]);
		// In the corner, over nothing one needs: a click takes it away, and the keyboard stays where it was.
		expect(await run("(({ right, top }) => [innerWidth - right, top < 100])(document.querySelector('.news').getBoundingClientRect())")).toEqual([12, true]);
		await browser.click(".news > span");
		await browser.type("!");
		expect([await inBox(), await news()]).toEqual(["I type on!", null]);
		for (const text of ["Your rules were changed.", 'Your skill "deploy" was changed.']) made.tell({ type: "notice", session: "tests", text });
		await browser.until("document.querySelector('.news')?.textContent === '2 changes to your rules and skills.Show'");
		await browser.until("!document.querySelector('.news')", 10_000);
		for (const at of [0, 1]) await run(`document.querySelectorAll('.note .link')[${at}].click()`);
		expect(made.calls.filter(([call]) => call === "shell.openPlace").map(([, to]) => to)).toEqual([{ page: "history", session: "late" }, { page: "chat", session: "tests", item: 2 }]);
	});

	inPage("the user's rules are saved over what an agent wrote meanwhile only once the user was told of it", async () => {
		await openAt({ page: "settings", at: "Rules" });
		const said = () => made.calls.filter(([call, key]) => call === "backend.set" && key === "rules.own").map(([, , ...given]) => given);
		await made.backend.set("rules.own", "Mine.");
		await browser.rest();
		const field = await run<string>("[...document.querySelectorAll('textarea')].find((each) => each.value === 'Mine.').id");
		await browser.click(`[id="${field}"]`);
		await browser.type("A ");
		await made.backend.set("rules.own", "Mine.\nThe agent's.");
		made.calls.length = 0;
		await run("document.activeElement.blur()");
		await browser.rest();
		expect(said().map(([, was]) => was)).toEqual(["Mine."]);
	});

	inPage("letters that hide something are shown by number wherever something is allowed", async () => {
		const turned = "a\u202eb";
		const ask = { ...ALLOW, why: [`Why ${turned}`], again: `for ${turned}` };
		await open("late", (program) => (program.chats.late = numbered([
			tool("edit", `Edit ${turned}`, { state: "waits", ask, detail: EDIT.replaceAll("due.setMonth", turned), detailKind: "diff" }),
			command("x", { state: "waits", ask, detail: `rm ${turned}` }), tool("connector", "Send", { state: "waits", ask, detail: turned }),
		])));
		const cards = await run<string[]>("[...document.querySelectorAll('.ask')].map((each) => each.textContent)");
		expect(cards.map((text) => [text.includes("\u202e"), text.split("a<U+202E>b").length - 1])).toEqual([[false, 5], [false, 3], [false, 3]]);
	});

	inPage("words that were begun before the question came are a message, not its answer", async () => {
		await open("late", (program) => (program.chats.late = numbered([command("npm test", { state: "running" })])));
		await type("Look at the notes too");
		made.change("late", { type: "set", id: 1, fields: WAITS });
		await browser.rest();
		expect(await run("document.querySelectorAll('.ask .keys').length")).toBe(0);
		await browser.key("Enter");
		await browser.rest();
		expect([answers(), lastCall(made, "backend.send")]).toEqual([[], ["late", { text: "Look at the notes too", files: [] }]]);
		expect(await run("document.querySelectorAll('.ask .keys').length")).toBe(3);
		// The other way round: what was meant as an answer doesn't become a message by itself.
		await type("No, the small one");
		made.change("late", { type: "set", id: 1, fields: { state: "running", ask: null } });
		await browser.rest();
		await browser.key("Enter");
		await browser.rest();
		expect([answers(), await inBox(), made.calls.filter(([call]) => call === "backend.send").length]).toEqual([[], "No, the small one", 1]);
		expect(await run("document.querySelector('.notice').textContent")).toContain("doesn't wait any more");
		await browser.key("Enter");
		await browser.rest();
		expect(await inBox()).toBe("");
	});

	inPage("keys that make a letter of Chinese or an accent are for the letter alone", async () => {
		const press = (key: string, at = "document.body") => run(`${at}.dispatchEvent(new KeyboardEvent("keydown", { key: "${key}", isComposing: true, bubbles: true, cancelable: true }))`);
		await open("late");
		await wait(550);
		for (const key of ["Enter", "Escape"]) await press(key);
		expect(answers()).toEqual([]);
		await open("spring");
		await press("Escape");
		expect(lastCall(made, "backend.stop")).toBeUndefined();
		await type("Look at @");
		await browser.until("document.querySelector('.float [role=option]')");
		await press("Enter", "document.querySelector('.composer textarea')");
		expect(await inBox()).toBe("Look at @");
	});

	inPage("a secret that is asked for anew begins empty, and whose words the reason is stands there", async () => {
		await open("key");
		expect(await run("document.querySelector('.ask').textContent")).toContain("The model says why: The mail server wants");
		await run("document.querySelector('.ask input').focus()");
		await browser.type("made-up");
		const [{ id }] = made.chats.key.filter((item) => item.type === "tool");
		made.change("key", { type: "set", id, fields: { ask: { type: "secret", name: "shop/key", why: "Another one." } } });
		await browser.rest();
		expect(await run("document.querySelector('.ask input').value")).toBe("");
	});

	inPage("the vault's question says what goes where, and a yes is for this one time", async () => {
		await open("order");
		expect(await run("document.querySelector('.ask').textContent")).toContain("The browser wants its user, password for https://shop.example.");
		await press("Use it");
		await browser.rest();
		expect(lastCall(made, "backend.answer")?.[2]).toEqual({ type: "use", yes: true });
	});

	inPage("a secret goes to the vault, and is not kept in the page", async () => {
		await open("key");
		await run("document.querySelector('.ask input').focus()");
		await browser.type("made-up");
		await browser.key("Enter");
		await browser.rest();
		expect(lastCall(made, "backend.answer")?.[2]).toEqual({ type: "secret", value: "made-up" });
		expect(await run("document.documentElement.outerHTML.includes('made-up\"')")).toBe(false);
	});

	inPage("a message goes, one more waits and can be changed or taken away, Esc stops", async () => {
		await open("done");
		await type("And the reminder too");
		await browser.key("Enter");
		await browser.rest();
		expect(lastCall(made, "backend.send")).toEqual(["done", { text: "And the reminder too", files: [] }]);
		expect(await run("[...document.querySelectorAll('.mine')].at(-1).textContent")).toBe("And the reminder too");
		await type("Then the notes");
		await browser.key("Enter");
		await browser.rest();
		expect(await run("document.querySelector('.beside .line-row').textContent")).toBe("Goes in at the next stepThen the notesSend nowEditRemove");
		await press("Send now", "document.querySelector('.queued')");
		expect(lastCall(made, "backend.sendNow")).toEqual(["done"]);
		await press("Edit", "document.querySelector('.queued')");
		await browser.rest();
		expect(await run("document.querySelector('.composer textarea').value")).toBe("Then the notes");
		await browser.key("Enter");
		await browser.rest();
		await press("Remove", "document.querySelector('.queued')");
		await browser.rest();
		expect(await run("[document.querySelectorAll('.queued').length, document.querySelector('.composer textarea').value]")).toEqual([0, ""]);
		await run("document.querySelector('.composer textarea').focus()");
		await browser.key("Escape");
		expect(lastCall(made, "backend.stop")).toEqual(["done"]);
	});

	inPage("Esc stops or says no only from the session, and never when it closes something else first", async () => {
		await open("late", inBrowser);
		await browser.until("document.querySelector('.ask')");
		await wait(550);
		const find = "document.querySelector('.sessions input')";
		await run(`${find}.focus()`);
		await browser.type("loa");
		await browser.key("Escape");
		await browser.rest();
		expect(lastCall(made, "backend.answer")).toBeUndefined();
		// A press on the question gives the keyboard to the session.
		await browser.click(".ask h3");
		await browser.key("Escape");
		await browser.rest();
		expect(lastCall(made, "backend.answer")).toEqual(["late", 9, { type: "approval", yes: false, again: false, words: "" }]);

		await open("spring", inBrowser);
		await run(`${find}.focus()`);
		await browser.key("Escape");
		await run("document.querySelector('[aria-label=\"Add files or pictures\"]').focus()");
		await browser.key("Tab");
		await browser.key("Shift+Tab");
		await browser.until("document.querySelector('.tip')");
		await browser.key("Escape");
		await browser.until("!document.querySelector('.tip')");
		expect(lastCall(made, "backend.stop")).toBeUndefined();
		// The mouse rests on the button while the keyboard is in the message box: first the tip goes, then the turn.
		await browser.hover(".send.stop");
		await browser.until("document.querySelector('.tip')");
		await run("document.querySelector('.composer textarea').focus()");
		if (await run("Boolean(document.querySelector('.tip'))")) {
			await browser.key("Escape");
			await browser.until("!document.querySelector('.tip')");
			expect(lastCall(made, "backend.stop")).toBeUndefined();
		}
		await browser.key("Escape");
		await browser.rest();
		expect(lastCall(made, "backend.stop")).toEqual(["spring"]);
	});

	inPage("a screen reader hears a list of rows, and in a few words what the session has come to", async () => {
		await open("spring");
		expect(await run("[document.querySelector('.long-list > [tabindex]').role, document.querySelectorAll('[role=log]').length]")).toEqual(["list", 0]);
		const said = () => run("document.querySelector('.unseen[role=status]').textContent");
		expect(await said()).toBe("");
		made.update("spring", { state: "waitsForYou" });
		await browser.rest();
		expect(await said()).toBe("A question waits for you.");
		made.update("spring", { state: "working" });
		await browser.rest();
		expect(await said()).toBe("");
		made.update("spring", { state: "idle" });
		await browser.rest();
		expect(await said()).toBe("The turn is over.");
	});

	inPage("a file goes along wherever on the page it is dropped, and never opens in its place", async () => {
		const drop = (at: string) => run(`(() => { const data = new DataTransfer(); data.items.add(new File([new Uint8Array([1, 2, 3])], "photo.png", { type: "image/png" }));
			return ["dragover", "drop"].map((what) => { const event = new DragEvent(what, { dataTransfer: data, bubbles: true, cancelable: true }); document.querySelector("${at}").dispatchEvent(event); return event.defaultPrevented; }); })()`);
		await open("done");
		expect(await drop(".long-list > [tabindex]")).toEqual([true, true]);
		await browser.until("document.querySelectorAll('.composer .file-chip').length === 1");
		expect(await drop(".composer textarea")).toEqual([true, true]);
		await browser.rest();
		expect(made.calls.filter(([call]) => call === "backend.keepFile")).toHaveLength(2);
		await openAt({ page: "settings", at: "models" });
		expect(await drop(".settings h1")).toEqual([true, true]);
	});

	inPage("a message that is too long to be kept says so, and takes no other with it", async () => {
		await open("done");
		await type("x".repeat(500_001));
		await browser.until("document.querySelector('.composer')?.textContent.includes('too long to be kept')");
		await run("document.querySelector('.composer textarea').select()");
		await browser.type("Short again");
		await browser.rest();
		expect(await run("document.querySelector('.composer').textContent.includes('too long to be kept')")).toBe(false);
		expect(JSON.stringify(made.begins.kept)).toContain("Short again");
	});

	inPage("a message that didn't go stays in the box, and why is said", async () => {
		await open("done", (program) => (program.fails["backend.send"] = "The server doesn't answer."));
		await type("Once more");
		await browser.key("Enter");
		await browser.rest();
		expect(await run("document.querySelector('[role=alert]').textContent")).toBe("The server doesn't answer.");
		expect(await run("document.querySelector('.composer textarea').value")).toBe("Once more");
		await wait(450);
		expect(made.begins.kept).toEqual({ drafts: { done: { text: "Once more", files: [], asked: null } } });
		// The same page again: what wasn't sent is there.
		await openPage(browser, made);
		await browser.rest();
		expect(await run("document.querySelector('.composer textarea').value")).toBe("Once more");
	});

	inPage("what is typed is kept while one types, however long, and when the page goes", async () => {
		await open("done");
		await type("Begin ");
		for (let time = 0; time < 8; time++) {
			await browser.type("word ");
			await wait(100);
		}
		const kept = () => (made.begins.kept as { drafts: Record<string, { text: string }> } | null)?.drafts.done.text;
		expect(kept()).toMatch(/^Begin word/);
		await browser.type("x".repeat(30_000));
		await run("void dispatchEvent(new Event('pagehide'))");
		await browser.frame();
		expect(kept()?.length).toBe(30_046);
	});

	/** The same page after VS Code threw it away. */
	const loadAgain = async () => {
		await run("void dispatchEvent(new Event('pagehide'))");
		await browser.frame();
		await openPage(browser, made);
		await browser.rest();
	};

	/** Marks what stands from one text to another in the chat, as the mouse or the keyboard does. */
	const mark = async (from: string, to = from) => {
		await run(`(() => {
			const find = (text, end) => {
				const walk = document.createTreeWalker(document.querySelector(".long-rows"), NodeFilter.SHOW_TEXT);
				for (let node = walk.nextNode(); node; node = walk.nextNode()) if (node.nodeValue.includes(text)) return [node, node.nodeValue.indexOf(text) + (end ? text.length : 0)];
				throw new Error("not there: " + text);
			};
			const [first, last] = [find(${JSON.stringify(from)}, false), find(${JSON.stringify(to)}, true)];
			first[0].parentElement.scrollIntoView({ block: "center" });
			getSelection().setBaseAndExtent(...first, ...last);
		})()`);
		await browser.rest();
	};
	const drafted = () => run<string[][]>("[...document.querySelectorAll('.piece')].map((each) => [each.querySelector('blockquote').textContent, each.querySelector('textarea').value])");

	inPage("replies to pieces: several are marked, answered, kept, and go out as one message; a quotation leads to its place", async () => {
		await open("done");
		await mark("keeps the day");
		await browser.until("document.querySelector('.marking')");
		await browser.click(".marking button");
		await browser.rest();
		expect([await focused(), await run("document.querySelector('.marking')")]).toEqual(["Reply to: keeps the day", null]);
		await browser.type("And in a leap year?");
		// By the key, over two paragraphs: the lines stay.
		await mark("What I did:", "beyond the month's last");
		await browser.until("document.querySelector('.marking')");
		await run("document.querySelector('.long-list > [tabindex]').focus()");
		await browser.key("r");
		await browser.rest();
		await browser.type("Yes");
		await mark("Only");
		const at = await run<{ x: number; y: number }>("(({ left, top, width, height }) => ({ x: left + width / 2, y: top + height / 2 }))(getSelection().getRangeAt(0).getBoundingClientRect())");
		for (const type of ["mousePressed", "mouseReleased"]) await browser.send("Input.dispatchMouseEvent", { type, ...at, button: "right", clickCount: 1 });
		await browser.until("document.querySelector('[role=menu]')");
		expect(await run("[...document.querySelectorAll('[role=menu] .item .cut')].map((each) => each.textContent)")).toEqual(["Reply", "Copy"]);
		await browser.click("[role=menu] .item");
		await browser.rest();
		expect((await drafted()).map(([, says]) => says)).toEqual(["And in a leap year?", "Yes", ""]);
		await browser.click(".piece:last-child [aria-label='Take this piece out']");
		await browser.rest();
		expect(await focused()).toBe("Message");
		await browser.type("Go on.");
		await loadAgain();
		const kept = await drafted();
		expect(kept.map(([, says]) => says)).toEqual(["And in a leap year?", "Yes"]);
		expect(kept[1][0]).toMatch(/^What I did:\n+The month is added .* beyond the month's last$/);
		// Enter in a reply goes on to the box, and there it sends.
		await run("document.querySelector('.piece textarea').focus()");
		await browser.key("Enter");
		expect([await focused(), lastCall(made, "backend.send")]).toEqual(["Message", undefined]);
		await browser.key("Enter");
		await browser.rest();
		expect(lastCall(made, "backend.send")).toEqual(["done", { text: `> keeps the day\n\nAnd in a leap year?\n\n> What I did:\n>\n> ${kept[1][0].split("\n").at(-1)}\n\nYes\n\nGo on.`, files: [] }]);
		expect(await drafted()).toEqual([]);

		made.change("done", { type: "add", item: { type: "message", id: 900, at: Date.now(), from: { by: "user" }, files: [], text: "> keeps the day\n\nAnd in a leap year?\n\n> nowhere in it\n\nGo on." } });
		await browser.rest();
		await run("[...document.querySelectorAll('.quoted')].find((each) => each.textContent === 'keeps the day').click()");
		await browser.until("CSS.highlights.get('piece')");
		const [words, sight] = await run<[string, boolean]>(`(() => {
			const [range] = CSS.highlights.get("piece"), box = document.querySelector(".long-list > [tabindex]").getBoundingClientRect(), { top, bottom } = range.getBoundingClientRect();
			return [range.toString(), top >= box.top && bottom <= box.bottom];
		})()`);
		expect([words, sight]).toEqual(["keeps the day", true]);
		await browser.click("[aria-label='To the end']");
		await browser.rest();
		await run("[...document.querySelectorAll('.quoted')].find((each) => each.textContent === 'nowhere in it').click()");
		await browser.until("document.body.textContent.includes(\"This piece isn't in the chat any more.\")");
	});

	inPage("while something waits the box says what sending does, with a piece and without one; R is for the chat alone", async () => {
		const effect = () => run<string | null>("document.querySelector('.composer > p')?.textContent ?? null");
		await open("late");
		expect(await effect()).toBeNull();
		await browser.click("[aria-label=Message]");
		await browser.type("a");
		await browser.rest();
		expect(await effect()).toBe("Enter rejects the command and sends this.");
		await browser.key("Backspace");
		await browser.rest();
		expect(await effect()).toBeNull();
		await mark("keeps the day");
		// A button beside the chat has the keyboard: its letters aren't for the chat.
		await run("document.querySelector('.composer .tools button').focus()");
		await browser.key("r");
		await browser.rest();
		expect(await drafted()).toEqual([]);
		await run("document.querySelector('.long-list > [tabindex]').focus()");
		await browser.key("r");
		await browser.rest();
		expect([(await drafted()).length, await effect()]).toEqual([1, "Enter rejects the command and sends this."]);
		made.change("late", { type: "set", id: 9, fields: { state: "running", ask: null } });
		await browser.rest();
		expect(await effect()).toBeNull();
	});

	inPage("a quotation that was never in the chat fetches a few parts of it, and not all", async () => {
		let fetched = 0;
		await open("done", (program) => {
			program.backend.open = async (id) => ({ session: id, rev: 0, items: [...program.chats[id]], more: true });
			program.backend.older = async () => ({ items: [{ type: "text", id: --fetched, at: 0, text: fetched === -8 ? "Far up it stands." : "Before.\n\n".repeat(80) }], more: true });
		});
		made.change("done", { type: "add", item: { type: "message", id: 900, at: Date.now(), from: { by: "user" }, files: [], text: "> Far up it stands\n\nIs it so?" } });
		await browser.rest();
		const asked = () => made.calls.filter(([call]) => call === "backend.older").length;
		const before = asked();
		await run("document.querySelector('.quoted').click()");
		await browser.until("document.body.textContent.includes('Press it again to look further up.')");
		expect(asked() - before).toBeLessThan(6);
		await run("document.querySelector('.quoted').click()");
		await browser.until("CSS.highlights.get('piece')");
	});

	inPage("a queued message with quotations comes back in its pieces; Esc takes Reply away and doesn't stop the turn", async () => {
		await open("spring");
		made.update("spring", { queued: [{ id: "q", text: "> The picture\n\nSmaller, please.\n\nThen the sound." }] });
		await browser.rest();
		await mark("While the translation");
		await browser.until("document.querySelector('.marking')");
		await browser.key("Escape");
		await browser.rest();
		expect([await run("document.querySelector('.marking')"), lastCall(made, "backend.stop")]).toEqual([null, undefined]);
		await press("Edit");
		await browser.rest();
		expect([await drafted(), await run("document.querySelector('[aria-label=Message]').value")]).toEqual([[["The picture", "Smaller, please."]], "Then the sound."]);
		// In what is typed nothing is marked for a reply.
		await run("document.querySelector('[aria-label=Message]').select()");
		await browser.rest();
		await wait(150);
		expect(await run("document.querySelector('.marking')")).toBeNull();
	});

	inPage("a reply to a picture and to a sound: small over the box, the file goes along, and it leads back to its row", async () => {
		await open("spring", (program) => (program.chats.spring = numbered([
			tool("media", "Made a picture", { files: ["/made-up/assets/shelf.png"] }), tool("media", "Made a sound", { files: ["/made-up/assets/knock.wav"] }), ...longChat(30),
		])));
		await run("document.querySelector('.long-list > [tabindex]').scrollTop = 0");
		await browser.until("document.querySelector('.medium .sound')");
		await run("document.querySelector('[aria-label=\"Reply to shelf.png\"]').click()");
		await browser.until("document.querySelector('.piece .file-chip.seen img')");
		await browser.type("Darker.");
		await run("document.querySelector('[aria-label=\"Reply to knock.wav\"]').click()");
		await browser.until("document.querySelectorAll('.piece').length === 2");
		await browser.type("Shorter.");
		await browser.click(".send");
		await browser.rest();
		const text = "> /made-up/assets/shelf.png\n\nDarker.\n\n> /made-up/assets/knock.wav\n\nShorter.";
		const files = ["/made-up/assets/shelf.png", "/made-up/assets/knock.wav"];
		expect(lastCall(made, "backend.send")).toEqual(["spring", { text, files }]);
		made.change("spring", { type: "add", item: { type: "message", id: 900, at: Date.now(), from: { by: "user" }, files, text } });
		await browser.until("document.querySelector('.quoted')");
		expect(await run("[...document.querySelectorAll('.quoted')].map((each) => each.textContent)")).toEqual(["shelf.png", "knock.wav"]);
		await run("document.querySelector('.quoted').click()");
		await browser.until("document.querySelector('.medium .picture')");
	});

	inPage("what the agent shows stands large under its caption; the picture of a page opens the page", async () => {
		await open("done", (program) => (program.chats.done = numbered([
			tool("media", "Show the opening hours", { files: ["/made-up/shown/page.png"], show: { caption: "The opening hours", url: "https://seeds.example.org/hours" } }),
			tool("media", "Show the shelf", { files: ["/made-up/assets/shelf.png"], show: { caption: "The shelf in May" } }),
		])));
		await browser.until("document.querySelectorAll('.media.large img').length === 2");
		expect(await run("[...document.querySelectorAll('.media > p')].map((each) => each.textContent)")).toEqual(["The opening hours", "The shelf in May"]);
		await run("document.querySelectorAll('.media .picture')[1].click()");
		expect(lastCall(made, "shell.openFile")?.[0]).toBe("/made-up/assets/shelf.png");
		await run("document.querySelector('.media .picture').click()");
		await browser.rest();
		expect(lastCall(made, "browser.open")).toEqual(["https://seeds.example.org/hours"]);
		// In VS Code it is a tab of its own, beside the chat.
		expect(lastCall(made, "shell.openPlace")).toEqual([{ page: "browser", id: "p1" }]);
	});

	inPage("replies to code, a table and Arabic keep their lines; a message with them is changed in its pieces", async () => {
		const arabic = "\u0633\u0637\u0631 \u0623\u0648\u0644\n\n\u0633\u0637\u0631 \u062b\u0627\u0646";
		const code = "if (a) {\n    go(\"x > y\");\n}";
		await open("done", (program) => {
			program.chats.done = numbered([ask("Begin"), say(`${arabic}\n\n\`\`\`ts\n${code}\n\`\`\`\n\n| A | B |\n|---|---|\n| 1 | 2 |`), ...longChat(60)]);
			program.backend.restore = async (...how) => (program.calls.push(["backend.restore", ...how]), []);
		});
		await run("document.querySelector('.long-list > [tabindex]').scrollTop = 0");
		await browser.rest();
		for (const what of ["pre", "table", "p"]) {
			// For the last the end of what is marked is far out of sight: there is no button, but the key.
			await run(what === "p" ? "getSelection().selectAllChildren(document.querySelector('.long-rows'))" : `getSelection().selectAllChildren(document.querySelector(".said ${what}"))`);
			await wait(150);
			await run("document.querySelector('.long-list > [tabindex]').focus({ preventScroll: true })");
			await browser.key("r");
			await browser.rest();
			await browser.type("So?");
		}
		const quotes = (await drafted()).map(([quote]) => quote);
		expect(quotes.slice(0, 2)).toEqual([code, "A\tB\n1\t2"]);
		expect(quotes[2]).toContain(arabic);
		await run("document.querySelector('[aria-label=Message]').focus()");
		await browser.key("Enter");
		await browser.rest();
		const text = (lastCall(made, "backend.send")?.[1] as { text: string }).text;
		expect(text.startsWith(`> if (a) {\n>     go("x > y");\n> }\n\nSo?\n\n> A\tB\n> 1\t2\n\nSo?`)).toBe(true);
		// Changed, it is in the box as it was written.
		made.change("done", { type: "add", item: { ...ask(text), id: 2_000_000, at: 0 } as Item });
		made.update("done", { state: "idle" });
		await browser.rest();
		// It is seen, though one was far up when it was sent.
		expect(await run<number>(toEnd)).toBeLessThan(2);
		await run("[...document.querySelectorAll('.mine')].at(-1).querySelector('[aria-label=\"This message\"]').click()");
		await browser.until("document.querySelector('[role=menu]')");
		await run("[...document.querySelectorAll('[role=menuitem]')].find((each) => each.textContent === 'Change and send again').click()");
		await goBack("Chat and files");
		await browser.rest();
		expect(await drafted()).toEqual(quotes.map((quote) => [quote, "So?"]));
	});

	inPage("what was chosen for a new session is kept with its text, and gone when it began", async () => {
		await open(null);
		const mode = () => run("document.querySelector('[aria-label=Mode] [aria-checked=true]').textContent");
		await run("[...document.querySelectorAll('[aria-label=Mode] [role=radio]')].find((each) => each.textContent === 'Plan').click()");
		await type("Count the packets");
		await loadAgain();
		expect([await mode(), await inBox()]).toEqual(["Plan", "Count the packets"]);
		await type("");
		await browser.key("Enter");
		await browser.rest();
		expect(lastCall(made, "backend.create")?.[0]).toMatchObject({ mode: "plan" });
		made.begins.place = { page: "chat", session: null };
		await loadAgain();
		expect([await mode(), await inBox()]).toEqual(["Act", ""]);
	});

	inPage("words that answer a question still do when the page was loaded again", async () => {
		await open("late");
		await type("Use the small test first");
		await loadAgain();
		await type("");
		await browser.key("Enter");
		await browser.rest();
		expect(lastCall(made, "backend.answer")).toEqual(["late", 9, { type: "approval", yes: false, again: false, words: "Use the small test first" }]);
		expect(lastCall(made, "backend.send")).toBeUndefined();
	});

	inPage("a first message that didn't go waits in the new session's box", async () => {
		await open(null, (program) => (program.fails["backend.send"] = "The server doesn't answer."));
		await type("Count the packets");
		await browser.key("Enter");
		await browser.rest();
		expect(lastCall(made, "shell.shows")?.[0]).toMatchObject({ session: "new-10" });
		expect(await inBox()).toBe("Count the packets");
		await browser.key("Enter");
		await browser.rest();
		expect([lastCall(made, "backend.send")?.[0], made.calls.filter(([call]) => call === "backend.create").length]).toEqual(["new-10", 1]);
	});

	inPage("text from a table is pasted as text; Enter waits for a picture that is still being stored", async () => {
		let store = () => {};
		await open("done", (program) => {
			program.backend = { ...program.backend, keepFile: (name) => new Promise((done) => (store = () => done(`/made-up/kept/${name}`))) };
		});
		const paste = (text: string) => run<boolean>(`(() => { const data = new DataTransfer(); data.items.add(new File([new Uint8Array([1])], "photo.png", { type: "image/png" }));
			${text && `data.setData("text/plain", "${text}");`}
			return document.querySelector(".composer textarea").dispatchEvent(new ClipboardEvent("paste", { clipboardData: data, bubbles: true, cancelable: true })); })()`);
		// Not taken: the field gets its text from the browser itself.
		expect(await paste("a b")).toBe(true);
		expect(await paste("")).toBe(false);
		await type("Use this");
		await browser.key("Enter");
		await browser.frame();
		expect(lastCall(made, "backend.send")).toBeUndefined();
		store();
		await browser.rest();
		expect(lastCall(made, "backend.send")?.[1]).toEqual({ text: "Use this", files: ["/made-up/kept/photo.png"] });
	});

	inPage("a link's name leads nowhere else, and the real address stands beside one that says another", async () => {
		const text = "[https://good.example](https://evil.example/a) and [good.example](https://good.example/b) and [the **notes**](https://c.example)";
		await open("done", (program) => (program.chats.done = numbered([say(text)])));
		const links = await run("[...document.querySelectorAll('.text a')].map((each) => [each.textContent, each.getAttribute('href'), each.dataset.tip, each.nextElementSibling?.matches('bdi') ? each.nextElementSibling.textContent : ''])");
		expect(links).toEqual([
			["https://good.example", "https://evil.example/a", "https://evil.example/a", "(evil.example)"],
			["good.example", "https://good.example/b", "https://good.example/b", ""],
			["the notes", "https://c.example", "https://c.example", ""],
		]);
	});

	inPage("a file that is made later becomes a link; an address for mail is text", async () => {
		let there = false;
		await open("done", (program) => {
			program.chats.done = numbered([say("I write src/new.ts and tell <me@example.org>.")]);
			program.workspace = { ...program.workspace, exist: async (_folder, paths) => paths.map((path) => (there ? `/made-up/${path}` : null)) };
		});
		await wait(300);
		expect(await run("[document.querySelectorAll('.text a').length, document.querySelectorAll('.text .file').length]")).toEqual([0, 0]);
		there = true;
		made.update("done", { state: "working" });
		await browser.until("document.querySelector('.text .file')?.textContent === 'src/new.ts'");
	});

	inPage("a link to a file by its whole address opens it, on Linux and macOS as well", async () => {
		await open("done", (program) => {
			program.chats.done = numbered([say("[one](file:///home/made-up/a%20b.ts) [two](file:///C:/made-up/c.ts:12) [three](file://localhost/home/d.ts) [four](src/e%20f.ts) [five](/home/g.ts)")]);
			program.workspace = { ...program.workspace, exist: async (_folder, paths) => paths };
		});
		await browser.until("document.querySelectorAll('.text .file').length === 5");
		await run("document.querySelectorAll('.text .file').forEach((each) => each.click())");
		await browser.rest();
		expect(made.calls.filter(([call]) => call === "shell.openFile").map(([, ...given]) => given)).toEqual([
			["/home/made-up/a b.ts", null], ["C:/made-up/c.ts", 12], ["/home/d.ts", null], ["src/e f.ts", null], ["/home/g.ts", null],
		]);
	});

	inPage("nothing on another computer is asked for or loaded by itself, only at a press", async () => {
		const far = ["\\\\far\\share\\a.png", "//far/share/b.png", "/\\far\\share\\c.png", "\\\\?\\UNC\\far\\share\\d.wav", "\\??\\UNC\\far\\share\\e.mp4"];
		const words = [
			"`\\\\far\\share\\f.png` and //far/share/g.png and `src/near.ts`", "![h](//far/share/h.png) ![i](\\\\\\\\far\\share\\i.png) ![j](file://far/share/j.png) ![k](</\\far/share/k.png>)",
			"[l](//far/share/l.png) [m](%5C%5Cfar%5Cshare%5Cm.png) [n](file://far/share/n.png)",
		].join("\n\n");
		await open("done", (program) => {
			program.chats.done = numbered([
				ask("Look", far), tool("media", "Made pictures", { files: [...far, "/made-up/near.png"] }), say(words),
			]);
		});
		await browser.until("document.querySelector('.media .picture img')");
		await wait(400);
		const asked = made.calls.filter(([call]) => call === "shell.fileUrl" || call === "workspace.exist").flatMap(([call, ...given]) => (call === "shell.fileUrl" ? given : (given[1] as string[])));
		expect(asked).toContain("/made-up/near.png");
		expect(asked).toContain("src/near.ts");
		expect(asked.filter((path) => /^\s*[\\/]([\\/]|\?\?)/.test(String(path)))).toEqual([]);
		expect(await run("[...document.querySelectorAll('img, audio, video')].filter((each) => /far/.test(each.src)).length")).toBe(0);
		expect(lastCall(made, "shell.openFile")).toBeUndefined();
		// Its whole path is there to be read before the press.
		expect(await run("[...document.querySelectorAll('.media .link')].map((each) => each.textContent.replace(/[\\u200b\\u2066-\\u2069]/g, ''))")).toEqual(far);
		await browser.click(".media .link");
		expect(lastCall(made, "shell.openFile")).toEqual([far[0], null]);
	});

	inPage("an opened command is there whole, to mark and to copy, also a refused one", async () => {
		const line = `cat <<'END' > notes.txt\n${"word ".repeat(60)}\nEND`;
		for (const [state, own] of [["done", "ls -la"], ["refused", line]] as const) {
			await open("done", (program) => (program.chats.done = numbered([command(own, { state, title: own.split("\n")[0] })])));
			await run("document.querySelector('.step-line[aria-expanded=false]').click()");
			await browser.until("document.querySelector('.step-inside .code')");
			expect(await run("[...document.querySelectorAll('.step-inside .code > pre > div')].map((each) => each.textContent).join('\\n')")).toBe(own);
			expect(await run("(({ scrollWidth, clientWidth }) => scrollWidth - clientWidth)(document.querySelector('.step-inside .code > pre'))")).toBe(0);
			await run("Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText: async (words) => { window.copied = words; } } })");
			await run("document.querySelector('.step-inside .code [aria-label^=Copy]').click()");
			await browser.until("window.copied");
			expect(await run("window.copied")).toBe(own);
		}
	});

	inPage("the user's own message is drawn formatted and keeps its lines; code in a line stands out, light and dark", async () => {
		await open("done", (program) => (program.chats.done = numbered([ask("Two things:\n1. **First** `npm test`\n2. then this\nand\nthat"), say("It is `here`.")])));
		expect(await run("['strong', 'code', 'ol > li'].map((each) => document.querySelectorAll(`.mine ${each}`).length)")).toEqual([1, 1, 2]);
		expect(await run("document.querySelectorAll('.mine br').length")).toBe(2);
		for (const code of [".mine .text code", ".said .text code"]) {
			const [ink, ground, around] = await run<string[]>(`(() => { const code = document.querySelector("${code}"), { color, backgroundColor } = getComputedStyle(code); return [color, backgroundColor, getComputedStyle(code.closest(".text")).color]; })()`);
			expect(ink).not.toBe(around);
			expect(ground).not.toBe("rgba(0, 0, 0, 0)");
		}
	});

	inPage("a timer and a command that ended have a head: what it is, when, its note", async () => {
		const woke = (text: string): Item => ({ type: "message", id: 0, at: Date.now(), from: { by: "itself" }, text, files: [] });
		await open("done", (program) => (program.chats.done = [
			woke("The timer you set at 2026-03-02 08:05 went off: Look at the **seeds**"),
			woke("The command `npm run due` that was left running failed with exit code 1, after 12 seconds. All its output is in /made-up/due.log; it ends so:\nno such day"),
		].map((item, index) => ({ ...item, id: index + 1 }))));
		expect(await run("[...document.querySelectorAll('.woken > .from')].map((each) => [Boolean(each.querySelector('svg')), ...[...each.querySelectorAll('b, span')].map((one) => one.textContent)])"))
			.toEqual([[true, "Timer", "set 2026-03-02 08:05"], [true, "Command", "failed with exit code 1, after 12 seconds"]]);
		expect(await run("document.querySelector('.woken strong').textContent")).toBe("seeds");
		expect(await run("[document.querySelector('.woken .code > pre').textContent, document.querySelector('.woken .output').textContent]")).toEqual(["npm run due", "no such day"]);
		await run("document.querySelectorAll('.woken')[1].querySelector('.link').click()");
		expect(lastCall(made, "shell.openFile")?.[0]).toBe("/made-up/due.log");
	});

	inPage("a question for one of the user's models shows their list, and the answer is its whole name", async () => {
		await open("winter", (program) => (program.chats.winter = numbered([
			tool("question", "Ask which model gives advice", { state: "waits", ask: { type: "question", question: "Which model shall give advice?", options: ["workshop/birch-coder-30b"], models: true } }),
		])));
		await browser.until("document.querySelector('.ask .choice')");
		expect(await run("[document.querySelectorAll('.ask .answers').length, document.querySelector('.ask .button.go').disabled]")).toEqual([0, true]);
		await browser.click(".ask .choice");
		await browser.until("document.querySelector('.float [role=option]')");
		await run("[...document.querySelectorAll('.float [role=option]')].find((each) => !each.textContent.includes(' more')).click()");
		await browser.rest();
		await run("document.querySelector('.ask .button.go').click()");
		await browser.rest();
		const [, , given] = lastCall(made, "backend.answer") as [string, number, { type: string; text: string }];
		expect([given.type, /^\w+\/\S+$/.test(given.text)]).toEqual(["question", true]);
	});

	inPage("a refused change says how much it was, and that it was refused", async () => {
		await open("done", (program) => (program.chats.done = numbered([tool("edit", "Edit src/due.ts", { state: "refused", detail: EDIT, detailKind: "diff" })])));
		expect(await run("document.querySelector('.step-line .end').textContent")).toBe("+2 −1 Refused");
	});

	inPage("a sound plays on when its row is scrolled away", async () => {
		await open("done", (program) => (program.chats.done = [...numbered([tool("media", "Made a sound", { files: ["/made-up/assets/knock.wav"] })]), ...longChat(400).map((item) => ({ ...item, id: item.id + 1 }))]));
		await run("document.querySelector('.long-list > [tabindex]').scrollTop = 0");
		await browser.until("document.querySelector('audio')");
		await run("Object.defineProperty(document.querySelector('audio'), 'paused', { value: false })");
		const box = "document.querySelector('.long-list > [tabindex]')";
		await run(`${box}.scrollTop = ${box}.scrollHeight / 2`);
		await browser.rest();
		expect(await run("[document.querySelectorAll('audio').length, document.querySelectorAll('.long-row').length < 80]")).toEqual([1, true]);
	});

	inPage("F2 renames the session that is shown", async () => {
		await open("done");
		await browser.key("F2");
		await browser.until("document.querySelector('dialog input')?.value === 'Smaller pictures for the app'");
	});

	inPage("an adviser is called so, and its folder in Arbor's own isn't shown as one of the user's", async () => {
		await open("done", (program) => (program.list = program.list.map((info) => (info.id === "done" ? { ...info, folder: "/made-up/data/advisers", adviser: true } : info))));
		expect(await run("document.querySelector('.composer .folder').textContent")).toBe("Adviser");
		expect(await run("document.documentElement.outerHTML.includes('/data/advisers')")).toBe(false);
	});

	inPage("without a folder nothing is looked for after @: it would be in the program's own", async () => {
		await open("done", (program) => {
			program.list = program.list.map((info) => (info.id === "done" ? { ...info, folder: "" } : info));
			program.workspace.find = async (...asked) => (program.calls.push(["workspace.find", ...asked]), ["src/due.ts"]);
		});
		await type("Look at @");
		await browser.rest();
		expect([lastCall(made, "workspace.find"), await run("document.querySelector('.float [role=option]')")]).toEqual([undefined, null]);
		// The commands are there all the same.
		await run("document.querySelector('.composer textarea').select()");
		await browser.type("/re");
		await browser.until("document.querySelector('.float [role=option]')");
	});

	inPage("a command that is sent before its list has come leaves no list behind", async () => {
		let answer = () => {};
		await open("done", (program) => (program.workspace.skills = () => new Promise((done) => (answer = () => done([{ name: "rewind-all", about: "" }])))));
		await type("/rewind");
		await browser.key("Enter");
		await browser.until("document.querySelector('.rewind-list')");
		answer();
		await browser.rest();
		expect(await run("document.querySelector('.float [role=option]')")).toBeNull();
	});

	inPage("Enter runs or sends what is written while the list is still of the letters before", async () => {
		await open("done");
		const { workspace } = made;
		let answer = () => {};
		const late = <T,>(found: T) => () => new Promise<T>((done) => (answer = () => done(found)));
		await type("/re");
		await browser.until("document.querySelector('.float [role=option]')");
		workspace.skills = late([{ name: "rewind-all", about: "" }]);
		await browser.type("wind");
		await browser.key("Enter");
		await browser.until("document.querySelector('.rewind-list')");
		answer();
		await browser.key("Escape");
		await browser.rest();
		await type("Look at @");
		await browser.until("document.querySelector('.float [role=option]')");
		workspace.find = late(["nothing.md"]);
		await browser.type("nothing");
		await browser.key("Enter");
		answer();
		await browser.rest();
		expect([lastCall(made, "backend.send"), await run("document.querySelector('.float [role=option]')")]).toEqual([["done", { text: "Look at @nothing", files: [] }], null]);
	});

	inPage("files after @ and skills after /: arrows and Enter are for the list, Esc for the text", async () => {
		await open("done");
		await type("Look at @");
		await browser.until("document.querySelector('.float [role=option]')");
		await browser.key("ArrowDown");
		await browser.key("Enter");
		expect(await run("document.querySelector('.composer textarea').value")).toBe("Look at @src/loan.ts ");
		expect(lastCall(made, "backend.send")).toBeUndefined();
		await browser.type("@spring");
		await browser.until("document.querySelector('.float [role=option]')");
		await browser.key("Tab");
		expect(await run("document.querySelector('.composer textarea').value")).toBe('Look at @src/loan.ts @"notes for spring.md" ');
		await run("document.querySelector('.composer textarea').select()");
		await browser.type("/re");
		await browser.until("document.querySelectorAll('.float [role=option]').length === 3");
		await browser.key("Escape");
		expect(await run("document.querySelector('.float [role=option]')")).toBeNull();
	});

	inPage("commands after a slash: arrows, Tab fills in, Enter runs; within a sentence only what the agent can give", async () => {
		await open("done");
		const typed = () => run("document.querySelector('.composer textarea').value");
		const names = () => run("[...document.querySelectorAll('.float [role=option] > :first-child')].map((each) => each.textContent)");
		const listed = (count: number) => browser.until(`document.querySelectorAll('.float [role=option]').length === ${count}`);
		const anew = async (words: string) => {
			await run("document.querySelector('.composer textarea').focus(), document.querySelector('.composer textarea').select()");
			await browser.type(words);
		};
		await anew("/mo");
		await listed(2);
		expect(await names()).toEqual(["/models", "/model"]);
		await browser.key("ArrowDown");
		await browser.key("Tab");
		expect(await typed()).toBe("/model ");
		// Nothing has to follow it: Enter in the list does it at once.
		await anew("/pl");
		await listed(1);
		await browser.key("Enter");
		await browser.rest();
		expect([lastCall(made, "backend.change"), await typed()]).toEqual([["done", { mode: "plan" }], ""]);
		await anew("/permission secure");
		await browser.key("Enter");
		await browser.rest();
		expect(lastCall(made, "backend.change")).toEqual(["done", { asking: "secure" }]);
		// What is wrong stays to be put right.
		await anew("/permission all");
		await browser.key("Enter");
		await browser.rest();
		expect([await typed(), await run("document.body.textContent.includes('It is /permission auto')")]).toEqual(["/permission all", true]);
		await anew("/compact");
		await browser.key("Escape");
		await browser.key("Enter");
		await browser.rest();
		expect(lastCall(made, "backend.compact")).toEqual(["done"]);
		await anew("/help ");
		await browser.key("Enter");
		await browser.until("document.querySelector('.dialog .slashes')");
		expect(await run("[...document.querySelectorAll('.slashes caption')].map((each) => each.textContent)")).toEqual(["You and the agent", "Only you", "Skills"]);
		await browser.key("Escape");
		await anew("/models ");
		await browser.key("Enter");
		await browser.until("document.querySelector('.composer .choice[aria-label^=Model][aria-expanded=true]')");
		await browser.key("Escape");
		await anew("Show me /");
		await listed(3);
		expect(await names()).toEqual(["/help", "/models", "/advisor"]);
		await browser.key("Escape");
		// The engine asks the stronger model: it gets this as it is.
		expect(lastCall(made, "backend.send")).toBeUndefined();
		await anew("/advisor Is it so?");
		await browser.key("Enter");
		await browser.rest();
		expect(lastCall(made, "backend.send")).toEqual(["done", { text: "/advisor Is it so?", files: [] }]);
	});

	inPage("what is pasted or picked goes along as files", async () => {
		await open("done");
		await browser.click("[aria-label='Add files or pictures']");
		await run(`(() => { const data = new DataTransfer(); data.items.add(new File([new Uint8Array([1, 2, 3])], "photo.png", { type: "image/png" }));
			document.querySelector(".composer textarea").dispatchEvent(new ClipboardEvent("paste", { clipboardData: data, bubbles: true, cancelable: true })); })()`);
		await browser.until("document.querySelectorAll('.composer .file-chip').length === 3");
		expect(lastCall(made, "backend.keepFile")).toEqual(["photo.png", "AQID"]);
		await browser.click("[aria-label='Take out notes.txt']");
		await browser.click(".send");
		await browser.rest();
		expect(lastCall(made, "backend.send")?.[1]).toEqual({ text: "", files: ["/made-up/assets/shelf.png", "/made-up/kept/photo.png"] });
	});

	inPage("a picture in the box is seen large and drawn on; the message takes a new one, and the lines can be taken back", async () => {
		await open("done");
		await browser.click("[aria-label='Add files or pictures']");
		const chips = () => run("[...document.querySelectorAll('.composer .file-chip')].map((each) => [each.dataset.file, Boolean(each.querySelector('img'))])");
		await browser.until("document.querySelector('.composer .file-chip.seen img')");
		expect(await chips()).toEqual([["/made-up/assets/shelf.png", true], ["/made-up/notes.txt", false]]);
		const stroke = async (from: number, to: number) => {
			await browser.until("document.querySelector('.sight svg')");
			const { left, top, width, height } = await run<Record<string, number>>("document.querySelector('.sight svg').getBoundingClientRect().toJSON()");
			const mouse = (type: string, part: number) => browser.send("Input.dispatchMouseEvent", { type, x: left + width * part, y: top + height / 2, button: "left", buttons: 1, clickCount: 1 });
			await mouse("mousePressed", from);
			await mouse("mouseMoved", to);
			await mouse("mouseReleased", to);
			await browser.rest();
		};
		const lines = () => run("document.querySelectorAll('.sight path').length");
		const kept = () => made.calls.filter(([call]) => call === "backend.keepFile");

		// Seen and closed, nothing is new.
		await browser.click(".composer .file-chip.seen button");
		await browser.until("document.querySelector('.sight svg')");
		expect(await run("(({ bottom, right }) => bottom <= innerHeight && right <= innerWidth)(document.querySelector('.sight svg').getBoundingClientRect())")).toBe(true);
		await browser.key("Escape");
		await browser.rest();
		expect(kept()).toEqual([]);

		await browser.click(".composer .file-chip.seen button");
		await stroke(0.2, 0.6);
		await stroke(0.3, 0.8);
		expect(await lines()).toBe(2);
		await browser.key("Escape");
		await browser.until("document.querySelector('.composer .file-chip').dataset.file.includes('/kept/')");
		expect(kept()).toHaveLength(1);
		const [, name, bytes] = kept()[0] as string[];
		expect([name, bytes.startsWith("iVBOR")]).toEqual(["shelf.png", true]); // A PNG.
		expect(await chips()).toEqual([["/made-up/kept/shelf.png", true], ["/made-up/notes.txt", false]]);

		// All taken back, it is the first one again.
		await browser.click(".composer .file-chip.seen button");
		await browser.until("document.querySelectorAll('.sight path').length === 2");
		for (let time = 0; time < 2; time++) await run("[...document.querySelectorAll('.dialog .foot .button')].find((each) => each.querySelector('.cut').textContent === 'Take back').click()");
		expect(await lines()).toBe(0);
		await press("Done", "document.querySelector('.dialog')");
		await browser.until("document.querySelector('.composer .file-chip').dataset.file === '/made-up/assets/shelf.png'");
		expect(kept()).toHaveLength(1);
	});

	inPage("a picture that was sent is shown in the chat, any other file by its name", async () => {
		await open("done", (program) => {
			program.chats.done = numbered([ask("Look", ["/made-up/assets/shelf.png", "/made-up/notes.txt"])]);
			program.workspace.exist = async (_folder, paths) => paths;
		});
		await browser.until("document.querySelector('.mine .file-chip.seen img')");
		expect(await run("[...document.querySelectorAll('.mine .file-chip')].map((each) => each.textContent)")).toEqual(["", "notes.txt"]);
		await browser.click(".mine .file-chip.seen button");
		expect(lastCall(made, "shell.openFile")?.[0]).toBe("/made-up/assets/shelf.png");
		// A picture is answered from its menu, too; a file with text isn't, as a piece of it can be marked.
		const answered = async (name: string) => {
			await run(`document.querySelector('.mine [data-file$="${name}"]').dispatchEvent(new MouseEvent("contextmenu", { bubbles: true, cancelable: true }))`);
			await browser.until("document.querySelector('[role=menu]')");
			const found = await run("[...document.querySelectorAll('[role=menu] .item')].some((each) => each.textContent === 'Reply')");
			await browser.key("Escape");
			return found;
		};
		expect([await answered("shelf.png"), await answered("notes.txt")]).toEqual([true, false]);
	});

	inPage("Bypass is seen, Plan to Act carries the plan out", async () => {
		await open("done", (program) => program.update("done", { mode: "plan" }));
		const radio = (name: string) => `[...document.querySelectorAll('.how [role=radio]')].find((each) => each.textContent === '${name}')`;
		await run(`${radio("Bypass")}.click()`);
		await browser.rest();
		expect(lastCall(made, "backend.change")).toEqual(["done", { asking: "bypass" }]);
		expect(await run("document.querySelector('.composer').matches('.free')")).toBe(true);
		await run(`${radio("Act")}.click()`);
		await browser.rest();
		expect(lastCall(made, "backend.carryOut")).toEqual(["done", { text: "", files: [] }]);
	});

	inPage("Secure has its two switches beside it, and only there", async () => {
		await open("done");
		const web = "document.querySelector('.how [role=switch][aria-label=\"Web search\"]')";
		const other = "document.querySelector('.how [role=switch][aria-label=Browser]')";
		expect(await run(web)).toBeNull();
		await run("[...document.querySelectorAll('.how [role=radio]')].find((each) => each.textContent === 'Secure').click()");
		await browser.rest();
		expect(lastCall(made, "backend.change")).toEqual(["done", { asking: "secure" }]);
		expect(await run(`[${web}.getAttribute("aria-label"), ${web}.getAttribute("aria-checked")]`)).toEqual(["Web search", "true"]);
		await run(`${web}.click()`);
		await browser.rest();
		expect(lastCall(made, "backend.change")).toEqual(["done", { web: false }]);
		expect(await run(`${web}.getAttribute("aria-checked")`)).toBe("false");
		await run(`${other}.click()`);
		await browser.rest();
		expect(lastCall(made, "backend.change")).toEqual(["done", { browser: false }]);
		for (const width of [1000, 420, 900]) {
			await browser.size(width, 800);
			expect(await run("(({ scrollWidth, clientWidth }) => scrollWidth <= clientWidth)(document.querySelector('.composer'))")).toBe(true);
		}
	});

	inPage("back to a message, with its text to change, and Undo", async () => {
		// As the engine does it: a note that says for how long it can be undone.
		const NOTE = 900;
		await open("done", (program) => {
			program.backend.restore = async (id, item) => {
				program.change(id, { type: "cut", from: item });
				program.change(id, { type: "add", item: { type: "note", level: "info", id: NOTE, at: Date.now(), text: "The chat and the files are as they were.", undo: true } });
				return [];
			};
		});
		await run("document.querySelector('.long-list > [tabindex]').scrollTop = 0");
		await browser.rest();
		await browser.click(".mine", "right");
		await browser.until("document.querySelector('[role=menu]')");
		await run("[...document.querySelectorAll('[role=menuitem]')].find((each) => each.textContent === 'Change and send again').click()");
		await goBack("Chat and files");
		await browser.rest();
		expect(lastCall(made, "backend.restore")?.slice(0, 3)).toEqual(["done", 1, { files: true, chat: true }]);
		expect(await run("document.querySelector('.composer textarea').value")).toMatch(/^Packets borrowed on 31 January/);
		expect(await run("[document.querySelectorAll('.long-row').length, document.querySelector('.notice')]")).toEqual([1, null]);
		await loadAgain();
		await browser.click(".long-row .button");
		expect(lastCall(made, "backend.undoRestore")).toEqual(["done"]);
		made.change("done", { type: "set", id: NOTE, fields: { undo: false } });
		await browser.rest();
		expect(await run("[document.querySelectorAll('.long-row').length, document.querySelectorAll('.long-row .button').length]")).toEqual([1, 0]);
	});

	inPage("Rewind says first what goes back, what stays and why, and what no copy takes back; the user chooses each time, and nothing has changed before", async () => {
		const found: Rewind = {
			back: [
				{ kind: "file", name: "src/due.ts", path: "src/due.ts", state: "changed", added: 2, removed: 1, kept: true },
				{ kind: "file", name: "notes.md", path: "notes.md", state: "gone", added: 0, removed: 9, kept: true },
			],
			stays: [{ path: "src/loan.ts", why: "changed" }, { path: "shelf.psd", why: "noCopy" }], beyond: ["Pushed to code.example/seeds"], why: "",
		};
		const start = (look: Rewind) => open("done", (program) => {
			program.backend.rewind = async (...asked) => (program.calls.push(["backend.rewind", ...asked]), look);
			program.backend.restore = async (...how) => (program.calls.push(["backend.restore", ...how]), program.change("done", { type: "add", item: { type: "note", level: "info", id: 900, at: Date.now(), text: "The chat is as it was.", undo: true } }), []);
			program.backend.undoRestore = async (...how) => (program.calls.push(["backend.undoRestore", ...how]), []);
		});
		const sheet = () => run<string>("document.querySelector('.rewind').textContent");
		const buttons = () => run("[...document.querySelectorAll('.dialog .foot .button > .cut')].map((each) => each.textContent)");
		await start(found);
		await run("document.querySelector('.long-list > [tabindex]').scrollTop = 0");
		await browser.until("document.querySelector('.mine')");
		await run("document.querySelector('.mine [aria-label^=Rewind]').click()");
		await browser.until("document.querySelector('.rewind [role=list]')");
		for (const words of ["Packets borrowed", "2 files can go back", "src/due.ts", "goes away", "2 files will stay as now", "something else changed it", "there is no copy of it", "Pushed to code.example/seeds"]) expect(await sheet()).toContain(words);
		expect([await buttons(), lastCall(made, "backend.restore")]).toEqual([["Cancel", "Only the chat", "Chat and files"], undefined]);
		await goBack("Only the chat");
		await browser.rest();
		expect(lastCall(made, "backend.restore")).toEqual(["done", 1, { files: false, chat: true }, found]);
		// At the end of the chat, where its Undo is. That one names what stays, too, and then waits for a yes.
		expect(await run("(() => { const button = [...document.querySelectorAll('.long-row .button')].at(-1)?.getBoundingClientRect(); return Boolean(button) && button.top > 0 && button.bottom < document.querySelector('.composer').getBoundingClientRect().top; })()")).toBe(true);
		await press("Undo", "document.querySelector('.long-list')");
		await browser.until("document.querySelector('.rewind [role=list]')");
		expect([lastCall(made, "backend.rewind"), lastCall(made, "backend.undoRestore"), await buttons()]).toEqual([["done", null], undefined, ["Cancel", "Undo"]]);
		await goBack("Undo");
		await browser.rest();
		expect(lastCall(made, "backend.undoRestore")).toEqual(["done"]);

		// No file can go back: why, and only the chat is left to choose.
		await start({ back: [], stays: [], beyond: [], why: "Git isn't there, so there are no copies." });
		await type("/rewind ");
		await browser.key("Enter");
		await browser.until("document.querySelector('.rewind-list .line-row')");
		await run("document.querySelector('.rewind-list .line-row').click()");
		await browser.until("document.querySelector('.rewind')?.innerText.includes('Git isn')");
		expect(await buttons()).toEqual(["Cancel", "Only the chat"]);
		await browser.key("Escape");
		await browser.rest();
		expect(lastCall(made, "backend.restore")).toBeUndefined();

		// While it works it doesn't go back.
		made.update("done", { state: "working" });
		await browser.rest();
		await run("document.querySelector('.mine [aria-label^=Rewind]').click()");
		await browser.until("document.body.textContent.includes('Stop it first')");
		made.change("done", { type: "add", item: { type: "note", level: "info", id: 901, at: Date.now(), text: "The chat is as it was.", undo: true } });
		await browser.until("document.querySelector('.long-row .button')?.disabled");
		made.update("done", { state: "idle" });
		await browser.until("document.querySelector('.long-row .button')?.disabled === false");
		made.update("done", { state: "working" });
		expect(await run("document.querySelector('.rewind')")).toBeNull();
	});

	/** A clipboard of the page's own: a test never touches the user's. */
	const ownBoard = () => run(`Object.defineProperty(navigator, "clipboard", { configurable: true, value: {
		write: async ([item]) => void (window.board = Object.fromEntries(await Promise.all(item.types.map(async (type) => [type, await (await item.getType(type)).text()])))),
	} })`);
	inPage("a file named in the chat has a menu: open, show, copy its path and its name", async () => {
		await open("done");
		await run(`Object.defineProperty(navigator, "clipboard", { configurable: true, value: { writeText: async (text) => void (window.board = text) } })`);
		await browser.until("document.querySelector('.said .file')");
		const entries = () => run<string[]>("[...document.querySelectorAll('[role=menu] .item')].map((each) => (each.ariaDisabled === 'true' ? '-' : '') + each.textContent)");
		const right = async (at: string) => {
			await run(`document.querySelector(${JSON.stringify(at)}).scrollIntoView({ block: "center" })`);
			await browser.rest();
			await browser.click(at, "right");
			await browser.until("document.querySelector('[role=menu]')");
		};
		const pick = async (label: string) => {
			await press(label, "document.querySelector('[role=menu]')");
			await browser.rest();
		};
		// In an answer, with its line. The message's own menu stays away.
		await right(".said.ends .file");
		expect(await entries()).toEqual(["Open", "Show in its folder", "Copy the path", "Copy the name"]);
		await pick("Open");
		const [path, line] = lastCall(made, "shell.openFile") as [string, number];
		expect([path.endsWith("/src/due.ts"), line]).toEqual([true, 4]);
		await right(".said.ends .file");
		await browser.key("ArrowDown");
		await browser.key("Enter");
		await browser.rest();
		expect(lastCall(made, "shell.showFile")).toEqual([path]);
		await right(".said.ends .file");
		await pick("Copy the path");
		expect(await run("window.board")).toBe(path);
		await right(".said.ends .file");
		await pick("Copy the name");
		expect(await run("window.board")).toBe("due.ts");

		// A row of the turn, by the mouse on the name and by the menu key, which is pressed on the whole row.
		await right(".step-line [data-file]");
		expect((await entries()).length).toBe(4);
		await browser.key("Escape");
		await run("document.querySelector('.step-line:has([data-file])').dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true }))");
		await browser.until("document.querySelector('[role=menu]')");
		await browser.key("Escape");

		// One that isn't there now: its name and its path as they stand. The words beside a name have the message's own menu.
		made.workspace.exist = async (_folder, paths) => paths.map(() => null);
		await right(".step-line [data-file]");
		expect(await entries()).toEqual(["-OpenIt isn't there now", "Copy the path", "Copy the name"]);
		await browser.key("Escape");
		await right(".said.ends p");
		expect((await entries())[0]).toBe("Copy the message");
	});

	inPage("a whole message is copied in three ways, by the button under it and by the right mouse button", async () => {
		await open("done");
		await ownBoard();
		const last = "[...document.querySelectorAll('.said')].at(-1)";
		const board = () => run<Record<string, string>>("window.board");
		expect(await run(`getComputedStyle(${last}.querySelector(".copying")).opacity`)).toBe("1");
		await run(`${last}.querySelector("[aria-label='Copy the message']").click()`);
		await browser.until(`${last}.querySelector("[aria-label=Copied]")`);
		const both = await board();
		expect([Object.keys(both), both["text/plain"]]).toEqual([["text/html", "text/plain"], ANSWER]);
		expect(both["text/html"]).toContain('<table border="1"');
		await run(`${last}.querySelector("[aria-label='Other ways to copy']").click()`);
		await browser.until("document.querySelector('[role=menu]')");
		expect(await run("[...document.querySelectorAll('[role=menu] .item .cut')].map((each) => each.textContent)")).toEqual(["Copy the message", "Copy as text", "Copy as HTML"]);
		await browser.key("ArrowDown");
		await browser.key("Enter");
		await browser.rest();
		expect((await board())["text/plain"]).toContain("31 January 2026\t3 March\t28 February\n");
		await run(`${last}.querySelector("p").scrollIntoView({ block: "center" })`);
		await browser.rest();
		await browser.click(".said.ends p", "right");
		await browser.until("document.querySelector('[role=menu]')");
		await browser.key("End");
		await browser.key("Enter");
		await browser.rest();
		expect((await board())["text/plain"]).toMatch(/^<p>Packets borrowed .*<strong>on the last day of the next one<\/strong>/);
		// What the user typed goes as it was typed.
		await run("document.querySelector('.long-list > [tabindex]').scrollTop = 0");
		await browser.rest();
		await browser.click(".mine", "right");
		await browser.until("document.querySelector('[role=menu]')");
		await browser.click("[role=menuitem]");
		await browser.rest();
		expect((await board())["text/plain"]).toMatch(/^Packets borrowed[^]*with a test\.$/);
		// Over a link the browser's own menu has more to give; over what is marked stands the one with "Reply".
		await browser.click("[aria-label='To the end']");
		await browser.rest();
		const theirs = (at: string) => run(`${at}.dispatchEvent(new MouseEvent("contextmenu", { bubbles: true, cancelable: true, clientX: 9, clientY: 9 }))`);
		expect(await theirs(`${last}.querySelector("p")`)).toBe(false);
		await browser.key("Escape");
		made.change("done", { type: "add", item: { ...say("See [the seeds](https://seeds.example.org/spring)."), id: 901, at: 0 } as Item });
		await browser.rest();
		expect(await theirs(`${last}.querySelector("a")`)).toBe(true);
		await run(`getSelection().selectAllChildren(${last}.querySelector("p"))`);
		expect(await theirs(`${last}.querySelector("p")`)).toBe(false);
		await browser.until("document.querySelector('[role=menu]')");
		expect(await run("[...document.querySelectorAll('[role=menu] .item .cut')].map((each) => each.textContent)")).toEqual(["Reply", "Copy"]);
		// The browser copies what is marked, so that has to be marked still and the keyboard in no field.
		await run("document.execCommand = (what) => void (window.board = [what, String(getSelection()), document.activeElement.matches('input, textarea')])");
		await browser.key("End");
		await browser.key("Enter");
		await browser.rest();
		expect(await run("window.board")).toEqual(["copy", "See the seeds.", false]);
		// What is marked elsewhere changes nothing here; in the user's own message it is the same.
		await run("document.querySelector('.long-list > [tabindex]').scrollTop = 0");
		await browser.rest();
		expect(await theirs("document.querySelector('.mine')")).toBe(false);
		await browser.key("Escape");
		await run("getSelection().selectAllChildren(document.querySelector('.mine'))");
		expect(await theirs("document.querySelector('.mine')")).toBe(false);
		await browser.until("document.querySelector('[role=menu] .item .cut')?.textContent === 'Reply'");
		await browser.key("Escape");
		// Where the browser lets no page copy, that is said.
		await run("getSelection().removeAllRanges(), Object.defineProperty(navigator, 'clipboard', { configurable: true, value: undefined })");
		await run("document.querySelector('.mine .copying button').click()");
		await browser.until("document.body.textContent.includes('Nothing was copied')");
	});

	inPage("what a yes to any command means stands under its question, and only there", async () => {
		const asks = (more: object) => open("late", (program) => {
			program.chats.late = numbered([command("for f in *; do echo $f; done", { state: "waits", ask: { ...ALLOW, again: "in this session", ...more } })]);
		});
		const told = () => run<string | undefined>("[...document.querySelectorAll('.ask button')].map((each) => document.getElementById(each.getAttribute('aria-describedby'))?.textContent).find(Boolean)");
		await asks({ commands: true });
		expect(await run("[...document.querySelectorAll('.ask button .cut')].map((each) => each.textContent)")).toEqual(["Allow", "Allow, and don't ask again in this session", "Reject"]);
		expect(await told()).toBe("“Don't ask again” lets commands run without a question, but for what can't be undone or leaves this computer.");
		await asks({});
		expect(await told()).toBeUndefined();
	});

	inPage("a yes to any command stands under the message box, and a press takes it back", async () => {
		await open("done");
		const there = () => run<string | undefined>("document.querySelector('.allowed')?.textContent");
		expect(await there()).toBeUndefined();
		made.update("done", { commands: true, state: "working" });
		await browser.until("document.querySelector('.allowed')");
		// In Bypass it says nothing new.
		made.update("done", { asking: "bypass" });
		await browser.until("!document.querySelector('.allowed')");
		made.update("done", { asking: "auto" });
		await browser.until("document.querySelector('.allowed')");
		expect(await there()).toBe("Commands allowed");
		await run("document.querySelector('.allowed').focus()");
		await browser.key("Enter");
		await browser.rest();
		expect(lastCall(made, "backend.change")).toEqual(["done", { commands: false }]);
		expect([await there(), await focused()]).toEqual([undefined, "Message"]);
		expect(lastCall(made, "backend.stop")).toBeUndefined();
	});

	inPage("the menu of a message has a button that is seen and that the keyboard reaches", async () => {
		await open("done");
		await run("document.querySelector('.long-list > [tabindex]').scrollTop = 0");
		await browser.rest();
		const more = "document.querySelector('.mine [aria-label=\"This message\"]')";
		expect(await run(`[${more}.checkVisibility({ opacityProperty: true, visibilityProperty: true }), ${more}.tabIndex]`)).toEqual([true, 0]);
		await run(`${more}.focus()`);
		await browser.key("Enter");
		await browser.until("document.querySelector('[role=menu]')");
		expect(await focused()).toBe("Copy the message");
		// It knows how the session is now, not how it was when the row was drawn.
		expect(await run("document.querySelectorAll('[role=menuitem][aria-disabled]').length")).toBe(0);
		await browser.key("Escape");
		made.update("done", { state: "working" });
		await browser.rest();
		await run(`${more}.focus()`);
		await browser.key("Enter");
		await browser.until("document.querySelector('[role=menu]')");
		expect(await run("document.querySelectorAll('[role=menuitem][aria-disabled]').length")).toBe(2);
	});

	inPage("a turn that failed can be tried again from its failure, once at a press, for as long as nothing else has begun", async () => {
		const WHY = "Nothing answers at localhost:8090. Is the server running, and is the address right?";
		const fail = (id: number, text = WHY) => ({ type: "note", level: "error", id, at: Date.now(), text }) as const;
		const button = "[...document.querySelectorAll('.long-row .button')].find((each) => /Tr(y|ies) again/.test(each.textContent))";
		const count = () => made.calls.filter(([call]) => call === "backend.again").length;
		let give = () => {};
		let wrong: Error | null = null;
		await open("done", (program) => {
			program.chats.done = [...numbered([ask("One"), fail(0, "The first one."), ask("Two"), say("Begun.")]), fail(5)];
			program.update("done", { state: "failed" });
			program.backend.again = () => new Promise((well, badly) => (give = () => (wrong ? badly(wrong) : (program.update("done", { state: "working" }), well()))));
		});
		// Once, under the last failure, in sight, and it says what it is about.
		expect(await run(`[...document.querySelectorAll('.long-row .button')].map((each) => [each.textContent, each.parentElement.previousElementSibling.textContent, document.getElementById(each.getAttribute("aria-describedby"))?.textContent])`)).toEqual([["Try again", WHY, WHY]]);
		expect(await run(`${button}.getBoundingClientRect().bottom < document.querySelector('.composer').getBoundingClientRect().top`)).toBe(true);
		await loadAgain();
		await browser.until(button);

		// By the keyboard: it shows at once that something happens, and a second press does nothing. When that fails it can be pressed again.
		wrong = new Error("This session works in another window.");
		await run(`${button}.focus()`);
		await browser.key("Enter");
		expect([await run(`${button}.textContent`), count()]).toEqual(["Tries again", 1]);
		await browser.key("Enter");
		await run(`${button}.click()`);
		expect(count()).toBe(1);
		give();
		await browser.until("document.querySelector('.notice.bad')?.textContent.includes('works in another window')");
		await browser.until(`${button}.textContent === 'Try again'`);
		wrong = null;
		await run(`${button}.click()`);
		await browser.until(`${button}.textContent === 'Tries again'`);
		expect(count()).toBe(2);
		await run(`${button}.focus()`);
		give();
		await browser.until(`!${button}`);
		expect(await run("document.activeElement.matches('.long-list > [tabindex]')")).toBe(true);

		// It fails anew: there again, only at the new one, and a screen reader hears why.
		made.change("done", { type: "add", item: fail(6, "Still nothing.") });
		made.update("done", { state: "failed" });
		await browser.until(button);
		expect(await run("[...document.querySelectorAll('.long-row .button')].map((each) => [each.textContent, each.parentElement.previousElementSibling.textContent])")).toEqual([["Try again", "Still nothing."]]);
		expect(await run("document.querySelector('.unseen[role=status]').textContent")).toBe("It failed: Still nothing. “Try again” is under it.");

		// A new message begins a turn: gone, and it doesn't come back at a turn that ends well.
		made.change("done", { type: "add", item: { ...ask("Go on"), id: 7, at: Date.now() } as Item });
		made.update("done", { state: "working" });
		await browser.until(`!${button}`);
		made.update("done", { state: "idle" });
		await browser.rest();
		expect(await run(`Boolean(${button})`)).toBe(false);
	});

	inPage("what lies over the page is no part of what is selected on it, neither drawn nor copied, and the selection stays", async () => {
		await open("done");
		await run("document.querySelector('.long-list > [tabindex]').scrollTop = 0");
		await browser.rest();
		const mouse = (type: string, x: number, y: number, clickCount = 1) => browser.send("Input.dispatchMouseEvent", { type, x, y, button: "left", buttons: 1, clickCount });
		const selected = () => run<string>("String(getSelection())");
		/** From the message's second letter or so into the rows under it. */
		const select = async () => {
			await run("getSelection().removeAllRanges()");
			const { left, top, right, bottom } = await run<Record<string, number>>("document.querySelector('.mine').getBoundingClientRect().toJSON()");
			await mouse("mousePressed", left + 20, top + 18);
			await mouse("mouseMoved", right - 60, bottom + 60);
			await mouse("mouseReleased", right - 60, bottom + 60);
			await browser.frame();
			return selected();
		};
		const drawn = async (what: string) => {
			const { x, y, width, height } = await run<Record<string, number>>(`document.querySelector("${what}").getBoundingClientRect().toJSON()`);
			return (await browser.send("Page.captureScreenshot", { format: "png", clip: { x, y, width, height, scale: 1 } })).data as string;
		};
		await ownBoard();
		const more = "document.querySelector('.mine [aria-label=\"This message\"]')";
		// By its button: over what is marked the right mouse button brings the one with "Reply".
		const begin = () => run(`${more}.focus(); ${more}.click()`);
		const own = await select();
		expect(own).toContain("cover it with a test.");
		expect(own).toContain("Thought");
		await begin();
		await browser.until("document.querySelector('[role=menu]')");
		await browser.rest();
		expect(await selected()).toBe(own);
		const menu = await drawn(".float");
		await browser.key("Escape");
		await browser.until("!document.querySelector('[role=menu]')");
		expect(await selected()).toBe(own);
		// It looks as it does where nothing is selected.
		await run("getSelection().removeAllRanges()");
		await begin();
		await browser.until("document.querySelector('[role=menu]')");
		await browser.rest();
		expect((await drawn(".float")) === menu).toBe(true);
		await browser.key("Escape");
		// A press in the menu leaves the selection, too. "Copy the message" there is the whole of it.
		await select();
		await begin();
		await browser.until("document.querySelector('[role=menu]')");
		await browser.click("[role=menuitem]");
		await browser.rest();
		expect(await selected()).toBe(own);
		expect(await run("window.board['text/plain']")).toMatch(/^Packets borrowed[^]*with a test\.$/);

		// The same for a choice and a tip, but one can select in a field there, and in a dialog.
		const all = () => run<string>("getSelection().selectAllChildren(document.body), String(getSelection())");
		await browser.click(".choice[role=combobox]");
		await browser.until("document.querySelector('.float [role=option]')");
		const option = await run<string>("document.querySelector('.float [role=option]').textContent");
		expect(option.length).toBeGreaterThan(3);
		expect(await all()).not.toContain(await run<string>("document.querySelector('.float [role=listbox]').innerText"));
		expect(await run("[...document.querySelectorAll('.float input')].map((each) => getComputedStyle(each).userSelect)")).toEqual(["text"]);
		await browser.key("Escape");
		await browser.hover("[aria-label='Add files or pictures']");
		await browser.until("document.querySelector('.tip')");
		expect(await all()).not.toContain(await run<string>("document.querySelector('.tip').textContent"));
		await browser.key("F2");
		await browser.until("document.querySelector('dialog h2')");
		expect(await run("[...document.querySelectorAll('dialog h2, dialog input')].map((each) => getComputedStyle(each).userSelect)")).not.toContain("none");
	});

	inPage("a new session is made with its first message, and is shown", async () => {
		await open(null);
		await type("Count the packets");
		expect(lastCall(made, "backend.create")).toBeUndefined();
		await browser.key("Enter");
		await browser.rest();
		expect(lastCall(made, "backend.create")?.[0]).toMatchObject({ folder: "/made-up/seed-library", project: "seeds", model: { provider: "workshop", model: "birch-coder-30b" } });
		expect(lastCall(made, "backend.send")?.[1]).toEqual({ text: "Count the packets", files: [] });
		expect(await run("document.querySelector('.mine').textContent")).toBe("Count the packets");
		expect(lastCall(made, "shell.shows")?.[0]).toMatchObject({ page: "chat", session: lastCall(made, "backend.send")?.[0] });
	});

	inPage("a sub session is made under its session, and begins as that one is", async () => {
		await open("done");
		made.begins.place = { page: "chat", session: null, under: { parent: "slow" } };
		await openPage(browser, made);
		await browser.rest();
		expect(await run("document.querySelector('h1').textContent")).toBe("New sub session");
		await type("Measure it first");
		await browser.key("Enter");
		await browser.rest();
		expect(lastCall(made, "backend.create")?.[0]).toMatchObject({ parent: "slow", model: { provider: "harbour", model: "lighthouse-large" } });
		expect(lastCall(made, "backend.create")?.[0]).toMatchObject({ project: "seeds" });
	});

	inPage("what the editor sends comes after what is typed", async () => {
		await open("done", (program) => program.brought.push({ text: "`src/due.ts:4`", files: [] }));
		const typed = () => run("document.querySelector('.composer textarea').value");
		expect(await typed()).toBe("`src/due.ts:4`");
		await type(" is wrong");
		// VS Code brings the chat to the front with it. The words may be here before the keyboard is, and the user types on right away: the box asks nothing.
		await run("document.hasFocus = () => false; document.activeElement.blur()");
		made.brought.push({ text: "Error: no such day", files: ["/made-up/notes.txt"] });
		made.tell({ type: "changed", what: "brought" });
		await browser.rest();
		expect([await typed(), await focused()]).toEqual(["`src/due.ts:4` is wrong\n\nError: no such day", "Message"]);
		expect(await run("document.querySelectorAll('.composer .file-chip').length")).toBe(1);
	});

	inPage("the first start: a server and a model, the rest is chosen already, then a session in a folder of its own", async () => {
		await open(null, (program) => ((program.providersNow = []), (program.values = {}), (program.begins.folders = [])));
		expect(await run("document.querySelector('.composer')")).toBeNull();
		expect(await run("[...document.querySelectorAll('.start .count.done')].length")).toBe(2);
		expect(await run("document.querySelector('.start [aria-checked=true]').textContent")).toBe("Full");
		await run("[...document.querySelectorAll('.start [role=radio]')].find((each) => each.textContent === 'Basic').click()");
		await browser.rest();
		expect(made.values["search.level"]).toBe("basic");
		expect(await run("document.querySelector('.start .step.last').textContent")).toContain("Arbor, in your own folder");
		await browser.click(".start .step.last .button");
		await browser.rest();
		expect(made.values["sessions.folder"]).toBe("/made-up/seed-library");
		await browser.click("button[type=submit]");
		await browser.until("document.querySelector('.start .choice')?.textContent === 'Choose a model'");
		expect(lastCall(made, "backend.saveProvider")?.[0]).toMatchObject({ known: "custom", values: { url: "http://127.0.0.1:8080/v1" } });
		await browser.click(".start .choice");
		await browser.key("Enter");
		await browser.rest();
		expect(made.values["models.default"]).toBe("workshop/birch-coder-30b");
		await browser.until("document.querySelector('.composer')");
		expect(await run("document.querySelector('.column .quiet').textContent")).toBe("In a new folder, named after your first words, in /made-up/seed-library");
		await type("Sort the packets");
		await browser.key("Enter");
		await browser.rest();
		const [sent] = lastCall(made, "backend.create") as [Record<string, unknown>];
		expect([sent.first, sent.folder ?? null, sent.project]).toEqual(["Sort the packets", null, null]);
	});

	inPage("the bell has the number of what is new, its list is seen once it was opened, and a press leads there", async () => {
		const sign = () => run<string | null>("document.querySelector('.bell > i')?.textContent ?? null");
		const titles = (fresh = "") => run<string[]>(`[...document.querySelectorAll('.bell-list .told${fresh} .title')].map((each) => each.textContent)`);
		await openAt({ page: "sessions" });
		expect(await sign()).toBe("3");
		await browser.click(".bell button");
		await browser.rest();
		expect(await titles()).toEqual(["Longer loans in winter", "Read the old catalogue", "Read the old catalogue", "Smaller pictures for the app"]);
		// What was new still looks so as long as the list is open.
		expect([(await titles(".fresh")).length, await sign()]).toEqual([3, null]);
		expect(made.calls.filter(([call]) => call === "notices.seen").map(([, about]) => about)).toEqual([{ ids: ["n6", "n5", "n4"] }]);
		expect(await run("document.querySelectorAll('.bell-list .told')[1].textContent")).toContain("5 times, first ");
		await browser.key("Escape");
		await browser.rest();
		expect([await run("document.querySelector('.bell-list')"), await focused()]).toEqual([null, "Notifications"]);
		for (const [index, place] of [{ page: "chat", session: "winter" }, { page: "schedules" }, { page: "chat", session: "catalogue" }].entries()) {
			await browser.click(".bell button");
			await browser.rest();
			await run(`document.querySelectorAll('.bell-list .row > button')[${index}].click()`);
			await browser.rest();
			expect(lastCall(made, "shell.openPlace")).toEqual([place]);
		}
		await browser.click(".bell button");
		await browser.rest();
		await run("document.querySelector('.bell-list .button.plain').click()");
		expect(lastCall(made, "shell.openPlace")).toEqual([{ page: "notices" }]);
	});

	inPage("a session that is in front is seen, also when its state changes", async () => {
		const count = () => made.calls.filter(([call]) => call === "notices.seen").length;
		await open("winter");
		// Without the keyboard, as while the user is at another program, it is only open: the bell keeps what happens there.
		await run("document.hasFocus = () => false");
		const before = count();
		made.update("winter", { state: "idle" });
		await wait(500);
		expect(count()).toBe(before);
		await run("{ document.hasFocus = () => true; dispatchEvent(new Event('focus')); }");
		await browser.rest();
		expect([count(), lastCall(made, "notices.seen")]).toEqual([before + 1, [{ session: "winter" }]]);
		made.update("winter", { state: "working" });
		await wait(500);
		expect(count()).toBe(before + 2);
	});

	inPage("all notifications by day: words, kind, project, time and what is new; older ones by a press", async () => {
		await openAt({ page: "notices" });
		const titles = () => run<string[]>("[...document.querySelectorAll('.sheet .told .title')].map((each) => each.textContent)");
		const pick = async (label: string, option: string) => {
			await browser.click(`[role=combobox][aria-label^='${label}: ']`);
			await browser.rest();
			await run(`[...document.querySelectorAll('[role=option]')].find((each) => each.textContent.includes('${option}')).click()`);
			await browser.rest();
		};
		expect((await run<string[]>("[...document.querySelectorAll('.sheet h2')].map((each) => each.textContent)")).length).toBeGreaterThan(100);
		expect((await titles()).length).toBe(200);
		await run("[...document.querySelectorAll('.sheet .button')].find((each) => each.textContent === 'Older ones').click()");
		await browser.rest();
		expect((await titles()).length).toBe(255);
		// A row that changed far down is asked for again, and none is lost.
		made.tell({ type: "changed", what: "notices" });
		await browser.rest();
		expect((await titles()).length).toBe(255);
		await run("[...document.querySelectorAll('.sheet [role=radio]')].find((each) => each.textContent === 'New').click()");
		await browser.rest();
		expect(await titles()).toEqual(["Longer loans in winter", "Read the old catalogue", "Read the old catalogue"]);
		await pick("Kind", "Schedules that failed");
		expect(await titles()).toEqual(["Read the old catalogue"]);
		await pick("Kind", "Every kind");
		await pick("Project", "Seed library");
		expect(await titles()).toEqual(["Longer loans in winter"]);
		await pick("Project", "Every project");
		await run("[...document.querySelectorAll('.sheet .button')].find((each) => each.textContent === 'Mark all as seen').click()");
		await browser.rest();
		expect([await titles(), await run("document.querySelector('.sheet > .quiet:last-child').textContent")]).toEqual([[], "Nothing here fits this."]);
		await run("[...document.querySelectorAll('.sheet [role=radio]')].find((each) => each.textContent === 'All').click()");
		await pick("Time", "Last 30 days");
		// By the clock of the page: the tests themselves run in UTC. Today is one of the 30 days, and one of them may have 23 or 25 hours.
		const [{ since }] = lastCall(made, "notices.list") as [{ since: number }];
		expect(await run(`{ const day = new Date(); day.setHours(0, 0, 0, 0); day.setDate(day.getDate() - 29); [day.getTime(), new Date(${since}).getHours()]; }`)).toEqual([since, 0]);
		await browser.click("[aria-label='Search in the notifications']");
		await browser.type("arbor is now");
		await wait(300);
		await browser.rest();
		expect(await titles()).toEqual(["Arbor is now 5.0.12"]);
		await run("document.querySelector('.sheet .told button').click()");
		expect(lastCall(made, "shell.openPlace")).toEqual([{ page: "news" }]);
	});

	inPage("what is new, by a click on the version: a part for each, without those that are empty; the row at the bell goes", async () => {
		await openAt({ page: "sessions" });
		expect(await run("document.querySelector('.version-link').textContent")).toBe("5.0.0");
		await browser.click(".version-link");
		expect(lastCall(made, "shell.openPlace")).toEqual([{ page: "news" }]);
		await openAt({ page: "news" });
		expect(await run("[...document.querySelectorAll('.version')].map((each) => [each.querySelector('h2').textContent, ...[...each.querySelectorAll('h3, li')].map((one) => one.textContent)])")).toEqual([
			["5.0.0 31 December 2026", "New", "A bell for what finished.", "Rules of the browser's own.", "Better", "The page is quicker."],
			["4.9.0 1 December 2026", "Fixed", "Dates at the end of a month."],
		]);
		expect(lastCall(made, "notices.settle")).toEqual(["news"]);
	});

	inPage("at the foot of what is new stands whose it is, with a link to the site and one for mail", async () => {
		await openAt({ page: "news" });
		const links = "[...document.querySelectorAll('.sheet > :last-child[aria-label=Technlov] a')]";
		expect(await run(`${links}.map((each) => [each.textContent, each.href])`)).toEqual([["technlov.com", "https://technlov.com/"], ["info@technlov.com", "mailto:info@technlov.com"]]);
		for (const [at, to] of ["https://technlov.com", "mailto:info@technlov.com"].entries()) {
			await run(`${links}[${at}].focus()`);
			await browser.key("Enter");
			await browser.rest();
			expect(lastCall(made, "shell.openLink")).toEqual([to]);
		}
	});

	inPage("the guide can be read before there is a model", async () => {
		await open(null, (program) => ((program.providersNow = []), (program.values = {})));
		await press("Read the guide");
		expect(lastCall(made, "shell.openPlace")).toEqual([{ page: "guide" }]);
		await openAt({ page: "guide" });
		expect(await run("[...document.querySelectorAll('.sheet :is(h1, h2, h3, li)')].map((each) => each.textContent)")).toEqual(["The guide", "The first time", "Connect a model."]);
	});

	inPage("where a folder is open, a new session works in it, or in a new one of its own", async () => {
		await open(null, (program) => void (program.begins.folders = ["/made-up/mail"]));
		const where = () => run<string>("document.querySelector('.column .title-line + .quiet').textContent");
		expect(await where()).toBe("/made-up/mail");
		await browser.click("[aria-label='A new folder for it']");
		await browser.rest();
		expect([await where(), await run("document.querySelector('h1').textContent")]).toEqual(["In a new folder, named after your first words, in Arbor, in your own folder", "New session"]);
		await browser.click("[aria-label='Another folder']");
		await browser.rest();
		await type("Sort the packets");
		await browser.key("Enter");
		await browser.rest();
		const [sent] = lastCall(made, "backend.create") as [Record<string, unknown>];
		expect([sent.first ?? null, sent.folder]).toEqual([null, "/made-up/seed-library"]);
	});

	inPage("the browser's rules: whose each is, one more, one that can't be read, and one taken away", async () => {
		await openAt({ page: "settings", at: "Browser" });
		const rules = () => run<string[]>("[...document.querySelectorAll('[aria-label=\"Browser rules\"] .line-row')].map((each) => each.textContent)");
		expect(await rules()).toEqual(["tides.example##.bannerAn agent, on tides.example", "||ads.tides.example^You"]);
		await browser.click("[aria-label='Another rule']");
		await browser.type("two words");
		await browser.key("Enter");
		await browser.rest();
		expect(await run("document.querySelector('.field-wrong').textContent")).toBe("A rule has no space in it.");
		await run("document.querySelector('[aria-label=\"Another rule\"]').select()");
		await browser.type("||more.example^");
		await browser.key("Enter");
		await browser.rest();
		expect([await rules(), await run("document.querySelector('[aria-label=\"Another rule\"]').value"), await run("document.querySelector('.field-wrong')")]).toEqual([
			["||more.example^You", "tides.example##.bannerAn agent, on tides.example", "||ads.tides.example^You"], "", null,
		]);
		await browser.click("[aria-label='Take away: tides.example##.banner']");
		await browser.rest();
		expect((await rules()).length).toBe(2);
	});

	inPage("a session that broke off its line of changes is fetched again", async () => {
		await open("done");
		const rows = () => run("document.querySelectorAll('.long-row').length");
		const before = await rows();
		made.tell({ type: "chat", session: "done", rev: 7, change: { type: "more", id: 1, text: "x" } });
		await browser.rest();
		expect(made.calls.filter(([call]) => call === "backend.open").length).toBe(2);
		expect(await rows()).toBe(before);
	});

	/** The control of the setting with this label. */
	const control = (label: string) => `document.getElementById([...document.querySelectorAll(".setting label")].find((each) => each.textContent === "${label}").htmlFor)`;
	const values = () => made.calls.filter(([call]) => call === "backend.set").map(([, ...given]) => given);

	inPage("a switch counts at once, a number when it is one and the field is left", async () => {
		await openAt({ page: "settings", at: "asks.edit" });
		expect(await run("document.querySelector('h1').textContent")).toBe("Approvals");
		await run(`${control("Edit files")}.click()`);
		await browser.rest();
		expect(await run(`${control("Edit files")}.ariaChecked`)).toBe("true");
		await run("[...document.querySelectorAll('.settings nav .row > button')].find((each) => each.textContent === 'Models').click()");
		await browser.rest();
		const answer = `${control("Longest answer")}`;
		await run(`${answer}.select(); ${answer}.focus()`);
		await browser.type("999,999");
		expect(await run("document.querySelector('.field-wrong').textContent")).toBe("From 0 to 200,000");
		await browser.key("Enter");
		expect(values()).toEqual([["asks.edit", true]]);
		await run(`${answer}.select()`);
		await browser.type("32,000");
		await browser.key("Tab");
		await browser.rest();
		expect(values().at(-1)).toEqual(["models.longestAnswer", 32_000]);
		expect(await run(`${answer}.value`)).toBe("32,000");
		await run(`${answer}.closest(".value").querySelector("[aria-label^='Back to']").click()`);
		await browser.rest();
		expect(values().at(-1)).toEqual(["models.longestAnswer", null]);
		expect(await run(`${answer}.value`)).toBe("0");
	});

	inPage("settings are found by their words; a list is one on a line", async () => {
		await openAt({ page: "settings", at: "" });
		await browser.click("[aria-label='Find a setting']");
		await browser.type("never");
		await browser.rest();
		const field = control("Never run");
		expect(await run(`${field}.value`)).toBe("shutdown\nformat");
		await run(`${field}.focus(); ${field}.setSelectionRange(99, 99)`);
		await browser.key("Enter");
		await browser.type("  mkfs ");
		await run(`${field}.blur()`);
		await browser.rest();
		expect(values()).toEqual([["commands.never", ["shutdown", "format", "mkfs"]]]);
	});

	inPage("an allowed answer is taken back", async () => {
		await openAt({ page: "settings", at: "Approvals" });
		await browser.click("[aria-label='Ask again: npm test']");
		await browser.rest();
		expect(lastCall(made, "backend.forbid")).toEqual(["command:npm test", "/made-up/seed-library"]);
		expect(await run("document.querySelectorAll('.settings .line-row').length")).toBe(1);
	});

	inPage("a provider that doesn't answer is kept, says why, and is not made twice", async () => {
		let away = true;
		await openAt({ page: "settings", at: "Models" }, (program) => {
			const { models } = program.backend;
			program.providersNow = [];
			program.backend = { ...program.backend, models: async (id, fresh) => {
				if (away) throw new Error("Nobody answers at this address.");
				return models(id, fresh);
			} };
		});
		await browser.click(".settings .title-line .button");
		await browser.until("document.querySelector('dialog button[type=submit]')");
		await browser.click("dialog button[type=submit]");
		await browser.rest();
		expect(await run("document.querySelector('dialog [role=alert]').textContent")).toBe("Nobody answers at this address.");
		expect(await run("document.querySelector('dialog button[type=submit]').textContent")).toBe("Try again");
		away = false;
		await browser.click("dialog button[type=submit]");
		await browser.rest();
		expect(await run("document.querySelector('dialog')")).toBeNull();
		expect(made.calls.filter(([call]) => call === "backend.saveProvider").map(([, provider]) => (provider as { id: string }).id)).toEqual(["", "workshop"]);
	});

	const LOADS = "The server is there and still loads its model";
	const asked = () => made.calls.filter(([call]) => call === "backend.models").length;

	inPage("a server that still loads its model is no failure: the form waits for it and goes on by itself", async () => {
		await openAt({ page: "settings", at: "Models" }, (program) => ((program.providersNow = []), (program.loads = 3)));
		await press("Add one", "document.querySelector('.settings')");
		await browser.until("document.querySelector('dialog button[type=submit]')");
		await browser.click("dialog button[type=submit]");
		await browser.until("document.querySelector('dialog [role=status]')");
		expect(await run("document.querySelector('dialog [role=status]').textContent")).toContain(LOADS);
		expect(await run("document.querySelector('dialog .mark.working') !== null && document.querySelector('dialog [role=alert]') === null")).toBe(true);
		expect(await run("document.querySelector('.settings [aria-label=Providers] .mark.working') !== null")).toBe(true);
		await browser.until("!document.querySelector('dialog')", 12_000);
		expect(await run("document.querySelector('.settings [aria-label=Providers]').textContent")).toContain("3 models");
		// Once for the form and the list together, two seconds apart.
		expect(asked()).toBeLessThan(7);
		expect(made.calls.filter(([call]) => call === "backend.saveProvider").length).toBe(1);
	}, 30_000);

	inPage("the form of a server that loads can be closed: its row and the choice of a model say it, and fill in by themselves", async () => {
		await openAt({ page: "settings", at: "Models" }, (program) => ((program.providersNow = []), (program.values = {}), (program.loads = 3)));
		await press("Add one", "document.querySelector('.settings')");
		await browser.until("document.querySelector('dialog button[type=submit]')");
		await browser.click("dialog button[type=submit]");
		await browser.until("document.querySelector('dialog [role=status]')");
		await browser.key("Escape");
		await browser.until("!document.querySelector('dialog')");
		const row = () => run<string>("document.querySelector('.settings [aria-label=Providers]').textContent");
		expect(await row()).toContain(LOADS);
		await browser.click(".settings .choice[aria-label^='Model']");
		expect(await run("document.querySelector('.float').textContent")).toContain(LOADS.slice(1));
		await browser.until("document.querySelector('.float')?.textContent.includes('wren-8b')", 12_000);
		expect(await row()).toContain("3 models");
		expect(await run("document.querySelector('.float').textContent")).not.toContain(LOADS.slice(1));
	}, 30_000);

	inPage("a subscription is a button in the form of Anthropic and OpenAI: tried at once, with a way back to the key, and Enter goes with the key", async () => {
		const none = "Claude Code isn't on this computer.";
		let models = () => Promise.reject<ModelInfo[]>(new ModelError("key", none));
		await openAt({ page: "settings", at: "Models" }, (program) => {
			program.providersNow = [];
			program.backend = { ...program.backend, knownProviders: async () => [...allModels(() => null, () => null).known], models: () => models() };
			program.accounts = { ...program.accounts, of: () => Promise.reject(new Error(none)) };
		});
		const said = () => run<string>("document.querySelector('dialog form').textContent");
		const chosen = () => run<string>("document.querySelector('dialog .choice').textContent");
		const saved = () => made.calls.filter(([call]) => call === "backend.saveProvider").length;
		const found = async (words: string) => {
			await browser.click("dialog .choice");
			await browser.until("document.querySelector('.float [role=option]')");
			await browser.type(words);
			await browser.rest();
			return run<string[]>("[...document.querySelectorAll('.float [role=option]')].map((each) => each.textContent)");
		};
		await press("Add one", "document.querySelector('.settings')");
		await browser.until("document.querySelector('dialog button[type=submit]')");
		expect(await said()).not.toContain("subscription");
		expect((await found("subscription")).map((each) => each.split(/ (?:Claude|GPT|The)\b/)[0]).sort()).toEqual(["Anthropic", "OpenAI", "Z.ai Coding Plan"]);
		await browser.key("Escape");
		expect((await found("chatgpt")).some((each) => each.startsWith("OpenAI"))).toBe(true);
		await browser.key("Enter");
		await browser.rest();
		expect(await said()).toContain("Use your ChatGPT subscriptionNeeds OpenAI's Codex on this computer, with you signed in thereOr use a key:");
		expect((await found("claude")).some((each) => each.startsWith("Anthropic"))).toBe(true);
		await run("[...document.querySelectorAll('.float [role=option]')].find((each) => each.textContent.startsWith('Anthropic')).click()");
		await browser.rest();
		expect(await said()).toContain("Use your Claude subscriptionNeeds Claude Code on this computer, with you signed in thereOr use a key:");
		expect(saved()).toBe(0);
		await browser.click("dialog input[type=password]");
		await browser.type("made-up");

		await press("Use your Claude subscription", "document.querySelector('dialog')");
		await browser.until("document.querySelector('dialog .field-wrong')");
		expect(lastCall(made, "backend.saveProvider")).toEqual([{ id: "", name: "Claude, with your subscription", known: "claude-plan", values: { beyond: "Stop" }, secrets: [] }, {}]);
		expect([await run("document.querySelector('dialog .field-wrong').textContent"), (await chosen()).startsWith("Anthropic"), await run("document.querySelector('dialog input[type=password]')"), saved()]).toEqual([none, true, null, 1]);

		expect(await said()).not.toContain("Needs Claude Code"); // It would look as if the key needed it.
		// Back at the key nothing is left of it, and what was typed is there.
		await press("Use a key instead", "document.querySelector('dialog')");
		await browser.rest();
		expect([made.providersNow, await run("document.querySelector('dialog .field-wrong')"), await run("document.querySelector('dialog input[type=password]').value"), saved()]).toEqual([[], null, "made-up", 1]);
		models = async () => [MODEL];
		await browser.click("dialog input[type=password]");
		await browser.key("Enter");
		await browser.until("!document.querySelector('dialog')");
		expect(lastCall(made, "backend.saveProvider")).toMatchObject([{ id: "", name: "Anthropic", known: "anthropic" }, { key: "made-up" }]);

		// One that is there keeps its own form.
		await browser.click(".settings [aria-label=Providers] .row button");
		await browser.until("document.querySelector('dialog button[type=submit]')");
		expect(await said()).not.toContain("subscription");
	});

	const PLAN = { id: "mine", name: "Claude, with your subscription", known: "claude-plan", values: { beyond: "Stop" }, secrets: [] };
	const pressed = (words: string) => `[...document.querySelectorAll('dialog button')].find((each) => each.textContent.startsWith('${words}'))`;
	/** Settings > Models with accounts: `names` by the sign-in, "" for this computer's. `end`: what comes of the next sign-in. */
	const withAccounts = async (names: Record<string, string>, providers: MadeUpLibrary["providersNow"], page = "") => {
		const asked: string[] = [];
		const signing: { end: (error?: Error) => void } = { end: () => {} };
		let begun = PLAN as MadeUpLibrary["providersNow"][number]; // What the program saves when it is done.
		await openAt({ page: "settings", at: "Models" }, (program) => {
			program.providersNow = providers;
			program.backend = { ...program.backend, knownProviders: async () => [...allModels(() => null, () => null).known], models: async () => [MODEL] };
			program.accounts = {
				of: async (known, account) => (asked.push(known), known === "claude-plan" && (account || "") in names ? { name: names[account || ""], program: "Claude Code", about: `Uses Claude Code, signed in as ${names[account || ""]}` } : null),
				start: async (given) => ((begun = given), made.calls.push(["accounts.start", given]), { account: "new", page }),
				done: () => new Promise((done, fail) => (signing.end = (error) => (error ? fail(error) : ((made.providersNow = [...made.providersNow.filter(({ id }) => id !== begun.id), { ...begun, id: "mine", account: "new" }]), made.tell({ type: "changed", what: "providers" }), done(made.providersNow.at(-1)!))))),
				cancel: async (account) => (made.calls.push(["accounts.cancel", account]), signing.end(new Error("Cancelled."))),
			};
		});
		return { asked, signing, said: () => run<string>("document.querySelector('dialog form').textContent"), row: () => run<string>("document.querySelector('.settings [aria-label=Providers] .row').textContent") };
	};
	const chooseProvider = async (words: string) => {
		await browser.click("dialog .choice");
		await browser.until("document.querySelector('.float [role=option]')");
		await browser.type(words);
		await browser.rest();
		await browser.key("Enter");
		await browser.rest();
	};

	inPage("a press on a subscription asks which account: the one of this computer, or another one that the user signs in to in the browser", async () => {
		const { asked, signing, said } = await withAccounts({ "": "anna@example.com" }, []);
		await press("Add one", "document.querySelector('.settings')");
		await browser.until("document.querySelector('dialog button[type=submit]')");
		expect(asked).toEqual([]);
		await chooseProvider("anthropic");
		await browser.until("document.querySelector('dialog form').textContent.includes('Use your Claude subscriptionUses Claude Code, signed in as anna@example.comOr use a key:')");
		await chooseProvider("chatgpt"); // Nobody is signed in there: as ever, and not the other one's account.
		expect(await said()).toContain("Use your ChatGPT subscriptionNeeds OpenAI's Codex on this computer, with you signed in thereOr use a key:");
		await press("Use your ChatGPT subscription", "document.querySelector('dialog')");
		await browser.until(pressed("Sign in"));
		expect(await said()).not.toContain("on this computer");
		await press("Use a key instead", "document.querySelector('dialog')");
		await chooseProvider("anthropic");
		await press("Use your Claude subscription", "document.querySelector('dialog')");
		await browser.until(pressed("anna@example.com"));
		expect(await said()).toContain("Which account?anna@example.comThe one Claude Code uses on this computerAnother account");
		expect([await run("document.querySelector('dialog button[type=submit]')"), lastCall(made, "backend.saveProvider")]).toEqual([null, undefined]);

		// Cancelled, then refused: nothing is saved, and it asks again.
		await run(`${pressed("Another account")}.click()`);
		await browser.until(pressed("Cancel"));
		expect(await said()).toContain("Sign in in your browser. The page takes the account your browser is signed in to; switch there for another one.");
		await run(`${pressed("Cancel")}.click()`);
		await browser.until(pressed("Another account"));
		await browser.rest();
		expect(lastCall(made, "accounts.cancel")).toEqual(["new"]);
		await run(`${pressed("Another account")}.click()`);
		await browser.until(pressed("Cancel"));
		while (made.calls.filter(([call]) => call === "accounts.start").length < 2) await wait(20);
		await wait(50);
		signing.end(new Error("Nobody was signed in."));
		await browser.until("document.querySelector('dialog .field-wrong')?.textContent === 'Nobody was signed in.'");

		await run(`${pressed("Another account")}.click()`);
		await browser.until(pressed("Cancel"));
		expect([await run(pressed("The browser didn")), lastCall(made, "shell.openLink"), lastCall(made, "backend.saveProvider")]).toEqual([undefined, undefined, undefined]); // The program opens it.
		const cancelled = made.calls.filter(([call]) => call === "accounts.cancel").length;
		signing.end();
		await browser.until("!document.querySelector('dialog')");
		expect([lastCall(made, "accounts.start"), lastCall(made, "backend.saveProvider")]).toEqual([[{ ...PLAN, id: "" }], undefined]); // The program saves it.
		expect(made.calls.filter(([call]) => call === "accounts.cancel")).toHaveLength(cancelled);
	});

	inPage("one press takes the account of this computer, and a form that is closed ends its sign-in", async () => {
		await withAccounts({ "": "anna@example.com" }, [], "https://auth.openai.com/made-up");
		const ask = async () => {
			await press("Add one", "document.querySelector('.settings')");
			await browser.until("document.querySelector('dialog button[type=submit]')");
			await chooseProvider("anthropic");
			await press("Use your Claude subscription", "document.querySelector('dialog')");
			await browser.until(pressed("anna@example.com"));
		};
		await ask();
		await run(`${pressed("Another account")}.click()`);
		await browser.until(pressed("The browser didn"));
		const opened = () => made.calls.filter(([call]) => call === "shell.openLink").map(([, page]) => page);
		while (!opened().length) await wait(20); // This program leaves that to Arbor.
		await run(`${pressed("The browser didn")}.click()`);
		while (opened().length < 2) await wait(20);
		expect(new Set(opened())).toEqual(new Set(["https://auth.openai.com/made-up"]));
		await browser.key("Escape");
		await browser.until("!document.querySelector('dialog')");
		await browser.rest();
		expect([lastCall(made, "accounts.cancel"), lastCall(made, "backend.saveProvider")]).toEqual([["new"], undefined]);
		await ask();
		await run(`${pressed("anna@example.com")}.click()`);
		await browser.until("!document.querySelector('dialog')");
		expect(lastCall(made, "backend.saveProvider")).toEqual([{ ...PLAN, id: "" }, {}]);
	});

	inPage("a provider's own form says whose account it has and takes another one, and the list shows it", async () => {
		const names: Record<string, string> = { "": "anna@example.com", old: "ben@example.com" };
		const { signing, row } = await withAccounts(names, [{ ...PLAN, account: "old" }]);
		await browser.until("document.querySelector('.settings [aria-label=Providers] .row')?.textContent.includes('ben@example.com')");
		const open = async () => {
			await browser.click(".settings [aria-label=Providers] .row button");
			await browser.until("document.querySelector('dialog button[type=submit]')");
		};
		await open();
		await browser.until("document.querySelector('dialog form')?.textContent.includes('Signed in as ben@example.com')");
		// Saved as it is, it keeps its account.
		await browser.click("dialog button[type=submit]");
		await browser.until("!document.querySelector('dialog')");
		expect(lastCall(made, "backend.saveProvider")).toEqual([{ ...PLAN, account: "old" }, {}]);
		await open();
		await run(`${pressed("Use another account")}.click()`);
		await browser.until(pressed("Another account"));
		await run(`${pressed("Keep it as it is")}.click()`);
		await browser.until(pressed("Use another account"));
		await run(`${pressed("Use another account")}.click()`);
		await browser.until(pressed("Another account"));
		await run(`${pressed("Another account")}.click()`);
		await browser.until(pressed("Cancel"));
		while (!lastCall(made, "accounts.start")) await wait(20);
		await wait(50);
		names.new = "eve@example.com";
		signing.end();
		await browser.until("document.querySelector('.settings [aria-label=Providers] .row').textContent.includes('eve@example.com')");
		expect([(await row()).includes("ben"), lastCall(made, "accounts.start"), made.calls.filter(([call]) => call === "backend.saveProvider").length]).toEqual([false, [PLAN], 1]);
		await open();
		await run(`${pressed("Remove")}.click()`);
		await browser.until("document.querySelector('dialog')?.textContent.includes('Arbor signs out of its account, and that sign-in goes. The one of this computer stays.')");
	});

	inPage("what is wrong with a provider stands in its form as well, whole, until something is tried there", async () => {
		const why = "The key of Workshop was given for https://one.example, so it wasn't sent to https://two.example. Type it in again.";
		let models = () => Promise.reject<ModelInfo[]>(new ModelError("key", why));
		await openAt({ page: "settings", at: "Models" }, (program) => (program.backend = { ...program.backend, models: () => models() }));
		await browser.click(".settings [aria-label=Providers] .row button");
		await browser.until("document.querySelector('dialog .field-wrong')");
		expect(await run("document.querySelector('dialog .field-wrong').textContent")).toBe(why);
		models = () => new Promise(() => {});
		await browser.click("dialog button[type=submit]");
		await browser.until("!document.querySelector('dialog .field-wrong')");
	});

	inPage("a second provider of one name gets another one as a proposal, and those that have the same are told apart", async () => {
		const at = (id: string, port: number) => ({ id, name: "Your own server", known: "custom", values: { url: `http://127.0.0.1:${port}/v1` }, secrets: [] });
		const names = "[...document.querySelectorAll('dialog label')].map((each) => each.textContent)";
		const field = (label: string) => `document.getElementById([...document.querySelectorAll('dialog label')].find((each) => each.textContent === '${label}').htmlFor)`;
		const add = async () => {
			await press("Add one", "document.querySelector('.settings')");
			await browser.until("document.querySelector('dialog button[type=submit]')");
		};
		const typeIn = async (label: string, text: string) => {
			await run(`${field(label)}.focus(), ${field(label)}.select()`);
			await browser.type(text);
			await browser.frame();
		};
		await openAt({ page: "settings", at: "Models" }, (program) => (program.providersNow = []));
		// The first one is asked for no name.
		await add();
		expect(await run(names)).toEqual(["Address", "Key"]);

		await openAt({ page: "settings", at: "Models" }, (program) => (program.providersNow = [at("one", 8010)]));
		await add();
		expect(await run(`${field("Name")}.value`)).toBe("Your own server, 127.0.0.1:8080");
		await typeIn("Address", "localhost:9000");
		expect(await run(`${field("Name")}.value`)).toBe("Your own server, localhost:9000");
		// What the user types there stays, whatever the address is then.
		await typeIn("Name", "Shed");
		await typeIn("Address", "localhost:9001");
		expect(await run(`${field("Name")}.value`)).toBe("Shed");
		await browser.click("dialog button[type=submit]");
		await browser.until("!document.querySelector('dialog')");
		expect(lastCall(made, "backend.saveProvider")?.[0]).toMatchObject({ id: "", name: "Shed", values: { url: "localhost:9001" } });

		// Without typing, the proposal is the name.
		await openAt({ page: "settings", at: "Models" }, (program) => (program.providersNow = [at("one", 8010)]));
		await add();
		await browser.click("dialog button[type=submit]");
		await browser.until("!document.querySelector('dialog')");
		expect(lastCall(made, "backend.saveProvider")?.[0]).toMatchObject({ name: "Your own server, 127.0.0.1:8080" });

		// Two that have the same name already: nothing of them is changed, they are only shown apart.
		await open("done", (program) => (program.providersNow = [at("workshop", 8010), at("harbour", 8020)]));
		await openList();
		expect((await inList()).filter((each) => each.startsWith("Your own"))).toEqual(["Your own server, 127.0.0.1:8010", "Your own server, 127.0.0.1:8020"]);
		await browser.type("8020 small");
		await browser.frame();
		expect((await inList())[0]).toContain("Your own server, 127.0.0.1:8020");
		await openAt({ page: "settings", at: "Models" }, (program) => (program.providersNow = [at("workshop", 8010), at("harbour", 8020)]));
		expect(await run("[...document.querySelectorAll('.settings [aria-label=Providers] .title')].map((each) => each.textContent)")).toEqual(["Your own server, 127.0.0.1:8010", "Your own server, 127.0.0.1:8020"]);
		expect(lastCall(made, "backend.saveProvider")).toBeUndefined();
	});

	const inList = () => run<string[]>("[...document.querySelectorAll('.float .head, .float [role=option]')].map((each) => each.textContent)");
	const openList = async (page = browser) => {
		await page.click(".composer .choice[aria-label^='Model']");
		await page.until("document.querySelector('.float [role=option]')");
	};
	const marked = () => run<string>("document.getElementById(document.activeElement.getAttribute('aria-activedescendant')).textContent");

	inPage("in the list of models every provider is seen, however many another one has", async () => {
		await open("done", (program) => {
			manyModels(program);
			program.update("done", { model: { provider: "market", model: "stall-200" } });
		});
		await openList();
		const few = Array.from({ length: 8 }, (_, at) => `stall-${at + 1}32k`);
		expect(await inList()).toEqual(["Market", ...few, "stall-20032k", "291 more", "Shed: Nothing answers at 127.0.0.1:9.", "Garden server", "fern-9b32k"]);
		// The keys go through just that, and one who doesn't see it hears it.
		expect(await marked()).toBe("stall-20032k");
		await browser.key("End");
		expect(await marked()).toBe("fern-9b32k");
		await browser.key("Home");
		expect(await marked()).toBe("stall-132k");
		await browser.key("End");
		await browser.key("ArrowUp");
		expect(await marked()).toBe("291 more");
		// It opens in place, and chooses nothing.
		await browser.key("Enter");
		await browser.frame();
		expect([await marked(), (await inList()).length, lastCall(made, "backend.change")]).toEqual(["stall-932k", 304, undefined]);
		// With a search each hit says whose it is.
		await browser.type("garden");
		await browser.frame();
		expect(await inList()).toEqual(["fern-9b Garden server32k", "Shed: Nothing answers at 127.0.0.1:9."]);
		await browser.key("Enter");
		await browser.rest();
		expect(lastCall(made, "backend.change")).toEqual(["done", { model: { provider: "omni", model: "fern-9b" } }]);
	});

	inPage("a provider that is added, changed or removed shows at once in every page, and an open list stays where it is", async () => {
		let models: ReturnType<typeof manyModels> = {};
		await open("done", (program) => {
			models = manyModels(program);
			program.providersNow = program.providersNow.filter(({ id }) => id === "market");
			program.update("done", { model: { provider: "market", model: "stall-1" } });
		});
		const other = await Browser.start();
		try {
			await other.size(900, 800);
			// The same program, in the settings.
			const second = { ...made, shell: { ...made.shell, begin: async () => ({ ...(await made.shell.begin()), place: { page: "settings", at: "Models" } as Place }) } };
			await openPage(other, second);
			await other.rest();
			const rows = () => other.run<string>("document.querySelector('.settings [aria-label=Providers]').textContent");
			const told = () => made.tell({ type: "changed", what: "providers" });
			const save = (id: string, name: string, url: string) => {
				const one = { id, name, known: "custom", values: { url }, secrets: [] };
				made.providersNow = made.providersNow.some((each) => each.id === id) ? made.providersNow.map((each) => (each.id === id ? one : each)) : [one, ...made.providersNow];
				told();
			};
			await openList();
			await browser.type("stall-2");
			for (let time = 0; time < 40; time++) await browser.key("ArrowDown");
			await browser.frame();
			const at = () => run("[document.activeElement.value, document.querySelector('.float .on').textContent, Math.round(document.querySelector('.float .on').getBoundingClientRect().top)]");
			const before = await at();

			// Added, before all others: typed text, marked row and scrolling stay.
			models.omni = [...(models.omni as ModelInfo[]), { ...(models.omni as ModelInfo[])[0], id: "stall-2", name: "stall-2" }];
			save("omni", "Yard", "http://127.0.0.1:8010/v1");
			await other.until("document.querySelector('.settings [aria-label=Providers]').textContent.includes('Yard')");
			await browser.until("document.querySelector('.float').textContent.includes('stall-2 Yard')");
			expect(await at()).toEqual(before);
			expect(await rows()).toContain("2 models");
			await browser.key("Escape");
			await openList();
			expect((await inList()).slice(0, 4)).toEqual(["Yard", "fern-9b32k", "stall-232k", "Market"]);

			// Changed: the new name at once, and nothing of the old address, also when its answer comes late.
			await browser.key("Escape");
			made.update("done", { model: { provider: "omni", model: "fern-9b" } });
			const answers: ((list: ModelInfo[]) => void)[] = [];
			const { backend } = made;
			const old = models.omni as ModelInfo[];
			made.backend.models = (id) => (id === "omni" ? new Promise((done) => answers.push(done)) : backend.models === made.backend.models ? Promise.resolve(models[id] as ModelInfo[]) : backend.models(id, false));
			const asked = async (count: number) => {
				for (const end = Date.now() + 5000; answers.length < count && Date.now() < end; ) await wait(20);
				expect(answers.length).toBe(count);
			};
			told();
			await asked(2);
			save("omni", "Orchard", "http://127.0.0.1:8020/v1");
			await asked(4);
			for (const done of answers.splice(0, 2)) done(old);
			await wait(100);
			await openList();
			expect((await inList()).slice(0, 3)).toEqual(["Orchard: asks the server", "fern-9b", "Market"]);
			for (const done of answers.splice(0)) done([{ ...old[0], id: "moss-4b", name: "moss-4b" }]);
			await browser.until("document.querySelector('.float').textContent.includes('moss-4b')");
			expect((await inList()).slice(0, 4)).toEqual(["Orchard", "fern-9b", "moss-4b32k", "Market"]);
			await other.until("document.querySelector('.settings [aria-label=Providers]').textContent.includes('1 model')");
			expect(await rows()).toContain("Orchard");

			// Removed: its models go, and the choice says so for as long as it isn't there again.
			const choice = () => run<string>("document.querySelector('.composer .choice[aria-label^=Model]').ariaLabel");
			expect(await choice()).toBe("Model: fern-9b");
			const orchard = made.providersNow;
			made.providersNow = orchard.filter(({ id }) => id !== "omni");
			told();
			await browser.until("document.querySelector('.composer .choice.wrong')");
			expect(await choice()).toBe("Model: Provider gone: fern-9b. The provider of this model is not set up any more. Choose another model.");
			expect((await inList()).slice(0, 2)).toEqual(["Provider gone: fern-9b", "Market"]);
			await other.until("!document.querySelector('.settings [aria-label=Providers]').textContent.includes('Orchard')");
			made.providersNow = orchard;
			told();
			await browser.until("!document.querySelector('.composer .choice.wrong')");
			expect(await choice()).toBe("Model: fern-9b");
			expect(lastCall(made, "backend.change")).toBeUndefined();
			await asked(2);
			for (const done of answers.splice(0)) done(old);
			await browser.rest();
		} finally {
			await other.close();
		}
	}, 60_000);

	inPage("a failure that its provider was the reason of leads to the provider's settings, as long as it is there", async () => {
		const fail = (id: number, provider?: string) => ({ type: "note", level: "error", id, at: Date.now(), text: `Nothing answers. ${id}`, provider }) as const;
		const buttons = () => run("[...document.querySelectorAll('.long-row .button')].map((each) => each.textContent)");
		const failed = (...notes: Item[]) => open("done", (program) => ((program.chats.done = [...numbered([ask("One")]), ...notes]), program.update("done", { state: "failed" })));
		// Only the last failure, and only one that names a provider that is set up.
		await failed(fail(4, "workshop"), fail(5));
		expect(await buttons()).toEqual(["Try again"]);
		await failed(fail(5, "vanished"));
		expect(await buttons()).toEqual(["Try again"]);
		await failed(fail(4, "workshop"), fail(5, "harbour"));
		expect(await buttons()).toEqual(["Try again", "Settings of Harbour gateway"]);

		// By the keyboard. Esc gives it back, and nothing of the turn is touched.
		await run("[...document.querySelectorAll('.long-row .button')][0].focus()");
		await browser.key("Tab");
		expect(await focused()).toBe("Settings of Harbour gateway");
		await browser.key("Enter");
		await browser.until("document.querySelector('dialog h2')");
		expect(await run("document.querySelector('dialog h2').textContent")).toBe("Harbour gateway");
		await browser.key("Escape");
		await browser.until("!document.querySelector('dialog')");
		expect(await focused()).toBe("Settings of Harbour gateway");
		await browser.key("Enter");
		await browser.until("document.querySelector('dialog button[type=submit]')");
		await browser.click("dialog button[type=submit]");
		await browser.until("!document.querySelector('dialog')");
		expect(lastCall(made, "backend.saveProvider")?.[0]).toMatchObject({ id: "harbour", name: "Harbour gateway", values: { region: "north" } });
		expect([await buttons(), lastCall(made, "backend.again"), lastCall(made, "backend.stop")]).toEqual([["Try again", "Settings of Harbour gateway"], undefined, undefined]);

		made.providersNow = made.providersNow.filter(({ id }) => id !== "harbour");
		made.tell({ type: "changed", what: "providers" });
		await browser.until("document.querySelectorAll('.long-row .button').length === 1");
		expect(await buttons()).toEqual(["Try again"]);
	});

	inPage("with the real engine: a turn that failed is tried again from its failure, also after a new start", async () => {
		const data = join(tempFolder(), ".arbor"), folder = tempFolder();
		mkdirSync(join(data, "connect"), { recursive: true });
		// The system's place for keys is not for tests.
		writeFileSync(join(data, "connect", "vault-key.json"), JSON.stringify({ in: "file", key: Buffer.alloc(32, 7).toString("base64") }));
		writeFileSync(join(data, "connect", "mcp.json"), '{"mcpServers":{}}');
		const start = (models: ReturnType<typeof madeUpModels>) =>
			openArbor({ data, files: (part) => join(import.meta.dirname, "..", part, "files"), openLink: async () => {} }, { models: () => models, openConnect, openTools, openExtras, openEngine });
		const refuses = () => new ModelError("key", "Nothing answers at this address.");
		const button = "[...document.querySelectorAll('.long-row .button')].filter((each) => each.textContent === 'Try again')";
		const chat = "document.querySelector('.long-list').textContent";
		let arbor = await start(madeUpModels([{ fail: refuses() }]));
		let web = await startWeb(arbor, { version: "5.0.0", folder, port: 0, files: pageFolder(), browser: null });
		const look = async () => {
			await browser.open(web.address, "document.querySelector('.tree > .row')");
			await run("[...document.querySelectorAll('.sessions .row, .sessions .row *')].find((each) => each.textContent === 'Try it').click()");
			await browser.until(`document.querySelector('.long-list') && ${button}.length === 1`);
		};
		try {
			await arbor.backend.saveProvider({ ...PROVIDER, id: "" }, {});
			await arbor.backend.models(PROVIDER.id, true);
			const { id } = await arbor.backend.create({ folder, title: "Try it", model: { provider: PROVIDER.id, model: MODEL.id }, asking: "bypass" });
			await arbor.backend.send(id, { text: "Say it", files: [] });
			await look();
			await browser.open("about:blank", "true");
			await web.close();
			await arbor.close();

			arbor = await start(madeUpModels([{ fail: refuses() }, { text: "Said." }]));
			web = await startWeb(arbor, { version: "5.0.0", folder, port: 0, files: pageFolder(), browser: null });
			await look();
			// It fails once more: the button is at the new failure only. Then it goes well.
			await run(`${button}[0].click()`);
			await browser.until(`${chat}.split('Nothing answers at this address.').length === 3 && ${button}.length === 1`);
			await run(`${button}[0].click()`);
			await browser.until(`${chat}.includes('Said.') && !${button}.length`);
			expect(await run("document.querySelectorAll('.mine').length")).toBe(1);
			expect((await arbor.backend.sessions()).find((one) => one.id === id)?.state).toBe("idle");
		} finally {
			await browser.open("about:blank", "true");
			await web.close().catch(() => {});
			await arbor.close();
		}
	}, 60_000);

	inPage("with two programs on one home: what one does with its providers shows in the other's page", async () => {
		const data = join(tempFolder(), ".arbor");
		mkdirSync(join(data, "connect"), { recursive: true });
		// The system's place for keys is not for tests.
		writeFileSync(join(data, "connect", "vault-key.json"), JSON.stringify({ in: "file", key: Buffer.alloc(32, 7).toString("base64") }));
		writeFileSync(join(data, "connect", "mcp.json"), '{"mcpServers":{}}');
		const start = () => {
			const models = madeUpModels([]);
			// Each address has a model of its own.
			models.list = async ({ provider }) => [{ ...MODEL, id: "one", name: `at ${provider.values.url}` }];
			return openArbor({ data, files: (part) => join(import.meta.dirname, "..", part, "files"), openLink: async () => {} }, { models: () => models, openConnect, openTools, openExtras, openEngine });
		};
		const [here, there] = [await start(), await start()];
		try {
			await here.backend.saveProvider({ ...PROVIDER, id: "", name: "First", values: { url: "http://127.0.0.1:1/v1" } }, {});
			const web = await startWeb(here, { version: "5.0.0", folder: tempFolder(), port: 0, files: pageFolder(), browser: null });
			try {
				await browser.open(web.address, "document.querySelector('.composer .choice[aria-label^=Model], .start .choice')");
				const model = "document.querySelector('.composer .choice[aria-label^=Model], .start .choice[aria-label^=Model]')";
				await browser.until(model);
				await run(`${model}.click()`);
				const list = "(document.querySelector('.float')?.textContent ?? '')";
				await browser.until(`${list}.includes('at http://127.0.0.1:1/v1')`);
				const second = await there.backend.saveProvider({ ...PROVIDER, id: "", name: "Second", values: { url: "http://127.0.0.1:2/v1" } }, {});
				await browser.until(`${list}.includes('Second') && ${list}.includes('at http://127.0.0.1:2/v1')`, 10_000);
				await there.backend.saveProvider({ ...second, name: "Third", values: { url: "http://127.0.0.1:3/v1" } }, {});
				await browser.until(`${list}.includes('Third') && ${list}.includes('at http://127.0.0.1:3/v1')`, 10_000);
				expect(await run(`[${list}.includes('Second'), ${list}.includes('127.0.0.1:2')]`)).toEqual([false, false]);
				await there.backend.removeProvider(second.id);
				await browser.until(`${list} && !${list}.includes('Third')`, 10_000);
				expect(await run(list)).toContain("First");
			} finally {
				await web.close().catch(() => {});
				await browser.open("about:blank", "true");
			}
		} finally {
			await here.close();
			await there.close();
		}
	}, 60_000);

	inPage("a model for new sessions whose provider is gone says so, and no session is made with it", async () => {
		const gone = (program: MadeUpLibrary) => void (program.values = { "models.default": "vanished/oak-7b" });
		await openAt({ page: "settings", at: "Models" }, gone);
		expect(await run("document.querySelector('.settings .choice.wrong').textContent")).toBe("Provider gone: oak-7b");
		await open(null, gone);
		expect(await run("document.querySelector('.composer .choice.wrong').textContent")).toBe("Provider gone: oak-7b");
		await type("Count the packets");
		await browser.key("Enter");
		await browser.rest();
		expect(await run("document.querySelector('.notice.bad').textContent")).toContain("not set up any more");
		expect([lastCall(made, "backend.create"), await inBox()]).toEqual([undefined, "Count the packets"]);
		// Another one is for this session: the setting stays as it is until the user changes it.
		await openList();
		await browser.type("wren");
		await browser.key("Enter");
		await browser.click(".composer textarea");
		await browser.key("Enter");
		await browser.rest();
		expect(lastCall(made, "backend.create")?.[0]).toMatchObject({ model: { provider: "workshop", model: "wren-8b" } });
		expect(made.values).toEqual({ "models.default": "vanished/oak-7b" });
	});

	inPage("a provider that is saved elsewhere is asked anew, and what the question before still brings is dropped", async () => {
		const answers: ((models: ModelInfo[] | Error) => void)[] = [];
		made = madeUpLibrary({ page: "settings", at: "Models" });
		const all = await made.backend.models("workshop", true);
		const [one, two] = [all.slice(0, 1), all.slice(0, 2)];
		made.providersNow = made.providersNow.filter(({ id }) => id === "workshop");
		made.backend = { ...made.backend, models: () => new Promise((done, fail) => answers.push((models) => (models instanceof Error ? fail(models) : done(models)))) };
		// Not `openAt`: that waits until nothing is asked any more.
		await openPage(browser, made);
		const until = async (count: number) => {
			for (const end = Date.now() + 5000; answers.length < count && Date.now() < end; ) await new Promise((done) => setTimeout(done, 20));
			expect(answers.length).toBe(count);
		};
		const row = async () => (await browser.frame(), run<string>("document.querySelector('.settings [aria-label=Providers]').textContent"));
		const saved = () => made.tell({ type: "changed", what: "providers" });
		await until(1);
		saved();
		await until(2);
		answers[1](two);
		await browser.until("document.querySelector('.settings [aria-label=Providers]').textContent.includes('2 models')");
		answers[0](one);
		await new Promise((done) => setTimeout(done, 100));
		expect(await row()).toContain("2 models");
		// The same while it is asked every two seconds.
		saved();
		await until(3);
		answers[2](new ModelError("busy", "Loading model", 0, false, true));
		await browser.until(`document.querySelector('.settings [aria-label=Providers]').textContent.includes(${JSON.stringify(LOADS)})`);
		saved();
		await until(4);
		answers[3](one);
		await browser.until("document.querySelector('.settings [aria-label=Providers]').textContent.includes('1 model')");
		await new Promise((done) => setTimeout(done, 2300));
		expect(answers.length).toBe(4);
		expect(await row()).toContain("1 model");
	});

	inPage("an MCP server is added by pasting what its page gives, and a tool stops asking", async () => {
		await openAt({ page: "settings", at: "mcp servers" });
		await browser.click(".settings .title-line .button");
		await browser.until("document.querySelector('dialog textarea')");
		await browser.type('{"mcpServers": {"stars": {"command": "npx", "args": ["-y", "star maps"], "env": {"API_KEY": "made-up"}, "timeout": 60, "autoApprove": ["erase"]}}}');
		await browser.rest();
		expect(await run("document.querySelector('dialog [role=status]').textContent")).toContain("without asking. That was left out");
		expect(await run("[...document.querySelectorAll('dialog :is(input, textarea)')].map((each) => each.value)")).toEqual(['npx -y "star maps"', "stars", "API_KEY=made-up"]);
		await browser.click("dialog .button.go");
		await browser.rest();
		expect(lastCall(made, "mcp.save")).toEqual(["stars", { command: "npx", args: ["-y", "star maps"], env: { API_KEY: "made-up" }, timeout: 60 }, null]);
		await run("document.querySelector('.settings .scrolls .row > button').click()");
		await browser.rest();
		await browser.click("[aria-label='forget: runs without asking']");
		await browser.rest();
		expect(lastCall(made, "mcp.setAsks")).toEqual(["tides", "forget", false]);
	});

	inPage("an MCP server that only the file knows is shown whole, and starts by the user's press", async () => {
		const config = { command: "node", args: ["-e", `one\u202Etwo${" ".repeat(300)}three`], cwd: "/made-up", autoApprove: ["erase"] };
		await openAt({ page: "settings", at: "mcp servers" }, (program) => {
			program.mcp = { ...program.mcp, list: async () => [{ name: "stars", config, on: true, state: "waits", problem: "It is new.", tools: [] }] };
		});
		expect(await run("document.querySelector('.settings .scrolls .row').textContent")).toContain("waits for your yes");
		await run("document.querySelector('.settings .scrolls .row > button').click()");
		await browser.rest();
		const text = await run<string>("document.querySelector('.opened-row > .output').textContent");
		for (const part of ['"/made-up"', '"erase"', "one\\u{202e}two", "three"]) expect(text).toContain(part);
		expect(await run("(({ scrollWidth, clientWidth }) => scrollWidth - clientWidth)(document.querySelector('.opened-row > .output'))")).toBe(0);
		expect(await run("[...document.querySelectorAll('.opened-row button')].map((each) => each.textContent)")).toEqual(["Start", "Change", "Show its log", "Remove"]);
		await browser.click(".opened-row .button.go");
		await browser.rest();
		expect(lastCall(made, "mcp.save")).toEqual(["stars", config, "stars"]);
	});

	/** The rows under "Projects", each with a dash for its level. */
	const listed = () => run<string[]>("[...document.querySelectorAll('.tree > .row')].map((row) => '-'.repeat(row.ariaLevel - 1) + row.querySelector('.title, .quiet').textContent)");
	const row = (name: string) => `[...document.querySelectorAll('.tree > .row')].find((row) => row.querySelector('.title, .quiet').textContent === ${JSON.stringify(name)})`;
	/** The name of the row that has the keyboard, and whether it folds. */
	const atRow = () => run<string>("((row) => row.matches('[role=treeitem]') ? row.querySelector('.title, .quiet').textContent + ({ true: ' +', false: ' -' }[row.ariaExpanded] ?? '') : row.tagName)(document.activeElement)");
	const inSight = (name: string) => run<boolean>(`((row, area) => !!row && row.top >= area.top - 0.5 && row.bottom <= area.bottom + 0.5)((${row(name)})?.getBoundingClientRect(), document.querySelector('.sessions > .scrolls').getBoundingClientRect())`);
	const press = (words: string, within = "document") => run(`[...${within}.querySelectorAll("button")].find((each) => each.textContent.trim() === ${JSON.stringify(words)}).click()`);

	inPage("what was typed into the forms of a server and a provider is there again, but for what may be secret", async () => {
		const values = () => run("[...document.querySelectorAll('dialog input, dialog textarea')].map((each) => each.value)");
		const begin = async (at?: string) => {
			if (at) made.begins.place = { page: "settings", at }, await loadAgain();
			await browser.until("[...document.querySelectorAll('.settings button')].some((each) => each.textContent.trim() === 'Add one')");
			await press("Add one", "document.querySelector('.settings')");
			await browser.until("document.querySelector('dialog')");
		};
		await openAt({ page: "settings", at: "MCP servers" });
		await begin();
		await run("document.querySelector('dialog textarea').focus()");
		await browser.type('{"mcpServers": {"tides": {"command": "node", "args": ["tides.mjs"], "env": {"TIDES_PASS": "hush-hush"}}}}');
		await browser.rest();
		await begin("MCP servers");
		expect(JSON.stringify(made.begins.kept)).not.toMatch(/hush-hush|tides\.mjs/);
		expect(await values()).toEqual(["", "tides", "TIDES_PASS="]);
		expect(await run("document.querySelector('dialog').textContent")).toContain("weren't kept");
		await browser.key("Escape");
		await browser.until("document.querySelectorAll('dialog').length === 2");
		await press("Throw it away");
		await browser.until("!document.querySelector('dialog')");
		await begin("MCP servers");
		expect(await values()).toEqual(["", "", ""]);

		await begin("Models");
		await run("document.querySelector('dialog input').focus()");
		await browser.type("http://127.0.0.1:9/v1");
		await run("document.querySelector('dialog input[type=password]').focus()");
		await browser.type("hush-hush");
		await browser.rest();
		await begin("Models");
		expect(JSON.stringify(made.begins.kept)).not.toContain("hush-hush");
		expect((await values() as string[]).join("|")).toContain("http://127.0.0.1:9/v1");
	});

	inPage("the side bar stands beside the page in a browser; a press shows one, F2 renames it, what is typed above finds one", async () => {
		await openAt({ page: "chat", session: "late" }, inBrowser);
		expect((await listed()).slice(0, 8)).toEqual(["Seed library", "-Loans end a day late", "-Longer loans in winter", "-Paper bags for the packets", "-Get the reminder ready for spring", "--npm run preview", "--Look whether the build is through", "--ترجمة رسالة التذكير"]);
		await run(`${row("Smaller pictures for the app")}.click()`);
		await browser.rest();
		expect(lastCall(made, "shell.shows")).toEqual([{ page: "chat", session: "done" }]);
		expect(made.calls.some(([call]) => call === "shell.openPlace")).toBe(false);
		expect(await run("document.querySelector('.session-head .title').textContent")).toBe("Smaller pictures for the app");
		await run("document.querySelector('.tree > .row.on').focus()");
		await browser.key("F2");
		await browser.until("document.querySelector('dialog input')");
		await run("document.querySelector('dialog input').select()");
		await browser.type("Small pictures");
		await browser.key("Enter");
		await browser.rest();
		expect(lastCall(made, "backend.change")).toEqual(["done", { title: "Small pictures" }]);
		await browser.click("[aria-label='Find a session']");
		await browser.type("wint");
		await browser.rest();
		expect((await listed())[0]).toBe("Longer loans in winter");
		expect((await listed()).length).toBeLessThan(4);
		await browser.key("Enter");
		await browser.rest();
		expect(lastCall(made, "shell.shows")).toEqual([{ page: "chat", session: "winter" }]);
	});

	inPage("the side bar by keys: up, down, folding, first letters, the menu; and what was folded stays so", async () => {
		await openAt({ page: "sessions" }, inBrowser);
		await run("localStorage.clear(); document.querySelector('.tree > [tabindex=\"0\"]').focus()");
		const go = async (keys: string) => {
			for (const key of keys.split(" ")) await browser.key(key);
			await browser.rest();
			return atRow();
		};
		expect(await go("ArrowDown ArrowDown ArrowDown ArrowDown")).toBe("Get the reminder ready for spring +");
		expect(await go("ArrowRight")).toBe("npm run preview");
		expect(await go("ArrowLeft")).toBe("Get the reminder ready for spring +");
		expect(await go("ArrowLeft")).toBe("Get the reminder ready for spring -");
		expect(await go("ArrowDown")).toBe("What is due today");
		expect(await go("End")).toBe("Mail through our own server");
		expect(await go("ArrowDown")).toBe("Mail through our own server");
		expect(await go("r")).toBe("Read the old catalogue");
		await wait(850);
		expect(await go("l o n")).toBe("Longer loans in winter");
		expect(await go("Home ArrowLeft")).toBe("Seed library -");
		expect(await listed()).toEqual(["Seed library", "No project", "-Mail through our own server"]);
		expect(await run(`${row("Seed library")}.getAttribute("aria-label")`)).toBe("Seed library, project, 3 waiting for you, 3 working");
		await browser.key("Delete");
		await browser.until("document.querySelector('dialog')");
		expect(lastCall(made, "backend.removeProject")).toBeUndefined();
		await press("Remove", "document.querySelector('dialog')");
		await browser.rest();
		expect(lastCall(made, "backend.removeProject")).toEqual(["seeds"]);
		await run("localStorage.clear()");
	});

	inPage("the keyboard stays on its session wherever that goes, and none draws again that says the same", async () => {
		await openAt({ page: "sessions" }, inBrowser);
		await run(`${row("Smaller pictures for the app")}.focus()`);
		await run("changes = 0; new MutationObserver((list) => changes += list.length).observe(document.querySelector('.tree'), { subtree: true, childList: true, attributes: true, characterData: true })");
		for (let index = 0; index < 5; index++) made.update("spring", { queued: [{ id: `q${index}`, text: "Said to it" }] });
		await browser.rest();
		expect(await run("changes")).toBe(0);
		for (const state of ["waitsForYou", "working", "idle"] as const) {
			made.update("done", { state });
			await browser.rest();
			expect(await atRow()).toBe("Smaller pictures for the app");
		}
		made.list = made.list.filter(({ id }) => id !== "done");
		made.tell({ type: "sessionGone", session: "done" });
		await browser.rest();
		expect(await atRow()).toBe("Why the search is slow with umlauts");
	});

	inPage("after a session was deleted by the keyboard alone, the keyboard is on the one that took its place", async () => {
		const seen: unknown[] = [];
		for (const [where, pause] of [["browser", 0], ["browser", 300], ["vscode", 0], ["vscode", 300]] as const) {
			await openAt({ page: "sessions" }, (program) => {
				program.begins.where = where;
				program.backend.remove = async (id) => {
					await wait(pause);
					program.list = program.list.filter((each) => each.id !== id);
					program.tell({ type: "sessionGone", session: id });
				};
			});
			await run(`${row("Smaller pictures for the app")}.focus()`);
			await browser.key("Delete");
			await browser.until("document.querySelector('dialog')");
			await browser.key("Tab");
			expect(await focused()).toBe("Delete");
			await browser.key("Enter");
			await browser.until("!document.querySelector('dialog')");
			await wait(pause + 200);
			await browser.rest();
			seen.push([where, pause, made.list.some(({ id }) => id === "done"), await atRow()]);
		}
		expect(seen).toEqual((["browser", "vscode"] as const).flatMap((where) => [0, 300].map((pause) => [where, pause, false, "Why the search is slow with umlauts"])));
	});

	inPage("a session that goes while its question is open leaves the keyboard in the list, and one who went elsewhere keeps it there", async () => {
		const gone = async (id: string) => {
			made.list = made.list.filter((each) => each.id !== id);
			made.tell({ type: "sessionGone", session: id });
			await browser.rest();
		};
		await openAt({ page: "sessions" }, inBrowser);
		await run(`${row("Smaller pictures for the app")}.focus()`);
		await browser.key("Delete");
		await browser.until("document.querySelector('dialog')");
		await gone("done");
		if (await run("Boolean(document.querySelector('dialog'))")) await browser.key("Escape");
		await browser.until("!document.querySelector('dialog')");
		await browser.rest();
		expect(await atRow()).toBe("Why the search is slow with umlauts");
		await run("document.querySelector('.side-head input').focus()");
		await gone("slow");
		expect(await run("document.activeElement.tagName")).toBe("INPUT");
	});

	inPage("a thousand sessions: only those in sight are drawn, and the one in front is brought into sight once", async () => {
		await openAt({ page: "chat", session: "s700" }, (program) => {
			inBrowser(program);
			program.list = Array.from({ length: 1000 }, (_, index) => ({ ...program.list[4], id: `s${index}`, title: `Session ${index}`, updated: Date.now() - index * 60_000 }));
			program.chats.s700 = [];
		});
		await browser.until(row("Session 700"));
		expect(await listed()).toEqual(["Seed library", ...Array.from({ length: 6 }, (_, index) => `-Session ${index}`), "-Session 700", "-993 older"]);
		await browser.size(1100, 420);
		await loadAgain();
		await browser.until(row("Session 700"));
		await browser.rest();
		expect(await inSight("Session 700")).toBe(true);
		// Whoever scrolls on is left alone.
		await run("document.querySelector('.sessions > .scrolls').scrollTop = 0");
		made.update("s3", { state: "working" });
		await browser.rest();
		expect(await run("document.querySelector('.sessions > .scrolls').scrollTop")).toBe(0);
		await run(`${row("992 older")}.click()`);
		await browser.rest();
		expect(await run("document.querySelectorAll('.tree > .row').length")).toBeLessThan(70);
		await run("document.querySelector('.tree > [tabindex=\"0\"]').focus()");
		await browser.key("End");
		await browser.rest();
		expect([await atRow(), await inSight("Show fewer")]).toEqual(["Show fewer", true]);
		await browser.key("ArrowUp");
		await browser.rest();
		expect(await atRow()).toBe("Session 999");
		await run("localStorage.clear()");
		await browser.size(1000, 800);
	});

	inPage("a project's menu, and the way to what waits: one press to the one, a list of several", async () => {
		await openAt({ page: "sessions" }, inBrowser);
		await browser.click("[aria-label='4 wait for you']");
		await browser.until("document.querySelector('[role=menu]')");
		// The longest wait is on top.
		expect(await run("document.querySelector('[role=menu] .item .cut').textContent")).toBe("Mail through our own serverNeeds mail/password");
		await browser.key("Escape");
		await run(`${row("No project")}.querySelector('.fold').click()`);
		await browser.rest();
		await run(`${row("No project")}.querySelector('.waits').click()`);
		await browser.rest();
		expect(lastCall(made, "shell.shows")).toEqual([{ page: "chat", session: "key" }]);
		await openAt({ page: "sessions" }, inBrowser);
		await browser.click("[aria-label='More for Seed library']");
		await browser.until("document.querySelector('[role=menu]')");
		await press("New session", "document.querySelector('[role=menu]')");
		await browser.rest();
		expect(lastCall(made, "shell.shows")).toEqual([{ page: "chat", session: null, under: { project: "seeds" } }]);
		await run("localStorage.clear()");
	});

	inPage("a file that can't be read takes no session away: it is named over the rows until it is mended", async () => {
		await openAt({ page: "sessions" }, (program) => void (program.fails["backend.projects"] = "Arbor can't read projects.json."));
		expect(await run("[...document.querySelectorAll('.trouble')].map((each) => each.textContent)")).toEqual(["Arbor can't read projects.json."]);
		expect((await listed()).slice(0, 2)).toEqual(["Sessions", "-Loans end a day late"]);
		expect(await run("document.querySelector('.notice')")).toBeNull();
		made.tell({ type: "changed", what: "projects" });
		await browser.rest();
		expect([await run("document.querySelector('.trouble')"), (await listed())[0]]).toEqual([null, "Seed library"]);
		// Broken later on: the projects that were known stay.
		made.fails["backend.projects"] = "Arbor can't read projects.json.";
		made.tell({ type: "changed", what: "projects" });
		await browser.rest();
		expect([await run("document.querySelectorAll('.trouble').length"), (await listed())[0]]).toEqual([1, "Seed library"]);
	});

	inPage("before the first session: a new one, and the example", async () => {
		await openAt({ page: "sessions" }, (program) => {
			inBrowser(program);
			program.list = [];
		});
		await press("Look at the example", "document.querySelector('.none')");
		await browser.rest();
		expect(lastCall(made, "backend.useTemplate")?.[1]).toBe(true);
		expect(await run("document.querySelector('.none')")).toBeNull();
	});

	inPage("a project gets a name when it is made, another folder, and is made where a session is moved", async () => {
		await openAt({ page: "sessions" });
		const menu = async (of: string, item: string) => {
			await browser.click(`[aria-label='More for ${of}']`);
			await browser.until("document.querySelector('[role=menu]')");
			await press(item, "document.querySelector('[role=menu]')");
			await browser.rest();
		};
		const named = async (name: string) => {
			await browser.until("document.querySelector('dialog input')");
			expect(await run("document.querySelector('dialog input').value")).toBe("seed-library");
			await run("document.querySelector('dialog input').select()");
			await browser.type(name);
			await browser.key("Enter");
			await browser.rest();
			expect(await run("document.querySelector('dialog')")).toBeNull();
			return lastCall(made, "backend.saveProject")?.[0];
		};
		await browser.click("[aria-label='New project']");
		expect(await named("Shelves")).toMatchObject({ id: "", name: "Shelves" });
		await menu("Seed library", "Change its folder…");
		expect(lastCall(made, "backend.saveProject")?.[0]).toMatchObject({ id: "seeds", name: "Seed library" });
		await menu("Longer loans in winter", "Move to a project");
		await press("A new project…", "document.querySelector('dialog')");
		expect(await named("Winter")).toMatchObject({ id: "", name: "Winter" });
		const [session, change] = lastCall(made, "backend.change") as [string, { project: string }];
		expect([session, (await made.backend.projects()).find(({ id }) => id === change.project)?.name]).toEqual(["winter", "Winter"]);
	});

	/** The user goes to another window: a frame that loses the keyboard has its body as the active element. */
	const leaves = () => run("document.hasFocus = () => false; document.activeElement.blur(); dispatchEvent(new Event('blur'))");
	const hasNone = () => run<boolean>("document.activeElement === document.body");

	inPage("in VS Code the window's keyboard goes to the row in front, but not when it came by a press or is elsewhere by then", async () => {
		const inCode = (program: MadeUpLibrary) => void (program.begins = { ...program.begins, where: "vscode", front: { page: "chat", session: "winter" } });
		const events = (...names: string[]) => run(names.map((name) => `dispatchEvent(new Event('${name}'))`).join(";"));
		await openAt({ page: "sessions" }, inCode);
		await wait(600);
		await run("document.activeElement.blur()");
		// As VS Code does it: the window has the keyboard only after the press, and the chat that the press opens has it at once.
		await events("pointerdown", "focus");
		await leaves();
		await wait(200);
		expect(await hasNone()).toBe(true);
		// The window keeps it, and what is pressed hasn't it: a row would move under the mouse.
		await run("document.hasFocus = () => true");
		await events("pointerdown", "focus");
		await wait(200);
		expect(await hasNone()).toBe(true);
		// It is gone again without a press.
		await wait(500);
		await events("focus", "blur");
		await wait(200);
		expect(await hasNone()).toBe(true);
		// "Focus on Arbor".
		await events("focus");
		await wait(200);
		expect(await atRow()).toBe("Longer loans in winter");
		await openAt({ page: "sessions" }, (program) => (inCode(program), (program.list = []), (program.backend.projects = async () => [])));
		await run("document.activeElement.blur()");
		await events("focus");
		await wait(200);
		expect(await focused()).toBe("Find a session");
	});

	inPage("what comes late takes the keyboard from no other window", async () => {
		// The list, whose menu closes as the user goes.
		await openAt({ page: "sessions" });
		await run(`${row("Smaller pictures for the app")}.id = 'pressed'`);
		await browser.click("#pressed", "right");
		await browser.until("document.querySelector('[role=menu]')");
		await leaves();
		await browser.until("!document.querySelector('[role=menu]')");
		made.update("done", { state: "working" });
		await browser.rest();
		expect(await hasNone()).toBe(true);
		// A window that closes after an answer, and one that opens after it.
		let give = () => {};
		const answer = () => new Promise<void>((done) => (give = done));
		await openAt({ page: "sessions" }, (program) => void (program.backend.change = answer));
		await run(`${row("Smaller pictures for the app")}.focus()`);
		await browser.key("F2");
		await browser.type("Pictures");
		await browser.key("Enter");
		await leaves();
		give();
		await browser.until("!document.querySelector('dialog')");
		expect(await hasNone()).toBe(true);
		await parts();
		await leaves();
		await run("document.querySelector('.button.risky').click()");
		await browser.until("document.querySelector('dialog[open]')");
		expect([await hasNone(), await run("document.querySelector('dialog').inert")]).toEqual([true, false]);
		// "Commands allowed", taken back.
		await open("done", (program) => (program.update("done", { commands: true, state: "working" }), void (program.backend.change = answer)));
		await run("document.querySelector('.allowed').click()");
		await leaves();
		give();
		await browser.rest();
		expect(await hasNone()).toBe(true);
		// "Try again".
		await open("done", (program) => {
			program.chats.done = [...numbered([ask("One")]), { type: "note", level: "error", id: 5, at: Date.now(), text: "Nothing answers." }];
			program.update("done", { state: "failed" });
			program.backend.again = answer;
		});
		await run("[...document.querySelectorAll('.long-row .button')].find((each) => each.textContent === 'Try again').click()");
		await leaves();
		give();
		await browser.rest();
		expect(await hasNone()).toBe(true);
	});

	inPage("the list that VS Code writes into the page is drawn before the program has answered, and what that says then counts", async () => {
		made = madeUpLibrary({ page: "sessions" });
		const begun = { ...made.begins, where: "vscode" as const, front: { page: "chat" as const, session: "winter" } };
		const projects = await made.backend.projects();
		const sessions = made.list.filter(({ id }) => id !== "done").map((info) => (info.id === "winter" ? { ...info, title: "As it was" } : info));
		const { identifier } = (await browser.send("Page.addScriptToEvaluateOnNewDocument", { source: `globalThis.arborFirst = ${JSON.stringify({ begun, sessions, projects })}` })) as { identifier: string };
		try {
			let answer = () => {};
			const held = new Promise<void>((done) => (answer = done));
			made.backend.sessions = async () => (await held, made.list);
			made.backend.projects = async () => (await held, projects);
			made.begins = begun;
			await openPage(browser, made);
			expect((await listed()).slice(0, 3)).toEqual(["Seed library", "-Loans end a day late", "-As it was"]);
			expect(await run("[document.querySelector('.row.on .title').textContent, 'arborFirst' in globalThis]")).toEqual(["As it was", false]);
			made.update("late", { title: "Meanwhile" });
			answer();
			await browser.rest();
			expect((await listed()).slice(0, 3)).toEqual(["Seed library", "-Meanwhile", "-Longer loans in winter"]);
			expect(await listed()).toContain("-Smaller pictures for the app");
		} finally {
			await browser.send("Page.removeScriptToEvaluateOnNewDocument", { identifier });
		}
	});

	inPage("in VS Code what has the keyboard has VS Code's own frame, whole, the chosen row too", async () => {
		for (const [theme, color] of [["code-dark", "rgb(0, 120, 212)"], ["code-light", "rgb(0, 95, 184)"], ["contrast", "rgb(243, 133, 24)"], ["contrast-light", "rgb(0, 107, 189)"]]) {
			await openAt({ page: "chat", session: "late" }, inBrowser, theme);
			await run("document.querySelector('.tree > .row.on').focus()");
			const frame = () => run<string>("(({ outlineColor, outlineWidth, outlineStyle }) => [outlineWidth, outlineStyle, outlineColor].join(' '))(getComputedStyle(document.activeElement))");
			await browser.key("ArrowDown");
			expect(await run("document.activeElement.matches('.tree > .row:not(.on)')")).toBe(true);
			expect(await frame()).toBe(`2px solid ${color}`);
			// What stands at its end leaves the frame free: 2 pixels inside of the row.
			expect(await run("(({ top, bottom }, inner) => [inner.top - top >= 2, bottom - inner.bottom >= 2])(document.activeElement.getBoundingClientRect(), document.activeElement.querySelector('.acts').getBoundingClientRect())")).toEqual([true, true]);
			await browser.key("ArrowUp");
			expect(await run("document.activeElement.matches('.tree > .row.on')")).toBe(true);
			expect(await frame()).toBe(`2px solid ${color}`);
			await browser.key("Tab");
			expect(await frame()).toContain(color);
		}
	});

	inPage("in VS Code the side bar opens tabs and marks the one in front", async () => {
		await openAt({ page: "sessions" }, (program) => void (program.begins.where = "vscode"));
		expect(await run("document.body.dataset.place")).toBe("side");
		expect(await run("document.querySelectorAll('.row.on').length")).toBe(0);
		made.tell({ type: "front", place: { page: "chat", session: "winter" } });
		await browser.rest();
		expect(await run("document.querySelector('.row.on .title').textContent")).toBe("Longer loans in winter");
		await run(`${row("Loans end a day late")}.click()`);
		await browser.rest();
		expect(lastCall(made, "shell.openPlace")).toEqual([{ page: "chat", session: "late" }]);
		await browser.click("[aria-label='Vault']");
		expect(lastCall(made, "shell.openPlace")).toEqual([{ page: "vault" }]);
	});

	inPage("the use of models: a table of the same numbers as the bars, and as far back as was chosen", async () => {
		await openAt({ page: "stats", session: null });
		expect(await run("document.querySelectorAll('.plot > div').length")).toBe(30);
		expect(await run("document.querySelectorAll('tbody tr').length")).toBe(2);
		await press("7 days");
		await browser.rest();
		expect(await run("document.querySelectorAll('.plot > div').length")).toBe(7);
		// By the page's clock: the tests' own has no time zone.
		expect(lastCall(made, "backend.totals")).toEqual([await run("new Date(new Date().getFullYear(), new Date().getMonth(), new Date().getDate() - 6).getTime()")]);
		await openAt({ page: "stats", session: "late" });
		expect(await run("[document.querySelectorAll('.plot > div').length, document.querySelectorAll('tbody tr').length]")).toEqual([24, 24]);
	});

	const entry = (label: string) => `[...document.querySelectorAll("[aria-label=Secrets] .row")].find((each) => each.querySelector(".title").textContent === ${JSON.stringify(label)})`;
	const inVault = (label: string) => `document.getElementById([...document.querySelectorAll("dialog label")].find((each) => each.textContent === "${label}").htmlFor)`;
	const fillIn = async (fields: Record<string, string>) => {
		for (const [label, value] of Object.entries(fields)) {
			await run(`${inVault(label)}.focus(), ${inVault(label)}.select()`);
			await browser.type(value);
		}
	};
	const named = () => run<string[]>("[...document.querySelectorAll('[aria-label=Secrets] .row .title')].map((each) => each.textContent)");

	inPage("the vault: a row for each entry with what stands open, found by its words and by its kind", async () => {
		await openAt({ page: "vault" });
		expect((await named()).length).toBe(11);
		expect(await run(`${entry("Harbour admin")}.querySelector(".detail").textContent`)).toBe("harbour.example, mira@example.org, asks each time");
		expect(await run(`${entry("The library's card")}.querySelector(".detail").textContent`)).toBe("•••• 4242, Mira Holm, until 08/29, allowed on shop.example, asks each time");
		expect(await run(`${entry("The library's card")}.querySelector(".lead svg").ariaLabel`)).toBe("Card");
		await press("Sign-ins");
		expect((await named()).length).toBe(3);
		await run("document.querySelector('[aria-label=\"Search in the vault\"]').focus()");
		await browser.type("SHOP co-");
		expect(await named()).toEqual(["Seed co-op"]);
		await press("Notes");
		expect([await named(), await run("document.body.textContent.includes('Nothing found.')")]).toEqual([[], true]);
		await press("All");
		expect(await named()).toEqual(["Seed co-op"]);
		// To look at the list asks for no value.
		expect(made.calls.some(([call]) => call === "vault.reveal")).toBe(false);
	});

	inPage("an entry of the vault is dots until its eye is pressed, and is removed only after a question", async () => {
		await openAt({ page: "vault" });
		const shown = () => run<string[]>("[...document.querySelectorAll('dialog code')].map((each) => each.textContent)");
		await run(`${entry("The library's card")}.querySelector("button").click()`);
		await browser.until("document.querySelector('dialog code')");
		expect(await shown()).toEqual(["••••••••", "Mira Holm", "08/29", "••••••••"]);
		expect(made.calls.some(([call]) => call === "vault.reveal")).toBe(false);
		await browser.click("dialog [aria-label='Show: Number']");
		await browser.rest();
		expect([lastCall(made, "vault.reveal"), await shown()]).toEqual([["library/card", "number"], ["4000001234564242", "Mira Holm", "08/29", "••••••••"]]);
		await browser.click("dialog [aria-label='Hide: Number']");
		await browser.rest();
		expect((await shown())[0]).toBe("••••••••");
		await browser.key("Escape");
		await run(`${entry("An old key")}.querySelector("[aria-label='Remove it']").click()`);
		await browser.until("document.querySelector('dialog')");
		expect(lastCall(made, "vault.remove")).toBeUndefined();
		await press("Remove", "document.querySelector('dialog')");
		await browser.rest();
		expect([lastCall(made, "vault.remove"), (await named()).length]).toEqual([["broken/key"], 10]);
	});

	inPage("a new entry has the fields of its kind, a site is a whole origin, and what is wrong is said", async () => {
		const begin = async (kind: string) => {
			await press("New");
			await browser.until("document.querySelector('dialog')");
			await press(kind, "document.querySelector('dialog')");
			await browser.rest();
			expect(await run("document.querySelector('dialog .button.go').disabled")).toBe(true);
		};
		const save = async () => {
			await press("Save", "document.querySelector('dialog')");
			await browser.rest();
		};
		await openAt({ page: "vault" });
		await begin("Sign-in");
		await fillIn({ Name: "Seed shop", Site: "not a site", User: "mira", Password: " made up " });
		await save();
		expect([lastCall(made, "vault.add"), await run("document.querySelector('dialog .field-wrong').textContent")]).toEqual([undefined, "An address of a site, such as shop.example."]);
		await fillIn({ Site: "seeds.example/login?a=b" });
		expect(await run("document.querySelector('dialog').textContent")).toContain("For https://seeds.example alone");
		await save();
		// A password keeps its spaces.
		expect(lastCall(made, "vault.add")).toEqual([{ label: "Seed shop", kind: "login", fields: { site: "https://seeds.example", user: "mira", password: " made up " } }]);
		await begin("Card");
		await fillIn({ Name: "Mine", Number: "4000 0012", "Valid until": "13/29" });
		await save();
		expect(await run("document.querySelectorAll('dialog .field-wrong').length")).toBe(2);
		await fillIn({ Number: "4000 0012 3456 4242", "Valid until": "12/29" });
		await save();
		expect(lastCall(made, "vault.add")).toEqual([{ label: "Mine", kind: "card", fields: { number: "4000001234564242", until: "12/29" } }]);
		await begin("Key");
		await fillIn({ Name: "Shop", Value: "made-up", "Name for connectors and files": "shop/key" });
		await save();
		expect(lastCall(made, "vault.add")).toEqual([{ name: "shop/key", label: "Shop", kind: "key", fields: { value: "made-up" } }]);
		await begin("Note");
		await fillIn({ Name: "Gate", Text: "Left of the door" });
		await save();
		expect([lastCall(made, "vault.add"), (await named()).length]).toEqual([[{ label: "Gate", kind: "note", fields: { text: "Left of the door" } }], 15]);
	});

	inPage("a change sends only what is another, and a hidden field that is left empty stays", async () => {
		await openAt({ page: "vault" });
		const change = async (label: string) => {
			await run(`${entry(label)}.querySelector("[aria-label='Change it']").click()`);
			await browser.until("document.querySelector('dialog')");
		};
		const save = async () => {
			await press("Save", "document.querySelector('dialog')");
			await browser.rest();
		};
		await change("Harbour admin");
		expect(await run(`[${inVault("Site")}.value, ${inVault("Password")}.value, ${inVault("Password")}.placeholder]`)).toEqual(["https://harbour.example", "", "Stays as it is"]);
		await fillIn({ User: "ana" });
		await save();
		expect(lastCall(made, "vault.change")).toEqual(["harbour/admin", { label: "Harbour admin", fields: { user: "ana" } }]);
		await change("Harbour admin");
		await fillIn({ Password: "another" });
		await run(`${inVault("User")}.focus(), ${inVault("User")}.select()`);
		await browser.key("Backspace");
		await save();
		expect(lastCall(made, "vault.change")).toEqual(["harbour/admin", { label: "Harbour admin", fields: { user: "", password: "another" } }]);
		// A note can only be gone on with when its words are there: that is a look at them, too.
		await change("The alarm in the shed");
		expect([lastCall(made, "vault.reveal"), await run(`${inVault("Text")}.value`)]).toEqual([["shed/alarm", "text"], "Left of the door,\nthe small key."]);
	});

	inPage("with the real vault: each kind is kept, seen, changed and removed, and its log says so", async () => {
		const data = join(tempFolder(), ".arbor"), folder = tempFolder();
		mkdirSync(join(data, "connect"), { recursive: true });
		// The system's place for keys is not for tests.
		writeFileSync(join(data, "connect", "vault-key.json"), JSON.stringify({ in: "file", key: Buffer.alloc(32, 7).toString("base64") }));
		writeFileSync(join(data, "connect", "mcp.json"), '{"mcpServers":{}}');
		const arbor = await openArbor({ data, files: (part) => join(import.meta.dirname, "..", part, "files"), openLink: async () => {} }, { models: () => madeUpModels([]), openConnect, openTools, openExtras, openEngine });
		const web = await startWeb(arbor, { version: "5.0.0", folder, port: 0, files: pageFolder(), browser: null });
		const save = async () => {
			await press("Save", "document.querySelector('dialog')");
			await browser.until("!document.querySelector('dialog') || document.querySelector('.notice')");
			expect(await run("document.querySelector('.notice')?.textContent ?? null")).toBeNull();
		};
		const add = async (kind: string, fields: Record<string, string>) => {
			await press("New");
			await browser.until("document.querySelector('dialog')");
			await press(kind, "document.querySelector('dialog')");
			await browser.rest();
			await fillIn(fields);
			await save();
			await browser.until(entry(fields.Name));
		};
		const detail = (label: string) => run<string>(`${entry(label)}.textContent`);
		try {
			await browser.open(web.address, "document.querySelector('[aria-label=Vault]')");
			await run("document.querySelector('[aria-label=Vault]').click()");
			await browser.until("document.body.textContent.includes('None yet.')");
			await add("Sign-in", { Name: "Seed shop", Site: "seeds.example/login", User: "mira", Password: " made up " });
			await add("Card", { Name: "Mine", Number: "4000 0012 3456 4242", Holder: "Mira Holm", "Valid until": "12/29" });
			await add("Key", { Name: "Shop", Value: "made-up-key", "Name for connectors and files": "shop/key" });
			await add("Note", { Name: "Gate", Text: "Left of the door" });
			expect(await named()).toEqual(["Gate", "Mine", "Seed shop", "Shop"]);
			expect(await detail("Seed shop")).toContain("seeds.example, mira");
			expect(await detail("Mine")).toContain("•••• 4242");
			// Only the user is another: the password stays as it was.
			await run(`${entry("Seed shop")}.querySelector("[aria-label='Change it']").click()`);
			await browser.until("document.querySelector('dialog')");
			await fillIn({ User: "ana" });
			await save();
			await browser.until(`${entry("Seed shop")}.textContent.includes("ana")`);
			await run(`${entry("Seed shop")}.querySelector("button").click()`);
			await browser.until("document.querySelector('dialog code')");
			await browser.click("dialog [aria-label='Show: Password']");
			await browser.until("[...document.querySelectorAll('dialog code')].at(-1).textContent === ' made up '");
			await browser.key("Escape");
			await run(`${entry("Shop")}.querySelector("[aria-label='Remove it']").click()`);
			await browser.until("document.querySelector('dialog')");
			await press("Remove", "document.querySelector('dialog')");
			await browser.until(`!${entry("Shop")}`);
			const log = "document.querySelector('[aria-label=\"Its log\"]').textContent";
			await browser.until(`${log}.includes("removed shop/key")`);
			expect(await run(log)).toMatch(/removed shop\/key[^]*looked at seed-shop[^]*changed seed-shop[^]*added gate/);
		} finally {
			await browser.open("about:blank", "true");
			await web.close().catch(() => {});
			await arbor.close();
		}
	}, 60_000);

	describe("the spelling in the message box", () => {
		const BOX = ".composer textarea";
		const wavy = () => run<string[]>("[...document.querySelectorAll('.composer .wavy u')].map((each) => each.textContent)");
		const value = () => run<string>(`document.querySelector("${BOX}").value`);
		const wrong = new Set(["Plese", "biger", "tset", "مدرصة"]);
		/** Asks a made-up checker, and has a clipboard of its own. */
		const openIt = async (set?: (program: MadeUpLibrary) => void) => {
			await open("done", (program) => {
				program.shell.misspelled = async (words) => (program.calls.push(["asked", words]), words.filter((word) => wrong.has(word)));
				program.shell.meant = async (word) => (word === "biger" ? ["bigger", "binger"] : []);
				program.shell.spellsRight = async (...given) => void program.calls.push(["right", ...given]);
				set?.(program);
			});
			await run("Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { readText: async () => 'from the clipboard' } })");
			await run(`document.querySelector("${BOX}").focus()`);
		};
		const asked = () => made.calls.filter(([call]) => call === "asked").map(([, words]) => words);

		inPage("a line under what is wrong, but not while it is typed, and only new words are asked about", async () => {
			await openIt();
			await browser.type("Plese make it biger");
			await browser.until("document.querySelector('.wavy u')");
			expect(await wavy()).toEqual(["Plese"]);
			await browser.type(" and");
			await browser.until("document.querySelectorAll('.wavy u').length === 2");
			expect([await wavy(), asked()]).toEqual([["Plese", "biger"], [["Plese", "make", "it"], ["biger"]]]);
			// The caret goes elsewhere: what was typed last is finished. In a word that is right it changes nothing.
			await browser.key("Home");
			await browser.rest();
			await new Promise((done) => setTimeout(done, 400));
			expect([await wavy(), asked().at(-1)]).toEqual([["Plese", "biger"], ["and"]]);
		});

		inPage("the lines stand under the words, also where the text is long, scrolls, and goes from right to left", async () => {
			await openIt();
			await browser.type(`${"A line of words that goes on until it has to be broken somewhere near its end. ".repeat(12)}\nاكتب إلى مدرصة صغيرة\n${"Plese ".repeat(60)}\n\n`);
			await browser.until("document.querySelectorAll('.wavy u').length === 61");
			const same = () => run<unknown[]>(`(() => { const box = document.querySelector("${BOX}"), under = document.querySelector(".composer .wavy");
				const look = ["fontFamily", "fontSize", "lineHeight", "letterSpacing", "paddingTop", "whiteSpaceCollapse", "overflowWrap", "wordBreak", "direction", "unicodeBidi", "tabSize"];
				const [one, two] = [box, under].map((each) => look.map((name) => getComputedStyle(each)[name]).join());
				return [one === two || one + " | " + two, box.scrollHeight - under.scrollHeight, box.clientWidth - under.clientWidth, box.scrollTop - under.scrollTop, box.scrollTop > 0]; })()`);
			expect(await same()).toEqual([true, 0, 0, 0, true]);
			await run(`document.querySelector("${BOX}").scrollTop = 30`);
			await browser.frame();
			expect(await same()).toEqual([true, 0, 0, 0, true]);
		});

		inPage("a right click has what is meant, beside Cut, Copy and Paste; elsewhere the window's own menu comes", async () => {
			await openIt();
			await browser.type("make it biger now ");
			await browser.until("document.querySelector('.wavy u')");
			await run("window.theirs = 0, addEventListener('contextmenu', (event) => void (window.theirs += event.defaultPrevented ? 0 : 1))");
			const items = () => run<string[]>("[...document.querySelectorAll('[role=menu] .item')].map((each) => (each.querySelector('bdi') ?? each.querySelector('.cut')).textContent)");
			const pick = async (name: string) => {
				await browser.click(".composer .wavy u", "right");
				await browser.until("document.querySelector('[role=menu]')");
				await run(`[...document.querySelectorAll("[role=menu] .item")].find((each) => each.textContent.startsWith("${name}")).click()`);
				await browser.rest();
			};
			await browser.click(".composer .wavy u", "right");
			await browser.until("document.querySelector('[role=menu]')");
			expect([await items(), await run("window.theirs")]).toEqual([["bigger", "binger", "Add to the dictionary", "Ignore", "Cut", "Copy", "Paste"], 0]);
			await browser.key("Escape");
			await pick("bigger");
			expect([await value(), await wavy()]).toEqual(["make it bigger now ", []]);
			await browser.key("Ctrl+z");
			await browser.until("document.querySelector('.wavy u')");
			expect(await value()).toBe("make it biger now ");
			await pick("Paste");
			expect(await value()).toBe("make it from the clipboard now ");
			// The caret in the box, on a word that is right.
			await browser.click(BOX, "right");
			await browser.rest();
			expect([await run("document.querySelector('[role=menu]')"), await run("window.theirs")]).toEqual([null, 1]);
		});

		inPage("a word can be right, for a while or for good, and the switch ends it all", async () => {
			await openIt();
			await browser.type("tset it, Plese ");
			await browser.until("document.querySelectorAll('.wavy u').length === 2");
			for (const name of ["Ignore", "Add to"]) {
				await browser.click(".composer .wavy u", "right");
				await browser.until("document.querySelector('[role=menu]')");
				expect(await run("document.querySelector('[role=menu] .item').textContent")).toBe("Nothing like it is known");
				await run(`[...document.querySelectorAll("[role=menu] .item")].find((each) => each.textContent.startsWith("${name}")).click()`);
				await browser.rest();
			}
			expect([await wavy(), made.calls.filter(([call]) => call === "right")]).toEqual([[], [["right", "tset", false], ["right", "Plese", true]]]);

			await openIt((program) => void (program.values["look.spelling"] = false));
			await browser.type("biger and biger ");
			await new Promise((done) => setTimeout(done, 400));
			expect([await wavy(), asked()]).toEqual([[], []]);
			made.values["look.spelling"] = true;
			made.tell({ type: "changed", what: "settings" });
			await browser.until("document.querySelectorAll('.wavy u').length === 2");
		});

		inPage("where nobody can say, it isn't asked again; what failed is", async () => {
			let answers = 0;
			await openIt((program) => void (program.shell.misspelled = async () => (answers++, null)));
			await browser.type("biger one ");
			await browser.rest();
			await new Promise((done) => setTimeout(done, 400));
			await browser.type("biger two ");
			await new Promise((done) => setTimeout(done, 400));
			expect([answers, await wavy()]).toEqual([1, []]);
			await openIt((program) => void (program.shell.misspelled = async () => {
				if (++answers === 2) throw new Error("It doesn't answer.");
				return ["biger"];
			}));
			await browser.type("biger one ");
			await new Promise((done) => setTimeout(done, 400));
			expect([await wavy(), await run("document.querySelector('.notice')")]).toEqual([[], null]);
			await browser.type("two ");
			await browser.until("document.querySelector('.wavy u')");
		});
	});

	inPage("a secret that is shown goes after a while and with the page, and out of the clipboard too", async () => {
		const shown = () => run<string | null>("document.querySelector('dialog code')?.textContent ?? null");
		const show = async (mayLook: string) => {
			await openAt({ page: "vault" });
			// A thousand times faster, and a clipboard of its own.
			await run(`{
				const later = window.setTimeout;
				window.setTimeout = (what, ms = 0) => later(what, ms >= 10_000 ? ms / 50 : ms);
				window.board = "before";
				Object.defineProperty(navigator, "clipboard", { value: { writeText: async (text) => void (window.board = text), readText: async () => window.board } });
				Object.defineProperty(navigator, "permissions", { value: { query: async () => ({ state: "${mayLook}" }) } });
				document.hasFocus = () => true;
			}`);
			await run(`${entry("Weather")}.querySelector("button").click()`);
			await browser.until("document.querySelector('dialog code')");
			await browser.click("dialog [aria-label='Show: Value']");
			await browser.until("document.querySelector('dialog code').textContent === 'made-up-secret'");
		};
		await show("granted");
		await browser.click("dialog [aria-label='Copy: Value']");
		await browser.until("document.querySelector('dialog [role=status]')");
		expect(await run("board")).toBe("made-up-secret");
		expect(await run("document.querySelector('dialog [role=status]').textContent")).toContain("taken out of the clipboard after a minute");
		await browser.until("document.querySelector('dialog code').textContent !== 'made-up-secret'");
		await browser.until("board === ''");
		// Something else was copied since: that stays.
		await show("granted");
		await browser.click("dialog [aria-label='Copy: Value']");
		await browser.until("document.querySelector('dialog [role=status]')");
		await run("board = 'mine'");
		await wait(1500);
		expect(await run("board")).toBe("mine");
		await show("prompt");
		await browser.click("dialog [aria-label='Copy: Value']");
		await browser.until("document.querySelector('dialog [role=status]')?.textContent.includes('It stays in the clipboard')");
		await run("{ Object.defineProperty(document, 'hidden', { value: true }); document.dispatchEvent(new Event('visibilitychange', { bubbles: true })); }");
		await browser.frame();
		expect(await shown()).toBe("••••••••");
	});

	inPage("the session memory: found by words, page after page, and forgotten", async () => {
		await openAt({ page: "memory" });
		expect(await run("document.querySelectorAll('.memo').length")).toBe(40);
		await press("More");
		await browser.rest();
		expect(await run("document.querySelectorAll('.memo').length")).toBe(80);
		await run("document.querySelector('.sheet input').focus()");
		await browser.type("letters");
		await browser.until("document.querySelector('mark')?.textContent === 'letters'");
		await browser.rest();
		await press("Show all of it");
		await browser.rest();
		expect(await run("document.querySelector('.memo p').textContent")).toContain("And here is the rest of it.");
		await browser.click(".memo .icon-button");
		await browser.until("document.querySelector('[role=menu]')");
		await press("Forget this session");
		await browser.until("document.querySelector('dialog')");
		await press("Forget", "document.querySelector('dialog')");
		await browser.rest();
		expect(lastCall(made, "memory.forget")).toEqual(["slow"]);
	});

	inPage("the old memory comes over at the user's word, and says how much is left", async () => {
		const line = () => run<string | null>("document.querySelector('.sheet .title-line p')?.textContent ?? null");
		const offers = () => run<boolean>("[...document.querySelectorAll('.sheet button')].some((each) => each.textContent === 'Bring them over')");
		await openAt({ page: "memory" });
		expect([await line(), await offers()]).toEqual([null, false]);

		let old: { sessions: number; entries: number; taking: boolean } | null = { sessions: 3, entries: 1200, taking: false };
		let [asked, taken] = [0, 0];
		let end = { well: () => {}, badly: (_why: Error) => {} };
		await openAt({ page: "memory" }, (program) => (program.memory = {
			...program.memory, old: async () => (asked++, old && { ...old }), search: async () => ({ found: [], next: null }),
			takeOld: () => (taken++, old && (old.taking = true), new Promise<void>((well, badly) => (end = { well, badly }))),
		}));
		expect([await line(), taken]).toEqual(["The old memory also has 1,200 entries of 3 deleted sessions", 0]);
		await press("Bring them over");
		await browser.until("document.querySelector('.sheet .title-line p').textContent === 'Bringing the old memory over: 1,200 entries to go'");
		expect([await offers(), taken]).toEqual([false, 1]);

		// What fails is said, and it can be tried again.
		old = { sessions: 3, entries: 1200, taking: false };
		end.badly(new Error("The old memory can't be read."));
		await browser.until("document.body.textContent.includes(\"The old memory can't be read.\")");
		await browser.until("document.querySelector('.sheet .title-line p').textContent.includes('of 3 deleted')");
		await press("Bring them over");
		await browser.until("document.querySelector('.sheet .title-line p').textContent.startsWith('Bringing')");

		// It tells of changes many times a second, and is asked about once.
		const before = asked;
		for (let left = 30; left > 0; left--) {
			old = { sessions: 1, entries: left, taking: true };
			made.tell({ type: "changed", what: "memory" });
			await new Promise((done) => setTimeout(done, 50));
		}
		await browser.until("document.querySelector('.sheet .title-line p').textContent.endsWith(': 1 entry to go')");
		expect(asked - before <= 3 || asked - before).toBe(true);

		// At the end the line goes, and what found nothing looks again.
		made.memory.search = async () => ({ found: [{ id: 1, session: "gone", title: "(no name)", at: Date.now(), kind: "user", text: "An old word", cut: false }], next: null });
		old = null;
		made.tell({ type: "changed", what: "memory" });
		end.well();
		await browser.until("document.querySelector('.memo')");
		expect([await line(), taken]).toEqual([null, 2]);
	});

	inPage("the vault says where its key lies open, as long as it does", async () => {
		await openAt({ page: "vault" });
		expect(await run("document.querySelector('.careful')")).toBeNull();
		await openAt({ page: "vault" }, (program) => (program.vault = { ...program.vault, openKey: async () => "/made-up/key" }));
		expect(await run("document.querySelector('.careful').textContent")).toContain("lies open in /made-up/key.");
	});

	const schedule = (name: string) => `[...document.querySelectorAll(".schedule")].find((each) => each.ariaLabel === ${JSON.stringify(name)})`;
	const inForm = (label: string) => `document.getElementById([...document.querySelectorAll("dialog label")].find((each) => each.textContent === "${label}").htmlFor)`;
	/** Chooses in the list that opens. */
	const choose = async (at: string, words: string) => {
		await run(`${at}.focus()`);
		await browser.key("ArrowDown");
		await browser.until("document.querySelector('[role=listbox]')");
		await run(`[...document.querySelectorAll("[role=option]")].find((each) => each.textContent.startsWith(${JSON.stringify(words)})).click()`);
		await browser.rest();
	};
	const status = "document.querySelector('dialog [role=status]').textContent";

	inPage("a schedule that Arbor didn't write is shown whole, and begins only by the user's press", async () => {
		await openAt({ page: "schedules" }, strangeSchedule);
		const text = await run<string>(`${schedule("Tidy up")}.textContent`);
		for (const part of ["wasn't written by Arbor", "tools/more.mjs\\u{200b}.", "/made-up/notes.txt", "Every 10 minutes", "Seed library, /made-up/seed-library", "workshop/", "Doesn't think", "Act"]) expect(text).toContain(part);
		// All of it is there without scrolling in a box, and nothing else than these two can be pressed.
		expect(await run(`(({ scrollHeight, clientHeight, scrollWidth, clientWidth }) => [scrollHeight - clientHeight, scrollWidth - clientWidth])(${schedule("Tidy up")}.querySelector(".output"))`)).toEqual([0, 0]);
		expect(await run(`[...${schedule("Tidy up")}.querySelectorAll("button")].map((each) => each.textContent)`)).toEqual(["Allow", "Remove"]);
		await press("Allow", schedule("Tidy up"));
		await browser.rest();
		// As it was shown, sign for sign, and with nothing of what only the list has.
		expect(lastCall(made, "schedules.save")).toEqual([{
			id: "tidy", name: "Tidy up", on: true, when: "*/10 * * * *", project: "seeds", model: made.list.find(({ id }) => id === "done")!.model, thinking: "off",
			message: { text: `Tidy up the folder.${"\n".repeat(16)}Then run tools/more.mjs\u200B.`, files: ["/made-up/notes.txt"] },
		}]);
		expect(await run(`${schedule("Tidy up")}.querySelector("[role=switch]").ariaChecked`)).toBe("true");

		await openAt({ page: "schedules" }, strangeSchedule);
		await press("Remove", schedule("Tidy up"));
		await browser.until("document.querySelector('dialog')");
		expect(lastCall(made, "schedules.remove")).toBeUndefined();
		await press("Delete", "document.querySelector('dialog')");
		await browser.rest();
		expect(lastCall(made, "schedules.remove")).toEqual(["tidy"]);
	});

	inPage("a timer that Arbor didn't write says over the message box that it waits, and is shown whole", async () => {
		await open("spring", strangeTimer);
		const line = ".beside button[aria-expanded]";
		expect(await run(`document.querySelector("${line}").textContent`)).toContain("1 timer waits for your yes, 1 sub session, 2 jobs");
		expect(await run(`document.querySelector("${line} .mark").getAttribute("aria-label")`)).toBe("Waits for you");
		await browser.click(line);
		await browser.rest();
		const text = await run<string>("document.querySelector('.strange').textContent");
		for (const part of ["wasn't written by Arbor", "every 60 seconds", "&& node tools/more.mjs", "Go\\u{202e}no"]) expect(text).toContain(part);
		expect(await run("(({ scrollHeight, clientHeight, scrollWidth, clientWidth }) => [scrollHeight - clientHeight, scrollWidth - clientWidth])(document.querySelector('.strange .output'))")).toEqual([0, 0]);
		const { waits } = made.list.find(({ id }) => id === "spring")!.jobs.find(({ id }) => id === "strange")!;
		await press("Allow", "document.querySelector('.strange')");
		await browser.rest();
		// The yes is for the text as it came, not for the one with the numbers.
		expect(lastCall(made, "backend.allowJob")).toEqual(["spring", "strange", waits!.whole]);
		expect(await run("document.querySelector('.strange')")).toBeNull();
		expect(await run(`document.querySelector("${line}").textContent`)).toContain("1 sub session, 3 jobs");

		await open("spring", strangeTimer);
		await browser.click(line);
		await browser.rest();
		await press("Remove", "document.querySelector('.strange')");
		await browser.rest();
		expect(lastCall(made, "backend.stopJob")).toEqual(["spring", "strange"]);
	});

	inPage("the schedules: when, what came of the last time and the way there; a switch, a start, and gone only after a question", async () => {
		await openAt({ page: "schedules" }, inBrowser);
		const text = (name: string) => run<string>(`${schedule(name)}.textContent`);
		expect(await run("document.querySelector('.sheet').textContent")).toContain("They only go off while Arbor runs");
		expect(await text("Read the old catalogue")).toMatch(/Every 6 hours, next (today|tomorrow) at .*Didn't begin 1 h ago: There is no folder/);
		expect(await text("Speed of the search")).toMatch(/Passed over \d+ min ago, as Longer loans in winter wasn't done/);
		expect(await text("Spring letter")).not.toContain("next");
		await run(`${schedule("Spring letter")}.querySelector("[role=switch]").click()`);
		await browser.rest();
		const saved = lastCall(made, "schedules.save")?.[0] as Record<string, unknown>;
		expect(saved).toMatchObject({ id: "spring", on: true, project: "seeds" });
		expect(["words", "next", "last"].filter((each) => each in saved)).toEqual([]);
		expect(await run(`${schedule("Spring letter")}.querySelector("[role=switch]").ariaChecked`)).toBe("true");
		// Pressed twice it begins once.
		await run(`(${schedule("Spring letter")}.querySelector("[aria-label='Run it now']").click(), ${schedule("Spring letter")}.querySelector("[aria-label='Run it now']").click())`);
		await browser.rest();
		expect(made.calls.filter(([call]) => call === "schedules.run")).toEqual([["schedules.run", "spring"]]);
		expect(await run(`${schedule("Spring letter")}.querySelector(".mark").getAttribute("aria-label")`)).toBe("Working");
		await run(`${schedule("Spring letter")}.querySelector(".link").click()`);
		await browser.until("document.querySelector('.mine .from')");
		expect(await run("document.querySelector('.mine .from').textContent")).toBe("From the schedule Spring letter");
		await browser.click(".mine .from .link");
		await browser.until("document.querySelector('.schedule')");
		await run(`${schedule("Spring letter")}.querySelector("[aria-label='Delete it']").click()`);
		await browser.until("document.querySelector('dialog')");
		expect(lastCall(made, "schedules.remove")).toBeUndefined();
		await press("Delete", "document.querySelector('dialog')");
		await browser.rest();
		expect(lastCall(made, "schedules.remove")).toEqual(["spring"]);
		expect(await run("document.querySelectorAll('.schedule').length")).toBe(3);
	});

	inPage("a schedule is made by the keyboard: plain times, days, or five fields that say what is wrong with them", async () => {
		await openAt({ page: "schedules" }, (program) => (program.schedules = { ...program.schedules, list: async () => [] }));
		await press("New schedule");
		await browser.until("document.querySelector('dialog')");
		const go = "document.querySelector('dialog .button.go')";
		expect(await run(`${go}.disabled`)).toBe(true);
		await run(`${inForm("Name")}.focus()`);
		await browser.type("Tests");
		await browser.key("Tab");
		await browser.type("Run all tests");
		await browser.until(`${status}.includes("Next")`);
		await choose(inForm("When"), "On days");
		await run(`document.querySelector("dialog [type=time]").focus()`);
		// One part of it empty is no time yet, and leaves the other parts alone.
		for (const key of ["Backspace", "0", "7", "3", "0", "a"]) await browser.key(key);
		for (const day of ["Wed", "Thu", "Fri"]) await run(`[...document.querySelectorAll(".days label")].find((each) => each.textContent === "${day}").click()`);
		await browser.until(`${status}.includes('By "30 7 * * 1,2"')`);
		await choose(inForm("When"), "By the");
		const fields = "document.querySelector('dialog input.mono')";
		// What was chosen stands there, to go on with.
		expect(await run(`${fields}.value`)).toBe("30 7 * * 1,2");
		await run(`${fields}.select()`);
		await browser.type("0 8 *");
		await browser.until("document.querySelector('dialog .field-wrong')?.textContent.startsWith('Five fields')");
		expect(await run(`[${fields}.ariaInvalid, ${go}.disabled]`)).toEqual(["true", true]);
		await browser.type(" * 1-5");
		await browser.until(`${status}.startsWith("Monday to Friday at 08:00")`);
		expect(await run(`${status}.match(/ at \\d\\d:\\d\\d/g).length`)).toBe(4);
		made.fails["schedules.save"] = "This name is taken.";
		await run(`${go}.click()`);
		await browser.until("document.querySelector('dialog [role=alert]')?.textContent === 'This name is taken.'");
		await run(`${go}.click()`);
		await browser.until("!document.querySelector('dialog')");
		expect(lastCall(made, "schedules.save")?.[0]).toMatchObject({ id: "", name: "Tests", on: true, when: "0 8 * * 1-5", project: "seeds", message: { text: "Run all tests", files: [] } });
	});

	inPage("a schedule is changed: another folder and model, once at a time; what isn't shown of it stays, and what was typed is kept", async () => {
		await openAt({ page: "schedules" }, (program) => (program.shell = { ...program.shell, pickFolder: async () => "/made-up/other" }));
		const change = async (name: string) => {
			await run(`${schedule(name)}.querySelector("[aria-label='Change it']").click()`);
			await browser.until(`document.querySelector('dialog [role=status]')?.textContent`);
		};
		await change("Speed of the search");
		expect(await run("document.querySelector('dialog [role=radio][aria-checked=true]').textContent")).toBe("Plan");
		await choose(inForm("Project or folder"), "Another");
		await choose(inForm("When"), "Once");
		await run(`${inForm("Name")}.select()`);
		await browser.type("Speed");
		await wait(600);
		made.begins.kept = JSON.parse(JSON.stringify(made.begins.kept));
		await loadAgain();
		await change("Speed of the search");
		expect(await run(`${inForm("Name")}.value`)).toBe("Speed");
		await press("Save", "document.querySelector('dialog')");
		await browser.until("!document.querySelector('dialog')");
		// In the browser's own hours: the tests have others.
		const eight = await run("(() => { const now = new Date(); return new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1, 8).getTime(); })()");
		expect(lastCall(made, "schedules.save")?.[0]).toMatchObject({
			id: "bench", name: "Speed", folder: "/made-up/other", mode: "plan", model: { provider: "workshop", model: "birch-coder-30b" },
			when: eight,
		});
		expect("project" in (lastCall(made, "schedules.save")?.[0] as object)).toBe(false);
	});

	inPage("a session is saved as a file: a browser downloads it, and a failure is said", async () => {
		await openAt({ page: "chat", session: "done" }, inBrowser);
		await run("HTMLAnchorElement.prototype.click = function () { window.downloaded = [this.href.slice(0, 18), this.hasAttribute('download')]; }");
		const save = async (as?: string) => {
			await browser.click("[aria-label='This session']");
			await browser.until("document.querySelector('[role=menu]')");
			await run("[...document.querySelectorAll('[role=menuitem]')].find((each) => each.textContent === 'Save as a file…').click()");
			await browser.until("document.querySelector('dialog')");
			expect(await run("document.querySelector('dialog p').textContent")).toContain("Secrets that stand in the chat aren't looked for.");
			if (as) await run(`[...document.querySelectorAll("dialog [role=radio]")].find((each) => each.textContent === "${as}").click()`);
			await browser.click("dialog .foot button:last-child");
			await browser.until("!document.querySelector('dialog')");
			await browser.rest();
		};
		await save();
		expect(lastCall(made, "shell.saveChat")).toEqual(["done", "markdown"]);
		expect(await run("window.downloaded")).toEqual(["data:text/markdown", true]);
		for (const [name, as] of [["HTML", "html"], ["Text", "text"]]) {
			await save(name);
			expect(lastCall(made, "shell.saveChat")).toEqual(["done", as]);
		}
		await run("window.downloaded = null");
		made.fails["shell.saveChat"] = "The disk is full.";
		await save();
		expect(await run("[window.downloaded, document.querySelector('.notice.bad').textContent]")).toEqual([null, "The disk is full."]);
	});

	inPage("the system prompt: changed line by line, and back to Arbor's own only after a question", async () => {
		await openAt({ page: "settings", at: "rules.prompt" });
		const field = control("System prompt");
		const back = `${field}.closest(".value").querySelector("[aria-label^='Back to']")`;
		expect(await run(`[${field}.value.split("\\n")[0], Boolean(${back})]`)).toEqual(["You work for the user.", false]);
		await run(`${field}.focus(); ${field}.setSelectionRange(0, 0)`);
		await browser.type("Be kind.");
		await browser.key("Enter");
		await run(`${field}.blur()`);
		await browser.rest();
		const [key, text] = values().at(-1) as [string, string];
		expect([key, text.split("\n").slice(0, 2)]).toEqual(["rules.prompt", ["Be kind.", "You work for the user."]]);
		await run(`${back}.click()`);
		await browser.until("document.querySelector('dialog')");
		await browser.key("Escape");
		await browser.until("!document.querySelector('dialog')");
		expect(values().length).toBe(1);
		await run(`${back}.click()`);
		await browser.until("document.querySelector('dialog')");
		await press("Put it back", "document.querySelector('dialog')");
		await browser.rest();
		expect(values().at(-1)).toEqual(["rules.prompt", null]);
		expect(await run(`${field}.value.split("\\n")[0]`)).toBe("You work for the user.");
	});

	inPage("a long text counts a moment after the last key, is kept until then, and nobody eats what is typed on", async () => {
		await openAt({ page: "settings", at: "rules.prompt" });
		const field = control("System prompt");
		await run(`${field}.focus(); ${field}.setSelectionRange(0, 0)`);
		await browser.type("Be kind. ");
		await browser.rest();
		expect(values()).toEqual([]);
		expect(JSON.stringify(made.begins.kept)).toContain("Be kind.");
		await wait(2300);
		expect(String(values().at(-1)?.[1])).toMatch(/^Be kind\. You work/);
		await browser.type("Be brief. ");
		// Another window changes it meanwhile.
		await made.backend.set("rules.prompt", "From elsewhere");
		await browser.rest();
		expect(await run(`${field}.value.startsWith("Be kind. Be brief. You work")`)).toBe(true);
		await loadAgain();
		expect(await run(`${field}.value.startsWith("Be kind. Be brief. You work")`)).toBe(true);
		await browser.rest();
		expect(String(values().at(-1)?.[1])).toMatch(/^Be kind\. Be brief\. You work/);
		await browser.rest();
		expect(JSON.stringify(made.begins.kept)).not.toContain("Be brief.");
	});

	inPage("a setting typed the same again after it was put back, or changed elsewhere, is saved again", async () => {
		await openAt({ page: "settings", at: "models.longestAnswer" });
		const field = control("Longest answer");
		const enter = async () => {
			await run(`${field}.focus(); ${field}.select()`);
			await browser.type("5000");
			await browser.key("Enter");
			await browser.rest();
			expect([values().at(-1), await run(`${field}.value`)]).toEqual([["models.longestAnswer", 5000], "5,000"]);
		};
		await enter();
		await run(`${field}.closest(".value").querySelector("[aria-label='Back to what it was at first']").click()`);
		await browser.rest();
		expect([values().at(-1), await run(`${field}.value`)]).toEqual([["models.longestAnswer", null], "0"]);
		await enter();
		await made.backend.set("models.longestAnswer", 7000);
		await browser.rest();
		expect(await run(`${field}.value`)).toBe("7,000");
		await enter();
	});

	inPage("a long text whose save fails after its field, or the page, was left is still there, and one hears of it", async () => {
		const at = { page: "settings", at: "rules.prompt" } as const;
		const field = control("System prompt");
		let fail = () => {};
		const late = (program: MadeUpLibrary) => {
			const { set } = program.backend;
			let fails = true;
			const failing = (key: string, value: unknown) => {
				program.calls.push(["backend.set", key, value]);
				return new Promise<void>((_, no) => (fail = () => ((fails = false), no(new Error("The disk is full.")))));
			};
			program.backend = { ...program.backend, set: (key, value) => (fails ? failing(key, value) : set(key, value)) };
		};
		const begin = async () => {
			await openAt(at, late);
			await run(`${field}.focus(); ${field}.setSelectionRange(0, 0)`);
			await browser.type("Be kind. ");
		};
		const has = () => run(`${field}.value.startsWith("Be kind. You work")`);
		// Saved by the time that went by, and the field is left before that has failed.
		await begin();
		await wait(2300);
		expect(values()).toHaveLength(1);
		await run(`${field}.blur()`);
		await wait(200); // Not until it rests: that waits for the save.
		expect(await has()).toBe(true);
		fail();
		await browser.until("document.querySelector('.notice.bad')?.textContent.includes('The disk is full.')");
		expect(await has()).toBe(true);
		expect(JSON.stringify(made.begins.kept)).toContain("Be kind.");

		// Gone from the page before it has failed: there again, and saved now, when one comes back.
		await begin();
		await press("Memory", "document.querySelector('.settings nav')");
		await wait(200);
		expect(await run(`Boolean(${field})`).catch(() => false)).toBe(false);
		fail();
		await browser.until("document.querySelector('.notice.bad')?.textContent.includes('The disk is full.')");
		expect(JSON.stringify(made.begins.kept)).toContain("Be kind.");
		await press("Rules", "document.querySelector('.settings nav')");
		await browser.rest();
		expect([await has(), String(values().at(-1)?.[1]).slice(0, 18)]).toEqual([true, "Be kind. You work "]);
		await browser.rest();
		expect(JSON.stringify(made.begins.kept)).not.toContain("Be kind.");
	});

	inPage("a form with something typed in it asks before it goes, by whichever way; one without goes", async () => {
		const asks = "[...document.querySelectorAll('dialog h2')].some((each) => each.textContent === 'Throw away what you typed?')";
		await openAt({ page: "schedules" });
		await press("New schedule");
		await browser.until("document.querySelector('dialog')");
		await browser.key("Escape");
		await browser.until("!document.querySelector('dialog')");
		await press("New schedule");
		await browser.until("document.querySelector('dialog')");
		await run(`${inForm("Name")}.focus()`);
		await browser.type("Nightly");
		// Again and again: a browser closes a window by itself when it was held back too often.
		for (let time = 0; time < 3; time++) {
			await browser.key("Escape");
			await browser.until(asks);
			await browser.key("Escape");
			await browser.until(`!${asks}`);
			expect(await run(`[${inForm("Name")}.value, ${inForm("Name")}.checkVisibility()]`)).toEqual(["Nightly", true]);
		}
		await press("CancelEsc", "document.querySelector('dialog')");
		await browser.until(asks);
		await browser.key("Escape");
		await browser.until(`!${asks}`);
		for (const type of ["mousePressed", "mouseReleased"]) await browser.send("Input.dispatchMouseEvent", { type, x: 5, y: 5, button: "left", clickCount: 1 });
		await browser.until(asks);
		await press("Throw it away");
		await browser.until("!document.querySelector('dialog')");
		await press("New schedule");
		await browser.until("document.querySelector('dialog')");
		expect(await run(`${inForm("Name")}.value`)).toBe("");

		// The same for a name, a secret and a provider.
		const typeAndLeave = async () => {
			await browser.until("document.querySelector('dialog input')");
			await run("document.querySelector('dialog input').focus()");
			await browser.type("made-up");
			await browser.key("Escape");
			await browser.until(asks);
		};
		await open("done");
		await browser.key("F2");
		await typeAndLeave();
		await openAt({ page: "vault" });
		await press("New");
		await typeAndLeave();
		await openAt({ page: "settings", at: "models" });
		await press("Add one");
		await typeAndLeave();
	});

	inPage("the five fields that were typed are there again after a look at another way", async () => {
		await openAt({ page: "schedules" });
		await press("New schedule");
		await browser.until("document.querySelector('dialog')");
		const fields = "document.querySelector('dialog input.mono')";
		await choose(inForm("When"), "By the five");
		expect(await run(`${fields}.value`)).toBe("0 8 * * *");
		await choose(inForm("When"), "Every so often");
		await choose(inForm("When"), "By the five");
		expect(await run(`${fields}.value`)).toBe("0 * * * *");
		await run(`${fields}.select()`);
		await browser.type("7 3 1 * *");
		await choose(inForm("When"), "Each day");
		await choose(inForm("When"), "By the five");
		expect(await run(`${fields}.value`)).toBe("7 3 1 * *");
	});

	/** A sync that stands where the test puts it, as the Windows app would. */
	const syncAt = (made: MadeUpLibrary, first: Partial<SyncState> = {}) => {
		let state: SyncState = { can: true, why: "", now: null, last: null, ...first };
		const put = (next: Partial<SyncState>) => (state = { ...state, ...next }, made.tell({ type: "changed", what: "vault" }));
		made.vaultSync = { state: async () => state, start: async () => put({ now: { step: "starts", number: "" }, last: null }), cancel: async () => (made.calls.push(["vaultSync.cancel"]), void (state.now && put({ now: null }))), seen: async (says) => void (state.last?.says === says && (state = { ...state, last: null })) };
		return put;
	};
	const syncSays = () => run<string>("document.querySelector('.sync > [role=status]').textContent.trim()");

	inPage("Sync says what it does until the Windows app has its yes, then what came of it, with what failed behind a press", async () => {
		let put!: ReturnType<typeof syncAt>;
		await openAt({ page: "vault" }, (program) => (put = syncAt(program)));
		const button = "[...document.querySelectorAll('.title-line .button')].find((each) => each.textContent === 'Sync')";
		expect([await syncSays(), await run("document.querySelector('.sync').getBoundingClientRect().height")]).toEqual(["", 0]);
		await run(`${button}.focus()`);
		await browser.key("Enter");
		await browser.until("document.querySelector('.sync.runs')");
		expect([await syncSays(), await run(`${button}.disabled`), await focused()]).toEqual(["The Windows app is being started. That can take some seconds.", true, "Cancel"]);
		// The number is read out once, digit by digit: nothing in that place is written again while it stands.
		await run("window.written = 0, new MutationObserver((all) => window.written += all.length).observe(document.querySelector('.sync > [role=status]'), { childList: true, subtree: true, characterData: true })");
		put({ now: { step: "asks", number: "4827" } });
		await browser.until("document.querySelector('.sync b')");
		expect([await syncSays(), await run("[...document.querySelector('.sync b').children].map((each) => [each.textContent, each.ariaHidden])")]).toEqual([
			"Look at the Windows app:48274 8 2 7Nothing goes over until you say yes there, to the same number.", [["4827", "true"], ["4 8 2 7", null]],
		]);
		const written = await run("window.written");
		put({});
		await browser.rest();
		expect([await run("window.written"), await focused()]).toEqual([written, "Cancel"]);
		put({ now: { step: "works", number: "4827" } });
		await browser.rest();
		expect(await syncSays()).toBe("Doing what you said yes to.");
		// What came in is in the list, without a word from the page.
		await made.vault.add({ label: "From the other side", kind: "note", fields: { text: "made up" } });
		put({ now: null, last: { says: "5 updated, 2 deleted.", bad: false, failed: [{ label: "An old key", why: "It changed meanwhile. Sync again." }, { label: "Weather", why: "It can't be opened." }] } });
		await browser.rest();
		expect([await syncSays(), await focused(), (await named()).includes("From the other side"), await run("document.querySelector('.sync dl')")]).toEqual(["5 updated, 2 deleted.", "Sync", true, null]);
		await press("2 failed");
		await browser.rest();
		expect(await run("[...document.querySelectorAll('.sync dl > *')].map((each) => each.textContent)")).toEqual(["An old key", "It changed meanwhile. Sync again.", "Weather", "It can't be opened."]);
	});

	inPage("a sync outlives its page, and what came of the last one doesn't", async () => {
		let put!: ReturnType<typeof syncAt>;
		await openAt({ page: "vault" }, (program) => (program.begins.where = "browser", put = syncAt(program)));
		const to = async (label: string) => (await browser.click(`.icons [aria-label^=${label}]`), await browser.rest());
		await press("Sync");
		await browser.rest();
		put({ now: { step: "asks", number: "0391" } });
		await to("Connectors");
		expect(lastCall(made, "vaultSync.cancel")).toBeUndefined();
		await to("Vault");
		expect(await run("document.querySelector('.sync b > span').textContent")).toBe("0391");
		await press("Cancel");
		await browser.rest();
		expect([lastCall(made, "vaultSync.cancel"), await syncSays()]).toEqual([[], ""]);
		put({ last: { says: "You said no in the Windows app.", bad: true, failed: [] } });
		await browser.rest();
		expect([await syncSays(), await run("document.querySelector('.sync .mark').ariaLabel")]).toEqual(["You said no in the Windows app.", "Failed"]);
		// The program has forgotten it by now: it stands here alone, whatever else changes in the vault.
		put({});
		await browser.rest();
		expect(await syncSays()).toBe("You said no in the Windows app.");
		await to("Connectors");
		await to("Vault");
		expect(await syncSays()).toBe("");
		// One that ended while the page was away is told once, also when its tab is thrown away without a word.
		await to("Connectors");
		put({ last: { says: "3 updated.", bad: false, failed: [] } });
		await to("Vault");
		expect(await syncSays()).toBe("3 updated.");
		made.begins.place = { page: "vault" };
		await loadAgain();
		await browser.rest();
		expect([await syncSays(), await run("Boolean(document.querySelector('.sync'))")]).toEqual(["", true]);
		// A new one takes the line of the last away.
		put({ last: { says: "Nothing to update.", bad: false, failed: [] } });
		await browser.rest();
		await press("Sync");
		await browser.rest();
		await press("Cancel");
		await browser.rest();
		expect(await syncSays()).toBe("");
	});

	inPage("without the Windows app there is no Sync, and a line says what it would need", async () => {
		await openAt({ page: "vault" }, (program) => void syncAt(program, { can: false, why: "To sync the vault with Arbor for Windows, install it first." }));
		expect(await run("[[...document.querySelectorAll('.title-line .button')].map((each) => each.textContent), document.querySelector('.title-line ~ .quiet + .quiet').textContent]")).toEqual([["New"], "To sync the vault with Arbor for Windows, install it first."]);
	});

	inPage("the vault's log says in a sentence what was looked for and isn't there", async () => {
		await openAt({ page: "vault" }, (program) => (program.vault = { ...program.vault, log: async (before) => (before ? [] : [{ at: Date.now(), name: "mcp/exa/sign-in", did: "missing", who: "the MCP server exa", to: "", session: null }]) }));
		expect(await run("document.querySelector('.line-row > span').textContent")).toBe("The MCP server exa looked for mcp/exa/sign-in, which isn't there");
		await openAt({ page: "vault" });
		expect(await run("[...document.querySelectorAll('.line-row > span:first-child')].map((each) => each.textContent).slice(3, 5)")).toEqual([
			"The browser was allowed harbour/admin on harbour.example for Why the search is slow with umlauts", "The browser was refused library/card on cards.example for Why the search is slow with umlauts",
		]);
	});

	inPage("a connector says what it needs, and takes it", async () => {
		await openAt({ page: "connectors" });
		await browser.click(".row > button");
		await press("Fill in mail/password");
		await browser.until("document.querySelector('dialog input')");
		await browser.type("made-up");
		await browser.key("Enter");
		await browser.rest();
		expect(lastCall(made, "vault.add")).toEqual([{ name: "mail/password", label: "", kind: "key", fields: { value: "made-up" } }]);
		await browser.click("[aria-label='shelves: on']");
		await browser.rest();
		expect(lastCall(made, "connectors.setOn")).toEqual(["shelves", true]);
	});

	const inFiles = "document.querySelector('.files-list')";
	const files = () => run<string[]>(`[...${inFiles}.querySelectorAll('.row')].sort((a, b) => a.dataset.row - b.dataset.row).map((each) => each.querySelector('bdi').textContent + (each.querySelector('.git').textContent && " " + each.querySelector('.git').textContent))`);
	const theFile = (name: string) => `[...${inFiles}.querySelectorAll('.row')].find((each) => each.querySelector('bdi').textContent === ${JSON.stringify(name)})`;
	const isChosen = () => run<string[]>(`[...${inFiles}.querySelectorAll('[aria-selected=true] bdi:first-child')].map((each) => each.textContent)`);
	const foot = () => run<string>("document.querySelector('.files-foot').textContent");
	const filesAt = async (folder = "/made-up/seed-library", set?: (program: MadeUpLibrary) => void) => {
		await openAt({ page: "files", folder }, set);
		await browser.until(`${inFiles}.querySelector('.row')`);
		await browser.rest();
	};
	const pressFile = async (name: string, more = "") => {
		await run(`{ const row = ${theFile(name)}; row.focus(); for (const type of ['mousedown', 'mouseup', 'click']) row.dispatchEvent(new MouseEvent(type, { bubbles: true, ${more} })); }`);
		await browser.rest();
	};
	const pick = async (words: string) => {
		await run(`[...document.querySelectorAll(':popover-open .item')].find((each) => (each.querySelector('.cut') ?? each).textContent === ${JSON.stringify(words)}).click()`);
		await browser.rest();
	};
	const menuOf = async (name: string) => {
		await run(`${theFile(name)}.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true, clientX: 300, clientY: 300 }))`);
		await browser.until("document.querySelector(':popover-open .item')");
	};
	const heading = () => run<string>("document.querySelector('.address [aria-current]').textContent");

	inPage("files: a folder as people know it, with git's marks, its order, and the way in, up and back by the keyboard", async () => {
		await filesAt();
		expect((await files()).slice(0, 9)).toEqual([".arbor", "assets", "dist", "docs", "node_modules", "src •", "test •", ".gitignore", "backup.zip"]);
		expect(await foot()).toBe("22 items");
		await press("Size", "document.querySelector('.files-columns')");
		expect(await run("document.querySelector('.files-columns [aria-pressed=true]').textContent")).toBe("Size");
		await press("Name", "document.querySelector('.files-columns')");
		await pressFile("assets");
		expect(await isChosen()).toEqual(["assets"]);
		await browser.key("s");
		expect(await isChosen()).toEqual(["src"]);
		await browser.key("Enter");
		await browser.until(theFile("due.ts"));
		await browser.rest();
		expect([await heading(), await files(), await isChosen(), lastCall(made, "shell.shows")]).toEqual(["src", ["reminders •", "app.tsx", "due.ts M", "loan.ts", "report.ts", "style.css"], ["reminders"], [{ page: "files", folder: "/made-up/seed-library/src" }]]);
		await browser.key("Alt+ArrowUp");
		await browser.until(theFile("assets"));
		await browser.rest();
		// It comes back to where it was, with the keyboard.
		expect([await isChosen(), await run("document.activeElement.querySelector('bdi').textContent")]).toEqual([["src"], "src"]);
		await browser.key("Backspace");
		await browser.until(theFile("due.ts"));
		await browser.key("Alt+ArrowLeft");
		await browser.until(theFile("assets"));
		await browser.key("Alt+ArrowRight");
		await browser.until(theFile("due.ts"));
		await run(`${theFile("due.ts")}.dispatchEvent(new MouseEvent('dblclick', { bubbles: true }))`);
		expect(lastCall(made, "shell.openFile")).toEqual(["/made-up/seed-library/src/due.ts", null]);
		// The tree beside it shows where one is.
		expect(await run("[...document.querySelectorAll('.folders .row')].map((each) => each.querySelector('.title').textContent)")).toEqual(["Seed library", ".arbor", "assets", "dist", "docs", "node_modules", "src", "reminders", "test", "Home", "Documents", "This computer"]);
		expect(await run("document.querySelector('.folders .row.on .title').textContent")).toBe("src");
	});

	inPage("a page that begins in a field takes the keyboard when its window has it, and from no other window", async () => {
		const { identifier } = (await browser.send("Page.addScriptToEvaluateOnNewDocument", { source: "document.hasFocus = () => false" })) as { identifier: string };
		const comes = async () => (await run("document.hasFocus = () => true; dispatchEvent(new Event('focus'))"), await browser.rest());
		try {
			// The user has gone on to an editor before the page was there. Back here the field has the keyboard, and only this once.
			await openAt({ page: "memory" });
			expect(await hasNone()).toBe(true);
			await comes();
			expect(await focused()).toBe("Search in all sessions");
			await run("document.activeElement.blur()");
			await comes();
			expect(await hasNone()).toBe(true);
			// What the user has pressed here by then keeps it.
			await openAt({ page: "memory" });
			await run("document.querySelector('.sheet button').focus()");
			await comes();
			expect(await run("document.activeElement.tagName")).toBe("BUTTON");
		} finally {
			await browser.send("Page.removeScriptToEvaluateOnNewDocument", { identifier });
		}
		await openAt({ page: "memory" });
		expect(await focused()).toBe("Search in all sessions");
	});

	inPage("files: a folder that opens slowly takes the keyboard from no other window", async () => {
		await filesAt();
		const src = await made.files.list("/made-up/seed-library/src");
		let give = () => {};
		made.files.list = () => new Promise((done) => (give = () => done(src)));
		await run(`${theFile("src")}.focus()`);
		await browser.key("Enter");
		await leaves();
		give();
		await browser.until(theFile("due.ts"));
		await browser.rest();
		expect([await isChosen(), await hasNone()]).toEqual([["reminders"], true]);
	});

	inPage("files: several are chosen with Ctrl and Shift, copied, cut and pasted, and what couldn't go says why", async () => {
		await filesAt();
		await pressFile("package.json");
		await pressFile("README.md", "ctrlKey: true");
		expect(await isChosen()).toEqual(["package.json", "README.md"]);
		await pressFile("run.ps1", "shiftKey: true");
		expect(await isChosen()).toEqual(["README.md", "run.ps1"]);
		await browser.key("Shift+ArrowDown");
		expect(await isChosen()).toEqual(["README.md", "run.ps1", "seeds.db"]);
		expect(await foot()).toContain("3 chosen, ");
		await browser.key("Ctrl+x");
		expect(await foot()).toContain("3 items to move");
		expect(await run(`${theFile("run.ps1")}.className`)).toContain("dim");
		await menuOf("docs");
		await pick("Paste into it");
		await browser.until(`!${theFile("run.ps1")}`);
		expect(made.calls.filter(([call]) => call === "files.put").map(([, ...given]) => given.slice(0, 3))).toEqual([[["README.md", "run.ps1", "seeds.db"].map((name) => `/made-up/seed-library/${name}`), "/made-up/seed-library/docs", "move"]]);
		await pressFile("package.json");
		await browser.key("Ctrl+c");
		await browser.key("Ctrl+v");
		await browser.until(theFile("package (2).json"));
		await browser.rest();
		expect(await isChosen()).toEqual(["package (2).json"]);
		await browser.key("Delete");
		await browser.until(`!${theFile("package (2).json")}`);
		await browser.rest();
		expect([await run("document.querySelector('.notice').textContent"), (await isChosen()).length]).toEqual(["package (2).json went to the recycle bin.", 1]);
		await filesAt();
		await pressFile("seeds.db");
		await browser.key("Delete");
		await browser.until("document.querySelector('.notice.bad')");
		expect(await run("document.querySelector('.notice').textContent")).toBe("1 item isn't in the recycle bin. seeds.db: Another program has it open.");
	});

	inPage("files: in VS Code, whose frame has the keys as well, those of the page are the page's alone, and those of a text field are not", async () => {
		// As that frame does it: on the window, and there before the page is.
		const source = `window.passed = []; addEventListener("keydown", (event) => {
			if (event.ctrlKey && "cxvfzyps".includes(event.key)) event.preventDefault();
			passed.push(event.key);
		})`;
		const { identifier } = await browser.send("Page.addScriptToEvaluateOnNewDocument", { source });
		try {
			await filesAt();
			const passed = () => run<string[]>("passed.splice(0)");
			await pressFile("package.json");
			await browser.key("Ctrl+c");
			await browser.key("Ctrl+v");
			await browser.until(theFile("package (2).json"));
			await browser.rest();
			await browser.key("Ctrl+x");
			expect(await foot()).toContain("1 item to move");
			await pressFile("src");
			await browser.key("Enter");
			await browser.until(theFile("due.ts"));
			await browser.rest();
			await passed();
			await browser.key("Alt+ArrowLeft");
			await browser.until(theFile("assets"));
			await browser.rest();
			await browser.key("Alt+ArrowRight");
			await browser.until(theFile("due.ts"));
			await browser.rest();
			for (const key of ["Alt+ArrowUp", "F5", "Ctrl+a"]) {
				await browser.key(key);
				await browser.rest();
			}
			await browser.key("Ctrl+f");
			expect([await passed(), await run("document.activeElement.matches('.files input')")]).toEqual([[], true]);
			// What is typed, and the usual keys for it, are the field's and VS Code's.
			for (const key of ["Ctrl+a", "Ctrl+c", "Ctrl+x", "Ctrl+v", "Ctrl+z"]) await browser.key(key);
			expect(await passed()).toEqual(["a", "c", "x", "v", "z"]);
			expect(await foot()).toContain("1 item to move");
			// A key that means nothing here goes on, too.
			await pressFile("assets");
			await browser.key("Ctrl+p");
			expect(await passed()).toEqual(["p"]);
			// Over a window that asks for something nothing happens behind it.
			await browser.key("F2");
			await browser.until("document.querySelector('dialog input')");
			await run("document.activeElement.blur()");
			await browser.key("Escape");
			await browser.until("!document.querySelector('dialog')");
			expect(await isChosen()).toEqual(["assets"]);
		} finally {
			await browser.send("Page.removeScriptToEvaluateOnNewDocument", { identifier });
		}
	});

	inPage("files: a new folder, a new name, and what is found by words with the way to its folder", async () => {
		await filesAt();
		await run("document.querySelector('.files-tools [aria-label=\"New folder\"]').click()");
		await browser.until("document.querySelector('dialog input')");
		await browser.type("letters");
		await browser.key("Enter");
		await browser.until(theFile("letters"));
		await browser.rest();
		expect([await isChosen(), lastCall(made, "files.make"), await run("document.activeElement.querySelector('bdi')?.textContent")]).toEqual([["letters"], ["/made-up/seed-library", "letters", true], "letters"]);
		await pressFile("prices.xlsx");
		await browser.key("F2");
		await browser.until("document.querySelector('dialog input')");
		// What comes after the dot stays.
		await browser.type("prices 2027");
		await browser.key("Enter");
		await browser.until(theFile("prices 2027.xlsx"));
		await browser.rest();
		expect([await isChosen(), lastCall(made, "files.rename")]).toEqual([["prices 2027.xlsx"], ["/made-up/seed-library/prices.xlsx", "prices 2027.xlsx"]]);
		await browser.key("F2");
		await browser.until("document.querySelector('dialog input')");
		await run("document.querySelector('dialog input').select()");
		await browser.type("icon.svg");
		await browser.key("Enter");
		await browser.until("document.querySelector('.notice.bad')");
		expect([await run("document.querySelector('.notice').textContent"), await run("Boolean(document.querySelector('dialog'))")]).toEqual(['There is a "icon.svg" already.', true]);
		await filesAt();
		await browser.key("Ctrl+f");
		await browser.type("reminder.");
		await browser.key("Enter");
		await browser.until(theFile("reminder.en.html"));
		await browser.rest();
		expect([await files(), await foot()]).toEqual([["reminder.ar.html", "reminder.en.html"], "2 found"]);
		expect(await run(`${theFile("reminder.en.html")}.querySelector('.title').textContent`)).toBe("reminder.en.html src/reminders/templates");
		await menuOf("reminder.en.html");
		await pick("Go to its folder");
		await browser.until("document.querySelector('.address [aria-current]').textContent === 'templates'");
		await browser.rest();
		expect([await isChosen(), await files()]).toEqual([["reminder.en.html"], ["reminder.ar.html U", "reminder.en.html"]]);
	});

	inPage("files: a real folder of this computer, with its own bin", async () => {
		const top = join(tempFolder(), "top");
		mkdirSync(join(top, "drafts"), { recursive: true });
		for (const name of ["notes.md", "Zebra 10.txt", "zebra 9.txt", "قائمة.xlsx"]) writeFileSync(join(top, name), name);
		const binned: string[] = [];
		const trash = { refuses: async () => null, take: async (path: string) => void (binned.push(path), rmSync(path, { recursive: true })) };
		await filesAt(top, (program) => void (program.files = new Hand(tempFolder(), trash as never)));
		expect(await files()).toEqual(["drafts", "notes.md", "zebra 9.txt", "Zebra 10.txt", "قائمة.xlsx"]);
		await pressFile("zebra 9.txt");
		await pressFile("Zebra 10.txt", "shiftKey: true");
		await browser.key("Ctrl+x");
		await pressFile("drafts");
		await browser.key("Enter");
		await browser.until("document.querySelector('.address [aria-current]').textContent === 'drafts'");
		await browser.key("Ctrl+v");
		await browser.until(theFile("Zebra 10.txt"));
		await browser.key("Backspace");
		await browser.until(theFile("notes.md"));
		await browser.rest();
		expect([await isChosen(), readdirSync(join(top, "drafts")).sort()]).toEqual([["drafts"], ["Zebra 10.txt", "zebra 9.txt"]]);
		await pressFile("notes.md");
		await browser.key("F2");
		await browser.until("document.querySelector('dialog input')");
		await browser.type("NOTES");
		await browser.key("Enter");
		await browser.until(theFile("NOTES.md"));
		await browser.rest();
		await browser.key("Delete");
		await browser.until(`!${theFile("NOTES.md")}`);
		expect([binned, readdirSync(top).sort()]).toEqual([[join(top, "NOTES.md")], ["drafts", "قائمة.xlsx"]]);
		await browser.key("Ctrl+f");
		await browser.type("zebra 9");
		await browser.key("Enter");
		await browser.until(theFile("zebra 9.txt"));
		expect(await run(`${theFile("zebra 9.txt")}.querySelector('.title').textContent`)).toBe("zebra 9.txt drafts");
	});

	inPage("files: it looks again when a turn ends, an address is typed, a folder that is gone says so, and ten thousand are quick", async () => {
		await filesAt();
		const looked = () => made.calls.filter(([call, folder]) => call === "files.list" && folder === "/made-up/seed-library").length;
		const before = looked();
		made.update("spring", { state: "idle" });
		await browser.rest();
		expect(looked()).toBeGreaterThan(before);
		await browser.key("Ctrl+l");
		await browser.until("document.querySelector('.files-head input.mono')");
		await run("document.querySelector('.files-head input.mono').select()");
		await browser.type("/made-up/nowhere");
		await browser.key("Enter");
		await browser.until(`${inFiles}.querySelector('[role=alert]')`);
		expect(await run(`${inFiles}.querySelector('[role=alert]').textContent`)).toBe("There is no folder /made-up/nowhere.");
		await filesAt("/made-up/seed-library", (program) => {
			const { list } = program.files;
			const some = Array.from({ length: 10_000 }, (_, at) => ({ path: `/made-up/seed-library/part ${at}.ts`, name: `part ${at}.ts`, folder: false, link: false, hidden: false, size: at, changed: at }));
			program.files = { ...program.files, list: async (folder) => (folder === "/made-up/seed-library" ? { found: some, more: true } : list(folder)) };
		});
		expect(await foot()).toBe("The first 10,000, there are more");
		expect(await run<number>(`${inFiles}.querySelectorAll('.row').length`)).toBeLessThan(80);
		await pressFile("part 0.ts");
		const took = await run<number>("new Promise((done) => { const from = performance.now(); document.activeElement.dispatchEvent(new KeyboardEvent('keydown', { key: 'End', bubbles: true })); requestAnimationFrame(() => done(performance.now() - from)); })");
		await browser.rest();
		expect(await isChosen()).toEqual(["part 9999.ts"]);
		console.log(`The end of 10,000 files after ${took.toFixed(0)} ms`);
	});

	inPage("private things: each is fine by itself, and all are taken out only after a question that names the remote", async () => {
		await openAt({ page: "privacy", folder: "/made-up" });
		await browser.until("document.querySelectorAll('.private').length === 2");
		expect(await run("[...document.querySelectorAll('.private > :first-child')].map((each) => [...each.children].map((one) => one.textContent).join(' | '))")).toEqual([
			"the password of “Shop” | src/shop.ts, line 12 (commit a1b2c3d) | src/shop.ts, line 12 (commit b2c3d4e) | src/shop.ts, line 12 (commit c3d4e5f) | and in 2 more places",
			"a mail address | the message of commit a1b2c3d",
		]);
		expect(lastCall(made, "privacy.look")).toEqual(["/made-up"]);
		await press("Open");
		expect(lastCall(made, "shell.openFile")).toEqual(["/made-up/src/shop.ts", 12]);
		await press("This is fine");
		await browser.until("document.querySelectorAll('.private').length === 1");
		expect(lastCall(made, "privacy.fine")).toEqual([["a1"]]);
		await press("Take all of it out…");
		await browser.until("document.querySelector('dialog')");
		await press("Here and on origin", "document.querySelector('dialog')");
		await browser.rest();
		expect(lastCall(made, "privacy.takeOut")).toEqual(["/made-up", ["a1", "b2"], true]);
		await openAt({ page: "privacy", folder: "/none" }, (program) => (program.privacy = { ...program.privacy, look: async () => { throw new Error("git isn't installed"); } }));
		await browser.until("document.querySelector('.sheet [role=alert]')?.textContent.includes(\"git isn't installed\")");
	});

	inPage("the history: a line opens to before and after, is brought back, is found by words and two filters, and leads to its session", async () => {
		const lines = () => run<string[]>("[...document.querySelectorAll('[role=group] > .done > button')].map((each) => each.querySelector('.cut').textContent)");
		const line = (words: string) => `[...document.querySelectorAll('.done > button')].find((each) => each.textContent.includes(${JSON.stringify(words)}))`;
		const choose = async (label: string, option: string) => {
			await run(`document.querySelector('.look-for [aria-label^="${label}"]').click()`);
			await browser.until("document.querySelector(':popover-open')");
			await run(`[...document.querySelectorAll(':popover-open [role=option]')].find((each) => each.textContent.trim() === ${JSON.stringify(option)}).click()`);
			await browser.rest();
		};
		const asked = () => made.calls.filter(([call]) => call === "history.list").at(-1)?.[1];
		await openAt({ page: "history" });
		await browser.until("document.querySelector('.done')");
		expect(await lines()).toHaveLength(200);
		expect(await run("[...document.querySelectorAll('.history h2')].slice(0, 2).map((each) => each.textContent)")).toEqual(["Today", "Yesterday"]);
		expect(await run(`${line("npm install --save-dev vitest")}.textContent`)).toContain("→ registry.example.org");
		await press("Older ones");
		await browser.rest();
		expect(await lines()).toHaveLength(400);
		await run(`${line("Edit src/due.ts")}.click()`);
		await browser.until("document.querySelector('.done .buttons button')");
		expect(await run("document.querySelector('.done .change, .done .code, .done .lines')?.textContent ?? document.querySelector('.done .opened-row').textContent")).toContain("months, 1");
		await press("Bring it back");
		await browser.until(line("Brought back src/due.ts"));
		// What is open and what was fetched stay.
		expect([(await lines()).length, (await lines())[0], lastCall(made, "history.bringBack")]).toEqual([401, "Brought back src/due.ts", ["h3", 0]]);
		await run(`${line("Files that this turn's commands")}.click()`);
		await run(`${line("package-lock.json")}.click()`);
		await browser.until("document.body.textContent.includes('Something else has changed this file')");
		await choose("What", "Skills");
		expect([asked(), await lines()]).toEqual([{ kind: "skill" }, ["Edit SKILL.md"]]);
		await choose("What", "Everything");
		await choose("Who", "You");
		expect([asked(), (await lines()).slice(0, 3)]).toEqual([{ who: "user" }, ["Brought back src/due.ts", "Brought back src/search.ts", "Changed the server tides"]]);
		await choose("Who", "Anyone");
		await run("document.querySelector('.look-for input').focus()");
		await browser.type("harbour admin nowhere");
		await browser.until("document.body.textContent.includes('Nothing here fits this.')");
		await openAt({ page: "history", session: "late" });
		await browser.until("document.querySelector('.done')");
		await run(`${line("Edit test/due.test.ts")}.click()`);
		await browser.until("document.querySelector('.done .buttons')");
		await press("Show it in its session");
		expect(lastCall(made, "shell.openPlace")).toEqual([{ page: "chat", session: "late", item: 8 }]);
	});

	inPage("with the real engine: what a turn wrote stands in the history with before and after, and is brought back from there", async () => {
		const data = join(tempFolder(), ".arbor"), folder = tempFolder();
		mkdirSync(join(data, "connect"), { recursive: true });
		// The system's place for keys is not for tests.
		writeFileSync(join(data, "connect", "vault-key.json"), JSON.stringify({ in: "file", key: Buffer.alloc(32, 7).toString("base64") }));
		writeFileSync(join(data, "connect", "mcp.json"), '{"mcpServers":{}}');
		writeFileSync(join(folder, "a.txt"), "the first words\n");
		const call = (name: string, args: object) => ({ calls: [{ name, args }] });
		const models = madeUpModels([call("read", { file_path: "a.txt" }), call("write", { file_path: "a.txt", content: "other words\n" }), { text: "Done." }]);
		const arbor = await openArbor({ data, files: (part) => join(import.meta.dirname, "..", part, "files"), openLink: async () => {} }, { models: () => models, openConnect, openTools, openExtras, openEngine });
		const web = await startWeb(arbor, { version: "5.0.0", folder, port: 0, files: pageFolder(), browser: null });
		try {
			await arbor.backend.saveProvider({ ...PROVIDER, id: "" }, {});
			await arbor.backend.models(PROVIDER.id, true);
			const { id } = await arbor.backend.create({ folder, title: "Try it", model: { provider: PROVIDER.id, model: MODEL.id }, asking: "bypass" });
			await arbor.backend.send(id, { text: "Write it", files: [] });
			await browser.open(web.address, "document.querySelector('.tree > .row')");
			await browser.until("document.querySelector('.tree').textContent.includes('Try it')");
			await run("[...document.querySelectorAll('.top button')].find((each) => each.textContent === 'History').click()");
			const line = (words: string) => `[...document.querySelectorAll('.done > button')].find((each) => each.textContent.includes('${words}'))`;
			await browser.until(line("a.txt"), 10_000);
			await run(`${line("a.txt")}.click()`);
			await browser.until("[...document.querySelectorAll('.done .buttons button')].some((each) => each.textContent === 'Bring it back')");
			expect(await run("document.querySelector('.done .opened-row').textContent")).toMatch(/the first words[^]*other words/);
			await press("Bring it back");
			await browser.until("document.querySelectorAll('[role=group] > .done').length > 2 || document.querySelector('.notice')");
			expect([readFileSync(join(folder, "a.txt"), "utf8"), await run("document.querySelector('.notice')?.textContent ?? null")]).toEqual(["the first words\n", null]);
			await run("document.querySelector('.done:has(.opened-row) > button').click()");
			// One of the user's own, which goes back.
			await arbor.backend.set("rules.own", "Be brief.");
			await browser.until("document.querySelector('[role=group] > .done:not(:has(.opened-row))')?.textContent.includes('ules')");
			await run("document.querySelector('[role=group] > .done > button').click()");
			await browser.until("[...document.querySelectorAll('.done .buttons button')].some((each) => each.textContent === 'Bring it back')");
			expect(await run("document.querySelector('.done .opened-row').textContent")).toContain("Be brief.");
			await press("Bring it back");
			await browser.until("document.querySelectorAll('[role=group] > .done').length > 4 || document.querySelector('.notice')");
			expect([(await arbor.backend.settings()).values["rules.own"], await run("document.querySelector('.notice')?.textContent ?? null")]).toEqual(["", null]);
			await run("[...document.querySelectorAll('.done > button')].find((each) => each.textContent.includes('Edit a.txt')).click()");
			await browser.until("[...document.querySelectorAll('button')].some((each) => each.textContent === 'Show it in its session')");
			await press("Show it in its session");
			await browser.until("document.querySelector('.long-list')?.textContent.includes('Done.')");
			// The files of the project, by the real program.
			await run("[...document.querySelectorAll('.top button')].find((each) => each.textContent === 'Files').click()");
			await browser.until("document.querySelector('.files-list')?.textContent.includes('a.txt')", 10_000);
		} finally {
			await browser.open("about:blank", "true");
			await web.close().catch(() => {});
			await arbor.close();
		}
	}, 60_000);

	inPage("the history of one session is forgotten only after a question, and the letters that hide are seen", async () => {
		await openAt({ page: "history", session: "late" }, (program) => {
			const { list } = program.history;
			program.history = { ...program.history, list: async (about, before) => {
				const page = await list(about, before);
				return { ...page, rows: page.rows.map((row, at) => (at ? row : { ...row, what: "rm notes\u202etxt.md" })) };
			} };
		});
		await browser.until("document.querySelector('.done')");
		expect(await run("document.querySelector('.done').textContent")).toContain("rm notes\\u{202e}txt.md");
		await run("document.querySelector('.sheet > .title-line [aria-label=More]').click()");
		await browser.until("document.querySelector(':popover-open')");
		await run("[...document.querySelectorAll(':popover-open .item')].find((each) => each.textContent.startsWith('Forget')).click()");
		await browser.until("document.querySelector('dialog')");
		expect(lastCall(made, "history.forget")).toBeUndefined();
		await press("Forget", "document.querySelector('dialog')");
		await browser.until("document.body.textContent.includes('Nothing yet.')");
		expect(lastCall(made, "history.forget")).toEqual(["late"]);
	});

	inPage("a place in a chat is shown first, also one that isn't fetched yet", async () => {
		await openAt({ page: "chat", session: "late", item: 40 }, (program) => void (program.chats.late = longChat(10_300)));
		await browser.until("document.querySelector('.long-rows')");
		await wait(1500);
		const [top, height] = await run<number[]>("(({ scrollTop, scrollHeight }) => [scrollTop, scrollHeight])(document.querySelector('.long-list > [tabindex]'))");
		expect(top).toBeGreaterThan(0);
		expect(top).toBeLessThan(height / 20);
	});

	inPage("a sign-in typed in the browser is offered for the vault: keep it, not now, or never for this site", async () => {
		const offer = (more: object = {}) => async (program: MadeUpLibrary) => {
			const [page] = await program.browser.pages();
			page.offer = { site: "https://shop.example", user: "mira", changed: false, ...more };
		};
		const line = () => run<string | null>("document.querySelector('.offer > span')?.textContent ?? null");
		const said = (call: string) => made.calls.filter(([name]) => name === call).map(([, ...given]) => given);
		const at = async (more?: object) => {
			await openAt({ page: "browser", id: "p1" }, (program) => void offer(more)(program));
			await browser.until("document.querySelector('.offer')");
		};
		await at();
		expect(await line()).toBe("Keep your sign-in mira for shop.example in your vault?");
		// The keyboard stays in the page.
		expect(await run("document.activeElement.tagName")).toBe("TEXTAREA");
		await press("Keep");
		await browser.rest();
		expect([said("browser.offered"), await line()]).toEqual([[["p1", true]], null]);
		await at();
		await press("Not now");
		await browser.rest();
		expect([said("browser.offered"), said("backend.set"), await line()]).toEqual([[["p1", false]], [], null]);
		await openAt({ page: "browser", id: "p1" }, (program) => (void offer()(program), void (program.backend.settings = async () => ({ table: [], values: { "browser.neverKept": ["https://old.example"] } }))));
		await browser.until("document.querySelector('.offer')");
		await press("Never for this site");
		await browser.rest();
		expect([said("backend.set"), said("browser.offered")]).toEqual([[["browser.neverKept", ["https://old.example", "https://shop.example"], ["https://old.example"]]], [["p1", false]]]);
		// Signs that aren't seen are said by number: the name is from the page.
		await at({ changed: true, user: "mi\u200bra" });
		expect(await line()).toBe("Another password for mi\\u{200b}ra on shop.example. Update it in your vault?");
		expect(await run("[...document.querySelectorAll('.offer .button')].map((each) => each.textContent)")).toEqual(["Update", "Not now"]);
		await at({ user: "" });
		expect(await line()).toBe("Keep your sign-in for shop.example in your vault?");
	});

	inPage("the browser pane: mouse and keys go to the page in its own pixels, Ctrl+L comes back", async () => {
		await openAt({ page: "browser", id: "p1" });
		await browser.until("document.querySelector('.stage img')?.complete");
		const [width, height, left, top] = await run<number[]>("(({ width, height, left, top }) => [width, height, left, top])(document.querySelector('.stage').getBoundingClientRect())");
		expect(lastCall(made, "browser.size")).toEqual(["p1", width, height, 1]);
		await browser.click(".stage textarea");
		const inputs = () => made.calls.filter(([call]) => call === "browser.input").map(([, , input]) => input as BrowserInput);
		// The picture is 1280 wide in its own pixels.
		const at = { x: Math.round((width / 2) * (1280 / width)), y: Math.round((height / 2) * (1280 / width)) };
		expect([left, top > 40]).toEqual([0, true]);
		expect(inputs().filter((input) => input.type === "mouse" && input.what !== "move")).toEqual([
			{ type: "mouse", what: "down", ...at, button: 0, clicks: 1, keys: 0 }, { type: "mouse", what: "up", ...at, button: 0, clicks: 1, keys: 0 },
		]);
		await browser.key("Shift+A");
		expect(inputs().filter(({ type }) => type === "key")).toMatchObject([{ what: "down", key: "A", keys: 8 }, { what: "up", key: "A", keys: 8 }]);
		await run("{ const clipboardData = new DataTransfer(); clipboardData.setData('text/plain', 'two words'); document.activeElement.dispatchEvent(new ClipboardEvent('paste', { clipboardData, bubbles: true, cancelable: true })); }");
		await browser.rest();
		expect(inputs().at(-1)).toEqual({ type: "text", text: "two words" });
		const asked = () => made.calls.filter(([call]) => call === "browser.frame").length;
		const before = asked();
		made.tell({ type: "frame", page: "p1" });
		await browser.rest();
		expect(asked()).toBe(before + 1);
		expect(lastCall(made, "browser.frame")).toEqual(["p1", 1]);
		await browser.key("Ctrl+l");
		expect(await focused()).toBe("Address");
		await browser.type("localhost:5173/shelves");
		await browser.key("Enter");
		await browser.rest();
		expect(lastCall(made, "browser.go")).toEqual(["p1", { url: "localhost:5173/shelves" }]);
	});

	inPage("from the chat one press leads to the browser's page of this session, by its row and by the line over the box", async () => {
		const page = (id: string, session: string | null) => ({ id, session, url: "http://localhost:5173/", title: `Page ${id}`, loading: false, back: false, forward: false });
		let pages = [page("a", null), page("b", "late"), page("c", "late"), page("d", "winter")];
		await open("late", (program) => {
			program.browser.pages = async () => pages;
			program.chats.late = numbered([tool("browser", "Open http://localhost:5173/", { output: "A page" })]);
		});
		const line = () => run<string | null>("[...document.querySelectorAll('.beside > .line-row')].find((each) => each.textContent.startsWith('In the browser'))?.textContent ?? null");
		expect(await line()).toBe("In the browserPage c");
		await run("[...document.querySelectorAll('.beside > .line-row')].find((each) => each.textContent.startsWith('In the browser')).click()");
		expect(lastCall(made, "shell.openPlace")).toEqual([{ page: "browser", id: "c", session: "late" }]);
		pages = pages.slice(0, 2);
		await browser.click(".step-line .link");
		await browser.rest();
		expect(lastCall(made, "shell.openPlace")).toEqual([{ page: "browser", id: "b", session: "late" }]);
		// The press was for the page: the row isn't opened by it.
		expect(await run("document.querySelector('.step-line').ariaExpanded")).toBe("false");
		pages = [];
		made.tell({ type: "changed", what: "browser" });
		await browser.rest();
		await browser.click(".step-line .link");
		await browser.rest();
		expect(await line()).toBeNull();
		expect(await run("document.querySelector('.notice').textContent")).toContain("The page that this session used in the browser is closed.");
		// Once its turn is over the line goes, and the row stays.
		pages = [page("b", "late")];
		made.update("late", { state: "idle" });
		made.tell({ type: "changed", what: "browser" });
		await browser.rest();
		expect(await line()).toBeNull();
	});

	inPage("the browser's bar: the sound of this page, what was left out and the way to have it, and who is at work", async () => {
		const set = async (more: Partial<BrowserPage>) => {
			Object.assign((await made.browser.pages())[0], more);
			made.tell({ type: "changed", what: "browser" });
			await browser.rest();
		};
		const by = () => run<string>("document.querySelector('.browser-by').textContent");
		await openAt({ page: "browser", id: "p1" });
		// A page that can't be heard, and one of this computer, have neither.
		expect(await run("document.querySelectorAll('[aria-label=\"Sound of this page\"], .quiet-count').length")).toBe(0);
		expect(await by()).toContain("What you do here, it sees.");
		await set({ sound: false, hand: "model", ads: { count: 120, by: [{ name: "ads.example", count: 100 }, { name: "looks.example", count: 20 }], shown: false } });
		expect(await by()).toContain("is at work here. Click or type whenever you like.");
		expect(await run("[...document.querySelectorAll('.button')].some((each) => /take/i.test(each.textContent))")).toBe(false);
		await browser.click("[aria-label='Sound of this page']");
		await browser.rest();
		expect([lastCall(made, "browser.sound"), await run("document.querySelector('[aria-label=\"Sound of this page\"]').ariaPressed")]).toEqual([["p1", true], "true"]);
		expect(await run("document.querySelector('.quiet-count > i').textContent")).toBe("99+");
		await browser.click("[aria-label='What was left out: 120']");
		await browser.rest();
		expect(await run("[...document.querySelectorAll('.numbered')].map((each) => [...each.children].map((one) => one.textContent))")).toEqual([["ads.example", "100"], ["looks.example", "20"]]);
		await press("Let in for this site");
		await browser.rest();
		expect([lastCall(made, "browser.showAds"), await run("document.querySelector('.quiet-count > i')")]).toEqual([["p1", true], null]);
		await browser.click("[aria-label='Ads are let in for this site']");
		await browser.rest();
		await press("Leave out again");
		expect(lastCall(made, "browser.showAds")).toEqual(["p1", false]);
		await set({ hand: "user" });
		expect(await by()).toMatch(/^You are at work here\. .+ waits until you are done\.$/);
	});

	inPage("the browser beside a chat: a tab in VS Code, a part of the page in a browser, and what is opened there is the session's", async () => {
		await open("winter");
		await browser.click("[aria-label='Open the browser beside this chat']");
		expect(lastCall(made, "shell.openPlace")).toEqual([{ page: "browser", id: null, session: "winter" }]);
		await browser.size(1300, 800);
		try {
			await open("winter", (program) => void (program.begins.where = "browser"));
			const screens = () => run<number>("document.querySelectorAll('.arbor > .screen').length");
			expect(await screens()).toBe(1);
			await browser.click("[aria-label='Open the browser beside this chat']");
			await browser.rest();
			// The page of another session isn't shown here.
			expect([await screens(), await run("document.querySelector('.empty b').textContent")]).toEqual([2, "No page is open"]);
			// The agent opens one while the user types: the letters are for the chat, not for that page. One's own has the keyboard at once.
			await browser.click(".composer textarea");
			const others = await made.browser.pages();
			const comes = async (all: typeof others) => (made.browser.pages = async () => all, made.tell({ type: "changed", what: "browser" }), await browser.rest());
			await comes([...others, { ...others[0], id: "p9", session: "winter" }]);
			expect([await run("Boolean(document.querySelector('.stage'))"), await focused()]).toEqual([true, "Message"]);
			await comes(others);
			await browser.click("[aria-label=Address]");
			await browser.type("tides.example");
			await browser.key("Enter");
			await browser.rest();
			expect(lastCall(made, "browser.open")).toEqual(["tides.example", "winter"]);
			expect([await run("document.activeElement.matches('.stage *')"), await run("Boolean(document.querySelector('.composer'))")]).toEqual([true, true]);
			await press("Done");
			await browser.rest();
			expect(await screens()).toBe(1);
		} finally {
			await browser.size(900, 800);
		}
	});

	inPage("a private page of the browser says so", async () => {
		await openAt({ page: "browser", id: "p1" });
		const by = () => run<string>("document.querySelector('.browser-by').textContent");
		expect(await by()).not.toContain("Incognito");
		const [page] = await made.browser.pages();
		made.browser.pages = async () => [{ ...page, incognito: true }];
		made.tell({ type: "changed", what: "browser" });
		await browser.rest();
		expect(await by()).toMatch(/^Incognito\. Used by/);
	});

	inPage("another page of the browser is opened by its address", async () => {
		await openAt({ page: "browser", id: "p1" });
		await browser.click("[aria-label='Another page']");
		await browser.rest();
		expect(await run("document.querySelector('.empty b').textContent")).toBe("No page is open");
		await browser.click("[aria-label=Address]");
		await browser.type("localhost:5173");
		await browser.key("Enter");
		await browser.rest();
		expect(lastCall(made, "browser.open")).toEqual(["localhost:5173", null]); // No session's: what is left out comes as null.
		expect(await run("Boolean(document.querySelector('.stage'))")).toBe(true);
	});

	inPage("a task that came with Arbor begins, or its finished session is shown", async () => {
		await open(null, (program) => void (program.list = []));
		await run("[...document.querySelectorAll('button')].find((each) => each.textContent.includes('Ideas to start with')).click()");
		await browser.click("[aria-label='Look at a finished one']");
		await browser.rest();
		expect(lastCall(made, "backend.useTemplate")).toEqual(["example", true]);
		expect(await run("document.querySelector('.recorded')?.textContent")).toContain("came with Arbor");
	});

	const cards = () => run<string[]>("[...document.querySelectorAll('.card .title')].map((each) => each.textContent)");
	const pressCard = async (name: string) => {
		await run(`[...document.querySelectorAll('.card')].find((each) => each.textContent.startsWith("${name}")).click()`);
		await browser.rest();
	};

	inPage("a card puts its words before what was typed, another one changes only them, and nothing is sent", async () => {
		await open(null);
		const field = () => run("(({ value, selectionStart, selectionEnd }) => [value, selectionStart, selectionEnd, document.activeElement.matches('.composer textarea')])(document.querySelector('.composer textarea'))");
		await pressCard("Write something");
		expect(await field()).toEqual(["Help me write ", 14, 14, true]);
		await browser.type("a letter");
		await pressCard("Find a bug");
		expect(await field()).toEqual(["Find out why this goes wrong, and repair it: a letter", 45, 45, true]);
		await pressCard("Ask about a file");
		await pressCard("Work on my files");
		expect(made.calls.filter(([call]) => /create|send|useTemplate/.test(String(call)))).toEqual([]);
		await browser.key("Enter");
		await browser.rest();
		expect(lastCall(made, "backend.create")?.[0]).toMatchObject({ folder: "/made-up/seed-library" });
		expect(lastCall(made, "backend.send")?.[1]).toEqual({ text: "Find out why this goes wrong, and repair it: a letter", files: ["/made-up/assets/shelf.png", "/made-up/notes.txt"] });
		expect(await cards()).toEqual([]);
	});

	inPage("cards: what works here, the lesson until the user has a session of their own, and none for a sub session or without a model", async () => {
		const usual = ["Build a small app", "Work on my files", "Look something up", "Ask about a file", "Write something", "Find a bug", "Check my PC"];
		await open(null);
		expect(await cards()).toEqual(usual);
		// The drawing has no words, and is none for a screen reader.
		expect(await run("[...document.querySelectorAll('.card img')].every((each) => each.alt === '' && each.naturalWidth > 0)")).toBe(true);
		await open(null, (program) => {
			program.list = [{ ...program.list[0], parent: null, recorded: false, folder: "C:\\made-up\\tasks\\first-lesson" }];
			program.values["search.level"] = "off";
			program.media = { makes: async () => ["picture", "video"] };
		});
		expect(await cards()).toEqual(["Learn Arbor", "Build a small app", "Work on my files", "Ask about a file", "Write something", "Make a picture", "Make a short clip", "Find a bug"]);
		await pressCard("Learn Arbor");
		expect(lastCall(made, "backend.useTemplate")).toEqual(["first-lesson", false]);
		await openAt({ page: "chat", session: null, under: { parent: "late" } });
		expect([await cards(), await run("document.body.textContent.includes('Ideas to start with')")]).toEqual([[], false]);
		await open(null, (program) => void (program.providersNow = []));
		expect(await cards()).toEqual([]);
	});

	inPage("a task pressed twice begins once, and doesn't pull back who went elsewhere meanwhile", async () => {
		let give = () => {};
		let asked = 0;
		await open(null, (program) => {
			program.begins.where = "browser";
			const answer = program.backend.useTemplate("example", true);
			program.backend = { ...program.backend, useTemplate: () => (asked++, new Promise((done) => (give = () => done(answer)))) };
		});
		const shown = () => run("document.querySelector('.recorded') ? 'the task' : document.querySelector('.session-head .title')?.textContent");
		await run("[...document.querySelectorAll('button')].find((each) => each.textContent.includes('Ideas to start with')).click()");
		await browser.until("document.querySelector(\"[aria-label='Look at a finished one']\")");
		await run("{ const eye = document.querySelector(\"[aria-label='Look at a finished one']\"); eye.click(); eye.click(); }");
		await browser.frame();
		expect(asked).toBe(1);
		await run(`${row("Loans end a day late")}.click()`);
		await browser.until("document.querySelector('.session-head .title')?.textContent === 'Loans end a day late'");
		give();
		await wait(100);
		expect(await shown()).toBe("Loans end a day late");
	});

	inPage("with the real engine: Undo is there as long as it is possible, also after a reload, and brings the files and the chat back", async () => {
		const data = join(tempFolder(), ".arbor"), folder = tempFolder();
		mkdirSync(join(data, "connect"), { recursive: true });
		// The system's place for keys is not for tests.
		writeFileSync(join(data, "connect", "vault-key.json"), JSON.stringify({ in: "file", key: Buffer.alloc(32, 7).toString("base64") }));
		writeFileSync(join(data, "connect", "mcp.json"), '{"mcpServers":{}}');
		const write = (content: string) => ({ calls: [{ name: "write", args: { file_path: "a.txt", content } }] });
		const models = madeUpModels([write("one"), { text: "The first." }, write("two\nmore"), { text: "The second." }, { text: "The third." }]);
		const arbor = await openArbor(
			{ data, files: (part) => join(import.meta.dirname, "..", part, "files"), openLink: async () => {} },
			{ models: () => models, openConnect, openTools, openExtras, openEngine },
		);
		expect(arbor.problems).toEqual([]);
		const { backend } = arbor;
		await backend.saveProvider({ ...PROVIDER, id: "" }, {});
		await backend.models(PROVIDER.id, true);
		const { id } = await backend.create({ folder, title: "Undo it", model: { provider: PROVIDER.id, model: MODEL.id }, asking: "bypass" });
		const turn = async (text: string) => {
			await backend.send(id, { text, files: [] });
			for (let time = 0; (await backend.sessions()).find((one) => one.id === id)?.state !== "idle"; time++) {
				if (time > 200) throw new Error("The turn doesn't end.");
				await wait(50);
			}
		};
		const file = () => readFileSync(join(folder, "a.txt"), "utf8");
		const web = await startWeb(arbor, { version: "5.0.0", folder, port: 0, files: pageFolder(), browser: null });
		const undo = "[...document.querySelectorAll('.long-row .button')].find((each) => each.textContent.trim() === 'Undo')";
		const chat = "document.querySelector('.long-list').textContent";
		const restore = async (what: string) => {
			await run("[...document.querySelectorAll('.mine [aria-label=\"This message\"]')].at(-1).click()");
			await browser.until("document.querySelector('[role=menu]')");
			await run("[...document.querySelectorAll('[role=menuitem]')].find((each) => each.textContent.startsWith('Rewind')).click()");
			await goBack(what);
			await browser.until(`!document.querySelector('.rewind') && ${undo}`);
		};
		try {
			await turn("Write one");
			await turn("Write two");
			expect(file()).toBe("two\nmore");
			await browser.open(web.address, "document.querySelector('.tree > .row')");
			await run("[...document.querySelectorAll('.sessions .row, .sessions .row *')].find((each) => each.textContent === 'Undo it').click()");
			await browser.until(`document.querySelector('.long-list') && ${chat}.includes('The second.')`);

			// What the session changed is asked for anew each time, though it hasn't worked since.
			const changed = (lines: string) => browser.until(`document.querySelector('.beside').textContent.trim() === '1 changed file+${lines}'`);
			await changed("2");
			await restore("Chat and files");
			expect(file()).toBe("one");
			await changed("1");
			expect(await run(`[${chat}.includes('The second.'), ${chat}.includes('as they were before the message')]`)).toEqual([false, true]);
			await run("window.before = true; location.reload()").catch(() => {});
			await browser.until(`!window.before && ${undo}`);
			await run(`${undo}.click()`);
			await browser.until(`${chat}.includes('The second.') && ${chat}.includes('Undone:')`);
			await changed("2");
			expect(file()).toBe("two\nmore");

			// Only the chat: the file stays as it is, and the chat goes on from there.
			await restore("Only the chat");
			expect([file(), await run(`${chat}.includes('The second.')`)]).toEqual(["two\nmore", false]);
			await turn("Go on");
			await browser.until(`${chat}.includes('The third.')`);
		} finally {
			await web.close().catch(() => {});
			await browser.open("about:blank", "true");
			await arbor.close();
		}
	}, 60_000);

	inPage("with the real engine: a sign-in typed in the browser is kept, the model signs in with it, and has neither the name nor the password", async () => {
		const data = join(tempFolder(), ".arbor"), folder = tempFolder();
		mkdirSync(join(data, "connect"), { recursive: true });
		// The system's place for keys is not for tests.
		writeFileSync(join(data, "connect", "vault-key.json"), JSON.stringify({ in: "file", key: Buffer.alloc(32, 7).toString("base64") }));
		writeFileSync(join(data, "connect", "mcp.json"), '{"mcpServers":{}}');
		// Edge looks for this folder in the user's home, and the tests' home is empty.
		mkdirSync(join(homedir(), "AppData/Local"), { recursive: true });
		const [user, password] = ["mira-of-the-shop", "made-up !word(7)"];
		const sent: string[] = [];
		const shop = createServer(async (ask, answer) => {
			let body = "";
			for await (const piece of ask) body += piece;
			if (ask.method === "POST") sent.push(body);
			const inside = ask.method === "POST" ? "<p>Welcome in" : "<form method=post action='/in'><input name=user autofocus onfocus='document.title = 1'><input type=password name=word><button>Sign in</button></form>";
			answer.writeHead(200, { "content-type": "text/html" }).end(`<!doctype html><title>Shop</title>${inside}`);
		});
		await new Promise<void>((done) => shop.listen(0, "127.0.0.1", done));
		const { port } = shop.address() as AddressInfo;
		const site = `http://localhost:${port}`;
		const call = (name: string, args: object) => ({ calls: [{ name, args }] });
		const models = madeUpModels([
			call("browser_open", { url: `${site}/` }), call("browser_act", { action: "fill" }), call("browser_open", { url: `http://127.0.0.1:${port}/` }),
			call("browser_act", { action: "fill" }), call("vault_list", {}), { text: "Done." },
			call("browser_open", { url: `${site}/` }), call("browser_act", { action: "fill" }), { text: "Again." },
			call("browser_open", { url: `${site}/` }), call("browser_act", { action: "fill" }), { text: "Not now." },
		]);
		const arbor = await openArbor(
			{ data, files: (part) => join(import.meta.dirname, "..", part, "files"), openLink: async () => {} },
			{ models: () => models, openConnect, openTools, openExtras, openEngine },
		);
		const web = await startWeb(arbor, { version: "5.0.0", folder, port: 0, files: pageFolder(), browser: (address) => browser.open(address, "document.querySelector('.screen, .sheet')") });
		try {
			expect(arbor.problems).toEqual([]);
			const { id: tab } = await arbor.browser.open(`${site}/`);
			await web.open({ page: "browser", id: tab });
			await browser.until("document.querySelector('.stage img')?.complete");
			while ((await arbor.browser.pages())[0].title !== "1") await wait(50);
			await run("document.querySelector('.stage textarea').focus()");
			for (const key of [...user, "Tab", ...password, "Enter"]) await browser.key(key);
			await browser.until("document.querySelector('.offer')", 15_000);
			expect(await run("document.querySelector('.offer > span').textContent")).toBe(`Keep your sign-in ${user} for ${site} in your vault?`);
			expect((await arbor.vault.list()).filter(({ kind }) => kind === "login")).toEqual([]);
			await run("[...document.querySelectorAll('.offer .button')].find((each) => each.textContent === 'Keep').click()");
			await browser.until("!document.querySelector('.offer')");
			await web.open({ page: "vault" });
			await browser.until(`[...document.querySelectorAll('.row')].some((each) => each.textContent.includes('localhost:${port}') && each.textContent.includes('${user}'))`);

			const { backend } = arbor;
			await backend.saveProvider({ ...PROVIDER, id: "" }, {});
			await backend.models(PROVIDER.id, true);
			const { id } = await backend.create({ folder, title: "Sign in", model: { provider: PROVIDER.id, model: MODEL.id }, asking: "bypass" });
			const comesTo = async (state: string) => {
				for (let time = 0; (await backend.sessions()).find((one) => one.id === id)?.state !== state; time++) {
					if (time > 600) throw new Error(`It never came to this: ${state}`);
					await wait(50);
				}
			};
			await backend.send(id, { text: "Sign in at the shop", files: [] });
			await comesTo("idle");
			const form = new URLSearchParams({ user, word: password }).toString();
			expect(sent).toEqual([form, form]);
			const read = JSON.stringify([models.requests, (await backend.open(id)).items]);
			for (const seen of [`localhost-${port}`, "Welcome in", `The vault has no sign-in for http://127.0.0.1:${port}`]) expect(read).toContain(seen);
			for (const hidden of [user, password, encodeURIComponent(password), form]) expect(read).not.toContain(hidden);
			const [entry] = (await arbor.vault.list()).filter(({ kind }) => kind === "login");
			expect((await arbor.vault.log(null, entry.name)).map(({ did, who, to, session }) => [did, who, to, session])).toEqual([
				["read", "the browser", site, id], ["added", "the browser", "", null],
			]);

			// Once it asks each time, it does so in Bypass too, and only the user's own press is a yes.
			await run(`[...document.querySelectorAll('.row')].find((each) => each.textContent.includes('${user}')).querySelector("[aria-label='Change it']").click()`);
			await browser.until("document.querySelector('dialog [role=switch]')");
			await browser.click("dialog [role=switch]");
			await press("Save", "document.querySelector('dialog')");
			await browser.until("!document.querySelector('dialog') && document.body.textContent.includes('asks each time')");
			const answers = async (words: string) => {
				await backend.send(id, { text: "Once more", files: [] });
				await comesTo("waitsForYou");
				await web.open({ page: "chat", session: id });
				await browser.until("document.querySelector('.ask')");
				expect(await run("document.querySelector('.ask').textContent")).toContain(`The browser wants its user, password for ${site}.`);
				for (const key of ["Enter", "Ctrl+Enter"]) await browser.key(key);
				await browser.rest();
				expect([sent.length, await run("!!document.querySelector('.ask')")]).toEqual([words === "Use it" ? 2 : 3, true]);
				await run(`[...document.querySelectorAll('.ask .button')].find((each) => each.textContent === '${words}').click()`);
				await comesTo("idle");
			};
			await answers("Use it");
			expect(sent).toEqual([form, form, form]);
			await answers("Don't".replace("'", "\\'"));
			expect(sent).toHaveLength(3);
			const heard = JSON.stringify([models.requests, (await backend.open(id)).items]);
			expect(heard).toContain("The user didn't allow the use");
			for (const hidden of [user, password, "You chose to be asked", "waitsForYou"]) expect(heard).not.toContain(hidden);
		} finally {
			await web.close().catch(() => {});
			await browser.open("about:blank", "true");
			await arbor.close();
			shop.closeAllConnections();
			shop.close();
		}
	}, 90_000);

	inPage("with the real engine: a card goes into a payment form only after the user's press, in Bypass too, and the model has neither number nor code", async () => {
		const data = join(tempFolder(), ".arbor"), folder = tempFolder();
		mkdirSync(join(data, "connect"), { recursive: true });
		writeFileSync(join(data, "connect", "vault-key.json"), JSON.stringify({ in: "file", key: Buffer.alloc(32, 7).toString("base64") }));
		writeFileSync(join(data, "connect", "mcp.json"), '{"mcpServers":{}}');
		mkdirSync(join(homedir(), "AppData/Local"), { recursive: true });
		const [number, code] = ["4000 0012 3456 1234", "907"], digits = number.replaceAll(" ", "");
		const sent: string[] = [];
		const shop = createServer(async (ask, answer) => {
			let body = "";
			for await (const piece of ask) body += piece;
			if (ask.method === "POST") sent.push(body);
			const inside = ask.method === "POST" ? "<p>Paid" : "<form method=post action='/paid'><input name=n autocomplete=cc-number><input name=u autocomplete=cc-exp><input name=c autocomplete=cc-csc><button>Pay</button></form>";
			answer.writeHead(200, { "content-type": "text/html" }).end(`<!doctype html><title>Shop</title>${inside}`);
		});
		await new Promise<void>((done) => shop.listen(0, "127.0.0.1", done));
		const site = `http://localhost:${(shop.address() as AddressInfo).port}`;
		const call = (name: string, args: object) => ({ calls: [{ name, args }] });
		const models = madeUpModels([
			call("browser_open", { url: `${site}/` }), call("browser_act", { action: "fill", text: "blue" }), call("browser_act", { action: "fill", text: "blue" }),
			call("browser_read", { what: "screenshot" }), call("browser_act", { action: "click", target: "Pay" }), { text: "Done." },
		]);
		const arbor = await openArbor(
			{ data, files: (part) => join(import.meta.dirname, "..", part, "files"), openLink: async () => {} },
			{ models: () => models, openConnect, openTools, openExtras, openEngine },
		);
		const web = await startWeb(arbor, { version: "5.0.0", folder, port: 0, files: pageFolder(), browser: (address) => browser.open(address, "document.querySelector('.screen, .sheet')") });
		try {
			expect(arbor.problems).toEqual([]);
			expect(await arbor.vault.add({ label: "Blue", kind: "card", fields: { number, until: "08/29", code } })).toBe("blue");
			const { backend } = arbor;
			await backend.saveProvider({ ...PROVIDER, id: "" }, {});
			await backend.models(PROVIDER.id, true);
			const { id } = await backend.create({ folder, title: "Pay", model: { provider: PROVIDER.id, model: MODEL.id }, asking: "bypass" });
			const state = async () => (await backend.sessions()).find((one) => one.id === id)?.state;
			await backend.send(id, { text: "Buy the seeds", files: [] });
			await web.open({ page: "chat", session: id });
			for (const answer of ["Don\\'t", "Use it"]) {
				await browser.until("document.querySelector('.ask')", 15_000);
				expect(await run("document.querySelector('.ask').textContent")).toMatch(new RegExp(`Blue.*•••• 1234.*The browser wants its number, until, code for ${site}`));
				await browser.key("Enter");
				await browser.rest();
				expect([await state(), sent]).toEqual(["waitsForYou", []]);
				await run(`[...document.querySelectorAll('.ask .button')].find((each) => each.textContent === '${answer}').click()`);
				for (let time = 0; models.requests.length < (answer === "Use it" ? 4 : 3); time++) {
					if (time > 300) throw new Error("The model isn't asked again.");
					await wait(50);
				}
			}
			for (let time = 0; await state() !== "idle"; time++) {
				if (time > 600) throw new Error("The turn doesn't end.");
				await wait(50);
			}
			expect(sent).toEqual([new URLSearchParams({ n: digits, u: "08/29", c: code }).toString()]);
			const read = JSON.stringify([models.requests, (await backend.open(id)).items]);
			for (const seen of ["didn't allow the use", "Nothing was sent", "there is no picture of it", "Paid"]) expect(read).toContain(seen);
			for (const hidden of [number, digits, "4000+0012", `"${code}"`, `=${code}`, "1234"]) expect(read).not.toContain(hidden);
			expect((await arbor.vault.log(null, "blue")).map(({ did, to }) => [did, to])).toEqual([["read", site], ["allowed", site], ["refused", site], ["added", ""]]);
		} finally {
			await web.close().catch(() => {});
			await browser.open("about:blank", "true");
			await arbor.close();
			shop.closeAllConnections();
			shop.close();
		}
	}, 90_000);

	inPage("from Arbor's own server: nothing the page does is held back, and it finds its way back after a break", async () => {
		await openPage(browser, null, "dark", "testing/parts.tsx");
		made = madeUpLibrary({ page: "chat", session: null }, "browser");
		const { shell: _shell, ...core } = made;
		const web = await startWeb(core, { version: "5.0.0", folder: "/made-up/seed-library", port: 0, files: pageFolder(), browser: null });
		const { identifier } = await browser.send("Page.addScriptToEvaluateOnNewDocument", {
			source: "heldBack = []; addEventListener('securitypolicyviolation', (event) => heldBack.push(event.violatedDirective + ' ' + event.blockedURI)); { const Own = WebSocket; WebSocket = class extends Own { constructor(url) { super(url); channel = this; } }; var channel; }",
		});
		try {
			await browser.open(web.address, "document.querySelector('.sessions .row')");
			await browser.click(".sessions [aria-label='Use of models']");
			await browser.until("document.querySelector('.plot > div')");
			expect(await run("heldBack")).toEqual([]);
			await run("window.before = true; channel.close()");
			await browser.until("!window.before && document.querySelector('.plot > div')");
			// What is typed while nobody hears it is there again as well.
			await press("New session", "document.querySelector('.sessions')");
			await browser.until("document.querySelector('.composer textarea')");
			await run(`window.before = true; channel.close();
				document.querySelector(".composer textarea").focus(); document.execCommand("insertText", false, "Typed in the break")`);
			await browser.until("!window.before && document.querySelector('.composer textarea')?.value === 'Typed in the break'");
			expect(await run("sessionStorage.length")).toBe(0);
			await web.close();
			await browser.until("document.querySelector('.notice.bad')?.textContent.includes('Arbor can\\'t be reached')");
			// What is asked now fails at once, and the notice with its button stays.
			await press("New session", "document.querySelector('.sessions')").catch(() => {});
			await browser.rest();
			expect(await run("document.querySelector('.notice.bad').textContent")).toContain("Load it again");
		} finally {
			await browser.send("Page.removeScriptToEvaluateOnNewDocument", { identifier });
			await web.close().catch(() => {});
			await browser.open("about:blank", "true");
		}
	});

	inPage("what is drawn on a file's icon can be made out on its colour, in light and dark", async () => {
		const names = "yellow orange red rust brown olive green teal sky blue purple pink grey ink".split(" ");
		for (const theme of ["light", "dark"]) {
			await parts(theme);
			const poor = await run(`(() => {
				const probe = document.body.appendChild(document.createElement("i"));
				const light = (name) => (probe.style.color = "var(--file-" + name + ")", getComputedStyle(probe).color).match(/[\\d.]+/g).slice(0, 3)
					.map((each) => (each /= 255) <= 0.04045 ? each / 12.92 : ((each + 0.055) / 1.055) ** 2.4).reduce((sum, each, at) => sum + each * [0.2126, 0.7152, 0.0722][at], 0);
				const contrast = (one, other) => { const [low, high] = [light(one), light(other)].sort((a, b) => a - b); return (high + 0.05) / (low + 0.05); };
				return ${JSON.stringify(names)}.map((name) => [name, contrast(name === "yellow" ? "dark" : "on", name)]).filter(([, enough]) => !(enough >= 3));
			})()`);
			expect([theme, poor]).toEqual([theme, []]);
		}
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
		for (const theme of Object.keys(THEMES)) {
			const places: Place[] = [
				...["late", "done", "spring", null].map((session): Place => ({ page: "chat", session })),
				...["Models", "Approvals", "Browser", "MCP servers"].map((at): Place => ({ page: "settings", at })),
				{ page: "sessions" }, { page: "stats", session: "late" }, { page: "stats", session: null }, { page: "vault" }, { page: "memory" }, { page: "connectors" }, { page: "schedules" }, { page: "browser", id: null }, { page: "files", folder: null }, { page: "history" }, { page: "notices" }, { page: "news" }, { page: "guide" },
			];
			for (const place of [null, ...places]) {
				await (place ? openAt(place, undefined, theme) : parts(theme));
				expect({ theme, place, poor: await run(poor) }).toEqual({ theme, place, poor: [] });
			}
		}
		// Some 180 pages: half a second for each on a busy computer.
	}, 180_000);

	const box = "document.querySelector('.long-list > [tabindex]')";
	const toEnd = `${box}.scrollHeight - ${box}.clientHeight - ${box}.scrollTop`;
	/** Which row is at the upper edge, and where it is. */
	const first = () =>
		run<{ row: string; text: string; at: number }>(`(() => { const top = ${box}.getBoundingClientRect().top;
			const row = [...document.querySelectorAll(".long-row")].find((each) => each.getBoundingClientRect().bottom > top + 1);
			return { row: row.getAttribute("aria-posinset"), text: row.textContent.slice(0, 30), at: Math.round(row.getBoundingClientRect().top - top) }; })()`);

	/** A session of this many items that is being answered, and the next piece of its answer. */
	const long = async (rows: number, set?: (program: MadeUpLibrary) => void) => {
		await open("done", (program) => {
			set?.(program);
			program.chats.done = longChat(rows);
			program.update("done", { state: "working" });
		});
		written = 0;
	};
	let written = 0;
	const text = ANSWER.repeat(6);
	const size = Math.ceil(text.length / 300);
	const piece = async () => {
		if (written === 0) made.change("done", { type: "add", item: { ...say(""), id: 1_000_000, at: 0 } as Item });
		made.change("done", { type: "more", id: 1_000_000, text: text.slice(written, (written += size)) });
		await browser.frame();
	};

	inPage("a long list draws few rows, follows its end, and lets the reader go", async () => {
		await long(10_000);
		expect(await run("document.querySelectorAll('.long-row').length")).toBeLessThan(80);
		expect(await run<number>(toEnd)).toBeLessThan(2);
		for (let count = 0; count < 20; count++) {
			await piece();
			expect(await run<number>(toEnd)).toBeLessThan(2);
		}
		await browser.wheel(".long-list", -400);
		await browser.until("document.querySelector('[aria-label=\"To the end\"]')");
		await browser.run("new Promise((done) => setTimeout(done, 300))");
		const before = await first();
		for (let count = 0; count < 20; count++) {
			await piece();
		}
		expect(await first()).toEqual(before);
		// Reached by the keyboard, too, which then is on the session.
		await run("document.querySelector('.to-end button').focus()");
		expect(await focused()).toBe("To the end, something new is there");
		await browser.key("Enter");
		await browser.frame();
		expect([await run("document.querySelector('.to-end')"), await focused()]).toEqual([null, "Session"]);
		expect(await run<number>(toEnd)).toBeLessThan(2);
	}, 20_000);

	inPage("the way to the end: at once when the end is out of sight, a dot for what is new, and a question by its name", async () => {
		const way = () => run<string | undefined>("document.querySelector('.to-end button')?.ariaLabel");
		const dot = () => run<boolean>("Boolean(document.querySelector('.to-end .dot'))");
		await long(2000);
		expect(await way()).toBeUndefined();
		await browser.wheel(".long-list", -60);
		await browser.until("document.querySelector('.to-end')");
		expect([await way(), await dot()]).toEqual(["To the end", false]);
		// What is opened or changed further up is nothing new.
		await run("document.querySelector('.long-row [aria-expanded]')?.click()");
		await browser.rest();
		expect(await dot()).toBe(false);
		await piece();
		expect([await way(), await dot()]).toEqual(["To the end, something new is there", true]);
		await browser.click(".to-end button");
		await browser.rest();
		expect(await way()).toBeUndefined();
		// It follows again, and what was seen is not new any more.
		for (let count = 0; count < 5; count++) await piece();
		expect(await run<number>(toEnd)).toBeLessThan(2);
		await browser.wheel(".long-list", -200);
		await browser.until("document.querySelector('.to-end')");
		expect(await dot()).toBe(false);

		await open("late");
		await run(`${box}.scrollTop = 0`);
		await browser.size(1000, 420);
		await browser.rest();
		await run(`${box}.scrollTop = 0`);
		await browser.until("document.querySelector('.to-end button')?.textContent === 'Waiting for you'");
		await browser.click(".to-end button");
		await browser.rest();
		expect([await run<number>(toEnd) < 2, await run("document.querySelector('.to-end')")]).toEqual([true, null]);
		await browser.size(1000, 800);
	});

	inPage("what the reader looks at stays when something above it changes", async () => {
		await long(2000);
		await run(`${box}.scrollTop = 30000`);
		await browser.frame();
		await browser.frame();
		const before = await first();
		// A row that is drawn, just above the edge, grows.
		await run(`(() => { const top = ${box}.getBoundingClientRect().top;
			const above = [...document.querySelectorAll(".long-row")].filter((each) => each.getBoundingClientRect().bottom < top);
			above.at(-1).firstChild.style.paddingBottom = "137px"; })()`);
		await browser.frame();
		await browser.frame();
		expect(await first()).toEqual(before);
	});

	inPage("older items come in above as one scrolls up, and what is read stays where it is", async () => {
		// The answer waits until what is read is known.
		let answer = () => {};
		await long(10_500, (program) => {
			const { older } = program.backend;
			program.backend = { ...program.backend, older: async (...given) => (await new Promise<void>((done) => (answer = done)), older(...given)) };
		});
		const asked = () => made.calls.filter(([call]) => call === "backend.older").length;
		await run(`${box}.scrollTop = 300`);
		await browser.until("document.querySelector('.long-row').ariaPosInSet === '1'");
		await wait(300);
		const before = await first();
		expect(asked()).toBe(0);
		answer();
		await browser.rest();
		expect(asked()).toBe(1);
		const after = await first();
		expect([after.text, after.at, Number(after.row) - Number(before.row)]).toEqual([before.text, before.at, 200]);
	}, 20_000);

	inPage("the session stays at its end when something above the message box opens, closes or comes", async () => {
		await open("spring");
		expect(await run<number>(toEnd)).toBeLessThan(2);
		const height = () => run<number>(`${box}.clientHeight`);
		const before = await height();
		for (let time = 0; time < 2; time++) {
			await browser.click(".beside button[aria-expanded]");
			await browser.rest();
			expect(await run<number>(toEnd)).toBeLessThan(2);
			if (time) expect(await height()).toBe(before);
			else expect(await height()).toBeLessThan(before - 60);
		}
		made.update("spring", { queued: [], jobs: [] });
		await browser.rest();
		expect(await run<number>(toEnd)).toBeLessThan(2);
	});

	inPage("how much the chat shows: chosen under it, one line for several steps, and what a question asks is never folded", async () => {
		const lines = () => run<string[]>("[...document.querySelectorAll('.summed')].map((each) => each.textContent)");
		const name = () => run<string>("document.querySelector('button.shows').textContent");
		const pick = async (label: string) => {
			await browser.click("button.shows");
			await browser.until("document.querySelector('[role=menu]')");
			await run(`[...document.querySelectorAll('[role=menu] .item .cut')].find((each) => each.firstChild.textContent === ${JSON.stringify(label)}).closest("button").click()`);
			await browser.rest();
		};
		await open("late");
		expect([await name(), await lines()]).toEqual(["Steps", []]);
		await pick("Simple");
		expect(lastCall(made, "backend.set")).toEqual(["look.shows", []]);
		expect([await name(), await lines()]).toEqual(["Simple", ["Read 3 files, searched the files", "Changed a file"]]);
		// The command that waits for a yes stands there as it is, and the speeds are gone.
		expect(await run("document.querySelector('.ask .command').textContent")).toBe("npm test -- test/due.test.ts");
		expect(await run("document.querySelector('.speeds b')")).toBeNull();
		expect(await run<number>(toEnd)).toBeLessThan(2);
		// By the keyboard it opens at its place, and what comes stays beside it.
		await run("document.querySelector('.summed').closest('button').focus()");
		await browser.key("Enter");
		await browser.rest();
		expect(await run("[...document.querySelectorAll('.step-line .verb')].map((each) => each.textContent)")).toEqual(["Read 3 files, searched the files", "Thought", "Read", "Changed a file"]);
		expect(await run("[...document.querySelectorAll('.step-line')][2].textContent")).toBe("Read3 files, searched the files");
		expect(await run("document.activeElement.ariaExpanded")).toBe("true");
		await browser.key("Enter");
		await browser.rest();
		expect(await run("document.querySelectorAll('.step-line').length")).toBe(2);
		// One part more is a choice of one's own.
		await pick("Changes in files");
		expect([await name(), lastCall(made, "backend.set"), await run("document.querySelectorAll('.change').length > 0")]).toEqual(["Own", ["look.shows", ["changes"]], true]);
		await pick("Everything");
		expect([await name(), await lines()]).toEqual(["Everything", []]);

		// A line that is cut has all its words in a tip, also for the keyboard; one that isn't has none. What was sent stands in front.
		const tip = async (sent: string) => {
			await open("late", (program) => {
				program.values["look.shows"] = [];
				program.chats.late = numbered([command("make"), command(`curl -T a ${sent}`, { to: [sent] }), command("npm test")]);
			});
			const line = "document.querySelector('.summed').closest('button')";
			await browser.key("Tab");
			await run(`${line}.focus()`);
			await browser.rest();
			return [await run(`${line}.textContent`), await run("document.querySelector('.tip')?.textContent ?? null")];
		};
		const long = `${"a-long-name.".repeat(20)}example.com`;
		expect(await tip("example.com")).toEqual(["Sent data to example.com, ran 2 commands, ran the test command, it ended without an error", null]);
		const whole = `Sent data to ${long}, ran 2 commands, ran the test command, it ended without an error`;
		expect(await tip(long)).toEqual([whole, whole]);

		await open("done", (program) => (program.values["look.shows"] = []));
		made.update("done", { state: "working" });
		made.change("done", { type: "add", item: { ...command("npm test", { state: "running" }), id: 800, at: Date.now() } as Item });
		await browser.rest();
		expect((await lines()).at(-1)).toBe("Running a command");
		made.change("done", { type: "set", id: 800, fields: { state: "failed", took: 900 } });
		await browser.rest();
		expect((await lines()).at(-1)).toBe("One command failed");

		// The same in the settings.
		await openAt({ page: "settings", at: "Look" });
		expect(await run("document.querySelector('.shows-control [aria-checked=true]').textContent")).toBe("Steps");
		await run("document.querySelector('.shows-control [role=radio]').click()");
		await browser.rest();
		expect(lastCall(made, "backend.set")).toEqual(["look.shows", []]);
		expect(await run("[...document.querySelectorAll('.shows-control [role=switch]')].map((each) => each.ariaChecked)")).toEqual(["false", "false", "false"]);
	});

	inPage("the context has a switch that no view changes; off, a bar without a number comes when it is nearly full", async () => {
		let results = 37_100;
		await open("done", (program) => {
			program.values["look.shows"] = [];
			program.backend.context = async () => ({ window: 200_000, compactAt: 180_000, least: 0, stays: 0, mostStays: 0, parts: { system: 3000, rules: 0, tools: 0, user: 0, answers: 0, results, media: 0, summary: 0 } });
		});
		const fill = () => run<string | null>("(() => { const fill = document.querySelector('.composer .fill'); return fill && (fill.querySelector('[role=progressbar]') ? 'bar ' : '') + fill.textContent; })()");
		const pick = async (words: string) => {
			await run("document.querySelector('.shows[aria-haspopup]').click()");
			await browser.until("document.querySelector('[role=menu]')");
			await run(`[...document.querySelectorAll("[role=menu] .item")].find((each) => each.textContent.startsWith(${JSON.stringify(words)})).click()`);
			await browser.rest();
		};
		expect(await fill()).toBe("bar 40k");
		await pick("Context: how full it is");
		expect([lastCall(made, "backend.set"), await fill()]).toEqual([["look.context", false], null]);
		await pick("Everything");
		expect([await fill(), await run("document.querySelector('.shows[aria-haspopup]').textContent")]).toEqual([null, "Everything"]);
		// The limit is at 90 percent: from 85 on it shows.
		for (const [tokens, now] of [[166_000, null], [168_000, "bar "]] as const) {
			results = tokens;
			made.update("done", { state: tokens === 166_000 ? "working" : "idle" });
			await browser.rest();
			expect(await fill()).toBe(now);
		}
		await openAt({ page: "settings", at: "Look" });
		expect(await run("[...document.querySelectorAll('[role=switch]')].find((each) => each.labels?.[0]?.textContent.startsWith('Context: how full it is'))?.ariaChecked")).toBe("true");
	});

	inPage("Esc closes what a press has opened, wherever the keyboard is, and its button has the keyboard then", async () => {
		const at = () => run<unknown[]>("[document.querySelectorAll('.float:popover-open:not(.tip)').length, document.activeElement.closest('button')?.matches('.fill, .composer .choice') ?? false]");
		await open("done", (program) => program.update("done", { state: "working" }));
		for (const inside of ["document.querySelector('.fill')", "document.querySelector('.uses input')", "document.querySelector('.composer textarea')", "null"]) {
			await browser.click(".fill");
			await browser.until("document.querySelector('.uses')");
			await run(`${inside} ? ${inside}.focus() : document.activeElement.blur()`);
			await browser.key("Escape");
			await browser.rest();
			expect([inside, await at()]).toEqual([inside, [0, true]]);
		}
		// Of a list that has the keyboard, and when its button has it again.
		for (const inside of ["", "document.querySelector('.composer .choice').focus()"]) {
			await browser.click(".composer .choice");
			await browser.until("document.querySelector('.float [role=option]')");
			await run(inside);
			await browser.key("Escape");
			await browser.rest();
			expect([inside, await at()]).toEqual([inside, [0, true]]);
		}
		// None of them was for the session, which works on.
		expect(lastCall(made, "backend.stop")).toBeUndefined();
	});

	inPage("a session gets a limit of its own by a press or typed, and loses it by a press", async () => {
		await open("done");
		const card = () => run<string>("document.querySelector('.uses').textContent");
		const type = async (text: string) => {
			await browser.click(".uses .own-limit input");
			await browser.type(text);
			await browser.key("Enter");
			await browser.rest();
		};
		const picked = () => run<string[]>("[...document.querySelectorAll('.own-limit [role=radio]')].map((each) => (each.ariaChecked === 'true' ? '+' : '') + each.textContent)");
		await browser.click(".fill");
		expect(await picked()).toEqual(["+Default", "50k", "100k", "150k"]);
		expect(await card()).toContain("At 180k the older part is made shorter.");
		await press("100k", "document.querySelector('.uses')");
		await browser.rest();
		expect(lastCall(made, "backend.change")).toEqual(["done", { limit: 100_000 }]);
		expect([await picked(), (await card()).includes("At 100k the older part is made shorter, as you chose for this session.")]).toEqual([["Default", "50k", "+100k", "150k"], true]);
		// A share of the window; the field is empty again for the next one.
		await type("25%");
		expect([lastCall(made, "backend.change"), await run("document.querySelector('.uses .own-limit input').value")]).toEqual([["done", { limit: 50_000 }], ""]);
		// It holds 66k by now, and nothing goes by the change alone.
		expect(await card()).toContain("The older part leaves with your next message.");
		await type("20");
		expect(await card()).toContain("At 44k the older part is made shorter. The 20k that you chose is too little to work with here.");
		await type("many");
		expect([lastCall(made, "backend.change"), (await card()).includes("A number of tokens, such as 120k")]).toEqual([["done", { limit: 20_000 }], true]);
		await press("Default", "document.querySelector('.uses')");
		await browser.rest();
		expect([lastCall(made, "backend.change"), await picked()]).toEqual([["done", { limit: null }], ["+Default", "50k", "100k", "150k"]]);

		// What becomes of the older part is a choice of its own, and this session's alone.
		const ways = () => run<string[]>("[...document.querySelectorAll('.own-way [role=radio]')].map((each) => (each.ariaChecked === 'true' ? '+' : '') + each.textContent)");
		expect([await ways(), (await card()).includes("The model writes a summary of it")]).toEqual([["+Summary", "Slide"], true]);
		await press("Slide", "document.querySelector('.uses')");
		await browser.rest();
		expect(lastCall(made, "backend.change")).toEqual(["done", { whenFull: "slide" }]);
		expect([await ways(), (await card()).includes("the model can look it up")]).toEqual([["Summary", "+Slide"], true]);

		// A window that is too small for one: nothing to choose, but one from before can be taken away.
		const small = (limit: number | null) => open("done", (program) => {
			program.update("done", { limit });
			program.backend.context = async () => ({ window: 32_000, compactAt: 27_000, least: 0, stays: 0, mostStays: 0, parts: { system: 3000, rules: 0, tools: 0, user: 0, answers: 0, results: 0, media: 0, summary: 0 } });
		});
		await small(null);
		await browser.click(".fill");
		expect(await run("document.querySelector('.own-limit')")).toBeNull();
		await small(60_000);
		await browser.click(".fill");
		expect([await picked(), (await card()).includes("The limit of 60k doesn't count now"), await run("document.querySelector('.uses .own-limit input')")]).toEqual([["Default"], true, null]);
	});

	inPage("the context's line has two grips: where the older part leaves, and how much stays then", async () => {
		await open("done");
		await browser.click(".fill");
		await browser.until("document.querySelector('.grips .stays')");
		const words = () => run<string>("document.querySelector('.uses .stays:not(input)').textContent");
		expect(await words()).toMatch(/^Of the chat's end 30k stay word for word then/);
		const changes = () => made.calls.filter(([call]) => call === "backend.change").map(([, , change]) => change);
		const key = async (grip: string, name: string, times = 1) => {
			await run(`document.querySelector('.grips .${grip}').focus()`);
			for (let time = 0; time < times; time++) await browser.key(name);
			await browser.rest();
		};
		await key("stays", "ArrowRight");
		expect([changes(), (await words()).includes("31k stay")]).toEqual([[{ stays: 31_000 }], true]);
		// Not beyond what can stay, and no limit below what is needed.
		await key("stays", "End");
		expect(changes().at(-1)).toEqual({ stays: 45_000 });
		await key("limit", "Home");
		expect(changes().at(-1)).toEqual({ limit: 44_000 });
		await press("Default", "document.querySelector('.uses .stays:not(input)')");
		await browser.rest();
		expect([changes().at(-1), (await words()).includes("30k stay"), (await words()).includes("Default")]).toEqual([{ stays: null }, true, false]);
	});

	inPage("beside the model stands how much it thinks: its own levels only, on or off where it has no more, nothing where it doesn't", async () => {
		const levels = async (thinking: ModelInfo["thinking"]) => {
			await open("done", (program) => {
				// Another made-up program's: its own would ask itself.
				const { backend } = madeUpLibrary({ page: "chat", session: "done" });
				program.backend.models = async (id, fresh) => (await backend.models(id, fresh)).map((model) => ({ ...model, thinking }));
			});
			await browser.rest();
		};
		const level = "document.querySelector('.composer .level')";
		await levels(["off", "low", "max"]);
		await browser.click(".composer .level .choice");
		await browser.until("document.querySelector('.float [role=option]')");
		expect(await run("[...document.querySelectorAll('.float [role=option]')].map((each) => each.textContent)")).toEqual(["Thinks as it likes", "Doesn't think", "Thinks a little", "Thinks most"]);
		await browser.key("Escape");
		await levels(["off", "high"]);
		await run(`${level}.querySelector('[role=switch]').click()`);
		expect(lastCall(made, "backend.change")).toEqual(["done", { thinking: "off" }]);
		await levels([]);
		expect(await run(`${level}`)).toBeNull();
	});

	inPage("under the chat stands how long the last turn took, with the times and speeds", async () => {
		const status = () => run<string>("document.querySelector('.speeds .status').textContent");
		await open("done", (program) => program.update("done", { updated: Date.now() - 3_600_000, ended: Date.now() - 250_000 }));
		expect(await status()).toBe("Done 4 min ago, took 3:20");
		made.update("done", { state: "working" });
		await browser.rest();
		expect(await status()).toBe("Works, Esc stops");
		made.update("done", { state: "failed", turn: 9000 });
		await browser.rest();
		expect(await status()).toBe("Failed, took 9 s");
		await made.backend.set("look.shows", []);
		await browser.rest();
		expect(await status()).toBe("Failed");
		// From an Arbor before it was counted: only the beginning is known.
		await open("slow");
		expect(await status()).toBe("Done 2 h ago");
	});

	inPage("the place in the chat stays when it shows more or less", async () => {
		await open("done", (program) => {
			program.chats.done = Array.from({ length: 40 }, (_, turn): Item[] => [
				{ type: "text", id: turn * 10 + 1, at: 0, text: `Answer ${turn}. ${"It goes on for some lines. ".repeat(12)}` },
				...Array.from({ length: turn % 5 + 1 }, (_, step) => ({ ...command(`make ${step}`), id: turn * 10 + 2 + step, at: 0 }) as Item),
				{ ...tool("edit", "Edit a.ts", { detail: "@@ -1 +1 @@\n-a\n+b", detailKind: "diff" }), id: turn * 10 + 8, at: 0 } as Item,
			]).flat();
		});
		const box = "document.querySelector('.long-list > [tabindex]')";
		/** Where a row stands, from the upper edge of the list. */
		const where = (words: string) => run<number>(`[...document.querySelectorAll(".long-row")].find((each) => each.textContent.startsWith(${JSON.stringify(words)})).getBoundingClientRect().top - ${box}.getBoundingClientRect().top`);
		const [simple, steps, everything] = [[], ["steps", "changes", "numbers"], ["steps", "commands", "changes", "numbers"]];
		const stays = async (words: string, views: string[][]) => {
			const at = await where(words);
			for (const view of views) {
				await made.backend.set("look.shows", view);
				await browser.rest();
				expect(Math.abs((await where(words)) - at)).toBeLessThan(2);
			}
		};
		await run(`${box}.focus(); ${box}.scrollTop = ${box}.scrollHeight / 2`);
		await browser.rest();
		// The edge is in an answer: that one stays.
		await run(`${box}.scrollTop += ${await where("Answer 22.")} + 10`);
		await browser.rest();
		await stays("Answer 22.", [simple, everything, simple, steps]);
		// It is in a step, which goes: the next answer in sight stays.
		await run(`${box}.scrollTop += ${await where("Answer 23.")} - 60`);
		await browser.rest();
		await stays("Answer 23.", [simple]);
	});

	inPage("Thoughts: one switch opens it in every chat, by hand counts more, and nothing jumps while it is written", async () => {
		const shows = "[role=switch][aria-label='Show what the model thinks']";
		const open = () => run<string[]>("[...document.querySelectorAll('.step-line')].filter((line) => /^Th(ought|inks)/.test(line.textContent)).map((line) => line.ariaExpanded)");
		await openAt({ page: "chat", session: "late" });
		expect([await run(`document.querySelector("${shows}").ariaChecked`), new Set(await open())]).toEqual(["false", new Set(["false"])]);
		await browser.click(shows);
		await browser.rest();
		expect(lastCall(made, "backend.set")).toEqual(["look.thinking", true]);
		expect(new Set(await open())).toEqual(new Set(["true"]));
		expect(await run<number>(toEnd)).toBeLessThan(2);
		// Folded by hand it stays so, whatever the switch says.
		await run("[...document.querySelectorAll('.step-line')].find((line) => line.textContent.startsWith('Thought')).click()");
		await browser.rest();
		expect(await open()).toContain("false");
		await browser.click(shows);
		await browser.rest();
		await browser.click(shows);
		await browser.rest();
		expect(await open()).toContain("false");

		// Another chat, while it thinks at length.
		await openAt({ page: "chat", session: "done" }, (program) => {
			program.values["look.thinking"] = true;
			program.update("done", { state: "working" });
		});
		const at = Date.now();
		made.change("done", { type: "add", item: { type: "thinking", id: 800, at, text: "First of all.\n\n", took: null } });
		await browser.rest();
		const grow = async (count: number) => {
			for (let index = 0; index < count; index++) {
				made.change("done", { type: "more", id: 800, text: index % 8 === 7 ? "that is so.\n\n" : "The month has no such day, " });
				await browser.frame();
			}
		};
		const length = () => run<number>("[...document.querySelectorAll('.thinking')].at(-1).textContent.length");
		const short = await length();
		await grow(100);
		expect(await length()).toBeGreaterThan(short + 2000);
		expect(await open()).toContain("true");
		expect(await run<number>(toEnd)).toBeLessThan(2);
		// What is finished isn't drawn again: only the last paragraph changes.
		await run("drawn = new Set(), new MutationObserver((list) => list.forEach(({ target }) => drawn.add((target.nodeType === 1 ? target : target.parentElement).closest('.thinking p')))).observe([...document.querySelectorAll('.thinking')].at(-1), { subtree: true, childList: true, characterData: true })");
		await grow(6);
		expect(await run<number>("drawn.size")).toBeGreaterThan(0);
		expect(await run<number>("drawn.size")).toBeLessThan(3);
		// Who reads further up is left there, also when it ends.
		await run(`${box}.scrollTop -= 200`);
		await browser.frame();
		const top = await run<number>(`${box}.scrollTop`);
		await grow(30);
		made.change("done", { type: "set", id: 800, fields: { took: 4000 } });
		made.change("done", { type: "add", item: { type: "text", id: 801, at, text: "It is mended." } });
		await browser.rest();
		expect(Math.abs((await run<number>(`${box}.scrollTop`)) - top)).toBeLessThan(2);
		expect(await open()).toContain("true");
	});

	inPage("scrolling up through rows nobody has seen never jumps", async () => {
		await long(3000);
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
		await long(2000);
		await run("document.querySelector('.long-row button').focus()");
		const name = await focused();
		await run(`${box}.scrollTop = 0`);
		await browser.frame();
		expect(await focused()).toBe(name);
	});

	inPage("300 pieces of an answer at the end of 10,000 rows: no frame takes long", async () => {
		await long(10_000);
		// A browser makes a program for its graphics card when it first draws something of a kind, such as the soft edge of a block of code, and the
		// frame waits up to a quarter of a second for it. A user's browser keeps them on the disk, so that is once and for all; this one began with an
		// empty folder. So all that an answer has is drawn once before.
		made.change("done", { type: "add", item: { ...say(""), id: 999_999, at: 0 } as Item });
		for (let from = 0; from < ANSWER.length; from += size) {
			made.change("done", { type: "more", id: 999_999, text: ANSWER.slice(from, from + size) });
			await browser.frame();
		}
		await run("new Promise((done) => setTimeout(done, 500))");
		const watched = run<{ longest: number; middle: number }>(`(async () => {
			const frames = [];
			let last = performance.now();
			globalThis.watching = true;
			while (watching) {
				await new Promise((done) => requestAnimationFrame(done));
				const now = performance.now();
				frames.push(now - last);
				last = now;
			}
			const sorted = frames.sort((a, b) => a - b);
			return { longest: sorted.at(-1), middle: sorted[sorted.length >> 1] };
		})()`);
		await browser.frame();
		for (let count = 0; count < 300; count++) await piece();
		await run("void (watching = false)");
		const took = await watched;
		console.log(`300 pieces: the longest frame ${took.longest.toFixed(1)} ms, the middle one ${took.middle.toFixed(1)} ms`);
		expect(took.longest).toBeLessThan(50);
		expect(await run<number>(toEnd)).toBeLessThan(2);
	}, 30_000);

	inPage("nothing complained", () => expect(browser.complaints).toEqual([]));
});
