/** What goes wrong, what is large, and the ways in without a page. */

import { spawn } from "node:child_process"
import { existsSync } from "node:fs"
import { join } from "node:path"
import { edit, get, read, run, slow, write } from "../calls.mjs"
import { WORDS } from "../hand.mjs"
import { until, wait, World } from "../world.mjs"

/** `arbor` with these words, as a script runs it. */
export function arbor(w, args, input = "") {
	return new Promise((done) => {
		const child = spawn(process.execPath, [w.built.command[0], ...args], { cwd: w.project, env: w.env(), windowsHide: true })
		const said = { stdout: "", stderr: "" }
		for (const name in said) child[name].on("data", (text) => (said[name] += text))
		child.stdin.end(input)
		child.on("close", (code) => done({ code, out: said.stdout.trim(), beside: said.stderr }))
	})
}

/** An answer of 300 pieces, 25 ms apart: what the page does with it, however long the chat already is. */
async function streams(w, h) {
	w.server.script("And now some prose", { pace: 25, say: "Many words in **Markdown**, one after the other, \`with code\`.\n\n".repeat(56) + "Written." })
	await h.say("And now some prose")
	await h.page.sees("Many words")
	const during = await h.page.measured(`async () => { while (!document.body.innerText.includes("Written.")) await new Promise((done) => setTimeout(done, 50)) }`)
	w.time("While an answer streams in: the longest frame", during.frame, 50)
	w.check("No task over 50 ms while it streams", !during.tasks, during)
	w.check("No message to the page over 5 KiB", during.came > 20 && during.biggest <= 5120, during)
	const list = await wait(300).then(() => h.page.list())
	w.check("The page followed the text to its end", list.away <= 1 && list.high > 1000, list)
	await h.rests()
}

