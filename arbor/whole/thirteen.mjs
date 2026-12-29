/**
 * What 5.0.13 brought, in VS Code: node arbor/whole/thirteen.mjs <before.vsix> <new.vsix> [steps] for an update with keys, and
 * node arbor/whole/thirteen.mjs --first <new.vsix> [steps] for a new user: an empty home, the guide, a model, the lesson, and one real search on the web.
 * What leaves this computer is that search, in both, and in the update one look at example.com, for what the browser leaves out of a page. All else is made up.
 */
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs"
import { constants, setPriority } from "node:os"
import { join, resolve } from "node:path"
import { DatabaseSync } from "node:sqlite"
import { act, browse, call, run, start, testConnector } from "./calls.mjs"
import { Code, must } from "./code.mjs"
import { WORDS } from "./hand.mjs"
import { until, wait } from "./page.mjs"
import { home } from "./scenarios/moved.mjs"
import { WELL } from "./server.mjs"
import { flat, stepsIn } from "./steps.mjs"
import { OUT, World } from "./world.mjs"

const SHOTS = join(OUT, "pictures/thirteen")
setPriority(constants.priority.PRIORITY_BELOW_NORMAL)
mkdirSync(SHOTS, { recursive: true })
const words = process.argv.slice(2).filter((one) => one !== "--first")
/** A new user: nothing of an older Arbor, no model. Else an update of the version before, with keys. */
const FIRST = process.argv.includes("--first")
const [older, vsix] = FIRST ? [null, words[0]] : words
const w = await new World(FIRST ? "thirteen-first" : "thirteen", {}, { server: { key: "made-up-key-1123", levels: ["low", "medium", "high"] } }).make({ start: false })
const code = new Code(w)
const shot = (name) => code.window?.picture(join(SHOTS, `${name}.png`)).catch((error) => console.log(error.message))
const ONLY = new RegExp(words[FIRST ? 1 : 2] ?? "", "i")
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
const me = stepsIn({ w, code, shot })
const { begin, tell, bypass, opened, answered, result } = me
const mouse = async (at, spot, { button = "left", count = 1 } = {}) => {
	const to = await at.shift(spot)
	await at.input("Mouse", { type: "mouseMoved", ...to, button: "none" })
	for (let clickCount = 1; clickCount <= count; clickCount++) for (const type of ["mousePressed", "mouseReleased"]) await at.input("Mouse", { type, ...to, button, clickCount })
	await wait(300)
}

const vault = () => opened("Arbor: Vault", (at) => at.has("heading", "Vault"))
const rows = async (at) => (await wait(600), at.run(`[...document.querySelectorAll('[aria-label="Secrets"] .row > button')].map((one) => one.innerText.replace(/\\s+/g, " ").trim())`))
const add = async (at, kind, fields) => {
	await at.click("button", "New")
	await at.click("dialog [role=radio]", kind)
	for (const [name, text] of Object.entries(fields)) await at.fill(name, text)
	await shot(`10-form-${kind}`)
	await at.click("dialog button", "Save")
	await until("it is saved", async () => !(await at.has("dialog")), 10_000)
}

/** Sends this. The vault's questions are answered with `choices`, one after the other, but first Enter is tried. All else that is asked is allowed. */
const use = async (text, turns, answer, choices = []) => {
	const found = { vault: [], other: [], enter: [] }
	w.server.script(text, [...turns, { say: answer }])
	await me.page.fill(WORDS.message, text)
	await me.page.key("Enter")
	await until(answer, async () => {
		if (await me.page.has(".ask button", "Use it")) {
			await wait(700)
			found.vault.push(flat(await me.page.run("document.querySelector('.ask').innerText")))
			const came = [w.server.signed.length, w.server.paid.length].join()
			for (const key of ["Enter", "Control+Enter"]) await me.page.key(key), await wait(400)
			found.enter.push(await me.page.has(".ask button", "Use it") && came === [w.server.signed.length, w.server.paid.length].join() ? "no yes" : "TAKEN AS A YES")
			await shot(`ask-${text.replace(/\W+/g, "-")}`)
			await me.page.click(".ask button", choices.shift() ?? "Don't")
			await wait(500)
		} else if (await me.page.has("button", WORDS.allow)) {
			await wait(700)
			found.other.push(flat(await me.page.run("[...document.querySelectorAll('.ask')].at(-1)?.innerText ?? ''")).slice(0, 200))
			await me.page.click("button", WORDS.allow)
			await wait(500)
		}
		return (await me.page.text()).includes(answer)
	}, 60_000)
	return found
}

