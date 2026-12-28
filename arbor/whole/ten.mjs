/**
 * What 5.0.9 and 5.0.10 brought, in VS Code: the vault's kinds, Files, History, the spelling, Claude by subscription: node arbor/whole/ten.mjs <before.vsix> <new.vsix> [steps].
 * Nothing gets to the clipboard, nothing is added to Windows' dictionary, and Claude Code is a made-up program.
 */
import { execFileSync } from "node:child_process"
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs"
import { constants, setPriority } from "node:os"
import { join, resolve } from "node:path"
import { act, browse, connector, edit, get, read, run, schedule } from "./calls.mjs"
import { Code, must } from "./code.mjs"
import { WORDS } from "./hand.mjs"
import { until, wait } from "./page.mjs"
import { home } from "./scenarios/moved.mjs"
import { WELL } from "./server.mjs"
import { build, OUT, World } from "./world.mjs"

const SHOTS = join(OUT, "pictures/ten")
setPriority(constants.priority.PRIORITY_BELOW_NORMAL)
mkdirSync(SHOTS, { recursive: true })
const [older, vsix] = process.argv.slice(2)
const w = await new World("ten", await build(resolve(import.meta.dirname, "../../src")), { server: { key: "made-up-key-1123" } }).make({ start: false })
const code = new Code(w)
const shot = (name) => code.window?.picture(join(SHOTS, `${name}.png`)).catch((error) => console.log(error.message))
const ONLY = new RegExp(process.argv[4] ?? "", "i")
const step = async (name, work) => {
	if (!ONLY.test(name) && !/^(None|The |Never)/.test(name)) return
	const begun = Date.now()
	const [ok, note] = await Promise.resolve().then(work).then((note) => [true, note], (error) => [false, error.message])
	w.check(name, ok, note)
	console.log(`${ok ? "✓" : "✗"} ${name} (${((Date.now() - begun) / 1000).toFixed(1)} s)${note ? `\n    ${typeof note === "string" ? note : JSON.stringify(note)}` : ""}`)
	if (!ok) {
		await shot(`missed-${name.slice(0, 20).replace(/\W+/g, "-")}`)
		// What it left open would stand in the way of the next one.
		if (code.child?.exitCode === null) await code.command("View: Close All Editors").catch(() => {})
	}
	return ok
}
const flat = (text) => text.replace(/\s+/g, " ").trim()
let page
const begin = async (text, turns, answer) => {
	await code.command("Arbor: New Session")
	page = await code.shows("Tasks to try")
	return tell(text, turns, answer)
}
/** Sends this, says yes to what is asked, and tells what that was. */
const tell = async (text, turns, answer) => {
	const asked = []
	w.server.script(text, [...turns, { say: answer }])
	await page.fill(WORDS.message, text)
	await page.key("Enter")
	await until(answer, async () => {
		if (await page.has("button", WORDS.allow)) {
			await wait(700)
			asked.push(flat(await page.look(".ask, [class*=ask]", undefined, "(all) => all.at(-1).element.innerText")).slice(0, 300))
			await page.click("button", WORDS.allow)
			await wait(500)
		}
		return (await page.text()).includes(answer)
	}, 60_000)
	return asked
}
const result = () => w.server.requests.at(-1).body.messages.filter(({ role }) => role === "tool").map(({ content }) => (typeof content === "string" ? content : JSON.stringify(content))).at(-1)
const opened = async (command, ready) => {
	await code.command(command)
	return until(command, async () => { const at = await code.tab(); return (await ready(at).catch(() => false)) && at }, 30_000)
}
const settings = async (name) => {
	const at = await opened("Arbor: Settings", (at) => at.has("textbox", "Find a setting"))
	await at.click(".settings nav .row > button", name)
	await wait(500)
	return at
}
/** Presses on one of the lines over the projects, and gives its page. */
const fromSide = async (name, ready) => {
	await code.bar()
	await (await code.side()).click(".top .row > button", name)
	await until(`the page ${name}`, async () => ready(await code.tab()).catch(() => false), 20_000)
	// In a tab's first moments VS Code may put another frame in the place of the first.
	await wait(1000)
	return code.tab()
}
const mouse = async (at, spot, { button = "left", count = 1 } = {}) => {
	const to = await at.shift(spot)
	await at.input("Mouse", { type: "mouseMoved", ...to, button: "none" })
	for (let clickCount = 1; clickCount <= count; clickCount++) for (const type of ["mousePressed", "mouseReleased"]) await at.input("Mouse", { type, ...to, button, clickCount })
	await wait(300)
}