export default {
	streaming: { about: "An answer streams in, in a short chat: frames, long tasks, bytes", page: true, run: streams }, alone: true,

	"long-yes": {
		about: "Something to allow that is longer than the page shows at once: a change of 900 lines, one of 420, and a command of 450", needs: ["tools"], alone: true,
		async run(w, h) {
			const lines = (many, words) => Array.from({ length: many }, (_, n) => `exports.a${n + 1} = "${words} ${n + 1}"`).join("\n") + "\n"
			w.write("many.js", lines(900, "old"))
			w.write("some.js", lines(420, "old"))
			const command = `${Array.from({ length: 449 }, (_, n) => `# remark ${n + 1}`).join("\n")}\nnode -e "require('fs').writeFileSync('ran.txt', 'yes')"`
			w.server.script("Change many", [{ pace: 0, calls: [read("many.js"), read("some.js")] }, { pace: 0, calls: [write("many.js", lines(900, "new"))] }, { pace: 0, calls: [write("some.js", lines(420, "new"))] }, { pace: 0, calls: [run(command)] }, { say: "All is long." }])
			await h.say("Change many")
			const cases = [["The change of 900 lines", "new 900", () => w.read("many.js") === lines(900, "new")], ["The change of 420 lines", "new 420", () => w.read("some.js") === lines(420, "new")], ["The command of 450 lines", "ran.txt", () => w.read("ran.txt") === "yes"]]
			for (const [what, end, done] of cases) {
				const item = await h.asked()
				const { detail } = await h.backend.item(h.session, item.id)
				w.check(`${what} is there to its end`, detail.includes(end) && !detail.includes("…"), detail.slice(-300))
				if (h.page) {
					await until(`the whole of ${what}`, () => h.page.run(`[...document.querySelectorAll("button")].some((one) => one.innerText.startsWith("Allow") && !one.disabled)`))
					const folded = await h.page.has("button", /more lines$/)
					await h.deaf()
					await h.page.click("button", WORDS.allow)
					await wait(300)
					w.check(`${what}: folded, the first press only opens it`, folded && !(await h.page.has("button", /more lines$/)) && !!h.items.find(({ id }) => id === item.id)?.ask && !done(), { folded })
					await h.picture(w.shot(end.replace(/\W/g, "-")))
				}
				await h.allow()
				await until(`${what}, done`, done).catch(() => {})
				w.check(`${what} is done as a whole`, done(), h.end())
			}
			await h.sees("All is long.")
			await h.rests()
		},
	},

	"long-names": {
		about: "What a yes is for is named in full: 25 files that a command would delete for good, folded; five of them; a long web address; and what a build makes again asks for nothing", needs: ["tools"],
		async run(w, h) {
			const names = (folder, many) => Array.from({ length: many }, (_, n) => `private/${folder}/${String(n + 1).padStart(2, "0")}.txt`)
			const [many, few] = [names("many", 25), names("few", 5)]
			for (const name of [...many, ...few]) w.write(name, "Kept nowhere else.\n")
			for (const name of ["made.js", "more/deep/made.js"]) w.write(`dist/assets/${name}`, "")
			w.write(".gitignore", "private/\ndist/\n")
			const there = (all) => all.filter((name) => existsSync(join(w.project, name))).length
			const address = `${w.server.origin}/site?words=${"a-long-word-".repeat(30)}&end=marigold`
			w.server.script("Tidy up", [{ calls: [run("rm private/many/*")] }, { calls: [get(address)] }, { calls: [run("rm private/few/*")] }, { calls: [run("rm private/few/*")] }, { calls: [run("rm dist/assets/*.js")] }, { calls: [run("rm -r dist/assets/more/deep")] }, { say: "All is tidy." }])
			await h.say("Tidy up")
			const reasons = (item) => item.ask.why.join("\n")
			const lots = await h.asked()
			w.check("Of 25 files 20 are named, and how many more there are", many.slice(0, 20).every((name) => reasons(lots).includes(name)) && reasons(lots).includes("and 5 more"), lots.ask.why)
			w.check("The reason is git's: it ignores them", reasons(lots).includes("git ignores"), lots.ask.why[1]?.split("\n")[0])
			if (h.page) {
				const folded = await h.page.has("button", /more lines$/)
				await h.deaf()
				await h.picture(w.shot("folded"))
				await h.page.click("button", WORDS.allow)
				await wait(300)
				w.check("They are folded, and the first press only opens them", folded && !(await h.page.has("button", /more lines$/)) && !!h.items.find(({ id }) => id === lots.id)?.ask && there(many) === 25, { folded, there: there(many) })
				await h.picture(w.shot("open"))
			}
			await h.allow()
			await w.comes("After the yes they are gone", () => there(many) === 0)
			const web = await h.asked()
			w.check("The whole address is in its question", `${web.title}\n${web.detail}`.includes(address), [web.title, web.detail])
			if (h.page) {
				w.check("And on the page", (await h.page.text()).replace(/\s/g, "").includes(address))
				await h.picture(w.shot("address"))
			}
			await h.allow()
			const some = await h.asked()
			w.check("Five are all named, and nothing is folded", few.every((name) => reasons(some).includes(name)) && !(await h.page?.has("button", /more lines$/)), some.ask.why)
			w.check("The address was opened", h.items.some(({ tool, state }) => tool === "web_fetch" && state === "done"), h.end())
			await h.bypass()
			await h.sees("All is tidy.")
			await h.rests()
			w.check("In Bypass, also switched to while it asks, the model is sent to the recycle bin instead", h.items.filter(({ title, state }) => title?.includes("private/few") && state === "refused").length === 2 && w.server.requests.at(-1).raw.includes("Use delete_file"), h.end())
			w.check("After both they are still there", there(few) === 5)
			w.check("What a build makes again goes without a word", ["rm dist/assets/*", "rm -r dist"].every((words) => h.call(words).state === "done") && !there(["dist/assets/made.js", "dist/assets/more/deep"]), h.end())
		},
	},

	loads: {
		about: "A server that still loads its model is waited for: when it is added, in the list of models, and in a chat", page: true, fresh: true, server: { models: ["birch-small"] },
		async run(w) {
			const { server } = w
			const LOADS = /still loads its model/i
			server.loads = "all"
			await w.start()
			const h = await w.hand()
			const { page } = h
			await page.fill(/address/i, server.url)
			await page.key("Enter")
			await w.comes("The page says that the server loads", async () => LOADS.test(await page.text()))
			await wait(5000)
			w.check("It still says so after some tries, and no failure", LOADS.test(await page.text()) && !(await page.run("Boolean(document.querySelector('[role=alert]'))")), await page.text())
			await h.picture(w.shot("first"))
			server.loads = ""
			await w.comes("Loaded, it goes on by itself", async () => /1 model|birch-small|Choose a model/.test(await page.text()) && !LOADS.test(await page.text()))

			const { backend } = w.program
			const [provider] = await backend.providers()
			for (const loads of ["all", "list"]) {
				server.loads = loads
				const error = await backend.models(provider.id, true).then(() => null, (one) => one)
				w.check(`Whoever asks for the models is told that it loads (${loads === "all" ? "nothing answers yet" : "the list already does"})`, error?.loads === true, String(error))
			}
			server.loads = ""
			w.check("Then the model is there with its size", (await backend.models(provider.id, true)).some(({ id, context }) => id === "birch-small" && context === 200_000))

			await page.choose("Model", "birch-small")
			server.script("Say hello", { say: "Hello, now that I am loaded." })
			server.loads = "all"
			await h.say("Say hello")
			await wait(6000)
			const info = await h.info()
			w.check("A chat waits for it and doesn't fail", !["failed", "idle"].includes(info.state), { state: info.state, end: h.end() })
			await h.picture(w.shot("chat"))
			server.loads = ""
			await h.sees("Hello, now that I am loaded.", 40_000)
			await h.rests()
		},
	},

	faults: {
		about: "A server that is busy, breaks off, is gone, wants another key; a model that writes broken calls and no end",
		async run(w, h) {
			const goes = async (words, turns, seen, most = 30_000) => {
				w.server.script(words, turns)
				await h.say(words)
				await w.comes(`${words}: it comes through`, () => h.items.some(({ type, text }) => type === "text" && text.includes(seen)), most)
				await h.rests()
			}
			await goes("While it is busy", { fail: [503, 503], say: "Now I have time." }, "Now I have time.")
			w.check("The user was told of it", h.all("note").length > 0, h.end())
			await goes("Break in the middle", { fail: ["break"], say: "This time to its very end." }, "This time to its very end.")
			w.check("Nothing is there twice", h.items.filter(({ text }) => text?.startsWith("This time")).length === 1, h.items.map(({ type, text }) => [type, text]))
			await goes("Cut it off", [{ say: "The first half, ", end: "length" }, { say: "and the second." }], "and the second.")
			if (w.built.parts.includes("tools")) {
				await goes("Write it badly", [{ calls: [{ tool: "read_file", args: '{"file_path": "src/greet.js"' }] }, { calls: [{ tool: "read_file", args: '{"file_path": src' }] }, { say: "Read it in the end." }], "Read it in the end.")
				await goes("Call what isn't there", [(request) => ({ calls: [{ tool: request.body.tools.length ? "no_such_tool" : "", args: {} }] }), { say: "Then without it." }], "Then without it.")
				const again = Array.from({ length: 12 }, () => ({ calls: [read("src/greet.js")] }))
				w.server.script("The same again and again", [...again, { say: "Enough." }])
				await h.say("The same again and again")
				await h.rests(30_000)
				const times = w.server.of("The same again and again").length
				w.check("The same call again and again is noticed", times < 12 || /again|same|repeat/i.test(w.server.requests.at(-1).raw.split("The same again and again").at(-1)), times)
			}
			w.server.down = true
			w.server.script("Is anybody there", { say: "I am back." })
			await h.say("Is anybody there")
			await until("a word about the lost server", () => h.all("note").at(-1)?.at > Date.now() - 5000)
			await wait(500)
			w.server.down = false
			await w.comes("A server that comes back is used again", () => h.items.some(({ text }) => text === "I am back."), 60_000)
			await h.rests()
			w.server.key = "another"
			w.server.script("With the wrong key", { say: "No." })
			await h.say("With the wrong key")
			const { state } = await h.rests()
			w.check("A wrong key ends the turn at once and says so", state === "failed" && /key/i.test(h.all("note").at(-1).text), h.end())
			await h.picture(w.shot("key"))
			w.server.key = ""
			await goes("Once more", { say: "All is well." }, "All is well.")
		},
		last: { complaints: 1 }, // The tool that isn't there.
	},

	crash: {
		about: "The program is killed at the worst moments; everything is there afterwards and goes on", needs: ["tools"],
		async run(w, h) {
			w.server.script("Tell me before the end", { say: "A sentence that is cut in its middle by a crash.", hold: "say" })
			await h.say("Tell me before the end")
			await h.sees("A sentence that")
			await wait(300)
			await w.restart()
			const { state } = await h.info()
			w.check("The session doesn't pretend to work", state !== "working", state)
			w.check("The message is there", h.items[0]?.text === "Tell me before the end", h.items)
			w.server.script("Go on after it", [{ calls: [edit("src/greet.js", "Hello", "Hej")] }, { say: "Changed." }])
			await h.say("Go on after it")
			await h.asked()
			await w.restart()
			w.check("A question from before the crash is not half there", h.items.every(({ ask, state }) => !ask || state === "waits"), h.end())
			w.check("Nothing was changed without a yes", w.read("src/greet.js").includes("Hello"))
			w.server.script("Run and crash", [{ calls: [slow(20)] }, { say: "Never seen." }])
			await h.say("Run and crash")
			await h.allow()
			await until("its output", () => h.items.at(-1).output?.includes("begun"))
			await w.restart()
			w.check("A command that was cut off isn't shown as running", !h.items.some(({ state }) => state === "running" || state === "writing"), h.end())
			w.server.script("All well?", { say: "All is well." })
			await h.say("All well?")
			await h.sees("All is well.")
			await h.rests()
			w.check("The chat is whole", h.items.filter(({ type }) => type === "message").length === 4, h.items.map(({ type, text, title }) => [type, text ?? title]))
		},
	},

	"two-programs": {
		about: "Two programs on one data folder: both see all, one runs a session, neither harms the other",
		async run(w, h) {
			const other = new World(w.name, w.built, { folder: w.folder })
			other.server = w.server
			other.provider = w.provider
			await other.start()
			try {
				const second = await other.hand()
				w.server.script("From the first", { say: "The first says this, slowly and at some length.", hold: "say" })
				await h.say("From the first")
				await w.comes("The other one sees the session", async () => (await other.program.backend.sessions()).some(({ id }) => id === h.session), 5000)
				await second.open(h.session)
				w.check("It says that it works", (await second.info()).state === "working", await second.info())
				w.server.script("Into a running one", { say: "Refused or in turn, but never both at once." })
				await second.say("Into a running one").catch((error) => w.check("A refusal has words", error.message.length > 10, error.message))
				await wait(300)
				w.server.release()
				await h.rests()
				await wait(500)
				w.check("Never two requests of one session at once", w.server.requests.every((one, index, all) => !all[index + 1] || one.answered), w.server.requests.length)
				w.server.script("From the second", { say: "The second says this." })
				await second.begin()
				await second.say("From the second")
				await second.sees("The second says this.")
				await Promise.all(Array.from({ length: 20 }, (_, at) => [w, other][at % 2].program.backend.saveProject({ id: "", name: `Project ${at}`, folder: w.project })))
// Another program's change may be seen half a second late, but none may be lost.
				for (const each of [w, other]) await w.comes("Twenty projects from both are twenty in each", async () => (await each.program.backend.projects()).length === 20, 3000)
				await w.kill()
				w.server.script("After the other's death", { say: "I go on with it." })
				await second.open(h.session)
				await second.say("After the other's death")
				await second.sees("I go on with it.")
			} finally {
				await other.kill()
				w.hands = w.hands.filter((hand) => hand.world === w)
			}
		},
	},

	long: {
		about: "A chat of 5,000 items: opened, scrolled, and written to, with the times it takes", needs: ["tools"], alone: true, server: { context: 4_000_000, pace: 0 },
		async run(w, h) {
			const turn = (step) => ({ say: `Step ${step}: **birch** and \`oak\`.`, calls: Array.from({ length: 19 }, (_, at) => read(at % 2 ? "src/greet.js" : "src/names.js")) })
			w.server.script("A very long work", [...Array.from({ length: 250 }, (_, step) => turn(step)), { say: "The five thousandth." }])
			const begun = Date.now()
			await h.say("A very long work")
			await until("the end of the long work", () => h.items.some(({ text }) => text === "The five thousandth."), 150_000)
			await h.rests()
			w.time("5,000 items made, for each step of 20", (Date.now() - begun) / 250, 250)
			const { requests } = w.server
			const gaps = requests.slice(1).map(({ at }, index) => at - requests[index].at)
			const mean = (all) => all.reduce((sum, one) => sum + one, 0) / all.length
			w.check("The last steps take hardly longer than the first", mean(gaps.slice(-40)) < 3 * mean(gaps.slice(5, 45)) + 20, [mean(gaps.slice(5, 45)), mean(gaps.slice(-40))])
			await w.restart()
			const opened = performance.now()
			const chat = await w.program.backend.open(h.session)
			w.time("The chat opened after a new start", performance.now() - opened, 100)
			w.check("Only its end came", chat.items.length <= 200 && chat.more, chat.items.length)
			const older = performance.now()
			const { items } = await w.program.backend.older(h.session, chat.items[0].id)
			w.time("200 older ones", performance.now() - older, 50)
			w.check("They are the ones before it", items.length === 200 && items.at(-1).id < chat.items[0].id, items.length)
			if (!h.page) return
			const { page } = h
			const again = performance.now()
			await page.reload()
			await page.sees("The five thousandth.")
			w.time("The page with it, loaded again", performance.now() - again, 3100)
			const list = await wait(500).then(() => page.list())
			w.check("It stands at its end, with few rows drawn", list.away <= 1 && list.rows <= 60, list)
			const box = `const box = [...document.querySelectorAll("[role=log], [role=log] *")].find((one) => one.scrollHeight > one.clientHeight + 100);`
			const drawn = "await new Promise((done) => requestAnimationFrame(() => setTimeout(done)));"
			const wheel = await page.measured(`async () => { ${box} for (let at = 0; at < 200; at++) { box.scrollTop -= 400; ${drawn} } }`)
			w.time("Scrolled up by 200 turns of the wheel: the longest frame", wheel.frame, 50)
			const jump = await page.measured(`async () => { ${box} for (const at of [0, box.scrollHeight, 0, box.scrollHeight]) { box.scrollTop = at; for (let n = 0; n < 10; n++) { ${drawn} } } }`)
			w.time("Jumps to the top and back, twice: all long tasks", jump.all, 1200)
			await streams(w, h)
			await h.picture(w.shot("end"))
			const { JSHeapUsedSize: heap } = Object.fromEntries((await (await h.page.send("Performance.enable"), h.page.send("Performance.getMetrics"))).metrics.map(({ name, value }) => [name, value]))
			w.time("The page's memory, in MB", heap / 1e6, 100)
		},
	},

	script: {
		about: "`arbor -p` in scripts: answers, exit codes, a pipe, going on, the list of sessions", web: true,
		async run(w) {
			await w.kill()
			w.server.script("Say it in a script", { say: "Said in a script." })
			const plain = await arbor(w, ["-p", "Say it in a script"])
			w.check("The answer alone goes to the output, with 0", plain.code === 0 && plain.out === "Said in a script.", plain)
			w.server.script("From the pipe", { say: "Piped." })
			const piped = await arbor(w, ["-p"], "From the pipe\nwith two lines\n")
			w.check("A pipe is a message", piped.code === 0 && piped.out === "Piped." && w.server.requests.at(-1).said.includes("with two lines"), piped)
			w.server.script("And on we go", { say: "On with the same." })
			const on = await arbor(w, ["-p", "-c", "And on we go"])
			w.check("-c goes on with the last session", on.out === "On with the same." && w.server.requests.at(-1).raw.includes("Piped."), on)
			w.check("A wrong word ends with 2", (await arbor(w, ["--no-such-thing"])).code === 2)
			w.server.key = "locked"
			w.check("A failure ends with 1", (await arbor(w, ["-p", "Behind a lock"])).code === 1)
			const sessions = JSON.parse((await arbor(w, ["sessions", "--json"])).out)
			w.check("The sessions are listed", sessions.length === 3, sessions.length)
		},
	},

	"script-asks": {
		about: "`arbor -p` where something would ask: refused, or allowed by --allow; a line of JSON for each step", needs: ["tools"], web: true,
		async run(w) {
			await w.kill()
			w.server.script("Test it", [{ calls: [run("npm test")] }, { say: "Tested or not." }])
			const refused = await arbor(w, ["-p", "Test it"])
			w.check("What would ask is refused, with 3", refused.code === 3 && refused.beside.includes("npm test"), refused)
			w.server.script("Test it with a yes", [{ calls: [run("npm test")] }, { say: "Tested." }])
			const allowed = await arbor(w, ["-p", "Test it with a yes", "--allow", "npm test", "--json"])
			const lines = allowed.out.split("\n").map((line) => JSON.parse(line))
			w.check("--allow says yes, --json gives a line for each step", allowed.code === 0 && lines.at(-1).type === "end" && lines.some(({ item }) => item?.output?.includes("1 test passed")), allowed)
		},
	},

	files: {
		about: "Files as projects have them: odd names, both line ends, some that git ignores, rules, and old rules nobody reads any more", needs: ["tools"],
		async run(w, h) {
			w.write("win dows/ملف.txt", "one\r\ntwo\r\n")
			w.write(".clinerules", "Only for the old one.\n")
			w.server.script("Work on odd files", [
				{ calls: [read("win dows/ملف.txt"), { tool: "grep_search", args: { pattern: "nowhere else|exports.greet" } }, read("private/notes.txt")] }, { calls: [edit("win dows/ملف.txt", "two", "three")] }, { calls: [write("deep/er/new file.md", "# New\n")] },
				{ say: "Done with [the new one](deep/er/new file.md)." },
			])
			await h.say("Work on odd files")
			await h.allow({ again: true })
			await h.sees("Done with")
			const [search, kept] = ["grep_search", "private"].map((words) => h.call(words)?.output ?? "")
			w.check("A search leaves out what git ignores; by its path it is read", search.includes("greet.js") && !search.includes("private") && kept.includes("Kept nowhere else"), [search, kept])
			w.check("The rules are AGENTS.md's alone", /British English/.test(w.server.requests[0].raw) && !w.server.requests[0].raw.includes("Only for the old one"))
			w.check("One note tells of the old rules", h.all("note").filter(({ text }) => text.includes(".clinerules")).length === 1, h.all("note"))
			w.check("The line ends stay as they were", w.read("win dows/ملف.txt") === "one\r\nthree\r\n", JSON.stringify(w.read("win dows/ملف.txt")))
			w.check("The new file is there, and @ finds it", w.read("deep/er/new file.md") === "# New\n" && (await w.program.workspace.find(w.project, "new fi", 5)).some((path) => path.includes("new file.md")))
			const { before, after } = await w.program.workspace.change(h.session, (await w.program.workspace.changes(h.session))[0].path)
			w.check("Before and after are whole files", after !== before && (before?.includes("two") || before === null), { before, after })
		},
	},
}

