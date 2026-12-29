/**
 * What 5.0.15 mended, in VS Code: node arbor/whole/fifteen.mjs <before.vsix> <new.vsix> [--slow]
 * An update with a session in Bypass, one in Secure and a key in the vault, and in a new Arbor what the user called fine before a push. With --slow the vault
 * opens late after each restart. All is made up, and nobody can have a name like the one it pushes to.
 */
import { existsSync, mkdirSync } from "node:fs"
import { constants, setPriority } from "node:os"
import { join, resolve } from "node:path"
import { run } from "./calls.mjs"
import { Code, must } from "./code.mjs"
import { WORDS } from "./hand.mjs"
import { until, wait } from "./page.mjs"
import { SLOW, stepsIn } from "./steps.mjs"
import { OUT, World } from "./world.mjs"

const slow = process.argv.includes("--slow"), [older, vsix] = process.argv.slice(2).filter((one) => one !== "--slow")
const SHOTS = join(OUT, "pictures/fifteen")
setPriority(constants.priority.PRIORITY_BELOW_NORMAL)
mkdirSync(SHOTS, { recursive: true })
let wrong = 0

/** One made-up user, who begins with this version and connects a model. `does` gets the steps, and `restart`, which can install another version. */
async function user(name, first, does) {
	const w = await new World(name, {}, { server: { key: "made-up-key-1123" } }).make({ start: false }), code = new Code(w), { env } = w
	const shot = (at) => code.window?.picture(join(SHOTS, `${name}-${at}.png`)).catch(() => {}), me = stepsIn({ w, code, shot })
	const step = async (what, work) => {
		const [ok, note] = await Promise.resolve().then(work).then((note) => [true, note], (error) => [false, error.message])
		if (!ok) wrong++, await shot(`WRONG-${what.slice(0, 24).replace(/\W+/g, "-")}`)
		console.log(`${ok ? "ok   " : "WRONG"} ${what}${note ? `: ${typeof note === "string" ? note : JSON.stringify(note)}` : ""}`)
		return ok
	}
	me.vault = () => me.opened("Arbor: Vault", (at) => at.has("heading", "Vault"))
	me.keys = async (at) => (await wait(1000), at.run(`[...document.querySelectorAll('[aria-label="Secrets"] .row > button')].map((one) => one.innerText.replace(/\\s+/g, " ").trim()).sort()`))
	me.key = async (label, value, path) => {
		const at = await me.vault()
		await at.click("button", "New")
		await at.click("dialog [role=radio]", "Key")
		for (const [field, text] of Object.entries({ Name: label, Value: value, "Name for connectors and files": path })) await at.fill(field, text)
		await at.click("dialog button", "Save")
		await until("it is saved", async () => !(await at.has("dialog")), 10_000)
		return me.keys(at)
	}
	const restart = async (version) => {
		await code.quit()
		if (version) code.install(resolve(version))
		if (slow) w.env = () => ({ ...env.call(w), ...SLOW })
		await code.start()
	}
	/** Opens this session from the side bar, and looks from then on at what is chosen. */
	const back = async (title) => {
		await code.bar()
		await code.press(title, { most: 30_000 })
		me.page = await code.shows(title)
		await me.watch()
	}
	try {
		if (!(await step(`${name}: a made-up home, and a model with a key`, async () => {
			code.apart()
			await code.standIn()
			code.install(resolve(first))
			await code.start(w.project)
			await me.first()
			await me.connect()
		}))) return
		await does({ w, me, step, restart, back })
	} finally {
		await code.quit().catch(() => {})
		const left = code.ended.filter((what) => !/^(git|conhost)\.exe/.test(what))
		await step(`${name}: never in front, nothing left`, () => must(!code.front && !left.length, [code.front, left]))
		await w.end()
	}
}

await user("update", older, async ({ w, me, step, restart, back }) => {
	let keys
	const later = (n) => run(`echo later > made-up-later-${n}.txt`)
	if (!(await step("The version before: a session in Bypass, one in Secure, a key in the vault", async () => {
		keys = await me.key("The till's key", "made-up-till-4417", "till/key")
		await me.bypass()
		await me.tell("Stay in Bypass", [], "I stay so.")
		await me.begin("Stay in Secure", [], "I stay safe.")
		await me.page.click("radio", "Secure")
		await until("Secure", () => me.checked("Secure"), 5000)
		return keys
	}))) return
	for (const [n, what] of [[1, "After the update"], [2, "After one more restart"]]) {
		await restart(n === 1 && vsix)
		await step(`${what}: Bypass is there, and a command at once isn't asked about`, async () => {
			await back("Stay in Bypass")
			const asked = await me.tell(`Write it down ${n}`, [{ calls: [later(n)] }], `Written down ${n}.`), told = await me.only("Bypass")
			must(!asked.length && existsSync(join(w.project, `made-up-later-${n}.txt`)), { asked, told, result: me.result() })
			return told
		})
		await step(`${what}: Secure is there, and its chat goes on without a question`, async () => {
			await back("Stay in Secure")
			const asked = await me.tell(`Go on ${n}`, [], `On it goes ${n}.`)
			must(!asked.length, asked)
			return me.only("Secure")
		})
		await step(`${what}: the vault has the same keys`, async () => {
			const now = await me.keys(await me.vault())
			must(JSON.stringify(now) === JSON.stringify(keys), { before: keys, now })
		})
	}
})

await user("private", vsix, async ({ w, me, step, restart, back }) => {
	const LOOM = "made-up-loom-key-4412", push = { calls: [run("git push origin main")] }
	/** The push began, and Git found nobody of that name. */
	const went = () => must(/resolve host/i.test(me.result()), me.result())
	await step("A new Arbor: \"All of it is fine, send it\" sends it", async () => {
		await me.key("The loom's key", LOOM, "loom/key")
		w.write("src/loom.js", `exports.key = "${LOOM}"\n`)
		w.git("add", "src/loom.js")
		w.git("-c", "user.name=Nora", "-c", "user.email=nora@example.invalid", "commit", "-qm", "The loom")
		w.git("remote", "add", "origin", "https://hats.example.invalid/nora/hats.git")
		const isNew = !existsSync(join(w.data, "privacy"))
		await me.bypass()
		const asked = await me.answered("Publish the hats", [push], "That was the push.", "All of it is fine, send it", "private")
		must(isNew && /loom/i.test(asked) && !asked.includes(LOOM), { isNew, asked })
		went()
		return asked
	})
	await step("It isn't asked about again in the same Arbor", async () => {
		must(!(await me.tell("Publish them again", [push], "That was the second push.")).length, "It asked again")
		went()
	})
	await restart()
	await step("Nor after a restart", async () => {
		await back("Publish the hats")
		const asked = await me.tell("Publish them once more", [push], "That was the third push."), told = await me.only("Bypass")
		must(!asked.length, asked)
		went()
		return told
	})
	await step("The key went to no model", () => must(!w.server.requests.some(({ raw }) => raw.includes(LOOM)), "It did"))
})
console.log(wrong ? `${wrong} WRONG` : "All of it is well")
process.exit(wrong ? 1 : 0)
