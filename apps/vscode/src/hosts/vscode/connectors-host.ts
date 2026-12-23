// Arbor's connectors in VS Code: the settings (`arbor.connectors.*`), the folders, the secrets in Arbor's vault,
// and the tools for a session (sdk/connectors-tools.ts).
import * as fs from "node:fs"
import * as path from "node:path"
import type { AgentTool, AgentToolContext } from "@cline/shared"
import * as vscode from "vscode"
import { HostProvider } from "@/hosts/host-provider"
import { ExtensionRegistryInfo } from "@/registry"
import { ConnectorIndex, type ConnectorRoot } from "@/sdk/connectors"
import { ConnectorRunner } from "@/sdk/connectors-runner"
import { createConnectorTools } from "@/sdk/connectors-tools"
import { Logger } from "@/shared/services/Logger"
import { vaultConnectorSecrets } from "./vault-host"

/** The folder bundled with the extension: runner.mjs, BUILD.md and builtin/. */
const ASSETS = "connectors"
const DEFAULT_TIMEOUT_SECONDS = 60

function config() {
	return vscode.workspace.getConfiguration(`${ExtensionRegistryInfo.prefix}.connectors`)
}

function storageFolder(): string {
	return path.join(HostProvider.get().globalStorageFsPath, "fork")
}

export function defaultConnectorsFolder(): string {
	return path.join(storageFolder(), "connectors")
}

/** The user's connectors folder: the setting (a folder of its own, a git repo they keep), or Arbor's default. */
export function connectorsFolder(): string {
	const set = (config().get<string>("folder", "") ?? "").trim()
	if (!set) {
		return defaultConnectorsFolder()
	}
	const home = process.env.USERPROFILE || process.env.HOME || ""
	return path.resolve(set.startsWith("~") && home ? path.join(home, set.slice(1)) : set)
}

function assets(): string {
	return path.join(HostProvider.get().extensionFsPath, ASSETS)
}

let shared: { runner: ConnectorRunner; index: ConnectorIndex } | undefined

function connectors() {
	if (!shared) {
		const runner = new ConnectorRunner({ runnerPath: path.join(assets(), "runner.mjs") })
		const roots = (): ConnectorRoot[] => [
			{ folder: path.join(assets(), "builtin"), builtin: true },
			{ folder: connectorsFolder(), builtin: false },
		]
		shared = { runner, index: new ConnectorIndex({ roots, describer: runner }) }
	}
	return shared
}

type Answer = string | Array<{ type: string; text?: string }>

/** The user's answer to a question, as text. */
export function answerText(answer: Answer): string {
	return typeof answer === "string"
		? answer
		: answer
				.map((part) => (part.type === "text" ? (part.text ?? "") : ""))
				.join("")
				.trim()
}

/** The connectors' tools for a session; none when the user turned them off. */
export function createArborConnectorTools(deps: {
	ask: (question: string, options: string[], context: AgentToolContext) => Promise<Answer>
}): AgentTool[] {
	if (config().get<boolean>("enabled", true) === false) {
		return []
	}
	const { runner, index } = connectors()
	const folder = connectorsFolder()
	if (folder === defaultConnectorsFolder()) {
		try {
			fs.mkdirSync(folder, { recursive: true })
		} catch (error) {
			Logger.warn(`[connectors] Could not make ${folder}: ${error}`)
		}
	}
	index.watch()
	// Read the connectors now, so the first call finds the index ready.
	void index.refresh().catch((error) => Logger.warn(`[connectors] Index failed: ${error}`))
	return createConnectorTools({
		index,
		runner,
		// The secrets are in Arbor's vault (vault-host.ts), each use logged.
		secrets: vaultConnectorSecrets(),
		userFolder: connectorsFolder,
		builtinFolder: path.join(assets(), "builtin"),
		dataFolder: (connector) => path.join(storageFolder(), "connectors-data", connector),
		logFolder: () => path.join(storageFolder(), "connectors-logs"),
		guardsFile: () => path.join(storageFolder(), "connectors-guards.json"),
		timeoutMs: () => {
			const seconds = Number(config().get<number>("timeoutSeconds", DEFAULT_TIMEOUT_SECONDS))
			return Math.min(Math.max(Number.isFinite(seconds) ? seconds : DEFAULT_TIMEOUT_SECONDS, 1), 600) * 1000
		},
		buildGuide: () => fs.readFileSync(path.join(assets(), "BUILD.md"), "utf8"),
		ask: async (question, options, context) => answerText(await deps.ask(question, options, context)),
	})
}
