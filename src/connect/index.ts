/** MCP servers, connectors, media, the vault. */

import type { Connectors, McpServers, Secrets, ToolSource, Vault } from "../api";

export interface ConnectParts {
	data: string;
	/** The vault's key, 32 bytes, made at its first use: VS Code keeps it in its secret storage, the command line in a file of its own. */
	key(): Promise<Uint8Array>;
	/** Shows a page to the user, for a sign-in. */
	openLink(url: string): Promise<void>;
}

/** `secrets` goes to the engine, `mcp`, `vault` and `connectors` to the pages. */
export interface Connect {
	source: ToolSource;
	secrets: Secrets;
	mcp: McpServers;
	vault: Vault;
	connectors: Connectors;
}

export function openConnect(_parts: ConnectParts): Connect {
	throw new Error("src/connect is not written yet.");
}
