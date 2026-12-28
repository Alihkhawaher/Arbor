/**
 * What 5.0.11 brought, in VS Code: Slide in place of a summary, and own skills and rules that Bypass may change: node arbor/whole/eleven.mjs <new.vsix> [steps].
 * The skills and rules are those of the made-up home.
 */
import { mkdirSync, readFileSync, writeFileSync } from "node:fs"
import { constants, setPriority } from "node:os"
import { join, resolve } from "node:path"
import { call, edit, read } from "./calls.mjs"
import { Code, must } from "./code.mjs"
import { WORDS } from "./hand.mjs"
import { until, wait } from "./page.mjs"
import { home } from "./scenarios/moved.mjs"
import { build, OUT, World } from "./world.mjs"

const SHOTS = join(OUT, "pictures/eleven")
setPriority(constants.priority.PRIORITY_BELOW_NORMAL)
mkdirSync(SHOTS, { recursive: true })
const w = await new World("eleven", await build(resolve(import.meta.dirname, "../../src")), { server: { key: "made-up-key-1123" } }).make({ start: false })
const code = new Code(w)
const shot = (name) => code.window?.picture(join(SHOTS, `${name}.png`)).catch((error) => console.log(error.message))
const ONLY = new RegExp(process.argv[3] ?? "", "i")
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
/** Presses on one of the lines over the projects, and gives its page. */
const fromSide = async (name, ready) => {
	await code.bar()
	await (await code.side()).click(".top .row > button", name)
	await until(`the page ${name}`, async () => ready(await code.tab()).catch(() => false), 20_000)
	// In a tab's first moments VS Code may put another frame in the place of the first.
	await wait(1000)
	return code.tab()
}
const card = async () => {
	await page.click("button", /^Context: /)
	await until("the card", () => page.has("radio", "Slide"), 5000)
}
/** Esc closes the card. If not, that is told, with who had the keyboard: its button lies over the message box. */
const away = async (found) => {
	const had = await page.run("[document.hasFocus(), document.activeElement.tagName, document.activeElement.innerText?.slice(0, 30)].join()")
	await page.key("Escape")
	const closed = await until("the card is closed", async () => !(await page.has("radio", "Slide")), 1500).then(() => true, () => false)
	;(found.esc ??= []).push([closed, had])
	if (!closed) await page.click("button", /^Context: /), await until("the card is closed", async () => !(await page.has("radio", "Slide")), 3000)
}
const way = () => page.look("radio", /^(Summary|Slide)$/, "(all) => all.filter(({ element }) => element.ariaChecked === 'true' || element.checked).map(({ name }) => name).join()")

