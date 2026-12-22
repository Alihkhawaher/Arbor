/**
 * Fork: Arbor's browser. One Chrome (or Edge) page that the model drives through the browser tools
 * (fork-browser-tools.ts) and the user sees and uses in a pane beside the chat (hosts/vscode/fork-browser-panel.ts).
 * Both act on the same page, so either can take over. It keeps what a developer needs to see: the page's text and the
 * things on it that can be used, the console, uncaught errors, and every network request with its timing, headers and
 * bodies. It replaces Cline's old browser tool (archived in fork/archive/cline-browser).
 *
 * Nothing here imports vscode, so it runs in tests against a made-up page.
 */
import { existsSync } from "node:fs"
import * as path from "node:path"
import type { Browser, HTTPRequest, HTTPResponse, Page } from "puppeteer-core"
import { launch } from "puppeteer-core"

export const BROWSER_VIEWPORT = { width: 1280, height: 800 }
/** How much of a page's text, a request's body or a script's answer goes back to the model. */
const MAX_TEXT = 6000
const MAX_BODY = 20_000
const MAX_ITEMS = 150
const MAX_LOG = 500
const NAVIGATION_TIMEOUT_MS = 30_000
const SETTLE_TIMEOUT_MS = 4000

/** One request the page made. */
export interface NetworkEntry {
	id: number
	method: string
	url: string
	type: string
	started: number
	ms?: number
	status?: number
	statusText?: string
	size?: number
	failure?: string
	fromCache?: boolean
	request: HTTPRequest
	response?: HTTPResponse
}

/** One console message or uncaught error. */
export interface ConsoleEntry {
	kind: string
	text: string
	where?: string
}

/** What the user sees in the pane besides the page's picture. */
export interface BrowserState {
	url: string
	title: string
	loading: boolean
	/** The model is acting on the page right now. */
	driving: boolean
}

/** A frame of the page for the pane: a JPEG, and the size of the page it shows. */
export interface BrowserFrame {
	data: string
	width: number
	height: number
}

/** Input from the pane, in the page's own pixels. */
export type BrowserInput =
	| {
			type: "mouse"
			action: "move" | "down" | "up"
			x: number
			y: number
			button?: "left" | "right" | "middle"
			clickCount?: number
	  }
	| { type: "wheel"; x: number; y: number; dx: number; dy: number }
	| { type: "key"; action: "down" | "up"; key: string }

export interface BrowserOptions {
	/** The browser to run: a path, or undefined to look for Chrome and Edge in their usual places. */
	executablePath?: () => Promise<string | undefined>
	/** Where the browser keeps its profile (cookies, storage), so a sign-in on a page being built lasts. */
	profileDir?: string
	/** Show the browser's own window too; for debugging. */
	headful?: boolean
}

/** The usual places of Chrome, Edge and Chromium on this computer, first found first. */
export function browserCandidates(platform = process.platform, env = process.env): string[] {
	if (platform === "win32") {
		const roots = [env.PROGRAMFILES, env["PROGRAMFILES(X86)"], env.LOCALAPPDATA].filter(Boolean) as string[]
		return [
			...roots.map((root) => path.join(root, "Google", "Chrome", "Application", "chrome.exe")),
			...roots.map((root) => path.join(root, "Microsoft", "Edge", "Application", "msedge.exe")),
		]
	}
	if (platform === "darwin") {
		return [
			"/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
			"/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge",
			"/Applications/Chromium.app/Contents/MacOS/Chromium",
		]
	}
	return [
		"/usr/bin/google-chrome",
		"/usr/bin/google-chrome-stable",
		"/usr/bin/chromium",
		"/usr/bin/chromium-browser",
		"/usr/bin/microsoft-edge",
		"/snap/bin/chromium",
	]
}

export function findInstalledBrowser(): string | undefined {
	return browserCandidates().find((candidate) => existsSync(candidate))
}

/** Reads the page: its text, and the things on it that can be used, each numbered for the tools' `target`. A string,
 * not a function, so the bundler can't change it before it runs in the page. */
