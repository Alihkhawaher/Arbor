/**
 * Drives the installed VS Code with a profile, extensions and a home of its own: windows, commands, the side bar, and Arbor's page in a tab.
 * Its windows are on a desktop of their own (`desktop.ps1`): nobody sees them, and none takes the focus from who works at the computer.
 */

import { execFileSync, spawn } from "node:child_process"
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs"
import { userInfo } from "node:os"
import { join, relative, resolve } from "node:path"
import { createInterface } from "node:readline"
import { PageHand } from "./hand.mjs"
import { Devtools, Page, until, wait } from "./page.mjs"
import { OUT, withoutTheirApps } from "./world.mjs"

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
	/** Where it stands still: what is still being loaded pushes it about, and nobody clicks that fast. */
	async place(role, name) {
		for (let [before, tries] = [null, 0]; ; tries++) {
			const now = await super.place(role, name)
			if (!now || (before && (tries > 40 || (now.x === before.x && now.y === before.y)))) return now
			before = now
			await wait(50)
		}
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

export const must = (ok, what) => { if (!ok) throw new Error(typeof what === "string" ? what : JSON.stringify(what)) }

/** Finds the frames of pages in VS Code's window: those in tabs, or the one in the side bar. */
const frames = (side) => `[...document.querySelectorAll("iframe.webview.ready")].filter((one) => one.src.includes("purpose=webviewView") === ${side} && one.checkVisibility({ visibilityProperty: true }) && one.getBoundingClientRect().width > 50).map((one) => one.name)`

const DESKTOP = resolve(import.meta.dirname, "desktop.ps1")
// Where nobody looks, it draws all the same.
const QUIET = ["--disable-features=CalculateNativeWinOcclusion", "--disable-backgrounding-occluded-windows", "--disable-renderer-backgrounding", "--disable-workspace-trust", "--skip-welcome", "--skip-release-notes", "--disable-updates", "--disable-crash-reporter"]

/**
 * The installed VS Code, with everything of its own in the world's folder. `exe`: the folder it is installed in; `settings`: more of its settings.
 * `usual`: with the profile and the extensions of whoever is signed in, for a computer that nobody uses.
 */
export class Code {
	/** How often one of its windows was found in front of the user's, and what had to be ended because it didn't end by itself. */
	front = 0
	ended = []
	/** What ran under it, by process id: { name, parent, at, ended }. One that is over within a tenth of a second may be missing. */
	programs = new Map()
	sides = new Map()

	constructor(world, { exe = "C:/Program Files/Microsoft VS Code", settings = {}, usual = false } = {}) {
		Object.assign(this, { world, exe, usual })
		this.profile = usual ? join(process.env.APPDATA, "Code") : join(world.folder, "vscode")
		this.extensions = usual ? join(world.home, ".vscode/extensions") : join(world.folder, "extensions")
		mkdirSync(join(this.profile, "User"), { recursive: true })
		writeFileSync(join(this.profile, "User/settings.json"), JSON.stringify({
			"chat.disableAIFeatures": true, "telemetry.telemetryLevel": "off", "update.mode": "none", "extensions.autoUpdate": false, "extensions.autoCheckUpdates": false,
			"window.dialogStyle": "custom", "files.simpleDialog.enable": true, "workbench.startupEditor": "none", "git.openRepositoryInParentFolders": "never", "window.restoreWindows": "all", "workbench.secondarySideBar.defaultVisibility": "hidden",
			// It would fetch types from npm.
			"typescript.disableAutomaticTypeAcquisition": true, "js/ts.tsserver.automaticTypeAcquisition.enabled": false, ...settings,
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

	/** What VS Code and all under it get. Where nobody works, the programs may be those that are installed. */
	env() {
		return this.usual ? this.world.env() : withoutTheirApps(this.world.env())
	}

	/** VS Code's own command line. It opens no window. */
	ask(...words) {
		// cmd.exe takes the outer quotes away, and what is in them as it stands.
		const line = [join(this.exe, "bin/code.cmd"), ...words, ...this.place].map((word) => `"${word}"`).join(" ")
		return execFileSync("cmd.exe", ["/d", "/s", "/c", `"${line}"`], { env: this.env(), encoding: "utf8", timeout: 90_000, windowsHide: true, windowsVerbatimArguments: true })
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
	 * A small extension with Arbor's name says which home and folders VS Code gives it, and puts `key` where the old Arbor had its vault's.
	 * Nothing of Arbor's may run before: with the real home it would work on the user's own data.
	 */
	async standIn(key) {
		const [folder, said] = [join(this.world.folder, "stand-in"), join(this.world.folder, "stand-in.json")]
		mkdirSync(folder)
		writeFileSync(join(folder, "package.json"), JSON.stringify({ name: "arbor", publisher: "arbor", version: "4.1.2999", engines: { vscode: "^1.101.0" }, main: "./index.js", activationEvents: ["onStartupFinished"] }))
		writeFileSync(join(folder, "index.js"), `exports.activate = async ({ secrets, globalStorageUri }) => {
			const key = ${JSON.stringify(key ?? null)}
			if (key) await secrets.store("arbor.vault.key", key)
			const said = { home: require("os").homedir(), local: process.env.LOCALAPPDATA, roaming: process.env.APPDATA, storage: globalStorageUri.fsPath, kept: !key || (await secrets.get("arbor.vault.key")) === key }
			require("fs").writeFileSync(${JSON.stringify(said)}, JSON.stringify(said))
		}`)
		await this.start(`--extensionDevelopmentPath=${folder}`)
		const { home, local, roaming, storage, kept } = await until("the stand-in's word", () => existsSync(said) && JSON.parse(readFileSync(said, "utf8")), 60_000)
		await this.quit()
		const same = (one, other) => one.toLowerCase() === other.toLowerCase()
		must(same(home, this.world.home) && same(local ?? "", this.world.env().LOCALAPPDATA) && same(roaming ?? "", this.world.env().APPDATA) && same(storage, this.storage) && kept, { home, local, roaming, storage, kept })
	}

	/** Its program with these words, on the desktop that nobody sees. */
	run(...words) {
		const child = spawn("powershell.exe", ["-NoProfile", "-ExecutionPolicy", "Bypass", "-File", DESKTOP, "arbor-try-out", join(this.exe, "Code.exe"), ...this.place, ...QUIET, ...words],
			{ env: this.env(), stdio: ["ignore", "pipe", "inherit"], windowsHide: true })
		createInterface({ input: child.stdout }).on("line", (text) => {
			const [, at, id, parent, name] = /^Began: (\d+) (\d+) (\d+) (.*)/.exec(text) ?? [], [, end, gone] = /^Ended: (\d+) (\d+)/.exec(text) ?? []
			if (id) this.programs.set(Number(id), { name, parent: Number(parent), at: Number(at) })
			if (gone && this.programs.has(Number(gone))) this.programs.get(Number(gone)).ended = Number(end)
			this.front += Number(/^In front: (\d+)/.exec(text)?.[1] ?? 0)
			const left = /^Left: (.*)/.exec(text)?.[1]
			if (left) this.ended.push(left.slice(0, 200).trim())
		})
		return child
	}

	/** Without folders it opens what was open. */
	async start(...folders) {
		const begun = Date.now()
		this.child = this.run("--remote-debugging-port=0", ...folders)
		this.devtools = await until("VS Code's debugging port", () => Devtools.of(this.profile, 1000).catch(() => null), 60_000)
		this.window = await this.windowOf()
		return Date.now() - begun
	}

	/** One more window beside the first. */
	async another(folder) {
		const { targetId } = this.window
		this.run("--new-window", folder)
		return this.windowOf([targetId])
	}

	async reload() {
		await this.window.run("window.arborOld = true")
		await this.command("Developer: Reload Window")
		await until("the window loaded again", () => this.window.run("!window.arborOld && Boolean(document.querySelector('.activitybar .action-item'))").catch(() => false), 60_000)
	}

	async windowOf(not = []) {
		const target = await until("a window of VS Code", async () => (await this.devtools.send("Target.getTargets")).targetInfos
			.find(({ type, url, targetId }) => type === "page" && url.includes("workbench") && !not.includes(targetId)), 60_000)
		const window = await this.devtools.attach(target.targetId)
		// To it, it is in front, as it would be where a user looks.
		await window.send("Emulation.setFocusEmulationEnabled", { enabled: true })
		await until("its side bar's icons", () => window.run("Boolean(document.querySelector('.activitybar .action-item'))").catch(() => false), 60_000)
		return window
	}

	async command(title, window = this.window) {
		// A page that had the keyboard may take it back once more: what is typed then would go into its message.
		const ready = () => window.run("document.hasFocus() && document.activeElement?.matches('.quick-input-widget input')")
		const opened = () => until("the command palette", async () => (await ready()) && (await wait(150), ready()), 3000)
		// At a first start VS Code lays Arbor's walkthrough over everything, which closes it once.
		for (let tries = 0; ; tries++) {
			await window.key("F1")
			if (await opened().catch((error) => { if (tries === 4) throw error })) break
			await window.key("Escape")
		}
		await window.send("Input.insertText", { text: title })
		// A list that was closed keeps its rows, unseen.
		await until(`the command "${title}"`, () => window.run(`[...document.querySelectorAll(".quick-input-list .monaco-list-row")].some((row) => row.checkVisibility() && row.ariaLabel?.includes(${JSON.stringify(title)}))`))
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
		const inFront = async () => (await this.inSight(window)).find((id) => id !== not?.id)
		// In a tab's first moments VS Code may put another frame in the place of the first.
		return until("a tab with a page", async () => {
			const id = await inFront()
			return id && this.pageOf(id, window).catch((error) => { if (!/gone|not found|No target|the tab's frame/.test(error.message)) throw error })
		}, 30_000)
	}
	/** Not long: a frame that VS Code has just put another in the place of never comes, and who asks looks again. */
	async pageOf(id, window = this.window) {
		const target = await until("the tab's frame", async () => (await this.devtools.send("Target.getTargets")).targetInfos.find(({ url }) => url.includes(`id=${id}`)), 3000)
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

	/** The pages in sight: one, or one in each part of a divided window. */
	inSight(window = this.window) {
		return window.run(frames(false))
	}

	/** Arbor's page in the side bar; null when there is none in sight, or a tree as up to 5.0.7. */
	async side(window = this.window) {
		const [id] = await window.run(frames(true)).catch(() => [])
		if (!id) return null
		const kept = this.sides.get(window)
		if (kept?.id === id && (await kept.run("true").catch(() => false))) return kept
		const page = await this.pageOf(id, window).catch(() => null)
		if (page) this.sides.set(window, page)
		return page
	}

	/** Shows Arbor's side bar. A press on the icon of what is shown already would hide it. */
	async bar(window = this.window) {
		const icon = '.activitybar a[aria-label*="Arbor"]'
		await until("Arbor's icon", () => window.has(icon), 30_000)
		const shown = () => window.run(`Boolean(document.querySelector('.activitybar .checked a[aria-label*="Arbor"]')) && document.querySelector(".part.sidebar").getBoundingClientRect().width > 50`)
		// After "Reload Window" it comes back by itself, a moment after its icon.
		for (let tries = 0; !(await until("the side bar", shown, 2000).catch(() => false)); tries++) {
			must(tries < 3, "Arbor's side bar doesn't open")
			await window.click(icon)
		}
	}

	/** Presses on a session or project in the side bar; `nth`: one of several that have this name. */
	async press(name, { window = this.window, nth = 0, most, button = "left" } = {}) {
		const [page, { x, y }] = await until(`the row "${name}" in the side bar`, async () => {
			const page = (await this.side(window)) ?? window
			const at = await page.look(page === window ? ".sidebar [role=treeitem]" : "[role=treeitem]", name, `(found) => {
				const one = found[${nth}]?.element
				one?.scrollIntoView({ block: "nearest" })
				const box = (one?.querySelector(".title, .label-name") ?? one)?.getBoundingClientRect()
				return box && { x: box.left + Math.min(20, box.width / 2), y: box.top + box.height / 2 }
			}`).catch(() => null)
			return at && [page, await page.shift(at)]
		}, most).catch(async (error) => { throw new Error(`${error.message}; there are: ${(await this.rows(window)).slice(0, 40).join(" | ")}`) })
		for (const type of ["mouseMoved", "mousePressed", "mouseReleased"]) await window.input("Mouse", { type, x, y, button: type === "mouseMoved" ? "none" : button, clickCount: 1 })
		await page.drawn()
	}

	/** The tab in sight that has this, once there is one. */
	shows(text) {
		return until(`a tab with "${text}"`, async () => {
			for (const id of await this.inSight()) {
				// While a window is loaded VS Code still changes the frames about.
				const page = await this.pageOf(id).catch(() => null)
				const all = await page?.text().catch(() => null)
				if (all && (text instanceof RegExp ? text.test(all) : all.includes(text))) return page
			}
		}, 30_000)
	}

	/** Opens a closed project, or a session with others under it. */
	async group(name, window = this.window) {
		const side = await this.side(window)
		if (side) return void ((await side.has("[role=treeitem][aria-expanded=false]", name)) && (await side.look("[role=treeitem][aria-expanded=false]", name, "([one]) => one.element.querySelector('.fold').click()")))
		const closed = `[...document.querySelectorAll(".sidebar [role=treeitem][aria-expanded=false]")].some((row) => row.textContent.includes(${JSON.stringify(name)}))`
		if (await window.run(closed)) await window.click(".sidebar [role=treeitem] .label-name", name)
	}

	/** Its rows that are drawn: what a screen reader says of each, and what stands there. */
	async rows(window = this.window) {
		const side = await this.side(window)
		return (side ?? window).run(`[...document.querySelectorAll("${side ? "" : ".sidebar "}[role=treeitem]")].map((row) => row.ariaLabel + " | " + row.textContent)`).catch(() => [])
	}
	tabs(window = this.window) {
		return window.run(`[...document.querySelectorAll(".tabs-container [role=tab]")].map((tab) => tab.ariaLabel)`)
	}

	/** Closes it, and waits until all that it began is over. VS Code's git part may leave gits that wait for ever: `desktop.ps1` ends them. */
	async quit() {
		if (this.child.exitCode !== null) return
		const gone = new Promise((done) => this.child.once("exit", done))
		this.devtools?.send("Browser.close").catch(() => {})
		if (await Promise.race([gone.then(() => true), wait(25_000)])) return
		this.ended.push("VS Code itself")
		this.child.kill()
		await gone
	}

	/** What VS Code's messages say right now. */
	told() {
		return this.window.run(`[...document.querySelectorAll(".notification-list-item-message")].map((one) => one.textContent).join(" | ")`)
	}
}
