/**
 * An Arbor that was just installed, in a real VS Code, as a new user has it on a fresh Windows, with Git when that is on the PATH. In Windows' sandbox:
 *   node.exe whole\sandbox.mjs --out <folder> [--code <VS Code's folder>]
 * A Windows VM that is made for this and thrown away does as well: with --throwaway-vm, and an empty file C:\arbor-test-vm.txt that somebody put there.
 * On a computer that somebody uses it takes a made-up home, a desktop that nobody sees, and hides Git from the first start: node arbor/whole/sandbox.mjs --vsix <arbor.vsix> [--out <folder>]
 * With --slow PowerShell needs about 8 seconds to start from the first restart on, for this VS Code only: so late the vault opens on a slow computer.
 * What the sandbox needs: node arbor/whole/sandbox.mjs --pack <folder>
 * The model server is a made-up one on 127.0.0.1. A line for each check stands in result.txt, "ok" or "WRONG", the pictures beside it, and "DONE" at its end.
 */
import { existsSync } from "node:fs"
import { join } from "node:path"
import { call, run } from "./calls.mjs"
import { must } from "./code.mjs"
import { fresh } from "./fresh.mjs"
import { WORDS } from "./hand.mjs"
import { until, wait } from "./page.mjs"
import { startServer } from "./server.mjs"
import { flat, SLOW } from "./steps.mjs"

/** A Windows that is minutes old is slow. */
const at = fresh("sandbox", { most: (inSandbox) => (inSandbox ? 420_000 : 290_000) }), { given, inSandbox, out, w, step, needs, shot, line } = at
const whole = at.path, without = whole.filter((folder) => !existsSync(join(folder, "git.exe")))
const hasGit = without.length < whole.length
/** Out of the sandbox the first start is without Git, and the second with it, so that both are seen. */
if (!inSandbox) at.path = without

try {
	const { me, code, version } = await at.begin()

	await needs(`First start, ${inSandbox && hasGit ? "with" : "without"} Git: the page to connect a model`, async () => {
		await code.start()
		await code.bar()
		return me.first()
	})
	// Models that come late are a fault for a new user, but no reason to leave out the rest.
	const late = (seconds, times) => {
		line(seconds !== null && seconds <= 10, "The models are there within 10 s of the key", seconds === null ? "they never came" : `after ${seconds} s`)
		for (const text of times) at.note(`      ${flat(text)}`)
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
		at.path = whole
		if (given.slow) at.more = SLOW
		await code.start()
		await code.bar()
		return (await until("the sessions in the side bar", async () => { const rows = await code.rows(); return wanted.every((name) => rows.some((row) => row.includes(name))) && rows }, 30_000)).length + " rows"
	})
	await step("The session is still in Bypass, and its chat is whole", async () => {
		await code.press(list, { most: 20_000 })
		me.page = await code.shows(list)
		await me.watch()
		const told = await me.only("Bypass").finally(() => shot("after-the-restart"))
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
		await me.watch()
		// VS Code still moves the keyboard about while it starts.
		await until("the message box takes a text", () => me.page.fill(WORDS.message, "Write").then(() => true, () => false))
		const asked = await me.tell("Write it down for later", [{ calls: [run("echo later > made-up-later.txt")] }], "It is written down.")
		await shot("at-once")
		const told = await me.only("Bypass")
		must(!asked.length && existsSync(join(me.folder(), "made-up-later.txt")) && (await me.page.text()).includes(list), { asked, told, result: me.result() })
		return told
	}, 140_000)
	w.server = server
	await step("The setting is kept", async () => must(await me.checked("Basic", await web()), "Web search isn't on Basic"))
	if (!early && hasGit) await step("With Git a new session's folder has it in it", async () => (await me.begin("Say hello again", [], "Hello again."), ownFolder(true)))
	await at.closed()
} catch (error) {
	line(false, "The rest wasn't tried", error.message)
}
at.end()
