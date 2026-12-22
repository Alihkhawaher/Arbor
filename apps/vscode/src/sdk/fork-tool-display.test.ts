// Fork: the chat rows of the browser and memory tools (fork-tool-display.ts).
import { describe, expect, it } from "vitest"
import { browserSayTool, isBrowserTool, isMemoryTool, memorySayTool } from "./fork-tool-display"

describe("browser and memory rows", () => {
	it("knows its tools, and not Cline's old browser_action", () => {
		expect(isBrowserTool("browser_open")).toBe(true)
		expect(isBrowserTool("browser_action")).toBe(false)
		expect(isMemoryTool("memory_search")).toBe(true)
		expect(isMemoryTool("memory_forget")).toBe(false)
	})

	it("says what each browser call is on", () => {
		expect(browserSayTool("browser_open", { url: "http://localhost:3000" })).toEqual({
			tool: "forkBrowser",
			path: "browser_open",
			content: "http://localhost:3000",
		})
		expect(browserSayTool("browser_act", { action: "type", target: "Search", text: "hats", submit: true }).content).toBe(
			'type on "Search" text "hats" and submit',
		)
		expect(browserSayTool("browser_act", { action: "click", target: 4 }).content).toBe('click on "4"')
		expect(browserSayTool("browser_read", { what: "request", id: 7 }).content).toBe("request #7")
		expect(browserSayTool("browser_read", { what: "network", filter: "api" }).content).toBe('network matching "api"')
		expect(browserSayTool("browser_run", { script: "x".repeat(700) }).content).toHaveLength(601)
	})

	it("never shows a cookie's value", () => {
		const row = browserSayTool("browser_storage", {
			action: "set",
			kind: "cookies",
			name: "session",
			value: "made-up-secret",
		})
		expect(row.content).toBe("set cookies session")
	})

	it("says what the memory is asked", () => {
		expect(memorySayTool("memory_search", { query: "checkout bug", kind: "network", days: 7 })).toEqual({
			tool: "forkMemory",
			path: "memory_search",
			content: "checkout bug · kind network · days 7",
		})
		expect(memorySayTool("memory_read", { id: 42, around: 2 }).content).toBe("42 around 2")
	})
})

describe("vault rows", () => {
	it("say which secret and why", async () => {
		const { vaultSayTool } = await import("./fork-tool-display")
		expect(vaultSayTool("vault_ask", { name: "shop/api_key", label: "Made-up shop", why: "to call its API" })).toEqual({
			tool: "forkVault",
			path: "vault_ask",
			content: "shop/api_key (Made-up shop)\nto call its API",
		})
		expect(vaultSayTool("vault_list", {}).content).toBe("")
	})
})
