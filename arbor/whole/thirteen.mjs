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
import { build, OUT, World } from "./world.mjs"

const SHOTS = join(OUT, "pictures/thirteen")
setPriority(constants.priority.PRIORITY_BELOW_NORMAL)
mkdirSync(SHOTS, { recursive: true })
const words = process.argv.slice(2).filter((one) => one !== "--first")
/** A new user: nothing of an older Arbor, no model. Else an update of the version before, with keys. */
const FIRST = process.argv.includes("--first")
const [older, vsix] = FIRST ? [null, words[0]] : words
const w = await new World(FIRST ? "thirteen-first" : "thirteen", await build(resolve(import.meta.dirname, "../../src")), { server: { key: "made-up-key-1123", levels: ["low", "medium", "high"] } }).make({ start: false })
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

const bypass = async () => {
	await code.command("Arbor: New Session")
	page = await code.shows("Tasks to try")
	await page.click("radio", WORDS.bypass)
	await wait(600)
}
/** Sends this. The vault's questions are answered with `choices`, one after the other, but first Enter is tried. All else that is asked is allowed. */
const use = async (text, turns, answer, choices = []) => {
	const found = { vault: [], other: [], enter: [] }
	w.server.script(text, [...turns, { say: answer }])
	await page.fill(WORDS.message, text)
	await page.key("Enter")
	await until(answer, async () => {
		if (await page.has(".ask button", "Use it")) {
			await wait(700)
			found.vault.push(flat(await page.run("document.querySelector('.ask').innerText")))
			const came = [w.server.signed.length, w.server.paid.length].join()
			for (const key of ["Enter", "Control+Enter"]) await page.key(key), await wait(400)
			found.enter.push(await page.has(".ask button", "Use it") && came === [w.server.signed.length, w.server.paid.length].join() ? "no yes" : "TAKEN AS A YES")
			await shot(`ask-${text.replace(/\W+/g, "-")}`)
			await page.click(".ask button", choices.shift() ?? "Don't")
			await wait(500)
		} else if (await page.has("button", WORDS.allow)) {
			await wait(700)
			found.other.push(flat(await page.run("[...document.querySelectorAll('.ask')].at(-1)?.innerText ?? ''")).slice(0, 200))
			await page.click("button", WORDS.allow)
			await wait(500)
		}
		return (await page.text()).includes(answer)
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
	page = await code.shows("Tasks to try")
	if (!(await page.has("button", new RegExp(title)))) await page.click("button", /Tasks to try/)
	await page.click("button", new RegExp(title))
	page = await code.shows(first)
	return allowing(answer)
}
/** Until this is said; whatever asks meanwhile is allowed and told. */
const allowing = async (answer, most = 90_000) => {
	const asked = []
	await until(answer, async () => {
		if (await page.has("button", WORDS.allow)) {
			await wait(700)
			asked.push(flat(await page.run("[...document.querySelectorAll('.ask')].at(-1)?.innerText ?? ''")).slice(0, 200))
			await page.click("button", WORDS.allow)
			await wait(500)
		}
		return (await page.text()).includes(answer)
	}, most)
	return asked
}
/** What a tool gave back, by a word of it: the newest first. */
const given = (words) => w.server.requests.at(-1).body.messages.filter(({ role }) => role === "tool").map(({ content }) => (typeof content === "string" ? content : JSON.stringify(content))).reverse().find((text) => words.test(text)) ?? ""
const SECRETS = [`${WELL}-shop`, "made-up-till-key-88", "4111111111111111"], CARD = SECRETS[2]

const checked = (name) => page.look("radio", name, "(all) => all.some(({ element }) => element.ariaChecked === 'true' || element.checked)")
/** Sends this, waits for a question with this button, presses it, and gives the question's words. */
const answered = async (text, turns, answer, button, name) => {
	w.server.script(text, [...turns, { say: answer }])
	await page.fill(WORDS.message, text)
	await page.key("Enter")
	await until(`a question with ${button}`, () => page.has(".ask button", button), 60_000)
	await wait(700)
	const words = flat(await page.run("[...document.querySelectorAll('.ask')].at(-1).innerText"))
	await shot(name)
	await page.click(".ask button", button)
	await page.sees(answer, 60_000)
	return words
}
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
	found.switches = await page.names("switch")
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
		await code.command("Arbor: New Session")
		page = await code.shows("Connect your model")
		await shot("01-first-page")
		const found = { full: await checked("Full"), folder: (await page.text()).includes("Folder for new sessions") }
		await page.click("button", /guide/i)
		const guide = await code.shows("The first time")
		await shot("02-guide")
		const text = await guide.text()
		must(found.full && found.folder && /Ollama/.test(text) && /AGENTS\.md/.test(text) && !w.server.requests.length, found)
	})
	await step("The model by its address and key, and without another click a message and its answer", async () => {
		await code.command("View: Close All Editors")
		await code.command("Arbor: New Session")
		page = await code.shows("Connect your model")
		await page.fill(/address/i, w.server.url)
		await page.key("Enter")
		await until("it wants a key", () => page.has("textbox", /key/i), 15_000)
		await page.fill(/key/i, w.server.key)
		await page.key("Enter")
		await until("the models", () => page.has("choice", "Model"), 20_000)
		await page.choose("Model", "birch-small")
		await until("the message box", () => page.has("textbox", WORDS.message), 20_000)
		await shot("03-ready")
		w.server.script("Say hello", { say: "Hello from the made-up model." })
		await page.fill(WORDS.message, "Say hello")
		await page.key("Enter")
		page = await code.shows("Hello from the made-up model.")
		must(!(await page.has(".ask")), "Something was asked")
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
		page = await code.shows("The table stays.")
		await wait(800)
		found.still = await checked(WORDS.bypass)
		found.after = await use("Once more after the reload", [{ calls: [run("echo again > made-up-again.txt")] }], "Once more it ran.")
		const questions = [found.everyday, found.loose, found.after].flatMap(({ other, vault }) => [...other, ...vault])
		must(!questions.length && found.made && found.copy && found.hats === 1 && found.still && existsSync(join(w.project, "made-up-again.txt")), found)
		return found
	})

	await step("Rewind: the window, only the chat, chat and files, and Undo of both", async () => {
		const found = {}, file = join(w.project, "made-up-line.txt"), first = "Write one line for me"
		await begin(first, [{ calls: [call("write_file", { file_path: "made-up-line.txt", content: "a line\n" })] }], "The line is there.")
		must(existsSync(file), "It wasn't written")
		const window = async () => {
			await page.fill(WORDS.message, "/rewind")
			await page.key("Enter")
			await page.click("dialog button", first)
			await until("what goes back", async () => /made-up-line\.txt/.test(await page.look("dialog", undefined, "([one]) => one?.element.innerText ?? ''")), 10_000)
		}
		const there = async () => (await page.text()).includes("The line is there.")
		/** It is undone at once, or after a window when something stays as it is. */
		const undo = async () => {
			await page.click("button", "Undo")
			await wait(1000)
			if (await page.has("dialog")) found.window = flat(await page.look("dialog", undefined, "([one]) => one.element.innerText")).slice(0, 200), await page.click("dialog button", "Undo")
			await until("the chat is back", there, 15_000)
		}
		await window()
		found.words = flat(await page.look("dialog", undefined, "([one]) => one.element.innerText")).slice(0, 300)
		await shot("23-rewind")
		await page.click("dialog button", "Only the chat")
		await until("the chat went back", async () => !(await there()), 15_000)
		found.kept = existsSync(file)
		await undo()
		await window()
		await page.click("dialog button", "Chat and files")
		await until("the chat and the file went back", async () => !existsSync(file) && !(await there()), 15_000)
		await shot("24-gone-back")
		await undo()
		await until("the file is back", () => existsSync(file), 15_000)
		must(found.kept && /goes away/.test(found.words), found)
		return found
	})

	await step("A picture that is pasted is drawn on, and the model gets what was drawn", async () => {
		await code.command("Arbor: New Session")
		page = await code.shows("Tasks to try")
		// The page's own event with a made-up picture: the clipboard is the user's, and stays as it is.
		await page.look("textbox", WORDS.message, `async ([{ element }]) => {
			const canvas = Object.assign(document.createElement("canvas"), { width: 320, height: 200 }), pen = canvas.getContext("2d")
			pen.fillStyle = "#dfe8dc"; pen.fillRect(0, 0, 320, 200)
			const blob = await new Promise((done) => canvas.toBlob(done, "image/png")), data = new DataTransfer()
			data.items.add(new File([blob], "made-up hat.png", { type: "image/png" }))
			element.focus()
			element.dispatchEvent(new ClipboardEvent("paste", { clipboardData: data, bubbles: true, cancelable: true }))
		}`)
		const chip = () => page.run("document.querySelector('.file-chip.seen')?.dataset.file ?? ''")
		const before = await until("the picture in the box", chip, 15_000)
		await page.click(".file-chip.seen button")
		const box = await until("the picture to draw on", () => page.look('[aria-label="Draw on the picture"]', undefined, "([one]) => { const at = one?.element.getBoundingClientRect(); return at && { x: at.left, y: at.top, width: at.width, height: at.height } }"), 10_000)
		for (let n = 0; n <= 10; n++) {
			const to = await page.shift({ x: box.x + box.width * (0.2 + 0.06 * n), y: box.y + box.height * (n % 2 ? 0.7 : 0.3) })
			if (!n) await page.input("Mouse", { type: "mouseMoved", ...to, button: "none" })
			await page.input("Mouse", { type: n === 0 ? "mousePressed" : n === 10 ? "mouseReleased" : "mouseMoved", ...to, button: "left", buttons: n === 10 ? 0 : 1, clickCount: 1 })
			await wait(30)
		}
		await wait(300)
		await shot("25-drawn")
		must(await page.run(`document.querySelectorAll('[aria-label="Draw on the picture"] path').length > 0`), "Nothing was drawn")
		await page.click("dialog button", "Done")
		const after = await until("the drawn picture in its place", async () => { const now = await chip(); return now !== before && now }, 10_000)
		must(!readFileSync(after).equals(readFileSync(before)), [before, after])
		await tell("What is on this picture?", [], "A line across a green field.")
		const { raw } = w.server.of("What is on this picture?").at(-1)
		await shot("26-sent")
		must(raw.includes(readFileSync(after).toString("base64").slice(0, 200)) || /data:image\//.test(raw), "No picture went to the model")
	})
	await step("Send now: what waits goes in at once", async () => {
		await code.command("Arbor: New Session")
		page = await code.shows("Tasks to try")
		w.server.script("Tell a slow story", [{ say: "It was a dark night, and it was long.", hold: "say" }])
		w.server.script("Make it short", [{ say: "The end." }])
		await page.fill(WORDS.message, "Tell a slow story")
		await page.key("Enter")
		await until("the story hangs", () => w.server.holding() > 0, 20_000)
		await page.fill(WORDS.message, "Make it short")
		await page.key("Enter")
		await page.sees("Goes in at the next step", 10_000)
		await shot("27-waits")
		const begun = Date.now()
		await page.click("link", "Send now")
		await page.sees("The end.", 20_000)
		must(!(await page.text()).includes("Goes in at the next step"), "It still waits")
		return `${Date.now() - begun} ms`
	})
	await step("The list after a slash, /help, and how much the model thinks", async () => {
		const found = {}
		await code.command("Arbor: New Session")
		page = await code.shows("Tasks to try")
		await page.fill(WORDS.message, "/")
		await until("the list", () => page.has("option", "/help"), 10_000)
		found.list = await page.names("option")
		await shot("28-slash")
		await page.fill(WORDS.message, "/help")
		await until("the list for it", () => page.has("option", "/help"), 10_000)
		await page.key("Enter")
		await until("the help", () => page.has("dialog", undefined), 10_000)
		found.help = (await page.text()).includes("What can follow a slash")
		await page.click("dialog button", /^Close/)
		await page.click("choice", "Thinking")
		found.levels = await page.names("option")
		await shot("29-levels")
		await page.click("option", "Thinks a little")
		await tell("Think a little", [], "I thought a little.")
		found.sent = /effort"?\s*:\s*"low"/.exec(w.server.of("Think a little").at(-1).raw)?.[0]
		must(["/advisor", "/models", "/rewind"].every((name) => found.list.some((one) => one.startsWith(name))) && found.help && found.sent, found)
		return found
	})
	await step("The second grip: how much of the chat stays, kept for this session", async () => {
		await begin("Begin with the grip", [], "I begin.")
		const open = async () => {
			await page.click("button", /^Context: /)
			await until("the grips", () => page.has("input.stays"), 5000)
			return Number(await page.look("input.stays", undefined, "([one]) => (one.element.focus(), one.element.value)"))
		}
		const before = await open()
		for (let n = 0; n < 4; n++) await page.key("ArrowLeft"), await wait(500), await page.look("input.stays", undefined, "([one]) => one.element.focus()")
		await wait(800)
		await shot("30-grips")
		await page.key("Escape")
		const after = await open()
		await page.key("Escape")
		must(after < before, [before, after])
		return `${before} to ${after}`
	})
	await step("show_media and show_visual: a picture in the chat, and a page that a press opens", async () => {
		writeFileSync(join(w.project, "made-up-dot.png"), Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==", "base64"))
		writeFileSync(join(w.project, "made-up-page.html"), `<!doctype html><title>Made-up page</title><body style="background:#dfe8dc"><h1>Hats of the week</h1>`)
		await bypass()
		const found = await use("Show me both", [{ calls: [call("show_media", { paths: ["made-up-dot.png"], caption: "A made-up dot" })] }, { calls: [call("show_visual", { url: "made-up-page.html", caption: "The hats of the week" })] }], "There they are.")
		await until("both in the chat", async () => (await page.has("button.picture img", "A made-up dot")) || (await page.run("document.querySelectorAll('button.picture img').length")) >= 2, 15_000)
		found.pictures = await page.run("[...document.querySelectorAll('button.picture img')].map((one) => [one.alt, one.naturalWidth])")
		await shot("31-shown")
		must(found.pictures.length >= 2 && found.pictures.every(([, width]) => width > 0) && !found.other.length, found)
		return found
	})

	await step("The browser beside the chat: a click of the user while the model works, the sound, and what is left out", async () => {
		const found = {}
		await bypass()
		w.server.script("Look at the shop", [{ calls: [browse(`${w.server.origin}/site`)] }, { hold: "start", calls: [act({ action: "scroll", text: "down" })] }, { say: "I looked at it." }])
		await page.fill(WORDS.message, "Look at the shop")
		await page.key("Enter")
		await until("the model waits with its next step", () => w.server.holding() > 0, 60_000)
		await page.click("button", "Open the browser beside this chat")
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
		await page.sees("I looked at it.", 30_000)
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
	await step("The bell: the new version, what finished elsewhere, its page, and What's new by the version", async () => {
		const found = {}
		await code.command("Arbor: New Session")
		page = await code.shows("Tasks to try")
		w.server.script("Take your time", [{ say: "I took my time.", hold: "start" }])
		await page.fill(WORDS.message, "Take your time")
		await page.key("Enter")
		await until("it works", () => w.server.holding() > 0, 20_000)
		await opened("Arbor: Settings", (at) => at.has("textbox", "Find a setting"))
		w.server.release()
		const side = await code.side()
		await until("a number at the bell", () => side.has("button", /^Notifications, \d+ new/), 20_000)
		await side.click("button", /^Notifications/)
		await wait(800)
		await shot("34-bell")
		const list = flat(await side.text())
		found.list = [/Arbor is now 5\.0\.13/.test(list), /Take your time/.test(list)]
		await side.click("button", "See all")
		const all = await code.shows("Mark all as seen")
		const text = flat(await all.text())
		found.page = ["Arbor is now 5.0.13", "Take your time"].map((words) => text.includes(words))
		await shot("35-notifications")
		await side.click("button", /what's new$/)
		const news = await code.shows("This is Arbor 5.0.13.")
		const told = flat(await news.text())
		found.news = ["Start here: learn Arbor", "5.0.12", "Read the guide"].map((words) => told.includes(words))
		await shot("36-news")
		must([...found.list, ...found.page, ...found.news].every(Boolean), found)
		return found
	})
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
	await step("A sub session gets as much or less; an adviser is asked by /advisor and sees the question alone", async () => {
		const found = {}, question = "Does fur felt or wool felt keep its shape for longer?", advice = "Fur felt lasts longer."
		found.higher = await begin("Start one in Bypass", [{ calls: [start("Say hush", { title: "Higher", permission: "bypass" })] }], "It may not.")
		found.said = result().slice(0, 200)
		found.begun = (await code.rows()).some((row) => row.includes("Higher"))
		// The agent writes the question. Its first try is sent back once, with what an adviser isn't to get.
		const asks = { calls: [call("arbor", { command: `/advisor ${question}` })] }
		w.server.script("/advisor Which felt", [asks, asks, { say: "I have asked." }])
		w.server.script(question, { say: advice })
		w.server.script(advice, { say: "So we take fur felt." })
		await page.fill(WORDS.message, "/advisor Which felt")
		await page.key("Enter")
		const choice = '.ask [role="combobox"]'
		await until("the choice of a model", () => page.has(choice), 30_000)
		await page.click(choice)
		await page.click("option", "birch-large")
		await page.click(".ask button", "Take this one")
		await page.sees("So we take fur felt.", 60_000)
		await shot("39-adviser")
		const asked = w.server.of(question).find(({ body }) => !body.tools?.length)
		found.alone = asked?.body.model === "birch-large" && !asked.raw.includes("Start one in Bypass") && !asked.raw.includes(JSON.stringify(w.project).slice(1, -1))
		must(!found.begun && found.alone, found)
		return found
	})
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
