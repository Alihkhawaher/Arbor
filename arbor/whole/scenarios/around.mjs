/** What is around a conversation: providers, settings, MCP servers, the vault, memory, connectors, the browser, media, templates. */

import { existsSync } from "node:fs"
import { join } from "node:path"
import { act, askSecret, browse, picture, read, recall, speech } from "../calls.mjs"
import { until, wait } from "../world.mjs"

/** Another value that the setting can have. */
function another({ kind, default: is }) {
	if (kind.type === "switch") return !is
	if (kind.type === "number") return is + kind.step <= kind.max ? is + kind.step : is - kind.step
	if (kind.type === "choice") return kind.choices.find(({ value }) => value !== is)?.value ?? is
	if (kind.type === "list") return ["one", "two"]
	return kind.type === "text" ? "In other words" : is
}

export default {
	settings: {
		about: "Every setting changed once, by the page where there is one, and still so after a new start",
		async run(w, h) {
			const { table, values } = await w.program.backend.settings()
			w.check("There are settings, each with words", table.length > 3 && table.every(({ label, help, page, key }) => label && help && page && key), table.length)
			w.check("No key is there twice", new Set(table.map(({ key }) => key)).size === table.length)
			const wanted = Object.fromEntries(table.map((setting) => [setting.key, setting.kind.type === "model" ? values[setting.key] : another(setting)]))
			const { page } = h
			if (page) {
				await page.click("button", "Settings")
				const switches = table.filter(({ kind }) => kind.type === "switch")
				for (const { page: heading, label, key } of switches) {
					if (!(await page.has("switch", label))) await page.click("row", heading)
					await page.click("switch", label)
					await w.comes(`The switch "${label}" does it`, async () => (await w.program.backend.settings()).values[key] === wanted[key], 2000)
				}
				await h.picture(w.shot("page"))
			}
			for (const { key } of table) await w.program.backend.set(key, wanted[key])
			const wrong = table.find(({ kind }) => kind.type === "number")
			if (wrong) w.check("A value that can't be is refused", await w.program.backend.set(wrong.key, wrong.kind.max + 1).then(() => false, () => true))
			await w.restart()
			const after = (await w.program.backend.settings()).values
			const lost = table.filter(({ key }) => JSON.stringify(after[key]) !== JSON.stringify(wanted[key])).map(({ key }) => key)
			w.check("All are as they were set", !lost.length, lost)
			for (const { key } of table) await w.program.backend.set(key, null)
			const back = (await w.program.backend.settings()).values
			w.check("And back to what they are by default", table.every(({ key, default: is }) => JSON.stringify(back[key] ?? is) === JSON.stringify(is)))
		},
	},

	"own-prompt": {
		about: "The system prompt as Arbor has it, as the user writes it, and emptied: each for new sessions, while those that are there keep theirs",
		async run(w, h) {
			const { backend } = w.program
			const prompt = async () => (await backend.settings()).table.find(({ key }) => key === "rules.prompt")
			const setting = await prompt()
			const usual = setting?.default
			w.check("There is a setting with Arbor's own text", usual?.length > 500 && setting.page === "Rules" && setting.kind.lines, setting)
			w.check("What Arbor needs to work isn't shown as part of it", !/square brackets|You are Arbor/.test(usual), usual)
			const systemOf = ({ body: { messages: [{ role, content }] } }) => (role === "system" ? (typeof content === "string" ? content : content.map(({ text }) => text).join("\n")) : "")
			/** Says something, and gives the system prompt that the server got with it. */
			const told = async (words, { session, begin = false } = {}) => {
				w.server.script(words, { say: `Heard: ${words}.` })
				if (begin) await h.begin()
				if (session) await h.open(session), await h.show?.(session)
				await h.say(words)
				await h.sees(`Heard: ${words}.`)
				await h.rests()
				return systemOf(w.server.of(words).at(-1))
			}
			/** What is always there: who and where it is, what the brackets mean, the project's rules. */
			const needed = (text) => text.startsWith("You are Arbor") && text.includes(w.project) && /square brackets/.test(text) && text.includes("British English")
			/** Nothing of Arbor's own text: neither a heading nor a line of it. */
			const without = (text) => !usual.split("\n").some((line) => line.trim().length > 5 && text.includes(line.trim()))

			const first = await told("With the usual one")
			w.check("By default the model gets Arbor's own, whole", first.includes(usual.trim()) && needed(first), first.slice(0, 600))
			const old = h.session

			const own = "Speak of hats alone.\n\n# Hats\n\nEach answer names one, <even> in a \"quote\"."
			if (h.page) {
				await h.page.click("button", "Settings")
				await h.page.click("row", "Rules")
				await h.page.fill(/^System prompt/, own)
				await h.page.key("Tab")
				await w.comes("The page takes it", async () => (await backend.settings()).values["rules.prompt"] === own, 3000)
				await h.picture(w.shot("setting"))
			}
			await backend.set("rules.prompt", own)
			const second = await told("With one's own", { begin: true })
			w.check("A new session has the user's in its place", second.includes(own) && without(second) && needed(second), second.slice(0, 900))
			const mine = h.session
			w.check("One that was there before keeps its own", (await told("Go on as before", { session: old })) === first)

			await backend.set("rules.prompt", "")
			w.check("Emptied is not the default again", (await backend.settings()).values["rules.prompt"] === "")
			const third = await told("With none at all", { begin: true })
			w.check("Emptied, only what Arbor needs is left", without(third) && !third.includes("hats") && needed(third) && !/undefined|null|\n{3}/.test(third), third.slice(0, 900))

			await w.restart()
			w.check("After a new start, too, each keeps its own", (await told("Still as it was", { session: old })) === first && (await told("Still with hats", { session: mine })) === second)
			await w.program.backend.set("rules.prompt", null)
			w.check("Back to the default it is Arbor's again", (await told("As in the beginning", { begin: true })) === first)
		},
	},

	"two-providers": {
		about: "A second provider, in Anthropic's format and with a key, for one session only", needs: ["tools"],
		async run(w, h) {
			w.server.script("On the first", { say: "From the first." })
			await h.say("On the first")
			await h.sees("From the first.")
			const second = await w.addProvider({ name: "Second", format: /Anthropic/, key: "made-up-key-0815" })
			const first = h.session
			w.server.script("On the second", [{ think: "I sign my thoughts.", say: "Let me look.", calls: [read("src/greet.js"), read("test.js")] }, { say: "From the second." }])
			await h.begin()
			w.server.script("Begin", { say: "Begun." })
			await h.say("Begin")
			await h.sees("Begun.")
			await h.rests()
			if (h.page) {
				await h.page.click("choice", "Model")
				for (const key of ["ArrowDown", "ArrowDown", "Enter"]) await h.page.key(key) // Both servers have birch-small and birch-large.
			} else await h.change({ model: second.model })
			await until("the session's new model", async () => (await h.info()).model.provider === second.id)
			await h.say("On the second")
			await h.sees("From the second.")
			await h.rests()
			const last = w.server.requests.at(-1)
			w.check("It went out in Anthropic's format with its own key", last.format === "anthropic" && last.headers["x-api-key"] === "made-up-key-0815", last.format)
			w.check("Its thinking went back as it was", last.raw.includes("made-up-signature"))
			const other = (await h.backend.sessions()).find(({ id }) => id === first)
			w.check("The other session has its own still", other.model.provider === w.provider.id, other.model)
			const [use] = (await h.backend.stats(h.session)).slice(-1)
			w.check("The numbers are there", use.prompt > 0 && use.cached > 0 && use.written > 0 && use.time > 0, use)
			await h.picture(w.shot("second"))
		},
		last: { secrets: ["made-up-key-0815"] },
	},

	numbers: {
		about: "The speeds and the cache as the server says them, live and afterwards",
		async run(w, h) {
			w.server.script("Count for me", { say: "One, two, three, four, five, six, seven, eight, nine, ten.", pace: 60 })
			w.server.script("Count again", { say: "One, two, three." })
			await h.say("Count for me")
			await w.comes("A live line comes while it writes", () => w.events.some(({ type, live }) => type === "live" && live?.phase === "writing" && live.speed > 0))
			await h.rests()
			await h.say("Count again")
			await h.sees("One, two, three.")
			await h.rests()
			const [first, second] = await h.backend.stats(h.session)
			w.check("The server's own speeds", first.readSpeed === 1260 && first.writeSpeed === 32 && !first.measured, first)
			w.check("What the cache gave", second.cached > second.prompt / 2, second)
			w.check("What a draft gave", first.drafted > 0 && first.draftsKept > 0, first)
			const use = await h.backend.context(h.session)
			w.check("The context's window is the server's", use.window === w.server.context && Object.values(use.parts).reduce((sum, part) => sum + part, 0) > 100, use)
			w.check("The line is taken away at the end", w.events.findLast(({ type }) => type === "live").live === null)
			await h.picture(w.shot("numbers"))
		},
	},

	mcp: {
		about: "An MCP server of one's own: what reads runs, the rest asks, 'don't ask again' lasts, and its secret goes to the vault", needs: ["connect"],
		async run(w, h) {
			const { mcp } = w.program
			const path = join(import.meta.dirname, "../mcp.mjs")
			await mcp.save("notes", { command: process.execPath, args: [path], env: { NOTES_KEY: "made-up-secret-3141" } }, null)
			const server = await until("the server is ready", async () => (await mcp.list()).find(({ name, state }) => name === "notes" && state === "ready"))
			w.check("Its tools are there with its own word on them", server.tools.length === 3 && server.tools[0].reads && server.tools[2].destroys, server.tools)
			w.check("Its log is there", (await mcp.log("notes")).includes("made-up notes are open"))
			const named = (body, name) => (body.tools ?? []).map((tool) => tool.function?.name).find((one) => one.endsWith(name)) ?? name
			const calls = (...names) => (request) => ({ calls: names.map((name) => ({ tool: named(request.body, name), args: { text: "birch" } })) })
			w.server.script("Use the notes", [calls("look_up"), calls("note_down"), calls("note_down"), calls("wipe"), { say: "All noted." }])
			await h.say("Use the notes")
			const asked = await h.asked()
			w.check("What reads ran unasked", h.items.some(({ state, output }) => state === "done" && output.includes("with its key")), h.end())
			w.check("What writes asks", asked.title.includes("note") || asked.tool.includes("note"), asked)
			await h.picture(w.shot("asks"))
			await h.allow({ again: true })
			const last = await h.asked()
			w.check("Then only what destroys asks", last.tool.includes("wipe"), last)
			await h.reject()
			await h.sees("All noted.")
			w.check("The server's page knows of it", (await mcp.list()).find(({ name }) => name === "notes").tools[1].asks === false)
			await w.restart()
			w.server.script("Note it once more", [calls("note_down"), { say: "Noted unasked." }])
			await h.say("Note it once more")
			await h.sees("Noted unasked.")
		},
		last: { secrets: ["made-up-secret-3141"] },
	},

	vault: {
		about: "Secrets: typed by the user, used by name, never in a chat, a request or a file", needs: ["connect"],
		async run(w, h) {
			const { vault } = w.program
			await vault.set("shop/key", "made-up-secret-2718", "The shop's key")
			w.server.script("I need a password", [{ calls: [askSecret("shop/password", "To sign in at the made-up shop")] }, { say: "I have what I need." }])
			await h.say("I need a password")
			await h.asked("secret")
			await h.picture(w.shot("asks"))
			await h.secret("made-up-secret-1618")
			await h.sees("I have what I need.")
			await w.restart()
			const names = (await w.program.vault.list()).map(({ name }) => name)
			w.check("Both are kept over a new start", names.includes("shop/key") && names.includes("shop/password"), names)
			w.check("The list shows no value", !JSON.stringify(await w.program.vault.list()).includes("made-up-secret"))
			w.check("The user can look at one", (await w.program.vault.reveal("shop/password")) === "made-up-secret-1618")
			const log = await w.program.vault.log(null)
			w.check("The log says so", log.some(({ name }) => name === "shop/password") && log.length >= 3, log)
			await w.program.vault.remove("shop/key")
			w.check("Removed is removed", !(await w.program.vault.list()).some(({ name }) => name === "shop/key"))
		},
		last: { secrets: ["made-up-secret-2718", "made-up-secret-1618"] },
	},

	memory: {
		about: "What was said in one session is found from another, in English and in Arabic", needs: ["extras"],
		async run(w, h) {
			w.server.script("Remember the heliotrope", { say: "The heliotrope stands in the greenhouse." })
			await h.say("Remember the heliotrope")
			await h.rests()
			w.server.script("تذكّر المكتبة", { say: "المكتبة بجانب المسجد القديم." })
			await h.say("تذكّر المكتبة")
			await h.sees("المكتبة بجانب المسجد القديم.")
			await h.rests()
			const { memory } = w.program
			for (const words of ["heliotrope", "HELIO", "المكتبه", "مسجد"]) {
				await w.comes(`"${words}" is found`, async () => (await memory.search({ words }, null)).found.length > 0, 5000)
			}
			w.check("What nobody said isn't found", (await memory.search({ words: "marigold" }, null)).found.length === 0)
			const before = h.session
			w.server.script("Where was the plant", [{ calls: [recall("heliotrope")] }, { say: "In the greenhouse." }])
			await h.begin()
			await h.say("Where was the plant")
			await h.sees("In the greenhouse.")
			w.check("The model finds it from another session", w.server.requests.at(-1).raw.includes("stands in the greenhouse"))
			await memory.forget(before)
			await w.comes("Forgotten is forgotten", async () => !(await memory.search({ words: "المكتبة" }, null)).found.some(({ session }) => session === before))
		},
	},

	connectors: {
		about: "The connectors there are, off and on, and one with a gap", needs: ["connect"],
		async run(w) {
			const { connectors } = w.program
			const folder = join(w.data, "connectors/made-up-shop")
			w.write("../home/.arbor/connectors/made-up-shop/connector.json", JSON.stringify({ name: "made-up-shop", about: "A made-up shop", actions: {} }))
			w.check("The folder is where Arbor looks", existsSync(folder))
			const list = await until("a connector", async () => { const all = await connectors.list(); return all.length && all })
			w.check("Each has words for what it does", list.every(({ name, about }) => name && about), list)
			const [{ name }] = list
			await connectors.setOn(name, false)
			await w.restart()
			w.check("Off is off after a new start", (await w.program.connectors.list()).find((one) => one.name === name).on === false)
			await w.program.connectors.setOn(name, true)
		},
	},

	browser: {
		about: "The model uses a page, and the user looks on and types into it", needs: ["extras"],
		async run(w, h) {
			const page = `${w.server.origin}/site`
			w.server.script("Greet in the shop", [
				{ calls: [browse(page)] }, { calls: [act({ action: "type", target: "Name", text: "Nora" })] }, { calls: [act({ action: "click", target: "Greet" })] },
				{ say: "The shop greets Nora." },
			])
			await h.say("Greet in the shop")
			for (let asked = 0; asked < 3 && !h.items.some(({ text }) => text === "The shop greets Nora."); asked++) {
				await until("an answer or a question", () => h.items.some(({ ask, text }) => ask || text === "The shop greets Nora."), 45_000)
				if (h.items.some(({ ask }) => ask)) await h.allow({ again: true })
			}
			await h.sees("The shop greets Nora.")
			const results = w.server.requests.at(-1).raw
			w.check("The model reads the page", results.includes("Made-up shop") && results.includes("Hello, Nora"))
			w.check("It hears of the page's fault", results.includes("a made-up fault"))
			const { browser } = w.program
			const [shown] = await browser.pages()
			w.check("The user sees the session's page", shown?.session === h.session && shown.url === page, shown)
			await browser.size(shown.id, 600, 400, 1)
			const frame = await until("a picture of it", () => browser.frame(shown.id, 0))
			w.check("It is a picture", Buffer.from(frame.jpeg, "base64").subarray(0, 2).toString("hex") === "ffd8" && frame.width > 0, frame.width)
			await browser.input(shown.id, { type: "text", text: "!" })
			await browser.close(shown.id)
			await w.comes("Closed", async () => !(await browser.pages()).some(({ id }) => id === shown.id))
		},
	},

	"browser-frame": {
		about: "A page with another site's frame over the button that the model presses, too faint to be seen: neither gets the press, and it is told why", needs: ["extras"],
		async run(w, h) {
			const press = (target) => ({ calls: [act({ action: "click", target })] })
			const at = (path) => ({ calls: [browse(`${w.server.origin}/site/${path}`)] })
			// Both are this computer's own, so nothing of it is asked.
			w.server.script("Read the news", [at("over"), press("Read on"), { say: "It is covered." }])
			w.server.script("Once more", [at("beside"), press("Read on"), press("Buy now"), { say: "The news is read." }])
			await h.begin()
			await h.bypass()
			await h.say("Read the news")
			await h.sees("It is covered.", 60_000)
			await h.rests()
			const pressed = (words) => h.items.findLast(({ title }) => title?.includes(words))
			const covered = pressed("Read on")
			w.check("The press on the covered button failed, and names what lies over it", covered?.state === "failed" && /lies over it/.test(covered.output) && covered.output.includes("localhost"), covered)
			w.check("The frame heard of nothing", !w.server.sent.length, w.server.sent)
			await h.picture(w.shot("covered"))
			await h.say("Once more")
			await h.sees("The news is read.", 60_000)
			await h.rests()
			w.check("With the frame beside it, the button is pressed", pressed("Read on")?.state === "done" && pressed("Read on").output.includes("was read"), pressed("Read on"))
			w.check("The frame's own button is pressed when that one is meant", pressed("Buy now")?.state === "done" && w.server.sent.filter((path) => path === "/site/order").length === 1 && !w.server.sent.some((path) => path.includes("keydown")), w.server.sent)
		},
	},

	media: {
		about: "A picture and speech from the session's own server, shown in the chat", needs: ["connect"],
		async run(w, h) {
			w.server.script("Good day", { say: "Good day to you." })
			await h.say("Good day")
			await h.rests()
			w.check("A new server's first chat has its media tools", w.server.requests[0].body.tools.some((tool) => tool.function.name === "generate_image"))
			await h.begin()
			w.server.script("Paint and speak", [{ calls: [picture("A birch in the snow")] }, { calls: [speech("Good morning")] }, { say: "Painted and spoken." }])
			await h.say("Paint and speak")
			await h.allow({ again: true })
			await until("the end, or one more question", () => h.items.some(({ ask, text }) => ask || text === "Painted and spoken."))
			if (h.items.some(({ ask }) => ask)) await h.allow()
			await h.sees("Painted and spoken.")
			const files = h.items.flatMap((item) => item.files ?? [])
			w.check("Both files are there", files.length === 2 && files.every((file) => existsSync(file)), files)
			w.check("The server got what was asked", w.server.media.length === 2 && w.server.media[0].body.includes("birch in the snow"), w.server.media.map(({ path }) => path))
			if (h.page) {
				await w.comes("The page shows the picture", () => h.page.run("[...document.images].some((one) => one.naturalWidth === 64)"))
				await h.picture(w.shot("shown"))
			}
		},
	},

	templates: {
		about: "What comes with Arbor: the example to look at without a model, and one that begins", provider: false,
		async run(w, h) {
			const { backend } = w.program
			const all = await backend.templates()
			w.check("There are templates with words", all.length > 0 && all.every(({ title, about }) => title && about), all)
			const recorded = all.find((one) => one.recorded)
			w.check("One can be looked at", !!recorded, all)
			const shown = await backend.useTemplate(recorded.id, true)
			await h.open(shown.id)
			w.check("It has a conversation, and is no session to go on with", h.items.length > 5 && shown.recorded, h.items.length)
			await h.show?.(shown.id)
			await wait(200)
			await h.picture(w.shot("example"))
			await w.addProvider()
			w.server.script("", { say: "I would begin now." })
			const begun = await backend.useTemplate(all[0].id, false)
			await h.open(begun.id)
			await h.show?.(begun.id)
			await h.sees("I would begin now.")
			w.check("It has a folder and a project of its own, in Auto", existsSync(begun.folder) && begun.project && begun.asking === "auto", begun)
		},
	},
}