const SNAPSHOT_SCRIPT = `(() => {
	const MAX_TEXT = ${MAX_TEXT}, MAX_ITEMS = ${MAX_ITEMS};
	for (const old of document.querySelectorAll("[data-arbor-ref]")) old.removeAttribute("data-arbor-ref");
	const shown = (el) => {
		const r = el.getBoundingClientRect();
		const s = getComputedStyle(el);
		return r.width > 0 && r.height > 0 && s.visibility !== "hidden" && s.display !== "none";
	};
	const usable = 'a[href], button, input:not([type=hidden]), select, textarea, summary, [role=button], [role=link], [role=checkbox], [role=radio], [role=tab], [role=menuitem], [role=option], [role=switch], [onclick], [contenteditable=""], [contenteditable=true]';
	const items = [];
	let n = 0, more = 0;
	for (const el of document.querySelectorAll(usable)) {
		if (!shown(el)) continue;
		if (items.length >= MAX_ITEMS) { more++; continue; }
		n++;
		el.setAttribute("data-arbor-ref", String(n));
		const tag = el.tagName.toLowerCase();
		const type = (el.getAttribute("type") || "").toLowerCase();
		const role = el.getAttribute("role") || (tag === "a" ? "link" : tag === "textarea" ? "textbox" : tag === "input"
			? (type === "checkbox" || type === "radio" ? type : type === "submit" || type === "button" || type === "reset" ? "button" : "input")
			: tag);
		const name = (el.getAttribute("aria-label") || el.innerText || (type === "submit" || type === "button" ? el.value : "") || el.getAttribute("placeholder") || el.getAttribute("title") || el.getAttribute("alt") || "")
			.replace(/\\s+/g, " ").trim().slice(0, 80);
		let line = "[" + n + "] " + role + ' "' + name + '"';
		if (tag === "a") line += " -> " + el.getAttribute("href");
		if (tag === "input" || tag === "textarea" || tag === "select") {
			if (tag === "input" && type) line += " type=" + type;
			if (el.name) line += " name=" + el.name;
			if (type === "checkbox" || type === "radio") line += el.checked ? " checked" : " unchecked";
			else if (type !== "password") line += ' value="' + String(el.value).slice(0, 60) + '"';
		}
		if (el.disabled) line += " disabled";
		items.push(line);
	}
	if (more) items.push("(" + more + " more not listed)");
	const text = (document.body ? document.body.innerText : "").replace(/\\n{3,}/g, "\\n\\n").trim();
	return {
		title: document.title,
		url: location.href,
		items,
		text: text.length > MAX_TEXT ? text.slice(0, MAX_TEXT) + "\\n... (" + (text.length - MAX_TEXT) + " more characters)" : text,
		scrollY: Math.round(scrollY),
		height: document.documentElement.scrollHeight,
		view: innerHeight,
	};
})()`

/** Finds the element a tool names: an [n] number from the last reading, a CSS selector, or its visible text. Marks it
 * and answers its mark, or null. */
const findScript = (target: string) => `((target) => {
	const number = /^\\[?(\\d+)\\]?$/.exec(target.trim());
	if (number) return document.querySelector('[data-arbor-ref="' + number[1] + '"]') ? number[1] : null;
	let el = null;
	try { el = document.querySelector(target); } catch {}
	if (!el) {
		const want = target.trim().toLowerCase();
		const all = [...document.querySelectorAll('a, button, input, select, textarea, summary, label, option, [role], [onclick], [contenteditable]')];
		// Each of an element's names on its own: a field's text must not hide its placeholder.
		const names = (e) => [e.getAttribute("aria-label"), e.innerText, e.getAttribute("placeholder"), e.getAttribute("title"), e.getAttribute("name"), e.getAttribute("alt"), typeof e.value === "string" ? e.value : null, ...(e.labels ? [...e.labels].map((l) => l.innerText) : [])]
			.filter((n) => typeof n === "string" && n.trim())
			.map((n) => n.replace(/\\s+/g, " ").trim().toLowerCase());
		el = all.find((e) => names(e).some((n) => n === want)) || all.find((e) => names(e).some((n) => n.includes(want)));
		if (!el) {
			const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
			while (walker.nextNode()) {
				if (walker.currentNode.textContent.toLowerCase().includes(want)) { el = walker.currentNode.parentElement; break; }
			}
		}
	}
	if (!el) return null;
	if (!el.getAttribute("data-arbor-ref")) el.setAttribute("data-arbor-ref", "t" + Math.random().toString(36).slice(2));
	return el.getAttribute("data-arbor-ref");
})(${JSON.stringify(target)})`

