/**
 * Fork: how the connectors' tools (fork-connectors-tools.ts) show in the chat: a `forkConnector` row that names the
 * tool, the connector and action, and the arguments, so an approval says what it is for.
 */

import type { ClineSayTool } from "@shared/ExtensionMessage"

const MAX_ARGS_CHARS = 1000

export function isConnectorTool(toolName: string): boolean {
	return toolName.startsWith("connectors_")
}

function text(input: Record<string, unknown> | undefined, key: string): string | undefined {
	const value = input?.[key]
	return typeof value === "string" && value.trim() ? value.trim() : undefined
}

/** The row for a connector tool's call: `path` is the tool, `content` what it is called on. */
export function connectorSayTool(toolName: string, input: Record<string, unknown> | undefined): ClineSayTool {
	const name = text(input, "name")
	const action = text(input, "action")
	const target = name && action ? `${name}.${action}` : (name ?? text(input, "query") ?? "")
	let args = ""
	if (input?.args && typeof input.args === "object" && Object.keys(input.args).length) {
		args = JSON.stringify(input.args, null, 2)
		if (args.length > MAX_ARGS_CHARS) {
			args = `${args.slice(0, MAX_ARGS_CHARS)}…`
		}
	}
	return { tool: "forkConnector", path: toolName, content: args ? `${target}\n${args}` : target }
}
