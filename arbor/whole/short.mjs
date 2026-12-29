/** The short round in VS Code for a small release, installed over the one before: node arbor/whole/short.mjs <before.vsix> <new.vsix>. */
import { existsSync, mkdirSync, writeFileSync, readFileSync } from "node:fs"
import { constants, setPriority } from "node:os"
import { join, resolve } from "node:path"
import { act, browse, edit, run } from "./calls.mjs"
import { Code, must } from "./code.mjs"
import { WORDS } from "./hand.mjs"
import { until, wait } from "./page.mjs"
import { home, tree } from "./scenarios/moved.mjs"
import { startServer } from "./server.mjs"
import { OUT, World } from "./world.mjs"

const [older, vsix] = process.argv.slice(2)
const SHOTS = join(OUT, "pictures/short")
setPriority(constants.priority.PRIORITY_BELOW_NORMAL)
mkdirSync(SHOTS, { recursive: true })
const built = {}
const w = await new World("short", built, { server: { key: "made-up-key-1123" } }).make({ start: false })
const code = new Code(w)
const shot = async (name, window = code.window) => window?.picture(join(SHOTS, `${name}.png`)).catch((error) => console.log(error.message))
const step = async (name, work) => {
	const begun = Date.now()
	const [ok, note] = await Promise.resolve().then(work).then((note) => [true, note], (error) => [false, error.message])
	w.check(name, ok, note)
	console.log(`${ok ? "✓" : "✗"} ${name} (${((Date.now() - begun) / 1000).toFixed(1)} s)${note ? `\n    ${typeof note === "string" ? note : JSON.stringify(note)}` : ""}`)
	if (!ok) await shot(`missed-${name.slice(0, 20).replace(/\W+/g, "-")}`)
	return ok
}
const site = () => `${w.server.origin}/site`
const mark = () => code.bar()
/** The live picture: how large it is, once there is one that isn't of one colour alone. */
const live = (page, most = 30_000) => until("the live picture", () => page.run(`(async () => {
	const img = document.querySelector(".stage img"); if (!img?.naturalWidth) return null
	const canvas = Object.assign(document.createElement("canvas"), { width: img.naturalWidth, height: img.naturalHeight }), on = canvas.getContext("2d")
	on.drawImage(img, 0, 0); const { data } = on.getImageData(0, 0, canvas.width, canvas.height)
	for (let n = 4; n < data.length; n += 4) if (Math.abs(data[n] - data[0]) > 60) return img.naturalWidth + "x" + img.naturalHeight
	return null })()`), most)