/** What a tool asks the page to do. */
export interface BrowserAction {
	action:
		| "click"
		| "double_click"
		| "right_click"
		| "hover"
		| "type"
		| "press"
		| "select"
		| "check"
		| "scroll"
		| "back"
		| "forward"
		| "reload"
		| "wait"
	target?: string
	text?: string
	submit?: boolean
}

/** A reading of the page. */
export interface PageReading {
	title: string
	url: string
	items: string[]
	text: string
	scrollY: number
	height: number
	view: number
}

export class ForkBrowser {
	private browser?: Browser
	private page?: Page
	private starting?: Promise<Page>
	private requests = new Map<HTTPRequest, NetworkEntry>()
	private network: NetworkEntry[] = []
	private consoleLog: ConsoleEntry[] = []
	private nextId = 1
	/** What the model has already been told about: the console and the network up to here. */
	private toldConsole = 0
	private toldNetwork = 0
	private frameListeners = new Set<(frame: BrowserFrame) => void>()
	private stateListeners = new Set<(state: BrowserState) => void>()
	private screencasting = false
	private loading = false
	private driving = 0
	/** The page's window: the pane's size while the pane is open, as a browser window's would be. */
	private viewport = { ...BROWSER_VIEWPORT }

	constructor(private readonly options: BrowserOptions = {}) {}

	get isOpen(): boolean {
		return this.page !== undefined && !this.page.isClosed()
	}

	/** The page, starting the browser if it isn't running. */
	async ensurePage(): Promise<Page> {
		if (this.page && !this.page.isClosed()) return this.page
		this.starting ??= this.start().finally(() => {
			this.starting = undefined
		})
		return this.starting
	}

	private async start(): Promise<Page> {
		const executablePath = (await this.options.executablePath?.()) ?? findInstalledBrowser()
		if (!executablePath) {
			throw new Error("No Chrome, Edge or Chromium was found on this computer. Install one of them to use the browser.")
		}
		if (!this.browser?.connected) {
			this.browser = await launch({
				executablePath,
				headless: !this.options.headful,
				defaultViewport: this.viewport,
				...(this.options.profileDir ? { userDataDir: this.options.profileDir } : {}),
				args: ["--no-first-run", "--no-default-browser-check", "--disable-features=Translate", "--hide-scrollbars"],
			})
			this.browser.on("disconnected", () => {
				this.browser = undefined
				this.page = undefined
				this.screencasting = false
				this.emitState()
			})
		}
		const pages = await this.browser.pages()
		const page = pages[0] ?? (await this.browser.newPage())
		await this.attach(page)
		return page
	}

	/** Makes a page the one both the model and the pane use, and follows what it does. */
	private async attach(page: Page): Promise<void> {
		this.page = page
		this.screencasting = false
		await page.setViewport(this.viewport).catch(() => {})
		page.on("console", (message) => {
			const where = message.location()
			this.log({
				kind: message.type(),
				text: message.text(),
				...(where?.url
					? { where: `${where.url}${where.lineNumber !== undefined ? `:${where.lineNumber + 1}` : ""}` }
					: {}),
			})
		})
		page.on("pageerror", (error) => {
			const err = error as Error
			this.log({ kind: "page error", text: err.stack || err.message || String(error) })
		})
		page.on("request", (request) => {
			const entry: NetworkEntry = {
				id: this.nextId++,
				method: request.method(),
				url: request.url(),
				type: request.resourceType(),
				started: Date.now(),
				request,
			}
			this.requests.set(request, entry)
			this.network.push(entry)
			if (this.network.length > MAX_LOG) {
				const dropped = this.network.splice(0, this.network.length - MAX_LOG)
				for (const old of dropped) this.requests.delete(old.request)
				this.toldNetwork = Math.max(0, this.toldNetwork - dropped.length)
			}
		})
		page.on("response", (response) => {
			const entry = this.requests.get(response.request())
			if (!entry) return
			entry.response = response
			entry.status = response.status()
			entry.statusText = response.statusText()
			entry.fromCache = response.fromCache()
		})
		page.on("requestfinished", (request) => {
			const entry = this.requests.get(request)
			if (!entry) return
			entry.ms = Date.now() - entry.started
			const length = Number(entry.response?.headers()["content-length"])
			if (Number.isFinite(length)) entry.size = length
		})
		page.on("requestfailed", (request) => {
			const entry = this.requests.get(request)
			if (!entry) return
			entry.ms = Date.now() - entry.started
			entry.failure = request.failure()?.errorText ?? "failed"
		})
		page.on("framenavigated", (frame) => {
			if (frame === page.mainFrame()) this.emitState()
		})
		page.on("load", () => {
			this.loading = false
			this.emitState()
		})
		page.on("domcontentloaded", () => this.emitState())
		// A link that opens a new window: follow it there, as a person would.
		page.on("popup", (popup) => {
			if (popup) void this.attach(popup).then(() => this.restartScreencast())
		})
		page.on("close", () => {
			if (this.page === page) this.page = undefined
		})
		if (this.frameListeners.size > 0) await this.startScreencast()
		this.emitState()
	}

