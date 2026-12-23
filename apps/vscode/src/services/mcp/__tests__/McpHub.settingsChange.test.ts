import { expect, it } from "bun:test"
import { McpHub } from "../McpHub"
import { McpSettingsSchema } from "../schemas"

const read = (server: object) =>
	McpSettingsSchema.parse({ mcpServers: { one: { command: "node", args: ["server.js"], ...server } } }).mcpServers.one

it("reconnects a server when how it is started changes, not for a tick to not ask again", async () => {
	const hub = Object.create(McpHub.prototype)
	const reconnected: string[] = []
	const started = (config: object) => ({
		server: { name: "one", config: JSON.stringify(config), status: "connected", tools: [{ name: "change" }] },
	})
	Object.assign(hub, {
		connections: [started(read({}))],
		fileWatchers: new Map(),
		deleteConnection: async () => {},
		notifyWebviewOfServerChanges: async () => {},
		connectToServer: async (name: string) => reconnected.push(name),
	})

	await hub.updateServerConnections({ one: read({ autoApprove: ["change"] }) })
	expect(reconnected).toEqual([])
	expect(hub.connections[0].server.tools).toEqual([{ name: "change", autoApprove: true }])

	await hub.updateServerConnections({ one: read({ args: ["other.js"], autoApprove: ["change"] }) })
	expect(reconnected).toEqual(["one"])
})
