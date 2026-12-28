/**
 * The package in the installed VS Code, with a profile, extensions, home and project of its own: what VS Code adds to the page.
 * Its windows are on a desktop that nobody sees: node arbor/whole/vscode.mjs <new.vsix> [--moved | --old <vsix>] [--over <vsix>] [--between <vsix>] [--reloads n] [--hold file]
 * With `--moved` a made-up old Arbor's data is in `.cline` of the home, with its vault's key where VS Code keeps such. With `--old` the
 * Arbor before this one really runs first; `--folder .cline` when it is one that had its data there (up to 4.1.3001).
 * `--reloads`: how often the window is loaded again, each time with a look at the mark on the open session's row.
 * `--over`: this package is installed before, without being started, and the new one is installed over it.
 * `--between`: this one, 5.0.1, really moves the old data before, and only names the schedules; the new one brings them. Given again: that
 * one runs after it, and there is nothing more to bring.
 */

import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs"
import { constants, setPriority } from "node:os"
import { dirname, join, resolve } from "node:path"
import { parseArgs } from "node:util"
import { edit, write } from "./calls.mjs"
import { Code, must } from "./code.mjs"
import { WORDS } from "./hand.mjs"
import { until, wait } from "./page.mjs"
import { home, oldSchedules, schedulesWrong, tree } from "./scenarios/moved.mjs"
import { startServer } from "./server.mjs"
import { build, OUT, World } from "./world.mjs"

const { values: options, positionals: [vsix] } = parseArgs({ allowPositionals: true, options: { old: { type: "string" }, folder: { type: "string", default: ".arbor" }, moved: { type: "boolean" }, over: { type: "string" }, between: { type: "string", multiple: true, default: [] }, reloads: { type: "string", default: "1" }, hold: { type: "string" }, code: { type: "string" } } })
if (!vsix) throw new Error("Which package? node arbor/whole/vscode.mjs <file.vsix>")
setPriority(constants.priority.PRIORITY_BELOW_NORMAL)
while (options.hold && existsSync(options.hold)) await wait(5000)

mkdirSync(OUT, { recursive: true })
const built = await build(resolve(import.meta.dirname, "../../src"))
const w = await new World("vscode", built, { server: { key: "made-up-key-1123" } }).make({ start: false })
const code = new Code(w, { exe: options.code })
let number = 0
const step = async (name, work) => {
	const begun = Date.now()
	await Promise.resolve().then(work).then((note) => (w.check(name, true), w.checks.at(-1).note = note), (error) => w.check(name, false, error.message))
	const { ok, detail, note } = w.checks.at(-1)
	console.log(`${ok ? "✓" : "✗"} ${name} (${((Date.now() - begun) / 1000).toFixed(1)} s)${detail || typeof note === "string" ? `\n    ${detail || note}` : ""}`)
	await code.window?.picture(join(OUT, "pictures", `vscode-${String(++number).padStart(2, "0")}.png`)).catch(() => {})
}
/** What an old Arbor left, and `same`, which checks that it is what it was. */
const old = options.moved ? home(w, ".cline", code.storage, true) : null

