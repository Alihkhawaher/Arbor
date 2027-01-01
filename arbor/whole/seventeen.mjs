/**
 * What 5.0.17 brought, in VS Code: node arbor/whole/seventeen.mjs <new.vsix>
 * A Claude Code and a Codex that are only in the folders of their makers' apps are found there, the newest of each, and used. They are made up: no account, no server and
 * no real program is anywhere near (see world.mjs).
 */
import { execFileSync } from "node:child_process"
import { copyFileSync, existsSync, mkdirSync, readFileSync, utimesSync, writeFileSync } from "node:fs"
import { constants, setPriority } from "node:os"
import { dirname, join, resolve } from "node:path"
import { Code, must } from "./code.mjs"
import { WORDS } from "./hand.mjs"
import { until, wait } from "./page.mjs"
import { flat, stepsIn } from "./steps.mjs"
import { OUT, World } from "./world.mjs"

const [vsix] = process.argv.slice(2)
const SHOTS = join(OUT, "pictures/seventeen")
setPriority(constants.priority.PRIORITY_BELOW_NORMAL)
mkdirSync(SHOTS, { recursive: true })
const w = await new World("seventeen", {}, { server: { key: "made-up-key-1123" } }).make({ start: false }), code = new Code(w)
const shot = (at) => code.window?.picture(join(SHOTS, `${at}.png`)).catch(() => {}), me = stepsIn({ w, code, shot })
let wrong = 0
const step = async (what, work) => {
	const [ok, note] = await Promise.resolve().then(work).then((note) => [true, note], (error) => [false, error.message])
	if (!ok) wrong++, await shot(`WRONG-${what.slice(0, 24).replace(/\W+/g, "-")}`)
	console.log(`${ok ? "ok   " : "WRONG"} ${what}${note ? `: ${typeof note === "string" ? note : JSON.stringify(note)}` : ""}`)
	return ok
}

const { APPDATA, LOCALAPPDATA } = w.env()
/** `old` has the greater name, so that only the time tells which one is the newest. `how`: what the made-up program says its models are, with the name of its folder in it. */
const PLANS = [
	{ name: "Anthropic", plan: "Claude", program: "Claude Code", exe: "claude.exe", made: "madeUpClaude", apps: join(APPDATA, "Claude/claude-code"), old: "2.1.999/f0f0", newer: "2.1.1000/0a0a", newest: "2.1.1001/0b0b",
		how: (one) => ({ version: one.split("/")[0], models: [{ value: "claude-made-up-5", displayName: `Made-up Claude ${one.split("/")[1]}`, description: "Made-up Claude 5" }] }) },
	{ name: "OpenAI", plan: "ChatGPT", program: "Codex", exe: "codex.exe", made: "madeUpCodex", apps: join(LOCALAPPDATA, "OpenAI/Codex/bin"), old: "f0f0", newer: "0a0a", newest: "0b0b",
		how: (one) => ({ models: [{ id: "gpt-made-up-6", model: "gpt-made-up-6", displayName: `Made-up GPT ${one}`, description: "", hidden: false, supportedReasoningEfforts: [], inputModalities: ["text"] }] }) },
]
/** Lays a made-up program into the app's folder, as one that was put there so many minutes ago. Beside it is what it hears. */
const lay = ({ made, plan, exe, apps, how }, one, minutes) => {
	const built = join(w.folder, "programs", plan, exe), file = join(apps, one, exe)
	if (!existsSync(built)) {
		execFileSync("bun", ["-e", `import { ${made} } from ${JSON.stringify(join(import.meta.dirname, "../../src/testing/index.ts"))}; ${made}(${JSON.stringify(dirname(built))})`], { stdio: ["ignore", "ignore", "inherit"], windowsHide: true })
		const text = readFileSync(join(dirname(built), "program.mjs"), "utf8")
		writeFileSync(join(dirname(built), "whole.mjs"), `import { dirname, join } from "node:path"\nprocess.argv.splice(2, 0, join(dirname(process.execPath), "log"))\n${text}`)
		execFileSync("bun", ["build", "--compile", join(dirname(built), "whole.mjs"), `--outfile=${built}`], { stdio: "ignore", windowsHide: true })
	}
	mkdirSync(dirname(file), { recursive: true })
	copyFileSync(built, file)
	writeFileSync(join(apps, one, "log.how"), JSON.stringify(how(one)))
	const at = Date.now() / 1000 - 60 * minutes
	utimesSync(file, at, at)
}
const heard = ({ apps }, one) => { const log = join(apps, one, "log"); return existsSync(log) ? readFileSync(log, "utf8").trim().split("\n").map((line) => JSON.parse(line)) : [] }

