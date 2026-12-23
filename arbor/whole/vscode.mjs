/**
 * The package in the installed VS Code, with a profile, extensions, home and project of its own: what VS Code adds to the page.
 * It opens windows, so only when nobody works at the computer: node arbor/whole/vscode.mjs <new.vsix> [--moved | --old <vsix>] [--over <vsix>] [--hold file]
 * With `--moved` a made-up old Arbor's data is in `.cline` of the home, with its vault's key where VS Code keeps such. With `--old` the
 * Arbor before this one really runs first; `--folder .cline` when it is one that had its data there (up to 4.1.3001).
 * `--over`: this package is installed before, without being started, and the new one is installed over it.
 */

import { execFileSync, spawn } from "node:child_process"
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs"
import { constants, setPriority, userInfo } from "node:os"
import { dirname, join, relative, resolve } from "node:path"
import { parseArgs } from "node:util"
import { edit } from "./calls.mjs"
import { PageHand, WORDS } from "./hand.mjs"
import { Devtools, Page, until, wait } from "./page.mjs"
import { home } from "./scenarios/moved.mjs"
import { build, OUT, World } from "./world.mjs"

const { values: options, positionals: [vsix] } = parseArgs({ allowPositionals: true, options: { old: { type: "string" }, folder: { type: "string", default: ".arbor" }, moved: { type: "boolean" }, over: { type: "string" }, hold: { type: "string" }, code: { type: "string", default: "C:/Program Files/Microsoft VS Code" } } })
if (!vsix) throw new Error("Which package? node arbor/whole/vscode.mjs <file.vsix>")
setPriority(constants.priority.PRIORITY_BELOW_NORMAL)
while (options.hold && existsSync(options.hold)) await wait(5000)

/** Arbor's page in a tab: a frame in a frame of VS Code's window, which has the mouse and the keys. */
class TabPage extends Page {
	contexts = new Map()

	heard(method, params) {
		if (method === "Runtime.executionContextCreated") this.contexts.set(params.context.auxData.frameId, params.context.id)
		if (method === "Runtime.executionContextsCleared") this.contexts.clear()
		super.heard(method, params)
	}
	async run(expression) {
		const { frameTree: { childFrames = [] } } = await this.send("Page.getFrameTree")
		const contextId = this.contexts.get(childFrames[0]?.frame.id)
		if (!contextId) throw new Error("The tab's page isn't there yet.")
		const { result, exceptionDetails } = await this.send("Runtime.evaluate", { expression, contextId, awaitPromise: true, returnByValue: true })
		if (exceptionDetails) throw new Error(exceptionDetails.exception?.description ?? exceptionDetails.text)
		return result.value
	}
	async shift({ x, y }) {
		const corner = await this.window.run(`(() => { const at = document.querySelector('iframe[name="${this.id}"]').getBoundingClientRect(); return { x: at.left, y: at.top } })()`)
		return { x: x + corner.x, y: y + corner.y }
	}
	input(what, params) {
		return this.window.input(what, params)
	}
	send(method, params) {
		return method === "Input.insertText" || method === "Page.captureScreenshot" ? this.window.send(method, params) : super.send(method, params)
	}
}

const QUIET = ["--disable-workspace-trust", "--skip-welcome", "--skip-release-notes", "--disable-updates", "--disable-crash-reporter"]

class Code {
	constructor(world) {
		this.world = world
		this.profile = join(world.folder, "vscode")
		this.extensions = join(world.folder, "extensions")
		mkdirSync(join(this.profile, "User"), { recursive: true })
		writeFileSync(join(this.profile, "User/settings.json"), JSON.stringify({
			"chat.disableAIFeatures": true, "telemetry.telemetryLevel": "off", "update.mode": "none", "extensions.autoUpdate": false, "extensions.autoCheckUpdates": false,
			"window.dialogStyle": "custom", "workbench.startupEditor": "none", "git.openRepositoryInParentFolders": "never", "window.restoreWindows": "all", "workbench.secondarySideBar.defaultVisibility": "hidden",
		}))
		this.storage = join(this.profile, "User/globalStorage/arbor.arbor")
		this.place = [`--user-data-dir=${this.profile}`, `--extensions-dir=${this.extensions}`]
	}

