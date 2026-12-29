/**
 * What 5.0.12 brought, in VS Code: "Ask me each time" in the vault, a card on a payment form, ChatGPT by subscription: node arbor/whole/twelve.mjs <before.vsix> <new.vsix> [steps].
 * The card, the sites, the connector and Claude Code are made up, and a real Claude Code or Codex is never started.
 */
import { execFileSync } from "node:child_process"
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs"
import { constants, setPriority } from "node:os"
import { join, resolve } from "node:path"
import { act, browse, call, connector, testConnector } from "./calls.mjs"
import { Code, must } from "./code.mjs"
import { WORDS } from "./hand.mjs"
import { until, wait } from "./page.mjs"
import { home } from "./scenarios/moved.mjs"
import { WELL } from "./server.mjs"
import { build, OUT, World } from "./world.mjs"


const SHOTS = join(OUT, "pictures/twelve")
setPriority(constants.priority.PRIORITY_BELOW_NORMAL)
mkdirSync(SHOTS, { recursive: true })
const [older, vsix] = process.argv.slice(2)
const w = await new World("twelve", await build(resolve(import.meta.dirname, "../../src")), { server: { key: "made-up-key-1123" } }).make({ start: false })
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
const CARD = "4111111111111111", FORMS = [CARD, CARD.match(/.{4}/g).join(" "), CARD.match(/.{4}/g).join("+"), CARD.match(/.{4}/g).join("-")]
const SECRETS = [`${WELL}-shop`, "made-up-till-key-88", ...FORMS]
const TILL = {
	"connector.json": JSON.stringify({ title: "The till", summary: "Opens the made-up till." }),
	"GUIDE.md": "Open it with open_till.\n",
	"actions.mjs": `export const actions = [{ name: "open_till", description: "Opens the till.", kind: "write", input: { type: "object", properties: {} },
		guide: { when: "To open it.", returns: "What it said.", watch: "It is loud.", example: {} },
		run: async (args, ctx) => ({ said: "The till opened with " + (await ctx.secrets.get("till/key", "The key of the till")) }) }]\n`,
	"tests/made-up-till.test.mjs": `import assert from "node:assert/strict"
import test from "node:test"
import { actions } from "../actions.mjs"
test("open_till opens it", async () => assert.match((await actions.find(({ name }) => name === "open_till").run({}, { secrets: { get: async () => "x" } })).said, /opened with x/))
`,
}

