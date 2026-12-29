/**
 * Both Arbors on one computer, this one in VS Code and the Windows app: `sync`, the vault by hand, or `browser`, one set of ad lists. Only this side is driven here; the
 * other has a script of its own, and the two wait for each other by files in one folder. In a Windows VM that is made for this and thrown away, with both installed and new:
 *   node.exe whole\both.mjs sync|browser --throwaway-vm --meet <folder> --out <folder>
 * On a computer that somebody uses, with a made-up Windows app (`app.mjs`) and out of sight: node arbor/whole/both.mjs sync|browser --vsix <arbor.vsix>
 * With --patient it types only once the message box has kept the keyboard for a second, to try the rest when VS Code takes it back.
 * All entries are made up. The browser looks at example.com; the ads that it asks for have names that nobody has.
 */
import { existsSync, mkdirSync, readdirSync, readFileSync, renameSync, rmSync, writeFileSync } from "node:fs"
import { join, resolve } from "node:path"
import { must } from "./code.mjs"
import { fresh } from "./fresh.mjs"
import { until, wait } from "./page.mjs"

const at = fresh("both", { words: true, more: { meet: { type: "string" }, patient: { type: "boolean" } }, most: () => 410_000 }), { given, inSandbox, w, needs, step, shot } = at
const [what] = at.positionals
if (!["sync", "browser"].includes(what) || (inSandbox && !given.meet)) {
	console.error("Say what to try, sync or browser, and with --meet <folder> where both scripts write.")
	process.exit(2)
}
const meet = resolve(given.meet ?? join(at.out, "meet"))
if (!given.meet) rmSync(meet, { recursive: true, force: true })
mkdirSync(meet, { recursive: true })
/** For the other script. A file that is there is whole. */
const tell = (name, more = {}) => {
	const file = join(meet, `vscode-${name}.json`)
	writeFileSync(`${file}.new`, JSON.stringify(more))
	renameSync(`${file}.new`, file)
}
const heard = (name) => { const file = join(meet, `app-${name}.json`); return existsSync(file) && JSON.parse(readFileSync(file, "utf8")) }
const hear = (name, most = 60_000) => until(`the Windows app's word "${name}"`, () => {
	const over = heard("over")
	if (over) throw new Error(`The other script ended: ${over.why}`)
	return heard(name)
}, most)
at.ends = (wrong) => wrong && tell("over", { why: "Something was WRONG in VS Code: see its result.txt" })

let me, code, version, made
const begun = async (ready) => {
	await needs("The folder for both scripts is empty of this one's words, and Arbor is new here", () => must(!readdirSync(meet).some((name) => /^vscode-/.test(name)) && !existsSync(join(w.data, "sessions")), "Something is left of a run before"))
	if (!inSandbox) made = await import("./app.mjs")
	;({ me, code, version } = await at.begin(() => made?.install({ code, w, meet, what, extensions: at.code.extensions })))
	me.patient = given.patient
	const app = join(w.env().LOCALAPPDATA, "Programs/Arbor/arbor.exe")
	await needs("The Windows app is installed", () => must(existsSync(app), `There is no ${app}`))
	await needs("First start, and a model", async () => {
		await code.start()
		await code.bar()
		await me.first()
		return me.connect(60_000)
	}, 200_000)
	await ready()
	tell("ready", { version })
	await needs("Both are ready", async () => `the Windows app ${(await hear("ready", 180_000)).version}`, 190_000)
}