/** The practice shop's connector as an agent would write it. */
const SHOP = (address) => ({
	"connector.json": JSON.stringify({ title: "The practice shop", summary: "What is in stock at the made-up practice shop." }),
	"GUIDE.md": "list_stock gives what is in stock.\n",
	"actions.mjs": `export const actions = [{ name: "list_stock", description: "What is in stock, of one colour or all.", kind: "read",
	input: { type: "object", properties: { colour: { type: "string", description: "red, green or black; all without it" } } },
	guide: { when: "To see what is in stock.", returns: "The hats.", example: { colour: "black" } },
	run: async ({ colour = "" }, ctx) => {
		const headers = { "X-Api-Key": await ctx.secrets.get("key", "The key of the practice shop") }, hats = []
		for (let page = 1; page <= 10; page++) {
			const reply = await ctx.fetch(\`${address}/api/stock?colour=\${colour}&page=\${page}\`, { headers })
			if (!reply.ok) throw new Error("The practice shop answered " + reply.status + ". It has a new key each time it opens.")
			const got = await reply.json()
			hats.push(...got.hats)
			if (page >= got.pages) break
		}
		return { hats }
	} }]\n`,
	"tests/practice-shop.test.mjs": `import assert from "node:assert/strict"
import test from "node:test"
import { actions } from "../actions.mjs"
test("list_stock goes through all pages", async () => {
	const ctx = { secrets: { get: async () => "x" }, fetch: async (url) => new Response(JSON.stringify({ hats: [{ hat: url.at(-1) }], pages: 2 })) }
	assert.equal((await actions.find(({ name }) => name === "list_stock").run({}, ctx)).hats.length, 2)
})
`,
})
/** Begins a task from the page of a new session. The model's turns are found by the first words of its message. */
const task = async (title, first, turns, answer) => {
	w.server.script(first, [...turns, { say: answer }])
	await code.command("Arbor: New Session")
	me.page = await code.shows("Tasks to try")
	if (!(await me.page.has("button", new RegExp(title)))) await me.page.click("button", /Tasks to try/)
	await me.page.click("button", new RegExp(title))
	me.page = await code.shows(first)
	return allowing(answer)
}
/** Until this is said; whatever asks meanwhile is allowed and told. */
const allowing = async (answer, most = 90_000) => {
	const asked = []
	await until(answer, async () => {
		if (await me.page.has("button", WORDS.allow)) {
			await wait(700)
			asked.push(flat(await me.page.run("[...document.querySelectorAll('.ask')].at(-1)?.innerText ?? ''")).slice(0, 200))
			await me.page.click("button", WORDS.allow)
			await wait(500)
		}
		return (await me.page.text()).includes(answer)
	}, most)
	return asked
}
/** What a tool gave back, by a word of it: the newest first. */
const given = (words) => w.server.requests.at(-1).body.messages.filter(({ role }) => role === "tool").map(({ content }) => (typeof content === "string" ? content : JSON.stringify(content))).reverse().find((text) => words.test(text)) ?? ""
const SECRETS = [`${WELL}-shop`, "made-up-till-key-88", "4111111111111111"], CARD = SECRETS[2]

/**
 * One real search with each search that the model is offered, and nothing is pressed for it. Exa and Firecrawl are free of charge up to a
 * limit, which this address may have reached: so one of the two has to give pages.
 */
