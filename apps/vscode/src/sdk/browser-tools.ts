/**
 * The model's browser tools, on Arbor's browser (browser.ts), which the user sees in the pane beside the
 * chat. Full control of the page: open it, use it as a person would, read it (text, screenshot, console, network,
 * one request's headers and bodies), run JavaScript in it, and read or change its cookies and storage.
 *
 * They ask first or not by the "Use the browser" auto-approve switch (sdk-tool-policies.ts).
 */
import { type AgentTool, createTool } from "@cline/shared"
import type { ArborBrowser, BrowserAction, ConsoleEntry, NetworkEntry, PageReading } from "./browser"

export const BROWSER_TOOLS = ["browser_open", "browser_act", "browser_read", "browser_run", "browser_storage"] as const

export interface BrowserToolDeps {
	getBrowser: () => ArborBrowser
	/** Shows the pane, so the user sees what the model does. */
	showPane?: () => void
	/** Each tool's new requests, for the session memory. */
	onRequests?: (sessionId: string | undefined, entries: NetworkEntry[]) => void
}

type Part = { type: "text"; text: string } | { type: "image"; data: string; mediaType: string }

const PAGE_HELP =
	"Then you get the page's text, the things on it you can use as numbered [n] items, and what went wrong since you last looked (console errors, uncaught errors, failed requests, answers of 400 or more)."

/** A reading of the page for the model. */
export function formatReading(reading: PageReading, problems: string[], status?: number): string {
	const lines = [
		`Page: ${reading.title || "(no title)"} — ${reading.url}${status !== undefined ? ` (answered ${status})` : ""}`,
	]
	if (reading.height > reading.view) {
		lines.push(`Scrolled to ${reading.scrollY} of ${reading.height} px; the window shows ${reading.view} px.`)
	}
	lines.push(
		"",
		reading.items.length
			? "Things you can use (give the number as target):"
			: "Nothing on the page can be clicked or typed in.",
	)
	lines.push(...reading.items)
	lines.push("", "Text:", reading.text || "(no text)")
	lines.push("", problems.length ? "Problems since you last looked:" : "No new console errors or failed requests.")
	lines.push(...problems.map((problem) => `- ${problem}`))
	return lines.join("\n")
}

export function formatNetwork(entries: NetworkEntry[], filter?: string): string {
	const want = filter?.trim().toLowerCase()
	const shown = want
		? entries.filter((e) =>
				`${e.method} ${e.status ?? ""} ${e.type} ${e.url} ${e.failure ?? ""}`.toLowerCase().includes(want),
			)
		: entries
	if (shown.length === 0)
		return want ? `No request matches "${filter}" (${entries.length} in all).` : "No requests since the page was opened."
	const lines = shown.map((e) => {
		const result = e.failure ? `failed (${e.failure})` : e.status !== undefined ? String(e.status) : "waiting"
		const time = e.ms !== undefined ? ` ${e.ms} ms` : ""
		const size = e.size !== undefined ? ` ${formatBytes(e.size)}` : ""
		return `#${e.id} ${e.method} ${result} ${e.type}${time}${size}${e.fromCache ? " (cache)" : ""} ${e.url}`
	})
	return [
		`${shown.length} of ${entries.length} requests (browser_read with what "request" and the id gives headers and bodies):`,
		...lines,
	].join("\n")
}

export function formatConsole(entries: ConsoleEntry[]): string {
	if (entries.length === 0) return "The console is empty since the page was opened."
	return entries.map((e) => `[${e.kind}] ${e.text}${e.where ? ` (${e.where})` : ""}`).join("\n")
}

function formatBytes(bytes: number): string {
	return bytes < 1024
		? `${bytes} B`
		: bytes < 1024 * 1024
			? `${(bytes / 1024).toFixed(1)} KB`
			: `${(bytes / 1024 / 1024).toFixed(1)} MB`
}

function formatAnswer(answer: unknown): string {
	if (answer === undefined) return "undefined"
	if (typeof answer === "string")
		return answer.length > 20_000 ? `${answer.slice(0, 20_000)}\n... (${answer.length - 20_000} more characters)` : answer
	try {
		const text = JSON.stringify(answer, null, 2)
		return text.length > 20_000 ? `${text.slice(0, 20_000)}\n... (${text.length - 20_000} more characters)` : text
	} catch {
		return String(answer)
	}
}