	/** Every place it works in is in this try-out's own folder, and none is one of the user's. */
	apart() {
		const { folder, home, data, project, env } = { ...this.world, env: this.world.env() }
		const places = [this.profile, this.extensions, this.storage, home, data, project, join(home, ".cline"), env.USERPROFILE, env.HOME, env.APPDATA, env.LOCALAPPDATA, env.TEMP]
		const inside = (place, one) => `${resolve(place)}\\`.toLowerCase().startsWith(`${resolve(one)}\\`.toLowerCase())
		const theirs = [".arbor", ".cline", ".vscode", "AppData"].map((name) => join(userInfo().homedir, name))
		for (const place of places) must(inside(place, folder) && inside(folder, OUT) && !theirs.some((one) => inside(place, one)), place)
		must(!Object.keys(env).some((name) => /^(ARBOR|CLINE|VSCODE)/i.test(name)), "the environment names something of the user's")
		return `All in ${relative(process.cwd(), folder)}`
	}

	/** VS Code's own command line. It opens no window. */
	ask(...words) {
		// cmd.exe takes the outer quotes away, and what is in them as it stands.
		const line = [join(options.code, "bin/code.cmd"), ...words, ...this.place].map((word) => `"${word}"`).join(" ")
		return execFileSync("cmd.exe", ["/d", "/s", "/c", `"${line}"`], { env: this.world.env(), encoding: "utf8", windowsHide: true, windowsVerbatimArguments: true })
	}
	install(file) {
		const { version } = /-(?<version>\d+\.\d+\.\d+)\.vsix$/.exec(file)?.groups ?? {}
		const said = this.ask("--install-extension", resolve(file), "--force")
		must(/successfully installed/.test(said), said)
		const all = this.ask("--list-extensions", "--show-versions").split(/\s+/).filter((line) => /^arbor\./i.test(line))
		must(all.length === 1 && (!version || all[0] === `arbor.arbor@${version}`), all)
		return all[0]
	}

	/**
	 * A small extension with Arbor's name says which home and folder VS Code gives it, and puts `key` where the old Arbor had its vault's.
	 * Nothing of Arbor's may run before: with the real home it would work on the user's own data.
	 */
	async standIn(key) {
		const [folder, said] = [join(this.world.folder, "stand-in"), join(this.world.folder, "stand-in.json")]
		mkdirSync(folder)
		writeFileSync(join(folder, "package.json"), JSON.stringify({ name: "arbor", publisher: "arbor", version: "4.1.2999", engines: { vscode: "^1.101.0" }, main: "./index.js", activationEvents: ["onStartupFinished"] }))
		writeFileSync(join(folder, "index.js"), `exports.activate = async ({ secrets, globalStorageUri }) => {
			const key = ${JSON.stringify(key ?? null)}
			if (key) await secrets.store("arbor.vault.key", key)
			const said = { home: require("os").homedir(), storage: globalStorageUri.fsPath, kept: !key || (await secrets.get("arbor.vault.key")) === key }
			require("fs").writeFileSync(${JSON.stringify(said)}, JSON.stringify(said))
		}`)
		await this.start(`--extensionDevelopmentPath=${folder}`)
		const { home, storage, kept } = await until("the stand-in's word", () => existsSync(said) && JSON.parse(readFileSync(said, "utf8")), 60_000)
		await this.quit()
		const same = (one, other) => one.toLowerCase() === other.toLowerCase()
		must(same(home, this.world.home) && same(storage, this.storage) && kept, { home, storage, kept })
	}

	/** Without folders it opens what was open. */
	async start(...folders) {
		const begun = Date.now()
		this.child = spawn(join(options.code, "Code.exe"), [...this.place, ...QUIET, "--remote-debugging-port=0", ...folders], { env: this.world.env(), stdio: "ignore" })
		this.devtools = await until("VS Code's debugging port", () => Devtools.of(this.profile, 1000).catch(() => null), 60_000)
		this.window = await this.windowOf()
		return Date.now() - begun
	}

