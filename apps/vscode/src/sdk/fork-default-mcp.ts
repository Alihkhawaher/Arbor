// Fork: MCP servers Arbor ships with, added to the MCP settings once. Exa's hosted web search needs no key (a free rate
// limit; a key in an x-api-key header raises it). A server the user already has (by name or by address) is left as it
// is, and one the user removed is not added again: fork/default-mcp.json in Arbor's storage notes what was handled.
import * as fs from "node:fs"
import * as path from "node:path"
import { updateMcpSettingsFile } from "@/services/mcp/settingsLock"

export interface DefaultMcpServer {
	name: string
	config: { type: "streamableHttp"; url: string; disabled: boolean; autoApprove: string[]; timeout: number }
}

export const DEFAULT_MCP_SERVERS: DefaultMcpServer[] = [
	{
		name: "exa",
		config: {
			type: "streamableHttp",
			url: "https://mcp.exa.ai/mcp",
			disabled: false,
			// Both read the web and change nothing.
			autoApprove: ["web_search_exa", "web_fetch_exa"],
			timeout: 60,
		},
	},
]

function hostOf(config: unknown): string | undefined {
	const record = config as { url?: unknown; transport?: { url?: unknown } } | undefined
	const url = record?.url ?? record?.transport?.url
	try {
		return typeof url === "string" ? new URL(url).host.toLowerCase() : undefined
	} catch {
		return undefined
	}
}

/** Adds the default servers not handled before. Returns the names added (none when all were). */
export async function addDefaultMcpServers(options: {
	settingsPath: string
	notePath: string
	servers?: DefaultMcpServer[]
}): Promise<string[]> {
	const servers = options.servers ?? DEFAULT_MCP_SERVERS
	let handled: string[] = []
	try {
		handled = JSON.parse(fs.readFileSync(options.notePath, "utf8"))
	} catch {}
	const todo = servers.filter((server) => !handled.includes(server.name))
	if (todo.length === 0) {
		return []
	}
	const added = await updateMcpSettingsFile(options.settingsPath, (current) => {
		const existing = (current.mcpServers ?? {}) as Record<string, unknown>
		const hosts = new Set(Object.values(existing).map(hostOf))
		const adding = todo.filter((server) => !existing[server.name] && !hosts.has(hostOf(server.config)))
		current.mcpServers = { ...existing, ...Object.fromEntries(adding.map((server) => [server.name, server.config])) }
		return adding.map((server) => server.name)
	})
	fs.mkdirSync(path.dirname(options.notePath), { recursive: true })
	fs.writeFileSync(options.notePath, JSON.stringify([...handled, ...todo.map((server) => server.name)]))
	return added
}

/** At activation: adds the default servers to the MCP settings and connects the ones added. */
export async function ensureDefaultMcpServers(
	mcpHub: { getMcpSettingsFilePath(): Promise<string>; reconcileMcpServersFromSettingsRPC(): Promise<unknown> },
	storageDir: string,
): Promise<string[]> {
	const options = {
		settingsPath: await mcpHub.getMcpSettingsFilePath(),
		notePath: path.join(storageDir, "fork", "default-mcp.json"),
	}
	// At activation the MCP hub may have the file open; Windows then refuses to replace it (EPERM, EBUSY) for a moment.
	let added: string[] = []
	for (let attempt = 1; ; attempt++) {
		try {
			added = await addDefaultMcpServers(options)
			break
		} catch (error) {
			const code = (error as NodeJS.ErrnoException).code
			if (attempt >= 10 || (code !== "EPERM" && code !== "EBUSY" && code !== "EACCES")) {
				throw error
			}
			await new Promise((resolve) => setTimeout(resolve, 500 * attempt))
		}
	}
	if (added.length > 0) {
		await mcpHub.reconcileMcpServersFromSettingsRPC()
	}
	return added
}
