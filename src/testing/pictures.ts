/**
 * Pictures of the real page with a made-up program behind it, drawn by the installed Edge or Chrome without a window.
 * bun src/testing/pictures.ts [part of a picture's name], into .tools/look/.
 */
import { join } from "node:path";
import type { Accounts, Place, VaultSync } from "../api";
import { models } from "../models";
import { Browser } from "./browser";
import { LOOK, openPage } from "./page";
import { ask, command, EDIT, GONE, type MadeUpLibrary, madeUpLibrary, manyModels, numbered, say, strangeSchedule, strangeTimer, tool } from "./library";

const SIZES = { wide: [900, 800], narrow: [300, 800], big: [900, 800] } as const;
type Size = keyof typeof SIZES;
interface Screen {
	at?: Place;
	set?: (made: MadeUpLibrary) => void;
	/** Done before the picture. */
	then?: (browser: Browser, made: MadeUpLibrary) => Promise<void>;
}
const chat = (session: string | null): Place => ({ page: "chat", session });
const live = (made: MadeUpLibrary, session: string) =>
	made.tell({ type: "live", session, live: { phase: "writing", read: 0, toRead: 66_000, cached: 62_700, written: 850, speed: 31.9, time: 27_000 } });

/** The vault's page with a sync that stands so. */
const synced = (state: Partial<Awaited<ReturnType<VaultSync["state"]>>>): Screen => ({
	at: { page: "vault" }, set: (made) => void (made.vaultSync = { state: async () => ({ can: true, why: "", now: null, last: null, ...state }), start: async () => {}, cancel: async () => {}, seen: async () => {} }),
});

/** Somebody is signed in on this computer, and a sign-in goes on for good. */
const accounts: Accounts = {
	of: async () => ({ name: "anna@example.com", program: "Claude Code", about: "Uses the Claude Code of the Claude app, signed in as anna@example.com" }),
	start: async () => ({ account: "made-up", page: "" }), done: () => new Promise(() => {}), cancel: async () => {},
};
const pressIn = async (browser: Browser, ...all: string[]) => {
	for (const what of all) {
		const button = `[...document.querySelectorAll('dialog button')].find((each) => each.textContent.trim().startsWith("${what}"))`;
		await browser.until(button);
		await browser.run(`${button}.click()`);
		if (what === "Another account") browser.settled = () => true; // That sign-in never ends.
	}
	await browser.rest();
};
/** One with a subscription, in the list; `presses`: in its own form. */
const planned = (...presses: string[]): Screen => ({
	at: { page: "settings", at: "Models" },
	set: (made) => void ((made.providersNow = [...made.providersNow, { id: "mine", name: "Claude, with your subscription", known: "claude-plan", values: {}, secrets: [], account: "made-up" }]), (made.accounts = accounts),
		(made.backend = { ...made.backend, knownProviders: async () => [...models(() => null, () => null).known] })),
	then: async (browser) => {
		await browser.until("document.querySelector('.settings [aria-label=Providers]')?.textContent.includes('anna@')");
		if (!presses.length) return;
		await browser.run("[...document.querySelectorAll('.settings [aria-label=Providers] .row button')].at(-1).click()");
		await browser.until("document.querySelector('dialog form')?.textContent.includes('anna@')");
		await pressIn(browser, ...presses.filter(Boolean));
	},
});

/** The form of a new provider, found by these words. `fails`: its subscription is tried, and this comes of it. `presses`: after the one on its subscription. */
const newProvider = (words: string, fails?: string, presses?: string[]): Screen => ({
	at: { page: "settings", at: "Models" },
	set: (made) => void ((made.backend = { ...made.backend, knownProviders: async () => [...models(() => null, () => null).known], ...(fails && { models: () => Promise.reject(new Error(fails)) }) }), presses && (made.accounts = accounts), fails && (made.accounts = { ...accounts, of: () => Promise.reject(new Error(fails)) })),
	then: async (browser) => {
		const press = (what: string) => browser.run(`[...document.querySelectorAll('button')].find((each) => each.textContent.trim().startsWith('${what}')).click()`);
		await press("Add one");
		await browser.until("document.querySelector('dialog .choice')");
		await browser.click("dialog .choice");
		await browser.until("document.querySelector('.float [role=option]')");
		await browser.type(words);
		if (fails === "") return void (await browser.rest());
		await browser.rest();
		await browser.key("Enter");
		await browser.until("document.querySelector('dialog form').textContent.includes('Use your')");
		if (presses) await pressIn(browser, "Use your", ...presses);
		if (fails) await press("Use your"), await browser.until("document.querySelector('dialog .field-wrong')");
	},
});