	async windowOf(not = []) {
		const target = await until("a window of VS Code", async () => (await this.devtools.send("Target.getTargets")).targetInfos
			.find(({ type, url, targetId }) => type === "page" && url.includes("workbench") && !not.includes(targetId)), 60_000)
		const window = await this.devtools.attach(target.targetId)
		await until("its side bar's icons", () => window.run("Boolean(document.querySelector('.activitybar .action-item'))").catch(() => false), 60_000)
		return window
	}

	async command(title, window = this.window) {
		await window.key("F1")
		await until("the command palette", () => window.run("Boolean(document.querySelector('.quick-input-widget input')?.checkVisibility())"))
		await window.send("Input.insertText", { text: title })
		await until(`the command "${title}"`, () => window.run(`[...document.querySelectorAll(".quick-input-list .monaco-list-row")].some((row) => row.ariaLabel?.includes(${JSON.stringify(title)}))`))
		await window.key("Enter")
	}

	/** Types into VS Code's own box. */
	async enter(text, window = this.window) {
		await until("a box to type in", () => window.run("Boolean(document.querySelector('.quick-input-widget input, .monaco-inputbox input')?.checkVisibility())"))
		await window.key("Control+a")
		await window.send("Input.insertText", { text })
		await window.key("Enter")
	}

	/** Arbor's page in the tab that is in front; `not`: the page that is there until now. */
	async tab(window = this.window, not = null) {
		const id = await until("a tab with a page", () => window.run(`[...document.querySelectorAll("iframe.webview.ready")].find((one) => one.checkVisibility({ visibilityProperty: true }) && one.getBoundingClientRect().width > 50 && one.name !== ${JSON.stringify(not?.id ?? "")})?.name`), 20_000)
		const target = await until("the tab's frame", async () => (await this.devtools.send("Target.getTargets")).targetInfos.find(({ url }) => url.includes(`id=${id}`)))
		const { sessionId } = await this.devtools.send("Target.attachToTarget", { targetId: target.targetId, flatten: true })
		const page = Object.assign(new TabPage(this.devtools, sessionId, target.targetId), { window, id })
		await Promise.all([page.send("Page.enable"), page.send("Runtime.enable")])
		await page.loaded()
		return page
	}

	/** A user at this tab, who knows nothing but what stands on the page. */
	async user(not) {
		const user = new PageHand(this.world)
		user.page = await this.tab(this.window, not)
		return user
	}

	/** The tab in front, once it has this. */
	shows(text) {
		return until(`a tab with "${text}"`, async () => {
			const page = await this.tab()
			return (await page.text()).includes(text) && page
		}, 30_000)
	}

	/** Opens a closed group in the side bar. */
	async group(name, window = this.window) {
		const closed = `[...document.querySelectorAll(".sidebar [role=treeitem][aria-expanded=false]")].some((row) => row.textContent.includes(${JSON.stringify(name)}))`
		if (await window.run(closed)) await window.click(".sidebar [role=treeitem] .label-name", name)
	}

	rows(window = this.window) {
		return window.run(`[...document.querySelectorAll(".sidebar [role=treeitem]")].map((row) => row.ariaLabel + " | " + row.textContent)`)
	}
	tabs(window = this.window) {
		return window.run(`[...document.querySelectorAll(".tabs-container [role=tab]")].map((tab) => tab.ariaLabel)`)
	}

	async quit() {
		const gone = new Promise((done) => this.child.once("exit", done))
		this.devtools.send("Browser.close").catch(() => {})
		await Promise.race([gone, wait(15_000)])
		this.end()
	}

	/** Ends what is left of it: programs begun since, with this try-out's own folder in their command line. Nothing else is touched. */
	end() {
		const script = `Get-CimInstance Win32_Process -Filter "Name = 'Code.exe' or Name = 'node.exe'" | Where-Object { $_.CommandLine -and $_.CommandLine.Contains('${this.world.folder}\\') -and ([DateTimeOffset]$_.CreationDate).ToUnixTimeMilliseconds() -ge ${begun} } | ForEach-Object { Stop-Process -Id $_.ProcessId -Force -ErrorAction SilentlyContinue }`
		execFileSync("powershell.exe", ["-NoProfile", "-Command", script], { windowsHide: true })
	}

