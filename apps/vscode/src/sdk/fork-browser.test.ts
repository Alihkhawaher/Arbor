// Fork: Arbor's browser (fork-browser.ts) and its tools, on a made-up page served on this computer. They need Chrome,
// Edge or Chromium installed, and are skipped without one.
import * as http from "node:http"
import type { AddressInfo } from "node:net"
import { afterAll, beforeAll, describe, expect, it } from "vitest"
import { ForkBrowser, findInstalledBrowser, normalizeUrl } from "./fork-browser"
import { createBrowserTools, formatNetwork } from "./fork-browser-tools"

const SHOP = `<!DOCTYPE html><html><head><title>Made-up shop</title></head><body>
<h1>Made-up shop</h1>
<input name="q" placeholder="Search">
<button id="find" onclick="find()">Find</button>
<a href="/about">About</a>
<select id="size" name="size"><option value="s">Small</option><option value="m">Medium</option><option value="l">Large</option></select>
<label><input type="checkbox" name="gift"> Gift wrap</label>
<button id="break" onclick="breakIt()">Break</button>
<div id="results"></div>
<script>
async function find() {
	const q = document.querySelector("input[name=q]").value;
	const answer = await (await fetch("/api/find?q=" + encodeURIComponent(q))).json();
	document.getElementById("results").textContent = "Found: " + answer.results.join(", ");
}
function breakIt() {
	fetch("/missing.png");
	setTimeout(() => { throw new Error("made-up failure") }, 0);
	console.error("made-up console error");
}
window.cart = { items: 2 };
</script></body></html>`

let server: http.Server
let base: string
const browserPath = findInstalledBrowser()