	private log(entry: ConsoleEntry): void {
		this.consoleLog.push(entry)
		if (this.consoleLog.length > MAX_LOG) {
			const dropped = this.consoleLog.length - MAX_LOG
			this.consoleLog.splice(0, dropped)
			this.toldConsole = Math.max(0, this.toldConsole - dropped)
		}
	}

	// ---- What the model does ----

	/** Opens a page. The console and network logs start again with it. */
	async open(url: string): Promise<{ status?: number; reading: PageReading }> {
		return this.drive(async () => {
			const page = await this.ensurePage()
			this.network = []
			this.requests.clear()
			this.consoleLog = []
			this.toldConsole = 0
			this.toldNetwork = 0
			this.loading = true
			this.emitState()
			const response = await page.goto(normalizeUrl(url), { waitUntil: "domcontentloaded", timeout: NAVIGATION_TIMEOUT_MS })
			await this.settle(page)
			return { status: response?.status(), reading: await this.read() }
		})
	}

	/** Does one thing on the page, then reads it again. */
	async act(action: BrowserAction): Promise<PageReading> {
		return this.drive(async () => {
			const page = await this.requirePage()
			const element = async () => {
				if (!action.target)
					throw new Error(
						`${action.action} needs a target: an [n] number from the page, a CSS selector or the element's text.`,
					)
				const mark = await page.evaluate(findScript(action.target))
				if (!mark)
					throw new Error(
						`Nothing on the page matches "${action.target}". Read the page again for the current numbers.`,
					)
				const handle = await page.$(`[data-arbor-ref="${mark}"]`)
				if (!handle) throw new Error(`"${action.target}" went away before it could be used.`)
				return handle
			}
			switch (action.action) {
				case "click":
					await (await element()).click()
					break
				case "double_click":
					await (await element()).click({ count: 2 })
					break
				case "right_click":
					await (await element()).click({ button: "right" })
					break
				case "hover":
					await (await element()).hover()
					break
				case "type": {
					if (action.text === undefined) throw new Error("type needs the text to type.")
					if (action.target) {
						const handle = await element()
						await handle.click()
						// Replace what the field holds, as a person selecting it all first would.
						await page.keyboard.down(process.platform === "darwin" ? "Meta" : "Control")
						await page.keyboard.press("a")
						await page.keyboard.up(process.platform === "darwin" ? "Meta" : "Control")
						await page.keyboard.press("Backspace")
					}
					await page.keyboard.type(action.text, { delay: 10 })
					if (action.submit) await page.keyboard.press("Enter")
					break
				}
				case "press":
					if (!action.text)
						throw new Error('press needs the key in text, for example "Enter", "Tab", "Escape" or "Control+A".')
					await pressKeys(page, action.text)
					break
				case "select": {
					if (action.text === undefined) throw new Error("select needs the option's value or text.")
					const handle = await element()
					const chosen = await handle.evaluate((el, want) => {
						const select = el as HTMLSelectElement
						const option = Array.from(select.options).find((o) => o.value === want || o.text.trim() === want)
						if (!option) return undefined
						select.value = option.value
						select.dispatchEvent(new Event("input", { bubbles: true }))
						select.dispatchEvent(new Event("change", { bubbles: true }))
						return option.value
					}, action.text)
					if (chosen === undefined) throw new Error(`"${action.target}" has no option "${action.text}".`)
					break
				}
				case "check":
					await (await element()).click()
					break
				case "scroll":
					if (action.target) {
						await (await element()).scrollIntoView()
					} else {
						const up = /^up|top$/i.test(action.text ?? "")
						if (/^(top|bottom)$/i.test(action.text ?? "")) {
							await page.evaluate(
								up ? "window.scrollTo(0, 0)" : "window.scrollTo(0, document.documentElement.scrollHeight)",
							)
						} else {
							await page.mouse.wheel({ deltaY: (up ? -1 : 1) * Math.round(this.viewport.height * 0.8) })
						}
					}
					break
				case "back":
					await page.goBack({ waitUntil: "domcontentloaded", timeout: NAVIGATION_TIMEOUT_MS })
					break
				case "forward":
					await page.goForward({ waitUntil: "domcontentloaded", timeout: NAVIGATION_TIMEOUT_MS })
					break
				case "reload":
					await page.reload({ waitUntil: "domcontentloaded", timeout: NAVIGATION_TIMEOUT_MS })
					break
				case "wait":
					if (action.text) {
						await page.waitForFunction(
							`document.body && document.body.innerText.includes(${JSON.stringify(action.text)})`,
							{ timeout: 15_000 },
						)
					} else {
						await new Promise((resolve) => setTimeout(resolve, 1000))
					}
					break
				default:
					throw new Error(`Unknown action "${(action as { action: string }).action}".`)
			}
			await this.settle(page)
			return this.read()
		})
	}

