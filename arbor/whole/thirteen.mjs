/**
 * What 5.0.13 brought, in VS Code: node arbor/whole/thirteen.mjs <before.vsix> <new.vsix> [steps] for an update with keys, and
 * node arbor/whole/thirteen.mjs --first <new.vsix> [steps] for a new user: an empty home, the guide, a model, the lesson, and one real search on the web.
 * That search is all that leaves this computer. Everything else is made up, and only made-up files go into the recycle bin.
 */
import { execFileSync } from "node:child_process"
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs"
import { constants, setPriority } from "node:os"
import { join, resolve } from "node:path"
import { act, browse, call, connector, run, start, testConnector } from "./calls.mjs"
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
const w = await new World(FIRST ? "thirteen-first" : "thirteen", await build(resolve(import.meta.dirname, "../../src")), { server: { key: "made-up-key-1123" } }).make({ start: false })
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

/** Turns the switch "Ask me each time" of this entry. */
const turn = async (name) => {
	const at = await vault()
	await until(name, async () => (await rows(at)).some((one) => one.includes(name)), 10_000)
	await at.run(`[...document.querySelectorAll('[aria-label="Secrets"] .row')].find((one) => one.innerText.includes(${JSON.stringify(name)})).querySelector('[aria-label="Change it"]').click()`)
	await until("its form", () => at.has("dialog [role=switch]"), 5000)
	await at.click("dialog [role=switch]")
	await at.click("dialog button", "Save")
	await until("it is saved", async () => !(await at.has("dialog")), 10_000)
	return (await rows(at)).find((one) => one.includes(name))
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

/** For a new user. */
async function first() {
	rmSync(join(w.data, "connect"), { recursive: true, force: true }) // As it is on a new computer: with the web search that comes along.
	if (!(await step("The made-up home, empty", () => code.standIn()))) throw new Error("Not without that.")
	await step("The first start: the page to connect a model, and the guide without one", async () => {
		code.install(vsix)
		await code.start(w.project)
		await code.bar()
		await code.command("Arbor: New Session")
		page = await code.shows("Connect your model")
		await shot("01-first-page")
		await page.click("button", /guide/i)
		const guide = await code.shows("The first time")
		await shot("02-guide")
		const text = await guide.text()
		must(/Ollama/.test(text) && /AGENTS\.md/.test(text) && !w.server.requests.length, text.slice(0, 300))
	})
	await step("A model by its address and key, and a session answers", async () => {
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
	})
	await step("The new session has a folder of its own in the user's folder, with Git in it", () => {
		const { folder } = readFileSync(join(w.data, "sessions/list.jsonl"), "utf8").trim().split("\n").map((line) => JSON.parse(line).kept).filter(Boolean).at(-1)
		must(folder.toLowerCase().startsWith(join(w.home, "Arbor").toLowerCase()) && existsSync(join(folder, ".git")), folder)
		return folder.slice(w.home.length)
	})
	await step("The lesson begins with the guide beside it, and is the first of the tasks", async () => {
		const asked = await task("Start here: learn Arbor", "I'm new to Arbor", [{ calls: [call("read_file", { file_path: "GUIDE.md" })] }, { calls: [call("list_models", {})] }], "Step one: your models.")
		await shot("04-lesson")
		must(!asked.length && /The first time/.test(given(/first time/i)), { asked, given: given(/./).slice(0, 200) })
	})
	await step("A real search on the web, without a key, a click or a question", async () => {
		const found = await begin("Search for something", [(request) => ({ calls: [call((request.body.tools ?? []).map((one) => one.function?.name).find((name) => /web_search/.test(name)) ?? "web_search_exa", { query: "history of the bowler hat", numResults: 2 })] })], "Searched.")
		const text = given(/./)
		await shot("05-search")
		must(!found.length && /https?:\/\//.test(text) && /hat/i.test(text), { found, text: text.slice(0, 300) })
		return text.slice(0, 120)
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
		const key = await fetch(address()).then(() => w.server.requests.some(({ raw }) => /(?:apiKey|X-Api-Key)\W+(?!\(hidden)[\w-]{20}/i.test(raw)))
		must(/Wool cap.*Top hat.*Rain hat.*Bowler/.test(found.stock) && !key, { ...found, key })
		return found
	})
}

/** For who had 5.0.12. */
async function update() {
	const old = home(w, ".arbor", code.storage, true)
	if (!(await step("The made-up home", () => code.standIn(old.key.toString("hex"))))) throw new Error("Not without that.")
	await step("The version before, with a sign-in, a card and a key", async () => {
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
			return await rows(at)
		} finally {
			await code.quit()
		}
	})
	await step("The update: vault, provider and chat are there, the web search is on, and one row behind the bell tells what is new", async () => {
		code.install(vsix)
		await code.start(w.project)
		await code.bar()
		await wait(2000)
		const all = await rows(await vault()), found = { all }
		found.keys = ["Hat shop", "Blue card", "The till's key"].filter((name) => !all.some((one) => one.includes(name)))
		found.asked = await begin("Say well", [], "Well.")
		const side = await code.side()
		await side.click("button", /^Notifications/)
		await wait(800)
		await shot("20-bell")
		found.news = (await side.text() + await (await code.tab()).text()).includes("5.0.13")
		must(!found.keys.length && !found.asked.length && found.news, found)
	})
	await step("Bypass by one rule: the recycle bin and what can be copied ask nothing, what would be gone for good asks", async () => {
		const found = {}
		writeFileSync(join(w.project, "made-up-old.log"), "old\n")
		mkdirSync(join(w.project, "private"), { recursive: true })
		writeFileSync(join(w.project, "private/made-up-gone.txt"), "kept nowhere else\n")
		await bypass()
		found.bin = await use("Delete the log", [{ calls: [call("delete_file", { file_path: "made-up-old.log" })] }], "The log is in the bin.")
		found.gone = !existsSync(join(w.project, "made-up-old.log"))
		await w.takeFromBin(join(w.project, "made-up-old.log"))
		found.copied = await use("Delete the private one", [{ calls: [run("Remove-Item private/made-up-gone.txt")] }], "It is deleted.")
		must(found.gone && !found.bin.other.length && !found.copied.other.length, found)
		return found
	})
	await step("Back to before a message: it tells what goes back, does it, and can be undone", async () => {
		await begin("Write a line", [{ calls: [call("write_file", { file_path: "made-up-line.txt", content: "a line\n" })] }], "The line is there.")
		const file = join(w.project, "made-up-line.txt")
		must(existsSync(file), "It wasn't written")
		await page.fill(WORDS.message, "/rewind")
		await page.key("Enter")
		await until("what goes back", async () => /made-up-line\.txt/.test(await page.text()) && page.has("button", /Chat and files/i), 10_000)
		await shot("21-rewind")
		await page.click("button", /Chat and files/i)
		await until("the file is gone", () => !existsSync(file), 15_000)
		await page.click("button", /Undo/i)
		await until("the file is back", () => existsSync(file), 15_000)
	})
	await step("A sub session gets as much or less; an adviser is asked by /advisor, without files, and nothing private goes out", async () => {
		const found = {}
		found.higher = await begin("Start one in Bypass", [{ calls: [start("Say hush", { title: "Higher", permission: "bypass" })] }], "It may not.")
		found.said = result().slice(0, 200)
		w.server.script("Which felt lasts longer?", { say: "Fur felt lasts longer." })
		await page.fill(WORDS.message, "/advisor Which felt lasts longer?")
		await page.key("Enter")
		await until("the choice of a model, or the answer", async () => /Fur felt lasts longer/.test(await page.text()) || page.has(".ask button", /birch/), 20_000)
		if (await page.has(".ask button", /birch-large/)) await page.click(".ask button", /birch-large/)
		await page.sees("Fur felt lasts longer.", 30_000)
		await shot("22-adviser")
		const asked = w.server.requests.find(({ raw }) => raw.includes("Which felt lasts longer?"))
		found.tools = asked.body.tools?.length ?? 0
		found.folder = asked.raw.includes("hat-shop") || asked.raw.includes(JSON.stringify(w.project).slice(1, -1))
		must(!found.tools && !found.folder && /bypass|more than/i.test(found.said), found)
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
