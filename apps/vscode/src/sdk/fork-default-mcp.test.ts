import * as fs from "node:fs"
import * as os from "node:os"
import * as path from "node:path"
import { afterEach, describe, expect, it } from "vitest"
import { addDefaultMcpServers } from "./fork-default-mcp"

const made: string[] = []
function files(settings?: unknown) {
	const dir = fs.mkdtempSync(path.join(os.tmpdir(), "arbor-default-mcp-"))
	made.push(dir)
	const settingsPath = path.join(dir, "settings", "cline_mcp_settings.json")
	if (settings) {
		fs.mkdirSync(path.dirname(settingsPath), { recursive: true })
		fs.writeFileSync(settingsPath, JSON.stringify(settings))
	}
	return { settingsPath, notePath: path.join(dir, "arbor", "fork", "default-mcp.json") }
}
const read = (file: string) => JSON.parse(fs.readFileSync(file, "utf8")).mcpServers

afterEach(() => {
	for (const dir of made.splice(0)) {
		fs.rmSync(dir, { recursive: true, force: true })
	}
})

describe("Arbor's default MCP servers", () => {
	it("adds Exa's keyless web search on a fresh install, its two tools approved", async () => {
		const paths = files()
		expect(await addDefaultMcpServers(paths)).toEqual(["exa"])
		expect(read(paths.settingsPath).exa).toEqual({
			type: "streamableHttp",
			url: "https://mcp.exa.ai/mcp",
			disabled: false,
			autoApprove: ["web_search_exa", "web_fetch_exa"],
			timeout: 60,
		})
	})

	it("keeps the user's other servers, and a server of theirs at Exa's address as it is", async () => {
		const mine = { transport: { type: "streamableHttp", url: "https://mcp.exa.ai/mcp?x=1" }, timeout: 30 }
		const paths = files({ mcpServers: { "my-exa": mine, other: { command: "node", args: ["a.js"] } } })
		expect(await addDefaultMcpServers(paths)).toEqual([])
		expect(read(paths.settingsPath)).toEqual({ "my-exa": mine, other: { command: "node", args: ["a.js"] } })
	})

	it("adds it once: removed by the user, it stays removed", async () => {
		const paths = files()
		await addDefaultMcpServers(paths)
		fs.writeFileSync(paths.settingsPath, JSON.stringify({ mcpServers: {} }))
		expect(await addDefaultMcpServers(paths)).toEqual([])
		expect(read(paths.settingsPath)).toEqual({})
	})
})
