import { defaultMcpToolNameTransform } from "@cline/core"
import type { McpServer } from "@shared/mcp"

/** The name the SDK gives an MCP tool: a server's name may have characters a model's tool name can't. */
export function mcpToolName(serverName: string, toolName: string): string {
	return defaultMcpToolNameTransform({ serverName, toolName })
}

let servers: () => McpServer[] = () => []

/** Where to look up the servers; the main controller's hub, which every tab shares. */
export function knowMcpServers(get: () => McpServer[]): void {
	servers = get
}

/**
 * The server and tool that `calledName` stands for, by their own names, as the page and the settings know them. The
 * name alone doesn't say: a space becomes "_", and a changed or long name gets a hash at its end.
 */
export function mcpToolOf(calledName: string): { serverName: string; toolName: string } | undefined {
	for (const server of servers()) {
		const tool = server.tools?.find((one) => mcpToolName(server.name, one.name) === calledName)
		if (tool) {
			return { serverName: server.name, toolName: tool.name }
		}
	}
	return undefined
}