	/** The page's text and the things on it that can be used. */
	async read(): Promise<PageReading> {
		const page = await this.requirePage()
		for (let tries = 0; ; tries++) {
			try {
				return (await page.evaluate(SNAPSHOT_SCRIPT)) as PageReading
			} catch (error) {
				// The page was changing (a navigation): read the new one.
				if (tries >= 3) throw error
				await page.waitForNavigation({ waitUntil: "domcontentloaded", timeout: 5000 }).catch(() => {})
			}
		}
	}

	async screenshot(fullPage = false): Promise<Buffer> {
		const page = await this.requirePage()
		return Buffer.from(await page.screenshot({ type: "jpeg", quality: 75, fullPage }))
	}

	/** Runs JavaScript in the page: an expression, or statements that `return` an answer; awaited if a promise. */
	async evaluate(script: string): Promise<unknown> {
		return this.drive(async () => {
			const page = await this.requirePage()
			let answer: unknown
			try {
				answer = await page.evaluate(`(async () => (${script}\n))()`)
			} catch (error) {
				if (!(error instanceof Error) || !/SyntaxError|Unexpected/.test(`${error.name} ${error.message}`)) throw error
				answer = await page.evaluate(`(async () => {\n${script}\n})()`)
			}
			await this.settle(page)
			return answer
		})
	}

	/** The page's cookies, or its local or session storage. */
	async storage(input: {
		action: "get" | "set" | "delete" | "clear"
		kind: "cookies" | "local" | "session"
		name?: string
		value?: string
	}): Promise<unknown> {
		return this.drive(async () => {
			const page = await this.requirePage()
			const url = page.url()
			if (input.kind === "cookies") {
				const cdp = await page.createCDPSession()
				try {
					if (input.action === "get") {
						const { cookies } = (await cdp.send("Network.getCookies", { urls: [url] })) as {
							cookies: {
								name: string
								value: string
								domain: string
								path: string
								expires: number
								httpOnly: boolean
								secure: boolean
								sameSite?: string
							}[]
						}
						return cookies
							.filter((c) => !input.name || c.name === input.name)
							.map((c) => ({
								name: c.name,
								value: c.value,
								domain: c.domain,
								path: c.path,
								...(c.expires > 0 ? { expires: new Date(c.expires * 1000).toISOString() } : { session: true }),
								...(c.httpOnly ? { httpOnly: true } : {}),
								...(c.secure ? { secure: true } : {}),
								...(c.sameSite ? { sameSite: c.sameSite } : {}),
							}))
					}
					if (input.action === "set") {
						if (!input.name) throw new Error("set needs the cookie's name.")
						await cdp.send("Network.setCookie", { name: input.name, value: input.value ?? "", url })
						return `Cookie ${input.name} set for ${new URL(url).host}.`
					}
					if (input.action === "delete") {
						if (!input.name) throw new Error("delete needs the cookie's name.")
						await cdp.send("Network.deleteCookies", { name: input.name, url })
						return `Cookie ${input.name} deleted.`
					}
					const { cookies } = (await cdp.send("Network.getCookies", { urls: [url] })) as { cookies: { name: string }[] }
					for (const cookie of cookies) await cdp.send("Network.deleteCookies", { name: cookie.name, url })
					return `${cookies.length} cookies of ${new URL(url).host} deleted.`
				} finally {
					await cdp.detach().catch(() => {})
				}
			}
			const store = input.kind === "local" ? "localStorage" : "sessionStorage"
			const name = JSON.stringify(input.name ?? null)
			const value = JSON.stringify(input.value ?? "")
			const scripts = {
				get: `(() => { const s = ${store}; if (${name} !== null) return s.getItem(${name}); const all = {}; for (let i = 0; i < s.length; i++) { const k = s.key(i); all[k] = s.getItem(k); } return all; })()`,
				set: `(() => { if (${name} === null) throw new Error("set needs the item's name."); ${store}.setItem(${name}, ${value}); return "Set."; })()`,
				delete: `(() => { if (${name} === null) throw new Error("delete needs the item's name."); ${store}.removeItem(${name}); return "Deleted."; })()`,
				clear: `(() => { const n = ${store}.length; ${store}.clear(); return n + " items deleted."; })()`,
			}
			return page.evaluate(scripts[input.action])
		})
	}