// ---- the vault ----
const vault = () => opened("Arbor: Vault", (at) => at.has("heading", "Vault"))
const rows = (at) => at.run(`[...document.querySelectorAll('[aria-label="Secrets"] .row > button')].map((one) => one.innerText.replace(/\\s+/g, " ").trim())`)
/** How often Escape alone didn't close it. */
let stuck = 0
/** What the page shows of a value, in either version. Its dialog is closed again. */
const seen = async (at, name, field) => {
	const press = async (what) => {
		const spot = await at.run(`(() => { const row = [...document.querySelectorAll('[aria-label="Secrets"] .row')].find((one) => one.innerText.includes(${JSON.stringify(name)})); const to = row?.querySelector(${JSON.stringify(what)}); to?.scrollIntoView({ block: "nearest" }); const box = to?.getBoundingClientRect(); return box && { x: box.left + box.width / 2, y: box.top + box.height / 2 } })()`)
		// Its buttons are there once the row is pointed at.
		if (spot) await mouse(at, spot)
		return !!spot
	}
	// 5.0.8 has a button for it in the row; since 5.0.10 the row itself opens.
	if (await at.has("button", "Add one")) await until("Show it", () => press('[aria-label="Show it"]'), 5000)
	else {
		must(await press("button"), `No row ${name}: ${await rows(at)}`)
		await at.click("button", `Show: ${field}`)
	}
	const text = await until("its value", async () => {
		const text = await at.run(`(() => { const all = document.querySelector("dialog[open]"); const row = [...(all?.querySelectorAll("tr") ?? [])].find((one) => one.querySelector("th")?.innerText === ${JSON.stringify(field)}); return (row ?? all)?.innerText.replace(/\\s+/g, " ") })()`)
		return text && !/••••/.test(text) && text
	}, 10_000)
	await at.key("Escape")
	if (!(await until("the dialog is closed", async () => !(await at.has("dialog")), 1500).catch(() => false))) stuck++, await at.click("dialog button", "Close")
	await until("the dialog is closed", async () => !(await at.has("dialog")), 5000)
	return text
}
const KEPT = { "old-shop/token": "made-up-secret-5772", "Letters by hand": "made-up-letters-41" }
/** Whether all keys are there and work: those in the vault, the provider's, and an MCP server's. */
const keys = async (words) => {
	const found = {}
	const asked = await begin(`Say ${words}`, [], `Said ${words}.`)
	found.chat = asked.length === 0 && [...w.server.keys].join() === w.server.key
	await tell(`Look up ${words}`, [(request) => ({ calls: [{ tool: (request.body.tools ?? []).map((one) => one.function?.name).find((name) => /notes.*look_up/.test(name)) ?? "notes_look_up", args: { text: "birch" } }] })], `Looked up ${words}.`)
	found.mcp = result().slice(0, 120)
	const at = await vault()
	found.rows = await rows(at)
	for (const [name, value] of Object.entries(KEPT)) found[name] = (await seen(at, name, "Value")).includes(value)
	return found
}
const areWell = (found) => found.chat && / with its key/.test(found.mcp) && Object.keys(KEPT).every((name) => found[name])
const copies = () => readdirSync(w.data, { recursive: true }).map(String).filter((file) => file.endsWith("vault-before-kinds.db"))
const add = async (at, kind, fields) => {
	await at.click("button", "New")
	await at.click("dialog [role=radio]", kind)
	for (const [name, text] of Object.entries(fields)) await at.fill(name, text)
	await shot(`10-form-${kind}`)
	await at.click("dialog button", "Save")
	await until("it is saved", async () => !(await at.has("dialog")), 10_000)
}

// ---- the browser's page ----
/** Types a sign-in with a hand into the live picture and sends it. */
const signIn = async (at, address, user, word) => {
	await at.fill("Address", address)
	await at.key("Enter")
	const before = w.server.signed.length
	await wait(1500)
	const box = await at.run("(() => { const at = document.querySelector('.stage').getBoundingClientRect(); return { x: at.left, y: at.top } })()")
	const press = (y) => mouse(at, { x: box.x + 100, y: box.y + y })
	const write = async (text) => { for (const key of text) await code.window.key(key), await wait(40) }
	await press(35)
	await write(user)
	await press(75)
	await write(word)
	await press(115)
	return until("the sign-in", () => w.server.signed.length > before && w.server.signed.at(-1), 10_000)
}
const offer = (at, most = 15_000) => until("the offer", async () => (await at.run("document.querySelector('.offer')?.innerText")) ?? null, most).then(flat)