beforeAll(async () => {
	server = http.createServer((request, response) => {
		const url = new URL(request.url ?? "/", "http://localhost")
		if (url.pathname === "/") {
			response.writeHead(200, { "Content-Type": "text/html", "Set-Cookie": "session=made-up; HttpOnly; Path=/" })
			response.end(SHOP)
		} else if (url.pathname === "/about") {
			response.writeHead(200, { "Content-Type": "text/html" })
			response.end("<!DOCTYPE html><title>About</title><p>About us: a made-up shop.</p>")
		} else if (url.pathname === "/api/find") {
			response.writeHead(200, { "Content-Type": "application/json" })
			response.end(JSON.stringify({ results: [`${url.searchParams.get("q")} hat`, `${url.searchParams.get("q")} scarf`] }))
		} else {
			response.writeHead(404, { "Content-Type": "text/plain" })
			response.end("not here")
		}
	})
	await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve))
	base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`
})
afterAll(() => {
	server?.close()
})

describe("normalizeUrl", () => {
	it("makes addresses of what people type", () => {
		expect(normalizeUrl("localhost:3000")).toBe("http://localhost:3000")
		expect(normalizeUrl("example.com/a")).toBe("https://example.com/a")
		expect(normalizeUrl("http://x.test")).toBe("http://x.test")
		expect(normalizeUrl("C:\\site\\index.html")).toBe("file:///C:/site/index.html")
	})
})

describe.skipIf(!browserPath)("Arbor's browser", () => {
	const browser = new ForkBrowser()
	afterAll(() => browser.close(), 60_000)

	it("opens a page and reads its text and the things on it", async () => {
		const { status, reading } = await browser.open(base)
		expect(status).toBe(200)
		expect(reading.title).toBe("Made-up shop")
		expect(reading.items.join("\n")).toMatch(/\[\d+\] input "Search" name=q value=""/)
		expect(reading.items.join("\n")).toMatch(/\[\d+\] link "About" -> \/about/)
		expect(reading.text).toContain("Made-up shop")
		expect(browser.problemsSinceLastLook()).toEqual([])
	}, 60_000)

	it("types, clicks, and sees the answer and its request", async () => {
		await browser.act({ action: "type", target: "Search", text: "wool" })
		const reading = await browser.act({ action: "click", target: "Find" })
		expect(reading.text).toContain("Found: wool hat, wool scarf")
		const call = browser.networkEntries().find((e) => e.url.includes("/api/find"))
		expect(call).toMatchObject({ method: "GET", status: 200, type: "fetch" })
		const details = await browser.requestDetails(call!.id)
		expect(details).toContain("Response body:")
		expect(details).toContain('"wool hat"')
		expect(formatNetwork(browser.networkEntries(), "api")).toMatch(/#\d+ GET 200 fetch \d+ ms .*\/api\/find\?q=wool/)
	}, 60_000)

	it("reports uncaught errors, console errors and failed answers", async () => {
		await browser.act({ action: "click", target: "#break" })
		await new Promise((resolve) => setTimeout(resolve, 300))
		const problems = browser.problemsSinceLastLook().join("\n")
		expect(problems).toContain("uncaught error: Error: made-up failure")
		expect(problems).toContain("console error: made-up console error")
		expect(problems).toMatch(/GET .*\/missing\.png answered 404/)
		expect(browser.problemsSinceLastLook()).toEqual([])
	}, 60_000)

	it("selects, checks and goes back", async () => {
		await browser.act({ action: "select", target: "#size", text: "Large" })
		await browser.act({ action: "check", target: "Gift wrap" })
		expect(
			await browser.evaluate("[document.getElementById('size').value, document.querySelector('[name=gift]').checked]"),
		).toEqual(["l", true])
		const about = await browser.act({ action: "click", target: "About" })
		expect(about.text).toContain("About us")
		const back = await browser.act({ action: "back" })
		expect(back.title).toBe("Made-up shop")
	}, 60_000)

	it("runs JavaScript: expressions, statements and promises", async () => {
		expect(await browser.evaluate("window.cart")).toEqual({ items: 2 })
		expect(await browser.evaluate("const a = 20; return a + 22")).toBe(42)
		expect(await browser.evaluate("new Promise((r) => setTimeout(() => r('later'), 50))")).toBe("later")
	}, 60_000)

	it("reads and changes cookies, httpOnly too, and storage", async () => {
		const cookies = (await browser.storage({ action: "get", kind: "cookies" })) as { name: string; httpOnly?: boolean }[]
		expect(cookies).toContainEqual(expect.objectContaining({ name: "session", value: "made-up", httpOnly: true }))
		await browser.storage({ action: "set", kind: "cookies", name: "theme", value: "dark" })
		expect(await browser.evaluate("document.cookie")).toContain("theme=dark")
		await browser.storage({ action: "set", kind: "local", name: "draft", value: "hello" })
		expect(await browser.storage({ action: "get", kind: "local" })).toEqual({ draft: "hello" })
		await browser.storage({ action: "clear", kind: "local" })
		expect(await browser.storage({ action: "get", kind: "local", name: "draft" })).toBeNull()
	}, 60_000)

	it("takes screenshots, and shows the pane frames", async () => {
		const picture = await browser.screenshot()
		expect(picture.subarray(0, 2).toString("hex")).toBe("ffd8")
		const frames: number[] = []
		const stop = browser.onFrame((frame) => frames.push(frame.width))
		await browser.act({ action: "scroll", text: "down" })
		await browser.act({ action: "type", target: "Search", text: "silk" })
		await new Promise((resolve) => setTimeout(resolve, 500))
		stop()
		expect(frames.length).toBeGreaterThan(0)
		expect(frames[0]).toBe(1280)
	}, 60_000)

	it("lays the page out at the pane's size", async () => {
		await browser.resize(600, 500)
		expect(await browser.evaluate("[innerWidth, innerHeight]")).toEqual([600, 500])
		await browser.resize(1280, 800)
		expect(await browser.evaluate("innerWidth")).toBe(1280)
	}, 60_000)

	it("takes the user's clicks and typing from the pane", async () => {
		await browser.act({ action: "type", target: "Search", text: "" })
		const box = (await browser.evaluate(
			"(() => { const r = document.querySelector('input[name=q]').getBoundingClientRect(); return { x: r.x + 5, y: r.y + 5 } })()",
		)) as { x: number; y: number }
		await browser.input({ type: "mouse", action: "down", x: box.x, y: box.y })
		await browser.input({ type: "mouse", action: "up", x: box.x, y: box.y })
		for (const key of ["c", "o", "t", "t", "o", "n"]) {
			await browser.input({ type: "key", action: "down", key })
			await browser.input({ type: "key", action: "up", key })
		}
		expect(await browser.evaluate("document.querySelector('input[name=q]').value")).toBe("cotton")
	}, 60_000)

	it("gives the tools' answers in words the model can use", async () => {
		const shown: string[] = []
		const saved: number[] = []
		const tools = createBrowserTools({
			getBrowser: () => browser,
			showPane: () => shown.push("pane"),
			onRequests: (_session, entries) => saved.push(entries.length),
		})
		const run = (name: string, input: unknown, metadata: Record<string, unknown> = {}) =>
			tools.find((tool) => tool.name === name)!.execute(input as never, { agentId: "a", iteration: 1, metadata } as never)
		const opened = (await run("browser_open", { url: base })) as string
		expect(opened).toMatch(/^Page: Made-up shop — http:\/\/127\.0\.0\.1:\d+\/ \(answered 200\)/)
		expect(opened).toContain("Things you can use (give the number as target):")
		expect(shown.length).toBe(1)
		expect(saved[0]).toBeGreaterThan(0)
		expect(await run("browser_read", { what: "network" })).toMatch(/GET 200 document/)
		expect(await run("browser_read", { what: "screenshot" })).toContain("can't see pictures")
		const seen = (await run("browser_read", { what: "screenshot" }, { modelSupportsImages: true })) as { type: string }[]
		expect(seen.map((part) => part.type)).toEqual(["text", "image"])
		expect(await run("browser_run", { script: "document.title" })).toBe("Made-up shop")
		await expect(run("browser_act", { action: "click", target: "No such thing" })).rejects.toThrow(
			'Nothing on the page matches "No such thing"',
		)
	}, 60_000)
})
