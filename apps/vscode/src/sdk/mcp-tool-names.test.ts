import type { McpServer } from "@shared/mcp"
import { afterEach, expect, it } from "vitest"
import { knowMcpServers, mcpToolName, mcpToolOf } from "./mcp-tool-names"

afterEach(() => knowMcpServers(() => []))

it("finds a tool's own name and its server's, also with a space or a long name", () => {
	const long = "a-name-that-is-longer-than-a-tool-of-a-model-may-be-called-in-all"
	const server = (name: string, ...tools: string[]) => ({ name, tools: tools.map((tool) => ({ name: tool })) }) as McpServer
	knowMcpServers(() => [server("made up", "look", "change"), server("plain", "look", long)])
	expect(mcpToolName("made up", "change")).not.toBe("made up__change")
	for (const [serverName, toolName] of [
		["made up", "change"],
		["plain", "look"],
		["plain", long],
	]) {
		expect(mcpToolOf(mcpToolName(serverName, toolName))).toEqual({ serverName, toolName })
	}
	expect(mcpToolOf("gone__look")).toBeUndefined()
})
