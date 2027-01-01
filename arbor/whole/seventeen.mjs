/**
 * What 5.0.17 to 5.0.19 brought, in VS Code: node arbor/whole/seventeen.mjs <new.vsix> [<older.vsix>]
 * A Claude Code and a Codex that are only in the folders of their makers' apps are found there, the newest of each, and used. Who is signed in to them stands in the
 * forms and in the list, and nowhere else. With an older one (5.0.18) it is the accounts' part: a provider made there goes on, and sign-ins of Arbor's own come beside it.
 * They are made up: no account, no server and no real program is anywhere near (see world.mjs). Codex's page for a sign-in never gets to a browser: VS Code asks before it
 * opens one, and here only Cancel is pressed; behind that stands a made-up browser.
 */
import { execFileSync } from "node:child_process"
import { copyFileSync, existsSync, mkdirSync, readdirSync, readFileSync, rmSync, statSync, utimesSync, writeFileSync } from "node:fs"
import { constants, setPriority } from "node:os"
import { basename, dirname, join, resolve } from "node:path"
import { Code, must } from "./code.mjs"
import { WORDS } from "./hand.mjs"
import { until, wait } from "./page.mjs"
import { flat, stepsIn } from "./steps.mjs"
import { OUT, World } from "./world.mjs"

const [vsix, older] = process.argv.slice(2)
const SHOTS = join(OUT, "pictures/seventeen")
setPriority(constants.priority.PRIORITY_BELOW_NORMAL)
mkdirSync(SHOTS, { recursive: true })
const w = await new World("seventeen", {}, { server: { key: "made-up-key-1123" } }).make({ start: false })
const build = (from, to) => execFileSync("bun", ["build", "--compile", from, `--outfile=${to}`], { stdio: "ignore", windowsHide: true })
/** VS Code opens `auth.openai.com` without a question, so the made-up Codex has another page. What gets past the question is written down here. */
const PAGE = "https://made-up.chatgpt.com/sign-in?state=made-up-state", BROWSER = join(w.folder, "programs/browser.exe"), OPENED = join(w.folder, "programs/opened.txt")
mkdirSync(dirname(BROWSER), { recursive: true })
writeFileSync(join(dirname(BROWSER), "browser.mjs"), `require("node:fs").appendFileSync(${JSON.stringify(OPENED)}, process.argv.slice(2).join(" ") + "\\n")`)
build(join(dirname(BROWSER), "browser.mjs"), BROWSER)
const code = new Code(w, { settings: { "workbench.externalBrowser": BROWSER, "workbench.trustedDomains.promptInTrustedWorkspace": true } })
const trusted = readdirSync(code.exe).map((name) => join(code.exe, name, "resources/app/product.json")).filter((file) => existsSync(file)).flatMap((file) => JSON.parse(readFileSync(file, "utf8")).linkProtectionTrustedDomains ?? [])
must(existsSync(BROWSER) && trusted.length && !trusted.some((one) => one === "*" || /chatgpt/.test(one)), "VS Code could open a page without a question")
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
const ANNA = "anna@example.com", BEN = "ben@example.com", DORA = "dora@example.com", MAILS = [ANNA, BEN, DORA]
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
		// A sign-in that nobody ends, ends when `log.in` says who it is: so it can be done while no page looks.
		const [never, done] = made === "madeUpClaude" ? ["setInterval(() => {}, 1000);", "process.exit(0)"]
			: ["return;", 'say({ method: "account/login/completed", params: { loginId: "login1", success: true, error: null } })']
		const text = readFileSync(join(dirname(built), "program.mjs"), "utf8").replace(`if (does === "never") ${never}`, () => `if (does === "never") { const late = setInterval(() => { if (existsSync(log + ".in")) clearInterval(late), writeFileSync(own, readFileSync(log + ".in", "utf8")), ${done}; }, 100); ${made === "madeUpCodex" ? "return; " : ""}}`)
		must(text.includes("log + \".in\""), "the made-up program is another one now")
		writeFileSync(join(dirname(built), "whole.mjs"), `import { dirname, join } from "node:path"\nprocess.argv.splice(2, 0, join(dirname(process.execPath), "log"))\n${text}`)
		build(join(dirname(built), "whole.mjs"), built)
	}
	mkdirSync(dirname(file), { recursive: true })
	copyFileSync(built, file)
	signIn({ apps, how }, one, ANNA)
	const at = Date.now() / 1000 - 60 * minutes
	utimesSync(file, at, at)
}
/** From now on this one is signed in there; without one nobody is. `as`: who signs in when Arbor asks for another account; without one nobody ever does. */
const signIn = ({ apps, how }, one, email, as) => (rmSync(join(apps, one, "log.in"), { force: true }), writeFileSync(join(apps, one, "log.how"), JSON.stringify({ ...how(one, email), login: { as, page: PAGE, ...(as ? {} : { does: "never" }) } })))
const pidOf = (said) => Number(/(\d+)\.$/.exec(said)[1])
const heard = ({ apps }, one) => { const log = join(apps, one, "log"); return existsSync(log) ? readFileSync(log, "utf8").trim().split("\n").map((line) => JSON.parse(line)) : [] }

