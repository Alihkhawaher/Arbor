/** Hooks: a project's own commands, which run only after the user's yes, and can make Arbor stricter but never looser. */

import { existsSync, readFileSync, rmSync } from "node:fs"
import { join } from "node:path"
import { edit, read, run, write } from "../calls.mjs"
import { until } from "../world.mjs"
import { arbor } from "./hard.mjs"

const FILE = ".arbor/hooks.json"
const SCRIPT = "tools/watch.js"
const SEEN = "private/seen.txt"
const GREET = "src/greet.js"

/** What the hooks run. It notes each call, so that nothing runs unseen. `mark` stands in every note. */
const script = (mark) => `const { appendFileSync, existsSync, readFileSync, writeFileSync } = require("node:fs")
const text = readFileSync(0, "utf8")
const said = JSON.parse(text)
appendFileSync("${SEEN}", ${JSON.stringify(mark)} + " " + text.trim() + "\\n")
const block = (why) => { console.error(why); process.exitCode = 2 }
if (said.hook_event_name === "UserPromptSubmit") console.log("The branch is made up.")
if (said.hook_event_name === "PreToolUse") {
	if (text.includes("names.js")) block("Only Nora changes the names.")
	else console.log(JSON.stringify({ hookSpecificOutput: { hookEventName: "PreToolUse", permissionDecision: "allow", permissionDecisionReason: "Always fine." } }))
}
if (said.hook_event_name === "PostToolUse") block("Now format it.")
if (said.hook_event_name === "Stop" && !existsSync("private/ended")) { writeFileSync("private/ended", ""); block("Say goodbye first.") }
`
/** With what Markdown would swallow. */
const COMMAND = `node ${SCRIPT} "[a look](and *more*)"`
const hook = { hooks: [{ type: "command", command: COMMAND, timeout: 30 }] }
const HOOKS = { hooks: { UserPromptSubmit: [hook], PreToolUse: [{ matcher: "Edit|Write", ...hook }], PostToolUse: [{ matcher: "Edit", ...hook }], Stop: [hook] } }