/** The Arbor before this one, set up as its own files say, does a small task. What it writes is what the new one finds. */
const data = () => join(w.home, options.folder, "data")
async function oldArbor() {
	const put = (file, value) => {
		mkdirSync(dirname(join(data(), file)), { recursive: true })
		writeFileSync(join(data(), file), JSON.stringify(value))
	}
	const made = { id: "birch-small", name: "birch-small", contextWindow: 200_000, maxInputTokens: 190_000, maxTokens: 8000, capabilities: ["tools", "streaming"] }
	put("globalState.json", {
		welcomeViewCompleted: true, isNewUser: false, mode: "act", planModeApiProvider: "openai", actModeApiProvider: "openai", openAiBaseUrl: w.server.url,
		planModeOpenAiModelId: "birch-small", actModeOpenAiModelId: "birch-small",
	})
	put("secrets.json", { openAiApiKey: w.server.key })
	put("settings/models.json", { version: 1, providers: { "openai-compatible": { provider: { name: "Made up", baseUrl: w.server.url, defaultModelId: "birch-small" }, models: { "birch-small": made } } } })
	// It adds a web search, a real service, when it finds none of that name.
	put("settings/cline_mcp_settings.json", { mcpServers: { exa: { type: "streamableHttp", url: "https://example.invalid/mcp", disabled: true } } })
	put("settings/trusted-workspaces.json", { trustedWorkspaces: [w.project] })
	code.install(options.old)
	await code.start(w.project)
	await code.window.click('.activitybar a[aria-label*="Arbor"]')
	await code.window.click('.sidebar .action-label[aria-label^="New Session"]', undefined, { most: 60_000 })
	const page = await code.tab()
	w.server.script("Something from before", { say: "An answer from before." })
	await page.click('[data-testid="chat-input"]', undefined, { most: 30_000 })
	await code.window.send("Input.insertText", { text: "Something from before" })
	await page.click('[data-testid="send-button"]')
	// At its first start it lays a page of its own over the session.
	await until("its row at rest", async () => (await code.rows()).some((row) => /Something from before.*idle/.test(row)), 30_000)
	await code.press("Something from before")
	await code.shows("An answer from before.")
	await wait(3000)
	await code.quit()
	oldSchedules(join(w.home, options.folder), w.project)
	left = theirs()
	return `${left.length} files and folders`
}
/** The files of the old Arbor's, in its own folder and where VS Code keeps things for it. Logs go on being written. */
const theirs = () => Object.entries({ data: data(), cron: join(data(), "../cron"), storage: code.storage }).flatMap(([name, folder]) => tree(folder).map((line) => `${name} ${line}`)).filter((line) => !/^data logs\b/.test(line))
let left = []
const untouched = () => {
	const now = theirs()
	const other = [...left.filter((line) => !now.includes(line)), ...now.filter((line) => /^cron|^data db.cron/.test(line) && !left.includes(line))]
	must(!other.length, ["old files are others now", other])
}