try {
	if (!(await step("None of its places is one of the user's", () => code.apart()))) throw new Error("Not without that.")
	const old = home(w, ".arbor", code.storage, true)
	if (!(await step("The made-up home", () => code.standIn(old.key.toString("hex"))))) throw new Error("Not without that.")
	const site = `${w.server.origin}/site`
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
	await step("The update: the sign-in, the card and the key are there, and the card asks each time", async () => {
		code.install(vsix)
		await code.start(w.project)
		await code.bar()
		await wait(2000)
		const all = await rows(await vault()), of = (name) => all.find((one) => one.includes(name)) ?? ""
		await shot("01-vault")
		must(/asks each time/.test(of("Blue card")) && of("Hat shop") && !/asks/.test(of("Hat shop")) && of("till") && !/asks/.test(of("till")), all)
		return all
	})
	await step("Ask me each time, a sign-in: in Bypass the browser's fill asks, Enter is no yes, No fills nothing in, a yes counts once", async () => {
		const found = {}, sign = [{ calls: [browse(`${site}/sign-in`)] }, { calls: [act({ action: "fill" })] }], count = () => w.server.signed.length
		await bypass()
		found.before = [await use("Sign in as before", sign, "I am in."), count()]
		found.row = await turn("Hat shop")
		await bypass()
		found.no = [await use("Sign in, says no", sign, "It wasn't allowed.", ["Don't"]), count(), result().slice(0, 200)]
		found.yes = [await use("Sign in, says yes", sign, "I am in now.", ["Use it"]), count(), w.server.signed.at(-1)?.user]
		found.again = [await use("Sign in once more", sign, "In once more.", ["Use it"]), count()]
		found.off = await turn("Hat shop")
		await bypass()
		found.after = [await use("Sign in without", sign, "In without a question.")].concat(count())
		const asks = ([one, signed], vaults, sum) => one.vault.length === vaults && one.enter.every((said) => said === "no yes") && !one.other.length && signed === sum
		must(asks(found.before, 0, 1) && /asks each time/.test(found.row) && asks(found.no, 1, 1) && /didn't allow/.test(found.no[2]) && asks(found.yes, 1, 2) && asks(found.again, 1, 3) && !/asks/.test(found.off) && asks(found.after, 0, 4), found)
		return found
	})
	await step("Ask me each time, a key: a connector that reads it asks in Bypass, too, and without the switch it doesn't", async () => {
		// The first call in a session only gives the connector's guide.
		const found = {}, open = [{ calls: [connector("made-up-till", "open_till")] }], first = [...open, ...open], opens = () => /opened with/.test(result())
		for (const [file, text] of Object.entries(TILL)) mkdirSync(join(w.data, "connectors/made-up-till", file, ".."), { recursive: true }), writeFileSync(join(w.data, "connectors/made-up-till", file), text)
		await bypass()
		found.before = [await use("Open the till", [{ calls: [testConnector("made-up-till")] }, ...first], "The till is open."), opens(), result().slice(0, 160)]
		found.row = await turn("till")
		await bypass()
		found.no = [await use("Open the till, no", first, "It stays shut.", ["Don't"]), opens(), result().slice(0, 200)]
		found.yes = [await use("Open the till, yes", open, "It is open now.", ["Use it"]), opens()]
		found.again = [await use("Open it once more", open, "Open once more.", ["Use it"]), opens()]
		found.off = await turn("till")
		await bypass()
		found.after = [await use("Open it without", first, "Open without a question."), opens()]
		const asks = ([one, open], vaults, is) => one.vault.length === vaults && one.enter.every((said) => said === "no yes") && open === is
		must(asks(found.before, 0, true) && /asks each time/.test(found.row) && asks(found.no, 1, false) && asks(found.yes, 1, true) && asks(found.again, 1, true) && !/asks/.test(found.off) && asks(found.after, 0, true), found)
		return found
	})
	await step("A card on a payment page: it asks at once, fills in and sends nothing; its number is nowhere but there", async () => {
		const found = {}, picture = { calls: [call("browser_read", { what: "screenshot" })] }
		await bypass()
		found.no = [await use("Pay, says no", [{ calls: [browse(`${site}/pay`)] }, { calls: [act({ action: "fill" })] }], "The card wasn't allowed.", ["Don't"]), w.server.paid.length, result().slice(0, 160)]
		found.yes = [await use("Pay, says yes", [{ calls: [act({ action: "fill" })] }], "The card is filled in.", ["Use it"]), w.server.paid.length, /The card "Blue card" is filled in[^\n]*/.exec(result())?.[0] ?? result()]
		await use("Take a picture", [picture], "That was the picture.")
		found.picture = result().slice(0, 160)
		await shot("30-filled")
		const chat = await page.text()
		// The page is on this computer, so it is the user's own and paying there asks nothing. On another's it does: src/extras/browser/cards.test.ts.
		found.press = await use("Now press Pay", [{ calls: [act({ action: "click", target: "Pay now" })] }], "It is paid.")
		const [paid] = w.server.paid
		found.paid = [w.server.paid.length, paid?.number.replace(/\D/g, "") === CARD, paid?.holder, paid?.until, paid?.code === "737"]
		const at = await fromSide("History", (at) => at.has("heading", "History"))
		await wait(800)
		await shot("31-history")
		const texts = { chat: chat + await page.text().catch(() => ""), history: await at.text(), model: w.server.requests.map(({ raw }) => raw).join("\n") }
		found.open = Object.entries(texts).filter(([, text]) => FORMS.some((form) => text.includes(form)) || /["=]737\b/.test(text)).map(([name]) => name)
		must(found.no[0].vault.length === 1 && !found.no[1] && found.yes[0].vault.length === 1 && !found.yes[1] && [...found.no[0].enter, ...found.yes[0].enter].every((said) => said === "no yes") && /Nothing was sent/.test(found.yes[2]) && /no picture/.test(found.picture)
			&& !found.press.other.length && found.paid.join() === "1,true,Nora Made-up,08/29,true" && !found.open.length, found)
		return found
	})
	await step("ChatGPT is the last provider, not the default, and says that Codex isn't there; Claude with the made-up program answers", async () => {
		const found = {}, place = join(w.home, ".local/bin"), exe = join(place, "claude.exe")
		const paths = (w.env().PATH ?? w.env().Path ?? "").split(";").filter((folder) => folder && ["claude.exe", "node_modules/@anthropic-ai/claude-code/bin/claude.exe"].some((name) => existsSync(join(folder, name))))
		must(!paths.length, "A real Claude Code is on the PATH: nothing is tried")
		must(!(w.env().PATH ?? w.env().Path ?? "").split(";").some((folder) => folder && ["codex.exe", "codex.cmd", "node_modules/@openai/codex"].some((name) => existsSync(join(folder, name)))), "A real Codex is on the PATH: nothing is tried")
		const usual = () => JSON.parse(readFileSync(join(w.data, "settings.json"), "utf8"))
		const before = JSON.stringify(usual())
		let at = await settings("Models")
		await at.click("button", "Add one")
		await until("the form", () => at.has("choice", /^Provider:/), 5000)
		found.chosen = await at.look("choice", /^Provider:/, "([one]) => one.name")
		await at.click("choice", /^Provider:/)
		await until("the list", () => at.has("option", /^Claude, with your subscription/), 5000)
		found.last = (await at.names("option")).at(-1).slice(0, 120)
		await at.click("option", /^ChatGPT, with your subscription/)
		await at.click("dialog button", "Save")
		await until("what is said of Codex", () => at.has(".field-wrong"), 20_000)
		found.codex = flat(await at.run("document.querySelector('dialog .field-wrong').innerText"))
		await shot("49-no-codex")
		await at.click("choice", /^Provider:/)
		await until("the list", () => at.has("option", /^Claude, with your subscription/), 5000)
		await at.click("option", /^Claude, with your subscription/)
		await at.click("dialog button", /^(Save|Try again)$/)
		await until("what is said of Claude Code", async () => (await at.has(".field-wrong")) && /Claude Code/.test(await at.run("document.querySelector('dialog .field-wrong').innerText")), 20_000)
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
		must(!/subscription/.test(found.chosen) && /^ChatGPT, with your subscription/.test(found.last) && /Codex isn't on this computer/.test(found.codex) && /isn't on this computer/.test(found.said) && found.default && /birch/.test(found.usual) && found.step && found.got && !found.key, found)
		return found
	})

	await step("Esc closes the card about the context right after the press", async () => {
		await begin("Hello there", [], "Hello to you.")
		const found = []
		for (let time = 0; time < 2; time++) {
			await page.click("button", /^Context: /)
			await until("the card", () => page.has("radio", "Slide"), 5000)
			await page.key("Escape")
			found.push(await until("it is closed", async () => !(await page.has("radio", "Slide")), 1500).then(() => true, () => false))
			if (!found.at(-1)) await page.click("button", /^Context: /)
		}
		must(found.every(Boolean), found)
	})
	await step("The secrets lie open in no file of Arbor's, and went to no model", () => {
		// The folders of the browser are its own: a site's page may keep what it likes there.
		const open = readdirSync(w.data, { recursive: true, withFileTypes: true }).filter((one) => one.isFile()).map((one) => join(one.parentPath, one.name))
			.filter((file) => { try { const all = readFileSync(file); return SECRETS.some((secret) => all.includes(secret)) } catch { return false } })
		const sent = SECRETS.filter((secret) => w.server.requests.some(({ raw }) => raw.includes(secret)))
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
