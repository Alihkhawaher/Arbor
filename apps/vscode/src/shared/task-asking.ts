/** Whether a task asks before it acts (src/sdk/task-asking.ts). */
export type Asking = "auto" | "bypass"

export const BYPASS_WARNING =
	"AI can make mistakes. In Bypass, Arbor runs commands, edits, the browser, MCP tools and connectors without asking. It still asks before a command deletes or overwrites files; its own deletes go to the recycle bin."