/** How often a program of this maker was asked who is signed in. */
const asks = (one) => [one.old, one.newer, one.newest].flatMap((each) => heard(one, each)).filter(({ args, line }) => args?.[1] === "status" || line?.method === "account/read").length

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
/** A maker's providers by their names; the second one has a 2. */
const named = ({ plan }, nth = 1) => new RegExp(`^${plan}, with your subscription${nth > 1 ? ` ${nth}` : "(?! \\d\\b(?! model))"}`)
const rowOf = async (at, one, nth) => (await at.run(`[...document.querySelectorAll(${JSON.stringify(LIST)})].map((row) => row.innerText)`)).map(flat).find((text) => named(one, nth).test(text)) ?? ""
const openRow = async (at, one, nth) => {
	await at.click('[aria-label="Providers"] .row > button', named(one, nth))
	await until("its own form", () => at.has("dialog form"), 10_000)
}
/** What the provider's own form and its row in the list say of this account; empty: that there is none. */
const whose = async (one, email) => {
	const at = await list(), row = () => rowOf(at, one)
	const asked = async (was) => email || (await until("nobody is told", () => asks(one) > was, 20_000), await wait(1500))
	const begun = asks(one), other = email === ANNA ? BEN : ANNA
	await openRow(at, one)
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
	must(!own.includes(other) && !all.includes(other) && (email ? own.includes(`Signed in as ${email}`) : !/@example|signed in as/i.test(own + all)), { own, line, other: all.includes(other) })
	return { own: own.slice(0, 260), line }
}

const taken = (at) => until("it is taken", async () => !(await at.has("dialog")), 40_000).catch(async (error) => { throw new Error(`${error.message}: ${flat(await at.run("document.querySelector('dialog').innerText"))}`) })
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

/** What is the same at the end of both parts. `typed`: a message that was sent. */
const unseen = async (typed) => {
	await step("No address is in a file of Arbor's but in those of a sign-in, nor in what a model got", () => {
		const own = [...PLANS.map(({ apps }) => apps), join(w.folder, "programs"), join(w.data, "accounts")], found = {}, files = (folder) => readdirSync(folder, { withFileTypes: true }).flatMap((one) => own.includes(join(folder, one.name)) ? [] : one.isDirectory() ? files(join(folder, one.name)) : one.isFile() ? [join(folder, one.name)] : [])
		const looked = [], locked = []
		const has = (file, words) => { try { const text = readFileSync(file); looked.push(file); return words.some((word) => text.includes(word) || text.includes(Buffer.from(word, "utf16le"))) } catch { locked.push(file) } }
		const data = files(w.data)
		found.data = data.filter((file) => has(file, [...MAILS, "made-up-state"]))
		must(!locked.length, { locked })
		// VS Code keeps some of its own open.
		found.others = files(w.folder).filter((file) => !data.includes(file) && has(file, MAILS))
		const got = [...w.server.requests.map(({ raw }) => raw), ...PLANS.flatMap((one) => [one.old, one.newer, one.newest].flatMap((each) => heard(one, each))).map(({ args, line, result }) => JSON.stringify({ args, line, result }))]
		found.got = got.filter((text) => MAILS.some((mail) => text.includes(mail))).map((text) => text.slice(0, 200))
		// What was typed is found both ways, so an address would be as well.
		must(data.some((file) => has(file, [typed])) && got.some((text) => text.includes(typed)), "the search itself finds nothing")
		must(!Object.values(found).flat().length, found)
		return `${data.length} files of Arbor's, ${new Set(looked).size - data.length} others of the made-up home and VS Code's own (${locked.length} locked), ${got.length} things told to models`
	})
	await step("Only the made-up programs ran, and no Windows app of Arbor's", () => {
		const ran = [...code.programs.values()].map(({ name }) => name), plans = ran.filter((name) => /^(claude|codex)\.exe/i.test(name)).length, told = PLANS.flatMap((one) => [one.old, one.newer, one.newest].flatMap((each) => heard(one, each))).filter(({ args }) => args).length
		must(!existsSync(OPENED), "a page got past the question")
		must(!ran.some((name) => /^arbor\.exe/i.test(name)) && told && plans <= told, { plans, told })
		return `${told} starts told by the made-up ones, ${plans} seen`
	})
}