const value = (page) => page.look("textbox", "Address", "([one]) => one?.element.value")
const type = async (page, text) => { await code.window.send("Input.insertText", { text }); await wait(200) }
const keys = async (text) => { for (const key of text) await code.window.key(key), await wait(60) }
const clear = () => code.command("Notifications: Clear All Notifications")
/** Presses in the live picture, where it is so far from its corner. */
const press = async (page, x, y) => {
	const at = await page.run("(() => { const at = document.querySelector('.stage').getBoundingClientRect(); return { x: at.left, y: at.top } })()")
	const to = await page.shift({ x: at.x + x, y: at.y + y })
	for (const type of ["mouseMoved", "mousePressed", "mouseReleased"]) await page.input("Mouse", { type, ...to, button: type === "mouseMoved" ? "none" : "left", clickCount: 1 })
	await wait(300)
}
let user
const last = (words) => w.server.of(words).at(-1).raw
const say = async (text, turns, answer, { yes = true } = {}) => {
	w.server.script(text, [...turns, { say: answer }])
	await user.page.fill(WORDS.message, text)
	await user.page.key("Enter")
	const asked = []
	await until(answer, async () => {
		if (await user.page.has("button", WORDS.allow)) {
			await wait(700)
			asked.push(await user.page.look(".ask, [class*=ask]", undefined, "([one]) => one?.element.innerText.replace(/\\s+/g, ' ')"))
			await shot(`asked-${text.replace(/\W+/g, "-")}`)
			await user.page.click("button", yes ? WORDS.allow : /^Reject/)
			await wait(400)
		}
		return (await user.page.text()).includes(answer)
	}, 60_000)
	return asked
}
try {
	if (!(await step("None of its places is one of the user's", () => code.apart()))) throw new Error("Not without that.")
	const old = home(w, ".arbor", code.storage, true)
	if (!(await step("The made-up home", () => code.standIn(old.key.toString("hex"))))) throw new Error("Not without that.")
	let before, providers, bell
	const notices = () => { const file = join(w.data, "extras/notices.jsonl"); return existsSync(file) ? readFileSync(file, "utf8") : "" }
	await step(`${older.split("/").at(-1)} uses the home`, async () => {
		code.install(older)
		await code.start(w.project)
		await mark()
		await until("its message", async () => /Arbor moved/.test(await code.told()), 60_000)
		await clear()
		await code.command("Arbor: New Session")
		user = { page: await code.shows("Tasks to try") }
		await say("Change the greeting", [{ think: "First the greeting.", calls: [edit("src/greet.js", "Hello", "Hallo")] }], "It says Hallo now.")
		await wait(1500)
		await code.quit()
		before = tree(w.data)
		bell = notices()
		providers = readFileSync(join(w.data, "providers.json"), "utf8")
	})
	await step("The package is installed and starts", async () => {
		code.install(vsix)
		await code.start(w.project)
		await mark()
		await until("the session", async () => (await code.rows()).some((row) => row.includes("Change the greeting")), 30_000)
		await wait(2500)
		const now = tree(w.data), other = before.filter((line) => !now.includes(line) && !/\blogs?\b|^extras.notices/.test(line))
		// The bell gets a row about the new version, and keeps what it had.
		const more = notices().slice(bell.length).trim().split(/\n+/)
		must(notices().startsWith(bell) && more.length === 1 && /"title":"Arbor is now /.test(more[0]), more)
		must(!other.some((line) => /^(sessions|vault|checkpoints|memory|extras)\b/.test(line) || /project/.test(line)), other)
		// Since 5.0.10 it stands beside a provider for which address its key is. All else in it stays.
		const plain = (text) => JSON.stringify(JSON.parse(text).map(({ keyFor, ...rest }) => rest))
		must(plain(readFileSync(join(w.data, "providers.json"), "utf8")) === plain(providers), "providers.json isn't what it was")
		return { told: (await code.told()) || "nothing", others: other }
	})
	await step("The chat of the version before goes on", async () => {
		await code.press("Change the greeting")
		user = { page: await code.shows("It says Hallo now.") }
		await shot("1-chat")
		return `asked: ${(await say("Now Salam", [{ think: "Salam is better.", calls: [edit("src/greet.js", "Hallo", "Salam")] }], "It says Salam now.")).length}`
	})
	await step("Chat and files back to before its first message, and Undo", async () => {
		const { page } = user
		await page.click("button", "Rewind to before this message")
		await page.click("dialog button", "Chat and files")
		await until("the way back", () => page.has("button", "Undo"))
		must(w.read("src/greet.js").includes("Hello"), w.read("src/greet.js"))
		await page.click("button", "Undo")
		await wait(1000)
		// When something would stay as it is, a window says so first.
		if (await page.has("dialog")) await page.click("dialog button", "Undo")
		await page.sees("It says Salam now.")
		must(w.read("src/greet.js").includes("Salam"), w.read("src/greet.js"))
	})
	await step("With the server off it fails, with it on Try again goes on", async () => {
		const { page } = user, port = Number(new URL(w.server.origin).port)
		await w.server.close()
		await page.fill(WORDS.message, "Tell me about the birch")
		await page.key("Enter")
		await until("Try again", () => page.has("button", "Try again"), 60_000)
		await shot("2-failed")
		w.server = await startServer({ key: "made-up-key-1123", port })
		w.server.script("Tell me about the birch", { think: "Birches are white.", say: "A birch is white." })
		await page.click("button", "Try again")
		await page.sees("A birch is white.", 30_000)
	})
	await step("The browser by hand, letter by letter, and by a session", async () => {
		await code.command("Arbor: Browser")
		const page = await code.shows("No page is open")
		await wait(300)
		await type(page, site())
		await code.window.key("Enter")
		await live(page)
		await press(page, 130, 90)
		await keys("Nora")
		await press(page, 250, 90)
		await wait(600)
		await shot("3-by-hand")
		await page.click("textbox", "Address")
		const typed = []
		for (const pause of [0, 100, 300, 1000]) {
			await code.window.key("Control+a")
			await wait(pause)
			await keys("birch")
			typed.push(`${pause} ms after Ctrl+A: ${await value(page)}`)
		}
		const over = await value(page)
		await page.click("button", "Close this page")
		await code.press("Change the greeting")
		user.page = await code.shows("A birch is white.")
		const asked = await say("Look at the shop", [{ calls: [browse(site())] }, { calls: [act({ action: "click", target: "Greet" })] }], "It was looked at.")
		await shot("4-session")
		must(over === "birch" && last("Look at the shop").includes("Made-up shop"), over)
		return `asked: ${asked.length}; ${typed.join("; ")}`
	})
	await step("In Auto, PowerShell: bare names that are opened ask, files don't", async () => {
		const calls = (command) => [{ calls: [run(command)] }]
		const files = await say("Read the files", calls("Get-ChildItem *.md | Get-Content"), "They were read.")
		const names = await say("Read by names", calls("Get-ChildItem *.md -Name | Get-Content"), "Read by their names.")
		must(!files.length && names.length === 1, { files, names })
		return { files: files.length, names: names[0]?.slice(0, 300) }
	})
	await step("In Auto, Git Bash: a star asks beside a folder that it takes for a drive", async () => {
		const calls = (command) => [{ calls: [run(command)] }]
		for (const [folder, inside] of [["plain", ["one"]], ["odd", ["one", "K\uF03A"]]]) for (const name of inside) {
			mkdirSync(join(w.project, folder, name, "a"), { recursive: true })
			writeFileSync(join(w.project, folder, name, "a/x"), "made up\n")
		}
		await code.command("Arbor: Settings")
		const settings = await code.shows("Add one")
		await settings.fill("Find a setting", "Shell")
		await settings.click("radio", "Bash")
		await wait(500)
		await shot("5-shell")
		await code.press("Change the greeting")
		user.page = await code.shows("Read by their names.")
		const plain = await say("Look in plain", calls("cd plain && cat */a/x"), "Seen in plain.")
		const plainer = await say("Look from here", calls("cat plain/*/a/x"), "Seen from here.")
		const odd = await say("Look in odd", calls("cat odd/*/a/x"), "Seen in odd.")
		await shot("6-star")
		must(!plainer.length && odd.length === 1, { plain, plainer, odd })
		return { "cd plain && cat */a/x": plain.length, "cat plain/*/a/x": plainer.length, odd: odd[0]?.slice(0, 300) }
	})
	await step("The message box by hand: a space after @src and /arbor, Backspace, Enter at once, picking", async () => {
		const { page } = user, box = () => page.look("textbox", WORDS.message, "([one]) => one.element.value"), found = {}
		await page.click("textbox", WORDS.message)
		for (const text of ["@src and @greet too", "/arbor or not", "\u0627\u0646\u0638\u0631 @src \u0647\u0646\u0627"]) for (const pause of [0, 60]) {
			for (const key of text) await code.window.key(key), await wait(pause)
			await wait(300)
			const got = await box()
			for (const _ of text) await code.window.key("Backspace"), await wait(pause)
			await wait(300)
			found[`${text} ${pause}`] = got === text && (await box()) === "" ? "right" : [got, await box()]
			if (await box()) for (const _ of await box()) await code.window.key("Backspace"), await wait(80)
		}
		for (const how of ["Tab", "Enter"]) {
			for (const key of "see @gree") await code.window.key(key), await wait(60)
			await wait(400)
			await code.window.key(how)
			await wait(300)
			found[how] = await box()
			await shot(`7-picked-by-${how}`)
			for (const _ of found[how]) await code.window.key("Backspace")
			await wait(200)
		}
		w.server.script("Look at @src", { think: "I look at the folder of the shop.", say: "Looked at the folder." })
		for (const key of "Look at @src") await code.window.key(key), await wait(60)
		await wait(400)
		await code.window.key(" ")
		await code.window.key("Enter")
		await page.sees("Looked at the folder.", 20_000)
		must([found.Tab, found.Enter].every((one) => one === "see @src/greet.js ") && Object.values(found).filter((one) => one === "right").length === 6, found)
		return found
	})
	const LABEL = /what the model thinks/i
	const on = (page) => page.look("switch", LABEL, "([one]) => one?.element.ariaChecked")
	const has = (page, words) => page.run(`document.body.innerText.includes(${JSON.stringify(words)})`)
	const LONG = Array.from({ length: 60 }, (_, at) => `Thought ${at + 1}: a birch keeps its bark in winter.`).join("\n\n")
	await step("Thinking: in an old chat it opens and closes what was thought", async () => {
		const { page } = user, words = "I look at the folder of the shop."
		const found = [await on(page), await has(page, words)]
		await page.click("switch", LABEL)
		await wait(600)
		found.push(await on(page), await has(page, words))
		await shot("8-old-chat")
		await page.click("switch", LABEL)
		await wait(600)
		found.push(await on(page), await has(page, words))
		must(found.join() === "false,false,true,true,false,false", found)
	})
	await step("Thinking: on and off while the model thinks at length", async () => {
		const { page } = user
		w.server.script("Think at length", { think: LONG, say: "That was long.", pace: 40 })
		await page.fill(WORDS.message, "Think at length")
		await page.key("Enter")
		await until("it thinks", () => page.has("button", WORDS.stop), 20_000)
		await wait(1500)
		const found = { folded: await has(page, "Thought 1: a birch") }
		await page.click("switch", LABEL)
		await until("the thoughts", () => has(page, "Thought 1: a birch"), 5000)
		const length = () => page.run("[...document.querySelectorAll('.thinking')].at(-1)?.textContent.length ?? 0")
		const first = await length()
		await wait(1500)
		found.grows = (await length()) - first
		await shot("9-while-it-thinks")
		await page.click("switch", LABEL)
		await wait(500)
		found.off = await has(page, "Thought 1: a birch")
		await page.click("switch", LABEL)
		await wait(500)
		found.again = await has(page, "Thought 1: a birch")
		found.works = await page.has("button", WORDS.stop)
		await page.sees("That was long.", 60_000)
		await wait(400)
		found.after = await length()
		must(!found.folded && found.grows > 0 && !found.off && found.again && found.works && found.after >= LONG.length * 0.9, found)
		return found
	})
	await step("Thinking: the settings have the same switch, on the page Look", async () => {
		await code.command("Arbor: Settings")
		const page = await code.shows("Add one")
		await page.fill("Find a setting", "Show what the model thinks")
		await wait(400)
		const found = { on: await on(page), text: (await page.text()).replace(/\s+/g, " ").slice(0, 700) }
		await shot("10-settings")
		must(found.on === "true", found)
		return found
	})
	await step("Thinking: a second window hears of it, and it is still on after Reload Window", async () => {
		mkdirSync(join(w.folder, "other"), { recursive: true })
		const second = await code.another(join(w.folder, "other"))
		await wait(2500)
		await code.press("Change the greeting")
		user.page = await code.shows("That was long.")
		await code.command("Arbor: New Session", second)
		const page = await code.tab(second)
		await until("its message box", () => page.has("textbox", WORDS.message), 20_000)
		w.server.script("From the other window", { think: "The other window thinks, too.", say: "Said over there." })
		await page.fill(WORDS.message, "From the other window")
		await page.key("Enter")
		await page.sees("Said over there.", 30_000)
		const found = [await on(page), await has(page, "The other window thinks, too.")]
		await page.click("switch", LABEL)
		await wait(2500) // The other window hears of it a little later.
		found.push(await on(user.page))
		await page.click("switch", LABEL)
		await wait(2500)
		found.push(await on(user.page))
		await code.reload()
		await mark()
		await wait(2500)
		await clear()
		await code.press("Change the greeting")
		user.page = await code.shows("That was long.")
		await wait(600)
		found.push(await on(user.page), await has(user.page, "Thought 60: a birch"))
		must(found.join() === "true,true,false,true,true,true", found)
	})
} catch (error) {
	console.log(error.message)
} finally {
	if (code.child) {
		await code.quit()
		const others = code.ended.filter((what) => !/^(git|conhost)\.exe/.test(what)) // Gits of VS Code's own may hang.
		await step("Never in front, nothing left", () => must(!code.front && !others.length, [code.front, others]))
	}
	await w.end()
	console.log(`${w.checks.filter(({ ok }) => ok).length} of ${w.checks.length} passed`)
	process.exit(w.checks.every(({ ok }) => ok) ? 0 : 1)
}
