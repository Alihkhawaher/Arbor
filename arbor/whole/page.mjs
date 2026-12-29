/** A page of Arbor in the installed Edge or Chrome, without a window, over its debugging port: found and used as a user does, by roles and words. */

import { spawn } from "node:child_process"
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs"
import { dirname, join } from "node:path"

export const wait = (ms) => new Promise((done) => setTimeout(done, ms))

/** What `test` gives as soon as it is something; an error that names `what` when that takes longer than `most` ms. */
export async function until(what, test, most = 20_000) {
	for (const end = Date.now() + most; ; await wait(15)) {
		const value = await test()
		if (value) return value
		if (Date.now() > end) throw new Error(`Not in ${most / 1000} s: ${what}`)
	}
}

const PLACES = [
	process.env.ARBOR_BROWSER,
	...["ProgramFiles(x86)", "ProgramFiles"].flatMap((root) =>
		["Microsoft/Edge/Application/msedge.exe", "Google/Chrome/Application/chrome.exe"].map((exe) => join(process.env[root] ?? "/none", exe))),
	"/usr/bin/microsoft-edge", "/usr/bin/google-chrome", "/usr/bin/chromium",
	"/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge", "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
]

/** The debugging port of a browser, or of VS Code: one connection for all its pages. */
export class Devtools {
	#last = 0
	#waiting = new Map()
	#hearers = new Map()

	/** Waits for the program that has this folder as its profile. */
	static async of(folder, most = 30_000) {
		const file = join(folder, "DevToolsActivePort")
		const [port, path] = await until(`a debugging port in ${folder}`, () => {
			const lines = existsSync(file) ? readFileSync(file, "utf8").split("\n") : []
			return lines.length > 1 && lines
		}, most)
		const devtools = new Devtools()
		devtools.socket = new WebSocket(`ws://127.0.0.1:${port}${path}`)
		await new Promise((done, fail) => Object.assign(devtools.socket, { onopen: done, onerror: () => fail(new Error("The debugging port doesn't answer.")) }))
		devtools.socket.onmessage = ({ data }) => devtools.#receive(JSON.parse(data))
		devtools.socket.onclose = () => devtools.#waiting.forEach(({ fail }) => fail(new Error("The browser is gone.")))
		return devtools
	}

	static async start(folder) {
		const exe = PLACES.find((place) => place && existsSync(place))
		if (!exe) throw new Error("No Edge or Chrome was found; ARBOR_BROWSER can name one.")
		mkdirSync(folder, { recursive: true })
		const switches = [
			"--headless=new", "--remote-debugging-port=0", `--user-data-dir=${folder}`, "--no-first-run", "--disable-extensions", "--disable-sync",
			"--disable-background-timer-throttling", "--disable-renderer-backgrounding", "--disable-backgrounding-occluded-windows", "--mute-audio",
		]
		const child = spawn(exe, [...switches, "about:blank"], { stdio: "ignore", windowsHide: true })
		const devtools = await Devtools.of(folder)
		devtools.end = async () => {
			const gone = new Promise((done) => child.once("exit", done))
			devtools.send("Browser.close").catch(() => {})
			await Promise.race([gone, wait(4_000)])
			child.kill()
		}
		return devtools
	}

	#receive({ id, result, error, method, params, sessionId }) {
		// What a page that is gone was still asked is never answered.
		if (method === "Target.detachedFromTarget") {
			for (const [one, { of, fail }] of this.#waiting) if (of === params.sessionId) this.#waiting.delete(one), fail(new Error("The page is gone."))
		}
		if (!id) return void this.#hearers.get(sessionId ?? "")?.(method, params)
		const asked = this.#waiting.get(id)
		this.#waiting.delete(id)
		if (error) asked?.fail(new Error(error.message))
		else asked?.done(result)
	}