const SCREENS: Record<string, Screen> = {
	approval: { at: chat("late") },
	long: { at: chat("late"), set: (made) => void (made.chats.late = numbered([command("x", { state: "waits", detail: `npm test${"\n".repeat(30)}rm notes\u202etxt.md`, ask: { type: "approval", why: ["Runs a command"], again: "for `npm test` in this project" } })])) },
	edit: { at: chat("late"), set: (made) => void (made.chats.late = numbered([tool("edit", "Edit src/due.ts", { state: "waits", detail: EDIT.repeat(4), detailKind: "diff", ask: { type: "approval", why: ["Changes a file"], again: null } })])) },
	opened: {
		at: chat("late"), set: (made) => void (made.chats.late = numbered([command("x", { state: "waits", detail: `npm test${Array.from({ length: 14 }, (_, line) => ` \\\n  --file test/part-${line + 1}.ts`).join("")}`, ask: { type: "approval", why: ["Runs a command"], again: "for `npm test` in this project" } })])),
		then: async (browser) => (await new Promise((done) => setTimeout(done, 600)), await browser.key("Enter")),
	},
	gone: { at: chat("late"), set: (made) => void (made.chats.late = numbered([command("rm drafts/*", { state: "waits", ask: { type: "approval", why: [GONE], again: null, warns: true } })])) },
	hooks: {
		at: chat("late"), set: (made) => void (made.chats.late = numbered([tool("question", "Hooks in /made-up/seed-library/.arbor/hooks.json", {
			tool: "hooks", state: "waits", ask: { type: "question", options: ["Run them", "Not now"], question: `This project's hooks, or files they run, are new to you or were changed: commands that Arbor runs by itself from now on, without a question. They are in /made-up/seed-library/.arbor/hooks.json. Run them?\n\nPreToolUse (edit|write): node scripts/look.mjs --only *.ts\nPostToolUse (edit): npx prettier --write src/**/*.ts\nStop: npm test\n\nA yes is to these commands and to these files as they are now, but not to what they load: scripts/look.mjs.` },
		})])),
	},
	busy: { at: chat("spring"), then: async (_browser, made) => live(made, "spring") },
	beside: { at: chat("spring"), then: (browser) => browser.click(".beside button[aria-expanded]") },
	question: { at: chat("winter") },
	/** Bypass from before a start, while the vault opens. */
	unread: { at: chat("winter"), set: (made) => void Object.assign(made.list.find(({ id }) => id === "winter")!, { asking: "auto", keptBypass: "reading" }) },
	restored: {
		at: chat("done"),
		then: async (_browser, made) => made.change("done", { type: "add", item: { type: "note", level: "info", id: 900, at: Date.now(), text: 'The files are as they were before the message "Packets borrowed on 31 January". Left as it is, since something else changed it: src/due.ts', undo: true } }),
	},
	unsaved: {
		at: chat("done"),
		then: async (browser) => (await browser.key("F2"), await browser.until("document.querySelector('dialog input')"), await browser.type("Pictures"), await browser.key("Escape")),
	},
	toolong: { at: chat("done"), then: async (browser) => (await browser.run("document.querySelector('.composer textarea').focus()"), await browser.type("A log. ".repeat(80_000))) },
	secret: { at: chat("key") },
	use: { at: chat("order") },
	answer: { at: chat("done") },
	arabic: { at: chat("arabic") },
	recorded: { at: chat("done"), set: (made) => made.update("done", { recorded: true }) },
	failed: { at: chat("late"), then: (_browser, made) => Promise.resolve(made.fails).then((fails) => void (fails["backend.answer"] = "The server at 127.0.0.1:8080 doesn't answer. Is it running?")).then(() => _browser.click(".ask .button.go")) },
	again: {
		at: chat("done"),
		set: (made) => {
			made.chats.done = [...made.chats.done, { type: "note", id: 900, at: Date.now(), level: "error", text: "Nothing answers at localhost:8090. Is the server running, and is the address right?", provider: "workshop" }];
			made.update("done", { state: "failed" });
		},
	},
	providers: {
		at: chat("done"), set: (made) => void (manyModels(made), made.update("done", { model: { provider: "vanished", model: "oak-7b" } })),
		then: (browser) => browser.click(".composer .choice[aria-label^='Model']"),
	},
	new: { at: chat(null) },
	loads: {
		at: { page: "settings", at: "Models" }, set: (made) => void ((made.providersNow = []), (made.loads = 1e9)),
		then: async (browser) => {
			await browser.run("[...document.querySelectorAll('.settings button')].find((each) => each.textContent.trim() === 'Add one').click()");
			await browser.until("document.querySelector('dialog button[type=submit]')");
			await browser.click("dialog button[type=submit]");
			await browser.until("document.querySelector('dialog [role=status]')");
		},
	},
	planlist: newProvider("subscription", ""),
	plankey: newProvider("anthropic"),
	planopenai: newProvider("chatgpt"),
	planwhich: newProvider("anthropic", undefined, []),
	planwaits: newProvider("anthropic", undefined, ["Another account"]),
	planrow: planned(),
	planown: planned(""),
	planother: planned("Use another"),
	planfails: newProvider("anthropic", "Claude Code isn't on this computer, or Arbor doesn't find it. It looks in the PATH, where the installers put it, and on Windows in the folder of the Claude app. Install it as https://code.claude.com/docs/en/setup says, type claude in a terminal and sign in there. Then try again here."),
	first: { at: chat(null), set: (made) => void ((made.providersNow = []), (made.values = {}), (made.begins.folders = [])) },
	second: { at: chat(null), set: (made) => void (made.values = {}) },
	thinking: { at: chat("late"), set: (made) => void (made.values = { ...made.values, "look.thinking": true }), then: async (browser) => void (await browser.run("document.querySelector('.long-list > [tabindex]').scrollTop = 0")) },
	news: {
		at: chat("done"),
		then: async (browser, made) => {
			await browser.run("document.querySelector('.long-list > [tabindex]').scrollTop = 100");
			await browser.until("document.querySelector('.to-end')");
			made.change("done", { type: "add", item: { type: "text", id: 900, at: Date.now(), text: "One thing more." } });
			await browser.until("document.querySelector('.to-end .dot')");
		},
	},
	asks: { at: chat("long"), set: (made) => void ((made.chats.long = numbered([...Array.from({ length: 12 }, () => made.chats.done.slice(1, 5)).flat(), made.chats.late.at(-1)!])), (made.list = [...made.list, { ...made.list.find(({ id }) => id === "late")!, id: "long" }])), then: async (browser) => (await browser.run("document.querySelector('.long-list > [tabindex]').scrollTop = 0"), await browser.until("document.querySelector('.to-end span')")) },
	any: { at: chat("late"), set: (made) => void (made.chats.late = numbered([command("for f in src/*.ts; do grep -n due $f; done", { state: "waits", ask: { type: "approval", why: ["Runs a command"], again: "in this session", commands: true } })])) },
	own: {
		at: chat("done"), set: (made) => void (made.chats.done = numbered([
			ask("Two things:\n1. **First** run `npm test`\n2. then look at the picture", ["/made-up/assets/shelf.png", "/made-up/notes.txt"]),
			{ type: "message", from: { by: "itself" }, files: [], text: "The timer you set at 2026-03-02 08:05 went off: Look whether `due.ts` is right" },
			{ type: "message", from: { by: "itself" }, files: [], text: "The command `npm run due` that was left running failed with exit code 1, after 12 seconds. All its output is in /made-up/due.log; it ends so:\nno such day" },
			tool("media", "Show the opening hours", { files: ["/made-up/shown/page.png"], show: { caption: "The opening hours", url: "https://seeds.example.org/hours" } }),
		])),
	},
	draw: {
		at: chat("done"), then: async (browser) => {
			await browser.click("[aria-label='Add files or pictures']");
			await browser.until("document.querySelector('.composer .file-chip.seen img')");
			await browser.click(".composer .file-chip.seen button");
			await browser.until("document.querySelector('.sight svg')");
		},
	},
	rewind: {
		at: chat("done"),
		set: (made) => void (made.backend.rewind = async () => ({
			back: [{ kind: "file", name: "src/due.ts", path: "src/due.ts", state: "changed", added: 2, removed: 1, kept: true }, { kind: "file", name: "notes.md", path: "notes.md", state: "gone", added: 0, removed: 9, kept: true }],
			stays: [{ path: "src/loan.ts", why: "changed" }], beyond: ["Pushed to code.example/seeds"], why: "",
		})),
		then: async (browser) => {
			await browser.run("document.querySelector('.long-list > [tabindex]').scrollTop = 0");
			await browser.until("document.querySelector('.mine [aria-label^=Rewind]')");
			await browser.run("document.querySelector('.mine [aria-label^=Rewind]').click()");
			await browser.until("document.querySelector('.rewind [role=list]')");
		},
	},
	grips: { at: chat("done"), then: async (browser) => (await browser.click(".fill"), await browser.until("document.querySelector('.grips')")) },
	slash: {
		at: chat("done"), then: async (browser) => {
			await browser.run("document.querySelector('.composer textarea').focus()");
			await browser.type("/");
			await browser.until("document.querySelector('.float [role=option]')");
		},
	},
	near: { at: chat("late"), set: (made) => { made.values = { ...made.values, "look.shows": [], "look.context": false }; made.backend.context = async () => ({ window: 200_000, compactAt: 180_000, least: 0, stays: 0, mostStays: 0, parts: { system: 3100, rules: 420, tools: 9800, user: 900, answers: 14_200, results: 145_000, media: 480, summary: 0 } }); } },
	simple: { at: chat("late"), set: (made) => void (made.values = { ...made.values, "look.shows": [] }) },
	unfolded: { at: chat("late"), set: (made) => SCREENS.simple.set?.(made), then: async (browser) => (await browser.click(".step-line"), await browser.rest()) },
	everything: { at: chat("done"), set: (made) => void (made.values = { ...made.values, "look.shows": ["steps", "commands", "changes", "numbers"] }) },
	views: { at: chat("done"), set: (made) => SCREENS.simple.set?.(made), then: (browser) => browser.click("button.shows") },
	look: { at: { page: "settings", at: "Look" } },
	allowed: { at: chat("done"), set: (made) => void made.update("done", { commands: true }) },
	copying: { at: chat("done"), then: async (browser) => (await browser.click(".said.ends [aria-label='Other ways to copy']"), await browser.until("document.querySelector('[role=menu]')")) },
	hovered: { at: chat("late"), then: async (browser) => (await browser.run("document.querySelector('.long-list > [tabindex]').scrollTop = 0"), await browser.rest(), await browser.hover(".said p")) },
	marked: { at: chat("done"), then: async (browser) => (await browser.run("(() => { const [, text] = [...document.querySelectorAll('.said p')]; text.scrollIntoView({ block: 'center' }); getSelection().selectAllChildren(text); })()"), await browser.until("document.querySelector('.marking')")) },
	replies: {
		at: chat("done"),
		set: (made) => void (made.begins.kept = { drafts: { done: { text: "Then go on with the reminder.", files: [], pieces: [{ quote: "What I did:\n\nThe month is added with the day set to the first.", says: "And in a leap year?" }, { quote: "const daysIn = (date: Date) =>\n\tnew Date(date.getFullYear(), date.getMonth() + 1, 0).getDate()", says: "" }, { quote: "اسم المكتبة لا يُترجم", says: "نعم، اتركه كما هو" }] } } }),
	},
	quoted: {
		at: chat("done"),
		set: (made) => void made.chats.done.push({ type: "message", id: 900, at: Date.now(), from: { by: "user" }, files: [], text: "> Packets borrowed at the end of a month are now due on the last day of the next one\n\nAnd in a leap year?\n\n> اسم المكتبة لا يُترجم\n\nنعم، اتركه كما هو\n\nThen go on." }),
	},
	pointed: {
		at: chat("done"), set: (made) => SCREENS.quoted.set?.(made),
		then: async (browser) => (await browser.click(".quoted"), await browser.until("CSS.highlights.get('piece')")),
	},
	menu: { at: chat("winter"), then: (browser) => browser.click(".mine", "right") },
	model: { at: chat("done"), then: (browser) => browser.click(".choice[role=combobox]") },
	limit: { at: chat("done"), set: (made) => made.update("done", { limit: 20_000 }), then: (browser) => browser.click(".fill") },
	named: { at: chat("done"), then: async (browser) => { await browser.until("document.querySelector('.said.ends .file')"); await browser.run("document.querySelector('.said.ends .file').scrollIntoView({ block: 'center' })"); await browser.rest(); await browser.click(".said.ends .file", "right"); } },
	fill: { at: chat("done"), then: (browser) => browser.click(".fill") },
	mention: { at: chat("done"), then: async (browser) => (await browser.click(".composer textarea"), await browser.type("Look at @"), await browser.until("document.querySelector('.float [role=option]')")) },
	files: { at: chat("done"), then: async (browser) => (await browser.click("[aria-label^='Add files']"), await browser.until("document.querySelector('.composer .file-chip img')"), await browser.click(".composer textarea"), await browser.type("Use this picture for the app\nand the notes")) },
	models: { at: { page: "settings", at: "Models" } },
	approvals: { at: { page: "settings", at: "asks.edit" } },
	rules: { at: { page: "settings", at: "Rules" }, then: async (browser) => (await browser.click("[aria-label='Find a setting']"), await browser.type("a")) },
	mcp: { at: { page: "settings", at: "MCP servers" }, then: (browser) => browser.click(".settings .scrolls .row > button") },
	server: { at: { page: "settings", at: "MCP servers" }, then: async (browser) => (await browser.click(".settings .title-line .button"), await browser.until("document.querySelector('dialog textarea')"), await browser.type("node \"my tides.mjs\" --all")) },
	provider: { at: { page: "settings", at: "Models" }, then: (browser) => browser.click(".settings .scrolls .row > button") },
	list: { at: chat("late"), set: (made) => void (made.begins.where = "browser") },
	sessions: { at: { page: "sessions" }, set: (made) => void (made.begins.where = "browser") },
	broken: { at: { page: "sessions" }, set: (made) => (SCREENS.sessions.set?.(made), void (made.fails["backend.projects"] = "Arbor can't read /made-up/projects.json: Unexpected end of JSON input. Mend it, or move it away. Until then nothing of it counts that wasn't read before, and Arbor changes nothing in it.")) },
	begin: { at: { page: "sessions" }, set: (made) => (SCREENS.sessions.set?.(made), void (made.list = [])) },
	moving: {
		at: { page: "sessions" }, set: (made) => SCREENS.sessions.set?.(made),
		then: async (browser) => {
			await browser.click("[aria-label='More for Longer loans in winter']");
			await browser.until("document.querySelector('[role=menu]')");
			await browser.run("[...document.querySelectorAll('[role=menu] button')].find((each) => each.textContent === 'Move to a project').click()");
			await browser.until("document.querySelector('dialog')");
		},
	},
	totals: { at: { page: "stats", session: null }, then: (browser) => browser.hover(".plot > div:nth-last-child(3)").then(() => browser.until("document.querySelector('.tip')")) },
	stats: { at: { page: "stats", session: "late" } },
	offer: { at: { page: "browser", id: "p1" }, set: async (made) => { (await made.browser.pages())[0].offer = { site: "https://shop.example", user: "mira@example.org", changed: false }; }, then: (browser) => browser.until("document.querySelector('.offer') && document.querySelector('.stage img')") },
	cards: { at: chat(null), set: (made) => void ((made.list = []), (made.media = { makes: async () => ["picture"] })) },
	cardsmore: { at: chat(null) },
	vault: { at: { page: "vault" }, set: (made) => void (made.vault = { ...made.vault, openKey: async () => "/made-up/arbor/vault/key", log: async () => ["read", "missing", "shown"].map((did, at) => ({ at: Date.now() - at * 60_000, name: "mcp/exa/sign-in", did, who: did === "shown" ? "you" : "the MCP server exa", to: "", session: at ? null : "late" })) }) },
	entry: { at: { page: "vault" }, then: async (browser) => { await browser.run("[...document.querySelectorAll('[aria-label=Secrets] .row')].find((each) => each.textContent.includes('4242')).querySelector('button').click()"); await browser.until("document.querySelector('dialog code')"); } },
	syncstarts: synced({ now: { step: "starts", number: "" } }),
	syncasks: synced({ now: { step: "asks", number: "4827" } }),
	syncworks: synced({ now: { step: "works", number: "4827" } }),
	syncdone: synced({ last: { says: "5 updated, 2 deleted.", bad: false, failed: [] } }),
	syncfailed: { ...synced({ last: { says: "4 updated, 1 deleted.", bad: false, failed: [{ label: "An old key", why: "It changed meanwhile. Sync again." }, { label: "The library's mail server", why: "It has more than 4 MB." }] } }), then: (browser) => browser.click(".sync .line-row") },
	syncno: synced({ last: { says: "You said no in the Windows app.", bad: true, failed: [] } }),
	syncnone: synced({ can: false, why: "To sync the vault with the Windows app, install it first." }),
	newlogin: { at: { page: "vault" }, then: async (browser) => { await browser.run("[...document.querySelectorAll('.button')].find((each) => each.textContent === 'New').click()"); await browser.until("document.querySelector('dialog input')"); } },
	bell: { at: { page: "sessions" }, then: async (browser) => (await browser.click(".bell button"), await browser.rest()) },
	notices: { at: { page: "notices" } },
	versions: { at: { page: "news" } },
	history: { at: { page: "history" }, then: async (browser) => { await browser.until("document.querySelector('.done')"); await browser.run("document.querySelectorAll('.done > button')[3].click()"); await browser.until("document.querySelector('.done .buttons')"); } },
	folder: { at: { page: "files", folder: null }, then: async (browser) => { await browser.until("document.querySelectorAll('.files-list .row').length > 5"); await browser.click(".files-list .row:nth-child(6)"); } },
	schedules: { at: { page: "schedules" } },
	strange: { at: { page: "schedules" }, set: strangeSchedule },
	planted: { at: chat("spring"), set: strangeTimer, then: (browser) => browser.click(".beside button[aria-expanded]") },
	unplanned: { at: { page: "schedules" }, set: (made) => void (made.schedules = { ...made.schedules, list: async () => [] }) },
	plan: { at: { page: "schedules" }, then: async (browser) => (await browser.click(".schedule:nth-of-type(3) [aria-label='Change it']"), await browser.until("document.querySelector('dialog [role=status]')?.textContent")) },
	weekly: { at: { page: "schedules" }, then: async (browser) => (await browser.click(".schedule:nth-of-type(4) [aria-label='Change it']"), await browser.until("document.querySelector('dialog [role=status]')?.textContent")) },
	fields: {
		at: { page: "schedules" },
		then: async (browser) => {
			await browser.click(".sheet > .title-line .button");
			await browser.until("document.querySelector('dialog [aria-label^=\"When\"]')");
			await browser.run("document.querySelector('dialog [aria-label^=\"When\"]').focus()");
			await browser.key("ArrowDown");
			await browser.until("document.querySelector('[role=listbox]')");
			await browser.key("End");
			await browser.key("Enter");
			await browser.until("document.querySelector('dialog input.mono')");
			await browser.run("(document.querySelector('dialog input.mono').focus(), document.querySelector('dialog input.mono').select())");
			await browser.type("0 8 *");
			await browser.until("document.querySelector('dialog .field-wrong')");
		},
	},
	prompt: {
		at: { page: "settings", at: "Rules" },
		set: (made) => void (made.values = { ...made.values, "rules.prompt": Array.from({ length: 12 }, (_, at) => `# Part ${at + 1}\n\nLook before you change something, and say what you will do when it takes more than a few steps.\n\n- Small steps\n- No more than was asked for`).join("\n\n") }),
	},
	scheduled: {
		at: chat("late"),
		set: (made) => void (made.chats.late = numbered([{ type: "message", from: { by: "schedule", id: "due", name: "What is due today" }, text: "List the packets that are due today, and those that are late.", files: [] }])),
	},
	memory: { at: { page: "memory" }, then: async (browser) => (await browser.type("umlaut"), await browser.until("document.querySelector('mark')")) },
	old: { at: { page: "memory" }, set: (made) => void (made.memory = { ...made.memory, old: async () => ({ sessions: 214, entries: 48_300, taking: false }) }) },
	connectors: { at: { page: "connectors" }, then: (browser) => browser.click(".row > button") },
	page: { at: { page: "browser", id: "p1" } },
	shield: {
		at: { page: "browser", id: "p1" },
		set: async (made) => void Object.assign((await made.browser.pages())[0], { sound: false, hand: "model", ads: { count: 12, by: [{ name: "ads.example", count: 9 }, { name: "looks.example", count: 3 }], shown: false } }),
		then: async (browser) => (await browser.until("document.querySelector('.quiet-count')"), await browser.click(".quiet-count button")),
	},
	aside: { at: chat("late"), set: (made) => void (made.begins.where = "browser"), then: (browser) => browser.click("[aria-label='Open the browser beside this chat']") },
	browsing: { at: chat("late"), set: (made) => void (made.chats.late = numbered([say("I look at the page."), tool("browser", "Open http://localhost:5173/loans", { took: 900 }), tool("browser", "Look at localhost:5173: console", { took: 90 })])) },
	browser: { at: chat("late"), set: (made) => void (made.begins.where = "browser") },
	parts: {},
	icons: { then: (browser) => browser.run("document.querySelector('[aria-label=Files]').scrollIntoView()") },
};

