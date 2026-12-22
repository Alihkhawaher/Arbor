// Fork: the row of a browser tool (browser_open, _act, _read, _run, _storage) or a memory tool (memory_search,
// memory_read): what it does and on what, so the chat shows each step and an approval says what it is for
// (sdk/fork-tool-display.ts).
import type { ClineSayTool } from "@shared/ExtensionMessage"

const TITLES: Record<string, { ask: string; done: string }> = {
	browser_open: { ask: "Cline wants to open a page in the browser:", done: "Cline opened a page in the browser:" },
	browser_act: { ask: "Cline wants to use the page:", done: "Cline used the page:" },
	browser_read: { ask: "Cline wants to read the page:", done: "Cline read the page:" },
	browser_run: { ask: "Cline wants to run JavaScript in the page:", done: "Cline ran JavaScript in the page:" },
	browser_storage: { ask: "Cline wants to use the page's storage:", done: "Cline used the page's storage:" },
	memory_search: { ask: "Cline wants to search the session memory:", done: "Cline searched the session memory:" },
	memory_read: { ask: "Cline wants to read a line of the session memory:", done: "Cline read a line of the session memory:" },
}

export function ForkToolRow({ tool, isAsk, headerClassName }: { tool: ClineSayTool; isAsk: boolean; headerClassName: string }) {
	const browser = tool.tool === "forkBrowser"
	const title =
		TITLES[tool.path ?? ""] ??
		(browser
			? { ask: "Cline wants to use the browser:", done: "Cline used the browser:" }
			: { ask: "Cline wants to use the session memory:", done: "Cline used the session memory:" })
	const code = tool.path === "browser_run"
	return (
		<div data-testid={browser ? "fork-browser-row" : "fork-memory-row"}>
			<div className={headerClassName}>
				<span className={`codicon codicon-${browser ? "globe" : "history"}`} style={{ marginBottom: "-1.5px" }} />
				<span className="font-bold">{isAsk ? title.ask : title.done}</span>
			</div>
			{tool.content && (
				<div
					className={`bg-code border border-editor-group-border rounded-xs py-[9px] px-2.5 select-text break-words text-sm ${code ? "whitespace-pre-wrap font-mono" : ""}`}>
					{tool.content}
				</div>
			)}
		</div>
	)
}
