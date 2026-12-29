/**
 * An Arbor that was just installed, in a real VS Code, as a new user has it on a fresh Windows, with Git when that is on the PATH. In Windows' sandbox:
 *   node.exe whole\sandbox.mjs --out <folder> [--code <VS Code's folder>]
 * A Windows VM that is made for this and thrown away does as well: with --throwaway-vm, and an empty file C:\arbor-test-vm.txt that somebody put there.
 * On a computer that somebody uses it takes a made-up home, a desktop that nobody sees, and hides Git from the first start: node arbor/whole/sandbox.mjs --vsix <arbor.vsix> [--out <folder>]
 * With --slow PowerShell needs about 8 seconds to start from the first restart on, for this VS Code only: so late the vault opens on a slow computer.
 * What the sandbox needs: node arbor/whole/sandbox.mjs --pack <folder>
 * The model server is a made-up one on 127.0.0.1. A line for each check stands in result.txt, "ok" or "WRONG", the pictures beside it, and "DONE" at its end.
 */
import { execFileSync } from "node:child_process"
import { appendFileSync, copyFileSync, existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs"
import { constants, setPriority, userInfo } from "node:os"
import { delimiter, join, resolve } from "node:path"
import { parseArgs } from "node:util"
import { call, run } from "./calls.mjs"
import { Code, must } from "./code.mjs"
import { WORDS } from "./hand.mjs"
import { until, wait } from "./page.mjs"
import { startServer } from "./server.mjs"
import { flat, stepsIn } from "./steps.mjs"
import { nobodysHome, OUT, VM_SIGN, World } from "./world.mjs"

const { values: given } = parseArgs({ options: { out: { type: "string" }, code: { type: "string" }, vsix: { type: "string" }, pack: { type: "string" }, "throwaway-vm": { type: "boolean" }, slow: { type: "boolean" } } })
/** After so long it ends, whatever it is at. A Windows that is minutes old is slow. */
const MOST = given.vsix ? 290_000 : 420_000
const here = import.meta.dirname

if (given.pack) {
	const to = join(resolve(given.pack), "whole")
	mkdirSync(to, { recursive: true })
	copyFileSync(process.execPath, join(to, "../node.exe"))
	for (const file of ["sandbox.mjs", "steps.mjs", "times.mjs", "code.mjs", "page.mjs", "hand.mjs", "world.mjs", "server.mjs", "calls.mjs", "desktop.ps1"]) copyFileSync(join(here, file), join(to, file))
	console.log(`Packed into ${resolve(given.pack)}`)
	process.exit(0)
}

/** In the sandbox, or in a VM that is thrown away, the home and VS Code's profile are the real ones, as nobody else has them. */
const inSandbox = !given.vsix
if (inSandbox && !nobodysHome(userInfo().username, given["throwaway-vm"], existsSync(VM_SIGN))) {
	console.error(`Without --vsix it works in the home of whoever is signed in, so only in Windows' sandbox, or in a VM that is thrown away: that takes both --throwaway-vm and the file ${VM_SIGN}.`)
	process.exit(2)
}
if (inSandbox && !given.out) {
	console.error("--out <folder> is missing: where the result goes. Nothing is written beside the script.")
	process.exit(2)
}
if (!inSandbox) setPriority(constants.priority.PRIORITY_BELOW_NORMAL)
const out = resolve(given.out ?? join(OUT, "sandbox"))
const report = join(out, "result.txt")
mkdirSync(out, { recursive: true })
for (const file of readdirSync(out)) if (/^(result\.txt|made-up-chat\.md|\d\d-.*\.png)$/.test(file)) rmSync(join(out, file))
writeFileSync(report, "")

const w = new World("sandbox", {})
if (inSandbox) Object.assign(w, { home: userInfo().homedir, data: join(userInfo().homedir, ".arbor") })
else {
	rmSync(w.folder, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 })
	for (const folder of ["AppData/Roaming", "AppData/Local/Temp"]) mkdirSync(join(w.home, folder), { recursive: true })
}
const whole = (process.env.PATH ?? "").split(delimiter).filter(Boolean)
const without = whole.filter((folder) => !existsSync(join(folder, "git.exe")))
const hasGit = without.length < whole.length
/** Out of the sandbox the first start is without Git, and the second with it, so that both are seen. */
let path = inSandbox ? whole : without
/** .NET cleans its memory at each call into it, a switch of its own for finding faults. Nothing of the computer is changed. */
let slow = {}
const { env } = w
w.env = () => {
	const all = inSandbox ? Object.fromEntries(Object.entries(process.env).filter(([name]) => !/^(ARBOR|VSCODE|ELECTRON)_?/i.test(name))) : env.call(w)
	return { ...Object.fromEntries(Object.entries(all).filter(([name]) => name.toLowerCase() !== "path")), Path: path.join(delimiter), ...slow }
}