	/** Console messages and errors, all or only those the model hasn't been told about. */
	consoleEntries(onlyNew = false): ConsoleEntry[] {
		const entries = onlyNew ? this.consoleLog.slice(this.toldConsole) : [...this.consoleLog]
		this.toldConsole = this.consoleLog.length
		return entries
	}

	/** The requests since the page was opened. */
	networkEntries(): NetworkEntry[] {
		return [...this.network]
	}

	networkEntry(id: number): NetworkEntry | undefined {
		return this.network.find((entry) => entry.id === id)
	}

	/** What went wrong since the model last looked: console errors and warnings, uncaught errors, failed requests
	 * and answers of 400 or more. */
	problemsSinceLastLook(): string[] {
		const problems: string[] = []
		for (const entry of this.consoleLog.slice(this.toldConsole)) {
			// The network lines below report these, with the request's number.
			if (entry.text.startsWith("Failed to load resource")) continue
			if (entry.kind === "error" || entry.kind === "warn" || entry.kind === "page error" || entry.kind === "assert") {
				problems.push(
					`${entry.kind === "warn" ? "console warning" : entry.kind === "page error" ? "uncaught error" : "console error"}: ${firstLines(entry.text, 6)}${entry.where ? ` (${entry.where})` : ""}`,
				)
			}
		}
		this.toldConsole = this.consoleLog.length
		for (const entry of this.network.slice(this.toldNetwork)) {
			// The browser asks every site for an icon; a page without one isn't broken.
			if (/\/favicon\.ico(\?|$)/.test(entry.url)) continue
			if (entry.failure) problems.push(`request failed: #${entry.id} ${entry.method} ${entry.url} (${entry.failure})`)
			else if (entry.status !== undefined && entry.status >= 400)
				problems.push(
					`#${entry.id} ${entry.method} ${entry.url} answered ${entry.status} ${entry.statusText ?? ""}`.trim(),
				)
		}
		// Requests still waiting are checked again next time.
		let told = this.toldNetwork
		while (told < this.network.length && (this.network[told].ms !== undefined || this.network[told].failure)) told++
		this.toldNetwork = told
		return problems
	}

