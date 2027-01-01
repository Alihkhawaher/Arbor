/**
 * What 5.0.17 and 5.0.18 brought, in VS Code: node arbor/whole/seventeen.mjs <new.vsix>
 * A Claude Code and a Codex that are only in the folders of their makers' apps are found there, the newest of each, and used. Who is signed in to them stands in the
 * forms and in the list, and nowhere else. They are made up: no account, no server and no real program is anywhere near (see world.mjs).
 */
import { execFileSync } from "node:child_process"
import { copyFileSync, existsSync, mkdirSync, readdirSync, readFileSync, utimesSync, writeFileSync } from "node:fs"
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
/** `old` has the greater name, so that only the time tells which one is the newest. `how`: what the made-up program says its models are, with the name of its folder in it, and who is signed in. */
const ANNA = "anna@example.com", BEN = "ben@example.com"
const PLANS = [
	{ name: "Anthropic", plan: "Claude", program: "Claude Code", exe: "claude.exe", made: "madeUpClaude", apps: join(APPDATA, "Claude/claude-code"), old: "2.1.999/f0f0", newer: "2.1.1000/0a0a", newest: "2.1.1001/0b0b",
		how: (one, email) => ({ version: one.split("/")[0], email, auth: email ? "claude.ai" : "none", models: [{ value: "claude-made-up-5", displayName: `Made-up Claude ${one.split("/")[1]}`, description: "Made-up Claude 5" }] }) },
	{ name: "OpenAI", plan: "ChatGPT", program: "Codex", exe: "codex.exe", made: "madeUpCodex", apps: join(LOCALAPPDATA, "OpenAI/Codex/bin"), old: "f0f0", newer: "0a0a", newest: "0b0b",
		how: (one, email) => ({ account: email ? { type: "chatgpt", planType: "plus", email } : null, models: [{ id: "gpt-made-up-6", model: "gpt-made-up-6", displayName: `Made-up GPT ${one}`, description: "", hidden: false, supportedReasoningEfforts: [], inputModalities: ["text"] }] }) },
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
	signIn({ apps, how }, one, ANNA)
	const at = Date.now() / 1000 - 60 * minutes
	utimesSync(file, at, at)
}
/** From now on this one is signed in there; without one nobody is. */
const signIn = ({ apps, how }, one, email) => writeFileSync(join(apps, one, "log.how"), JSON.stringify(how(one, email)))
const pidOf = (said) => Number(/(\d+)\.$/.exec(said)[1])
const heard = ({ apps }, one) => { const log = join(apps, one, "log"); return existsSync(log) ? readFileSync(log, "utf8").trim().split("\n").map((line) => JSON.parse(line)) : [] }

/** How often a program of this maker was asked who is signed in. */
const asks = (one) => [one.old, one.newer, one.newest].flatMap((each) => heard(one, each)).filter(({ args, line }) => args?.[0] === "auth" || line?.method === "account/read").length

const LIST = '[aria-label="Providers"] [role=listitem]'
const list = async () => {
	const at = await me.opened("Arbor: Settings", (page) => page.has("textbox", "Find a setting"))
	await at.click(".settings nav .row > button", "Models")
	await until("the list of providers", async () => (await at.names(LIST)).length, 10_000)
	return at
}
const usesOf = ({ plan, program }) => `Uses the ${program} of the ${plan === "Claude" ? "Claude" : "Codex"} app`
const close = async (at) => {
	await at.click("dialog button", /^Close/)
	await until("the form is closed", async () => !(await at.has("dialog")), 5000)
}
/** What the provider's own form and its row in the list say of this account; empty: that there is none. */
const whose = async (one, email) => {
	const at = await list(), row = async () => flat(await at.run(`[...document.querySelectorAll(${JSON.stringify(LIST)})].map((row) => row.innerText).find((text) => text.startsWith("${one.plan}, with"))`))
	const asked = async (was) => email || (await until("nobody is told", () => asks(one) > was, 20_000), await wait(1500))
	const begun = asks(one), other = email === ANNA ? BEN : ANNA
	await at.click('[aria-label="Providers"] .row > button', new RegExp(`^${one.plan}, with your subscription`))
	await until("its own form", () => at.has("dialog form"), 10_000)
	const words = async () => flat(await at.run("document.querySelector('dialog form').innerText"))
	await asked(begun)
	const own = await until(`${email} in its own form`, async () => { const now = await words(); return now.includes(email) && now }, 20_000).catch(async (error) => { throw new Error(`${error.message}: ${await words()}`) })
	await shot(`${one.plan}-own-${email.split("@")[0] || "nobody"}`)
	const after = asks(one)
	await close(at)
	await asked(after)
	const line = await until(`${email} in the list`, async () => { const now = await row(); return now.includes(email) && now }, 20_000).catch(async (error) => { throw new Error(`${error.message}: ${await row()}`) })
	await shot(`${one.plan}-list-${email.split("@")[0] || "nobody"}`)
	const all = await at.run("document.documentElement.outerHTML")
	must(!own.includes(other) && !all.includes(other) && (email ? own.includes(`${usesOf(one)}, signed in as ${email}. Another account? `) : !/@example|signed in|Another account/.test(own + all)), { own, line, other: all.includes(other) })
	return { own: own.slice(0, 260), line }
}

