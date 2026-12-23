/** The page in a real browser, by keys and mouse, with a made-up program behind it: in the installed Edge or Chrome without a window. Skipped where there is none. */
import { afterAll, beforeAll, describe, expect, test } from "bun:test";
import { Browser, browserPath } from "./browser";
import { openPage } from "./page";
import type { Item, Place } from "../api";
import { ANSWER, lastCall, longChat, type MadeUpLibrary, madeUpLibrary, say } from "./library";
import { THEMES } from "./themes";

const inPage = test.skipIf(!browserPath);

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

	inPage("a secret goes to the vault, and is not kept in the page", async () => {
		await open("key");
		await run("document.querySelector('.ask input').focus()");
		await browser.type("made-up");
		await browser.key("Enter");
		await browser.rest();
		expect(lastCall(made, "backend.answer")?.[2]).toEqual({ type: "secret", value: "made-up" });
		expect(await run("document.documentElement.outerHTML.includes('made-up\"')")).toBe(false);
	});

	inPage("a message goes, one more waits and can be taken back, Esc stops", async () => {
		await open("done");
		await type("And the reminder too");
		await browser.key("Enter");
		await browser.rest();
		expect(lastCall(made, "backend.send")).toEqual(["done", { text: "And the reminder too", files: [] }]);
		expect(await run("[...document.querySelectorAll('.mine')].at(-1).textContent")).toBe("And the reminder too");
		await type("Then the notes");
		await browser.key("Enter");
		await browser.rest();
		expect(await run("document.querySelector('.beside .line-row').textContent")).toBe("NextThen the notes");
		await browser.click("[aria-label='Take it back']");
		await browser.rest();
		expect(await run("document.querySelector('.composer textarea').value")).toBe("Then the notes");
		await browser.key("Escape");
		expect(lastCall(made, "backend.stop")).toEqual(["done"]);
	});

	inPage("a message that didn't go stays in the box, and why is said", async () => {
		await open("done", (program) => (program.fails["backend.send"] = "The server doesn't answer."));
		await type("Once more");
		await browser.key("Enter");
		await browser.rest();
		expect(await run("document.querySelector('[role=alert]').textContent")).toBe("The server doesn't answer.");
		expect(await run("document.querySelector('.composer textarea').value")).toBe("Once more");
		await wait(450);
		expect(made.begins.kept).toEqual({ drafts: { done: { text: "Once more", files: [] } } });
		// The same page again: what wasn't sent is there.
		await openPage(browser, made);
		await browser.rest();
		expect(await run("document.querySelector('.composer textarea').value")).toBe("Once more");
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
		await browser.until("document.querySelectorAll('.float [role=option]').length === 2");
		await browser.key("Escape");
		expect(await run("document.querySelector('.float [role=option]')")).toBeNull();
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

	inPage("back to a message, with its text to change, and Undo", async () => {
		await open("done");
		await run("document.querySelector('.long-list > [tabindex]').scrollTop = 0");
		await browser.rest();
		await browser.click(".mine", "right");
		await browser.until("document.querySelector('[role=menu]')");
		await run("[...document.querySelectorAll('[role=menuitem]')].find((each) => each.textContent === 'Change and send again').click()");
		await browser.rest();
		expect(lastCall(made, "backend.restore")).toEqual(["done", 1, { files: true, chat: true }]);
		expect(await run("document.querySelector('.composer textarea').value")).toMatch(/^Packets borrowed on 31 January/);
		expect(await run("document.querySelectorAll('.long-row').length")).toBe(0);
		await browser.click(".notice .button");
		expect(lastCall(made, "backend.undoRestore")).toEqual(["done"]);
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
		made.brought.push({ text: "Error: no such day", files: ["/made-up/notes.txt"] });
		made.tell({ type: "changed", what: "brought" });
		await browser.rest();
		expect(await typed()).toBe("`src/due.ts:4` is wrong\n\nError: no such day");
		expect(await run("document.querySelectorAll('.composer .file-chip').length")).toBe(1);
	});

	inPage("the first start: server, model and folder, then the message box", async () => {
		await open(null, (program) => ((program.providersNow = []), (program.values = {}), (program.begins.folders = [])));
		expect(await run("document.querySelector('.composer')")).toBeNull();
		await browser.click("button[type=submit]");
		await browser.until("document.querySelector('.start .choice')?.textContent === 'Choose a model'");
		expect(lastCall(made, "backend.saveProvider")?.[0]).toMatchObject({ known: "custom", values: { url: "http://127.0.0.1:8080/v1" } });
		await browser.click(".start .choice");
		await browser.key("Enter");
		await browser.rest();
		expect(made.values["models.default"]).toBe("workshop/birch-coder-30b");
		await browser.click(".start .step.last .button");
		await browser.until("document.querySelector('.composer')");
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
		await openAt({ page: "settings", at: "Models" }, (program) => ((program.providersNow = []), (program.fails["backend.models"] = "Nobody answers at this address.")));
		await browser.click(".settings .title-line .button");
		await browser.until("document.querySelector('dialog button[type=submit]')");
		await browser.click("dialog button[type=submit]");
		await browser.rest();
		expect(await run("document.querySelector('dialog [role=alert]').textContent")).toBe("Nobody answers at this address.");
		await browser.click("dialog button[type=submit]");
		await browser.rest();
		expect(await run("document.querySelector('dialog')")).toBeNull();
		expect(made.calls.filter(([call]) => call === "backend.saveProvider").map(([, provider]) => (provider as { id: string }).id)).toEqual(["", "workshop"]);
	});

	inPage("an MCP server is added by pasting what its page gives, and a tool stops asking", async () => {
		await openAt({ page: "settings", at: "mcp servers" });
		await browser.click(".settings .title-line .button");
		await browser.until("document.querySelector('dialog textarea')");
		await browser.type('{"mcpServers": {"stars": {"command": "npx", "args": ["-y", "star maps"], "env": {"API_KEY": "made-up"}, "timeout": 60}}}');
		await browser.rest();
		expect(await run("[...document.querySelectorAll('dialog :is(input, textarea)')].map((each) => each.value)")).toEqual(['npx -y "star maps"', "stars", "API_KEY=made-up"]);
		await browser.click("dialog .button.go");
		await browser.rest();
		expect(lastCall(made, "mcp.save")).toEqual(["stars", { command: "npx", args: ["-y", "star maps"], env: { API_KEY: "made-up" }, timeout: 60 }, null]);
		await run("document.querySelector('.settings .scrolls .row > button').click()");
		await browser.rest();
		await browser.click("[aria-label='forget: asks before']");
		await browser.rest();
		expect(lastCall(made, "mcp.setAsks")).toEqual(["tides", "forget", false]);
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
				...["Models", "Approvals", "MCP servers"].map((at): Place => ({ page: "settings", at })),
			];
			for (const place of [null, ...places]) {
				await (place ? openAt(place, undefined, theme) : parts(theme));
				expect({ theme, place, poor: await run(poor) }).toEqual({ theme, place, poor: [] });
			}
		}
	}, 90_000);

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
		await browser.click("[aria-label='To the end']");
		await browser.frame();
		expect(await run<number>(toEnd)).toBeLessThan(2);
	}, 20_000);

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