try {
	if (!(await step("None of its places is one of the user's", () => code.apart()))) throw new Error("Not without that.")
	await step("The package starts in a made-up home", async () => {
		await code.standIn(home(w, ".arbor", code.storage, true).key.toString("hex"))
		code.install(process.argv[2])
		await code.start(w.project)
		await code.bar()
		await until("its message", async () => /Arbor moved/.test(await code.told()), 60_000)
		await code.command("Notifications: Clear All Notifications")
	})

	await step("Slide: the older part goes without a request for a summary, the session goes on, the choice stays, another session has Summary", async () => {
		const found = {}, books = [1, 2, 3, 4, 5, 6, 7, 8].map((n) => `book-${n}.txt`)
		for (const book of books) w.write(book, `${book} tells of hats, of felt and of the people who wear them, one line after the other, all day long.\n`.repeat(440))
		await begin("Begin with the books", [], "I begin.")
		await card()
		found.first = await way()
		await page.fill("Another limit", "45k")
		await page.key("Enter")
		await wait(400)
		await page.click("radio", "Slide")
		await wait(400)
		found.chosen = await way()
		await shot("01-card")
		await away(found)
		const from = w.server.requests.length
		await tell("Read all eight books", books.map((book) => ({ calls: [read(book)] })), "All eight are read.")
		const mine = w.server.requests.slice(from)
		found.requests = mine.length
		found.summaries = mine.filter(({ summary }) => summary).length
		found.most = Math.max(...mine.map(({ raw }) => Math.round(raw.length / 4)))
		found.cut = /older part of this chat|was taken out/.test(mine.at(-1).raw)
		found.words = [...(await page.text()).matchAll(/[^\n]*older part[^\n]*/gi)].map(([one]) => one.slice(0, 200))
		await shot("02-cut")
		await tell("Now go on", [], "I go on.")
		await code.reload()
		await code.bar()
		await wait(2000)
		await code.press("Begin with the books")
		page = await code.shows("I go on.")
		await wait(800)
		await card()
		found.after = await way()
		await shot("03-after-reload")
		await away(found)
		await tell("And once more", [], "Once more it is.")
		await begin("Another one", [], "Here is another one.")
		await card()
		found.other = await way()
		await away(found)
		must(found.first === "Summary" && found.chosen === "Slide" && found.requests === 9 && !found.summaries && found.cut && found.words.length && found.after === "Slide" && found.other === "Summary", found)
		return found
	})

	await step("Own skills and rules: Bypass changes them and tells it, Auto asks, the history brings them back", async () => {
		const file = join(w.data, "skills/deploy/SKILL.md"), RULE = "Write plain words.", found = {}
		const skill = "---\nname: deploy\ndescription: How the shop is brought out.\n---\n\nFirst count the hats.\n"
		mkdirSync(join(file, ".."), { recursive: true })
		writeFileSync(file, skill)
		const rules = () => JSON.parse(readFileSync(join(w.data, "settings.json"), "utf8"))["rules.own"] ?? ""
		const learn = [{ calls: [read(file)] }, { calls: [edit(file, "First count the hats.", "First count the hats, twice.")] }, { calls: [call("change_rules", { old_string: "", new_string: RULE })] }]
		await code.command("Arbor: New Session")
		page = await code.shows("Tasks to try")
		await page.click("radio", WORDS.bypass)
		await wait(600)
		// What the corner says, and who has the keyboard meanwhile.
		await page.run(`(() => { window.seenNews = []; const look = () => { const one = document.querySelector(".notice.news"); const said = one?.innerText.replace(/\\s+/g, " ") ?? ""; if (said !== (seenNews.at(-1)?.said ?? "")) seenNews.push({ said, at: Date.now(), focus: document.activeElement.tagName }) }; setInterval(look, 50) })()`)
		found.bypass = await tell("Learn to deploy", learn, "I learned it.")
		await page.click("textbox", WORDS.message)
		await page.send("Input.insertText", { text: "typed meanwhile" })
		found.changed = [/twice/.test(readFileSync(file, "utf8")), rules().includes(RULE)]
		await wait(300)
		await shot("10-told")
		found.lines = [...(await page.text()).matchAll(/Your (?:skill|rules)[^\n]*/g)].map(([one]) => one.slice(0, 120))
		await until("the corner is empty again", () => page.run("!document.querySelector('.notice.news')"), 15_000)
		const news = await page.run("seenNews")
		found.news = news.map(({ said, at, focus }) => [said, at - news[0].at, focus])
		found.typed = await page.run("[document.activeElement.tagName, document.activeElement.value]")
		await page.fill(WORDS.message, "")

		const at = await fromSide("History", (at) => at.has("heading", "History"))
		const lines = () => at.run(`[...document.querySelectorAll(".history .done > .line-row")].map((one) => one.innerText.replace(/\\s+/g, " ").trim())`)
		await wait(800)
		found.history = (await lines()).slice(0, 6)
		await shot("11-history")
		const back = async (words, gone) => {
			const nth = (await lines()).findIndex((one) => words.test(one) && !/by you|Brought back/.test(one))
			must(nth >= 0, `No row with ${words}: ${(await lines()).join(" | ")}`)
			const open = () => at.has("button", "Bring it back")
			await at.run(`document.querySelectorAll(".history .done > .line-row")[${nth}].click()`)
			await until("its change", open, 10_000)
			await shot(`12-back-${words.source.replace(/\W/g, "").slice(0, 8)}`)
			await at.click("button", "Bring it back")
			await until("it is back", gone, 10_000)
			await wait(500)
			await at.run(`[...document.querySelectorAll(".history .done > .line-row[aria-expanded=true], .history .done > .line-row")].find((one) => one.ariaExpanded === "true")?.click()`)
			await wait(300)
		}
		await back(/rules/i, () => !rules().includes(RULE))
		await back(/skill|SKILL|deploy/, () => readFileSync(file, "utf8") === skill)

		const away = async () => [...(await page.text()).matchAll(/While you were away[^\n]*/g)].map(([one]) => one.slice(0, 160))
		found.auto = (await begin("Learn it again", learn, "I learned it again.")).map((one) => one.slice(0, 160))
		found.away = await away()
		await shot("13-away")
		await tell("And now", [], "Now it is.")
		found.second = (await away()).length
		await begin("One more", [], "One more it is.")
		found.third = await away()
		must(!found.bypass.length && found.changed.every(Boolean) && found.lines.some((one) => /skill/.test(one)) && found.lines.some((one) => /rules/.test(one)) && found.news.some(([said]) => said) && found.typed[0] === "TEXTAREA" && found.typed[1] === "typed meanwhile"
			&& found.auto.length === 2 && found.away.length === 1 && found.second === 1 && !found.third.length, found)
		return found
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
	console.log(`${w.checks.filter(({ ok }) => ok).length} of ${w.checks.length} passed`)
	process.exit(w.checks.every(({ ok }) => ok) ? 0 : 1)
}
