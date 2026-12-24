/** The conversation: what a user does in one session, and in several that work together. */

import { edit, later, question, read, remove, run, send, slow, start, write } from "../calls.mjs"
import { WORDS } from "../hand.mjs"
import { until, wait } from "../world.mjs"

const GREET = "src/greet.js"
const change = (from, to) => edit(GREET, `"${from}, "`, `"${to}, "`)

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
			await h.backend.restore(h.session, second.id, { files: true, chat: true })
			w.check("The files are as before it", w.read(GREET).includes("Hallo") && w.read("Salam.txt") === null && w.read("Hallo.txt") !== null, w.read(GREET))
			await w.comes("So is the chat", () => !h.items.some(({ text }) => text === "Say Salam instead"))
			await h.picture(w.shot("restored"))
			await h.backend.undoRestore(h.session)
			w.check("Undone, all is back", w.read(GREET).includes("Salam") && w.read("Salam.txt") !== null && w.read("mine.txt") !== null)
			await w.comes("The chat too", () => h.items.some(({ text }) => text === "It says Salam."))
			await h.backend.restore(h.session, h.items[0].id, { files: true, chat: false })
			w.check("Files alone, back to the start", w.read(GREET).includes("Hello") && h.items.some(({ text }) => text === "It says Salam."))
			w.check("The user's own git is as it was", w.git("log", "--oneline").trim().split("\n").length === 1 && w.git("diff", "--cached").trim() === "", w.git("status", "-s"))
			w.server.script("Still there?", { say: "Yes." })
			await h.say("Still there?")
			await h.sees("Yes.")
		},
		last: { gaps: 1 }, // Undone, the chat is another one: whoever shows it is made to open it again.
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
