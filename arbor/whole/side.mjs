/** Arbor's side bar in VS Code as a user has it all day, with a thousand sessions: node arbor/whole/side.mjs <new.vsix> [steps]. */
import { mkdirSync, readFileSync } from "node:fs"
import { constants, setPriority } from "node:os"
import { join, resolve } from "node:path"
import { edit, run, start } from "./calls.mjs"
import { Code, must } from "./code.mjs"
import { WORDS } from "./hand.mjs"
import { until, wait } from "./page.mjs"
import { build, OUT, World } from "./world.mjs"

const SHOTS = join(OUT, "pictures/side"), MANY = 1000
setPriority(constants.priority.PRIORITY_BELOW_NORMAL)
mkdirSync(SHOTS, { recursive: true })
const w = await new World("side", await build(resolve(import.meta.dirname, "../../src")), { server: { key: "made-up-key-1123" } }).make({ start: false })
const code = new Code(w)
const shot = (name) => code.window?.picture(join(SHOTS, `${name}.png`)).catch((error) => console.log(error.message))
const ONLY = new RegExp(process.argv[3] ?? "", "i")
const step = async (name, work) => {
	if (!ONLY.test(name) && !/^(None|The |Never)/.test(name)) return
	const begun = Date.now()
	// What a step before left in the field would hide the rows of this one.
	if (side && (await side.look("textbox", "Find a session", "([one]) => one?.element.value").catch(() => ""))) await wait(1500), await side.fill("Find a session", "").catch(() => {})
	const [ok, note] = await Promise.resolve().then(work).then((note) => [true, note], (error) => [false, error.message])
	w.check(name, ok, note)
	console.log(`${ok ? "✓" : "✗"} ${name} (${((Date.now() - begun) / 1000).toFixed(1)} s)${note ? `\n    ${typeof note === "string" ? note : JSON.stringify(note)}` : ""}`)
	if (!ok) await shot(`missed-${name.slice(0, 20).replace(/\W+/g, "-")}`)
	return ok
}
let side, page
const names = async () => (await code.rows()).map((row) => row.split(/,| \| /)[0])
const tabs = async () => (await code.tabs()).map((tab) => tab.split(",")[0])
/** The session as it is kept on the disk; null when it is gone. */
const kept = (title) => readFileSync(join(w.data, "sessions/list.jsonl"), "utf8").trim().split("\n").map((line) => JSON.parse(line).kept).findLast((one) => one?.title === title) ?? null
const say = async (text, turns, answer) => {
	w.server.script(text, turns)
	await page.fill(WORDS.message, text)
	await page.key("Enter")
	if (answer) await page.sees(answer, 30_000)
}
/** Points at a row, so that its buttons are there. */
const point = async (name) => {
	const at = await side.place("[role=treeitem]", name)
	must(at, await names())
	await side.input("Mouse", { type: "mouseMoved", ...(await side.shift(at)), button: "none" })
	await wait(200)
}
const onRow = () => until("the keyboard on a row", async () => /^treeitem/.test(await focused()), 5000).catch(async (error) => {
	throw new Error(`${error.message}; it is on ${await focused()} ${await side.run("[document.activeElement.tagName, document.activeElement.className, document.hasFocus()].join(' ')")}, in the window on ${await code.window.run("[document.activeElement?.tagName, document.activeElement?.className].join(' ').slice(0, 160)")}`)
})
const focused = () => side.run("[document.activeElement.getAttribute('role'), document.activeElement.ariaLabel?.split(',')[0]].join(': ')")
try {
	if (!(await step("None of its places is one of the user's", () => code.apart()))) throw new Error("Not without that.")
	if (!(await step("The made-up home", () => code.standIn()))) throw new Error("Not without that.")
	await step("The projects, a schedule and a thousand sessions", async () => {
		await w.start()
		w.provider = await w.addProvider({ key: w.server.key })
		const { backend, schedules } = w.program, begun = Date.now()
		mkdirSync(join(w.folder, "wool"), { recursive: true })
		const wool = await backend.saveProject({ id: "", name: "Wool shop", folder: join(w.folder, "wool") })
		const hats = await backend.saveProject({ id: "", name: "Hat shop", folder: w.project })
		for (let at = 1; at <= MANY; at++) await backend.create({ project: wool.id, title: `Made-up task ${String(at).padStart(4, "0")}` })
		for (const title of ["Paint the hats", "Count the felt", "Air the shop", "Mend the cart", "Write the page", "Order wool", "Sweep the floor", "Call the supplier", "Zip the bags"]) await backend.create({ project: hats.id, title })
		await backend.create({ project: null, folder: w.project, title: "Without a project" })
		await schedules.save({ id: "", name: "Water the plants", on: true, when: "0 7 29 2 *", folder: w.project, message: { text: "Water them", files: [] } })
		await w.kill()
		return `made in ${Date.now() - begun} ms`
	})
	await step("The package starts, and the side bar is there with all of it", async () => {
		code.install(process.argv[2])
		await code.start(w.project)
		await until("Arbor's icon", () => code.window.has('.activitybar a[aria-label*="Arbor"]'), 30_000)
		await wait(4000)
		const begun = Date.now()
		await code.bar()
		await until("its rows", async () => (await names()).includes("Hat shop"), 30_000)
		const found = { ms: Date.now() - begun }
		// At a first start VS Code lays Arbor's walkthrough over whatever is open.
		await code.command("View: Close All Editors")
		side = await code.side()
		found.rows = await names()
		found.text = (await side.text()).replace(/\s+/g, " ").slice(0, 400)
		await shot("01-first")
		must(["Hat shop", "Wool shop", "No project", "Without a project", "Zip the bags", "3 older", `${MANY - 6} older`].every((name) => found.rows.includes(name)) && /Water the plants/.test(found.text) && /Nothing waits for you/.test(found.text), found)
		return found
	})
	await step("New session, and + at a project, open a tab for a new one; the project's becomes one of the project", async () => {
		const found = {}
		await side.click(".top .row > button", "New session")
		page = await code.shows("Tasks to try")
		await say("Tidy the shelf", { say: "The shelf is tidy." }, "The shelf is tidy.")
		await point("Hat shop")
		await shot("02-plus")
		await side.click("button", "New session in Hat shop")
		page = await code.shows("Tasks to try")
		await say("Brush the hats", { say: "The hats are brushed." }, "The hats are brushed.")
		const hats = JSON.parse(readFileSync(join(w.data, "projects.json"), "utf8"))
		Object.assign(found, { free: kept("Tidy the shelf")?.project, own: kept("Brush the hats")?.project, rows: await names(), tabs: await tabs() })
		found.known = JSON.stringify(hats).includes(found.own)
		const at = found.rows.indexOf("Hat shop")
		must(found.own && found.known && found.free !== found.own && found.rows[at + 1] === "Brush the hats", found)
		return found
	})
	await step("Schedules: the next one stands under its line; it folds, and both lead to the page", async () => {
		const found = {}
		await side.click(".due .row > button", "Water the plants")
		await code.shows("New schedule")
		found.tabs = await tabs()
		await side.click("button", "Fold the next ones")
		found.folded = !(await side.has(".due .row > button", "Water the plants"))
		await side.click("button", "Show the next ones")
		found.again = await side.has(".due .row > button", "Water the plants")
		await side.click(".top .row > button", "Schedules")
		await wait(500)
		found.once = (await tabs()).filter((tab) => tab === "Schedules").length
		must(found.folded && found.again && found.once === 1, found)
		return found
	})
	await step("The browser and the small icons: each opens its page in a tab of its own, once", async () => {
		const found = {}
		for (const name of ["Browser", "Settings", "Vault", "Connectors", "Session memory", "Use of models"]) {
			const before = await tabs()
			for (let press = 0; press < 2; press++) {
				await side.click(name === "Browser" ? ".top .row > button" : ".icons button", name)
				await until(`the tab of ${name}`, async () => (await tabs()).some((tab) => !before.includes(tab)), 10_000)
				await wait(900)
			}
			const now = (await tabs()).filter((tab) => !before.includes(tab))
			const text = await (await code.tab()).text()
			found[name] = [now, text.trim().length > 20]
		}
		await shot("03-pages")
		must(Object.values(found).every(([now, there]) => now.length === 1 && there), found)
		return found
	})
	await step("Find a session: letters bring it, Enter opens it, and without words all is back", async () => {
		const found = {}
		await side.fill("Find a session", "task 0517")
		await until("the found one", async () => (await names())[0] === "Made-up task 0517", 5000)
		found.rows = (await names()).slice(0, 4)
		await shot("04-find")
		await side.key("Enter")
		await until("its tab", async () => (await tabs()).includes("Made-up task 0517"), 10_000)
		// The new tab takes the keyboard once it is there.
		await until("its page", async () => (await (await code.tab()).has("textbox", WORDS.message)), 10_000)
		await wait(1500)
		await side.fill("Find a session", "nothing of the kind xyz")
		found.none = await until("a word that there is none", async () => /No session has this name/.test(await side.text()), 5000)
		await side.fill("Find a session", "")
		await until("the projects", async () => (await names()).includes("Hat shop"), 5000)
		found.front = await side.run("document.querySelector('[aria-current=true][role=treeitem]')?.ariaLabel")
		must(/^Made-up task 0517/.test(found.front ?? ""), found)
		return found
	})
	await step("One waits: its row, the line and the icon say so, a folded project too, and a press leads there", async () => {
		const found = {}
		await code.command("Arbor: New Session")
		page = await code.shows("Tasks to try")
		await say("Clear the notes", [{ calls: [run("rm private/notes.txt")] }, { say: "Then they stay." }])
		await until("the question", () => page.has("button", WORDS.allow), 20_000)
		const badge = () => code.window.run(`document.querySelector('.activitybar a[aria-label*="Arbor"]').closest(".action-item").querySelector(".badge-content")?.textContent`)
		await until("the 1 at the icon", async () => (await badge()) === "1", 5000)
		await until("its row says what it wants", async () => /Allow/.test((await code.rows()).find((row) => row.startsWith("Clear the notes")) ?? ""), 3000).catch(({ message }) => (found.missed = message))
		found.row = (await code.rows()).find((row) => row.startsWith("Clear the notes"))
		await shot("05-waits")
		await code.press("Order wool")
		await until("another tab", async () => (await code.tab()).id !== page.id, 10_000)
		await side.click("button", "1 waits for you")
		page = await code.shows("private/notes.txt")
		await wait(700)
		await page.click("button", /^Reject/)
		await page.sees("Then they stay.")
		await until("no number", async () => !(await badge()), 5000)
		must(/Allow/.test(found.row), found)
		return found
	})
	await step("A sub session stands under its parent, folds, and opens by a press", async () => {
		w.server.script("Look at the brim", { say: "The brim is right." })
		await code.press("Brush the hats")
		page = await code.shows("The hats are brushed.")
		await say("Let another one look", [{ calls: [start("Look at the brim", { title: "Look at the brim" })] }, { say: "One looks." }], "I have nothing to add.")
		const found = { rows: (await names()).slice(0, 5) }
		await shot("06-sub")
		await point("Brush the hats")
		found.open = await side.look("[role=treeitem]", "Brush the hats", "([one]) => one.element.ariaExpanded")
		if (found.open === "false") await code.group("Brush the hats"), await wait(300)
		await code.press("Look at the brim")
		await code.shows("The brim is right.")
		await side.look("[role=treeitem]", "Brush the hats", "([one]) => one.element.querySelector('.fold').click()")
		await wait(300)
		found.folded = await side.look("[role=treeitem]", "Brush the hats", "([one]) => one.element.ariaExpanded")
		must(found.folded === "false", found)
		return found
	})
	await step("Right click on a session: rename, move to a project, delete after a question; Escape leaves all as it was", async () => {
		const found = {}, right = async (name) => { await code.press(name, { button: "right" }); return until("the menu", async () => { const items = await side.names("item"); return items.length && items }, 5000) }
		found.menu = await right("Order wool")
		await shot("07-menu")
		await side.key("Escape")
		await until("no menu", async () => !(await side.names("item")).length, 3000)
		await right("Order wool")
		await side.click("item", "Rename")
		await side.fill("The session's name", "Order red wool")
		await shot("08-rename")
		await side.click("dialog button", "Save")
		await until("its new name", async () => (await names()).includes("Order red wool"), 5000)
		await right("Order red wool")
		await side.click("item", "Move to a project")
		await shot("09-move")
		await side.click("dialog button", "Wool shop")
		await until("it is in the other project", async () => { const rows = await names(); return rows.indexOf("Order red wool") > rows.indexOf("Wool shop") || kept("Order red wool").project !== kept("Air the shop").project }, 5000)
		await right("Without a project")
		await side.click("item", "Delete")
		await shot("10-delete")
		await side.key("Escape")
		await wait(400)
		found.stays = (await names()).includes("Without a project")
		await right("Without a project")
		await side.click("item", "Delete")
		await side.click("dialog button", "Delete")
		await until("it is gone", async () => !(await names()).includes("Without a project"), 5000)
		must(found.stays && ["Rename", "Move to a project", "Delete"].every((name) => found.menu.some((item) => item.startsWith(name))), found)
		return found
	})
	await step("Right click on a project: its name; and a new project by its button", async () => {
		const found = {}
		await code.press("Hat shop", { button: "right" })
		await until("the menu", () => side.has("item", "Rename"), 5000)
		found.menu = await side.names("item")
		await side.click("item", "Rename")
		await side.fill("The project's name", "Hats and more")
		await side.key("Enter")
		await until("its new name", async () => (await names()).includes("Hats and more"), 5000)
		const folder = join(w.folder, "felt")
		mkdirSync(folder, { recursive: true })
		await side.click("button", "New project")
		await until("VS Code's box", () => code.window.run("Boolean(document.querySelector('.quick-input-widget')?.checkVisibility())"), 10_000)
		await wait(500)
		await code.window.key("Control+a")
		await code.window.send("Input.insertText", { text: `${folder}\\` })
		await wait(900)
		await shot("11-folder")
		await code.window.key("Enter")
		await until("its name asked", () => side.has("dialog"), 10_000)
		await shot("12-project")
		await side.click("dialog button", "Save")
		await until("the new project", async () => (await side.text()).includes("felt"), 5000)
		must(readFileSync(join(w.data, "projects.json"), "utf8").includes("felt"), found)
		return found
	})
	await step("A thousand sessions: opened, scrolled from end to end and back, never empty", async () => {
		const found = {}
		await side.look("[role=treeitem]", /^\d{3} older/, "([one]) => (one.element.scrollIntoView({ block: 'center' }), one.element.click())")
		await until("all of them", async () => (await side.run("document.querySelector('.tree').offsetHeight")) > MANY * 30, 5000)
		found.drawn = (await names()).length
		await side.run(`(() => {
			const box = document.querySelector(".sessions .scrolls"), seen = window.seen = { frames: 0, empty: 0, worst: 0, over: 0, on: true }
			let last = performance.now()
			const look = (now) => {
				const gap = now - last, at = box.getBoundingClientRect(), tree = document.querySelector(".tree").getBoundingClientRect()
				last = now, seen.frames++, seen.worst = Math.max(seen.worst, gap), seen.over += gap > 50
				// Between the rows' first and last line each place that is in sight has a row.
				for (const part of [0.1, 0.5, 0.9]) { const y = at.top + at.height * part; if (y > tree.top + 2 && y < tree.bottom - 2 && !document.elementFromPoint(at.left + 60, y)?.closest("[role=treeitem]")) { seen.empty++; break } }
				if (seen.on) requestAnimationFrame(look)
			}
			requestAnimationFrame(look)
		})()`)
		const middle = await side.shift({ x: 100, y: 400 })
		const top = () => side.run("document.querySelector('.sessions .scrolls').scrollTop")
		const wheel = async (deltaY, end) => {
			const begun = Date.now()
			for (let last = -1, turns = 0; turns < 400; turns++) {
				await side.input("Mouse", { type: "mouseWheel", ...middle, deltaX: 0, deltaY })
				await wait(16)
				if (turns % 5 === 4) { const now = await top(); if (now === last) break; last = now }
				if (turns === 40) await shot(`13-middle-${end}`)
			}
			await wait(300)
			return [await top(), Date.now() - begun]
		}
		found.down = await wheel(400, "down")
		found.up = await wheel(-400, "up")
		found.seen = await side.run("(seen.on = false, seen)")
		must(found.down[0] > MANY * 25 && found.up[0] === 0 && found.seen.empty === 0 && found.seen.worst < 400, found)
		return found
	})
	await step("Keyboard: Focus on Arbor View, arrows, letters, fold, Enter, F2, Delete", async () => {
		const found = {}
		// What is older than the first six of the project stands there from here on, too.
		await side.look("[role=treeitem]", /^(Hats and more|Hat shop)/, "([one]) => one.element.scrollIntoView()")
		const at = await side.run("[...document.querySelectorAll('[role=treeitem]')].findIndex((one) => /^\\d older/.test(one.ariaLabel))")
		if (at >= 0) await side.run(`document.querySelectorAll('[role=treeitem]')[${at}].click()`), await wait(300)
		await code.press("Count the felt")
		await until("its tab", async () => (await tabs()).includes("Count the felt"), 10_000)
		await code.command("Focus on Arbor View")
		await onRow()
		found.first = await focused()
		await side.key("Home")
		found.home = await focused()
		await side.key("ArrowDown")
		found.down = await focused()
		await side.key("End")
		found.end = await focused()
		await side.key("Home")
		for (const letter of "wool") await side.key(letter)
		found.letters = await focused()
		await side.key("ArrowLeft")
		await wait(300)
		found.folded = await side.run("document.activeElement.ariaExpanded")
		await side.key("ArrowRight")
		await wait(300)
		found.open = await side.run("document.activeElement.ariaExpanded")
		await shot("14-keyboard")
		await wait(1200)
		for (const letter of "sweep") await side.key(letter)
		found.sweep = await focused()
		await side.key("Enter")
		await until("its tab by Enter", async () => (await tabs()).includes("Sweep the floor"), 10_000)
		await code.command("Focus on Arbor View")
		await until("the keyboard on its row", async () => /Sweep the floor/.test(await focused()), 5000)
		await side.key("F2")
		await side.fill("The session's name", "Sweep it twice")
		await side.key("Enter")
		await until("the new name", async () => (await names()).includes("Sweep it twice"), 5000)
		await until("the keyboard back on it", async () => /Sweep it twice/.test(await focused()), 3000)
		const erase = async (name) => {
			await side.key("Delete")
			await until("the question", () => side.has("dialog button", "Delete"), 5000)
			await shot("14-delete")
			for (let tabs = 0; tabs < 4 && !(await side.run("document.activeElement.textContent.trim() === 'Delete'")); tabs++) await side.key("Tab")
			await side.key("Enter")
			await until("it is gone", async () => !(await names()).includes(name), 5000)
			await until("the keyboard on a row again", async () => /^treeitem/.test(await focused()), 2000).catch(() => {})
			const after = [await focused()]
			await side.key("ArrowDown")
			return [...after, await focused()]
		}
		// Its tab closes with it, and VS Code gives the keyboard to the next one.
		found.open = [found.open, await erase("Sweep it twice")]
		await code.command("Focus on Arbor View")
		await onRow()
		for (const letter of "zip") await side.key(letter)
		found.at = await focused()
		found.after = await erase("Zip the bags")
		must(/Count the felt/.test(found.first) && /Wool shop/.test(found.letters) && found.folded === "false" && found.open[0] === "true" && found.home !== found.down && found.after.every((one) => /^treeitem/.test(one)) && found.after[0] !== found.after[1], found)
		return found
	})
	await step("After Reload Window the bar and the tabs are as they were, with what was folded", async () => {
		await code.press("Paint the hats")
		await until("its tab", async () => (await tabs()).includes("Paint the hats"), 10_000)
		await side.look("[role=treeitem]", "No project", "([one]) => one?.element.querySelector('.fold')?.click()")
		await wait(1500)
		const look = async () => ({ tabs: await tabs(), rows: (await code.rows()).slice(0, 8).map((row) => row.split(",")[0]), front: await side.run("document.querySelector('[aria-current=true][role=treeitem]')?.ariaLabel.split(',')[0]"), folded: await side.look("[role=treeitem]", "No project", "([one]) => one?.element.ariaExpanded ?? null") })
		const before = await look()
		const begun = Date.now()
		await code.reload()
		side = await until("the side bar by itself", () => code.side(), 30_000)
		await until("its rows", async () => (await names()).length > 5, 20_000)
		const ms = Date.now() - begun
		await until("the mark", () => side.has("[role=treeitem][aria-current=true]"), 10_000).catch(() => {})
		const after = await look()
		await shot("15-reloaded")
		must(JSON.stringify(before) === JSON.stringify(after), { before, after })
		return { ms, after }
	})
	await step("A press on each of three tabs marks its row, and hidden and shown again it is there at once", async () => {
		const found = []
		for (const name of ["Count the felt", "Tidy the shelf", "Paint the hats"]) {
			await code.window.click(".tabs-container [role=tab]", name)
			found.push([name, await until("its row", () => side.look("[role=treeitem][aria-current=true]", undefined, `([one]) => one?.name.startsWith(${JSON.stringify(name)})`), 5000).catch(() => false)])
		}
		await code.command("View: Show Explorer")
		await until("the side bar gone", async () => !(await code.side()), 10_000)
		const begun = Date.now()
		await code.bar()
		await until("the rows", async () => (await names()).length > 5, 10_000)
		found.push(["shown again", Date.now() - begun])
		must(found.every(([, ok]) => ok), found)
		return found
	})
	await step("A limit typed at the context line, 60%, counts and is kept", async () => {
		const found = {}
		// Its row may be a thousand rows further down.
		if ((await tabs()).includes("Tidy the shelf")) await code.window.click(".tabs-container [role=tab]", "Tidy the shelf")
		else await side.fill("Find a session", "tidy the shelf"), await until("its row", async () => (await names())[0] === "Tidy the shelf", 5000), await code.press("Tidy the shelf")
		page = await code.shows("The shelf is tidy.")
		await page.click("button", /^Context: /)
		await wait(400)
		await page.fill("Another limit", "60%")
		await page.key("Enter")
		found.said = await until("its word", async () => /At [^.]* the older part is made shorter, as you chose for this session\./.exec(await page.text())?.[0], 5000)
		await shot("16-limit")
		await wait(500)
		found.kept = kept("Tidy the shelf").limit
		await code.reload()
		page = await code.shows("The shelf is tidy.")
		await page.click("button", /^Context: /)
		await wait(400)
		found.after = await until("its word again", async () => /At [^.]* the older part is made shorter, as you chose for this session\./.exec(await page.text())?.[0], 5000).catch(async (error) => { throw new Error(`${error.message}; kept: ${kept("Tidy the shelf").limit}; open: ${await page.has("textbox", "Another limit")}`) })
		await page.fill("Another limit", "much")
		await page.key("Enter")
		found.wrong = await until("a word about it", async () => /A number of tokens, such as[^\n]*/.exec(await page.text())?.[0], 3000)
		await page.key("Escape")
		must(found.kept === 120_000 && found.said === found.after, found)
		return found
	})
	await step("Right click on a file in the chat: its menu, and its whole path is copied", async () => {
		const found = {}
		await say("Name another one", [{ calls: [edit("src/names.js", "Omar", "Omara")] }, { say: "It stands in `src/names.js`." }])
		await until("the end", async () => {
			if (await page.has("button", WORDS.allow)) await wait(700), await page.click("button", WORDS.allow, { most: 1000 }).catch(() => {})
			return (await page.text()).includes("It stands in")
		}, 30_000)
		await until("the file's name", () => page.has("[data-file]"), 10_000)
		// Nothing gets to the clipboard: the page's own copying ends in `caught`.
		await page.run("(() => { window.caught = []; navigator.clipboard.writeText = async (text) => void caught.push(text); navigator.clipboard.write = async () => void caught.push('formatted'); document.execCommand = () => void caught.push('old way') })()")
		must(await page.run("Object.hasOwn(navigator.clipboard, 'writeText')"), "Not guarded: nothing is pressed")
		found.files = await page.run("[...document.querySelectorAll('[data-file]')].map((one) => one.dataset.file)")
		const last = await page.run("(() => { const all = [...document.querySelectorAll('[data-file]')].filter((one) => one.checkVisibility()); all.at(-1).dataset.wanted = ''; return all.length })()")
		for (const what of ["Copy the path", "Copy the name"]) {
			await page.click("[data-wanted]", undefined, { button: "right" })
			await until("the menu", () => page.has("item", what), 5000)
			found.menu = await page.names("item")
			await shot("17-file-menu")
			await page.click("item", what)
			await wait(300)
		}
		found.caught = await page.run("caught")
		await page.click("[data-wanted]", undefined, { button: "right" })
		await page.click("item", "Open")
		await until("the file in a tab", async () => (await tabs()).includes("names.js"), 10_000)
		must(last && found.caught.length === 2 && found.caught[0].toLowerCase() === join(w.project, "src/names.js").toLowerCase() && found.caught[1] === "names.js" && found.menu.includes("Show in Windows Explorer"), found)
		return found
	})
	await step("Narrow and wide: names stay readable", async () => {
		const found = {}
		for (const width of [180, 480, 300]) {
			const box = await code.window.run(`(() => { const box = document.querySelector(".part.sidebar").getBoundingClientRect(); return { left: box.left, right: box.right, y: box.top + box.height / 2 } })()`)
			for (const [type, x] of [["mouseMoved", box.right], ["mousePressed", box.right], ["mouseMoved", box.right + 5], ["mouseMoved", box.left + width], ["mouseReleased", box.left + width]]) await code.window.input("Mouse", { type, x, y: box.y, button: x === box.right && type === "mouseMoved" ? "none" : "left", buttons: type === "mouseReleased" ? 0 : 1, clickCount: 1 }), await wait(100)
			await wait(500)
			side = await code.side()
			found[width] = await side.run("[innerWidth, document.documentElement.scrollWidth]")
			await shot(`18-wide-${width}`)
		}
		must(Object.values(found).every(([inner, all]) => all <= inner), found)
		return found
	})
} catch (error) {
	console.log(error.message)
} finally {
	if (code.child) {
		await code.quit()
		const others = code.ended.filter((what) => !/^(git|conhost)\.exe/.test(what))
		await step("Never in front, nothing left", () => must(!code.front && !others.length, [code.front, others]))
	}
	await w.end()
	console.log(`${w.checks.filter(({ ok }) => ok).length} of ${w.checks.length} passed`)
	process.exit(w.checks.every(({ ok }) => ok) ? 0 : 1)
}