export function createBrowserTools(deps: BrowserToolDeps): AgentTool[] {
	const browser = () => deps.getBrowser()
	/** Shows the pane, and after the work passes the new requests to the memory. */
	const using = async <T>(sessionId: string | undefined, work: (b: ArborBrowser) => Promise<T>): Promise<T> => {
		deps.showPane?.()
		const b = browser()
		const before = b.networkEntries().at(-1)?.id ?? 0
		try {
			return await work(b)
		} finally {
			if (deps.onRequests) {
				const fresh = b.networkEntries().filter((e) => e.id > before)
				if (fresh.length) deps.onRequests(sessionId, fresh)
			}
		}
	}

	return [
		createTool<{ url: string }, string>({
			name: "browser_open",
			description: `Open a web page in Arbor's browser, which the user sees live beside the chat and can use too. To check a page you are building, start its dev server with a command first, then open its address (for example localhost:5173). Only to read a public page or documentation, a fetch tool is quicker when you have one; use the browser when the page needs JavaScript, a sign-in or clicks, or the user should see it. The console and network logs start again with each page opened. ${PAGE_HELP}`,
			inputSchema: {
				type: "object",
				properties: {
					url: { type: "string", description: "The address: http(s)://..., localhost:3000, or a file path." },
				},
				required: ["url"],
				additionalProperties: false,
			},
			timeoutMs: 60_000,
			execute: async (input, context) =>
				using(context.sessionId, async (b) => {
					const { status, reading } = await b.open(input.url)
					return formatReading(reading, b.problemsSinceLastLook(), status)
				}),
		}) as AgentTool,

		createTool<BrowserAction, string>({
			name: "browser_act",
			description: `Do one thing on the open page, as a person would: click, double_click, right_click, hover, type (into target, replacing what it holds; submit presses Enter after), press a key ("Enter", "Tab", "Escape", "Control+A"), select an option, check a box, scroll (target into view, or text "down", "up", "top", "bottom"), back, forward, reload, or wait (for text to appear, or a second). ${PAGE_HELP}`,
			inputSchema: {
				type: "object",
				properties: {
					action: {
						type: "string",
						enum: [
							"click",
							"double_click",
							"right_click",
							"hover",
							"type",
							"press",
							"select",
							"check",
							"scroll",
							"back",
							"forward",
							"reload",
							"wait",
						],
					},
					target: {
						type: "string",
						description: "What to act on: an [n] number from the last reading, a CSS selector, or the visible text.",
					},
					text: {
						type: "string",
						description:
							"The text to type, the key to press, the option to select, the scroll direction, or the text to wait for.",
					},
					submit: { type: "boolean", description: "With type: press Enter after typing." },
				},
				required: ["action"],
				additionalProperties: false,
			},
			timeoutMs: 60_000,
			execute: async (input, context) =>
				using(context.sessionId, async (b) => formatReading(await b.act(input), b.problemsSinceLastLook())),
		}) as AgentTool,

		createTool<
			{
				what?: "page" | "screenshot" | "full_screenshot" | "console" | "network" | "request"
				id?: number
				filter?: string
			},
			string | Part[]
		>({
			name: "browser_read",
			description:
				'Look at the open page without changing it. what: "page" (default; text, usable items and new problems, also after the user acted in the pane), "screenshot" (what the pane shows), "full_screenshot" (the whole page), "console" (every console message and uncaught error since the page was opened), "network" (every request: method, status, type, time, size; filter narrows it), "request" (one request\'s headers and bodies, by its id from the network list).',
			inputSchema: {
				type: "object",
				properties: {
					what: { type: "string", enum: ["page", "screenshot", "full_screenshot", "console", "network", "request"] },
					id: { type: "number", description: 'With "request": the request\'s number.' },
					filter: {
						type: "string",
						description: 'With "network": only requests whose method, status, type or address contains this.',
					},
				},
				additionalProperties: false,
			},
			timeoutMs: 30_000,
			execute: async (input, context) =>
				using(context.sessionId, async (b): Promise<string | Part[]> => {
					const what = input.what ?? "page"
					if (what === "page") return formatReading(await b.read(), b.problemsSinceLastLook())
					if (what === "console") return formatConsole(b.consoleEntries())
					if (what === "network") return formatNetwork(b.networkEntries(), input.filter)
					if (what === "request") {
						if (input.id === undefined) throw new Error('"request" needs the id from the network list.')
						return b.requestDetails(input.id)
					}
					const picture = await b.screenshot(what === "full_screenshot")
					if (context.metadata?.modelSupportsImages !== true) {
						return 'This model can\'t see pictures. browser_read with what "page" gives the page as text.'
					}
					return [
						{
							type: "text",
							text: `A screenshot of ${(await b.read()).url}${what === "full_screenshot" ? ", the whole page" : ""}.`,
						},
						{ type: "image", data: picture.toString("base64"), mediaType: "image/jpeg" },
					]
				}),
		}) as AgentTool,

		createTool<{ script: string }, string>({
			name: "browser_run",
			description:
				"Run JavaScript in the open page and get its answer as JSON: an expression (document.title), or statements that return one. Promises are awaited. For what the other browser tools can't do: read app state, call the page's functions, change the DOM, fetch from the page's origin.",
			inputSchema: {
				type: "object",
				properties: { script: { type: "string", description: "The JavaScript to run in the page." } },
				required: ["script"],
				additionalProperties: false,
			},
			timeoutMs: 60_000,
			execute: async (input, context) =>
				using(context.sessionId, async (b) => {
					const answer = formatAnswer(await b.evaluate(input.script))
					const problems = b.problemsSinceLastLook()
					return problems.length
						? `${answer}\n\nProblems since you last looked:\n${problems.map((p) => `- ${p}`).join("\n")}`
						: answer
				}),
		}) as AgentTool,

		createTool<
			{ action: "get" | "set" | "delete" | "clear"; kind: "cookies" | "local" | "session"; name?: string; value?: string },
			string
		>({
			name: "browser_storage",
			description:
				"Read or change the open page's cookies (including httpOnly ones), localStorage or sessionStorage. get without name gives all of them.",
			inputSchema: {
				type: "object",
				properties: {
					action: {
						type: "string",
						enum: ["get", "set", "delete", "clear"],
						description: "get reads; set and delete need name; clear empties the whole kind.",
					},
					kind: {
						type: "string",
						enum: ["cookies", "local", "session"],
						description: "The page's cookies, localStorage or sessionStorage.",
					},
					name: { type: "string", description: "The cookie's name or the key." },
					value: { type: "string", description: "With set: the new value." },
				},
				required: ["action", "kind"],
				additionalProperties: false,
			},
			timeoutMs: 30_000,
			execute: async (input, context) => using(context.sessionId, async (b) => formatAnswer(await b.storage(input))),
		}) as AgentTool,
	]
}
