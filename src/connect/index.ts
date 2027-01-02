/** What reaches out: the vault, MCP servers, connectors, and media. */

import { join } from "node:path";
import type { Connectors, Host, McpServers, Media, OldArbor, Secrets, Setting, ToolSource, Vault, VaultSync } from "../api";
import { ConnectorTools, FREE as CONNECTORS_FREE, TIME } from "./connectors/tools";
import { FFMPEG } from "./media/ffmpeg";
import { MADE, MediaTools } from "./media/make";
import { SERVER } from "./media/offers";
import { SEARCH } from "./mcp/search";
import { FREE as MCP_FREE, Servers } from "./mcp/servers";
import { PracticeShop } from "./practice";
import { VaultStore } from "./vault/store";
import { Sync } from "./vault/sync";
import { vaultTools } from "./vault/tools";

export interface Given {
	data: string; // Arbor's folder.
	files: string; // `src/connect/files`, wherever it was put.
	openLink(url: string): Promise<void>; // For signing in to MCP servers.
	old?: OldArbor; // Its vault is copied once.
	version?: string; // Arbor's own, for the Windows app.
}

export interface Connect { source: ToolSource; secrets: Secrets; vault: Vault; vaultSync: VaultSync; mcp: McpServers; servers(): string[]; connectors: Connectors; media: Media }

const line = (key: string, label: string, help: string, value = ""): Setting => ({
	key, label, help, page: "Media", kind: { type: "text", lines: false }, default: value,
});

const SETTINGS: Setting[] = [
	SEARCH,
	{
		key: MCP_FREE, page: "Approvals", label: "Use MCP servers without asking", kind: { type: "switch" }, default: false,
		help: "Their tools can do whatever the server can. Those that a server calls destructive still ask.",
	},
	{
		key: CONNECTORS_FREE, page: "Approvals", label: "Use connectors without asking", kind: { type: "switch" }, default: false,
		help: "Their actions that change something, and their tests. Destructive actions still ask.",
	},
	{
		key: TIME, page: "Connectors", label: "Time for an action", default: 60,
		kind: { type: "number", min: 1, max: 600, step: 1, unit: "seconds" },
		help: "One that takes longer is stopped, unless it says itself that it needs more.",
	},
	line(SERVER, "Media server", "The address of a server with OpenAI's endpoints for pictures, speech and video. It isn't needed for "
		+ "a provider that lists such models: every session has those. This one goes before them. "
		+ "Its key goes into the vault under the name media/key. It is for this server only: another one needs it typed in again."),
	line(MADE, "Folder for what is made", "Inside of the session's folder.", "media"),
	line(FFMPEG, "ffmpeg", "Where the program is, if it isn't found by itself. Videos, most sounds and large pictures need it."),
];

export function openConnect({ data, files, openLink, old, version }: Given): Connect {
	const own = join(data, "connect");
	let host: Host | null = null;
	const oldVault = old?.vaultKey && { file: join(old.folder, "data", "arbor", "vault.db"), key: old.vaultKey };
	const vault = new VaultStore(own, oldVault, () => {
		host?.tell({ type: "changed", what: "vault" });
		if (host) media.renew("vault");
	});
	const sync = new Sync(vault, version);
	const mcp = new Servers(own, vault, openLink, old && join(old.folder, "data", "settings"));
	const connectors = new ConnectorTools({ folder: join(data, "connectors"), data: own, files, node: process.execPath }, vault);
	const media = new MediaTools(own, vault);
	const practice = new PracticeShop(data, files, vault);
	return {
		secrets: vault, vault: vault.screen((what, changed) => host?.userDid(what, changed)), vaultSync: sync, mcp, connectors, media: { makes: async (session) => media.makes(session) }, servers: () => mcp.on(),
		source: {
			settings: SETTINGS,
			start(given) {
				host = given;
				sync.begin(given);
				for (const part of [mcp, connectors, media]) part.start(given);
			},
			ready: async (session) => void await Promise.all([media.ready(session), mcp.ready(session)]),
			changed: (what) => media.renew(what),
			tools: (session) => [...connectors.tools(), ...vaultTools(vault), ...practice.tools(session), ...media.tools(session), ...mcp.tools(session)],
			news: (session, told) => media.news(session, told),
			prompt: async () => connectors.prompt(),
			sessionGone: (session) => {
				connectors.forget(session);
				mcp.sessionGone(session);
			},
			async stop() {
				await sync.close();
				media.stop();
				practice.stop();
				connectors.stop();
				await mcp.stop();
				await vault.close();
			},
		},
	};
}
