/**
 * What 5.0.16 brought, in VS Code on a computer without Arbor's Windows app: node arbor/whole/sixteen.mjs <new.vsix>
 * The vault says why it has no Sync, the browser goes by its short list, and Technlov stands at the foot of What's new. With both programs: both.mjs.
 * A look at example.com is all that leaves this computer. The ads that it asks for have names that nobody has.
 */
import { mkdirSync } from "node:fs"
import { constants, setPriority } from "node:os"
import { join, resolve } from "node:path"
import { Code, must } from "./code.mjs"
import { until } from "./page.mjs"
import { stepsIn } from "./steps.mjs"
import { OUT, World } from "./world.mjs"

const [vsix] = process.argv.slice(2)
const SHOTS = join(OUT, "pictures/sixteen")
setPriority(constants.priority.PRIORITY_BELOW_NORMAL)
mkdirSync(SHOTS, { recursive: true })
const w = await new World("sixteen", {}, { server: { key: "made-up-key-1123" } }).make({ start: false }), code = new Code(w)
const shot = (at) => code.window?.picture(join(SHOTS, `${at}.png`)).catch(() => {}), me = stepsIn({ w, code, shot })
let wrong = 0
const step = async (what, work) => {
	const [ok, note] = await Promise.resolve().then(work).then((note) => [true, note], (error) => [false, error.message])
	if (!ok) wrong++, await shot(`WRONG-${what.slice(0, 24).replace(/\W+/g, "-")}`)
	console.log(`${ok ? "ok   " : "WRONG"} ${what}${note ? `: ${typeof note === "string" ? note : JSON.stringify(note)}` : ""}`)
	return ok
}

try {
	if (await step("A made-up home, and a model with a key", async () => {
		code.apart()
		await code.standIn()
		code.install(resolve(vsix))
		await code.start(w.project)
		await me.first()
		await me.connect()
	})) {
		await step("The vault: no Sync, but what it would need", async () => {
			await me.keep("Sign-in", { Name: "Hat shop", Site: "https://hats.example", User: "nora", Password: "made-up-hats-1" })
			const at = await me.vault(), says = await until("the line", () => at.run(`[...document.querySelectorAll("p.quiet")].map((one) => one.innerText).find((one) => /Windows app/.test(one))`), 10_000)
			await shot("vault")
			must(!(await at.has("button", /^Sync/)) && /Windows app/.test(says) && /isn't installed|install it/.test(says), says)
			return says
		})
		const ads = ["https://made-up-hats.doubleclick.net/one.gif", "https://made-up-hats.criteo.net/one.js"], other = "https://example.com/made-up-felt.gif"
		await step("The browser: the short list holds back an ad, and nothing else", async () => {
			await me.bypass()
			const left = await me.asks("Look at the example", [...ads, other])
			const at = await me.shield()
			await shot("shield")
			must(ads.every((url) => left[url] === "held back") && left[other] === "went", left)
			must(/doubleclick\.net/.test(at.says) && /criteo\.net/.test(at.says) && /: 2$/.test(at.name), at)
			return at.says
		})
		await step("An own rule counts as well, and a site that is let in keeps its ads", async () => {
			await me.rule("||example.com/made-up-felt.gif")
			const ruled = await me.asks("Look at it with my rule", [other])
			await me.letIn(true)
			// The ad's own host is never asked: a rule that is let in with the rest shows the same.
			const inside = await me.asks("Look at it with its ads", [other])
			await me.letIn(false)
			const again = await me.asks("Look at it once more", [other])
			must([ruled, inside, again].map((one) => one[other]).join() === "held back,went,held back", { ruled, inside, again })
		})
		await step("What's new: at its foot Technlov with its site and its mail", async () => {
			const at = await me.opened("Arbor: What's New", (page) => page.has("heading", "What's new")), foot = await until("the foot", () => at.run(`(() => {
				const one = document.querySelector("section.maker"); one?.scrollIntoView()
				return one && { last: !one.nextElementSibling, says: one.innerText.replace(/\\s+/g, " "), links: [...one.querySelectorAll("a")].map((link) => link.getAttribute("href")) } })()`), 10_000)
			await shot("foot")
			// Nobody presses on them: they would open in the browser and the mail program of whoever works here.
			must(foot.last && /Technlov/.test(foot.says) && foot.links.join() === "https://technlov.com,mailto:info@technlov.com", foot)
			return foot.says
		})
		await step("No Windows app ran, and none was seen to be looked for in the registry", () => {
			const ran = [...code.programs.values()].map(({ name }) => name).filter((name) => /^(arbor|reg)\.exe/i.test(name))
			must(!ran.length && code.programs.size > 3, ran)
		})
	}
} finally {
	await code.quit().catch(() => {})
	const left = code.ended.filter((what) => !/^(git|conhost)\.exe/.test(what))
	await step("Never in front, nothing left", () => must(!code.front && !left.length, [code.front, left]))
	await w.end()
}
console.log(wrong ? `${wrong} WRONG` : "All of it is well")
process.exit(wrong ? 1 : 0)