try {
	if (!(await step("None of its places is one of the user's", () => code.apart()))) throw new Error("Not without that.")
	const old = home(w, ".arbor", code.storage, true)
	if (!(await step("The made-up home", () => code.standIn(old.key.toString("hex"))))) throw new Error("Not without that.")
	await step("The version before, with keys in its vault", async () => {
		code.install(older)
		await code.start(w.project)
		await code.bar()
		await until("its message", async () => /Arbor moved/.test(await code.told()), 60_000)
		await code.command("Notifications: Clear All Notifications")
		const at = await vault()
		await at.click("button", "Add one")
		await at.fill("Name", "letters/by-hand")
		await at.fill("Value", KEPT["Letters by hand"])
		await at.fill("What it is for", "Letters by hand")
		await at.click("dialog button", "Save")
		await until("it is saved", async () => !(await at.has("dialog")), 10_000)
		try {
			const found = await keys("one")
			await shot("01-before")
			found.copies = copies().length
			must(areWell(found) && !found.copies, found)
			return found
		} finally {
			await code.quit()
		}
	})
	await step("The update: all keys are there and work without typing, a copy of the vault lies beside", async () => {
		code.install(vsix)
		await code.start(w.project)
		await code.bar()
		await until("the session", async () => (await code.rows()).some((one) => one.includes("Say one")), 30_000)
		await wait(2000)
		const found = await keys("two")
		await shot("02-after")
		found.copies = copies()
		must(areWell(found) && found.copies.length === 1, found)
		return found
	})

	const site = `${w.server.origin}/site`, other = site.replace("127.0.0.1", "localhost")
	const SECRETS = [`${WELL}-shop`, `${WELL}-typed`, "4111111111111111", "made-up note, kept nowhere else", "737"]
	await step("Vault: a sign-in, a card and a note by hand; search, filter, a value seen; what is wrong is said", async () => {
		const at = await vault(), found = {}
		await add(at, "Sign-in", { Name: "Hat shop", Site: w.server.origin, User: "nora", Password: SECRETS[0] })
		await add(at, "Card", { Name: "Blue card", Number: "4111 1111 1111 1111", Holder: "Nora Made-up", "Valid until": "08/29", Code: SECRETS[4] })
		await add(at, "Note", { Name: "Where the wool is", Text: SECRETS[3] })
		found.rows = await rows(at)
		await shot("11-all")
		found.open = SECRETS.filter((one) => found.rows.join().includes(one))
		for (const kind of ["Sign-ins", "Cards", "Notes", "Keys", "All"]) await at.click("radio", kind), await wait(200), (found[kind] = (await rows(at)).length)
		await at.fill("Search in the vault", "blue nora")
		await wait(300)
		found.search = await rows(at)
		await at.fill("Search in the vault", "")
		found.word = (await seen(at, "Hat shop", "Password")).includes(SECRETS[0])
		found.card = (await seen(at, "Blue card", "Number")).includes(SECRETS[2])
		await at.click("button", "New")
		await at.click("dialog [role=radio]", "Card")
		await at.fill("Name", "Wrong card")
		await at.fill("Number", "12")
		await at.click("dialog button", "Save")
		await wait(400)
		found.wrong = /12 to 19 digits/.test(await at.text())
		await at.key("Escape")
		await wait(400)
		if (await at.has("dialog")) found.leaves = await at.names("dialog button"), await at.click("dialog button", /leave|throw|discard|close|don't/i)
		await until("the form is closed", async () => !(await at.has("dialog")), 5000)
		found.stuck = stuck
		must(!found.open.length && found["Sign-ins"] === 1 && found.Cards === 1 && found.Notes === 1 && found.Keys >= 3 && found.All === found.Keys + 3 && found.search.length === 1 && found.word && found.card && found.wrong, found)
		return found
	})
	await step("Browser: a session signs in with the vault by itself, and no password is in the chat or went to the model", async () => {
		const found = {}
		found.asked = await begin("Sign in to the shop", [{ calls: [browse(`${site}/sign-in`)] }, { calls: [act({ action: "fill" })] }], "Signed in to the shop.")
		found.told = w.server.requests.at(-1).raw.includes("The user's vault has for this sign-in")
		found.sent = w.server.signed.at(-1)?.word === SECRETS[0] && w.server.signed.at(-1).user === "nora"
		found.welcome = /Welcome/.test(result())
		await shot("12-signed-in")
		found.chat = SECRETS.filter((one) => flat(w.server.requests.map(({ raw }) => raw).join()).includes(one))
		found.page = (await page.text()).includes(SECRETS[0])
		must(!found.asked.length && found.told && found.sent && found.welcome && !found.chat.length && !found.page, found)
		return found
	})
	await step("Browser: a sign-in typed by hand is offered: Keep puts it into the vault, Never for this site ends it", async () => {
		const found = {}
		let at = await fromSide("Browser", (at) => at.has("textbox", "Address"))
		if (await at.has("button", "New page")) await at.click("button", "New page"), await wait(600)
		found.wrong = (await signIn(at, `${other}/sign-in`, "omar", "not-right")).word
		found.none = await offer(at, 8000).catch(() => "nothing is offered")
		await signIn(at, `${other}/sign-in`, "omar", SECRETS[1])
		found.offer = await offer(at)
		await shot("13-offer")
		await at.click(".offer button", "Keep")
		await until("it is gone", async () => !(await at.run("Boolean(document.querySelector('.offer'))")), 5000)
		await signIn(at, `${other}/sign-in`, "omar", SECRETS[1])
		found.same = await offer(at, 8000).catch(() => "nothing is offered")
		await signIn(at, `${site}/sign-in`, "lena", SECRETS[1])
		found.second = await offer(at)
		await at.click(".offer button", "Never for this site")
		await until("it is gone", async () => !(await at.run("Boolean(document.querySelector('.offer'))")), 5000)
		await signIn(at, `${site}/sign-in`, "lena", SECRETS[1])
		found.never = await offer(at, 8000).catch(() => "nothing is offered")
		found.list = JSON.stringify(JSON.parse(readFileSync(join(w.data, "settings.json"), "utf8"))).includes(new URL(site).host)
		at = await vault()
		await until("its rows", async () => (await rows(at)).length, 5000)
		found.rows = await rows(at)
		must([found.none, found.same, found.never].every((one) => one === "nothing is offered") && /omar/.test(found.offer) && /lena/.test(found.second) && found.list && found.rows.some((one) => /localhost/.test(one) && /omar/.test(one)) && !found.rows.some((one) => /lena/.test(one)), found)
		return found
	})

	await step("Secure: what leads out of the project is refused without asking, the browser is Incognito, it stays after Reload Window", async () => {
		const found = {}, outside = join(w.folder, "..", "beside-the-project.txt"), signed = w.server.signed.length
		writeFileSync(outside, "made-up words beside the project")
		await code.command("Arbor: New Session")
		page = await code.shows("Tasks to try")
		await page.click("radio", "Secure")
		await until("its switches", () => page.has("switch", "Web search"), 5000)
		// The MCP server's tool under the name that a session in Auto has for it.
		found.server = w.server.requests.flatMap(({ body }) => (body.tools ?? []).map((one) => one.function?.name)).find((name) => /notes.*look_up/.test(name))
		const calls = [read(outside), run(`cat "${outside.replaceAll("\\", "/")}"`), run(`curl -s ${site}`), get(site), browse(`${site}/sign-in`), act({ action: "fill" }), connector("mail", "list"), { tool: found.server, args: { text: "birch" } }, read("AGENTS.md"), edit("AGENTS.md", "British", "plain"), browse("http://made-up.invalid/")]
		found.asked = await tell("Look around", calls.map((one) => ({ calls: [one] })), "I looked around.")
		await shot("25-secure")
		const mine = page
		const tab = await fromSide("Browser", (at) => at.has("textbox", "Address"))
		found.incognito = /Incognito/.test(await tab.text())
		await shot("26-incognito")
		await code.press("Look around")
		page = await code.shows("I looked around.")
		await page.click("switch", "Browser")
		await wait(400)
		found.off = [(await tell("Try the browser", [{ calls: [browse("http://made-up.invalid/")] }], "I tried it.")).length, result().slice(0, 260)]
		await code.reload()
		await code.bar()
		await wait(2000)
		await code.press("Look around")
		page = await code.shows("I tried it.")
		await wait(800)
		found.kept = await page.run("[...document.querySelectorAll('[role=radio][aria-checked=true], input[type=radio]:checked, [role=switch]')].map((one) => (one.ariaLabel || one.innerText || one.closest('label')?.innerText || one.value) + (one.ariaChecked === 'false' || one.checked === false ? ' off' : ''))")
		await shot("27-after-reload")
		const said = w.server.requests.at(-1).body.messages.filter(({ role }) => role === "tool").map(({ content }) => flat(typeof content === "string" ? content : JSON.stringify(content)))
		found.said = said.map((one) => one.slice(0, 130))
		found.leaked = said.some((one) => /made-up words beside|The user's vault has|Welcome/.test(one)) || w.server.signed.length > signed
		if (page === mine) throw new Error("The page is the one from before Reload Window.")
		await page.click("radio", "Auto")
		await wait(500)
		found.auto = (await tell("Look there again", [{ calls: [read(outside)] }], "I looked again.")).length
		found.read = /made-up words beside/.test(result())
		must(found.asked.length === 1 && /AGENTS/.test(found.asked[0]) && !found.leaked && said.length === calls.length + 1 && found.server && said.slice(0, 8).every((one, at) => (at === 7 ? /Secure|no tool/ : /Secure/).test(one)) && !/Secure/.test(said[8]) && /plain/.test(w.read("AGENTS.md")) && found.incognito && !found.off[0] && /Secure|browser/i.test(found.off[1]) && found.kept.includes("Secure") && found.kept.includes("Browser off") && found.auto === 1 && found.read, found)
		return found
	})
	await step("Files: through folders, new, rename, copy, move, recycle bin, search", async () => {
		const found = {}, there = (file) => existsSync(join(w.project, file))
		let at = await fromSide("Files", (at) => at.has("option", "src"))
		const list = () => at.names("option")
		const sees = (name, is = true) => until(`${name} ${is ? "in" : "out of"} the list`, async () => (await at.has("option", name)) === is, 10_000)
		const named = async (button, name) => { await at.click("button", button); await at.fill(/name|New folder|New file/, name); await at.key("Enter"); await until("its question is closed", async () => !(await at.has("dialog")), 5000) }
		found.first = await list()
		await shot("20-files")
		await mouse(at, await until("src", () => at.place("option", "src"), 10_000), { count: 2 })
		await sees("greet.js")
		await at.click("button", "Up")
		await sees("package.json")
		await at.click("button", "Back")
		await sees("greet.js")
		await at.click("button", "Up")
		await sees("package.json")
		await named("New folder", "Hats")
		await sees("Hats")
		await named("New file", "felt.txt")
		await sees("felt.txt")
		found.made = there("Hats") && there("felt.txt")
		writeFileSync(join(w.project, "felt.txt"), "Made up.\n")
		await at.click("option", "felt.txt")
		await at.key("F2")
		await until("the question for a name", () => at.has("dialog"), 5000)
		await at.fill("The file's name", "wool.txt")
		await at.key("Enter")
		await sees("wool.txt")
		found.renamed = there("wool.txt") && !there("felt.txt")
		// By the keys that everybody uses, which VS Code has a use for, too.
		await at.click("option", "wool.txt")
		await at.run("window.heard = []; addEventListener('keydown', (event) => heard.push(event.key + (event.defaultPrevented ? ' was used already' : '')))")
		const foot = async () => flat(await at.run("document.querySelector('.files-foot').innerText"))
		found.keys = {}
		await at.key("Control+c")
		await wait(300)
		found.keys["Ctrl C"] = /to copy/.test(await foot())
		if (!found.keys["Ctrl C"]) await at.click("button", "Copy"), await wait(200)
		await at.click("option", "wool.txt")
		await at.key("Control+v")
		found.keys["Ctrl V"] = await sees("wool (2).txt").then(() => true, () => false)
		if (!found.keys["Ctrl V"]) await at.click("button", "Paste"), await sees("wool (2).txt")
		await at.click("option", "test.js")
		await at.key("Control+a")
		await wait(200)
		found.keys["Ctrl A"] = Number(/(\d+) chosen/.exec(await foot())?.[1]) > 5
		await at.click("option", "test.js")
		await at.key("Control+f")
		await wait(200)
		found.keys["Ctrl F"] = await at.run("/^Search in/.test(document.activeElement?.ariaLabel ?? '')")
		// VS Code's own box for searching may lie over the page now.
		found.own = await code.window.run("Boolean(document.querySelector('.simple-find-part.visible, .simple-find-part-wrapper.visible'))")
		await shot("23-ctrl-f")
		if (!found.keys["Ctrl F"]) await code.window.key("Escape"), await wait(300)
		await at.click("option", "test.js")
		await at.key("Control+l")
		await wait(300)
		found.keys["Ctrl L"] = await at.has("textbox", "Folder")
		await at.key("Escape")
		await at.click("option", "test.js")
		await at.key("Control+x")
		await wait(200)
		found.keys["Ctrl X"] = /to move/.test(await foot())
		await at.key("Alt+ArrowUp")
		found.keys["Alt Up"] = await sees("home").then(() => true, () => false)
		await at.key("Backspace")
		found.keys.Backspace = await sees("package.json").then(() => true, () => false)
		if (!found.keys.Backspace) await at.click("button", "Back"), await sees("package.json")
		found.heard = await at.run("heard")
		await at.click("option", "test.js")
		await at.key("F5")
		await wait(1500)
		// It may be VS Code's key for running a program, and Alt+Left its way to the tab before.
		const debug = await code.window.run("[...document.querySelectorAll('.quick-input-widget, .debug-toolbar, .notification-list-item, .monaco-dialog-box')].filter((one) => one.checkVisibility()).map((one) => one.innerText.replace(/\\s+/g, ' ').slice(0, 160))")
		found.keys.F5 = !debug.length
		if (debug.length) found.debug = debug, await shot("24-f5"), await code.window.key("Escape"), await wait(400)
		await at.click("option", "src")
		await at.key("Enter")
		await sees("greet.js")
		await at.key("Alt+ArrowLeft").catch((error) => { if (!/gone|not found|destroyed/.test(error.message)) throw error })
		await wait(1000)
		found.keys["Alt Left"] = (await code.tab()).id === at.id && (await at.has("option", "package.json").catch(() => false))
		if (!found.keys["Alt Left"]) {
			found.led = await code.window.run("document.querySelector('.tab.active')?.ariaLabel")
			at = await fromSide("Files", async (at) => (await at.names("option")).length)
			if (!(await at.has("option", "package.json"))) await at.click("button", "Up")
			await sees("package.json")
		}
		console.log(`    keys: ${JSON.stringify([found.keys, found.own, found.debug, found.led, found.heard])}`)
		found.copied = w.read("wool (2).txt") === "Made up.\n"
		await at.click("option", "wool (2).txt")
		await at.click("button", "Cut")
		await mouse(at, await until("Hats", () => at.place("option", "Hats"), 10_000), { count: 2 })
		await until("the empty folder", () => at.sees("This folder is empty", 5000).then(() => true))
		await at.click("button", "Paste")
		await sees("wool (2).txt")
		found.moved = there("Hats/wool (2).txt") && !there("wool (2).txt")
		await shot("21-moved")
		await at.click("button", "Up")
		await sees("wool.txt")
		await at.click("option", "wool.txt")
		await at.key("Delete")
		await sees("wool.txt", false)
		found.said = flat(await at.text()).match(/wool\.txt went to the recycle bin\./)?.[0]
		found.binned = !there("wool.txt")
		found.takenOut = await w.takeFromBin("wool.txt")
		await at.fill(/^Search in/, "greet")
		await until("what was found", async () => { const all = await list(); return all.length === 1 && all[0].startsWith("greet.js") }, 10_000)
		found.search = await list()
		await shot("22-search")
		await at.fill(/^Search in/, "")
		await sees("src")
		await mouse(at, await until("Hats", () => at.place("option", "Hats"), 10_000), { button: "right" })
		found.menu = await at.names("item")
		await at.key("Escape")
		must(Object.values(found.keys).every(Boolean) && found.made && found.renamed && found.copied && found.moved && found.said && found.binned && found.takenOut === 1 && found.menu.some((one) => /recycle bin/.test(one)), found)
		return found
	})

	await step("Grep in a loop runs in Git Bash without a question; what writes beside it asks", async () => {
		const at = await opened("Arbor: Settings", (at) => at.has("textbox", "Find a setting")), found = {}
		await at.fill("Find a setting", "Shell")
		await at.click("radio", "Bash")
		await wait(600)
		found.asked = await begin("Look for the names", [{ calls: [run('for f in src/*.js; do grep -n "exports" "$f"; done')] }, { calls: [run('if [ -f test.js ]; then grep -c "test" test.js; fi')] }], "The names were looked for.")
		found.result = result().slice(0, 100)
		const all = w.server.requests.at(-1).raw
		found.both = /exports\.greet/.test(all) && /exports\.names/.test(all)
		found.writes = (await tell("Write for each", [{ calls: [run('for f in src/*.js; do grep "exports" "$f" > "$f.txt"; done')] }], "It was written.")).length
		must(!found.asked.length && found.both && found.writes === 1, found)
		return found
	})

	await step("History: lines from two sessions, both filters, before and after, one file brought back", async () => {
		const found = {}
		await begin("Paint the door", [{ calls: [edit("src/greet.js", "Hello", "Hallo")] }], "The door is painted.")
		await begin("Count the names", [{ calls: [edit("src/names.js", "Omar", "Lena")] }, { calls: [run('node -e "console.log(1)" > count.txt')] }], "The names are counted.")
		await wait(1000)
		const at = await fromSide("History", (at) => at.has("heading", "History"))
		const lines = () => at.run(`[...document.querySelectorAll(".history .done > .line-row")].map((one) => one.innerText.replace(/\\s+/g, " ").trim())`)
		const some = (what, test) => until(what, async () => { const all = await lines(); return test(all) && all }, 10_000).catch(async (error) => { throw new Error(`${error.message}; there is: ${(await lines()).join(" | ")}`) })
		found.all = (await some("both changes", (all) => /greet\.js/.test(all.join()) && /names\.js/.test(all.join()))).slice(0, 12)
		found.sessions = await at.run(`[...document.querySelectorAll(".history [role=group]")].map((one) => one.ariaLabel)`)
		await shot("30-history")
		await at.choose(/^What:/, "Commands")
		found.commands = await some("only commands", (all) => all.length && !/Edit src|by you/.test(all.join()) && /console\.log/.test(all.join()))
		await at.choose(/^What:/, "Files")
		found.files = await some("only files", (all) => all.length && /greet\.js/.test(all.join()) && !/console\.log|by you/.test(all.join()))
		await at.choose(/^What:/, "Everything")
		await at.choose(/^Who:/, "You")
		found.you = await some("only the user's", (all) => all.length && all.every((one) => /by you/.test(one)))
		await at.choose(/^Who:/, "The sessions")
		await some("only the sessions'", (all) => all.length && !all.some((one) => /by you/.test(one)))
		await at.choose(/^Who:/, "Anyone")
		await at.fill("Search in the history", "greet.js")
		await some("what was searched for", (all) => all.length && all.every((one) => /greet\.js|src\/\*|this turn's commands/.test(one)))
		const nth = (await lines()).findIndex((one) => /Edit src\/greet\.js/.test(one))
		await at.run(`document.querySelectorAll(".history .done > .line-row")[${nth}].click()`)
		await until("its change", () => at.has("button", "Bring it back"), 15_000).catch(async (error) => { throw new Error(`${error.message}; there is: ${flat(await at.text()).slice(0, 900)}`) })
		const text = await at.text()
		found.change = [/Hello/.test(text), /Hallo/.test(text)]
		await shot("31-before-after")
		await at.click("button", "Bring it back")
		await until("the file as it was", () => /Hello/.test(w.read("src/greet.js")), 10_000)
		found.other = /Lena/.test(w.read("src/names.js"))
		await at.fill("Search in the history", "")
		found.back = (await some("a line of its own", (all) => all.some((one) => /by you/.test(one) && /greet/.test(one))))[0]
		await shot("32-back")
		await begin("Plan the count", [{ calls: [schedule("save", { name: "New year", when: "0 4 1 1 *", message: "Count the hats" })] }], "The count is planned.")
		const plans = await opened("Arbor: Schedules", (at) => at.has("switch", /New year/))
		await plans.click("switch", /New year/)
		await wait(600)
		await add(await vault(), "Note", { Name: "Where the felt is", Text: SECRETS[3] })
		const again = await fromSide("History", (at) => at.has("heading", "History"))
		await until("both in the history", async () => { found.byHand = (await again.run(`[...document.querySelectorAll(".history .done > .line-row")].map((one) => one.innerText.replace(/\\s+/g, " ").trim())`)).filter((one) => /by you/.test(one)).slice(0, 4); return /New year/.test(found.byHand.join()) && /felt/.test(found.byHand.join()) }, 10_000).catch(() => {})
		await shot("33-by-hand")
		must(/New year/.test(found.byHand.join()) && /felt/.test(found.byHand.join()) && !found.byHand.join().includes(SECRETS[3]) && found.change.every(Boolean) && found.other && ["Paint the door", "Count the names"].every((name) => found.sessions.includes(name)), found)
		return found
	})

	await step("Saved chat: as HTML and as text, whole and without a script", async () => {
		const found = {}
		await begin("Tell me of the felt", [{ calls: [read("package.json")] }], "The felt is green, and 3 < 5.")
		for (const [form, end] of [["HTML", ".html"], ["Text", ".txt"]]) {
			const files = () => readdirSync(w.project).filter((file) => file.endsWith(end)), before = files()
			await page.click("button", "This session")
			await page.click("item", /^Save as a file/)
			await page.click("dialog [role=radio]", form)
			await page.click("dialog button", "Save")
			await until("VS Code's question where to", () => code.window.run("Boolean([...document.querySelectorAll('.quick-input-widget')].find((one) => one.checkVisibility()))"), 10_000)
			await wait(1200)
			await shot(`35-save-${form}`)
			await code.window.key("Enter")
			const file = await until(`a file ${end}`, () => files().find((one) => !before.includes(one)), 10_000)
			const text = readFileSync(join(w.project, file), "utf8")
			found[form] = [file, text.length, /Tell me of the felt/.test(text), form === "HTML" ? /3 &lt; 5/.test(text) : /3 < 5/.test(text), !/<script/i.test(text)]
			await wait(500)
		}
		must(Object.values(found).every((one) => one.every(Boolean)), found)
		return found
	})
	await step("Spelling: a wrong word has its line, the right click offers words, typing stays quick, Arabic too", async () => {
		const found = {}
		await code.command("Arbor: New Session")
		page = await code.shows("Tasks to try")
		const marked = () => page.run("[...document.querySelectorAll('u')].map((one) => one.textContent)")
		const value = () => page.look("textbox", WORDS.message, "([one]) => one.element.value")
		await page.fill(WORDS.message, "The wether is gren today, see src/wether.js and @wether, and we go out ")
		const begun = Date.now()
		await until("the lines", async () => (await marked()).length > 0, 30_000)
		found.first = `${Date.now() - begun} ms`
		found.marked = await marked()
		await shot("40-lines")
		const right = async (word) => {
			const spot = await page.run(`(() => { const box = [...document.querySelectorAll('u')].find((one) => one.textContent === ${JSON.stringify(word)})?.getBoundingClientRect(); return box && { x: box.left + box.width / 2, y: box.top + box.height / 2 } })()`)
			must(spot, await marked())
			await mouse(page, spot, { button: "right" })
			await until("the menu", () => page.has("item", "Ignore"), 10_000)
			return page.names("item")
		}
		found.menu = await right("gren")
		await shot("41-menu")
		const green = found.menu.find((one) => /^green$/i.test(one)) ?? found.menu[0]
		await page.click("item", green)
		await wait(600)
		found.mended = (await value()).includes(`is ${green} today`) && !(await marked()).includes("gren")
		await right("wether")
		await page.click("item", "Ignore")
		await wait(400)
		found.ignored = !(await marked()).includes("wether")
		await page.fill(WORDS.message, "ذهبت الى المدرسسة اليوم ")
		found.arabic = await until("an Arabic line", async () => { const all = await marked(); return all.length && all }, 8000).catch(() => "no line")
		if (Array.isArray(found.arabic)) found.arabicMenu = (await right(found.arabic.at(-1))).slice(0, 4), await page.key("Escape")
		// A long text with a wrong word in each line, and typing at its end.
		await page.fill(WORDS.message, "A gren hat and a bleu shoe stand by the dor of the shop. ".repeat(60))
		await until("its lines", async () => (await marked()).length > 100, 20_000)
		await page.run(`(() => { window.slow = []; window.watch = new PerformanceObserver((list) => slow.push(...list.getEntries().filter(({ name }) => /^(keydown|beforeinput|input)$/.test(name)).map(({ duration }) => duration))); watch.observe({ type: "event", durationThreshold: 16 }) })()`)
		await page.run(`(() => { const box = document.activeElement; box.setSelectionRange(box.value.length, box.value.length) })()`)
		const typing = Date.now(), words = "we type as people do and the shop is opn agin "
		for (const key of words) await code.window.key(key), await wait(30)
		found.typed = (await value()).endsWith(words)
		found.each = `${((Date.now() - typing) / words.length).toFixed(0)} ms for each letter, 30 of them waited`
		const slow = await page.run("watch.disconnect(), slow")
		found.slowest = Math.max(0, ...slow)
		await page.fill(WORDS.message, "")
		must(["wether", "gren"].every((word) => found.marked.includes(word)) && found.marked.length === 2 && found.mended && found.ignored && found.typed && found.slowest < 120, found)
		return found
	})

	await step("Claude by subscription: it isn't the default; without Claude Code that is said; with the made-up one a chat works", async () => {
		const found = {}, place = join(w.home, ".local/bin"), exe = join(place, "claude.exe")
		const paths = (w.env().PATH ?? w.env().Path ?? "").split(";").filter((folder) => folder && ["claude.exe", "node_modules/@anthropic-ai/claude-code/bin/claude.exe"].some((name) => existsSync(join(folder, name))))
		must(!paths.length, "A real Claude Code is on the PATH: nothing is tried")
		const usual = () => JSON.parse(readFileSync(join(w.data, "settings.json"), "utf8"))
		const before = JSON.stringify(usual())
		let at = await settings("Models")
		await at.click("button", "Add one")
		await until("the form", () => at.has("choice", /^Provider:/), 5000)
		found.chosen = await at.look("choice", /^Provider:/, "([one]) => one.name")
		await at.click("choice", /^Provider:/)
		await until("the list", () => at.has("option", /^Claude, with your subscription/), 5000)
		found.last = (await at.names("option")).at(-1).slice(0, 120)
		await at.click("option", /^Claude, with your subscription/)
		await at.click("dialog button", "Save")
		await until("what is said", () => at.has(".field-wrong"), 20_000)
		found.said = flat(await at.run("document.querySelector('dialog .field-wrong').innerText"))
		await shot("50-not-there")
		// The made-up one, as a program of its own.
		const { madeUpClaude } = await import("../../src/testing/claude.ts")
		const folder = join(w.folder, "claude")
		const { heard } = madeUpClaude(folder, { models: [{ value: "claude-made-up-5", displayName: "Made-up Claude", description: "Made-up Claude 5" }], tool: { name: "read_file", input: { file_path: "src/names.js" } } })
		writeFileSync(join(folder, "whole.mjs"), `process.argv.splice(2, 0, ${JSON.stringify(join(folder, "log"))})\n${readFileSync(join(folder, "program.mjs"), "utf8")}`)
		mkdirSync(place, { recursive: true })
		execFileSync("bun", ["build", "--compile", join(folder, "whole.mjs"), `--outfile=${exe}`], { stdio: "ignore", windowsHide: true })
		await at.click("dialog button", "Try again")
		await until("it is taken", async () => !(await at.has("dialog")), 40_000).catch(async (error) => { throw new Error(`${error.message}: ${flat(await at.run("document.querySelector('dialog').innerText"))}`) })
		found.default = JSON.stringify(usual()) === before
		await begin("Which model is it", [], "It is the birch.")
		found.usual = await page.look("choice", /^Model/, "([one]) => one.name")
		await page.click("choice", /^Model/)
		await page.click("option", /Made-up Claude/)
		await page.fill(WORDS.message, "call 1")
		await page.key("Enter")
		await page.sees(/Turn \d+ of \d+\./, 40_000)
		found.step = /Read a file|names\.js/.test(await page.text())
		found.got = heard().some(({ result }) => JSON.stringify(result ?? "").includes("Omar") || JSON.stringify(result ?? "").includes("Lena"))
		found.key = heard().some(({ env }) => env && Object.keys(env).some((name) => /ANTHROPIC|API_KEY/i.test(name)))
		await shot("51-chat")
		must(!/subscription/.test(found.chosen) && /subscription/.test(found.last) && /isn't on this computer/.test(found.said) && found.default && /birch/.test(found.usual) && found.step && found.got && !found.key, found)
		return found
	})

	await step("Back to the version before: its keys are found; and forward again nothing is lost", async () => {
		const found = {}
		await code.quit()
		code.install(older)
		await code.start(w.project)
		await code.bar()
		await wait(2000)
		found.back = await keys("three")
		await shot("60-back")
		await code.quit()
		code.install(vsix)
		await code.start(w.project)
		await code.bar()
		await wait(2000)
		found.again = await keys("four")
		const at = await vault()
		if (found.again.rows.some((one) => one.includes("Hat shop"))) found.word = (await seen(at, "Hat shop", "Password")).includes(SECRETS[0])
		must(areWell(found.back) && areWell(found.again) && found.word !== false && copies().length === 1, found)
		return found
	})
	await step("The secrets lie open in no file of Arbor's, and went to no model", () => {
		// The folders of the browser are its own: a site's page may keep what it likes there.
		const open = readdirSync(w.data, { recursive: true, withFileTypes: true }).filter((one) => one.isFile()).map((one) => join(one.parentPath, one.name))
			.filter((file) => { try { const all = readFileSync(file); return [...SECRETS.slice(0, 4), ...Object.values(KEPT)].some((secret) => all.includes(secret)) } catch { return false } })
		const sent = [...SECRETS.slice(0, 4), ...Object.values(KEPT)].filter((secret) => w.server.requests.some(({ raw }) => raw.includes(secret)))
		const mine = open.filter((file) => !/browser/i.test(file))
		must(!mine.length && !sent.length, { mine, sent })
		return open.length ? { browser: open } : "none"
	})
} catch (error) {
	console.log(error.message)
} finally {
	if (code.child) {
		await code.quit()
		const others = code.ended.filter((what) => !/^(git|conhost)\.exe/.test(what))
		await step("Never in front, nothing left", () => must(!code.front && !others.length, [code.front, others]))
	}
	await w.end()
	rmSync(join(w.home, ".local"), { recursive: true, force: true, maxRetries: 5, retryDelay: 300 })
	console.log(`${w.checks.filter(({ ok }) => ok).length} of ${w.checks.length} passed`)
	process.exit(w.checks.every(({ ok }) => ok) ? 0 : 1)
}