const places = [given.code, "C:/Program Files/Microsoft VS Code", join(process.env.LOCALAPPDATA ?? "", "Programs/Microsoft VS Code")].filter(Boolean)
const exe = places.find((folder) => existsSync(join(folder, "Code.exe")))
const begun = Date.now()
const count = { ok: 0, wrong: 0, pictures: 0 }
let code, at = "the start"
const line = (ok, what, more = "") => {
	count[ok ? "ok" : "wrong"]++
	const text = `${ok ? "ok   " : "WRONG"} ${what}${more ? `: ${flat(typeof more === "string" ? more : JSON.stringify(more)).slice(0, 700)}` : ""}`
	appendFileSync(report, `${text}\r\n`)
	console.log(text)
}
let over = false
const end = () => {
	if (over) return
	over = true
	const last = `DONE ${count.ok} ok, ${count.wrong} WRONG, ${count.pictures} pictures, ${Math.round((Date.now() - begun) / 1000)} s`
	appendFileSync(report, `${last}\r\n`)
	console.log(last)
	// With the desktop's script all that it began ends, too.
	code?.child?.kill()
	process.exit(count.wrong ? 1 : 0)
}
const broken = (error) => (line(false, at, `it broke off: ${error?.message ?? error}`), end())
process.on("uncaughtException", broken).on("unhandledRejection", broken)
setTimeout(() => (line(false, at, `it hung: ended after ${MOST / 1000} s, and what comes after it wasn't tried`), end()), MOST)

const shot = async (name) => {
	const file = `${String(count.pictures + 1).padStart(2, "0")}-${name}.png`
	await code.window?.picture(join(out, file)).then(() => count.pictures++, (error) => console.log(error.message))
}
const step = async (name, work, most = 80_000) => {
	at = name
	const [ok, note] = await Promise.race([
		Promise.resolve().then(work).then((note) => [true, note], (error) => [false, error.message]), wait(most).then(() => [false, `nothing came of it in ${most / 1000} s`]),
	])
	line(ok, name, note)
	if (!ok && code?.window && code.child?.exitCode === null) {
		await Promise.race([shot(`WRONG-${name.slice(0, 24).replace(/\W+/g, "-")}`), wait(5000)])
		w.server?.release()
		await Promise.race([code.command("View: Close All Editors").catch(() => {}), wait(10_000)])
	}
	return ok
}
const needs = async (name, work, most) => { if (!(await step(name, work, most))) throw new Error("without this the rest can't be tried") }