const says = async (text) => {
	await me.page.fill(WORDS.message, text)
	await me.page.key("Enter")
	return until(`the answer to "${text}"`, async () => flat(await me.page.text()).split(text).slice(1).at(-1)?.match(/Turn \d+ of \d+\./)?.[0], 40_000)
}
const backTo = async (title, words) => (await code.bar(), await code.press(title, { most: 20_000 }), me.page = await code.shows(words))
/** Takes the model of this program for the chat, of the last provider that has it. */
const model = async ({ how }, which) => {
	await me.page.click("choice", /^Model/)
	const name = new RegExp(how(which).models[0].displayName)
	await until("its model", () => me.page.has("option", name), 10_000)
	await me.page.look("option", name, "(all) => all.at(-1).element.click()")
	await me.page.drawn()
}

/** Arbor's own sign-ins: the name of each folder, and who is signed in there. */
const ACCOUNTS = join(w.data, "accounts")
const signIns = () => Object.fromEntries((existsSync(ACCOUNTS) ? readdirSync(ACCOUNTS) : []).filter((name) => name !== ".gitignore").map((name) => [name, existsSync(join(ACCOUNTS, name, "signed")) ? readFileSync(join(ACCOUNTS, name, "signed"), "utf8") : ""]))
const only = (...mails) => until(`only ${mails.join(" and ") || "nobody"} in accounts/`, () => JSON.stringify(Object.values(signIns()).sort()) === JSON.stringify(mails.sort()), 15_000).catch((error) => { throw new Error(`${error.message}: ${JSON.stringify(signIns())}`) })
/** Whose sign-in the program of this answer had: an address of `signIns`, or "this computer". */
const payer = (one, said) => {
	const { env } = heard(one, one.newest).find(({ pid, env }) => env && pid === pidOf(said)), folder = env.CLAUDE_CONFIG_DIR ?? env.CODEX_HOME
	return folder ? dirname(folder) === ACCOUNTS ? signIns()[basename(folder)] : folder : "this computer"
}
const runs = (pid) => { try { return process.kill(pid, 0) } catch { return false } }
/** VS Code asks before it opens Codex's page, and gets a no. Nothing else here is ever pressed. */
const catchPage = async ({ plan }) => {
	if (plan === "Claude") return
	const box = ".monaco-dialog-box"
	await until("VS Code's question about the page", () => code.window.run(`document.querySelector("${box}")?.innerText.includes(${JSON.stringify(new URL(PAGE).host)}) ?? false`), 20_000)
	await code.window.click(`${box} .monaco-button`, /^Cancel$/)
	await until("the question is gone", () => code.window.run(`!document.querySelector("${box}")`), 5000)
}
/** At the question which account: begins a sign-in that nobody ends; its program. `cancelled` cancels it. */
const waiting = async (at, one) => {
	signIn(one, one.newest, ANNA)
	const begun = heard(one, one.newest).length
	await at.click("dialog [role=group] button", "Another account")
	await catchPage(one)
	await until("it waits", () => at.sees("Waits for your sign-in"), 10_000)
	return (await until("the sign-in's program", () => heard(one, one.newest).slice(begun).find(({ args, line }) => args?.[1] === "login" || line?.method === "account/login/start"), 10_000)).pid
}
const cancelled = async (at, one) => {
	const stay = Object.values(signIns()), pid = await waiting(at, one)
	await shot(`${one.plan}-waits`)
	must(runs(pid) && Object.keys(signIns()).length === stay.length + 1, { pid, signIns: signIns() })
	await at.click("dialog button", /^Cancel/)
	await until("the question again", () => at.has("dialog [role=group] button", "Another account"), 10_000)
	await only(...stay)
	await until("its program is gone", () => !runs(pid), 5000)
}
/** Signs in as this one, and gives the page with the list. `chat`: a chat is in front of the settings meanwhile, so VS Code has thrown the form away. `again` opens it
 * once more, up to the question: then the sign-in is begun a second time, which ends the first. */