	/** What VS Code's messages say right now. */
	told() {
		return this.window.run(`[...document.querySelectorAll(".notification-list-item-message")].map((one) => one.textContent).join(" | ")`)
	}
}

const begun = Date.now()
const must = (ok, what) => { if (!ok) throw new Error(typeof what === "string" ? what : JSON.stringify(what)) }
mkdirSync(OUT, { recursive: true })
const built = await build(resolve(import.meta.dirname, "../../src"))
const w = await new World("vscode", built, { server: { key: "made-up-key-1123" } }).make({ start: false })
const code = new Code(w)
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
async function oldArbor() {
	const data = join(w.home, options.folder, "data")
	const put = (file, value) => {
		mkdirSync(dirname(join(data, file)), { recursive: true })
		writeFileSync(join(data, file), JSON.stringify(value))
	}
	const made = { id: "birch-small", name: "birch-small", contextWindow: 200_000, maxInputTokens: 190_000, maxTokens: 8000, capabilities: ["tools", "streaming"] }
	put("globalState.json", {
		welcomeViewCompleted: true, isNewUser: false, mode: "act", planModeApiProvider: "openai", actModeApiProvider: "openai", openAiBaseUrl: w.server.url,
		planModeOpenAiModelId: "birch-small", actModeOpenAiModelId: "birch-small",
	})
	put("secrets.json", { openAiApiKey: w.server.key })
	put("settings/models.json", { version: 1, providers: { "openai-compatible": { provider: { name: "Made up", baseUrl: w.server.url, defaultModelId: "birch-small" }, models: { "birch-small": made } } } })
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
	await page.sees("An answer from before.", 30_000)
	await wait(3000)
	await code.quit()
}