	send(method, params = {}, sessionId = undefined) {
		return new Promise((ok, no) => {
			if (this.socket.readyState !== WebSocket.OPEN) return no(new Error("The browser is gone."))
			// A page that got behind another one draws no more, and what waits for that would wait for ever.
			const late = setTimeout(() => no(new Error(`No answer in 90 s: ${method}`)), 90_000)
			const done = (result) => { clearTimeout(late); ok(result) }, fail = (error) => { clearTimeout(late); no(error) }
			this.#waiting.set(++this.#last, { done, fail, of: sessionId })
			this.socket.send(JSON.stringify({ id: this.#last, method, params, sessionId }))
		})
	}

	hear(sessionId, hearer) {
		this.#hearers.set(sessionId ?? "", hearer)
	}

	/** A page of its own, with cookies and storage of its own. */
	async page(url, { width = 900, height = 800 } = {}) {
		const { browserContextId } = await this.send("Target.createBrowserContext")
		const { targetId } = await this.send("Target.createTarget", { url: "about:blank", browserContextId, width, height })
		const page = await this.attach(targetId)
		await page.send("Emulation.setDeviceMetricsOverride", { width, height, deviceScaleFactor: 1, mobile: false })
		await page.go(url)
		return page
	}

	async attach(targetId) {
		const { sessionId } = await this.send("Target.attachToTarget", { targetId, flatten: true })
		const page = new Page(this, sessionId, targetId)
		await Promise.all([page.send("Page.enable"), page.send("Runtime.enable")])
		return page
	}
}

/** Runs in the page: what a role and a name lead to, as a screen reader has them. */
const LOOK = `(() => {
	const ROLES = {
		button: "button,[role=button]", textbox: "textarea,input:not([type=checkbox]):not([type=radio]),[role=textbox]", tab: "[role=tab]", link: "a[href],button.link,[role=link]",
		choice: "[role=combobox],select", option: "[role=option]", item: "[role^=menuitem]", radio: "[role=radio],input[type=radio]", row: "[role=listitem],[role=treeitem],[role=row]",
		switch: "[role=switch],input[type=checkbox]", dialog: "dialog[open],[role=dialog]", mark: "[role=img]", heading: "h1,h2,h3",
	};
	const clean = (text) => (text ?? "").replace(/\\s+/g, " ").trim();
	const words = (element) => {
		const copy = element.cloneNode(true);
		copy.querySelectorAll("[aria-hidden=true]").forEach((one) => one.remove());
		return clean(copy.textContent);
	};
	const nameOf = (element) => {
		const by = element.getAttribute("aria-labelledby");
		return clean(by && by.split(" ").map((id) => document.getElementById(id)?.textContent).join(" ")) || clean(element.getAttribute("aria-label"))
			|| clean(element.labels?.[0]?.textContent) || words(element) || clean(element.placeholder) || clean(element.title);
	};
	const seen = (element) => element.checkVisibility({ visibilityProperty: true }) && element.getBoundingClientRect().width > 0;
	window.arborLook = (role, name) => {
		const all = [...document.querySelectorAll(ROLES[role] ?? role)].filter(seen).map((element) => ({ element, name: nameOf(element) }));
		const wanted = name instanceof RegExp ? all.filter((one) => name.test(one.name))
			: [all.filter((one) => one.name === name), all.filter((one) => one.name.startsWith(name)), all.filter((one) => one.name.includes(name))].find((some) => some.length) ?? [];
		return name === undefined ? all : wanted;
	};
	window.arborName = nameOf;
})()`

const KEYS = { F1: 112, F2: 113, Enter: 13, Tab: 9, Escape: 27, ArrowUp: 38, ArrowDown: 40, ArrowLeft: 37, ArrowRight: 39, Home: 36, End: 35, PageUp: 33, PageDown: 34, Backspace: 8, Delete: 46 }
const code = (value) => (value instanceof RegExp ? String(value) : JSON.stringify(value))

export class Page {
	complaints = []
	/** How long each message to the page was, while it is measured. */
	came = []

	constructor(devtools, sessionId, targetId) {
		Object.assign(this, { devtools, sessionId, targetId })
		devtools.hear(sessionId, (method, params) => this.heard(method, params))
	}

	heard(method, params) {
		if (method === "Network.webSocketFrameReceived") this.came.push(params.response.payloadData.length)
		if (method === "Runtime.exceptionThrown") this.complaints.push(params.exceptionDetails.exception?.description ?? params.exceptionDetails.text)
		if (method === "Runtime.consoleAPICalled" && params.type === "error") this.complaints.push(params.args.map((one) => one.value ?? one.description).join(" "))
	}

	send(method, params) {
		return this.devtools.send(method, params, this.sessionId)
	}

	async go(url) {
		await this.send("Page.navigate", { url })
		await this.loaded()
	}

	async reload() {
		await this.run("window.arborOld = true")
		await this.send("Page.reload")
		await until("the page loaded again", () => this.run("!window.arborOld").catch(() => false))
		await this.loaded()
	}

	loaded() {
		return until("something drawn in the page", () => this.run("document.readyState === 'complete' && document.body.innerText.trim().length > 0").catch((error) => {
			if (/page is gone|Session with given id/.test(error.message)) throw error
		}))
	}

	async run(expression) {
		const { result, exceptionDetails } = await this.send("Runtime.evaluate", { expression, awaitPromise: true, returnByValue: true })
		if (exceptionDetails) throw new Error(exceptionDetails.exception?.description ?? exceptionDetails.text)
		return result.value
	}

	/** Runs with `found`: the elements of this role and name. */
	look(role, name, then) {
		return this.run(`(() => { window.arborLook ?? ${LOOK}; const found = arborLook(${code(role)}, ${name === undefined ? "undefined" : code(name)}); return (${then})(found) })()`)
	}

	/** Its place on the page, or null. */
	place(role, name) {
		return this.look(role, name, `([one]) => {
			if (!one) return null;
			one.element.scrollIntoView({ block: "nearest" });
			const { left, top, width, height } = one.element.getBoundingClientRect();
			return { x: left + width / 2, y: top + height / 2 };
		}`)
	}

	names(role) {
		return this.look(role, undefined, "(found) => found.map((one) => one.name)")
	}

	has(role, name) {
		return this.look(role, name, "(found) => found.length > 0")
	}

	async click(role, name, { most, button = "left" } = {}) {
		const at = await until(`the ${role} ${code(name)} on the page`, () => this.place(role, name), most)
			.catch(async (error) => { throw new Error(`${error.message}; there are: ${(await this.names(role)).slice(0, 40).join(" | ")}`) })
		const { x, y } = await this.shift(at)
		for (const type of ["mouseMoved", "mousePressed", "mouseReleased"]) await this.input("Mouse", { type, x, y, button: type === "mouseMoved" ? "none" : button, clickCount: 1 })
		await this.drawn()
	}

	/** Where a point of this page is for the mouse. In a frame of VS Code that is another place. */
	shift(at) {
		return at
	}

	input(what, params) {
		return this.send(`Input.dispatch${what}Event`, params)
	}

	/** "Enter", "Escape", "Control+Enter". */
	async key(keys) {
		const parts = keys.split("+")
		const key = parts.pop()
		const modifiers = (parts.includes("Alt") ? 1 : 0) + (parts.includes("Control") ? 2 : 0) + (parts.includes("Shift") ? 8 : 0)
		const text = key === "Enter" ? "\r" : key.length === 1 && !(modifiers & 3) ? key : undefined
		const base = { key, code: key.length === 1 ? `Key${key.toUpperCase()}` : key, modifiers, windowsVirtualKeyCode: KEYS[key] ?? key.toUpperCase().charCodeAt(0) }
		await this.input("Key", { type: text ? "keyDown" : "rawKeyDown", text, ...base })
		await this.input("Key", { type: "keyUp", ...base })
		await this.drawn()
	}

	/** Puts text into a field in place of what is in it. */
	async fill(name, text) {
		await this.run("window.arborTypes = true")
		// A page that is still being drawn can move away under the mouse. A user sees that and clicks again.
		await until(`the keyboard in ${code(name)}`, async () => (await this.click("textbox", name), this.run("Boolean(document.activeElement?.matches('input, textarea'))")), 5000)
		await this.key("Control+a")
		if (text) await this.send("Input.insertText", { text })
		else await this.key("Backspace")
		await this.drawn()
		const { same, ...where } = await this.run(`({ same: !!window.arborTypes, at: document.activeElement?.tagName, value: document.activeElement?.value, window: document.hasFocus(), places: [...document.querySelectorAll("textarea, input")].map((one) => Math.round(one.getBoundingClientRect().top)) })`)
		if (where.value !== text) throw new Error(`What was typed isn't in the field: ${same ? "" : "the page was loaded anew meanwhile; "}${JSON.stringify(where)}`)
	}

	/** Takes one of a `Choice`, by its words. */
	async choose(name, option) {
		await this.click("choice", name)
		await this.click("option", option)
	}

	/** What the page does while `work` runs in it: its longest frame, its tasks over 50 ms, and the size of what came to it. */
	async measured(work) {
		await this.send("Network.enable")
		this.came = []
		const times = await this.run(`(async () => {
			const tasks = []; const watch = new PerformanceObserver((list) => tasks.push(...list.getEntries().map((one) => one.duration)));
			watch.observe({ entryTypes: ["longtask"] });
			let [last, frame] = [performance.now(), 0];
			const next = (now) => { frame = Math.max(frame, now - last); last = now; on = requestAnimationFrame(next) };
			let on = requestAnimationFrame(next);
			await (${work})();
			cancelAnimationFrame(on); watch.disconnect();
			return { frame, tasks: tasks.length, all: tasks.reduce((sum, one) => sum + one, 0) };
		})()`)
		await this.send("Network.disable")
		return { ...times, came: this.came.length, biggest: Math.max(0, ...this.came) }
	}

	/** The chat's list: the rows that are drawn, and how far its end is from being seen. */
	list() {
		return this.run(`(() => {
			const log = document.querySelector("[role=list][aria-label=Session]")
			const box = log.scrollHeight > log.clientHeight + 1 ? log : [...log.querySelectorAll("*"), log.parentElement].find((one) => one.scrollHeight > one.clientHeight + 1 && getComputedStyle(one).overflowY !== "visible") ?? log;
			return { rows: log.querySelectorAll("[role=listitem]").length, away: Math.round(box.scrollHeight - box.scrollTop - box.clientHeight), high: box.scrollHeight };
		})()`)
	}

	drawn() {
		return this.run("new Promise((done) => requestAnimationFrame(() => setTimeout(done)))")
	}

	text() {
		return this.run("document.body.innerText")
	}

	sees(text, most) {
		const flat = (words) => words.replace(/\s+/g, " ")
		return until(`"${text}" on the page`, async () => {
			const all = flat(await this.text())
			return text instanceof RegExp ? text.test(all) : all.includes(flat(text))
		}, most)
	}

	async picture(file) {
		const { data } = await this.send("Page.captureScreenshot", { format: "png" })
		mkdirSync(dirname(file), { recursive: true })
		writeFileSync(file, Buffer.from(data, "base64"))
	}

	close() {
		return this.devtools.send("Target.closeTarget", { targetId: this.targetId })
	}
}