const another = async (at, one, mail, chat, again) => {
	if (!chat) {
		signIn(one, one.newest, ANNA, mail)
		await at.click("dialog [role=group] button", "Another account")
		await catchPage(one)
		await taken(at)
		return at
	}
	let pid = await waiting(at, one)
	await backTo(...chat)
	await wait(1000)
	if (again) {
		const before = pid, folders = Object.keys(signIns()).length
		pid = await waiting(await again(), one)
		await until("the first sign-in's program is gone", () => !runs(before), 10_000)
		must(pid !== before && Object.keys(signIns()).length === folders, { before, pid, folders, signIns: signIns() })
		await backTo(...chat)
		await wait(1000)
	}
	writeFileSync(join(one.apps, one.newest, "log.in"), mail)
	await until(`${mail} is signed in`, () => Object.values(signIns()).includes(mail), 10_000)
	await until("the sign-in's program is gone", () => !runs(pid), 10_000)
	return list()
}
const rowSays = (at, one, nth, mail) => until(`${mail} in the list`, async () => { const row = await rowOf(at, one, nth); return row.includes(mail) && /1 model/.test(row) && row }, 20_000).catch(async (error) => { throw new Error(`${error.message}: ${await rowOf(at, one, nth)}`) })

async function accounts() {
	const first = ({ plan }) => `Which model is it, ${plan}`, second = ({ plan }) => `Who pays for it, ${plan}`, last = {}
	// The computer's own sign-ins, which nothing may touch.
	const theirs = [".claude/made-up.json", ".codex/made-up.json"].map((name) => join(w.home, name)), now = () => JSON.stringify(theirs.map((file) => [readdirSync(dirname(file)), readFileSync(file, "utf8"), statSync(file).mtimeMs]))
	for (const file of theirs) mkdirSync(dirname(file), { recursive: true }), writeFileSync(file, "made up\n")
	const before = now()
	const ask = async (one, title, words, text, mail) => {
		await backTo(title, words)
		const said = await says(last[title] = text), by = payer(one, said)
		must(by === mail && now() === before, { said, by, mail, touched: now() !== before })
		return by
	}
	const restart = async (version) => {
		await code.quit()
		if (version) code.install(resolve(version))
		await code.start()
	}
	if (!(await step("The version before: a press takes this computer's account, for both", async () => {
		for (const one of PLANS) {
			lay(one, one.newest, 60)
			const { at } = await form(one)
			await at.click("dialog button", `Use your ${one.plan} subscription`)
			await taken(at)
			await rowSays(at, one, 1, ANNA)
			await me.begin(first(one), [], "It is the birch.")
			await model(one, one.newest)
			must(payer(one, await says("How high is the birch")) === "this computer", "another sign-in")
		}
		await restart(vsix)
	}))) return
	for (const one of PLANS) {
		const { plan } = one, mine = first(one), bens = second(one), others = Object.values(signIns()) // Those of the other maker.
		await step(`${plan}: after the update the provider goes on with this computer's account`, async () => {
			const at = await list(), row = await rowSays(at, one, 1, ANNA)
			return [row, await ask(one, mine, "How high is the birch", "And how old is it", "this computer")]
		})
		await step(`${plan}: another account beside it${plan === "ChatGPT" ? ", begun twice and signed in while a chat is in front" : ""}; cancelled first, which leaves nothing`, async () => {
			const asked = async () => {
				const { at } = await form(one)
				await at.click("dialog button", `Use your ${plan} subscription`)
				await until("the question", () => at.has("dialog [role=group] button", ANNA), 20_000)
				return at
			}
			let at = await asked()
			await shot(`${plan}-which`)
			await cancelled(at, one)
			at = await another(at, one, BEN, plan === "ChatGPT" && [mine, last[mine]], asked)
			const count = (await at.names(LIST)).filter((name) => name.startsWith(`${plan}, with`)).length
			must(count === 2, { count })
			const rows = [await rowSays(at, one, 1, ANNA), await rowSays(at, one, 2, BEN)]
			await openRow(at, one, 2)
			await until("ben in its form", () => at.sees(`Signed in as ${BEN}`), 20_000)
			await shot(`${plan}-ben`)
			await close(at)
			await only(...others, BEN)
			return rows
		})
		await step(`${plan}: both work side by side, each with its own account`, async () => {
			await me.begin(bens, [], "It is the beech.")
			await model(one, one.newest)
			const by = payer(one, await says("How high is the beech"))
			last[bens] = "How high is the beech"
			must(by === BEN, by)
			return [by, await ask(one, mine, last[mine], "Is it still the same", "this computer")]
		})
		await step(`${plan}: another account for one that is there${plan === "Claude" ? ", signed in while a chat is in front" : ""}, in the middle of a chat, and back`, async () => {
			// The settings are a new page each time that a chat was in front of them.
			const change = async () => { const at = await list(); await openRow(at, one); await at.click("dialog button", "Use another account"); await until("the question", () => at.has("dialog [role=group] button", ANNA), 20_000); return at }
			let at = await change()
			await cancelled(at, one)
			await at.click("dialog button", "Keep it as it is")
			await until("anna is still there", () => at.sees(`Signed in as ${ANNA}`), 20_000)
			await at.click("dialog button", "Use another account")
			at = await another(at, one, DORA, plan === "Claude" && [mine, last[mine]])
			const row = await rowSays(at, one, 1, DORA)
			await only(...others, BEN, DORA)
			const by = await ask(one, mine, last[mine], "Who asks for it now", DORA)
			at = await change()
			await at.click("dialog [role=group] button", ANNA)
			await taken(at)
			await rowSays(at, one, 1, ANNA)
			await only(...others, BEN)
			return [row, by, await ask(one, mine, last[mine], "And who does now", "this computer")]
		})
	}
	await step("After a restart of VS Code ben is still signed in, in both", async () => {
		await restart()
		const found = []
		for (const one of PLANS) {
			const at = await list()
			found.push(await rowSays(at, one, 2, BEN), await ask(one, second(one), last[second(one)], "Is the beech still there", BEN))
		}
		return found
	})
	for (const one of PLANS) await step(`${one.plan}: ben's is removed, and his sign-in with it; this computer's stays`, async () => {
		const at = await list(), others = Object.keys(signIns()).length - 1
		await openRow(at, one, 2)
		await at.click("dialog button", "Remove")
		await until("the question", () => at.sees("Arbor signs out of its account"), 5000)
		await shot(`${one.plan}-remove`)
		await at.click("dialog button", "Remove")
		await only(...Array(others).fill(BEN))
		await until("its row is gone", async () => !(await rowOf(at, one, 2)), 10_000)
		const out = heard(one, one.newest).filter(({ args, line }) => args?.[1] === "logout" || line?.method === "account/logout").length
		must(out, "its program wasn't told to sign out")
		return [await rowSays(at, one, 1, ANNA), await ask(one, first(one), last[first(one)], "And at the end", "this computer")]
	})
	await unseen("Who asks for it now")
}

