// Fork: Arbor's connectors in VS Code: the settings (`arbor.connectors.*`), the folders, the secrets in VS Code's
// secret storage, and the tools for a session (sdk/fork-connectors-tools.ts).
import * as fs from "node:fs"
import * as path from "node:path"
import type { AgentTool, AgentToolContext } from "@cline/shared"
import * as vscode from "vscode"
import { HostProvider } from "@/hosts/host-provider"
import { ExtensionRegistryInfo } from "@/registry"
import { ConnectorIndex, type ConnectorRoot } from "@/sdk/fork-connectors"
import { ConnectorRunner, type ConnectorSecrets } from "@/sdk/fork-connectors-runner"
import { createConnectorTools } from "@/sdk/fork-connectors-tools"
import { Logger } from "@/shared/services/Logger"

/** The folder bundled with the extension: runner.mjs, BUILD.md and builtin/. */
const ASSETS = "connectors"
const DEFAULT_TIMEOUT_SECONDS = 60

let secretStorage: vscode.SecretStorage | undefined

/** Called once at activation: connectors keep their secrets in VS Code's secret storage. */
export function useConnectorSecrets(context: vscode.ExtensionContext): void {
	secretStorage = context.secrets
}

function config() {
	return vscode.workspace.getConfiguration(`${ExtensionRegistryInfo.prefix}.connectors`)
}

function forkStorage(): string {
	return path.join(HostProvider.get().globalStorageFsPath, "fork")
}

export function defaultConnectorsFolder(): string {
	return path.join(forkStorage(), "connectors")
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

const secretKey = (connector: string, name: string) => `connectors/${connector}/${name}`

const vscodeSecrets: ConnectorSecrets = {
	get: async (connector, name, prompt) => {
		if (!secretStorage) {
			throw new Error("VS Code's secret storage is not ready.")
		}
		const known = await secretStorage.get(secretKey(connector, name))
		if (known !== undefined) {
			return known
		}
		// The user types it in a password box; the model never sees it.
		const typed = await vscode.window.showInputBox({
			title: `Arbor connector "${connector}" needs a secret: ${name}`,
			prompt: prompt || `The value of ${name} for the connector ${connector}. It is kept in VS Code's secret storage.`,
			password: true,
			ignoreFocusOut: true,
		})
		if (!typed) {
			return undefined
		}
		await secretStorage.store(secretKey(connector, name), typed)
		return typed
	},
	set: async (connector, name, value) => {
		if (!secretStorage) {
			throw new Error("VS Code's secret storage is not ready.")
		}
		await secretStorage.store(secretKey(connector, name), value)
	},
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
		secrets: vscodeSecrets,
		userFolder: connectorsFolder,
		builtinFolder: path.join(assets(), "builtin"),
		dataFolder: (connector) => path.join(forkStorage(), "connectors-data", connector),
		logFolder: () => path.join(forkStorage(), "connectors-logs"),
		timeoutMs: () => {
			const seconds = Number(config().get<number>("timeoutSeconds", DEFAULT_TIMEOUT_SECONDS))
			return Math.min(Math.max(Number.isFinite(seconds) ? seconds : DEFAULT_TIMEOUT_SECONDS, 1), 600) * 1000
		},
		buildGuide: () => fs.readFileSync(path.join(assets(), "BUILD.md"), "utf8"),
		ask: async (question, options, context) => {
			const answer = await deps.ask(question, options, context)
			return typeof answer === "string"
				? answer
				: answer
						.map((part) => (part.type === "text" ? (part.text ?? "") : ""))
						.join("")
						.trim()
		},
	})
}
