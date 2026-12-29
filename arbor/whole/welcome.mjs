/**
 * Arbor's walkthrough at a new user's first start, in VS Code: it comes once, but never over a page of Arbor that is open already, and then not later either.
 *   node arbor/whole/welcome.mjs <arbor.vsix> [tries, else 3]
 * In each try a new user chooses "Arbor: New Session" the moment VS Code's window is there, before Arbor has started. Then one opens nothing.
 */
import { mkdirSync } from "node:fs"
import { constants, setPriority } from "node:os"
import { join, resolve } from "node:path"
import { Code, must } from "./code.mjs"
import { until, wait } from "./page.mjs"
import { OUT, World } from "./world.mjs"

const [vsix, tries = "3"] = process.argv.slice(2)
const SHOTS = join(OUT, "pictures/welcome")
setPriority(constants.priority.PRIORITY_BELOW_NORMAL)
mkdirSync(SHOTS, { recursive: true })

/** One new user, from an empty home. `does` is given VS Code just started, and after it closed and started again `later` is. */
async function user(name, does, later, tries = 3) {
	const w = await new World("welcome", {}, {}).make({ start: false }), code = new Code(w)
	/** The tabs, the one in front marked, and whether the walkthrough is among them. */
	const seen = async () => {
		const tabs = await code.window.run(`[...document.querySelectorAll(".tabs-container [role=tab]")].map((tab) => (tab.ariaSelected === "true" ? "> " : "") + tab.ariaLabel)`)
		const words = await code.window.run("document.body.innerText")
		return { tabs, walkthrough: /Try Arbor's example/.test(words) || tabs.some((tab) => /walkthrough|get started|^(> )?welcome/i.test(tab)) }
	}
	const shot = (at) => code.window.picture(join(SHOTS, `${name}-${at}.png`))
	let ok = true, told, late = false
	try {
		code.apart()
		await code.standIn()
		code.install(resolve(vsix))
		await code.start()
		const first = await does(code, seen)
		await shot("first")
		await code.quit()
		await code.start()
		const again = await later(code, seen)
		await shot("again")
		told = JSON.stringify({ first, again })
	} catch (error) {
		[ok, told] = [false, error.message]
		// Nothing was open yet, so the walkthrough may come: it closes the list of commands, where the user was still typing. That says nothing about a page that is open.
		late = /the command "/.test(told) && await seen().then(({ tabs, walkthrough }) => walkthrough && tabs.length === 1, () => false)
		await shot("wrong").catch(() => {})
	}
	await code.quit().catch(() => {})
	await w.server?.close?.().catch(() => {})
	if (code.front) [ok, told] = [false, `${told}; a window came in front`]
	if (late && !code.front && tries > 1) return console.log(`again ${name}: the walkthrough came before the command was chosen`), user(name, does, later, tries - 1)
	console.log(`${ok ? "ok   " : "WRONG"} ${name}: ${told}`)
	return ok
}
const none = async (code, seen) => {
	await code.bar()
	await wait(10_000)
	const now = await seen()
	must(!now.walkthrough, { "after a restart": now })
	return now.tabs
}

let wrong = 0
for (let n = 1; n <= Number(tries); n++) {
	wrong += !(await user(`early-${n}`, async (code, seen) => {
		await code.command("Arbor: New Session")
		await until("a page of Arbor", async () => (await seen()).tabs.some((tab) => /arbor|new session/i.test(tab)), 30_000)
		await wait(12_000)
		const now = await seen()
		must(!now.walkthrough, now)
		must((await (await code.shows("Connect your model")).text()).includes("Connect your model"), now)
		return now.tabs
	}, none))
}
wrong += !(await user("nothing", async (code, seen) => {
	await until("the walkthrough", async () => (await seen()).walkthrough, 30_000)
	const now = await seen()
	await wait(3000)
	await code.command("View: Close All Editors")
	return now.tabs
}, none))
process.exit(wrong ? 1 : 0)