try {
	await needs("VS Code is there", () => (must(exe, `in none of ${places.join(", ")}`), JSON.parse(readFileSync([join(exe, "resources/app/package.json"), ...readdirSync(exe).map((one) => join(exe, one, "resources/app/package.json"))].find((file) => existsSync(file)), "utf8")).version))
	code = new Code(w, { exe, usual: inSandbox })
	w.server = await startServer({ key: "made-up-key-1123", levels: ["low", "medium", "high"] })
	let version
	if (inSandbox) {
		await needs("Arbor is installed", () => {
			must(!/Code\.exe/i.test(execFileSync("tasklist.exe", ["/fi", "imagename eq Code.exe"], { encoding: "utf8", timeout: 20_000, windowsHide: true })), "VS Code is open: close it first")
			version = /arbor\.arbor@([\d.]+)/i.exec(code.ask("--list-extensions", "--show-versions"))?.[1]
			must(version, "VS Code has no extension arbor.arbor")
			// Another program may have made it: the first page tells whether it counts.
			return `${version}${existsSync(w.data) ? `; there is a ${w.data} already` : ""}`
		})
	} else {
		await needs("All of it is in a made-up home", async () => (code.apart(), await code.standIn()))
		await needs("Arbor is installed", () => (version = code.install(given.vsix).split("@")[1]))
	}
	const me = stepsIn({ w, code, shot })

	await needs(`First start, ${inSandbox && hasGit ? "with" : "without"} Git: the page to connect a model`, async () => {
		await code.start()
		await code.bar()
		return me.first()
	})
	// Models that come late are a fault for a new user, but no reason to leave out the rest.
	const late = (seconds, times) => {
		line(seconds !== null && seconds <= 10, "The models are there within 10 s of the key", seconds === null ? "they never came" : `after ${seconds} s`)
		for (const text of times) (appendFileSync(report, `      ${flat(text)}\r\n`), console.log(`      ${flat(text)}`))
	}
	await needs("The server by its address and key, and the first message with its answer", () => me.connect(inSandbox ? 60_000 : 20_000, late), inSandbox ? 140_000 : 80_000)
	/** Of the session that is open, whatever else is in the folder for new ones. */
	const ownFolder = async (git) => {
		const folder = me.folder(), text = flat(await me.page.text()), told = await code.told(), says = /There is no git repository here, so a restore brings back only files/.test(text)
		must(folder.toLowerCase().startsWith(join(w.home, "Arbor").toLowerCase()) && existsSync(folder), folder)
		must(existsSync(join(folder, ".git")) === git && says === !git && !/error|ENOENT|failed/i.test(`${text} ${told}`), `${folder}: ${text.slice(-400)} | ${told}`)
		return folder.slice(w.home.length)
	}
	const early = inSandbox && hasGit
	await step(`The new session has a folder of its own${early ? ", with Git in it" : "; that there is no Git is said in plain words"}`, () => ownFolder(early))
	await step("The agent writes a file, and it goes back: only the chat, chat and files, Undo", me.rewind)
	await step("/help and /models", me.slash)
	await step("/advisor: the agent asks the model that was chosen, which gets the question alone", me.adviser)
	await step("Send now takes in what waits", me.sendNow)
	await step("A picture in the message box goes to the model", async () => (await me.paste(), await shot("pasted"), me.sendPicture()))
	/** The session in Bypass, open. After a WRONG step its tab is closed, and it may still wait for an answer. */
	const list = "Write an old list"
	const again = async () => {
		if (await me.page.text().then((text) => text.includes(list), () => false)) return
		await code.press(list, { most: 20_000 })
		me.page = await code.shows(list)
		// The question is drawn a moment after the chat. A message that is sent before would be its answer.
		if (!(await until("a question", () => me.page.has(".ask button", /^Reject/), 3000).catch(() => false))) return
		await me.page.click(".ask button", /^Reject/)
		await wait(500)
		await until("the end of the turn", async () => !(await me.page.has("button", WORDS.stop)), 20_000)
	}
	await step("Bypass: a delete goes into the recycle bin without a question", async () => {
		await me.bypass()
		const asked = await me.tell(list, [{ calls: [call("write_file", { file_path: "made-up-old.txt", content: "old\n" })] }, { calls: [call("delete_file", { file_path: "made-up-old.txt" })] }], "The old list is gone.")
		w.project = me.folder()
		const [there, binned] = [existsSync(join(w.project, "made-up-old.txt")), await w.takeFromBin("made-up-old.txt")]
		await shot("bypass")
		must(!asked.length && !there && binned === 1, { asked, there, binned, said: me.result() })
	})
	await step("Bypass: what is gone for good asks", async () => {
		await again()
		// Nothing has this name, so it would delete nothing even if it ran.
		const words = await me.answered("Forget the old key", [{ calls: [run("reg delete HKCU\\Software\\Made-up-hats-of-nobody /f")] }], "It stays.", /^Reject/, "for-good")
		return words.slice(0, 250)
	})
	const shown = await step("The agent shows a picture and a page in the chat", async () => (await again(), me.shown()))
	await step("The chat is saved as a file", async () => (await again(), me.save(join(out, "made-up-chat.md"), shown ? ["Show me both", "There they are."] : [list])))
	await step("The browser: an address loads, and the page is silent", async () => {
		const page = await me.opened("Arbor: Browser", (one) => one.has("textbox", "Address"))
		await page.fill("Address", `${w.server.origin}/site`)
		await page.key("Enter")
		// Something is drawn in it: not all of one colour.
		const size = await until("the live picture", () => page.run(`(() => {
			const img = document.querySelector(".stage img"); if (!img?.naturalWidth) return null
			const canvas = Object.assign(document.createElement("canvas"), { width: img.naturalWidth, height: img.naturalHeight }), on = canvas.getContext("2d")
			on.drawImage(img, 0, 0); const { data } = on.getImageData(0, 0, canvas.width, canvas.height)
			for (let n = 4; n < data.length; n += 4) if (Math.abs(data[n] - data[0]) > 60) return img.naturalWidth + " x " + img.naturalHeight
			return null })()`), 45_000)
		await shot("browser")
		const sound = await page.look("button", "Sound of this page", "([one]) => one?.element.ariaPressed ?? 'no button'")
		must(sound === "false", `the sound: ${sound}`)
		return size
	})
	await step("The bell, its page and What's new", () => me.bell(version, true))
	const web = async () => {
		const page = await me.opened("Arbor: Settings", (one) => one.has("textbox", "Find a setting"))
		await page.fill("Find a setting", "Web search")
		await until("the setting", () => page.has("radio", "Basic"), 10_000)
		return page
	}
	await step("A setting is changed: web search on Basic", async () => {
		const page = await web()
		await page.click("radio", "Basic")
		await until("it is taken", () => me.checked("Basic", page), 5000)
	})
	await needs(`VS Code started again${!early && hasGit ? ", now with Git" : ""}: the sessions are there`, async () => {
		// Only what is there before: a step that went WRONG may have made none.
		const before = await code.rows(), wanted = ["Tell a slow story", list].filter((name) => before.some((row) => row.includes(name)))
		must(wanted.length, before)
		await code.quit()
		path = whole
		if (given.slow) slow = { COMPLUS_MDA: "gcUnmanagedToManaged" }
		await code.start()
		await code.bar()
		return (await until("the sessions in the side bar", async () => { const rows = await code.rows(); return wanted.every((name) => rows.some((row) => row.includes(name))) && rows }, 30_000)).length + " rows"
	})
	/** Writes down in the page what is chosen there, and whether something is asked, each time that it changes. */
	const watch = () => me.page.run(`(() => {
		const from = performance.now(), seen = window.arborSeen = []
		const look = () => {
			const chosen = [...document.querySelectorAll("[role=radio][aria-checked=true]")].map((one) => one.textContent.trim()).find((name) => /^(Auto|Bypass|Secure)$/.test(name)) ?? "nothing"
			const now = chosen + (document.querySelector(".ask button") ? " with a question" : "")
			if (seen.at(-1)?.[1] !== now) seen.push([((performance.now() - from) / 1000).toFixed(1), now])
		}
		look(), setInterval(look, 20) })()`)
	/** That Bypass came, and until then nothing else was chosen and nothing asked: the vault, where Bypass is kept, may take its time. */
	const onlyBypass = async () => {
		let seen = []
		await until("Bypass", async () => (seen = await me.page.run("window.arborSeen")).at(-1)[1] === "Bypass", 30_000).catch(() => {})
		const told = `chosen was ${seen.map(([at, what]) => `${what} from ${at} s`).join(", ")}`
		must(seen.at(-1)?.[1] === "Bypass" && seen.every(([, what]) => /^(Bypass|nothing)$/.test(what)), told)
		return told
	}
	await step("The session is still in Bypass, and its chat is whole", async () => {
		await code.press(list, { most: 20_000 })
		me.page = await code.shows(list)
		await watch()
		const told = await onlyBypass().finally(() => shot("after-the-restart"))
		if (shown) await me.page.sees("There they are.")
		return told
	})
	const { server } = w
	await step("Started once more, a message at once: a command that asks in Auto runs without a question", async () => {
		// Its model needs no key: with one the answer waits for the vault too, and a question that comes too early would never be seen.
		w.server = await startServer({ models: ["willow-one"] })
		const page = await me.opened("Arbor: Settings", (one) => one.has("textbox", "Find a setting"))
		await page.fill("Find a setting", "")
		await page.click("button", "Add one")
		await page.choose(/^Provider/, "Another server")
		await page.fill(/address/i, w.server.url)
		if (await page.has("textbox", "Name")) await page.fill("Name", "Willow wood")
		await page.click("button", "Save")
		await until("the form closed", async () => !(await page.has("dialog")), 20_000)
		await again() // What is open comes back after a restart.
		await me.page.choose(/^Model/, "willow-one")
		await until("the other model", () => me.page.has("choice", /willow-one/), 5000)
		await code.quit()
		await code.start()
		// The tab comes back by itself, which is quicker than any way through the side bar.
		me.page = await until("its tab", async () => {
			for (const id of await code.inSight()) {
				const page = await code.pageOf(id).catch(() => null)
				if (await page?.has("textbox", WORDS.message).catch(() => false)) return page
			}
		}, 15_000).catch(async () => (await code.bar(), await code.press(list, { most: 20_000 }), code.shows(list)))
		await watch()
		// VS Code still moves the keyboard about while it starts.
		await until("the message box takes a text", () => me.page.fill(WORDS.message, "Write").then(() => true, () => false))
		const asked = await me.tell("Write it down for later", [{ calls: [run("echo later > made-up-later.txt")] }], "It is written down.")
		await shot("at-once")
		const told = await onlyBypass()
		must(!asked.length && existsSync(join(me.folder(), "made-up-later.txt")) && (await me.page.text()).includes(list), { asked, told, result: me.result() })
		return told
	}, 140_000)
	w.server = server
	await step("The setting is kept", async () => must(await me.checked("Basic", await web()), "Web search isn't on Basic"))
	if (!early && hasGit) await step("With Git a new session's folder has it in it", async () => (await me.begin("Say hello again", [], "Hello again."), ownFolder(true)))
	await step("VS Code closes, and nothing is left running", async () => {
		await code.quit()
		const left = code.ended.filter((what) => !/^(git|conhost)\.exe/.test(what))
		must(!left.length && !code.front, [left, code.front])
	})
} catch (error) {
	line(false, "The rest wasn't tried", error.message)
}
end()
