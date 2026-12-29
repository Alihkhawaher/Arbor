/** Steps in VS Code that more than one try-out has: `thirteen.mjs` for a release, `sandbox.mjs` on a fresh Windows. Each throws when it isn't as it should be. */

import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs"
import { join } from "node:path"
import { browse, call, connector, testConnector } from "./calls.mjs"
import { must } from "./code.mjs"
import { WORDS } from "./hand.mjs"
import { until, wait } from "./page.mjs"
import { timesSince } from "./times.mjs"

/** With this in its environment PowerShell needs about 8 seconds to start: .NET cleans its memory at each call into it, a switch of its own for finding faults. */
export const SLOW = { COMPLUS_MDA: "gcUnmanagedToManaged" }

/** The vault's entries on its page. */
const ROWS = '[aria-label="Secrets"] .row > button'

export const flat = (text) => text.replace(/\s+/g, " ").trim()

/** `shot` takes a picture of the window by its name. `me.page` is the tab that is worked in. */
export function stepsIn({ w, code, shot }) {
	const me = { page: null }
	const all = () => me.page.text()
	/** The dialog's words. */
	const dialog = async () => flat(await me.page.look("dialog", undefined, "([one]) => one?.element.innerText ?? ''"))
	const fresh = async () => {
		await code.command("Arbor: New Session")
		me.page = await code.shows("Tasks to try")
	}
	const put = async (text) => {
		await me.page.fill(WORDS.message, text)
		await me.page.key("Enter")
	}

	/** Sends this, says yes to what is asked, and tells what that was. */
	me.tell = async (text, turns, answer) => {
		const asked = []
		w.server.script(text, [...turns, { say: answer }])
		await put(text)
		await until(answer, async () => {
			if (await me.page.has("button", WORDS.allow)) {
				await wait(700)
				asked.push(flat(await me.page.look(".ask, [class*=ask]", undefined, "(all) => all.at(-1).element.innerText")).slice(0, 300))
				await me.page.click("button", WORDS.allow)
				await wait(500)
			}
			return (await all()).includes(answer)
		}, 60_000)
		return asked
	}
	me.begin = async (text, turns, answer) => (await fresh(), me.tell(text, turns, answer))
	me.bypass = async () => {
		await fresh()
		await me.page.click("radio", WORDS.bypass)
		await wait(600)
	}
	me.checked = (name, page = me.page) => page.look("radio", name, "(all) => all.some(({ element }) => element.ariaChecked === 'true' || element.checked)")
	/** Writes down in the page what is chosen there of Auto, Bypass and Secure, and whether something is asked, each time that it changes. */
	me.watch = () => me.page.run(`(() => {
		const from = performance.now(), seen = window.arborSeen = []
		const look = () => {
			const one = [...document.querySelectorAll("[role=radio][aria-checked=true]")].find((one) => /^(Auto|Bypass|Secure)$/.test(one.textContent.trim()))
			const now = (one?.textContent.trim() ?? "nothing") + (one?.matches(".unsure") ? ", being read," : "") + (document.querySelector(".ask button") ? " with a question" : "")
			if (seen.at(-1)?.[1] !== now) seen.push([((performance.now() - from) / 1000).toFixed(1), now])
		}
		look(), setInterval(look, 20) })()`)
	/** That this came to be chosen, and until then nothing else was and nothing was asked: the vault, where Bypass is kept, may take its time. */
	me.only = async (name) => {
		let seen = []
		await until(name, async () => (seen = await me.page.run("window.arborSeen")).at(-1)[1] === name, 30_000).catch(() => {})
		const told = `chosen was ${seen.map(([at, what]) => `${what} from ${at} s`).join(", ")}`
		must(seen.at(-1)?.[1] === name && seen.every(([, what]) => [name, `${name}, being read,`, "nothing"].includes(what)), told)
		return told
	}
	/** What the last tool gave the model. */
	me.result = () => w.server.requests.at(-1).body.messages.filter(({ role }) => role === "tool").map(({ content }) => (typeof content === "string" ? content : JSON.stringify(content))).at(-1)
	/** The page that this command opens, in whichever part of the window. */
	me.opened = async (command, ready) => {
		await code.command(command)
		return until(command, async () => {
			for (const id of await code.inSight()) {
				const at = await code.pageOf(id).catch(() => null)
				if (at && (await ready(at).catch(() => false))) return at
			}
		}, 30_000)
	}
	/** Types a command, waits until the list has it alone, and takes it. Until then Enter would be for the list of the letters before. */
	const give = async (command) => {
		await me.page.fill(WORDS.message, command)
		await until(`the list for ${command}`, async () => { const list = await me.page.names("option"); return list.length && list.every((one) => one.includes(command)) }, 10_000)
		await me.page.key("Enter")
	}
	/** Sends this, waits for a question with this button, presses it, and gives the question's words. */
	me.answered = async (text, turns, answer, button, name) => {
		w.server.script(text, [...turns, { say: answer }])
		await put(text)
		await until(`a question with ${button}`, () => me.page.has(".ask button", button), 60_000)
		await wait(700)
		const words = flat(await me.page.run("[...document.querySelectorAll('.ask')].at(-1).innerText"))
		await shot(name)
		await me.page.click(".ask button", button)
		await me.page.sees(answer, 60_000)
		return words
	}
	/** The vault's page, and what its rows say, in the order of their letters. */
	me.vault = () => me.opened("Arbor: Vault", (at) => at.has("heading", "Vault"))
	me.keys = async (at) => (await wait(1000), at.run(`[...document.querySelectorAll('${ROWS}')].map((one) => one.innerText.replace(/\\s+/g, " ").trim()).sort()`))
	const saved = async (at, fields) => {
		for (const [field, text] of Object.entries(fields)) await at.fill(field, text)
		await at.click("dialog button", "Save")
		await until("it is saved", async () => !(await at.has("dialog")), 10_000)
		return me.keys(at)
	}
	/** Presses the button of this row, which is there when one points at it. */
	const inRow = async (at, name, label) => must(await at.look(ROWS, new RegExp(name), `([one]) => { const button = one?.element.closest(".row").querySelector('[aria-label="${label}"]'); button?.click(); return !!button }`), `${label}: no row ${name}`)
	/** Puts something of this kind into the vault, by its form: "Sign-in", "Card", "Key" or "Note". */
	me.keep = async (kind, fields) => {
		const at = await me.vault()
		await at.click("button", "New")
		await at.click("dialog [role=radio]", kind)
		return saved(at, fields)
	}
	me.edit = async (name, fields) => { const at = await me.vault(); return await inRow(at, name, "Change it"), await until("its form", () => at.has("dialog button", "Save")), saved(at, fields) }
	me.remove = async (name) => {
		const at = await me.vault()
		await inRow(at, name, "Remove it")
		await at.click("dialog button", "Remove")
		await until("it is gone", async () => !(await at.has(ROWS, new RegExp(name))), 10_000)
	}
	/** What a hidden field has, as the user looks at it. */
	me.secret = async (name, field) => {
		const at = await me.vault()
		await at.click(ROWS, new RegExp(name))
		await at.click("dialog button", `Show: ${field}`)
		const value = await until("its value", () => at.run(`(() => { const row = [...document.querySelectorAll("dialog[open] tr")].find((one) => one.querySelector("th").innerText === ${JSON.stringify(field)}), text = row?.querySelector("code").innerText; return /••••/.test(text) ? "" : text })()`), 10_000)
		await at.click("dialog button", /^Close/)
		await until("it is closed", async () => !(await at.has("dialog")), 5000)
		return value
	}
	/** Clicks into the message box until it has had the keyboard for a second. */
	const kept = () => until("a message box that keeps the keyboard", async () => {
		await me.page.click("textbox", WORDS.message)
		for (let n = 0; n < 20; n++) if (await wait(50), !(await me.page.run("document.hasFocus() && Boolean(document.activeElement?.matches('textarea'))"))) return false
		return true
	})
	let looks
	/**
	 * What becomes of requests for these addresses from https://example.com/, in Arbor's browser: "went", "held back", or "stand-in" for an empty answer, which the Windows app's lists
	 * give some of them so that the page works all the same. "held back" is also what has no such host: the shield tells which. The page is opened once, by a session in Bypass.
	 * A .gif of that site is asked for as an image, as some rules hold for those alone. It isn't there: a 404 says that the site was asked.
	 */
	me.asks = async (text, urls) => {
		const open = looks ? [] : [{ calls: [browse("https://example.com/")] }]
		if (!looks) await me.bypass(), looks = text
		else await code.bar(), await code.press(looks, { most: 20_000 }), me.page = await code.shows(looks)
		if (me.patient) await kept()
		const script = `(async () => {
	const image = async (url) => {
		const one = new Image(), from = \`\${url}?\${Math.random()}\`
		await new Promise((done) => { one.onload = one.onerror = done; one.src = from })
		await new Promise((done) => setTimeout(done, 200))
		return performance.getEntriesByName(from).some((entry) => entry.responseStatus === 404)
	}
	const other = async (url) => {
		if (!(await fetch(url, { mode: "no-cors", cache: "no-store" }).then(() => true, () => false))) return "held back"
		// What another host says can't be read here, but Arbor's own answer can.
		return (await fetch(url, { cache: "no-store" }).then(async (one) => one.status === 200 && !(await one.text()), () => false)) ? "stand-in" : "went"
	}
	return Object.fromEntries(await Promise.all(${JSON.stringify(urls)}.map(async (url) => [url, /^https:..example.com.*gif$/.test(url) ? ((await image(url)) ? "went" : "held back") : await other(url)])))
})()`
		await me.tell(text, [...open, { calls: [call("browser_run", { script })] }], `That was: ${text}.`)
		const said = me.result()
		return Object.fromEntries(urls.map((url) => [url, ["went", "held back", "stand-in"].find((what) => said.includes(`"${url}": "${what}"`) || said.includes(`"${url}":"${what}"`)) ?? said.slice(0, 300)]))
	}
	const SHIELD = /^(What was left out|Ads are let in)/
	/** The browser's page with its shield: its name, and what opens under it. */
	me.shield = async () => {
		const at = await me.opened("Arbor: Browser", (page) => page.has("button", SHIELD))
		await at.click("button", SHIELD)
		const says = flat(await until("what stands under it", () => at.look(".left-out", undefined, "([one]) => one?.element.innerText"), 5000))
		return { at, says, name: (await at.names("button")).find((name) => SHIELD.test(name)) }
	}
	/** Lets the ads of the open page's site in, or leaves them out again. It loads the page again. */
	me.letIn = async (is) => {
		const { at } = await me.shield()
		await at.click("button", is ? "Let in for this site" : "Leave out again")
		await until("the shield", () => at.has("button", is ? /^Ads are let in/ : /^What was left out/), 20_000)
		await wait(1500)
	}
	/** The settings of the browser: the sites with ads and the own rules, as they stand there. */
	me.browserSettings = async () => {
		const at = await me.opened("Arbor: Settings", (page) => page.has("textbox", "Find a setting"))
		await at.click("[aria-label=Pages] .row > button", "Browser")
		await until("its rules", () => at.has("textbox", "Another rule"), 10_000)
		await wait(700)
		const sites = await at.look("textbox", "Sites with ads", "([one]) => one.element.value.split('\\n').filter(Boolean)")
		return { at, sites, rules: await at.run("[...document.querySelectorAll('[aria-label=\"Browser rules\"] .line-row code')].map((one) => one.innerText)") }
	}
	me.rule = async (text) => {
		const { at } = await me.browserSettings()
		await at.fill("Another rule", text)
		await at.key("Enter")
		await until("the rule", () => at.has("button", `Take away: ${text}`), 10_000)
	}
	/** The folder of the session that was changed last. */
	me.folder = () => readFileSync(join(w.data, "sessions/list.jsonl"), "utf8").trim().split("\n").map((line) => JSON.parse(line).kept).filter(Boolean).at(-1).folder

	/** The first page, as a new user finds it. */
	me.first = async () => {
		me.from = Date.now()
		await code.command("Arbor: New Session")
		me.page = await code.shows("Connect your model")
		await shot("first-page")
		const found = { full: await me.checked("Full"), folder: (await all()).includes("Folder for new sessions") }
		must(found.full && found.folder, found)
		return "Web search is on Full, and the folder for new sessions stands there"
	}
	/** The made-up server by its address and key, its model, and without another click the first message. `most`: how long the models may take; `took` hears their seconds at once, null when they never came, and over 5 s where the time went. */
	me.connect = async (most = 20_000, took = () => {}) => {
		const { page, from = Date.now() } = me
		await page.fill(/address/i, w.server.url)
		await page.key("Enter")
		// While it asks the server the form takes no Enter.
		await until("it wants a key", async () => /wants a key/.test(await page.text()), 15_000)
		await page.fill(/key/i, w.server.key)
		const begun = Date.now()
		await page.key("Enter")
		await until("the models", () => page.has("choice", "Model"), most).catch(async (error) => {
			const shown = await page.run(`[...document.querySelectorAll("[role=alert], [role=status]"), document.body].map((one) => one.innerText).filter(Boolean).join(" | ")`).catch((gone) => gone.message)
			took(null, timesSince(begun, from, { w, code }))
			throw new Error(`${error.message}. The page shows: ${flat(shown)}`)
		})
		const seconds = Math.round((Date.now() - begun) / 100) / 10
		took(seconds, seconds > 5 ? timesSince(begun, from, { w, code }) : [])
		await page.choose("Model", "birch-small")
		await until("the message box", () => page.has("textbox", WORDS.message), 20_000)
		await shot("ready")
		w.server.script("Say hello", { say: "Hello from the made-up model." })
		await put("Say hello")
		me.page = await code.shows("Hello from the made-up model.")
		await shot("first-answer")
		must(!(await me.page.has(".ask")), "Something was asked")
		return `the models after ${seconds} s`
	}

	/** Back by the window: only the chat, chat and files, and Undo of both. */
	me.rewind = async () => {
		const found = {}, first = "Write one line for me", there = async () => (await all()).includes("The line is there.")
		await me.begin(first, [{ calls: [call("write_file", { file_path: "made-up-line.txt", content: "a line\n" })] }], "The line is there.")
		const file = join(me.folder(), "made-up-line.txt")
		must(existsSync(file), `It wasn't written: ${file}`)
		const window = async () => {
			await put("/rewind")
			await me.page.click("dialog button", first)
			await until("what goes back", async () => /made-up-line\.txt/.test(await dialog()), 10_000)
		}
		/** It is undone at once, or after a window when something stays as it is. */
		const undo = async () => {
			await me.page.click("button", "Undo")
			await wait(1000)
			if (await me.page.has("dialog")) found.window = (await dialog()).slice(0, 200), await me.page.click("dialog button", "Undo")
			await until("the chat is back", there, 15_000)
		}
		await window()
		found.words = (await dialog()).slice(0, 300)
		await shot("rewind")
		await me.page.click("dialog button", "Only the chat")
		await until("the chat went back", async () => !(await there()), 15_000)
		found.kept = existsSync(file)
		await undo()
		await window()
		await me.page.click("dialog button", "Chat and files")
		await until("the chat and the file went back", async () => !existsSync(file) && !(await there()), 15_000)
		await shot("gone-back")
		await undo()
		await until("the file is back", () => existsSync(file), 15_000)
		must(found.kept && /goes away/.test(found.words), found)
		return "The chat alone, then chat and file; Undo brought both back"
	}

	/** The list after a slash, `/help`, and `/models` with its list. */
	me.slash = async () => {
		await fresh()
		await me.page.fill(WORDS.message, "/")
		await until("the list", () => me.page.has("option", "/help"), 10_000)
		const list = await me.page.names("option")
		await shot("slash")
		await give("/help")
		await until("the help", async () => /What can follow a slash/.test(await dialog()), 10_000)
		await shot("help")
		await me.page.click("dialog button", /^Close/)
		await give("/models")
		await until("the models", () => me.page.has("option", "birch-large"), 10_000)
		await shot("models")
		await me.page.key("Escape")
		must(["/advisor", "/models", "/rewind"].every((name) => list.some((one) => one.startsWith(name))), list)
	}

	/** `/advisor`: the agent writes the question, the user chooses who gets it, once, and that one gets nothing else. */
	me.adviser = async () => {
		const question = "Does fur felt or wool felt keep its shape for longer?", advice = "Fur felt lasts longer.", before = "Tell me of two felts"
		await me.begin(before, [], "There are fur felt and wool felt.")
		const folder = me.folder()
		// Its first try is sent back once, with what an adviser isn't to get.
		const asks = { calls: [call("arbor", { command: `/advisor ${question}` })] }
		w.server.script("/advisor Which felt", [asks, asks, { say: "I have asked." }])
		w.server.script(question, { say: advice })
		w.server.script(advice, { say: "So we take fur felt." })
		await put("/advisor Which felt")
		const choice = '.ask [role="combobox"]'
		await until("the choice of a model", () => me.page.has(choice), 30_000)
		await me.page.click(choice)
		await me.page.click("option", "birch-large")
		await me.page.click(".ask button", "Take this one")
		await me.page.sees("So we take fur felt.", 60_000)
		await shot("adviser")
		calm(await all())
		const asked = w.server.of(question).find(({ body }) => !body.tools?.length)
		must(asked?.body.model === "birch-large" && !asked.raw.includes(before) && !asked.raw.includes(JSON.stringify(folder).slice(1, -1)), asked?.raw.slice(0, 400) ?? "The adviser was never asked")
	}

	/** What was only sent back to be read first is no failure in the chat. */
	const calm = (text) => must(!/failed/i.test(text), `The chat tells of a failure: ${flat(text).slice(0, 600)}`)

	/** The first change through a connector gives its guide, and the second does it: nothing in the chat looks broken. */
	me.change = async () => {
		const folder = join(w.data, "connectors/made-up-shelf")
		for (const [file, text] of Object.entries({
			"connector.json": JSON.stringify({ title: "The made-up shelf", summary: "Puts made-up hats on a made-up shelf." }),
			"GUIDE.md": "put_hat puts one hat on the shelf.\n",
			"actions.mjs": `export const actions = [{ name: "put_hat", description: "Puts a hat on the shelf.", kind: "write",
	input: { type: "object", properties: { hat: { type: "string", description: "which hat" } }, required: ["hat"] },
	guide: { when: "To put a hat away.", returns: "Which hat lies there now.", example: { hat: "bowler" } },
	run: async ({ hat }) => ({ there: hat }) }]\n`,
			"tests/made-up-shelf.test.mjs": `import assert from "node:assert/strict"
import test from "node:test"
import { actions } from "../actions.mjs"
test("put_hat tells which hat lies there", async () => assert.equal((await actions[0].run({ hat: "bowler" })).there, "bowler"))\n`,
		})) mkdirSync(join(folder, file, ".."), { recursive: true }), writeFileSync(join(folder, file), text)
		const put = { calls: [connector("made-up-shelf", "put_hat", { hat: "bowler" })] }, given = []
		const asked = await me.begin("Put the hat on the shelf", [{ calls: [testConnector("made-up-shelf")] }, put, () => (given.push(me.result()), put), () => (given.push(me.result()), { say: "It lies there." })], "It lies there.")
		await shot("connector")
		must(/^Nothing was done yet/.test(given[0]) && /bowler/.test(given[1]) && !/Nothing was done/.test(given[1]), given.map((one) => one.slice(0, 300)))
		calm(await all())
		return { asked: asked.length, chat: flat(await all()).slice(0, 300) }
	}

	/** Enter at once after the last letter: the command runs, the message goes, and no list comes after it. */
	me.fast = async () => {
		const list = () => me.page.run("document.querySelectorAll('.float [role=option]').length"), found = {}
		/** All in one go, without waiting for the page in between. */
		const typed = (text) => Promise.all([me.page.send("Input.insertText", { text }), ...["keyDown", "keyUp"].map((type) => me.page.input("Key", { type, key: "Enter", code: "Enter", windowsVirtualKeyCode: 13, text: type === "keyDown" ? "\r" : undefined }))])
		await me.begin("Before I go back", [], "Something to go back from.")
		for (const [begun, rest] of [["", "/rewind"], ["/", "rewind"], ["/re", "wind"], ["/rewin", "d"]]) {
			const name = `${begun}|${rest}`
			await me.page.fill(WORDS.message, begun)
			if (begun) await until("the list of the letters before", list, 10_000)
			await typed(rest)
			const opened = await until("the window", async () => /before/i.test(await dialog()), 3000).then(() => true, () => false)
			await wait(1200)
			found[name] = [opened ? "runs" : "ENTER LOST", (await list()) ? "A LIST IS LEFT" : "no list"].join(", ")
			await shot(`fast-${rest}`)
			for (let n = 0; n < 3 && (await me.page.has("dialog")); n++) await me.page.key("Escape"), await wait(300)
		}
		w.server.script("Look at @nothing", [{ say: "There is nothing." }])
		await me.page.fill(WORDS.message, "Look at @")
		await until("the list of files", list, 10_000)
		await typed("nothing")
		found.message = await me.page.sees("There is nothing.", 10_000).then(() => "goes", () => "ENTER LOST")
		must(!/[A-Z]{4}/.test(Object.values(found).join()), found)
		return found
	}

	/** The tip beside a session in the side bar has the name that the session has now. */
	me.tip = async () => {
		const found = []
		for (const text of ["Tell me of the rain", "Tell me of the snow", "Tell me of the wind"]) {
			await me.begin(text, [], `That was ${text.split(" ").at(-1)}.`)
			await wait(1500)
			const side = await code.side()
			const at = await side.run(`(() => { const one = [...document.querySelectorAll(".tree .title")].find((each) => each.textContent === ${JSON.stringify(text)})?.getBoundingClientRect(); return one && { x: one.left + 20, y: one.top + one.height / 2, tip: document.querySelector(".tip")?.innerText.split("\\n")[0] ?? null } })()`)
			must(at, `No row for ${text}`)
			if (at.tip) found.push([text, at.tip])
			await shot(`tip-${text.split(" ").at(-1)}`)
			await side.input("Mouse", { type: "mouseMoved", ...(await side.shift(at)), button: "none" })
			await until("the tip", () => side.run("!!document.querySelector('.tip')"), 5000)
			found.push([text, await side.run("document.querySelector('.tip').innerText.split('\\n')[0]")])
		}
		must(found.every(([text, tip]) => text === tip), found)
		return `${found.length} tips`
	}

	/** What waits for the next step goes in at once. */
	me.sendNow = async () => {
		await fresh()
		w.server.script("Tell a slow story", [{ say: "It was a dark night, and it was long.", hold: "say" }])
		w.server.script("Make it short", [{ say: "The end." }])
		await put("Tell a slow story")
		await until("the story hangs", () => w.server.holding() > 0, 20_000)
		await put("Make it short")
		await me.page.sees("Goes in at the next step", 10_000)
		await shot("waits")
		const begun = Date.now()
		await me.page.click("link", "Send now")
		await me.page.sees("The end.", 20_000)
		must(!(await all()).includes("Goes in at the next step"), "It still waits")
		return `${Date.now() - begun} ms`
	}

	/** Pastes a made-up picture by the page's own event: the clipboard is the user's, and stays as it is. Gives what tells its file. */
	me.paste = async () => {
		await fresh()
		await me.page.look("textbox", WORDS.message, `async ([{ element }]) => {
			const canvas = Object.assign(document.createElement("canvas"), { width: 320, height: 200 }), pen = canvas.getContext("2d")
			pen.fillStyle = "#dfe8dc"; pen.fillRect(0, 0, 320, 200)
			const blob = await new Promise((done) => canvas.toBlob(done, "image/png")), data = new DataTransfer()
			data.items.add(new File([blob], "made-up hat.png", { type: "image/png" }))
			element.focus()
			element.dispatchEvent(new ClipboardEvent("paste", { clipboardData: data, bubbles: true, cancelable: true }))
		}`)
		const chip = () => me.page.run("document.querySelector('.file-chip.seen')?.dataset.file ?? ''")
		await until("the picture in the box", chip, 15_000)
		return chip
	}
	/** Sends the picture that is in the box: it has to be with the model. */
	me.sendPicture = async () => {
		await me.tell("What is on this picture?", [], "A green field.")
		await shot("picture-sent")
		must(/data:image\//.test(w.server.of("What is on this picture?").at(-1).raw), "No picture went to the model")
	}

	/** `show_media` and `show_visual`, in the session that is open. */
	me.shown = async () => {
		const folder = me.folder()
		writeFileSync(join(folder, "made-up-dot.png"), Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==", "base64"))
		writeFileSync(join(folder, "made-up-page.html"), `<!doctype html><title>Made-up page</title><body style="background:#dfe8dc"><h1>Hats of the week</h1>`)
		const asked = await me.tell("Show me both", [{ calls: [call("show_media", { paths: ["made-up-dot.png"], caption: "A made-up dot" })] }, { calls: [call("show_visual", { url: "made-up-page.html", caption: "The hats of the week" })] }], "There they are.")
		const pictures = await until("both in the chat", async () => {
			const found = await me.page.run("[...document.querySelectorAll('button.picture img')].map((one) => [one.alt, one.naturalWidth])")
			return found.length >= 2 && found.every(([, width]) => width > 0) && found
		}, 15_000)
		await shot("shown")
		must(!asked.length, asked)
		return pictures.map(([name]) => name).join(", ")
	}

	/** The chat that is open, as a file, by VS Code's own box. `words` have to stand in it. */
	me.save = async (file, words) => {
		const box = "document.querySelector('.quick-input-widget')?.checkVisibility()"
		await me.page.click("button", "This session")
		await me.page.click("item", WORDS.saveChat)
		await until("the form", () => me.page.has("dialog button", "Save"), 10_000)
		await me.page.click("dialog button", "Save")
		await until("VS Code's question where to", () => code.window.run(`${box} && document.querySelector('.quick-input-widget input').value.endsWith('.md')`), 15_000)
		await code.window.key("Control+a")
		await code.window.send("Input.insertText", { text: file })
		await wait(700)
		await shot("save")
		await code.window.key("Enter")
		const text = await until("the file", () => existsSync(file) && readFileSync(file, "utf8"), 15_000)
		must(words.every((one) => text.includes(one)), text.slice(0, 400))
		// VS Code says where it is, in a message that lies over the message box.
		await until("the message", async () => /The chat is saved in/.test(await code.told()), 10_000)
		await code.command("Notifications: Clear All Notifications")
		return `${text.length} characters`
	}

	/** The bell, its page and What's new. `version`: what runs; `isNew`: there was no Arbor before, so it has nothing to say of a new version. */
	me.bell = async (version, isNew) => {
		const found = {}, wants = (text) => [text.includes(`Arbor is now ${version}`) !== isNew, text.includes("Take your time")]
		await fresh()
		w.server.script("Take your time", [{ say: "I took my time.", hold: "start" }])
		await put("Take your time")
		await until("it works", () => w.server.holding() > 0, 20_000)
		await me.opened("Arbor: Settings", (at) => at.has("textbox", "Find a setting"))
		w.server.release()
		const side = await code.side()
		await until("a number at the bell", () => side.has("button", /^Notifications, \d+ new/), 20_000)
		await side.click("button", /^Notifications/)
		await until("the list of the bell", () => side.has("button", "See all"), 10_000)
		await wait(500)
		await shot("bell")
		found.list = wants(flat(await side.text()))
		await side.click("button", "See all")
		found.page = wants(flat(await (await code.shows("Mark all as seen")).text()))
		await shot("notifications")
		await side.click("button", /what's new$/)
		const news = await code.shows(`This is Arbor ${version}.`)
		// Its list comes a moment after its head.
		await until("what is new", async () => (await news.text()).includes("Start here: learn Arbor"), 10_000).catch(() => {})
		const told = flat(await news.text())
		found.news = ["Start here: learn Arbor", "5.0.12", "Read the guide"].map((words) => told.includes(words))
		await shot("news")
		must(Object.values(found).flat().every(Boolean), found)
	}
	return me
}