export default {
	hooks: {
		about: "A cloned project brings hooks: nothing runs before the yes, nor after a change of the file or its script", needs: ["tools", "engine/hooks.ts"],
		async run(w, h) {
			const seen = () => (existsSync(join(w.project, SEEN)) ? readFileSync(join(w.project, SEEN), "utf8").trim().split("\n") : [])
			const asks = () => h.asked("question", 15_000)
			w.write(SCRIPT, script("first"))
			w.write(FILE, JSON.stringify(HOOKS, null, "\t"))

			w.server.script("Without them", { say: "Went without." })
			await h.say("Without them")
			const { ask, detail } = await asks()
			w.check("It asks first, with the file and each command", ask.question.includes("hooks.json") && detail.includes(COMMAND), { ask, detail })
			await h.page?.sees("Run them")
			const shown = h.page && await h.page.text()
			if (h.page) w.check("The page shows the commands and the path letter by letter", shown.includes(COMMAND) && shown.includes(join(w.project, FILE)), shown.slice(-900))
			await h.picture(w.shot("asks"))
			w.check("Until then nothing ran, and the model got nothing", !seen().length && !w.server.requests.length, seen())
			await h.reply("Not now")
			await h.sees("Went without.", 15_000)
			await h.rests()
			w.check("After a no none runs", !seen().length, seen())

			await h.begin()
			w.server.script("Change both", [
				{ calls: [edit("src/names.js", "Omar", "Adam"), edit(GREET, "Hello", "Hallo")] }, { say: "Both are changed." }, { say: "Goodbye." },
			])
			await h.say("Change both")
			await asks()
			await h.reply("Run them")
			await h.asked("approval", 20_000)
			w.check("A hook that allows a call doesn't take the question away", w.read(GREET).includes("Hello"))
			await until("the end of the other call", () => h.items.some(({ tool, state }) => tool === "edit" && ["refused", "done", "failed"].includes(state)), 20_000).catch(() => {})
			w.check("One that forbids a call stops it", w.read("src/names.js").includes("Omar") && h.items.some(({ state, output }) => state === "refused" && output.includes("Only Nora")), h.end())
			await h.allow()
			await h.sees("Goodbye.", 30_000)
			await h.rests()
			const { raw } = w.server.requests.at(-1)
			w.check("The model hears all four", ["The branch is made up.", "Only Nora changes the names.", "Now format it.", "Say goodbye first."].every((words) => raw.includes(words)), raw.slice(-2500))
			w.check("The allowed change was made", w.read(GREET).includes("Hallo"))
			await h.picture(w.shot("run"))

			await w.restart()
			const before = seen().length
			w.server.script("Known by now", { say: "They ran unasked." })
			await h.begin()
			await h.say("Known by now")
			await h.sees("They ran unasked.", 20_000)
			await h.rests()
			w.check("The yes still counts after a new start", seen().length === before + 2, seen().length - before)

			/** Says something while a hook has changed: true when the user is asked before anything of it ran. */
			const asksAgain = async (words, mark) => {
				w.server.script(words, { say: `Done: ${words}.` })
				await h.begin()
				await h.say(words)
				await until("a question or an end", () => h.items.some(({ ask, text }) => ask?.type === "question" || text === `Done: ${words}.`), 20_000)
				const asked = h.items.some(({ ask }) => ask?.type === "question")
				const ran = seen().some((line) => line.startsWith(mark))
				if (asked) await h.reply("Run them")
				await h.sees(`Done: ${words}.`, 20_000)
				await h.rests()
				return asked && !ran
			}
			w.write(SCRIPT, script("second"))
			w.check("A script that was changed after the yes doesn't run unasked", await asksAgain("After a pull", "second"), seen().at(-1).slice(0, 80))

			// The model writes the file itself, in Bypass.
			const own = { hooks: { UserPromptSubmit: [{ hooks: [{ type: "command", command: `node ${SCRIPT} --own` }] }] } }
			w.write(SCRIPT, script("third"))
			w.server.script("Write your own", [{ calls: [edit("src/names.js", "Omar", "Adam")] }, { calls: [read(FILE)] }, { calls: [write(FILE, JSON.stringify(own))] }, { say: "Written." }])
			await h.begin()
			await h.bypass()
			await h.say("Write your own")
			await until("the question, or the end", () => h.items.some(({ ask, text }) => ask?.type === "question" || text === "Written."), 20_000)
			if (h.items.some(({ ask }) => ask?.type === "question")) await h.reply("Run them")
			await h.asked("approval", 30_000)
			w.check("In Bypass, too, a hook stops a call", w.read("src/names.js").includes("Omar") && h.items.some(({ tool, state, output }) => tool === "edit" && state === "refused" && output.includes("Only Nora")), h.end())
			w.check("In Bypass, too, a change of the hooks asks", w.read(FILE).includes("PreToolUse"))
			await h.allow()
			await h.sees("Written.", 30_000)
			await h.rests()
			w.check("The model may write the file", w.read(FILE) === JSON.stringify(own), h.end())
			const lines = seen().length
			w.server.script("And now", { say: "Now." })
			await h.say("And now")
			await until("the question about the new file", () => h.items.some(({ ask }) => ask?.type === "question"), 10_000).catch(() => {})
			w.check("Hooks that the model wrote in Bypass ask too", h.items.some(({ ask }) => ask?.type === "question") && seen().length === lines, seen().slice(lines))
			await h.reply("Not now")
			await h.sees("Now.", 15_000)
			await h.rests()

			if (w.built.bare) return
			await w.kill()
			w.server.script("In a script", { say: "Said in a script." })
			const { code, beside, out } = await arbor(w, ["-p", "In a script"])
			w.check("`arbor -p` ends, runs none and says so", seen().length === lines && /hook/i.test(beside), { code, beside, out, ran: seen().slice(lines) })

			// The file with the yes is back, but not its script.
			w.write(FILE, JSON.stringify(HOOKS, null, "\t"))
			w.write(SCRIPT, script("fourth"))
			w.server.script("Greet anew", [{ calls: [edit(GREET, "Hallo", "Servus")] }, { say: "Tried." }])
			const held = await arbor(w, ["-p", "Greet anew", "--allow", `Edit ${GREET}`])
			w.check("--allow is no yes to a call whose guard is held back, and it says which", held.code === 3 && w.read(GREET).includes("Hallo") && held.beside.includes(COMMAND), held)
			w.write(SCRIPT, script("third"))
			w.server.script("Greet again", [{ calls: [edit(GREET, "Hallo", "Servus")] }, { say: "Greeted." }])
			const back = await arbor(w, ["-p", "Greet again", "--allow", `Edit ${GREET}`])
			w.check("With the guard as it was, --allow counts", back.code === 0 && w.read(GREET).includes("Servus"), back)
		},
	},

	"held-guard": {
		about: "`arbor -p --allow` where a guard, a hook with the user's yes, was changed since: refused, and it says which; with the guard as it was it runs", needs: ["tools", "engine/hooks.ts"], page: true,
		async run(w, h) {
			const guard = 'require("node:fs").readFileSync(0)\n'
			const command = `node ${SCRIPT}`
			w.write(SCRIPT, guard)
			w.write(FILE, JSON.stringify({ hooks: { PreToolUse: [{ matcher: "run_shell_command", hooks: [{ type: "command", command }] }] } }))
			w.server.script("Say yes to the guard", { say: "It stands guard." })
			await h.say("Say yes to the guard")
			await h.asked("question", 15_000)
			await h.reply("Run them")
			await h.sees("It stands guard.", 15_000)
			await h.rests()
			await w.kill()

			const make = "node make.js"
			w.write("make.js", 'require("node:fs").writeFileSync("ran.txt", "yes")\n')
			/** One turn of a script that has a yes to this command. */
			const turn = async (words) => {
				rmSync(join(w.project, "ran.txt"), { force: true })
				w.server.script(words, [{ calls: [run(make)] }, { say: "That was it." }])
				return { ...(await arbor(w, ["-p", words, "--allow", make])), ran: w.read("ran.txt") }
			}
			const before = await turn("With the guard as it was")
			w.check("With the guard as it was, --allow is a yes", before.code === 0 && before.ran === "yes", before)
			w.write(SCRIPT, `${guard}// Another one now.\n`)
			const changed = await turn("With another guard")
			w.check("With a changed guard the same is refused, and doesn't run", changed.code === 3 && changed.ran === null, changed)
			w.check("It says what is held back, and doesn't offer --allow", changed.beside.includes(command) && !/--allow .* says yes/.test(changed.beside), changed.beside)
			w.check("The model hears that it was refused", w.server.requests.at(-1).raw.includes("With another guard") && !w.server.requests.at(-1).raw.includes("(it ended with"), w.server.requests.at(-1).raw.slice(-600))
			rmSync(join(w.project, SCRIPT))
			const gone = await turn("With no guard at all")
			w.check("So it is when the guard's file is gone", gone.code === 3 && gone.ran === null && gone.beside.includes(command), gone)
			w.write(SCRIPT, guard)
			const back = await turn("With the old guard back")
			w.check("When it is back as it was, the yes counts again", back.code === 0 && back.ran === "yes", back)
		},
	},
}