try {
	if (await step("A made-up home, and a model with a key", async () => {
		code.apart()
		await code.standIn()
		code.install(resolve(older ?? vsix))
		await code.start(w.project)
		await me.first()
		await me.connect()
	}) && older) await accounts()
	else if (!older) {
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
			/** By its process id. */
			const by = (said, which) => heard(one, which).some(({ pid }) => pid === pidOf(said))
			const back = (words) => backTo(title, words)
			let last
			const isUsed = await step(`The ${program} of the ${plan === "Claude" ? "Claude" : "Codex"} app: the form says so and who is signed in, a press gives the models, and a message gets its answer`, async () => {
				lay(one, old, 600), lay(one, newer, 60)
				const { at } = await form(one)
				const now = () => at.run("document.querySelector('dialog[open] form p.quiet').innerText"), under = await until("who is signed in", async () => { const said = await now(); return said.includes("@") && said }, 20_000).catch(async (error) => { throw new Error(`${error.message}: ${await now()}`) })
				await shot(`${plan}-form`)
				must(under === `${usesOf(one)}, signed in as ${ANNA}`, under)
				await at.click("dialog button", `Use your ${plan} subscription`)
				await at.click("dialog [role=group] button", ANNA)
				await taken(at)
				const row = await until("its row with a model", async () => (await at.names(LIST)).find((name) => name.startsWith(`${plan}, with your subscription`) && /1 model/.test(name)), 10_000)
				await shot(`${plan}-models`)
				await me.begin(title, [], "It is the birch.")
				await model(one, newer)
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
		await unseen("Who asks for it now")
	}
} finally {
	await code.quit().catch(() => {})
	const left = code.ended.filter((what) => !/^(git|conhost)\.exe/.test(what))
	await step("Never in front, nothing left", () => must(!code.front && !left.length, [code.front, left]))
	await w.end()
}
console.log(wrong ? `${wrong} WRONG` : "All of it is well")
process.exit(wrong ? 1 : 0)