const only = process.argv[2] ?? "";
const wanted: [screen: string, theme: string, size: Size][] = [];
for (const screen of Object.keys(SCREENS)) {
	for (const theme of ["code-light", "code-dark", "contrast"]) wanted.push([screen, theme, "wide"], [screen, theme, "narrow"]);
	wanted.push([screen, "light", "big"], [screen, "dark", "big"]);
}
for (const theme of ["contrast-light", "solarized", "purple"]) wanted.push(["approval", theme, "wide"], ["busy", theme, "wide"]);
const nameOf = (screen: string, theme: string, size: Size) => `${screen}-${size}-${theme}`;
const list = wanted.filter((each) => nameOf(...each).includes(only));
let count = 0;

/** Takes one after the other until none is left; two do so side by side. */
async function work(): Promise<void> {
	const browser = await Browser.start();
	await browser.prefer({ "prefers-reduced-motion": "reduce" });
	while (count < list.length) {
		const [screen, theme, size] = list[count++];
		const { at, set, then } = SCREENS[screen];
		const [width, height] = SIZES[size];
		await browser.size(width, height, size === "big" ? 1.5 : 1);
		const made = madeUpLibrary(at);
		set?.(made);
		await openPage(browser, at ? made : null, theme, at ? "page/start.ts" : "testing/parts.tsx");
		await browser.rest();
		await then?.(browser, made);
		await browser.rest();
		await browser.picture(join(LOOK, `${nameOf(screen, theme, size)}.png`));
		if (browser.complaints.length) console.log(nameOf(screen, theme, size), browser.complaints.splice(0).join("\n"));
	}
	await browser.close();
}
await Promise.all([work(), work()]);
console.log(`${list.length} pictures in ${LOOK}`);
