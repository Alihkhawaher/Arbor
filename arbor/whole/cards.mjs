/**
 * What 5.0.20 brought, in VS Code: node arbor/whole/cards.mjs <new.vsix>
 * The cards on the page of a new session, as a new user finds them. Two of them open a window of Windows and one looks at the computer: these are never pressed.
 */
import { mkdirSync, readFileSync } from "node:fs"
import { constants, setPriority } from "node:os"
import { join, resolve } from "node:path"
import { Code, must } from "./code.mjs"
import { WORDS } from "./hand.mjs"
import { until, wait } from "./page.mjs"
import { flat, stepsIn } from "./steps.mjs"
import { OUT, World } from "./world.mjs"

const [vsix] = process.argv.slice(2), SHOTS = join(OUT, "pictures/cards")
setPriority(constants.priority.PRIORITY_BELOW_NORMAL)
mkdirSync(SHOTS, { recursive: true })
const w = await new World("cards", {}, { server: { key: "made-up-key-1123" } }).make({ start: false }), code = new Code(w)
const shot = (at) => code.window?.picture(join(SHOTS, `${at}.png`)).catch(() => {}), me = stepsIn({ w, code, shot })
let wrong = 0
const step = async (what, work) => {
	const [ok, note] = await Promise.resolve().then(work).then((note) => [true, note], (error) => [false, error.message])
	if (!ok) wrong++, await shot(`WRONG-${what.slice(0, 24).replace(/\W+/g, "-")}`)
	console.log(`${ok ? "ok   " : "WRONG"} ${what}${note ? `: ${typeof note === "string" ? note : JSON.stringify(note)}` : ""}`)
	return ok
}

/** The made-up server makes pictures. At most eight are shown, so the last one only comes when the lesson's is gone. */
const USUAL = ["Build a small app", "Work on my files", "Look something up", "Ask about a file", "Write something", "Make a picture", "Find a bug", "Check my PC"]
const NEW = ["Learn Arbor", ...USUAL.slice(0, 7)]
const WRITE = "Help me write ", BUG = "Find out why this goes wrong, and repair it: "
const names = () => me.page.run("[...document.querySelectorAll('.card .title')].map((one) => one.textContent)")
const fresh = async () => (await code.command("Arbor: New Session"), me.page = await code.shows(WORDS.start))
const field = () => me.page.run(`(() => { const at = document.activeElement; return { text: at.value, from: at.selectionStart, to: at.selectionEnd } })()`)
const sessions = () => new Set(readFileSync(join(w.data, "sessions/list.jsonl"), "utf8").trim().split("\n").map((line) => JSON.parse(line).kept?.id).filter(Boolean)).size
/** Every card with its drawing, as VS Code's page has really drawn it, and whether the message box is in sight. */
const drawn = () => me.page.run(`(async () => {
	const all = [...document.querySelectorAll(".card img")], box = document.querySelector("textarea").getBoundingClientRect(), cards = [...document.querySelectorAll(".card")].map((one) => one.getBoundingClientRect())
	const bad = []
	for (const one of all) {
		await one.decode().catch(() => bad.push("not decoded"))
		const canvas = Object.assign(document.createElement("canvas"), { width: 60, height: 35 }), pen = canvas.getContext("2d")
		pen.drawImage(one, 0, 0, 60, 35)
		const colours = new Set(), { data } = pen.getImageData(0, 0, 60, 35)
		for (let at = 0; at < data.length; at += 4) colours.add(data.slice(at, at + 4).join())
		if (!one.naturalWidth || one.getBoundingClientRect().width < 60 || colours.size < 5) bad.push([one.naturalWidth, one.getBoundingClientRect().width, colours.size])
	}
	return { drawings: all.length, bad, page: innerWidth, across: new Set(cards.map(({ left }) => Math.round(left))).size, out: cards.filter(({ left, right }) => left < 0 || right > innerWidth).length, box: box.height > 10 && box.top >= 0 && box.bottom <= innerHeight }
})()`)
const good = (found, count) => must(found.drawings === count && !found.bad.length && !found.out && found.box, found)

