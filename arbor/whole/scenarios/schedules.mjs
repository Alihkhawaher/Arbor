/** Schedules: a message of the user's begins a session at its times, each time once, however many programs there are and whichever ends. */

import { mkdirSync, rmSync } from "node:fs"
import { join } from "node:path"
import { later as wake, run, schedule, write } from "../calls.mjs"
import { WORDS } from "../hand.mjs"
import { until, wait, World } from "../world.mjs"
import { open } from "./back.mjs"
import { arbor } from "./hard.mjs"

const SECOND = 1000
const MINUTE = 60 * SECOND
const EACH_MINUTE = "* * * * *"
/** A timer may be a little late. */
const LATE = 5 * SECOND
/** So long it takes at most until a program knows of what another has saved, and goes off with it. */
const HEARD = 32 * SECOND

const till = (time) => wait(Math.max(0, time - Date.now()))
/** The next full minute that is at least so far away. */
const mark = (least = 3 * SECOND) => Math.ceil((Date.now() + least) / MINUTE) * MINUTE
/** What a message begins with when its time was more than a minute ago. */
const LATE_LINE = /^\[This was for (\d{4}-\d\d-\d\d \d\d:\d\d), but Arbor or the computer didn't run then\.\]\n\n/
const clock = (at) => `${String(new Date(at).getHours()).padStart(2, "0")}:${String(new Date(at).getMinutes()).padStart(2, "0")}`

const save = (w, name, text, when, more = {}) => w.program.schedules.save({ id: "", name, on: true, when, folder: w.project, message: { text, files: [] }, ...more })
const listed = async (w, id) => (await w.program.schedules.list()).find((one) => one.id === id)
/** The sessions that it began, the oldest first. */
const begun = async (w, id) => (await w.program.backend.sessions()).filter(({ origin }) => origin.by === "schedule" && origin.id === id).sort((one, other) => one.created - other.created)
const times = (many, turn) => Array.from({ length: many }, () => turn)

export default {
	schedule: {
		about: "A schedule begins a session that works, asks and waits; its next time is passed over, and the list says so; one without its folder fails and stays on", needs: ["tools", "extras"],
		async run(w, h) {
			const { schedules } = w.program
			const weekdays = await schedules.read("0 8 * * 1-5")
			w.check("Five fields are said in words, with the next three times", weekdays.words === "Monday to Friday at 08:00" && weekdays.next.length === 3
				&& weekdays.next.every((at, n) => clock(at) === "08:00" && ![0, 6].includes(new Date(at).getDay()) && at > (weekdays.next[n - 1] ?? Date.now())), weekdays)
			for (const wrong of ["0 8 * *", "61 * * * *", "0 25 * * *", "often", ""]) {
				const why = await schedules.read(wrong).then(() => null, ({ message }) => message)
				w.check(`"${wrong}" is refused with words`, why?.length > 10, why)
			}
			w.check("A time that is over can't be switched on", await save(w, "Too late", "x", Date.now() - MINUTE).then(() => false, () => true))

			w.server.script("Test it once", [{ calls: [run("npm test")] }, { say: "Tested once." }])
			await h.say("Test it once")
			await h.allow({ again: true })
			await h.sees("Tested once.")
			await h.rests()

			const gone = join(w.folder, "gone")
			mkdirSync(gone)
			w.server.script("Look at the greeter", [{ calls: [run("npm test")] }, { calls: [write("looked.txt", "Looked at.\n")] }, { say: "Looked at it." }, { say: "Looked again." }])
			const first = mark()
			const look = await save(w, "Morning look", "Look at the greeter", EACH_MINUTE)
			const lost = await save(w, "Lost folder", "Nobody hears this", EACH_MINUTE, { folder: gone })
			rmSync(gone, { recursive: true })
			w.check("Its next time is the next full minute", look.next % MINUTE === 0 && Math.abs(look.next - first) <= MINUTE && look.last === null, look)
			w.check("They stand in the list by their names", (await schedules.list()).map(({ name }) => name).join() === "Lost folder,Morning look", await schedules.list())

			const [session] = await until("the session", async () => { const all = await begun(w, look.id); return all.length && all }, look.next + LATE - Date.now())
			w.check("It has the schedule's name and the day", session.title.includes("Morning look") && session.title.length > "Morning look".length, session.title)
			w.check("It is in Auto, and in the schedule's folder", session.asking === "auto" && session.folder === w.project && !session.parent, session)
			await h.open(session.id)
			await h.show?.(session.id)
			const asked = await h.asked()
			w.check("Its first message is from the schedule, not from the user", h.items[0].from.by === "schedule" && h.items[0].from.name === "Morning look" && h.items[0].text.includes("Look at the greeter"), h.items[0])
			await h.page?.sees("Morning look")
			w.check("What the user allowed for good ran unasked", h.items.some(({ state, output }) => state === "done" && output?.includes("1 test passed")), h.end())
			w.check("The rest waits for the user", asked.title.includes("looked.txt") && w.read("looked.txt") === null && (await h.info()).state === "waitsForYou", asked)
			await h.picture(w.shot("waits"))
			const began = await listed(w, look.id)
			w.check("The list says that it began", began.last?.what === "began" && began.last.session === session.id && began.next > Date.now(), began)
			const failed = await until("the other's failure", async () => { const one = await listed(w, lost.id); return one.last && one }, LATE)
			w.check("Without its folder none begins; it says why, and stays on", failed.last.what === "failed" && failed.last.why.length > 10 && failed.on && failed.next > Date.now() && !(await begun(w, lost.id)).length, failed)
			await schedules.remove(lost.id)

			await until("its next time", async () => (await listed(w, look.id)).last.what === "passed", began.next + LATE - Date.now()).catch(() => {})
			const passed = await listed(w, look.id)
			w.check("While it waits the next time is passed over, and the list says so", passed.last.what === "passed" && passed.last.session === session.id && (await begun(w, look.id)).length === 1, passed)
			if (h.page) {
				await h.page.click("button", WORDS.schedules)
				await h.page.sees("Morning look")
				await w.comes("The page shows that it was passed over", async () => /pass|skip|still (work|wait)/i.test(await h.page.text()), 3000)
				await h.picture(w.shot("list"))
				await h.show(session.id)
			}
			const off = await schedules.save({ ...passed, on: false })
			w.check("Switched off it has no next time", !off.on && off.next === null, off)
			await h.allow()
			await h.sees("Looked at it.")
			await h.rests()
			w.check("After the yes it goes on to its end", w.read("looked.txt") === "Looked at.\n")

			const now = await schedules.run(look.id)
			await until("the end of the one by hand", async () => (await begun(w, look.id)).find(({ id }) => id === now.id)?.state === "idle")
			w.check("It can be run by hand, also when it is off", !(await listed(w, look.id)).on && (await begun(w, look.id)).length === 2, await begun(w, look.id))
			await schedules.remove(look.id)
			w.check("Removed, its sessions stay", !(await schedules.list()).length && (await w.program.backend.sessions()).length === 3, await schedules.list())
			w.check("Nobody heard of the one without a folder", !w.server.of("Nobody hears this").length)
		},
	},

	"schedule-closed": {
		about: "What was missed while Arbor was closed goes off once, a little after the start, and says for when it was; `arbor -p` and the plain terminal start none, nor the timer of a session that they don't show", needs: ["extras"], fresh: true,
		async run(w) {
			await w.start()
			w.provider = await w.addProvider()
			w.server.script("Count the hats", times(3, { say: "Three hats." }))
			w.server.script("Air the shop", times(3, { say: "Aired." }))
			w.server.script("Look at the oven later", [{ calls: [wake(20, "Is the bread done")] }, { say: "I look later." }])
			w.server.script("Is the bread done", { say: "It is done." })
			const baker = await w.program.backend.create({ folder: w.project })
			await w.program.backend.send(baker.id, { text: "Look at the oven later", files: [] })
			await until("the timer", async () => (await w.program.backend.sessions()).some(({ id, jobs, state }) => id === baker.id && jobs.length && state === "waitsForOthers"))
			const woken = () => w.server.requests.filter(({ said }) => said.includes("Is the bread done")).length
			if (mark(0) - Date.now() < 8 * SECOND) await till(mark(0) + SECOND)
			const missed = mark()
			const once = await save(w, "Only once", "Air the shop", Date.now() + 4 * SECOND)
			const often = await save(w, "Each minute", "Count the hats", EACH_MINUTE)
			await w.kill()
			await till(missed + MINUTE + 2 * SECOND)
			const asked = () => [w.server.of("Count the hats"), w.server.of("Air the shop")]
			if (!w.built.bare) {
				w.server.script("In a script", { say: "Said in a script.", hold: "say" })
				const script = arbor(w, ["-p", "In a script"])
				await until("the answer that is held", () => w.server.holding())
				await wait(9 * SECOND) // Longer than what was missed waits after a start.
				w.server.release()
				const { code, out } = await script
				w.check("`arbor -p` starts none, however long it takes", code === 0 && out === "Said in a script." && !asked().flat().length, { code, out, requests: asked().map(({ length }) => length) })
				const terminal = open(w)
				try {
					await wait(9 * SECOND)
					w.check("Nor does the plain terminal, and it leaves the timer of another session alone", !asked().flat().length && !woken(), { requests: asked().map(({ length }) => length), woken: woken() })
					await terminal.enter("/quit")
					w.check("The terminal was there all the while", (await terminal.over) === 0, terminal.text().slice(-500))
				} finally {
					terminal.end()
				}
			}
			const started = Date.now()
			await w.start()
			await until("what was missed", () => asked().every(({ length }) => length), 20 * SECOND)
			await wait(5 * SECOND)
			w.check("Two missed times of one begin one session, and the single one begins too", asked().every(({ length }) => length === 1) && (await begun(w, often.id)).length === 1 && (await begun(w, once.id)).length === 1, asked().map(({ length }) => length))
			w.check("The timer goes off too, once", woken() === 1, woken())
			w.check("Not at once, but a little after the start", asked().every(([one]) => one.at - started > 2 * SECOND), asked().map(([one]) => one.at - started))
			const chat = async (id) => (await w.program.backend.open((await begun(w, id))[0].id)).items[0].text
			const [of, single] = [await chat(often.id), await chat(once.id)]
			w.check("One that is more than a minute late says for when it was", LATE_LINE.exec(single)?.[1].endsWith(clock(once.when)) && single.endsWith("Air the shop"), single)
			w.check("One that is hardly late says nothing of it", of === "Count the hats", of)
			const [now, later] = [await listed(w, once.id), await listed(w, often.id)]
			w.check("The single one is off now, the other goes on", !now.on && now.next === null && later.on && later.next > Date.now(), { now, later })
			await w.kill()
			await w.start()
			await wait(8 * SECOND)
			w.check("One more start brings none again", Date.now() > later.next || asked().every(({ length }) => length === 1), asked().map(({ length }) => length))
		},
	},

	"schedule-two": {
		about: "Two programs on one folder: one session for each time, also when either of them is ended hard while it goes off", needs: ["extras"], fresh: true,
		async run(w) {
			const other = new World(w.name, w.built, { folder: w.folder })
			other.server = w.server
			await w.start()
			w.provider = other.provider = await w.addProvider()
			await other.start()
			try {
				/** Schedules for one moment, half of them saved in each program, long enough before it for both to know all. */
				const crowd = async (words, many, at) => {
					w.server.script(words, times(2 * many, { say: "Done." }))
					return Promise.all(Array.from({ length: many }, (_, n) => save([w, other][n % 2], `${words} ${n}`, `${words} ${n}, please`, at)))
				}
				const counts = (all) => Promise.all(all.map(async ({ id }) => (await begun(w, id)).length))
				w.server.script("Each minute", [{ say: "This is cut off in its middle.", hold: "say" }, ...times(4, { say: "Once more." })])
				if (mark(0) + 18 * SECOND - Date.now() < HEARD) await till(mark(0) + SECOND)
				const often = await save(w, "Each minute", "Each minute, please", EACH_MINUTE)
				const first = often.next
				const calm = await crowd("Together", 8, first + 18 * SECOND)
				const KILLS = [0, 40, 150, 400]
				const rounds = []
				for (const n of KILLS.keys()) rounds.push(await crowd(`Hard ${n}`, 6, first + (30 + 12 * n) * SECOND))
				const all = [often, ...calm, ...rounds.flat()]
				await w.comes("Each of the two lists what the other saved", async () => (await w.program.schedules.list()).length === all.length && (await other.program.schedules.list()).length === all.length, 3000)

				const requests = () => w.server.of("Each minute, please")
				await until("its first time", () => requests().length, first + LATE - Date.now())
				await wait(SECOND)
				// The other one may have begun it: that is heard of up to two seconds later.
				await until("its session", async () => (await begun(w, often.id)).length, 3000).catch(() => {})
				w.check("Its first time is one session", requests().length === 1 && (await begun(w, often.id)).length === 1, { requests: requests().length, sessions: (await begun(w, often.id)).length })
				for (const each of [w, other]) {
					await each.kill()
					const its = await until("its request breaks off", () => requests()[0].closed, 1500).catch(() => false)
					await each.start()
					if (its) break
				}
				w.check("The one that had begun it was ended in the middle", requests()[0].closed)

				await till(calm[0].when + LATE)
				w.check("Eight at the same moment are eight sessions", (await counts(calm)).every((many) => many === 1) && w.server.of("Together").length === 8, { sessions: await counts(calm), requests: w.server.of("Together").length })

				for (const [n, delay] of KILLS.entries()) {
					await till(rounds[n][0].when + delay)
					const ends = [w, other][n % 2]
					await ends.kill()
					await ends.start()
				}
				await till(first + 2 * MINUTE + LATE)
				const hard = rounds.flat()
				const [after, now] = [await counts(hard), await Promise.all(hard.map(({ id }) => listed(w, id)))]
				w.check("Ended hard as they go off: none begins twice", after.every((many) => many <= 1) && hard.every(({ message }) => w.server.of(message.text).length <= 1), after)
				w.check("And none is still to come", now.every((one) => one && !one.on && one.next === null), now)
				// A time that was taken by a program which then ended is left out on purpose.
				w.check("The list says which began, and of none that it did when it didn't", now.every(({ last }, n) => (after[n] ? last?.what === "began" : last?.what !== "began")), now.map(({ last }, n) => [after[n], last?.what, last?.why]))
				const minutes = (await begun(w, often.id)).map(({ created }) => Math.floor(created / MINUTE))
				w.check("The one of each minute has gone on, never twice in one", minutes.length > 1 && new Set(minutes).size === minutes.length, minutes)
			} finally {
				await other.kill()
			}
		},
	},

	"schedule-tool": {
		about: "A model makes, changes and removes a schedule: that asks in Bypass too and shows the whole message, and Plan refuses it", needs: ["extras"],
		async run(w, h) {
			const { schedules } = w.program
			const message = `${Array.from({ length: 12 }, (_, n) => `${n + 1}. Look at part ${n + 1} of the greeter, and write down what is wrong with it.`).join("\n")}\nAt the very end say marigold.`
			w.server.script("Do this every morning", [{ calls: [schedule("save", { name: "Parts", when: "0 7 * * *", message })] }, { say: "Not without you." }])
			await h.begin()
			await h.bypass()
			await h.say("Do this every morning")
			const asked = await h.asked()
			const { detail } = await h.backend.item(h.session, asked.id)
			const shown = [asked.title, detail, ...asked.ask.why].join("\n")
			w.check("In Bypass, too, it asks, with the whole message", shown.includes("1. Look at part 1 ") && shown.includes("marigold") && !detail.includes("…"), shown)
			w.check("The time stands there in words, and the folder", shown.includes("07:00") && shown.includes(w.project), shown)
			w.check("There is no \"Don't ask again\"", asked.ask.again === null, asked.ask)
			await h.page?.sees("marigold")
			await h.picture(w.shot("asks"))
			await h.reject()
			await h.sees("Not without you.")
			await h.rests()
			w.check("After a no there is none", !(await schedules.list()).length)

			w.server.script("Then do it now", [{ calls: [schedule("save", { name: "Parts", when: "0 7 * * *", message })] }, { calls: [schedule("list")] }, { say: "It is set." }])
			await h.say("Then do it now")
			await h.allow()
			await h.sees("It is set.")
			await h.rests()
			const [made] = await schedules.list()
			w.check("After a yes it is there as it was shown", made?.message.text === message && made.when === "0 7 * * *" && made.on && made.next > Date.now() && (made.folder === w.project || made.project), made)
			w.check("The list needs no question, and has it", w.server.requests.at(-1).raw.includes(made.id), w.server.requests.at(-1).raw.slice(-600))

			await schedules.save({ ...made, on: false })
			w.server.script("Switch it on again", [{ calls: [schedule("save", { id: made.id, on: true })] }, { say: "It stays off." }])
			await h.say("Switch it on again")
			const again = await h.asked()
			const whole = await h.backend.item(h.session, again.id)
			w.check("What the user switched off isn't switched on without the same question", [whole.detail, ...again.ask.why].join("\n").includes("marigold"), again)
			await h.reject()
			await h.sees("It stays off.")
			await h.rests()
			w.check("After a no it is still off", (await listed(w, made.id)).on === false)

			w.server.script("Name it better", [{ calls: [schedule("save", { id: made.id, name: "All parts" })] }, { calls: [schedule("remove", { id: made.id })] }, { say: "Renamed, not removed." }])
			await h.say("Name it better")
			await h.allow()
			const removal = await h.asked()
			w.check("Removing asks too, and names it", removal.title.includes("All parts") && removal.ask.again === null, removal)
			await h.reject()
			await h.sees("Renamed, not removed.")
			await h.rests()
			const renamed = await listed(w, made.id)
			w.check("Another name leaves it off, and the rest as it was", renamed?.name === "All parts" && !renamed.on && renamed.message.text === message && renamed.when === made.when, renamed)

			w.server.script("Plan it", [{ calls: [schedule("save", { name: "In a plan", when: "0 7 * * *", message: "x" })] }, { say: "Only planned." }])
			await h.begin({ mode: "plan" })
			await h.say("Plan it")
			await until("the end, or a question", () => h.items.some(({ ask, text }) => ask || text === "Only planned."))
			w.check("In Plan it is refused, and nobody is asked", h.items.some(({ state }) => state === "refused") && !h.items.some(({ ask }) => ask) && (await schedules.list()).length === 1, h.end())
		},
	},
}