/** The form of a new provider, with this one chosen in it: its page, and what stands under the button. */
const LIST = '[aria-label="Providers"] [role=listitem]'
const form = async ({ name, plan }) => {
	const at = await me.opened("Arbor: Settings", (page) => page.has("textbox", "Find a setting"))
	await at.click(".settings nav .row > button", "Models")
	await until("the list of providers", async () => (await at.names(LIST)).length, 10_000)
	await at.click("button", "Add one")
	await until("the form", () => at.has("choice", /^Provider:/), 10_000)
	await at.click("choice", /^Provider:/)
	await at.click("option", new RegExp(`^${name}\\b.*subscription or a key`))
	await until("the button", () => at.has("dialog button", `Use your ${plan} subscription`), 5000)
	return { at, under: await at.run("document.querySelector('dialog[open] form p.quiet').innerText") }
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
		await step("With nothing there, both say what to install", async () => {
			const found = {}
			for (const one of PLANS) {
				const { at, under } = await form(one)
				await at.click("dialog button", `Use your ${one.plan} subscription`)
				found[one.plan] = [under, flat(await until("what is said", () => at.run("document.querySelector('dialog[open] .field-wrong')?.innerText ?? ''"), 20_000))]
				await shot(`${one.plan}-nothing`)
				must(!/^Uses/.test(under) && found[one.plan][1].includes(`${one.program} isn't on this computer`) && /Install it/.test(found[one.plan][1]), found)
				await at.click("dialog button", "Use a key instead")
				await wait(500)
				await at.click("dialog button", /^Close/)
				await until("the form is closed", async () => !(await at.has("dialog")), 5000)
			}
			return found
		})
		for (const one of PLANS) {
			const { plan, program, old, newer, newest, how } = one
			await step(`The ${program} of the ${plan === "Claude" ? "Claude" : "Codex"} app: the form says so, a press gives the models, and a message gets its answer`, async () => {
				lay(one, old, 600), lay(one, newer, 60)
				const { at, under } = await form(one)
				await shot(`${plan}-form`)
				must(under === `Uses the ${program} of the ${plan === "Claude" ? "Claude" : "Codex"} app`, under)
				await at.click("dialog button", `Use your ${plan} subscription`)
				await until("it is taken", async () => !(await at.has("dialog")), 40_000).catch(async (error) => { throw new Error(`${error.message}: ${flat(await at.run("document.querySelector('dialog').innerText"))}`) })
				const row = await until("its row with a model", async () => (await at.names(LIST)).find((name) => name.startsWith(`${plan}, with your subscription`) && /1 model/.test(name)), 10_000)
				await shot(`${plan}-models`)
				await me.begin(`Which model is it, ${plan}`, [], "It is the birch.")
				await me.page.click("choice", /^Model/)
				await me.page.click("option", new RegExp(how(newer).models[0].displayName))
				const says = async (text, turn) => {
					await me.page.fill(WORDS.message, text)
					await me.page.key("Enter")
					return until(`the answer to "${text}"`, async () => flat(await me.page.text()).split(text).slice(1).at(-1)?.match(turn)?.[0], 40_000)
				}
				const answer = await says("How high is the birch", /Turn \d+ of \d+\./)
				await shot(`${plan}-chat`)
				const first = heard(one, newer), by = (said, which) => heard(one, which).some(({ pid }) => pid === Number(/(\d+)\.$/.exec(said)[1]))
				must(by(answer, newer) && !heard(one, old).length && !first.some(({ env }) => env && Object.keys(env).some((name) => /ANTHROPIC|OPENAI|API_KEY/i.test(name))), { answer, newer: first.length, old: heard(one, old).length })
				// The app is updated while VS Code is open.
				lay(one, newest, 1)
				const again = await says("And how old is it", /Turn \d+ of \d+\./)
				must(by(again, newest) && !heard(one, old).length, { answer, again, newest: heard(one, newest).length })
				return { under, row, answer, "after an update of the app": again }
			})
		}
		await step("Only the made-up programs ran, and no Windows app of Arbor's", () => {
			const ran = [...code.programs.values()].map(({ name }) => name), plans = ran.filter((name) => /^(claude|codex)\.exe/i.test(name)).length, told = PLANS.flatMap((one) => [one.old, one.newer, one.newest].flatMap((each) => heard(one, each))).filter(({ args }) => args).length
			must(!ran.some((name) => /^arbor\.exe/i.test(name)) && told && plans <= told, { plans, told })
			return `${told} starts told by the made-up ones, ${plans} seen`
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