try {
	await step("None of its places is one of the user's", () => code.apart())
	if (!w.checks.at(-1).ok) throw new Error("Nothing is started without that.")
	await step("VS Code gives an extension the made-up home, and keeps its secrets", () => code.standIn(old?.key.toString("hex")))
	if (!w.checks.at(-1).ok) throw new Error("Nothing of Arbor's is started without that.")
	if (options.old) await step("The old Arbor does a task and leaves its data", oldArbor)
	if (options.over) await step("The Arbor before this one is installed", () => code.install(options.over))
	// Its first start was called off: it left nothing but a log.
	if (old) mkdirSync(join(w.data, "data/logs"), { recursive: true }), writeFileSync(join(w.data, "data/logs/arbor.log"), "Begun, and ended.\n")
	await step("The package is installed", () => code.install(vsix))
	if (!options.old && !old) {
		await w.start()
		w.provider = await w.addProvider({ key: w.server.key })
		await w.kill()
	}
	await step("VS Code starts with it, and Arbor's icon is there", async () => {
		await code.start(w.project)
		await code.window.click('.activitybar a[aria-label*="Arbor"]', undefined, { most: 30_000 })
		if (options.old) await until("the session from before", async () => (await code.rows()).some((row) => row.includes("Something from before")), 60_000)
	})
	const record = () => readFileSync(join(w.data, "moved.json"), "utf8")
	let movedOnce
	if (old) await step("All of the old Arbor's comes over, the user is told, and the old files stay as they were", async () => {
		await until("the message about it", async () => /Arbor moved .*3 sessions.* over/.test(await code.told()), 60_000)
		await code.window.picture(join(OUT, "pictures/vscode-told.png"))
		for (const name of ["Older", "Hat shop"]) await until(name, async () => (await code.rows()).some((row) => row.includes(name))), await code.group(name)
		await until("a chat of the project", async () => (await code.rows()).some((row) => row.includes("Green hats")))
		await until("an old session", async () => (await code.rows()).some((row) => row.includes("The oldest of all")), 30_000)
		const { finished, failed } = JSON.parse(record())
		must(finished && !failed.length, failed)
		await code.command("Arbor: Vault")
		await (await code.tab()).sees("old-shop/late", 30_000)
		await code.command("View: Close Editor")
		must(old.same("after the move in VS Code"), "old files are others now")
		movedOnce = record()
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
		await code.window.click(".sidebar [role=treeitem]", "Work without a tab")
		await code.shows("Done without anybody looking.")
	})
	await step("Renamed in the tree", async () => {
		// The session is in front, so its row is marked; its chat has the keyboard.
		await code.command("Focus on Sessions View")
		await code.window.key("F2")
		await code.enter("Another name")
		await until("the new name", async () => (await code.rows()).some((row) => row.includes("Another name")) && (await code.tabs()).some((tab) => tab.includes("Another name")))
	})
	await step("After the window is loaded again its tabs are there", async () => {
		const before = await code.tabs()
		await code.window.run("window.arborOld = true")
		await code.command("Developer: Reload Window")
		await until("the window loaded again", () => code.window.run("!window.arborOld && Boolean(document.querySelector('.activitybar .action-item'))").catch(() => false), 60_000)
		await until("the same tabs", async () => { const now = await code.tabs(); return before.every((tab) => now.some((one) => one.split(",")[0] === tab.split(",")[0])) }, 30_000)
		await code.shows("Done without anybody looking.")
	})
	await step("After a restart the tabs come back with what was not sent", async () => {
		const page = await code.tab()
		await page.fill(WORDS.message, "Not sent yet")
		await wait(1000)
		const before = await code.tabs()
		await code.quit()
		await code.start()
		await until("the same tabs", async () => { const now = await code.tabs(); return before.every((tab) => now.some((one) => one.split(",")[0] === tab.split(",")[0])) }, 30_000)
		const again = await code.shows("Done without anybody looking.")
		must(await again.run(`[...document.querySelectorAll("textarea")].some((one) => one.value === "Not sent yet")`), "the message is gone")
		must(!old || (record() === movedOnce && !/Arbor moved/.test(await code.told())), "something was moved again")
		must(!old || old.same("after a second start of VS Code"), "old files are others now")
	})
	await step("A second window sees the same sessions, and what is said there is in the first one too", async () => {
		const other = join(w.folder, "other")
		mkdirSync(other, { recursive: true })
		const first = code.window
		spawn(join(options.code, "Code.exe"), [...code.place, ...QUIET, "--new-window", other], { env: w.env(), stdio: "ignore" })
		const second = await code.windowOf([first.targetId])
		await second.click('.activitybar a[aria-label*="Arbor"]', undefined, { most: 30_000 })
		const seen = await until("the sessions in it", async () => (await code.rows(second)).some((row) => row.includes("Another name")), 20_000).catch(() => null)
		await second.picture(join(OUT, "pictures/vscode-second-window.png"))
		must(seen, ["the sessions in it", await code.rows(second)])
		await second.click(".sidebar [role=treeitem]", "Another name")
		const page = await code.tab(second)
		await page.sees("Done without anybody looking.")
		w.server.script("Said in the other window", { say: "Heard in both windows." })
		await page.fill(WORDS.message, "Said in the other window")
		await page.key("Enter")
		await page.sees("Heard in both windows.")
		await second.picture(join(OUT, "pictures/vscode-second-window.png"))
		await code.shows("Heard in both windows.")
	})
	await step("Nothing went wrong unseen", async () => {
		must(!w.server.complaints.length && !w.server.breaks.length, [w.server.complaints, w.server.breaks])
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
	await code.quit().catch(() => code.end())
	await w.end()
	const good = w.checks.filter(({ ok }) => ok).length
	for (const { what, detail } of w.checks.filter(({ ok }) => !ok)) console.log(`✗ ${what}: ${detail}`)
	console.log(`\n${good} of ${w.checks.length} passed. Pictures: .tools/whole/pictures`)
	process.exit(good === w.checks.length ? 0 : 1)
}