try {
	if (await step("Without a model there is no card, with one they are there, the lesson first", async () => {
		code.apart()
		await code.standIn()
		code.install(resolve(vsix))
		await code.start(w.project)
		await me.first()
		const { page } = me, none = [(await names()).length, WORDS.start.test(await page.text())]
		await page.fill(/address/i, w.server.url)
		await page.key("Enter")
		await until("it wants a key", async () => /wants a key/.test(await page.text()), 15_000)
		await page.fill(/key/i, w.server.key)
		await page.key("Enter")
		await until("the models", () => page.has("choice", "Model"), 20_000)
		none.push((await names()).length)
		await page.choose("Model", "birch-small")
		await until("the cards", async () => (await names()).length, 20_000)
		const first = await names(), begun = Date.now()
		await until("the cards as they stay", async () => (await names()).join() === NEW.join(), 5000).catch(async (error) => { throw new Error(`${error.message}: ${await names()}`) })
		must(none.join() === "0,false,0", none)
		return first.join() === NEW.join() ? first : { first, "another card came after": `${Date.now() - begun} ms` }
	})) {
		await step("Each drawing is really drawn in a wide tab, and the message box is in sight", async () => {
			await wait(500)
			const found = await drawn()
			await shot("wide")
			good(found, 8)
			must(found.across === 4, found)
			return found
		})
		await step("The arrows go from card to card", async () => {
			const at = () => me.page.run("document.activeElement.querySelector('.title')?.textContent ?? document.activeElement.tagName"), seen = []
			await me.page.run("document.querySelector('.card').focus()")
			for (const key of ["ArrowRight", "ArrowRight", "ArrowLeft", "End", "Home"]) await me.page.key(key), seen.push(await at())
			must(seen.join() === [NEW[1], NEW[2], NEW[1], NEW[7], NEW[0]].join(), seen)
			return seen
		})
		await step("Learn Arbor begins the lesson, and its card is still there after it", async () => {
			w.server.script("I'm new to Arbor", { say: "Step one: your models." })
			await me.page.click(".card", /^Learn Arbor/)
			me.page = await code.shows("Step one: your models.")
			must((await me.page.text()).includes("I'm new to Arbor") && sessions() === 1, sessions())
			await fresh()
			must((await names())[0] === "Learn Arbor", await names())
		})
		await step("Write something puts its words into the box; typing goes on behind them, another card changes only them, and sending makes one session", async () => {
			const before = sessions(), seen = []
			await me.page.click(".card", /^Write something/)
			seen.push(await field())
			for (const key of "letters") await me.page.key(key)
			seen.push(await field())
			await shot("written")
			await me.page.click(".card", /^Find a bug/)
			seen.push(await field())
			const wanted = [[WRITE, WRITE.length], [`${WRITE}letters`, WRITE.length + 7], [`${BUG}letters`, BUG.length]]
			must(seen.every(({ text, from, to }, n) => text === wanted[n][0] && from === wanted[n][1] && to === from) && sessions() === before, { seen, made: sessions() - before })
			w.server.script(`${BUG}letters`, { say: "It was the comma." })
			await me.page.key("Enter")
			me.page = await code.shows("It was the comma.")
			await wait(1000)
			must(sessions() === before + 1 && w.server.of(`${BUG}letters`).length, { made: sessions() - before })
			return seen.map(({ text, from }) => `${text}|${from}`)
		})
		await step("With a session of the user's own the lesson's card is gone", async () => {
			await fresh()
			const all = await names()
			must(all.join() === USUAL.join(), all)
		})
		await step("In a narrow tab each drawing is drawn as well, and the message box stays in sight", async () => {
			const edge = () => code.window.run(`(() => { const { right, top, height } = document.querySelector(".part.sidebar").getBoundingClientRect(); return { right, y: top + height / 2, all: innerWidth } })()`)
			const { right, y, all } = await edge(), to = all - 320
			for (const [type, x] of [["mouseMoved", right], ["mousePressed", right], ["mouseMoved", right + 5], ["mouseMoved", to], ["mouseReleased", to]]) {
				await code.window.input("Mouse", { type, x, y, button: x === right && type === "mouseMoved" ? "none" : "left", buttons: type === "mouseReleased" ? 0 : 1, clickCount: 1 })
				await wait(100)
			}
			await wait(700)
			me.page = await code.shows(WORDS.start)
			const found = await drawn()
			await shot("narrow")
			good(found, 8)
			must(found.page < 400 && found.across === 2, found)
			return found
		})
		await step("The model got both new points of the system prompt", () => {
			const [{ raw }] = w.server.of(`${BUG}letters`), points = ["- Keep the user's decisions.", "- Keep track of changes."]
			must(points.every((one) => raw.split(one).length === 2), points.map((one) => raw.split(one).length - 1))
		})
		await step("No page complained", () => must(!me.page.complaints.length, flat(me.page.complaints.join(" | ")).slice(0, 500)))
	}
} finally {
	await code.quit().catch(() => {})
	const left = code.ended.filter((what) => !/^(git|conhost)\.exe/.test(what))
	await step("Never in front, nothing left", () => must(!code.front && !left.length, [code.front, left]))
	await w.end()
}
console.log(wrong ? `${wrong} WRONG` : "All of it is well")
process.exit(wrong ? 1 : 0)
