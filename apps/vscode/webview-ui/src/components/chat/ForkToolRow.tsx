// Fork: the row of a browser tool (browser_open, _act, _read, _run, _storage), a session tool (start_session,
// send_to_session, list_sessions, list_models, continue_later) or a memory tool (memory_search, memory_read): what
// it does and on what, so the chat shows each step and an approval says what it is for (sdk/fork-tool-display.ts).
import type { ClineSayTool } from "@shared/ExtensionMessage"

const TITLES: Record<string, { ask: string; done: string }> = {
	browser_open: { ask: "Cline wants to open a page in the browser:", done: "Cline opened a page in the browser:" },
	browser_act: { ask: "Cline wants to use the page:", done: "Cline used the page:" },
	browser_read: { ask: "Cline wants to read the page:", done: "Cline read the page:" },
	browser_run: { ask: "Cline wants to run JavaScript in the page:", done: "Cline ran JavaScript in the page:" },
	browser_storage: { ask: "Cline wants to use the page's storage:", done: "Cline used the page's storage:" },
	memory_search: { ask: "Cline wants to search the session memory:", done: "Cline searched the session memory:" },
	start_session: { ask: "Cline wants to start another session:", done: "Cline started another session:" },
	send_to_session: { ask: "Cline wants to message a session:", done: "Cline messaged a session:" },
	list_sessions: { ask: "Cline wants to list the sessions", done: "Cline listed the sessions" },
	list_models: { ask: "Cline wants to list the providers and models:", done: "Cline listed the providers and models:" },
	list_media_models: { ask: "Cline wants to list the media models:", done: "Cline listed the media models:" },
	continue_later: { ask: "Cline wants to set a timer to carry on:", done: "Cline set a timer to carry on:" },
	vault_list: { ask: "Cline wants to list the secrets in the vault:", done: "Cline listed the secrets in the vault:" },
	vault_ask: { ask: "Cline asks you to put a secret in the vault:", done: "Cline asked you to put a secret in the vault:" },
	memory_read: { ask: "Cline wants to read a line of the session memory:", done: "Cline read a line of the session memory:" },
}

const FALLBACK = {
	browser: { ask: "Cline wants to use the browser:", done: "Cline used the browser:" },
	session: { ask: "Cline wants to work with another session:", done: "Cline worked with another session:" },
	memory: { ask: "Cline wants to use the session memory:", done: "Cline used the session memory:" },
	vault: { ask: "Cline wants to use the vault:", done: "Cline used the vault:" },
}
const ICONS = { browser: "globe", session: "comment-discussion", memory: "history", vault: "lock" }

export function ForkToolRow({ tool, isAsk, headerClassName }: { tool: ClineSayTool; isAsk: boolean; headerClassName: string }) {
	const kind =
		tool.tool === "forkBrowser"
			? "browser"
			: tool.tool === "forkSession"
				? "session"
				: tool.tool === "forkVault"
					? "vault"
					: "memory"
	const title = TITLES[tool.path ?? ""] ?? FALLBACK[kind]
	const code = tool.path === "browser_run"
	return (
		<div data-testid={`fork-${kind}-row`}>
			<div className={headerClassName}>
				<span className={`codicon codicon-${ICONS[kind]}`} style={{ marginBottom: "-1.5px" }} />
				<span className="font-bold">{isAsk ? title.ask : title.done}</span>
			</div>
			{tool.content && (
				<div
					className={`bg-code border border-editor-group-border rounded-xs py-[9px] px-2.5 select-text break-words text-sm whitespace-pre-wrap ${code ? "font-mono" : ""}`}>
					{tool.content}
				</div>
			)}
		</div>
	)
}
