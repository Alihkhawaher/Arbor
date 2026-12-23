import { useExtensionState } from "@/context/ExtensionStateContext"

/** What it means that MCP tools run without a question; nothing while they ask. */
const McpNotice = () => {
	const { autoApprovalSettings } = useExtensionState()
	if (!autoApprovalSettings.actions.useMcp) {
		return null
	}
	return (
		<div className="flex gap-2 mb-2.5 text-xs text-(--vscode-editorWarning-foreground)" role="note">
			<span aria-hidden="true" className="codicon codicon-warning" />
			<span>
				AI can make mistakes. While "Use MCP servers" is on, Arbor runs every tool of your MCP servers without asking,
				including those that change things. One its server marks as destructive still asks.
			</span>
		</div>
	)
}

export default McpNotice
