/** The conversation: what a user does in one session, and in several that work together. */

import { existsSync, readdirSync, readFileSync } from "node:fs"
import { join } from "node:path"
import { connector, edit, later, question, read, remove, run, send, slow, start, testConnector, write } from "../calls.mjs"
import { CHAT, WORDS } from "../hand.mjs"
import { until, wait } from "../world.mjs"
import { arbor } from "./hard.mjs"

const GREET = "src/greet.js"
const change = (from, to) => edit(GREET, `"${from}, "`, `"${to}, "`)

/** A connector that gives its secret back: what Arbor cuts out of the chat. */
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

/**
 * What of a Markdown file isn't in a fence of code: there a text is read as Markdown and HTML. A fence ends with one of its own kind that
 * is at least as long, or with the quotation or list it stands in.
 */
function unfenced(text) {
	const found = []
	let fence = null
	for (const line of text.split("\n")) {
		const [, before, rest] = /^((?:\s*>\s?)*)(.*)$/.exec(line)
		const depth = before.split(">").length
		if (fence && depth < fence.depth) fence = null
		const [, mark, more] = /^\s*(?:[-*]\s+)?(`{3,}|~{3,})(.*)$/.exec(rest) ?? []
		if (fence) {
			if (mark?.[0] === fence.mark[0] && mark.length >= fence.mark.length && !more.trim()) fence = null
		} else if (mark && !(mark[0] === "`" && more.includes("`"))) fence = { mark, depth }
		else found.push(rest.replace(/(`+)(?!`).*?[^`]\1(?!`)/g, "")) // Without code within the line.
	}
	return found.join("\n")
}

export default {
	"first-start": {
		about: "The first start: a server with a key is added by hand, and the first message answered", page: true, fresh: true, server: { key: "made-up-key-4711" },
		async run(w) {
			await w.start()
			const h = await w.hand()
			const { page } = h
			await w.comes("The page asks for a model's server", () => page.has("textbox", /address/i))
			await h.picture(w.shot("empty"))
			await page.fill(/address/i, w.server.url)
			await page.key("Enter")
			await w.comes("It says that a key is wanted", async () => /key/i.test(await page.text()))
			if (!(await page.has("textbox", /key/i))) await page.click("link", /key/i)
			await page.fill(/key/i, w.server.key)
			await page.key("Enter")
			w.server.script("Say hello", { think: "A greeting.", say: "Hello from the made-up model." })
			await page.choose("Model", "birch-small")
			await w.comes("With a server, a model and a folder a session can begin", () => page.has("textbox", WORDS.message))
			await h.picture(w.shot("ready"))
			await h.say("Say hello")
			await h.sees("Hello from the made-up model.")
			const [provider] = await w.program.backend.providers()
			w.check("The key is kept as a secret", provider?.secrets.includes("key") && !JSON.stringify(provider).includes(w.server.key), provider)
			await h.rests()
		},
		last: { secrets: ["made-up-key-4711"] },
	},

	work: {
		about: "Reading, an edit and commands, each answered another way", needs: ["tools"],
		async run(w, h) {
			w.server.script("Make it say Hallo", [
				{ think: "First I look.", say: "I read the code first.", calls: [read(GREET), read("test.js")] },
				{ say: "Now the change.", calls: [change("Hello", "Hallo")] },
				{ calls: [run("npm test")] }, { calls: [run("npm test")] }, { calls: [run("npm test")] },
				{ calls: [run("node -p 6*7")] }, { calls: [run("node -p 7*7")] },
				{ say: "**Done**: it says Hallo now." },
			])
			await h.say("Make it say Hallo")
			const asked = await h.asked()
			w.check("An edit asks and shows the change", asked.detailKind === "diff" && asked.detail.includes("Hallo"), asked)
			w.check("Nothing is changed before the yes", w.read(GREET).includes("Hello"))
			w.check("Two files are read in one answer", h.items.filter(({ kind }) => kind === "read").length === 2)
			await h.picture(w.shot("asks"))
			await h.allow()
			await w.comes("The file is changed after it", () => w.read(GREET).includes("Hallo"))
			const first = await h.allow()
			w.check("The command stands in the question", `${first.title}${first.detail}`.includes("npm test"), first)
			await h.allow({ again: true })
			await until("the third test", () => h.items.filter(({ state, kind }) => kind === "command" && state === "done").length === 3)
			w.check("After 'don't ask again' it runs unasked", true)
			w.check("The output of the command is there", h.call("npm test").output.includes("1 test"), h.call("npm test"))
			await h.reject("Use the calculator in your head")
			await until("the next request", () => h.asked().then(() => true))
			w.check("The reason of a no reaches the model", w.server.requests.at(-1).raw.includes("calculator in your head"))
			await h.reject()
			await h.rests()
			await h.sees("it says Hallo now")
			const states = h.items.filter(({ type }) => type === "tool").map(({ state }) => state).join(" ")
			w.check("The rows say what became of each call", states === "done done done done done done refused refused", states)
			const changes = await w.program.workspace.changes(h.session)
			w.check("The session's changes are one line in one file", changes.length === 1 && changes[0].added === 1 && changes[0].removed === 1, changes)
		},
	},

	plan: {
		about: "Plan changes nothing; the switch to Act carries the plan out", needs: ["tools"],
		async run(w, h) {
			w.server.script("Plan the greeting", [
				{ calls: [read(GREET)] }, { calls: [change("Hello", "Salam")] }, { calls: [run("echo x > made.txt")] }, { say: "The plan: 1. Say Salam. 2. Test it." },
				{ calls: [change("Hello", "Salam")] }, { say: "Carried out." },
			])
			await h.begin({ mode: "plan" })
			await h.say("Plan the greeting")
			await h.sees("The plan: 1.")
			await h.rests()
			const refused = h.items.filter(({ state }) => state === "refused").length
			w.check("An edit and a command that writes are refused without a question", refused === 2, h.end())
			w.check("Nothing has changed", w.read(GREET).includes("Hello") && w.read("made.txt") === null)
			await h.picture(w.shot("plan"))
			await h.carryOut()
			await h.allow()
			await h.sees("Carried out.")
			w.check("Then it is done", w.read(GREET).includes("Salam"))
			w.check("The session is in Act", (await h.info()).mode === "act")
		},
	},

	bypass: {
		about: "Bypass asks nothing, except about what has no copy and what leaves this computer", needs: ["tools"],
		async run(w, h) {
			w.git("remote", "add", "origin", "https://example.invalid/made-up/greeter.git")
			w.server.script("Work freely", [
				{ calls: [change("Hello", "Hi")] }, { calls: [run("npm test")] }, { calls: [remove("src/names.js")] },
				{ calls: [run("rm -rf private")] }, { calls: [run("git push origin main")] }, { say: "That was all." },
			])
			await h.begin()
			w.server.script("Begin", { say: "Ready." })
			await h.say("Begin")
			await h.rests()
			await h.bypass()
			await w.comes("The session is in Bypass", async () => (await h.info()).asking === "bypass")
			await h.say("Work freely")
			await until("the command that loses files", () => h.call("rm -rf private") && h.call("rm -rf private").state !== "writing", 30_000)
			w.check("Edit, test and delete ran unasked", w.read(GREET).includes("Hi") && w.read("src/names.js") === null, h.end())
			const lost = h.call("rm -rf private")
			if (lost.ask) await h.reject()
			w.check("What has no copy was not lost unasked", w.read("private/notes.txt") !== null, h.end())
			const push = await h.asked()
			w.check("A push asks", push.title.includes("git push") || push.detail.includes("git push"), push)
			w.check("It says where to", push.ask.why.join(" ").includes("example.invalid"), push.ask.why)
			await h.picture(w.shot("push"))
			await h.reject()
			await h.sees("That was all.")
			await h.rests()
			await w.restart()
			w.check("After a new start it is in Auto", (await h.info()).asking === "auto")
		},
		async after(w) {
			w.check("The deleted file is in the recycle bin", process.platform !== "win32" || (await w.takeFromBin("src\\names.js")) > 0)
		},
	},

	question: {
		about: "The model asks: one of its answers is taken, and one is typed", needs: ["tools"],
		async run(w, h) {
			w.server.script("Which one", [
				{ calls: [question("Which greeting?", ["Hello", "Salam"])] }, { calls: [question("For whom?", [])] }, { say: "Thank you." },
			])
			await h.say("Which one")
			await h.asked("question")
			w.check("The session waits for the user", (await h.info()).state === "waitsForYou")
			await h.picture(w.shot("question"))
			await h.reply("Salam")
			await until("the second question", () => h.items.find(({ ask }) => ask?.question === "For whom?"))
			await h.reply("للجميع")
			await h.sees("Thank you.")
			const { raw } = w.server.requests.at(-1)
			w.check("Both answers reach the model", raw.includes("Salam") && raw.includes("للجميع"))
		},
	},

	stop: {
		about: "Stopped at every kind of moment, and each time the session goes on", needs: ["tools"],
		async run(w, h) {
			const moments = { start: {}, think: { think: "Long thoughts about it." }, say: { say: "A long story begins here." }, call: { calls: [read(GREET)] } }
			for (const [moment, turn] of Object.entries(moments)) {
				w.server.script(`Hold at ${moment}`, { ...turn, hold: moment })
				await h.say(`Hold at ${moment}`)
				await until(`the answer held at ${moment}`, () => w.server.holding())
				await wait(60)
				const begun = Date.now()
				await h.stop()
				await h.rests()
				w.check(`Stopped at "${moment}" in under a second`, Date.now() - begun < 1000, `${Date.now() - begun} ms`)
				await w.comes(`Its request ended with it (${moment})`, () => w.server.requests.at(-1).closed, 1000)
				w.server.script(`On after ${moment}`, { say: `Went on after ${moment}.` })
				await h.say(`On after ${moment}`)
				await h.sees(`Went on after ${moment}.`)
				await h.rests()
			}
			await h.bypass()
			w.server.script("Run something slow", { say: "It runs.", calls: [slow(30)] })
			await h.say("Run something slow")
			await until("its first output", () => h.items.at(-1).output?.includes("begun"))
			await h.stop()
			await h.rests()
			w.check("A stopped command says so", h.items.findLast(({ type }) => type === "tool").state === "stopped", h.end())
			await h.change({ asking: "auto" })
			w.server.script("Ask me", { calls: [run("npm run nothing")] })
			await h.say("Ask me")
			await h.asked()
			await h.stop()
			await h.rests()
			w.check("A stopped question is gone", !h.items.some(({ ask }) => ask), h.end())
			w.server.script("Last one", { say: "Still here." })
			await h.say("Last one")
			await h.sees("Still here.")
			w.check("What came before a stop is still there", h.items.some(({ text }) => text?.startsWith("A long")), h.items.map(({ type }) => type))
		},
	},

	meanwhile: {
		about: "Messages sent while it works: one goes in at the next step, one is taken back",
		async run(w, h) {
			w.server.script("A slow story", [{ say: "It was a dark night, and it was long.", hold: "say" }, { say: "The end." }])
			await h.say("A slow story")
			await until("the held answer", () => w.server.holding())
			w.server.script("And make it short", { say: "Short, then." })
			await h.say("And make it short")
			await h.say("This one goes back")
			const [, second] = await until("two that wait", async () => { const { queued } = await h.info(); return queued.length === 2 && queued })
			await h.picture(w.shot("queued"))
			const back = await h.backend.unqueue(h.session, second.id)
			w.check("One can be taken back", back?.text === "This one goes back", back)
			w.server.release()
			await h.sees("Short, then.")
			await h.rests()
			w.check("The one taken back never went out", !w.server.requests.some(({ raw }) => raw.includes("This one goes back")))
			w.check("Nothing waits any more", (await h.info()).queued.length === 0)
		},
	},

	reload: {
		about: "The page is loaded again in the middle of an answer, and a second page follows the same session", page: true,
		async run(w, h) {
			w.server.script("Tell it slowly", { say: `${"One word after another. ".repeat(30)}And the last one.`, pace: 25 })
			await h.say("Tell it slowly")
			await h.page.sees("One word after another.")
			const other = await w.hand()
			await other.open(h.session)
			await other.show(h.session)
			await other.page.sees("One word after another.")
			await h.page.fill("Message", "Not sent yet")
			await wait(400)
			await h.page.reload()
			await h.page.sees("One word after another.")
			w.check("What was typed is still there", await h.page.run(`[...document.querySelectorAll("textarea")].some((one) => one.value === "Not sent yet")`))
			await Promise.all([h.page.sees("And the last one.", 20_000), other.page.sees("And the last one.", 20_000)])
			await h.rests()
			const answer = (page) => page.run(`document.body.innerText.split("One word after another.").length - 1`)
			w.check("The text is there once in both", (await answer(h.page)) === 30 && (await answer(other.page)) === 30, [await answer(h.page), await answer(other.page)])
			w.check("One request was sent", w.server.requests.length === 1)
		},
	},

	box: {
		about: "The message box by keys: lines, typing in the middle, how it grows, empty after sending; narrow and wide", page: true,
		async run(w, h) {
			const { page } = h
			const box = () => page.run(`(() => { const one = document.querySelector("textarea"); return { text: one.value, high: one.offsetHeight, room: innerHeight } })()`)
			await page.fill(WORDS.message, "frst")
			for (const key of ["ArrowLeft", "ArrowLeft", "ArrowLeft", "i", "End", "Shift+Enter"]) await page.key(key)
			await page.send("Input.insertText", { text: "second" })
			const two = await box()
			w.check("Typed in the middle, and Shift+Enter is a new line", two.text === "first\nsecond", two)
			await page.fill(WORDS.message, Array.from({ length: 14 }, (_, at) => `line ${at + 1}`).join("\n"))
			const tall = await box()
			w.check("It grows with 14 lines and leaves room for the chat", tall.high > 2 * two.high && tall.high < tall.room * 0.7, [two.high, tall])
			await h.picture(w.shot("14-lines"))
			w.server.script("line 14", { say: "Fourteen lines came." })
			await h.say(`${tall.text}, sent`)
			await h.sees("Fourteen lines came.")
			w.check("The box is empty after it, the message whole", (await box()).text === "" && h.all("message")[0]?.text.split("\n").length === 14, await box())
			for (const [name, width] of [["narrow", 380], ["wide", 1800]]) {
				await page.send("Emulation.setDeviceMetricsOverride", { width, height: 800, deviceScaleFactor: 1, mobile: false }).then(() => page.drawn())
				w.check(`Nothing stands out at the side when ${name}`, await page.run("document.documentElement.scrollWidth <= innerWidth"))
				await h.picture(w.shot(name))
			}
			await h.rests()
		},
	},

	escape: {
		about: "Esc stops a turn, or is a no, only from the chat, the message box or the question; elsewhere it closes what is open, and a form with something typed in it asks first", needs: ["tools", "extras"], page: true,
		async run(w, h) {
			const { page } = h
			const onSettings = () => page.look("button", "Settings", "([one]) => one.element.focus()")
			/** Esc, and whether it did nothing to the session. */
			const stays = async (still) => { await page.key("Escape"); await wait(400); return still() }
			w.server.script("Work on", [{ say: "It goes on for as long as it is let.", hold: "say" }, { say: "Again." }])
			await h.say("Work on")
			await until("the held answer", () => w.server.holding())
			const works = async () => (await h.info()).state === "working"
			await onSettings()
			w.check("From a button at the side it stops nothing", await stays(works) && await stays(works))
			await h.menu(h.items[0])
			w.check("A message's menu is there while it works", await page.has("item", "Copy") || (await page.names("item")).length > 1, await page.names("item"))
			w.check("There it closes the menu, and stops nothing", await stays(works) && !(await page.names("item")).length)
			await page.click(CHAT)
			await page.key("Escape")
			await w.comes("From the chat it stops the turn", async () => !(await works()), 3000)
			w.server.release()
			await h.rests()

			w.server.script("Write it down", [{ calls: [write("down.txt", "Down.\n")] }, { say: "Then not." }])
			await h.say("Write it down")
			const { id } = await h.asked()
			await h.deaf()
			const waits = () => !!h.items.find((item) => item.id === id)?.ask
			await onSettings()
			w.check("From a button at the side it is no answer to a question", await stays(waits) && await stays(waits))
			await page.click("textbox", WORDS.message)
			await page.key("Escape")
			await w.comes("From the message box it is a no", () => !waits(), 3000)
			await h.sees("Then not.")
			await h.rests()
			w.check("Nothing was written", w.read("down.txt") === null)

			await page.click("button", WORDS.schedules)
			const [form, sure] = ["Boolean(document.querySelector('dialog[open]'))", /Throw away what you typed/]
			await page.click("button", "New schedule")
			await page.key("Escape")
			await w.comes("A form with nothing typed in it closes at once", async () => !(await page.run(form)), 3000)
			await page.click("button", "New schedule")
			await page.fill("Name", "Hats")
			await page.key("Escape")
			await w.comes("One with something in it asks first", async () => sure.test(await page.text()), 3000)
			await h.picture(w.shot("asks"))
			await page.key("Escape")
			await wait(300)
			w.check("A second Esc is a no: what was typed is still there", !sure.test(await page.text()) && await page.run(`[...document.querySelectorAll("dialog[open] input")].some((one) => one.value === "Hats")`))
			await page.key("Escape")
			await page.click("button", "Throw it away")
			await w.comes("After a yes it is closed", async () => !(await page.run(form)), 3000)
			w.check("And nothing was saved", !(await w.program.schedules.list()).length)
		},
	},

	"box-lists": {
		about: "/ offers skills and @ offers files; Enter takes one and sends nothing", needs: ["tools"], page: true,
		async run(w, h) {
			w.write(".arbor/skills/count-hats/SKILL.md", "---\nname: count-hats\ndescription: Counts the hats\n---\nCount them.\n")
			for (const [typed, option, taken] of [["/count", "/count-hats", "/count-hats "], ["Look at @gree", "greet.js", "Look at @src/greet.js "]]) {
				await h.page.fill(WORDS.message, typed)
				await w.comes(`${typed} offers ${option}`, () => h.page.has("option", option))
				await h.picture(w.shot(option.replace("/", "")))
				await h.page.key("Enter")
				await w.comes(`Enter writes ${taken}`, async () => (await h.page.run(`document.querySelector("textarea").value`)) === taken)
			}
			w.check("Nothing was sent", !w.server.requests.length)
		},
	},

	"sub-sessions": {
		about: "A session starts another, which reports back; messages between them; both are deleted together",
		async run(w, h) {
			w.server.script("Have it checked", [
				{ say: "I start a second one.", calls: [start("Look over the greeting", { title: "The checker" })] },
				{ say: "I go on when it reports." },
			])
			w.server.script("Look over the greeting", { say: "Report: the greeting is fine." })
			w.server.script("Report: the greeting is fine.", [{ say: "The checker says it is fine." }])
			await h.say("Have it checked")
			await h.sees("The checker says it is fine.", 15_000)
			await h.rests()
			const all = await h.backend.sessions()
			const sub = all.find(({ parent }) => parent === h.session)
			w.check("It is a sub session with its name and model", sub?.title === "The checker" && sub.model.model === "birch-small" && sub.origin.by === "session", sub)
			w.check("Its row leads there", h.items.some(({ session }) => session === sub.id))
			w.check("The report is a message from it, not from the user", h.items.some((item) => item.type === "message" && item.from.by === "session" && item.from.session === sub.id))
			await h.picture(w.shot("parent"))
			w.server.script("Tell the checker", [{ calls: [send(sub.id, "Look once more, please")] }, { say: "Told it." }])
			w.server.script("Look once more, please", { say: "Looked once more." })
			w.server.script("Looked once more.", { say: "Good." })
			await h.say("Tell the checker")
			const checker = await w.hand()
			await checker.open(sub.id)
			await until("its second answer", () => checker.items.some(({ text }) => text === "Looked once more."))
			await h.sees("Good.")
			await until("both rest", async () => (await h.backend.sessions()).every(({ state }) => state === "idle"))
			await h.backend.remove(h.session)
			w.check("Deleted with its sub session", (await h.backend.sessions()).length === 0, await h.backend.sessions())
			w.hands = [] // Their chats are gone.
		},
	},

	timer: {
		about: "The model wakes itself later, also after a crash in between", needs: ["extras"],
		async run(w, h) {
			w.server.script("Look again soon", [{ calls: [later(6, "Has the build ended")] }, { say: "I look again soon." }])
			w.server.script("Has the build ended", { say: "It has ended." })
			await h.say("Look again soon")
			await h.sees("I look again soon.")
			const { jobs, state } = await h.rests()
			w.check("The timer stands beside the session, which waits", jobs[0]?.kind === "timer" && jobs[0].until > Date.now() && state === "waitsForOthers", { jobs, state })
			await w.restart()
			await h.sees("It has ended.", 20_000)
			w.check("It woke itself, the user didn't", h.items.some((item) => item.type === "message" && item.from.by === "itself"))
			await until("the timer is gone", async () => (await h.info()).jobs.length === 0)
		},
	},

	"left-running": {
		about: "A command that is left running wakes the session at its end", needs: ["tools"],
		async run(w, h) {
			w.server.script("Start the long build", [
				{ calls: [{ ...slow(4), args: { ...slow(4).args, run_in_background: true } }] }, { say: "It builds; I wait for its end." }, { say: "The build is over." },
			])
			await h.say("Start the long build")
			await h.allow()
			await h.sees("I wait for its end.")
			const { jobs } = await h.rests()
			w.check("It stands beside the session with its log", jobs[0]?.kind === "command" && jobs[0].log, jobs)
			await h.sees("The build is over.", 15_000)
		},
	},

	restore: {
		about: "Back to before a message: files, chat, both, and the way back", needs: ["tools"],
		async run(w, h) {
			await h.begin()
			for (const [from, to] of [["Hello", "Hallo"], ["Hallo", "Salam"]]) {
				w.server.script(`Say ${to} instead`, [{ calls: [change(from, to), write(`${to}.txt`, "made\n")] }, { say: `It says ${to}.` }])
				await h.say(`Say ${to} instead`)
				await h.allow()
				if (!h.items.some(({ text }) => text === `It says ${to}.`)) await h.allow().catch(() => {})
				await h.sees(`It says ${to}.`)
				await h.rests()
			}
			w.write("mine.txt", "By the user, in between.\n")
			const second = h.items.find(({ text }) => text === "Say Salam instead")
			await h.back(second, "Restore both")
			w.check("The files are as before it", w.read(GREET).includes("Hallo") && w.read("Salam.txt") === null && w.read("Hallo.txt") !== null, w.read(GREET))
			await w.comes("So is the chat", () => !h.items.some(({ text }) => text === "Say Salam instead"))
			const note = () => h.all("note").findLast(({ text }) => text.includes("before the message"))
			w.check("One note says so, and offers to undo it", note()?.undo && note().text.includes("Say Salam instead"), note())
			await h.picture(w.shot("restored"))
			// Of the first message: the greeting and Hallo.txt.
			const changed = async (many) => many === (await w.program.workspace.changes(h.session)).length
			await w.comes("The changed files are those of the first message", () => changed(2), 5000)
			await w.restart()
			w.check("After a new start it still does", note()?.undo && h.items.filter(({ undo }) => undo).length === 1, h.all("note"))
			if (h.page) {
				await h.page.reload()
				await w.comes("Loaded again, the page has one Undo", async () => (await h.page.names("button")).filter((name) => name === "Undo").length === 1, 5000)
			}
			await h.undo()
			await w.comes("Then it can't be undone again, and says so", () => note() && !note().undo && note().text.startsWith("Undone"), 5000)
			w.check("Undone, all is back", w.read(GREET).includes("Salam") && w.read("Salam.txt") !== null && w.read("mine.txt") !== null)
			await w.comes("The chat too", () => h.items.some(({ text }) => text === "It says Salam."))
			await h.back(h.items[0], "Restore the files")
			await w.comes("No file is a changed one any more", () => changed(0), 5000)
			w.check("Files alone, back to the start", w.read(GREET).includes("Hello") && h.items.some(({ text }) => text === "It says Salam."))
			w.check("The user's own git is as it was", w.git("log", "--oneline").trim().split("\n").length === 1 && w.git("diff", "--cached").trim() === "", w.git("status", "-s"))
			w.server.script("Still there?", { say: "Yes." })
			await h.say("Still there?")
			await h.sees("Yes.")
			await h.rests()
			w.check("Once the chat goes on, there is no Undo any more", !h.items.some(({ undo }) => undo) && !(await h.page?.has("button", "Undo")), h.all("note"))
			w.check("The model never reads the notes", !w.server.requests.at(-1).raw.includes("before the message"))
		},
		last: { gaps: 2 }, // Undone, the chat is another one: whoever shows it is made to open it again.
	},

	"saved-chat": {
		about: "A long chat saved as a file: whole, its code and HTML in their places, without the secret it used; by the program, the page and the command line", needs: ["tools", "connect"],
		async run(w, h) {
			for (const [file, text] of Object.entries(TILL)) w.write(`../home/.arbor/connectors/made-up-till/${file}`, text)
			await w.program.vault.set("till/key", "made-up-secret-1414", "The key of the till")
			w.write("odd.md", `\`\`\`\n</details>\n<script>alert("birch")</script>\n~~~\n${"Every line of this is read. ".repeat(200)}\nThe end of the odd file: heliotrope.\n`)
			w.server.script("Open the till", [
				{ think: "The marigold stays between us.", calls: [testConnector("made-up-till")] }, { calls: [connector("made-up-till", "open_till")] }, { calls: [connector("made-up-till", "open_till")] },
				{ calls: [read("odd.md")] }, { say: "It is open. This block is never closed:\n\n```js\nconst birch = 1\n</details>" },
			])
			await h.say('Open the till: what is "in" it?')
			const over = () => h.items.some(({ text }) => text?.startsWith("It is open."))
			for (let asked = 0; asked < 4 && !over(); asked++) {
				await until("a question or the end", () => over() || h.items.some(({ ask }) => ask), 30_000)
				if (!over()) await h.allow()
			}
			await until("the end", over)
			await h.rests()
			w.check("The connector had the secret, and the chat doesn't", h.items.some(({ output }) => output?.includes("The till opened with")) && !JSON.stringify(h.items).includes("made-up-secret"), h.end())

			for (let step = 1; step <= 110; step++) w.write(`walk/${step}.txt`, `Stone ${step}.\n`)
			w.server.script("Now walk through it", [...Array.from({ length: 110 }, (_, step) => ({ pace: 0, say: `Step ${step + 1} of the walk.`, calls: [read(`walk/${step + 1}.txt`)] })), { say: "Walked through it." }])
			await h.say("Now walk through it </details><script>alert('oak')</script>")
			await until("the end of the walk", () => h.items.some(({ text }) => text === "Walked through it."), 60_000)
			await h.rests()
			await h.backend.compact(h.session)
			await until("the summary", () => h.all("compacted").length)
			await h.rests()
			w.server.script("One last word", { say: "The very last word is linden." })
			await h.say("One last word")
			await h.sees("The very last word is linden.")
			await h.rests()
			await h.change({ title: 'Till: "a/b" <c>?' })
			await until("its new name", async () => (await h.info()).title.startsWith("Till"))
			await w.restart() // Then the program has only the end of the chat at hand.

			const { name, text } = await h.backend.chatFile(h.session)
			w.check("Every system takes the file's name", /^[^<>:"/\\|?*\x00-\x1f]+\.md$/.test(name) && name.includes("Till"), name)
			const { created } = await h.info()
			const head = text.slice(0, 1500)
			w.check("At its head stand the name, the folder, the model and the day", ["Till", w.project, "birch-small", String(new Date(created).getFullYear())].every((words) => head.includes(words)), head)
			const steps = Array.from({ length: 110 }, (_, step) => text.indexOf(`Step ${step + 1} of the walk.`))
			w.check("It is whole and in order, also what a page doesn't load at once", steps.every((at, n) => at > (steps[n - 1] ?? text.indexOf("Open the till"))) && text.indexOf("The very last word is linden.") > steps.at(-1), steps.filter((at) => at < 0).length)
			w.check("The secret isn't in it", !text.includes("made-up-secret") && text.includes("The till opened with"))
			w.check("Nor is what the model thought, nor the system prompt", !text.includes("marigold") && !text.includes("square brackets") && !text.includes("British English"))
			w.check("A long result is cut, and says so", text.includes("Every line of this is read.") && !text.includes("heliotrope") && /cut|shortened|more characters|left out/i.test(text))
			w.check("The summary is named where it was made", /summar|shorter/i.test(text.slice(text.indexOf("Walked through it."), text.indexOf("One last word"))), text.slice(text.indexOf("Walked through it."), text.indexOf("One last word")))
			const open = unfenced(text)
			const folds = open.match(/<\/?details\b/g) ?? []
			let [depth, least] = [0, 0]
			for (const fold of folds) least = Math.min(least, (depth += fold === "<details" ? 1 : -1))
			w.check("Each step is folded, and no text in it closes a fold", folds.length === 2 * 114 && !depth && !least, { folds: folds.length, depth, least })
			w.check("No HTML of a text is HTML in the file", !/<script|<c>/i.test(open), open.match(/.{0,80}<(script|c>).{0,40}/gi))
			w.check("A block that was never closed takes nothing after it along", open.includes("Step 1 of the walk.") && open.includes("The very last word is linden."), open.slice(-600))

			if (w.built.bare) return
			const { page } = h
			const downloads = join(w.folder, "downloads")
			const { targetInfo } = await w.edge.send("Target.getTargetInfo", { targetId: page.targetId })
			await w.edge.send("Browser.setDownloadBehavior", { behavior: "allow", downloadPath: downloads, browserContextId: targetInfo.browserContextId })
			await page.click("button", "This session")
			await h.picture(w.shot("menu"))
			await page.click("item", WORDS.saveChat)
			const files = () => (existsSync(downloads) ? readdirSync(downloads) : []).filter((one) => one.endsWith(".md"))
			await w.comes("From the page's menu the browser gets the file", () => files().length === 1, 10_000)
			w.check("It is the same, under its name", files()[0] === name && readFileSync(join(downloads, name), "utf8") === text, files())

			const saved = await arbor(w, ["save", h.session, "saved.md"])
			w.check("`arbor save` writes the same", saved.code === 0 && w.read("saved.md") === text, saved)
			w.write("mine.md", "Mine.\n")
			const refused = await arbor(w, ["save", h.session, "mine.md"])
			w.check("It never takes another file's place", refused.code === 1 && w.read("mine.md") === "Mine.\n", refused)
			const nowhere = await arbor(w, ["save", h.session, "none/there.md"])
			w.check("Where it can't be saved, it says so and leaves nothing", nowhere.code === 1 && nowhere.beside.length > 10 && !existsSync(join(w.project, "none")) && !readdirSync(w.project).some((one) => /half|\.tmp/.test(one)), nowhere)
		},
		last: { secrets: ["made-up-secret-1414"] },
	},

	letters: {
		about: "What is typed by hand into the message box stands there, also while the list of files or skills comes and goes", page: true,
		async run(w, h) {
			const { page } = h
			await h.begin()
			const box = () => page.look("textbox", WORDS.message, "([one]) => one.element.value")
			const type = async (keys, pause) => { for (const key of keys) await page.key(key), await wait(pause) }
			const clean = async () => { await page.key("Escape"); await page.key("Control+a"); await page.key("Backspace"); await wait(150) }
			await page.click("textbox", WORDS.message)
			for (const pause of [0, 40, 120]) {
				for (const text of ["@src and @greet too", "/arbor or not", "\u0627\u0646\u0638\u0631 @src \u0647\u0646\u0627"]) {
					await type(text, pause)
					await wait(200)
					const got = await box()
					w.check(`"${text}" with ${pause} ms between the keys`, got === text, got)
					await type([...text].map(() => "Backspace"), pause)
					await wait(200)
					const left = await box()
					w.check("Backspace takes all of it away again", left === "", left)
					await clean()
				}
			}
			for (const key of ["Enter", "Tab"]) {
				await type("see @src", 40)
				await wait(300)
				await type("/gre", 0)
				await page.key(key) // At once: the list on the page may still be the one for "@src".
				await wait(300)
				if ((await box()) === "see @src/gre") await page.key(key)
				await wait(200)
				const got = await box()
				w.check(`${key} picks what was written, not what was in the list before`, got === "see @src/greet.js ", got)
				await clean()
			}
			w.server.script("Look at @src", { say: "Looked at it." })
			await type("Look at @src", 40)
			await wait(300)
			await type([" ", "Enter"], 0) // The list is still there for a moment.
			await page.sees("Looked at it.")
			w.check("Enter right after the space sends the message", true)
		},
	},

	compaction: {
		about: "A chat that grows beyond the window is made shorter, by itself and when the server says so", needs: ["tools"], server: { context: 40_000 },
		async run(w, h) {
			w.write("long.txt", Array.from({ length: 900 }, (_, line) => `Line ${line}: birch, oak and pine stand in a row.`).join("\n"))
			w.server.script("Read it all again and again", [...Array.from({ length: 12 }, () => ({ calls: [read("long.txt")] })), { say: "Read to the end." }])
			await h.say("Read it all again and again, and remember the word heliotrope")
			await h.sees("Read to the end.", 40_000)
			await h.rests()
			const made = h.all("compacted")
			w.check("It was made shorter", made.length > 0 && made.every(({ before, after }) => after < before), made)
			w.check("The page keeps every item", h.items.filter(({ kind }) => kind === "read").length === 12, h.items.length)
			w.check("The user's own words are still sent", w.server.requests.at(-1).raw.includes("heliotrope"))
			w.check("It never went beyond the window", !w.server.requests.some(({ tooLong }) => tooLong))
			await h.picture(w.shot("shorter"))
			w.server.context = 24_000 // Another program took a part of the server: only its refusal tells.
			w.server.script("One more time", [{ calls: [read("long.txt")] }, { calls: [read("long.txt")] }, { say: "Came through all the same." }])
			await h.say("One more time")
			await h.sees("Came through all the same.", 40_000)
		},
	},
}
