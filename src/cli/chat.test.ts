import { resolve } from "node:path";
import { afterEach, describe, expect, test } from "bun:test";
import { FOUND, madeUpProgram, MadeUpScreen, madeUpSession, type MadeUpProgram, type Played } from "../testing";
import { main } from "./main";

const WORK = resolve("/work");
let stop: AbortController;
let ended: Promise<number>;
afterEach(async () => {
	stop.abort();
	await ended;
});

async function start(program: MadeUpProgram, args: string[] = [], screen = new MadeUpScreen()): Promise<MadeUpScreen> {
	stop = new AbortController();
	ended = main(["-C", WORK, ...args], async () => ({ program, close: async () => {} }), {
		input: screen.input, output: screen, errors: screen, env: {}, signal: stop.signal, files: "", browser: null,
	});
	await screen.shows("Act · ").catch(() => screen.shows("Plan · "));
	return screen;
}
const later = (ms: number) => new Promise((done) => setTimeout(done, ms));
const hello: Played = ({ text }) => text("Hello there.");
const count = (text: string, part: string) => text.split(part).length - 1;

describe("a session in the terminal", () => {
	test("begins although the settings and the providers can't be read, and names both files", async () => {
		const program = madeUpProgram([hello]);
		const fails = (file: string) => async () => Promise.reject(new Error(`Arbor can't read ${file}: a comma is missing.`));
		Object.assign(program.backend, { settings: fails("settings.json"), providers: fails("providers.json") });
		const screen = await start(program, ["Hi"]);
		await screen.shows("Hello there.");
		await screen.shows("can't read settings.json");
		await screen.shows("can't read providers.json");
	});

	test("begins with the first message, streams, and leaves each line once", async () => {
		const long = `${"many words that take more than a row ".repeat(8)}\n\nالسلام عليكم\n\n- a\n- b`;
		const program = madeUpProgram([async ({ think, tool, text }) => {
			think("hm", 3000);
			await text(long, 1);
			const step = tool({ title: "npm test" });
			step.more("one\ntwo");
			await later(60);
			step.set({ state: "done", took: 1500 });
			tool({ title: "Edit a.ts", state: "failed", output: "No such text.\nLook again." });
			await text("**Done** now.");
		}]);
		const screen = await start(program);
		await screen.shows("What is to be done?");
		expect(program.list).toHaveLength(0);
		screen.press("do it", "\r");
		await screen.shows("two");
		await screen.shows("Done now.");
		await screen.shows("25% of 32.0k full");
		const { text } = screen;
		expect(count(text.replace(/\s+/g, " "), "many words that take more than a row")).toBe(8);
		for (const once of ["› do it", "Thought for 3 s", "السلام عليكم", "- a", "· npm test  2 s", "× Edit a.ts", "  Look again.", "Done now.", "Act · Auto · small"]) expect(count(text, once)).toBe(1);
		expect(text).not.toContain("**");
		expect(program.calls.map(([name]) => name)).toEqual(["create", "send"]);
		expect(program.calls[0][1]).toEqual({ folder: WORK });
		screen.press("\x04");
		expect(await ended).toBe(0);
		expect(screen.raw).toBe(false);
		expect(screen.text.endsWith(`arbor -r ${program.list[0].id} goes on with this session.`)).toBe(true);
		expect(screen.text).not.toContain("Act · Auto");
	});

	test("goes on with the folder's last one, from its last messages on", async () => {
		const program = madeUpProgram([hello]);
		program.list.push(madeUpSession({ id: "old", folder: WORK, updated: 1, state: "idle" }), madeUpSession({ id: "new", folder: WORK, updated: 2, state: "idle" }), madeUpSession({ id: "else", folder: "/other", updated: 3, state: "idle" }));
		const screen = await start(program, ["-c", "--plan"]);
		await screen.shows("Plan · Auto");
		screen.press("go on", "\r");
		await screen.shows("Hello there.");
		expect(program.calls).toEqual([["change", "new", { mode: "plan" }], ["send", "new", { text: "go on", files: [] }]]);
	});

	test("shows the files that a reason names one in a line, also those that take more than a row", async () => {
		const long = `private/${"word ".repeat(20)}end.txt`;
		const why = [`\`rm private/*\`: 7 files would be gone for good\n\nprivate/the minutes of June.txt,\n${long},\nand 5 more`, "Deletes files"];
		const program = madeUpProgram([async ({ ask }) => void (await ask({ title: "rm private/*", ask: { type: "approval", why, again: null } }))]);
		const screen = await start(program);
		screen.press("x", "\r");
		await screen.shows("Deletes files");
		expect(screen.text).toMatch(/gone for good\n\n {2}private\/the minutes of June\.txt,\n {2}private\/word[ word]*\n {4}word[ word]*end\.txt,\n {2}and 5 more\n {2}Deletes files/);
	});

	test("asks, and only a key pressed for it is the answer", async () => {
		const answers: unknown[] = [];
		const program = madeUpProgram([async ({ ask, text }) => {
			const fields = { title: "rm -r out\u202Eside", detail: "rm -r out\u202Eside", detailKind: "command" as const };
			answers.push(await ask({ ...fields, ask: { type: "approval", why: ["Deletes files"], again: "in this session", commands: true } }));
			answers.push(await ask({ title: "second", ask: { type: "approval", why: [], again: null } }));
			answers.push(await ask({ title: "third", ask: { type: "approval", why: [], again: null } }));
			await text("After all.");
		}]);
		const screen = await start(program);
		screen.press("x", "\r");
		await screen.shows("a don't ask again in this session");
		expect(screen.text.replace(/\s+/g, " ")).toContain(`"Don't ask again" lets commands run without a question, but for what can't be undone or leaves this computer. /auto takes it back.`);
		expect(screen.text).toContain("rm -r out<U+202E>side");
		expect(screen.text).toContain("Deletes files");
		screen.press("y", "\r");
		await later(750);
		expect(answers).toHaveLength(0);
		// While something is being written the keys are the box's.
		screen.press("wait", "y");
		await screen.shows("then answer");
		expect(answers).toHaveLength(0);
		screen.press("\x15", "yes");
		await later(30);
		expect(answers).toHaveLength(0);
		screen.press("\x15");
		screen.press("ش");
		await screen.shows(/♦ second/);
		expect(screen.text.match(/lets commands run/g)).toHaveLength(1);
		await later(750);
		screen.press("a");
		await later(30);
		screen.press("r");
		await screen.shows("Why not?");
		await later(20);
		screen.press("too much", "\r");
		await screen.shows(/♦ third/);
		await later(750);
		screen.press("\x1b");
		await screen.shows("After all.");
		expect(answers).toEqual([
			{ type: "approval", yes: true, again: true, words: "" },
			{ type: "approval", yes: false, again: false, words: "too much" },
			{ type: "approval", yes: false, again: false, words: "" },
		]);
	});

	test("Enter is a yes where nothing warns; where something does it says that it is none, and the letter is", async () => {
		const answers: unknown[] = [];
		const program = madeUpProgram([async ({ ask, text }) => {
			answers.push(await ask({ title: "first", ask: { type: "approval", why: ["Runs a command"], again: null } }));
			answers.push(await ask({ title: "second", ask: { type: "approval", why: ["No copy"], again: null, warns: true } }));
			await text("After all.");
		}]);
		const screen = await start(program, ["begin"]);
		await screen.shows(/♦ first/);
		await later(720);
		screen.press("\r");
		await screen.shows(/♦ second/);
		expect(screen.text).not.toContain("Enter is no yes");
		await later(720);
		screen.press("\r");
		await screen.shows("Enter is no yes to this: y yes");
		screen.press("\r");
		await later(30);
		expect(answers).toHaveLength(1);
		screen.press("y");
		await screen.shows("After all.");
		expect(answers).toEqual(Array(2).fill({ type: "approval", yes: true, again: false, words: "" }));
	});

	test("questions and secrets, also of a sub session; a secret is never on the screen", async () => {
		const answers: unknown[] = [];
		const program = madeUpProgram([async ({ ask, sub, text }) => {
			answers.push(await ask({ title: "asks", ask: { type: "question", question: "Which one?", options: ["red", "green"] } }));
			await sub("The helper", async (its) => void answers.push(await its.ask({ title: "asks", ask: { type: "secret", name: "site/key", why: "To sign in" } })));
			await text("Good.");
		}]);
		const screen = await start(program, ["begin"]);
		await screen.shows("2 green");
		await later(720);
		screen.press("2", "\r");
		await screen.shows('(session "The helper")');
		await later(720);
		screen.press("hunter7", "\r");
		await screen.shows("Good.");
		expect(answers).toEqual([{ type: "question", text: "green" }, { type: "secret", value: "hunter7" }]);
		expect(screen.written).not.toContain("hunter7");
	});

	test("private things stand in their question, and /private looks for them", async () => {
		const answers: unknown[] = [];
		const program = madeUpProgram([async ({ ask, text }) => {
			answers.push(await ask({ title: "asks", ask: { type: "question", question: "2 private things would become public.", options: ["Take it out", "Don't send it"], found: FOUND } }));
			await text("Good.");
		}]);
		const screen = await start(program, ["begin"]);
		await screen.shows("src/shop.ts, line 12 (commit a1b2c3d)  the password of “Shop”");
		await screen.shows("2 Don't send it");
		await later(720);
		screen.press("2", "\r");
		await screen.shows("Good.");
		expect(answers).toEqual([{ type: "question", text: "Don't send it" }]);
		screen.press("/private", "\r");
		await screen.shows("Take it out here and on origin");
		screen.press("\r");
		await later(50);
		expect(program.calls.some(([call]) => call === "privacy.fine" || call === "privacy.takeOut")).toBe(false);
	});

	test("the vault's question: Enter is no yes, for a card or a sign-in, and what is said is what the vault says", async () => {
		const answers: unknown[] = [];
		const use = { type: "use" as const, name: "card", label: "The library's card", about: "4242", fields: ["number"], who: "the browser", at: "https://shop.example" };
		const program = madeUpProgram([async ({ ask, text }) => {
			answers.push(await ask({ title: "one", ask: { ...use, kind: "card", each: true } }));
			await text("Then.");
			answers.push(await ask({ title: "two", ask: { ...use, kind: "login", each: false } }));
			await text("Good.");
		}]);
		const screen = await start(program, ["begin"]);
		await screen.shows("Use \"The library's card, 4242\" from the vault on https://shop.example?");
		await screen.shows("in Bypass too");
		await later(720);
		screen.press("\r");
		await screen.shows("Enter is no yes to this: y use it this time");
		expect(answers).toEqual([]);
		screen.press("y");
		await screen.shows("the first time on this site");
		await later(720);
		screen.press("\r");
		await later(50);
		expect(answers).toHaveLength(1);
		screen.press("\x1b");
		await screen.shows("Good.");
		expect(answers).toEqual([{ type: "use", yes: true }, { type: "use", yes: false }]);
	});

	test("a step that asks twice is answered twice, and an answer that comes too late ends nothing", async () => {
		const answers: string[] = [];
		let taken = () => {};
		const program = madeUpProgram([async ({ tool, text }) => {
			const step = tool({ title: "a step" });
			for (const question of ["The first?", "The second?"]) {
				const answered = new Promise<void>((done) => (taken = done));
				step.set({ state: "waits", ask: { type: "question", question, options: [] } });
				await answered;
				step.set({ state: "running", ask: null });
			}
			step.set({ state: "done" });
			await text("Good.");
		}], { backend: { answer: async (_: string, __: number, answer: { text: string }) => {
			answers.push(answer.text);
			taken();
			if (answers.length === 2) throw new Error("Nothing waits for this answer any more.");
		} } });
		const screen = await start(program, ["begin"]);
		for (const [question, answer] of [["The first?", "one"], ["The second?", "two"]]) {
			await screen.shows(question);
			await later(720);
			screen.press(answer, "\r");
		}
		await screen.shows("Nothing waits for this answer");
		await screen.shows("Good.");
		expect(answers).toEqual(["one", "two"]);
	});

	test("Escape stops; Ctrl+C twice leaves", async () => {
		const program = madeUpProgram([async ({ stopped, note }) => {
			await new Promise((done) => stopped.addEventListener("abort", done));
			note("Stopped.");
		}]);
		const screen = await start(program, ["wait"]);
		await screen.shows("Esc stops");
		screen.press("\x1b");
		await screen.shows("Stopped.");
		screen.press("\x03");
		await screen.shows("once more");
		screen.press("\x03");
		expect(await ended).toBe(0);
	});

	test("a Bypass from before a start that isn't read yet doesn't stand there as Auto", async () => {
		const program = madeUpProgram([hello]);
		program.list.push(madeUpSession({ id: "was", title: "Was", state: "idle", folder: WORK, keptBypass: "reading" }));
		const screen = await start(program, ["-r", "was"]);
		await screen.shows("Act · Bypass, still being read");
	});

	test("a new provider that goes with a subscription, too, asks which way after it is chosen, the key first", async () => {
		const one = (id: string, name: string, plan?: string) => ({ id, name, about: "", local: false, keyPage: "", plan, fields: plan ? [{ key: "key", label: "Its key", help: "", default: "", required: true, secret: true, choices: [] }] : [] });
		for (const [keys, known] of [["\r", "shop"], ["\x1b[B\r", "shop-plan"]]) {
			const program = madeUpProgram([hello], { backend: { knownProviders: async () => [one("shop", "Shop", "shop-plan"), one("shop-plan", "Shop, with your subscription")] } });
			const saved: string[] = [];
			program.backend.saveProvider = async (provider) => (saved.push(provider.known), provider);
			const screen = new MadeUpScreen();
			stop = new AbortController();
			ended = main(["-C", WORK, "providers", "add"], async () => ({ program, close: async () => {} }), { input: screen.input, output: screen, errors: screen, env: {}, signal: stop.signal, files: "", browser: null });
			await screen.shows("Providers");
			expect(screen.text).not.toContain("with your subscription");
			screen.press("\r");
			await screen.shows("With a key");
			screen.press(...keys.split(/(?=\r)/));
			if (known === "shop") await screen.shows("Its key"), screen.press("made-up", "\r");
			await screen.shows("is set up.");
			expect(saved).toEqual([known]);
			await ended;
		}
	});

	test("commands: choosing, a wrong name, Bypass only until a new session", async () => {
		const program = madeUpProgram([hello], { workspace: { skills: async () => [{ name: "deploy", about: "a skill" }] } });
		const screen = await start(program);
		screen.press("/nothing", "\r");
		await screen.shows("There is no /nothing.");
		screen.press("/model", "\r");
		await screen.shows("Made up · 32.0k tokens");
		screen.press("sma", "\r");
		await screen.shows("Act · Auto · small");
		screen.press("/bypass", "\r");
		await screen.shows("Act · Bypass");
		screen.press("/new", "\r");
		await screen.shows("A new session");
		await screen.shows("Act · Auto · small");
		// Secure stays in a new one.
		screen.press("/secure", "\r");
		await screen.shows("Act · Secure · small");
		screen.press("/secure browser off", "\r");
		await screen.shows("Act · Secure, no browser · small");
		screen.press("/new", "\r");
		await later(60);
		await screen.shows("Act · Secure, no browser · small");
		screen.press("/auto", "\r");
		await screen.shows("Act · Auto · small");
		screen.press("/dep", "\t");
		await screen.shows("› /deploy");
		screen.press("now", "\r");
		await screen.shows("Hello there.");
		expect(program.calls).toEqual([
			["create", { folder: WORK, asking: "auto", browser: false, model: { provider: "made-up", model: "small" } }],
			["send", program.list[0].id, { text: "/deploy now", files: [] }],
		]);
	});

	test("a yes to any command shows beside Auto, and /auto takes it back; a sub session's is not the one shown", async () => {
		const program = madeUpProgram([async ({ sub, text }) => {
			await sub("The helper", async (its) => void (await its.ask({ title: "ls", ask: { type: "approval", why: ["Runs a command"], again: "in this session", commands: true } })));
			await text("Good.");
		}]);
		program.list.push(madeUpSession({ id: "was", title: "Was", state: "idle", folder: WORK, commands: true }));
		const screen = await start(program, ["-r", "was"]);
		await screen.shows("Act · Auto, commands run");
		screen.press("/auto", "\r");
		await screen.shows(/Act · Auto ·/);
		expect(program.calls).toEqual([["change", "was", { asking: "auto", commands: false }]]);
		screen.press("/auto", "\r");
		await later(30);
		expect(program.calls[1]).toEqual(["change", "was", { asking: "auto" }]);
		screen.press("go", "\r");
		await screen.shows("lets commands run");
		expect(screen.text).not.toContain("/auto takes it back");
	});

	test("a timer that Arbor didn't write is shown whole by /jobs, and only a yes to it lets it go off", async () => {
		const program = madeUpProgram([]);
		const did: unknown[] = [];
		Object.assign(program.backend, {
			allowJob: async (...what: unknown[]) => void did.push(["allow", ...what]), stopJob: async (...what: unknown[]) => void did.push(["stop", ...what]),
		});
		const whole = "Each night at 02:00\nnpm \u202epublish";
		const job = { id: "one", kind: "timer" as const, title: "At night", since: 0, until: null, log: null, waits: { why: "Arbor didn't write its file.", whole } };
		program.list.push(madeUpSession({ id: "was", title: "Was", state: "waitsForOthers", folder: WORK, jobs: [job] }));
		const screen = await start(program, ["-r", "was"]);
		await screen.shows("a timer waits for your yes: /jobs");
		for (const keys of [["\r"], ["take", "\r"], ["allow", "\r"]]) {
			screen.press("/jobs", "\r");
			await screen.shows("Which?");
			screen.press("\r");
			await screen.shows("Allow what stands above?");
			for (const key of keys) screen.press(key);
			await later(60);
		}
		expect(screen.text).toContain("Each night at 02:00");
		expect(screen.text).not.toContain("\u202e");
		expect(did).toEqual([["stop", "was", "one"], ["allow", "was", "one", whole]]);
	});

	test("/settings names a long text by its first line, and shows all of it only to change it", async () => {
		const values: Record<string, unknown> = {};
		const prompt = { key: "rules.prompt", page: "Rules", label: "System prompt", help: "For new sessions.", kind: { type: "text", lines: true }, default: "You work for the user.\n\n# Work\n\nLook first.\n" };
		const screen = await start(madeUpProgram([], { backend: { settings: async () => ({ table: [prompt], values }), set: async (key: string, value: unknown) => void (values[key] = value) } }));
		screen.press("/settings", "\r");
		await screen.shows("Rules: System prompt  Arbor's own text · For new sessions.");
		expect(screen.text).not.toContain("You work");
		screen.press("\r");
		await screen.shows("Look first.");
		expect(screen.text).toContain("You work for the user.");
		screen.press("\x1b[200~ And ask.\x1b[201~", "\r");
		await screen.shows("System prompt: You work for the user. …");
		expect(values["rules.prompt"]).toMatch(/Look first\.\n And ask\.$/);
		expect(screen.text).not.toContain("Look first.");
		screen.press("/settings", "\r");
		await screen.shows("Rules: System prompt  You work for the user. … · For new sessions.");
		screen.press("\x1b");
	});

	test("a message that fails to go comes back into the box", async () => {
		const screen = await start(madeUpProgram([]));
		screen.press("precious words", "\r");
		await screen.shows("× The test gives no more turns.");
		await screen.shows(/› precious words$/);
	});

	test("a narrow, low terminal that changes its size leaves no rubbish", async () => {
		const screen = new MadeUpScreen(30, 8);
		await start(madeUpProgram([async ({ text }) => {
			await text("one two three four five six seven eight nine ten ".repeat(6), 4);
		}]), ["go"], screen);
		await screen.shows("eight");
		screen.columns = 44;
		screen.emit("resize");
		await screen.shows("25%");
		expect(screen.text.replace(/\s+/g, " ")).toContain("one two three four five six seven eight nine ten ".repeat(6));
		expect(count(screen.text, "Act · Auto")).toBe(1);
	});
});