async function sync() {
	const WORDS = ["made-up-hats-1", "made-up-hats-2", "made-up-till-1", "made-up-felt-1", "made-up-felt-2", "made-up-shoes-1", "made-up-shoes-2"]
	const NAMES = ["Hat shop", "The till", "Where the felt is", "Shoe shop", "Shoe card"]
	await begun(() => needs("Three made-up entries", async () => {
		await me.keep("Sign-in", { Name: "Hat shop", Site: "https://hats.example", User: "nora", Password: WORDS[0] })
		await me.keep("Key", { Name: "The till", Value: WORDS[2] })
		await me.keep("Note", { Name: "Where the felt is", Text: WORDS[3] })
	}))
	const LINE = `document.querySelector(".sync [role=status]")?.innerText.trim() ?? ""`
	/** What came of the sync that was begun here last, once it is over. */
	const says = (page) => page.run(`window.arborRan && !document.querySelector(".sync.runs") ? ${LINE} : ""`)
	const stale = []
	/** Presses Sync on a page that is opened anew. The line about the last sync should have gone with the old one. */
	const press = async () => {
		await code.command("View: Close All Editors")
		const page = await me.vault()
		await until("the button", () => page.has("button", "Sync"), 10_000)
		stale.push(await page.run(LINE))
		// It may run for a moment only.
		await page.run(`new MutationObserver(() => { if (document.querySelector(".sync.runs")) window.arborRan = true }).observe(document.body, { subtree: true, childList: true, attributes: true })`)
		await page.click("button", "Sync")
		return page
	}
	/** The same, up to the number, which the other script holds against its own. */
	const begins = async (n) => {
		const page = await press(), number = await until("the number", () => page.run(`document.querySelector(".sync.asks b [aria-hidden]")?.textContent`), 60_000)
		await shot(`number-${n}`)
		tell(n, { number })
		return { page, number }
	}
	const ends = (page) => until("what came of it", () => says(page), 60_000)
	/** That these are the entries, each by its label. */
	const has = async (page, ...labels) => {
		const rows = await me.keys(page), there = NAMES.filter((name) => rows.some((row) => row.includes(name)))
		must(there.join() === NAMES.filter((name) => labels.includes(name)).join(), { wanted: labels, rows })
	}
	const secret = async (name, field, value) => { const now = await me.secret(name, field); must(now === value, `${name}: ${now}`) }

	await needs("1. The first sync: the same number, and both have all five", async () => {
		const { page, number } = await begins("1"), app = await hear("1"), told = await ends(page)
		await shot("first")
		must(app.number === number && app.updated === 5 && app.deleted === 0, { number, app })
		await has(page, ...NAMES)
		await secret("Shoe shop", "Password", WORDS[5])
		await page.sees("The Windows app, by a sync", 5000)
		must(!(await page.has(".sync .bad")), "Something failed")
		return told
	}, 200_000)
	await needs("2. A second one has nothing to offer", async () => {
		const page = await press(), told = await ends(page)
		tell("2", { says: told })
		const app = await hear("2")
		must(app.updated === 0 && app.deleted === 0, app)
		await has(page, ...NAMES)
		return told
	}, 140_000)
	await needs("3. Changed and deleted on both sides: first Updated, and nothing is deleted before its own yes", async () => {
		await me.edit("Hat shop", { Password: WORDS[1] })
		await me.remove("The till")
		tell("changed")
		await hear("changed")
		const { page } = await begins("3"), first = await hear("3-updated")
		must(first.updated === 2 && first.deleted === 2, first)
		// Its yes and what is done after it are two things.
		await until("the update is done", () => page.run(`Boolean(document.querySelector(".sync.asks"))`), 20_000)
		await has(page, "Hat shop", "Where the felt is", "Shoe shop", "Shoe card")
		await shot("updated")
		tell("3-updated")
		const app = await hear("3"), told = await ends(page)
		must(app.deleted === 2, app)
		await has(page, "Hat shop", "Where the felt is", "Shoe shop")
		await secret("Shoe shop", "Password", WORDS[6])
		await secret("Hat shop", "Password", WORDS[1])
		return told
	}, 240_000)
	await needs("4. A no: nothing is changed", async () => {
		await me.edit("Where the felt is", { Text: WORDS[4] })
		const { page } = await begins("4")
		await hear("4")
		const told = await ends(page)
		await shot("no")
		await has(page, "Hat shop", "Where the felt is", "Shoe shop")
		await secret("Where the felt is", "Text", WORDS[4])
		return told
	}, 160_000)
	await needs("5. Cancel in VS Code: it is over there as well", async () => {
		const { page, number } = await begins("5"), app = await hear("5")
		must(app.number === number, { number, app })
		await page.click("button", "Cancel")
		await until("it is over", async () => !(await page.has(".sync.runs")) && (await page.has("button", "Sync")), 10_000)
		tell("5-cancelled")
		await hear("5-gone")
		await has(page, "Hat shop", "Where the felt is", "Shoe shop")
		return (await says(page)) || "No line, as it was the user's own Cancel"
	}, 160_000)
	await needs("6. The same once more with a yes", async () => {
		const { page } = await begins("6"), app = await hear("6")
		must(app.updated === 1, app)
		return ends(page)
	}, 160_000)
	await step("The line about a sync goes when its page is closed", () => must(!stale.some(Boolean), stale))
	await step("No value stands open in a file of Arbor's, in what both scripts wrote, or went to the model", () => {
		const files = [w.data, meet].flatMap((folder) => readdirSync(folder, { recursive: true, withFileTypes: true })).filter((one) => one.isFile()).map((one) => join(one.parentPath, one.name))
		const open = files.filter((file) => { try { const text = readFileSync(file); return WORDS.some((word) => text.includes(word) || text.includes(Buffer.from(word, "utf16le"))) } catch { return false } })
		must(!open.length && !w.server.requests.some(({ raw }) => WORDS.some((word) => raw.includes(word))), open)
		return `${files.length} files`
	})
}

