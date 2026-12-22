/**
 * Fork: how the browser tools (fork-browser-tools.ts) and the memory tools (fork-memory-tools.ts) show in the chat:
 * a `forkBrowser` or `forkMemory` row that names the tool (`path`) and what it is called on (`content`).
 */

import type { ClineSayTool } from "@shared/ExtensionMessage"

const MAX_CHARS = 600

export function isBrowserTool(toolName: string): boolean {
	return toolName.startsWith("browser_") && toolName !== "browser_action"
}

export function isMemoryTool(toolName: string): boolean {
	return toolName === "memory_search" || toolName === "memory_read"
}

function text(input: Record<string, unknown> | undefined, key: string): string | undefined {
	const value = input?.[key]
	if (typeof value === "number") return String(value)
	return typeof value === "string" && value.trim() ? value.trim() : undefined
}

function clip(value: string): string {
	return value.length > MAX_CHARS ? `${value.slice(0, MAX_CHARS)}…` : value
}

export function browserSayTool(toolName: string, input: Record<string, unknown> | undefined): ClineSayTool {
	let content = ""
	switch (toolName) {
		case "browser_open":
			content = text(input, "url") ?? ""
			break
		case "browser_act": {
			const action = text(input, "action") ?? ""
			const target = text(input, "target")
			const typed = text(input, "text")
			content = [
				action,
				target && `on ${JSON.stringify(target)}`,
				typed !== undefined && `text ${JSON.stringify(typed)}`,
				input?.submit === true && "and submit",
			]
				.filter(Boolean)
				.join(" ")
			break
		}
		case "browser_read": {
			const what = text(input, "what") ?? "page"
			const id = text(input, "id")
			const filter = text(input, "filter")
			content = [what, id && `#${id}`, filter && `matching ${JSON.stringify(filter)}`].filter(Boolean).join(" ")
			break
		}
		case "browser_run":
			content = text(input, "script") ?? ""
			break
		case "browser_storage": {
			// A cookie's value may be a secret: only its name shows.
			content = [text(input, "action"), text(input, "kind"), text(input, "name")].filter(Boolean).join(" ")
			break
		}
	}
	return { tool: "forkBrowser", path: toolName, content: clip(content) }
}

export function memorySayTool(toolName: string, input: Record<string, unknown> | undefined): ClineSayTool {
	let content = ""
	if (toolName === "memory_search") {
		const filters = ["kind", "days", "folder", "project", "session"]
			.map((key) => text(input, key) && `${key} ${text(input, key)}`)
			.filter(Boolean)
		content = [text(input, "query") ?? "", ...filters].filter(Boolean).join(" · ")
	} else {
		content = [text(input, "id"), text(input, "around") && `around ${text(input, "around")}`].filter(Boolean).join(" ")
	}
	return { tool: "forkMemory", path: toolName, content: clip(content) }
}