const search = async (picture) => {
	const found = {}
	const names = ({ body }) => (body.tools ?? []).map((one) => one.function?.name ?? one.name).filter((name) => /web_search|firecrawl_search/.test(name))
	const from = w.server.requests.length
	const asked = await begin("Search for the bowler hat", [(request) => ({ calls: names(request).map((name) => call(name, { query: "history of the bowler hat" })) })], "Searched.")
	found.asked = asked
	found.offered = names(w.server.requests[from])
	found.switches = await me.page.names("switch")
	const results = w.server.requests.at(-1).body.messages.filter(({ role }) => role === "tool").map(({ content }) => flat(typeof content === "string" ? content : JSON.stringify(content)))
	found.results = results.map((text) => text.slice(0, 160))
	await shot(picture)
	must(found.offered.length && !asked.length && results.some((text) => /https?:\/\//.test(text) && /hat/i.test(text)), found)
	return found
}
/** The tab with the browser, beside the chat. */
const browserTab = () => until("the browser beside the chat", async () => {
	for (const id of await code.inSight()) {
		const at = await code.pageOf(id).catch(() => null)
		if (at && (await at.has("textbox", "Address").catch(() => false))) return at
	}
}, 30_000)

/** For a new user. */
async function first() {
	rmSync(join(w.data, "connect"), { recursive: true, force: true }) // As it is on a new computer: with the web search that comes along.
	if (!(await step("The made-up home, empty", () => code.standIn()))) throw new Error("Not without that.")
	await step("The first start: the page to connect a model, what is chosen on it already, and the guide without a model", async () => {
		code.install(vsix)
		await code.start() // No folder is open.
		await code.bar()
		await me.first()
		// The guide's tab may lie over this one before the click is over.
		await me.page.click("button", /guide/i).catch((error) => must(/context was destroyed|isn't there yet/.test(error.message), error.message))
		const guide = await code.shows("The first time")
		await shot("02-guide")
		const text = await guide.text()
		must(/Ollama/.test(text) && /AGENTS\.md/.test(text) && !w.server.requests.length, flat(text).slice(0, 300))
	})
	await step("The model by its address and key, and without another click a message and its answer", async () => {
		await code.command("View: Close All Editors")
		await code.command("Arbor: New Session")
		me.page = await code.shows("Connect your model")
		await me.connect()
	})
	await step("A real search on the web, without a key, a card, a switch or a question", () => search("04-search"))
	await step("The new session has a folder of its own in the user's folder, with Git in it", () => {
		const { folder } = readFileSync(join(w.data, "sessions/list.jsonl"), "utf8").trim().split("\n").map((line) => JSON.parse(line).kept).filter(Boolean).at(-1)
		must(folder.toLowerCase().startsWith(join(w.home, "Arbor").toLowerCase()) && existsSync(join(folder, ".git")), folder)
		return folder.slice(w.home.length)
	})
	await step("The bell has no row about a new version for who is new", async () => {
		const side = await code.side()
		await side.click("button", /^Notifications/)
		await wait(800)
		const text = await side.text()
		await side.key("Escape")
		must(!/Arbor is now/.test(text), flat(text).slice(0, 300))
	})
	await step("The lesson begins with the guide beside it, and is the first of the tasks", async () => {
		const asked = await task("Start here: learn Arbor", "I'm new to Arbor", [{ calls: ["GUIDE.md", "STEPS.md"].map((file) => call("read_file", { file_path: file })) }, { calls: [call("list_models", {})] }], "Step one: your models.")
		await shot("05-lesson")
		must(!asked.length && /The first time/.test(given(/first time/i)) && /How you teach/.test(given(/How you teach/)), { asked, given: given(/./).slice(0, 200) })
	})
	await step("The website task: the shop opens, the vault signs in, keep brings the key, the connector answers without the browser", async () => {
		const found = {}, folder = join(w.data, "connectors/practice-shop")
		const address = () => /http:\/\/127\.0\.0\.1:\d+/.exec(given(/practice shop is open/))?.[0]
		const write = () => { for (const [file, text] of Object.entries(SHOP(address()))) mkdirSync(join(folder, file, ".."), { recursive: true }), writeFileSync(join(folder, file), text) }
		found.asked = await task("Turn a website into a connector", "Show me how a website becomes a connector", [
			{ calls: [call("practice_shop", {})] },
			() => ({ calls: [browse(address())] }),
			{ calls: [act({ action: "fill", text: "practice-shop/mira" })] },
			{ calls: [act({ action: "select", target: "Colour", text: "black" })] },
			{ calls: [call("browser_read", { what: "network", filter: "api/stock" })] },
			() => ({ calls: [act({ action: "keep", target: /#(\d+) GET 200/.exec(given(/api\/stock/))?.[1], text: "X-Api-Key", name: "connectors/practice-shop/key" })] }),
			() => (write(), { calls: [testConnector("practice-shop")] }),
			{ calls: [call("connectors_read", { name: "practice-shop", action: "list_stock", args: { colour: "black" } })] },
			{ calls: [call("connectors_read", { name: "practice-shop", action: "list_stock", args: { colour: "black" } })] },
		], "The connector is there.")
		found.stock = given(/Bowler/).replace(/\s+/g, " ").slice(0, 400)
		await shot("06-website")
		const key = w.server.requests.some(({ raw }) => /(?:apiKey|X-Api-Key)\W+(?!\(hidden)[\w-]{20}/i.test(raw))
		must(/Wool cap.*Top hat.*Rain hat.*Bowler/.test(found.stock) && !key, { ...found, key })
		return found
	})
}

const EXA = { type: "streamableHttp", url: "https://mcp.exa.ai/mcp", autoApprove: ["web_search_exa", "web_fetch_exa"] }
/** A key in the vault that gets into a commit. */
const LOOM = "made-up-loom-key-4412"

/** For who had 5.0.12. */
async function update() {
	const old = home(w, ".arbor", code.storage, true)
	// The row for the web search as 5.0.12 has it.
	writeFileSync(join(w.data, "connect/mcp.json"), JSON.stringify({ mcpServers: { exa: EXA } }))
	rmSync(join(w.data, "connect/mcp-kept.json"), { force: true }) // That one kept nothing of which services it brought.
	const servers = () => JSON.parse(readFileSync(join(w.data, "connect/mcp.json"), "utf8")).mcpServers
	if (!(await step("The made-up home", () => code.standIn(old.key.toString("hex"))))) throw new Error("Not without that.")
	await step("The version before, with a sign-in, a card, a key and a row for Exa", async () => {
		code.install(older)
		await code.start(w.project)
		try {
			await code.bar()
			await until("its message", async () => /Arbor moved/.test(await code.told()), 60_000)
			await code.command("Notifications: Clear All Notifications")
			const at = await vault()
			await add(at, "Sign-in", { Name: "Hat shop", Site: w.server.origin, User: "nora", Password: SECRETS[0] })
			await add(at, "Card", { Name: "Blue card", Number: CARD, Holder: "Nora Made-up", "Valid until": "08/29", Code: "737" })
			await add(at, "Key", { Name: "The till's key", Value: SECRETS[1], "Name for connectors and files": "till/key" })
			must(servers().exa, "The row for Exa is gone")
			return await rows(at)
		} finally {
			await code.quit()
		}
	})
	await step("The update: vault, provider and chat are there, and nothing asks", async () => {
		code.install(vsix)
		await code.start(w.project)
		await code.bar()
		await wait(2000)
		const all = await rows(await vault()), found = { all, servers: Object.keys(servers()) }
		found.missing = ["Hat shop", "Blue card", "The till's key"].filter((name) => !all.some((one) => one.includes(name)))
		found.asked = await begin("Say well", [], "Well.")
		must(!found.missing.length && !found.asked.length, found)
		return found
	})
	await step("After the update a real search, without a card, a switch or a question", () => search("20-search"))

	await step("Bypass: everyday commands and a script that writes files ask nothing, a deleted file without Git has a copy, a dropped table asks, and it holds after Reload Window", async () => {
		const found = {}, loose = join(w.home, "loose/notes.txt"), words = "Kept in no repository.\n"
		mkdirSync(join(loose, ".."), { recursive: true })
		writeFileSync(loose, words)
		const shop = join(w.project, "made-up-shop.db")
		const table = (does) => { const db = new DatabaseSync(shop); try { return does(db) } finally { db.close() } }
		table((db) => db.exec("CREATE TABLE hats (name TEXT); INSERT INTO hats VALUES ('Bowler')"))
		const make = `import { mkdirSync, writeFileSync } from "node:fs"\nmkdirSync("made-up-out", { recursive: true })\nfor (const n of [1, 2, 3]) writeFileSync(\`made-up-out/\${n}.txt\`, "made")\nconsole.log("three files")\n`
		const lines = [
			"git status --short", "node test.js", "npm test", "mkdir made-up-dir", "cp src/greet.js made-up-dir/one.js", "mv made-up-dir/one.js made-up-dir/two.js", "echo hello > made-up-dir/note.txt",
			"cat made-up-dir/note.txt", "git diff --stat", `curl.exe -s ${w.server.origin}/site`, "node made-up-make.mjs", "git add -A", 'git -c user.name=Nora -c user.email=nora@example.invalid commit -qm "Made-up work"',
			"git log --oneline -3", "rm made-up-dir/two.js",
		]
		await bypass()
		found.everyday = await use("Work all day", [{ calls: [call("write_file", { file_path: "made-up-make.mjs", content: make })] }, ...lines.map((line) => ({ calls: [run(line)] }))], "The day is over.")
		found.made = [1, 2, 3].every((n) => existsSync(join(w.project, `made-up-out/${n}.txt`))) && !existsSync(join(w.project, "made-up-dir/two.js"))
		found.loose = await use("Delete the loose one", [{ calls: [run(`rm "${loose.replaceAll("\\", "/")}"`)] }], "The loose one is gone.")
		found.copy = !existsSync(loose) && readdirSync(w.data, { recursive: true, withFileTypes: true }).filter((one) => one.isFile()).map((one) => join(one.parentPath, one.name))
			.find((file) => { try { return readFileSync(file, "utf8") === words } catch { return false } })?.slice(w.data.length)
		await shot("21-bypass")
		found.table = await answered("Drop the table", [{ calls: [run('sqlite3 made-up-shop.db "drop table hats"')] }], "The table stays.", /^Reject/, "22-table")
		found.hats = table((db) => db.prepare("SELECT count(*) AS n FROM sqlite_master WHERE name = 'hats'").get().n)
		await code.reload()
		await code.bar()
		await code.press("Work all day", { most: 30_000 })
		me.page = await code.shows("The table stays.")
		await wait(800)
		found.still = await me.checked(WORDS.bypass)
		found.after = await use("Once more after the reload", [{ calls: [run("echo again > made-up-again.txt")] }], "Once more it ran.")
		const questions = [found.everyday, found.loose, found.after].flatMap(({ other, vault }) => [...other, ...vault])
		must(!questions.length && found.made && found.copy && found.hats === 1 && found.still && existsSync(join(w.project, "made-up-again.txt")), found)
		return found
	})

	await step("Rewind: the window, only the chat, chat and files, and Undo of both", me.rewind)
	await step("A picture that is pasted is drawn on, and the model gets what was drawn", async () => {
		const chip = await me.paste(), before = await chip()
		await me.page.click(".file-chip.seen button")
		const box = await until("the picture to draw on", () => me.page.look('[aria-label="Draw on the picture"]', undefined, "([one]) => { const at = one?.element.getBoundingClientRect(); return at && { x: at.left, y: at.top, width: at.width, height: at.height } }"), 10_000)
		for (let n = 0; n <= 10; n++) {
			const to = await me.page.shift({ x: box.x + box.width * (0.2 + 0.06 * n), y: box.y + box.height * (n % 2 ? 0.7 : 0.3) })
			if (!n) await me.page.input("Mouse", { type: "mouseMoved", ...to, button: "none" })
			await me.page.input("Mouse", { type: n === 0 ? "mousePressed" : n === 10 ? "mouseReleased" : "mouseMoved", ...to, button: "left", buttons: n === 10 ? 0 : 1, clickCount: 1 })
			await wait(30)
		}
		await wait(300)
		await shot("25-drawn")
		must(await me.page.run(`document.querySelectorAll('[aria-label="Draw on the picture"] path').length > 0`), "Nothing was drawn")
		await me.page.click("dialog button", "Done")
		const after = await until("the drawn picture in its place", async () => { const now = await chip(); return now !== before && now }, 10_000)
		must(!readFileSync(after).equals(readFileSync(before)), [before, after])
		await me.sendPicture()
	})
	await step("Send now: what waits goes in at once", me.sendNow)
	await step("The list after a slash, /help, and how much the model thinks", async () => {
		const found = {}
		await me.slash()
		await code.command("Arbor: New Session")
		me.page = await code.shows("Tasks to try")
		await me.page.click("choice", "Thinking")
		found.levels = await me.page.names("option")
		await shot("29-levels")
		await me.page.click("option", "Thinks a little")
		await tell("Think a little", [], "I thought a little.")
		found.sent = /effort"?\s*:\s*"low"/.exec(w.server.of("Think a little").at(-1).raw)?.[0]
		must(found.sent, found)
		return found
	})
	await step("The second grip: how much of the chat stays, kept for this session", async () => {
		await begin("Begin with the grip", [], "I begin.")
		const open = async () => {
			await me.page.click("button", /^Context: /)
			await until("the grips", () => me.page.has("input.stays"), 5000)
			return Number(await me.page.look("input.stays", undefined, "([one]) => (one.element.focus(), one.element.value)"))
		}
		const before = await open()
		for (let n = 0; n < 4; n++) await me.page.key("ArrowLeft"), await wait(500), await me.page.look("input.stays", undefined, "([one]) => one.element.focus()")
		await wait(800)
		await shot("30-grips")
		await me.page.key("Escape")
		const after = await open()
		await me.page.key("Escape")
		must(after < before, [before, after])
		return `${before} to ${after}`
	})
	await step("show_media and show_visual: a picture in the chat, and a page that a press opens", async () => (await bypass(), await tell("Begin to show", [], "I show it."), me.shown()))
	await step("The browser beside the chat: a click of the user while the model works, the sound, and what is left out", async () => {
		const found = {}
		await bypass()
		w.server.script("Look at the shop", [{ calls: [browse(`${w.server.origin}/site`)] }, { hold: "start", calls: [act({ action: "scroll", text: "down" })] }, { say: "I looked at it." }])
		await me.page.fill(WORDS.message, "Look at the shop")
		await me.page.key("Enter")
		await until("the model waits with its next step", () => w.server.holding() > 0, 60_000)
		await me.page.click("button", "Open the browser beside this chat")
		const at = await browserTab()
		await until("the page in the browser", () => at.has(".stage img"), 30_000)
		await wait(1500)
		const stage = await at.look(".stage", undefined, "([one]) => { const at = one.element.getBoundingClientRect(); return { x: at.left, y: at.top } }")
		await mouse(at, { x: stage.x + 130, y: stage.y + 90 })
		await code.window.send("Input.insertText", { text: "Nora" })
		await at.sees("You are at work here.", 5000)
		await shot("32-user-at-work")
		const released = Date.now(), from = w.server.requests.length
		w.server.release()
		await until("the model goes on", () => w.server.requests.length > from, 60_000)
		found.waited = Date.now() - released
		await me.page.sees("I looked at it.", 30_000)
		found.told = /The user has changed something on this page/.test(w.server.of("Look at the shop").at(-1).raw)

		// The made-up page makes no sound: only the switch is looked at.
		const heard = () => at.look("button", "Sound of this page", "([one]) => one?.element.ariaPressed")
		found.sound = [await heard()]
		for (const to of ["true", "false"]) await at.click("button", "Sound of this page"), await until(`the sound: ${to}`, async () => (await heard()) === to, 5000), found.sound.push(to)

		// Pages of this computer keep all they have, so it takes one of another: example.com, which is there for that. The ad is asked for by a script, and doesn't leave.
		found.other = (await use("Look at the example", [{ calls: [browse("https://example.com/")] }, { calls: [call("browser_run", { script: `await new Promise((done) => { const one = new Image(); one.onload = one.onerror = () => done("over"); one.src = "https://ad.doubleclick.net/made-up.gif" })` })] }], "I saw the example.")).other
		await until("something was left out", () => at.has("button", /^What was left out: [1-9]/), 10_000)
		await at.click("button", /^What was left out/)
		await until("whose it was", async () => /doubleclick/i.test(await at.text()), 5000)
		await shot("33-shield")
		await at.click("button", "Let in for this site")
		await until("ads are let in", () => at.has("button", /^Ads are let in/), 20_000)
		await at.click("button", /^Ads are let in/)
		await at.click("button", "Leave out again")
		await until("they are left out again", () => at.has("button", /^What was left out/), 20_000)
		must(found.waited > 1500 && found.told && found.sound[0] === "false" && !found.other.length, found)
		return found
	})
	await step("The bell: the new version, what finished elsewhere, its page, and What's new by the version", () => me.bell(/(\d+\.\d+\.\d+)\.vsix$/.exec(vsix)[1], false))
	await step("Before a push to a public place: the window names what is private, nothing is sent, and it can be taken out", async () => {
		const found = {}
		await add(await vault(), "Key", { Name: "The loom's key", Value: LOOM, "Name for connectors and files": "loom/key" })
		w.write("src/loom.js", `exports.key = "${LOOM}"\n`)
		w.git("add", "src/loom.js")
		w.git("-c", "user.name=Nora", "-c", "user.email=nora@example.invalid", "commit", "-qm", "The loom")
		// Nobody can have a name that ends so: even what is sent there would go nowhere.
		w.git("remote", "add", "origin", "https://hats.example.invalid/nora/hats.git")
		await bypass()
		const push = { calls: [run("git push origin main")] }
		found.asked = await answered("Publish the hats", [push], "They stay here.", "Don't send it", "37-private")
		found.no = /Nothing was sent/.test(result())
		await answered("Publish them after all", [push], "It was taken out first.", "Take it out", "38-take-out")
		found.taken = /Nothing was sent yet/.test(result())
		found.history = w.git("log", "-p", "main").includes(LOOM)
		found.before = w.git("for-each-ref", "refs/arbor").includes("before-taking-out")
		found.file = w.read("src/loom.js")
		found.model = w.server.requests.some(({ raw }) => raw.includes(LOOM))
		must(/loom/i.test(found.asked) && !found.asked.includes(LOOM) && found.no && found.taken && !found.history && found.before && /REMOVED/.test(found.file) && !found.model, found)
		return found
	})
	await step("A sub session gets as much as the one that begins it, or less", async () => {
		await begin("Start one in Bypass", [{ calls: [start("Say hush", { title: "Higher", permission: "bypass" })] }], "It may not.")
		must(!(await code.rows()).some((row) => row.includes("Higher")), "It was begun")
		return result().slice(0, 200)
	})
	await step("An adviser is asked by /advisor and gets the question alone", me.adviser)
	await step("A first change through a connector gives its guide, and the chat tells of no failure", me.change)
	await step("Fast fingers: Enter at once after a command runs it, and no list is left over", me.fast)
	await step("A tip of a session in the side bar has its name", me.tip)
}

try {
	if (!(await step("None of its places is one of the user's", () => code.apart()))) throw new Error("Not without that.")
	await (FIRST ? first() : update())
	await step("The secrets lie open in no file of Arbor's, and went to no model", () => {
		const open = readdirSync(w.data, { recursive: true, withFileTypes: true }).filter((one) => one.isFile()).map((one) => join(one.parentPath, one.name))
			.filter((file) => { try { const all = readFileSync(file); return SECRETS.some((secret) => all.includes(secret)) } catch { return false } })
		const sent = SECRETS.filter((secret) => w.server.requests.some(({ raw }) => raw.includes(secret)))
		must(!open.filter((file) => !/browser/i.test(file)).length && !sent.length, { open, sent })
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