try {
	await step("None of its places is one of the user's", () => code.apart())
	if (!w.checks.at(-1).ok) throw new Error("Nothing is started without that.")
	await step("VS Code gives an extension the made-up home, and keeps its secrets", () => code.standIn(old?.key.toString("hex")))
	if (!w.checks.at(-1).ok) throw new Error("Nothing of Arbor's is started without that.")
	if (options.old) await step("The old Arbor does a task and leaves its data", oldArbor)
	if (options.old && !w.checks.at(-1).ok) throw new Error("There is nothing to take over without that.")
	if (options.over) await step("The Arbor before this one is installed", () => code.install(options.over))
	// Its first start was called off: it left nothing but a log.
	if (old) mkdirSync(join(w.data, "data/logs"), { recursive: true }), writeFileSync(join(w.data, "data/logs/arbor.log"), "Begun, and ended.\n")
	const mark = () => code.bar()
	const [first, ...later] = options.between
	/** A session of the versions between, its files with both kinds of line ends, under a git that turns them. */
	const FILES = ["trees.txt", "hats.txt", "later.txt"]
	const files = () => FILES.map((file) => w.read(file))
	const [begun, worked] = [{}, {}]
	const says = async (page, text, turns, answer) => {
		// It ends with VS Code.
		await until("Bypass", async () => (await page.click("radio", WORDS.bypass), await wait(500), page.look("radio", WORDS.bypass, "([one]) => one.element.checked || one.element.ariaChecked === 'true'")))
		w.server.script(text, [...turns, { say: answer }])
		await page.fill(WORDS.message, text)
		await page.key("Enter")
		await page.sees(answer)
		await wait(1500)
	}
	if (first) await step("5.0.1 moves all before it, and only names the schedules", async () => {
		w.git("config", "core.autocrlf", "true")
		w.write("hats.txt", "Red\r\nGreen\r\n")
		w.write("trees.txt", "Birch\nOak\n")
		w.git("-c", "core.autocrlf=true", "add", "hats.txt", "trees.txt")
		w.git("-c", "core.autocrlf=true", "-c", "user.name=Made Up", "-c", "user.email=made-up@example.invalid", "commit", "-qm", "Hats and trees")
		begun.files = files()
		code.install(first)
		await code.start(w.project)
		await mark()
		await until("its message", async () => /Arbor moved .* over/.test(await code.told()), 60_000)
		const said = await code.told()
		// It never comes to its end with something that is gone for good.
		await until("the end of the move", () => /"failed": ?\[\s*\{/.test(readFileSync(join(w.data, "moved.json"), "utf8")))
		must(/don't run here: .*"daily"/.test(said) && !existsSync(join(w.data, "extras/schedules")), said)
		// It lies over the message box's buttons.
		await code.command("Notifications: Clear All Notifications")
		await code.command("Arbor: New Session")
		const page = await code.tab()
		await says(page, "Paint the hats", [{ calls: [edit("hats.txt", "Red", "Blue"), edit("trees.txt", "Birch", "Willow")] }], "The hats are blue.")
		await code.quit()
		return said
	})
	if (first && !w.checks.at(-1).ok) throw new Error("There is nothing to install over without that.")
	for (const file of later) await step("One after it brings the rest, and goes on with its session", async () => {
		code.install(file)
		await code.start(w.project)
		await mark()
		await until("its message", async () => /Arbor moved 3 schedules over/.test(await code.told()), 60_000)
		const said = await code.told()
		await code.command("Notifications: Clear All Notifications")
		await code.press("Paint the hats", { most: 30_000 })
		await says(await code.shows("The hats are blue."), "Write one more", [{ calls: [write("later.txt", "Later\n")] }], "One more is there.")
		await code.quit()
		return said
	})
	if (later.length && !w.checks.at(-1).ok) throw new Error("There is nothing to install over without that.")
	worked.files = files()
	const kept = later.length ? tree(w.data) : []
	await step("The package is installed", () => code.install(vsix))
	if (!options.old && !old) {
		await w.start()
		w.provider = await w.addProvider({ key: w.server.key })
		await w.kill()
	}
	await step("VS Code starts with it, and Arbor's icon is there", async () => {
		await code.start(w.project)
		await mark()
		// At a first start VS Code lays Arbor's walkthrough over whatever is open.
		if (!options.old && !old) {
			await until("the walkthrough", () => code.window.run("document.body.innerText.includes(\"Try Arbor's example\")"), 20_000)
			await code.command("View: Close All Editors")
			await until("no tab", async () => !(await code.tabs()).length)
		}
		if (options.old) await until("the session from before", async () => (await code.rows()).some((row) => row.includes("Something from before")), 60_000)
	})
	const record = () => readFileSync(join(w.data, "moved.json"), "utf8")
	const wellMoved = async () => {
		const { finished, failed, left: all } = JSON.parse(record())
		must(finished && !failed.length, failed)
		// What 5.0.1 wrote down stays in the record; nobody is told of it again.
		const left = all.filter(({ why }) => !why.includes("no schedules that start sessions yet"))
		must(!schedulesWrong(left), ["the schedules", schedulesWrong(left)])
		if (later.length) must(!/Arbor moved|Left behind/.test(await code.told()), await code.told())
		else must(/3 schedules/.test(await code.told()) && /switched off/i.test(await code.told()), await code.told())
	}
	/** Whether the note says what it should: after 5.0.1 there are only the schedules. */
	const news = (all) => later.length ? wait(5000) : until("the message about it", async () => (first ? /Arbor moved 3 schedules over/ : all).test(await code.told()), 60_000)
	const note = () => step("The note's button leads to the page Schedules, where all are switched off", async () => {
		const button = ".notifications-toasts .monaco-button, .notifications-center .monaco-button"
		if (later.length) await code.command("Arbor: Schedules")
		else if (!(await code.window.has(button, "Schedules"))) await code.command("Notifications: Show Notifications")
		if (!later.length) await code.window.click(button, "Schedules")
		const page = await code.shows("By command")
		const all = await page.look("switch", undefined, "(found) => found.map(({ element, name }) => [name, element.checked ?? element.ariaChecked])")
		must(all.length === 3 && all.every(([, on]) => on === false || on === "false"), all)
		const text = await page.text()
		must(["daily", "By command", "off"].every((name) => text.includes(name)) && !/next/.test(text), text)
		await code.window.picture(join(OUT, "pictures/vscode-schedules.png"))
		await code.command("View: Close Editor")
		return `Off: ${all.map(([name]) => name.replace(/: on$/, "")).join(", ")}`
	})
	let movedOnce
	if (options.old) await step("What the old Arbor really left comes over, the user is told, and its files stay as they were", async () => {
		await news(/Arbor moved .*1 session\b.* over/)
		await code.window.picture(join(OUT, "pictures/vscode-told.png"))
		await wellMoved()
		await code.press("Something from before")
		await code.shows("An answer from before.")
		await code.command("View: Close Editor")
		untouched()
		movedOnce = record()
		return await code.told()
	})
	if (old) await step("All of the old Arbor's comes over, the user is told, and the old files stay as they were", async () => {
		await news(/Arbor moved .*3 sessions.* over/)
		await code.window.picture(join(OUT, "pictures/vscode-told.png"))
		await until("the project", async () => (await code.rows()).some((row) => row.includes("Hat shop")))
		await code.group("Hat shop")
		await until("a chat of the project", async () => (await code.rows()).some((row) => row.includes("Green hats")))
		await until("an old session", async () => (await code.rows()).some((row) => row.includes("The oldest of all")), 30_000)
		await wellMoved()
		await code.command("Arbor: Vault")
		await code.shows("old-shop/late")
		await code.command("View: Close Editor")
		must(old.same("after the move in VS Code"), "old files are others now")
		movedOnce = record()
	})
	if (later.length) await step("Nothing of the versions before is gone or another", () => {
		const now = tree(w.data)
		const other = kept.filter((line) => !now.includes(line) && !/\blogs?\b/.test(line))
		must(!other.some((line) => /^(sessions|vault|checkpoints|memory|extras)\b/.test(line) || /provider|project/.test(line)), other)
		return `Others now: ${other.join(" | ") || "none"}`
	})
	if (old || options.old) await note()
	if (first) await step("Back to before a message of 5.0.1, and forth again, to the byte", async () => {
		await code.press("Paint the hats")
		const page = await code.shows("The hats are blue.")
		await page.click("button", "This message")
		await page.click("item", "Restore both")
		await page.sees(/before the message "Paint the hats"/)
		await until("the way back", () => page.has("button", "Undo"))
		await code.window.picture(join(OUT, "pictures/vscode-back.png"))
		const said = (await page.text()).match(/The chat and the files are[^]*?(?=\nUndo)/)?.[0]
		must(JSON.stringify(files()) === JSON.stringify(begun.files), ["restored", files(), begun.files])
		await page.click("button", "Undo")
		await page.sees("The hats are blue.")
		await page.sees(/Undone: /)
		must(JSON.stringify(files()) === JSON.stringify(worked.files), ["undone", files(), worked.files])
		await code.command("View: Close Editor")
		return said
	})
	let user
	await step("A new session has a tab, takes a message, and its tab and row take its name", async () => {
		await code.command("Arbor: New Session")
		user = await code.user()
		w.server.script("Change the greeting", [{ calls: [edit("src/greet.js", "Hello", "Hallo")] }, { say: "It says Hallo now." }])
		await user.page.fill(WORDS.message, "Change the greeting")
		await user.page.key("Enter")
		await until("the row that waits", async () => (await code.rows()).some((row) => row.includes("Change the greeting")))
		must((await code.tabs()).some((tab) => tab.includes("Change the greeting")), await code.tabs())
	})
	await step("Its icon says that one waits, until it is answered on the page", async () => {
		const badge = () => code.window.run(`document.querySelector('.activitybar a[aria-label*="Arbor"]').closest(".action-item").querySelector(".badge-content")?.textContent`)
		await until("the 1 on the icon", async () => (await badge()) === "1")
		await wait(600)
		await user.page.click("button", WORDS.allow)
		await user.page.sees("It says Hallo now.")
		await until("no number on the icon", async () => !(await badge()))
		must(w.read("src/greet.js").includes("Hallo"), "the file")
	})
	await step("Save as a file, by VS Code's own box", async () => {
		const [page, file] = [await code.shows("It says Hallo now."), join(w.folder, "saved.md")]
		await page.click("button", "This session")
		await page.click("item", WORDS.saveChat)
		await until("the box", () => code.window.run("document.querySelector('.quick-input-widget')?.checkVisibility() && document.querySelector('.quick-input-widget input').value.endsWith('.md')"))
		const offered = await code.window.run("document.querySelector('.quick-input-widget input').value")
		await code.window.picture(join(OUT, "pictures/vscode-save.png"))
		await code.window.key("Control+a")
		await code.window.send("Input.insertText", { text: file })
		await wait(700)
		await code.window.key("Enter")
		const text = await until("the file", () => existsSync(file) && readFileSync(file, "utf8"))
		must(["Change the greeting", "It says Hallo now.", w.project].every((words) => text.toLowerCase().includes(words.toLowerCase())), text)
		return `Offered: ${offered.replace(w.folder, "")}`
	})
	await step("Before and after, side by side in VS Code", async () => {
		await user.page.click("button", /1 changed file/)
		await user.page.click(".line-row", /greet\.js/)
		await until("the two sides", () => code.window.run("Boolean(document.querySelector('.monaco-diff-editor')?.checkVisibility())"))
	})
	await step("Selected text goes from the editor into the message", async () => {
		await code.window.click(".monaco-diff-editor .modified .view-lines")
		await code.window.key("Control+a")
		await code.command("Arbor: Add to Message")
		const page = await code.tab()
		await until("the text in the message box", () => page.run(`[...document.querySelectorAll("textarea")].some((one) => one.value.includes("greet"))`))
	})
	await step("A schedule made on the page goes off, and its session is in the side bar", async () => {
		await code.command("Arbor: Schedules")
		const page = await code.shows("New schedule")
		w.server.script("Count the hats at its time", { say: "Three hats at its time." })
		await page.click("button", "New schedule")
		await page.fill("Name", "Hats")
		await page.fill("Message", "Count the hats at its time")
		await page.choose("When", /five fields/)
		await page.fill(/^Minute, hour/, "* * * * *")
		await page.sees(/Every minute/i)
		await code.window.picture(join(OUT, "pictures/vscode-schedule.png"))
		if (new Date().getSeconds() > 50) await wait(12_000)
		await page.click("button", "Save")
		await until("its session", async () => (await code.rows()).some((row) => row.includes("Hats, ")), 70_000)
		await page.sees(/Began Hats/)
		await page.click("switch", /^Hats/)
		await until("its request", () => w.server.of("Count the hats at its time").length)
		await code.press("Hats, ")
		await code.shows("Three hats at its time.")
		await code.window.picture(join(OUT, "pictures/vscode-went.png"))
		must(w.server.of("Count the hats at its time").length === 1, "it went off twice")
		while ((await code.tabs()).some((tab) => /^(Hats|Schedules)/.test(tab))) {
			await code.window.click(".tabs-container [role=tab]", /^(Hats|Schedules)/)
			await code.command("View: Close Editor")
			await wait(300)
		}
	})
	await step("A working session goes on without its tab, and another is beside it", async () => {
		await code.command("Arbor: New Session")
		const second = await code.user(user.page)
		w.server.script("Work without a tab", { say: "Done without anybody looking.", hold: "say" })
		await second.page.fill(WORDS.message, "Work without a tab")
		await second.page.key("Enter")
		await until("the held answer", () => w.server.holding())
		await code.command("View: Close Editor")
		w.server.release()
		await wait(1000)
		must(w.server.requests.at(-1).answered, "its request was broken off")
		await code.press("Work without a tab")
		await code.shows("Done without anybody looking.")
	})
	await step("Renamed in the side bar, by the keyboard", async () => {
		// The session is in front, so its row is marked; its chat has the keyboard.
		await code.command("Focus on Arbor View")
		const side = await code.side()
		await until("the keyboard on its row", () => side.run("document.activeElement.matches('[role=treeitem][aria-current=true]')"), 5000)
		await side.key("F2")
		await side.fill("The session's name", "Another name")
		await side.key("Enter")
		await until("the new name", async () => (await code.rows()).some((row) => row.includes("Another name")) && (await code.tabs()).some((tab) => tab.includes("Another name")))
	})
	await step("After the window is loaded again its tabs are there", async () => {
		const before = await code.tabs()
		const marked = async () => (await code.side())?.run("document.querySelector('[role=treeitem][aria-current=true]')?.textContent").catch(() => "")
		let unmarked = 0
		for (let time = 0; time < Number(options.reloads); time++) {
			await code.reload()
			await until("the same tabs", async () => { const now = await code.tabs(); return before.every((tab) => now.some((one) => one.split(",")[0] === tab.split(",")[0])) }, 30_000)
			await code.shows("Done without anybody looking.")
			await until("the mark", async () => (await marked())?.includes("Another name"), 5000).catch(() => unmarked++)
		}
		must(!unmarked, `The open session's row had no mark after ${unmarked} of ${options.reloads} times`)
		return `${options.reloads} times, the open session's row marked each time`
	})
	await step("After a restart the tabs come back with what was not sent", async () => {
		const page = await code.tab()
		await page.fill(WORDS.message, "Not sent yet")
		await wait(1000)
		const stands = `[...document.querySelectorAll("textarea")].some((one) => one.value === "Not sent yet")`
		must(await page.run(stands), "the message was gone before VS Code was closed")
		const before = await code.tabs()
		await code.quit()
		await code.start()
		await until("the same tabs", async () => { const now = await code.tabs(); return before.every((tab) => now.some((one) => one.split(",")[0] === tab.split(",")[0])) }, 30_000)
		const again = await code.shows("Done without anybody looking.")
		must(await again.run(stands), "the message is gone")
		must(!movedOnce || (record() === movedOnce && !/Arbor moved|don't run here/.test(await code.told())), "something was moved again")
		if (options.old) untouched()
		must(!old || old.same("after a second start of VS Code"), "old files are others now")
	})
	await step("What was typed 0.3 s before the window is closed is there afterwards", async () => {
		const kept = []
		for (let round = 1; round <= 3; round++) {
			const text = `Typed and closed at once, ${round}`
			await (await code.shows("Done without anybody looking.")).fill(WORDS.message, text)
			// Nobody closes a window sooner. Within a few ms the last letters may be lost.
			await wait(300)
			await code.quit()
			await code.start()
			const page = await code.shows("Done without anybody looking.")
			const stands = await until("the text", () => page.run(`[...document.querySelectorAll("textarea")].some((one) => one.value === ${JSON.stringify(text)})`), 5000).catch(() => false)
			kept.push(stands || (await page.run(`[...document.querySelectorAll("textarea")].map((one) => one.value).join(" | ")`)))
		}
		must(kept.every((one) => one === true), kept)
		return "3 of 3 times"
	})
	await step("What waited when VS Code was closed is shown as waiting, and goes in with the next message", async () => {
		const page = await code.shows("Done without anybody looking.")
		w.server.script("Work until it is closed", { say: "Cut off by the closing.", hold: "say" })
		await page.fill(WORDS.message, "Work until it is closed")
		await page.key("Enter")
		await until("the held answer", () => w.server.holding())
		await page.fill(WORDS.message, "This one waits")
		await page.key("Enter")
		await until("the empty message box", () => page.run(`[...document.querySelectorAll("textarea")].every((one) => !one.value)`))
		await page.sees("This one waits")
		const many = w.server.requests.length
		await code.quit()
		w.server.release()
		await code.start()
		const again = await code.shows("This one waits")
		await wait(3000)
		must(w.server.requests.length === many, "it began a turn by itself")
		await code.window.picture(join(OUT, "pictures/vscode-waits.png"))
		w.server.script("Go on after the closing", { say: "On with what waited." })
		await again.fill(WORDS.message, "Go on after the closing")
		await again.key("Enter")
		await again.sees("On with what waited.")
		const { raw } = w.server.requests.at(-1)
		must(raw.includes("This one waits") && raw.indexOf("This one waits") < raw.indexOf("Go on after the closing"), raw.slice(-600))
	})
	await step("A broken projects.json is named in the side bar, over the sessions, until it is mended", async () => {
		const file = join(w.data, "projects.json")
		const before = existsSync(file) ? readFileSync(file, "utf8") : null
		const side = async () => (await (await code.side())?.text().catch(() => "")) ?? ""
		// After a start VS Code may show its own files there.
		await mark()
		await until("the sessions", async () => (await side()).includes("Another name"))
		writeFileSync(file, '[ { "id": "slip" ')
		try {
			await until("its name in the side bar", async () => (await side()).includes("projects.json"), 15_000)
			must((await code.rows()).some((row) => row.includes("Another name")), await code.rows())
			await code.window.picture(join(OUT, "pictures/vscode-broken.png"))
			must(readFileSync(file, "utf8") === '[ { "id": "slip" ', "something was written to it")
		} finally {
			if (before === null) rmSync(file)
			else writeFileSync(file, before)
		}
		await until("the side bar without it", async () => !(await side()).includes("projects.json"), 15_000)
	})
	let second
	await step("A second window sees the same sessions, and what is said there is in the first one too", async () => {
		const other = join(w.folder, "other")
		mkdirSync(other, { recursive: true })
		second = await code.another(other)
		await code.bar(second)
		const seen = await until("the sessions in it", async () => (await code.rows(second)).some((row) => row.includes("Another name")), 20_000).catch(() => null)
		await second.picture(join(OUT, "pictures/vscode-second-window.png"))
		must(seen, ["the sessions in it", await code.rows(second)])
		await code.press("Another name", { window: second })
		const page = await code.tab(second)
		await page.sees("Done without anybody looking.")
		w.server.script("Said in the other window", { say: "Heard in both windows." })
		await page.fill(WORDS.message, "Said in the other window")
		await page.key("Enter")
		await page.sees("Heard in both windows.")
		await second.picture(join(OUT, "pictures/vscode-second-window.png"))
		await code.shows("Heard in both windows.")
	})
	const [KEY, NEXT] = ["made-up-key-2233", "made-up-key-2244"]
	let willow = await startServer({ key: KEY, models: ["willow-one", "willow-two"] })
	let settings, session
	const at = () => new URL(willow.origin).host
	const saved = (page) => until("the form closed", async () => !(await page.has("dialog")), 20_000)
	const rows = (page) => page.look("row", undefined, "(found) => found.map(({ name }) => name)")
	const models = async () => {
		await session.click("choice", /^Model/)
		await wait(300)
		const text = await session.look("[role=listbox]", undefined, "(found) => found.map(({ element }) => element.innerText).join('\\n')")
		await code.window.picture(join(OUT, `pictures/vscode-models-${text.includes("Willow wood") ? "after" : "before"}.png`))
		return text
	}
	await step("Two providers of one name are told apart by their address", async () => {
		await code.command("Arbor: New Session")
		await code.shows("Tasks to try")
		await code.command("Arbor: Settings")
		await code.shows("Add one")
		await code.command("View: Move Editor into Next Group")
		settings = await code.shows("Add one")
		session = await code.shows("Tasks to try")
		const name = (await rows(settings)).map((row) => /^(.+?)http/.exec(row)?.[1]).find(Boolean)
		await settings.click("button", "Add one")
		await settings.choose(/^Provider/, "Another server")
		await settings.fill(/address/i, willow.url)
		await settings.fill(/key/i, KEY)
		const proposed = await settings.look("textbox", "Name", "([one]) => one?.element.value ?? 'no field for it'")
		if (await settings.has("textbox", "Name")) await settings.fill("Name", name)
		await settings.click("button", "Save")
		await saved(settings)
		const text = await models()
		await session.click("option", "willow-one")
		must([w.server, willow].every(({ origin }) => text.includes(`${name}, ${new URL(origin).host}`)), text)
		return `Proposed: "${proposed}". Shown: ${(await rows(settings)).filter((row) => row.includes("http")).join(" | ")}`
	})
	await step("Its server goes to another address: a failure leads to its settings, no old key goes there, and Try again goes on", async () => {
		await willow.close()
		await session.fill(WORDS.message, "Is the willow there")
		await session.key("Enter")
		await until("Try again", () => session.has("button", "Try again"), 60_000)
		const lag = async (what, test) => {
			const from = Date.now()
			await until(what, async () => test((await code.rows()).find((row) => row.includes("Is the willow there")) ?? ""), 5000)
			return `${what} after ${((Date.now() - from) / 1000).toFixed(1)} s`
		}
		const failed = await lag("its row failed", (row) => /failed/i.test(row))
		await code.window.picture(join(OUT, "pictures/vscode-again.png"))
		willow = await startServer({ key: NEXT, models: ["willow-one", "willow-two"] })
		willow.script("Is the willow there", { say: "It stands by the water." })
		await session.click("button", /^Settings of /)
		await session.fill(/address/i, willow.url)
		await session.click("button", "Save")
		await until("a word about the key", async () => /key/i.test(await session.look("[role=alert]", undefined, "(found) => found.map(({ name }) => name).join()")), 20_000)
		must(!willow.keys.has(KEY), "the old key went to the new address")
		await code.window.picture(join(OUT, "pictures/vscode-key.png"))
		await session.fill(/key/i, NEXT)
		await session.click("[type=submit]")
		await saved(session)
		await session.click("button", "Try again")
		await session.sees("It stands by the water.", 30_000)
		const rests = await lag("its row at rest", (row) => !/failed|works/i.test(row))
		must(!willow.keys.has(KEY) && ![...w.server.keys].some((key) => [KEY, NEXT].includes(key)), [[...willow.keys], [...w.server.keys]])
		return `${failed}, ${rests}`
	})
	await step("A provider changed in the second window is another at once in the first one", async () => {
		const before = await code.tab(second)
		await code.command("Arbor: Settings", second)
		const page = await code.tab(second, before)
		await page.sees("Add one", 30_000)
		willow.models.push("willow-three")
		willow.key = "made-up-key-2255"
		await until("its row", async () => (await rows(page)).some((row) => row.includes(at())))
		await page.click("row", (await rows(page)).find((row) => row.includes(at())))
		await page.fill("Name", "Willow wood")
		await page.fill(/key/i, willow.key)
		await page.click("button", "Save")
		await saved(page)
		await wait(1000)
		const text = await models()
		await session.key("Escape")
		must(text.includes("Willow wood") && text.includes("willow-three"), text)
		willow.script("Is it still there", { say: "It still stands." })
		await session.fill(WORDS.message, "Is it still there")
		await session.key("Enter")
		await session.sees("It still stands.")
	})
	await step("Nothing went wrong unseen", async () => {
		must(!willow.complaints.length && !willow.breaks.length, [willow.complaints, willow.breaks])
		must(!w.server.complaints.length && !w.server.breaks.length, [w.server.complaints, w.server.breaks])
		const real = w.realServer() ?? (options.old && w.realServer(join(data(), "settings/cline_mcp_settings.json")))
		must(!real, real)
		const said = await code.told()
		must(!/arbor/i.test(said) || options.old || old, said)
		const logs = join(code.profile, "logs")
		const wrong = readdirSync(logs, { recursive: true }).filter((file) => file.endsWith(".log")).flatMap((file) => readFileSync(join(logs, file), "utf8").split("\n"))
			.filter((line) => /\[error\].*arbor|arbor\.arbor failed/i.test(line))
		must(!wrong.length, wrong.join("\n"))
		const hosts = readdirSync(logs, { recursive: true }).filter((file) => /exthost\d*\.log$/.test(file))
		// When it ends, VS Code's own extensions are cut off in the middle of a call.
		const entries = hosts.flatMap((file) => readFileSync(join(logs, file), "utf8").split(/(?=Extension host with pid \d+ started)/)).flatMap((run) => {
			const [works, ends = ""] = run.split("Extension host terminating")
			const split = (text) => text.split(/\n(?=\d{4}-)/).filter((entry) => /\[error\]/i.test(entry))
			return [...split(works), ...split(ends).filter((entry) => /arbor\.arbor/i.test(entry))]
		})
		const others = entries.map((entry) => entry.slice(0, 400))
		must(hosts.length && !others.length, `${hosts.length} logs of the extension host: ${others.join("\n")}`)
		return `${hosts.length} logs of the extension host without an error`
	})
} finally {
	if (code.child) {
		await code.quit()
		await step("No key of a provider lies open in a file", () => {
			const open = tree(w.data).map((line) => join(w.data, line.replace(/( \S+)? \S+$/, ""))).filter((file) => existsSync(file) && statSync(file).isFile() && /made-up-key-/.test(readFileSync(file, "latin1")))
			must(!open.length, open)
		})
		await step("Nothing of it is left running, and none of its windows was ever in front of the user's", async () => {
			must(!code.front, `In front ${code.front} times`)
			// A git that hangs as it is started has its console beside it.
			const others = code.ended.filter((what) => !/^(git|conhost)\.exe/.test(what))
			must(!others.length, `Had to be ended: ${others.join(" | ")}`)
			await w.end()
			await until("the end of its folder", () => { try { rmSync(w.folder, { recursive: true, force: true }) } catch {} return !existsSync(w.folder) }, 5000)
			return code.ended.length ? `Gits of VS Code's that had to be ended: ${code.ended.join(" | ")}` : "All of it had ended by itself"
		})
	}
	await w.end()
	const good = w.checks.filter(({ ok }) => ok).length
	for (const { what, detail } of w.checks.filter(({ ok }) => !ok)) console.log(`✗ ${what}: ${detail}`)
	console.log(`\n${good} of ${w.checks.length} passed. Pictures: .tools/whole/pictures`)
	process.exit(good === w.checks.length ? 0 : 1)
}