	/** A request's headers and bodies. */
	async requestDetails(id: number): Promise<string> {
		const entry = this.networkEntry(id)
		if (!entry) throw new Error(`No request #${id}; the list starts again with each browser_open.`)
		const lines = [`#${entry.id} ${entry.method} ${entry.url}`, `Type: ${entry.type}`]
		if (entry.status !== undefined) lines.push(`Status: ${entry.status} ${entry.statusText ?? ""}`.trim())
		if (entry.failure) lines.push(`Failed: ${entry.failure}`)
		if (entry.ms !== undefined) lines.push(`Time: ${entry.ms} ms${entry.fromCache ? " (from cache)" : ""}`)
		lines.push("", "Request headers:", ...headerLines(entry.request.headers()))
		const sent = entry.request.postData()
		if (sent) lines.push("", "Request body:", clip(sent, MAX_BODY))
		if (entry.response) {
			lines.push("", "Response headers:", ...headerLines(entry.response.headers()))
			const type = entry.response.headers()["content-type"] ?? ""
			const redirect = entry.status !== undefined && entry.status >= 300 && entry.status < 400
			if (!redirect) {
				try {
					const body = await entry.response.buffer()
					lines.push("", "Response body:")
					if (
						/^(text\/|application\/(json|javascript|xml|x-www-form-urlencoded|.*\+json|.*\+xml))|charset=/i.test(
							type,
						) ||
						type === ""
					) {
						lines.push(clip(body.toString("utf8"), MAX_BODY))
					} else {
						lines.push(`(${body.length} bytes of ${type})`)
					}
				} catch (error) {
					lines.push("", `Response body: not available (${(error as Error).message})`)
				}
			}
		}
		return lines.join("\n")
	}

	// ---- The pane ----

	onFrame(listener: (frame: BrowserFrame) => void): () => void {
		this.frameListeners.add(listener)
		if (this.page) void this.startScreencast()
		return () => {
			this.frameListeners.delete(listener)
			if (this.frameListeners.size === 0) void this.stopScreencast()
		}
	}

	onState(listener: (state: BrowserState) => void): () => void {
		this.stateListeners.add(listener)
		listener(this.state())
		return () => this.stateListeners.delete(listener)
	}

	/** The state without the title, which takes a call to the page (emitState adds it). */
	state(): BrowserState {
		const page = this.page
		return { url: page && !page.isClosed() ? page.url() : "", title: "", loading: this.loading, driving: this.driving > 0 }
	}

	/** Input the user gave in the pane. */
	async input(event: BrowserInput): Promise<void> {
		const page = this.page
		if (!page || page.isClosed()) return
		if (event.type === "mouse") {
			if (event.action === "move") await page.mouse.move(event.x, event.y)
			else {
				await page.mouse.move(event.x, event.y)
				const options = { button: event.button ?? "left", clickCount: event.clickCount ?? 1 } as const
				if (event.action === "down") await page.mouse.down(options)
				else await page.mouse.up(options)
			}
		} else if (event.type === "wheel") {
			await page.mouse.move(event.x, event.y)
			await page.mouse.wheel({ deltaX: event.dx, deltaY: event.dy })
		} else {
			try {
				if (event.action === "down") await page.keyboard.down(event.key as never)
				else await page.keyboard.up(event.key as never)
			} catch {
				// A key puppeteer has no name for (another alphabet): type its character.
				if (event.action === "down" && [...event.key].length === 1) await page.keyboard.sendCharacter(event.key)
			}
		}
	}

	/** The pane was resized: the page is laid out at its new size, as in a browser window. */
	async resize(width: number, height: number): Promise<void> {
		const next = { width: Math.max(320, Math.round(width)), height: Math.max(240, Math.round(height)) }
		if (next.width === this.viewport.width && next.height === this.viewport.height) return
		this.viewport = next
		const page = this.page
		if (!page || page.isClosed()) return
		await page.setViewport(next).catch(() => {})
		await this.restartScreencast()
	}

	/** The pane's address bar and buttons. */
	async navigate(to: "back" | "forward" | "reload" | { url: string }): Promise<void> {
		const page = await this.ensurePage()
		this.loading = true
		this.emitState()
		try {
			if (to === "back") await page.goBack({ timeout: NAVIGATION_TIMEOUT_MS })
			else if (to === "forward") await page.goForward({ timeout: NAVIGATION_TIMEOUT_MS })
			else if (to === "reload") await page.reload({ timeout: NAVIGATION_TIMEOUT_MS })
			else await page.goto(normalizeUrl(to.url), { waitUntil: "domcontentloaded", timeout: NAVIGATION_TIMEOUT_MS })
		} finally {
			this.loading = false
			this.emitState()
		}
	}

	async close(): Promise<void> {
		const browser = this.browser
		this.browser = undefined
		this.page = undefined
		await browser?.close().catch(() => {})
	}

	// ---- Inside ----