/** The form of a new provider, with this one chosen in it: its page, and what stands under the button. */
const form = async ({ name, plan }) => {
	const at = await list()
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
				await close(at)
			}
			return found
		})
		for (const one of PLANS) {
			const { plan, program, old, newer, newest, how } = one, title = `Which model is it, ${plan}`
			const says = async (text) => {
				await me.page.fill(WORDS.message, text)
				await me.page.key("Enter")
				return until(`the answer to "${text}"`, async () => flat(await me.page.text()).split(text).slice(1).at(-1)?.match(/Turn \d+ of \d+\./)?.[0], 40_000)
			}
			/** By its process id. */
			const by = (said, which) => heard(one, which).some(({ pid }) => pid === pidOf(said))
			const back = async (words) => (await code.bar(), await code.press(title, { most: 20_000 }), me.page = await code.shows(words))
			let last
			const isUsed = await step(`The ${program} of the ${plan === "Claude" ? "Claude" : "Codex"} app: the form says so and who is signed in, a press gives the models, and a message gets its answer`, async () => {
				lay(one, old, 600), lay(one, newer, 60)
				const { at } = await form(one)
				const now = () => at.run("document.querySelector('dialog[open] form p.quiet').innerText"), under = await until("who is signed in", async () => { const said = await now(); return said.includes("@") && said }, 20_000).catch(async (error) => { throw new Error(`${error.message}: ${await now()}`) })
				await shot(`${plan}-form`)
				must(under.startsWith(`${usesOf(one)}, signed in as ${ANNA}. Another account? `) && under.endsWith(", then open this again."), under)
				await at.click("dialog button", `Use your ${plan} subscription`)
				await until("it is taken", async () => !(await at.has("dialog")), 40_000).catch(async (error) => { throw new Error(`${error.message}: ${flat(await at.run("document.querySelector('dialog').innerText"))}`) })
				const row = await until("its row with a model", async () => (await at.names(LIST)).find((name) => name.startsWith(`${plan}, with your subscription`) && /1 model/.test(name)), 10_000)
				await shot(`${plan}-models`)
				await me.begin(title, [], "It is the birch.")
				await me.page.click("choice", /^Model/)
				await me.page.click("option", new RegExp(how(newer).models[0].displayName))
				const answer = await says("How high is the birch")
				await shot(`${plan}-chat`)
				const first = heard(one, newer)
				must(by(answer, newer) && !heard(one, old).length && !first.some(({ env }) => env && Object.keys(env).some((name) => /ANTHROPIC|OPENAI|API_KEY/i.test(name))), { answer, newer: first.length, old: heard(one, old).length })
				// The app is updated while VS Code is open.
				lay(one, newest, 1)
				const again = last = await says("And how old is it")
				must(by(again, newest) && !heard(one, old).length, { answer, again, newest: heard(one, newest).length })
				return { under, row, answer, "after an update of the app": again }
			})
			if (!isUsed) continue
			await step(`${plan}: its own form and the list say who is signed in, and the chat goes on with the same program`, async () => {
				const found = await whose(one, ANNA)
				await back("And how old is it")
				const same = await says("Is it still the same")
				must(pidOf(same) === pidOf(last), { last, same })
				return { ...found, last, same }
			})
			await step(`${plan}: another account stands there on opening again, and the chat's next message goes to a new program`, async () => {
				signIn(one, newest, BEN)
				const found = await whose(one, BEN)
				await back("Is it still the same")
				const other = await says("Who asks for it now")
				await shot(`${plan}-chat-ben`)
				must(pidOf(other) !== pidOf(last) && by(other, newest), { last, other })
				return { ...found, last, other }
			})
			await step(`${plan}: with nobody signed in no account stands anywhere, and the form is as before`, async () => {
				signIn(one, newest, "")
				const found = await whose(one, ""), begun = asks(one), { at, under } = await form(one)
				await until("nobody is told", () => asks(one) > begun, 20_000)
				await wait(1500)
				const now = await at.run("document.querySelector('dialog[open] form p.quiet').innerText")
				await shot(`${plan}-form-nobody`)
				must([under, now].every((said) => said === usesOf(one)), { under, now })
				await close(at)
				return { ...found, now }
			})
		}
		await step("Neither address is in a file of Arbor's, nor in what a model got", () => {
			const own = [...PLANS.map(({ apps }) => apps), join(w.folder, "programs")], found = {}, files = (folder) => readdirSync(folder, { withFileTypes: true }).flatMap((one) => own.includes(join(folder, one.name)) ? [] : one.isDirectory() ? files(join(folder, one.name)) : one.isFile() ? [join(folder, one.name)] : [])
			const looked = [], locked = []
			const has = (file, words) => { try { const text = readFileSync(file); looked.push(file); return words.some((word) => text.includes(word) || text.includes(Buffer.from(word, "utf16le"))) } catch { locked.push(file) } }
			const data = files(w.data)
			found.data = data.filter((file) => has(file, [ANNA, BEN]))
			must(!locked.length, { locked })
			// VS Code keeps some of its own open.
			found.others = files(w.folder).filter((file) => !data.includes(file) && has(file, [ANNA, BEN]))
			const got = [...w.server.requests.map(({ raw }) => raw), ...PLANS.flatMap((one) => [one.old, one.newer, one.newest].flatMap((each) => heard(one, each))).map(({ args, line, result }) => JSON.stringify({ args, line, result }))]
			found.got = got.filter((text) => [ANNA, BEN].some((mail) => text.includes(mail))).map((text) => text.slice(0, 200))
			// What was typed is found both ways, so an address would be as well.
			must(data.some((file) => has(file, ["Who asks for it now"])) && got.some((text) => text.includes("Who asks for it now")), "the search itself finds nothing")
			must(!Object.values(found).flat().length, found)
			return `${data.length} files of Arbor's, ${new Set(looked).size - data.length} others of the made-up home and VS Code's own (${locked.length} locked), ${got.length} things told to models`
		})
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