/** On the shared short list, on the Windows app's lists only, and on none. STAND is on both, and the real app's lists give a `fetch` of it an empty answer in its place. */
const SHORT = "https://made-up-hats.taboola.com/one.gif", STAND = "https://made-up-hats.doubleclick.net/one.gif", LONG = "https://example.com/made-up/banner_468.gif", FELT = "https://example.com/made-up-felt.gif"
async function browser() {
	await begun(() => {})
	await needs("1. The Windows app's lists count beside the short one", async () => {
		const from = Date.now()
		let left
		// The browser waits for nobody: until the app has started, the short list counts.
		for (let n = 1; ; n++) {
			left = await me.asks(n === 1 ? "Look at the example" : `Look at it again, ${n}`, [SHORT, LONG, FELT])
			if (left[LONG] === "held back" || Date.now() - from > 60_000) break
			await wait(2000)
		}
		const shield = async () => { const { says, name, at: page } = await me.shield(); await shot("shield"); await page.key("Escape"); return { says, count: Number(/\d+$/.exec(name)?.[0] ?? 0) } }
		// A host that isn't there looks the same to the page as one that was held back: the shield must count it.
		const counts = [(await shield()).count]
		let says
		for (const url of [SHORT, STAND]) {
			left[url] = (await me.asks(`Look at it for ${new URL(url).hostname}`, [url]))[url]
			const now = await shield()
			counts.push(now.count), says = now.says
		}
		tell("1", { left })
		must(left[SHORT] === "held back" && left[LONG] === "held back" && left[FELT] === "went" && ["held back", "stand-in"].includes(left[STAND]) && counts[0] < counts[1] && counts[1] < counts[2], { left, counts, says })
		if (made) must(left[STAND] === "stand-in", { left })
		return `after ${Math.round((Date.now() - from) / 1000)} s; doubleclick.net: ${left[STAND]}; the shield ${counts.join(", ")}; ${says}`
	}, 160_000)
	await needs("2. A site that is let in here is let in there", async () => {
		await me.letIn(true)
		const { sites } = await me.browserSettings()
		tell("2", { site: "example.com" })
		const app = await hear("2"), left = await me.asks("Look at it with its ads", [LONG])
		must(sites.join() === "example.com" && app.sites.includes("example.com") && left[LONG] === "went", { sites, app, left })
	}, 140_000)
	const again = async () => {
		const page = await me.opened("Arbor: Browser", (page) => page.has("button", "Load again"))
		await page.click("button", "Load again")
		await wait(3000)
		return page
	}
	await needs("3. Taken out there, it is left out again here from the next load on", async () => {
		await hear("3")
		const page = await again()
		await until("the shield", () => page.has("button", /^What was left out/), 20_000)
		const { sites } = await me.browserSettings(), left = await me.asks("Look at it without its ads", [LONG])
		must(!sites.length && left[LONG] === "held back", { sites, left })
		tell("3")
	}, 160_000)
	await needs("4. A rule that is added there counts here", async () => {
		const { rule } = await hear("4")
		await again()
		const { rules } = await me.browserSettings(), left = await me.asks("Look at it with the new rule", [FELT])
		await shot("rules")
		must(rules.includes(rule) && left[FELT] === "held back", { rule, rules, left })
		tell("4")
	}, 160_000)
	await needs("5. Taken away here, it is gone there", async () => {
		const { at: page, rules: [rule] } = await me.browserSettings()
		await page.click("button", `Take away: ${rule}`)
		await until("it is gone here", async () => !(await page.has("button", `Take away: ${rule}`)), 10_000)
		tell("5")
		const app = await hear("5"), left = await me.asks("Look at it as at first", [FELT])
		must(!app.rules.includes(rule) && left[FELT] === "went", { app, left })
	}, 140_000)
	await needs("6. The Windows app is updated while this browser asks it, and what it left out stays out", async () => {
		const app = await hear("6", 120_000), left = await me.asks("Look at it after the update", [SHORT, LONG, FELT])
		must(app.code === 0 && left[SHORT] === "held back" && left[LONG] === "held back" && left[FELT] === "went", { app, left })
	}, 160_000)
}

try {
	await { sync, browser }[what]()
	await at.closed()
} catch (error) {
	at.line(false, "The rest wasn't tried", error.message)
}
made?.over()
at.end()