	private async requirePage(): Promise<Page> {
		if (!this.page || this.page.isClosed()) throw new Error("No page is open. Open one with browser_open first.")
		return this.page
	}

	/** Marks the model as acting on the page while it does, for the pane. */
	private async drive<T>(work: () => Promise<T>): Promise<T> {
		this.driving++
		this.emitState()
		try {
			return await work()
		} finally {
			this.driving--
			this.emitState()
		}
	}

	/** Waits for the page to be quiet after an action: no network for a moment, at most a few seconds. */
	private async settle(page: Page): Promise<void> {
		await new Promise((resolve) => setTimeout(resolve, 150))
		await page.waitForNetworkIdle({ idleTime: 300, timeout: SETTLE_TIMEOUT_MS }).catch(() => {})
	}

	private async startScreencast(): Promise<void> {
		const page = this.page
		if (!page || page.isClosed() || this.screencasting) return
		this.screencasting = true
		try {
			const cdp = await page.createCDPSession()
			cdp.on(
				"Page.screencastFrame",
				(frame: { data: string; sessionId: number; metadata: { deviceWidth: number; deviceHeight: number } }) => {
					void cdp.send("Page.screencastFrameAck", { sessionId: frame.sessionId }).catch(() => {})
					for (const listener of this.frameListeners) {
						listener({ data: frame.data, width: frame.metadata.deviceWidth, height: frame.metadata.deviceHeight })
					}
				},
			)
			await cdp.send("Page.startScreencast", {
				format: "jpeg",
				quality: 70,
				maxWidth: this.viewport.width,
				maxHeight: this.viewport.height,
			})
			this.screencastSession = cdp
		} catch {
			this.screencasting = false
		}
	}

	private screencastSession?: Awaited<ReturnType<Page["createCDPSession"]>>

	private async stopScreencast(): Promise<void> {
		const cdp = this.screencastSession
		this.screencastSession = undefined
		this.screencasting = false
		await cdp?.send("Page.stopScreencast").catch(() => {})
		await cdp?.detach().catch(() => {})
	}

	private async restartScreencast(): Promise<void> {
		if (this.frameListeners.size === 0) return
		await this.stopScreencast()
		await this.startScreencast()
	}

	private emitState(): void {
		if (this.stateListeners.size === 0) return
		const page = this.page
		const base = this.state()
		const send = (title: string) => {
			for (const listener of this.stateListeners) listener({ ...base, title })
		}
		if (page && !page.isClosed()) page.title().then(send, () => send(""))
		else send("")
	}
}

/** "localhost:3000" and "example.com" become URLs; a path on this computer becomes a file URL. */
export function normalizeUrl(url: string): string {
	const trimmed = url.trim()
	if (/^[a-z][a-z0-9+.-]*:\/\//i.test(trimmed) || /^(about|data|javascript|view-source|chrome):/i.test(trimmed)) return trimmed
	if (/^([a-z]:[\\/]|\/)/i.test(trimmed)) return `file:///${trimmed.replace(/\\/g, "/").replace(/^\/+/, "")}`
	if (/^(localhost|127\.|\[::1\]|0\.0\.0\.0)/i.test(trimmed)) return `http://${trimmed}`
	return `https://${trimmed}`
}

/** Presses keys: "Enter", or a combination such as "Control+Shift+K". */
async function pressKeys(page: Page, keys: string): Promise<void> {
	const parts = keys
		.split("+")
		.map((part) => part.trim())
		.filter(Boolean)
	const modifiers = parts.slice(0, -1)
	const key = parts.at(-1) as string
	for (const modifier of modifiers) await page.keyboard.down(modifier as never)
	try {
		await page.keyboard.press(key as never)
	} finally {
		for (const modifier of modifiers.reverse()) await page.keyboard.up(modifier as never)
	}
}

function headerLines(headers: Record<string, string>): string[] {
	const lines = Object.entries(headers).map(([name, value]) => `  ${name}: ${value}`)
	return lines.length ? lines : ["  (none)"]
}

function clip(text: string, max: number): string {
	return text.length > max ? `${text.slice(0, max)}\n... (${text.length - max} more characters)` : text
}

function firstLines(text: string, count: number): string {
	const lines = text.split("\n")
	return lines.length > count ? `${lines.slice(0, count).join("\n")}\n...` : text
}
