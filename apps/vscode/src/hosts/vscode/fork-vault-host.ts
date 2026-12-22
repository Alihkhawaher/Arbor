// Fork: Arbor's vault in VS Code (sdk/fork-vault.ts): its key in VS Code's secret storage (the operating system's
// keychain), the password box the user types a secret into, the commands to add, manage and audit secrets, the
// connectors' secrets, and the model's tools.
import { randomBytes } from "node:crypto"
import type { AgentTool } from "@cline/shared"
import * as vscode from "vscode"
import { ExtensionRegistryInfo } from "@/registry"
import type { ConnectorSecrets, SecretUse } from "@/sdk/fork-connectors-runner"
import { arborFile } from "@/sdk/fork-json-file"
import { checkSecretName, SECRET_KINDS, type SecretKind, Vault, type VaultUse } from "@/sdk/fork-vault"
import { createVaultTools } from "@/sdk/fork-vault-tools"
import { Logger } from "@/shared/services/Logger"

const KEY_NAME = "arbor.vault.key"
let secretStorage: vscode.SecretStorage | undefined
let shared: Vault | undefined

export function arborVault(): Vault {
	shared ??= new Vault({
		file: arborFile("vault.db"),
		key: async (create) => {
			if (!secretStorage) {
				return undefined
			}
			const stored = await secretStorage.get(KEY_NAME)
			if (stored) {
				return Buffer.from(stored, "hex")
			}
			if (!create) {
				return undefined
			}
			const key = randomBytes(32)
			await secretStorage.store(KEY_NAME, key.toString("hex"))
			return key
		},
	})
	return shared
}

/** The password box: the user types the secret, and it goes straight into the vault. */
async function typeSecret(
	name: string,
	use: VaultUse,
	meta: { kind?: SecretKind; label?: string; why?: string },
): Promise<string | undefined> {
	const value = await vscode.window.showInputBox({
		title: `Arbor's vault: ${name}${meta.label ? ` (${meta.label})` : ""}`,
		prompt: `${meta.why ? `${meta.why} ` : ""}It is kept encrypted in Arbor's vault; the model never sees it.`,
		password: true,
		ignoreFocusOut: true,
	})
	if (!value) {
		return undefined
	}
	await arborVault().put(name, value, use, meta)
	return value
}

// ---- The connectors' secrets ----

const ownName = (connector: string, name: string) => `connectors/${connector}/${name}`

/**
 * A connector's secret: a plain name is the connector's own (connectors/<connector>/<name>), else one of the vault's
 * with that name; a name with a slash is the vault's. One that is missing is asked for in the password box.
 * Secrets kept in VS Code's secret storage by an earlier Arbor are moved into the vault when first used.
 */
function connectorSecrets(use?: SecretUse): ConnectorSecrets & { withUse: (use: SecretUse) => ConnectorSecrets } {
	const who = (connector: string): VaultUse => ({ who: `connector ${use?.action ?? connector}`, sessionId: use?.sessionId })
	return {
		withUse: (next) => connectorSecrets(next),
		get: async (connector, name, prompt) => {
			const vault = arborVault()
			const shared = name.includes("/")
			const own = shared ? name : ownName(connector, name)
			if (vault.has(own)) {
				return vault.get(own, who(connector))
			}
			if (!shared && vault.has(name)) {
				return vault.get(name, who(connector))
			}
			const earlier = shared ? undefined : await secretStorage?.get(own)
			if (earlier) {
				await vault.put(own, earlier, { who: "Arbor (moved from VS Code's secret storage)" }, { kind: "api_key" })
				return vault.get(own, who(connector))
			}
			return typeSecret(own, who(connector), {
				kind: "api_key",
				label: `for the connector ${connector}`,
				why: prompt || `The connector "${connector}" needs ${name}.`,
			})
		},
		set: async (connector, name, value) => {
			await arborVault().put(name.includes("/") ? name : ownName(connector, name), value, who(connector))
		},
	}
}

export const vaultConnectorSecrets = (): ConnectorSecrets => connectorSecrets()

// ---- The model's tools ----

export function createArborVaultTools(): AgentTool[] {
	return createVaultTools({
		vault: arborVault,
		askUser: async ({ name, kind, label, why, sessionId }) =>
			!!(await typeSecret(name, { who: "user, asked by the model", sessionId, reason: why }, { kind, label, why })),
	})
}

// ---- The user's commands ----

const COMMANDS = {
	add: `${ExtensionRegistryInfo.prefix}.vault.add`,
	manage: `${ExtensionRegistryInfo.prefix}.vault.manage`,
	log: `${ExtensionRegistryInfo.prefix}.vault.log`,
}

async function addSecret(): Promise<void> {
	const name = await vscode.window.showInputBox({
		title: "Arbor's vault: a new secret",
		prompt: "Its name, e.g. weather/api_key. Connectors and the model refer to it by this name.",
		validateInput: (text) => {
			try {
				checkSecretName(text)
				return undefined
			} catch (error) {
				return error instanceof Error ? error.message : String(error)
			}
		},
	})
	if (!name) {
		return
	}
	const kind = (await vscode.window.showQuickPick([...SECRET_KINDS], { title: "What kind of secret?" })) as
		| SecretKind
		| undefined
	if (!kind) {
		return
	}
	const label = await vscode.window.showInputBox({ title: "What is it for? (optional)", prompt: "Shown in the vault's list." })
	if (label === undefined) {
		return
	}
	if (await typeSecret(checkSecretName(name), { who: "user" }, { kind, label })) {
		void vscode.window.showInformationMessage(`Arbor: "${name}" is in the vault.`)
	}
}

function formatLog(name?: string): string {
	const rows = arborVault().log(500, name)
	const lines = rows.map(
		(r) =>
			`${new Date(r.at).toLocaleString()}  ${r.action.padEnd(7)}  ${r.name}  by ${r.who}${r.sessionId ? ` (session ${r.sessionId})` : ""}${r.reason ? `: ${r.reason}` : ""}`,
	)
	return [
		`Arbor's vault: the newest ${rows.length} uses${name ? ` of ${name}` : ""} (values are never logged)`,
		"",
		...lines,
	].join("\n")
}

async function showLog(name?: string): Promise<void> {
	const doc = await vscode.workspace.openTextDocument({ content: formatLog(name), language: "log" })
	await vscode.window.showTextDocument(doc, { preview: true })
}

async function manage(): Promise<void> {
	const entries = arborVault().list()
	if (entries.length === 0) {
		const add = await vscode.window.showInformationMessage("Arbor's vault is empty.", "Add a secret")
		if (add) {
			await addSecret()
		}
		return
	}
	const picked = await vscode.window.showQuickPick(
		entries.map((e) => ({
			label: e.name,
			description: `${e.kind}${e.label ? `, ${e.label}` : ""}`,
			detail: `last used ${e.lastUsedMs ? new Date(e.lastUsedMs).toLocaleString() : "never"}, ${e.uses} use(s)`,
		})),
		{ title: "Arbor's vault", placeHolder: "Pick a secret" },
	)
	if (!picked) {
		return
	}
	const choice = await vscode.window.showQuickPick(["Change its value", "Show its log", "Remove it"], { title: picked.label })
	if (choice === "Change its value") {
		await typeSecret(picked.label, { who: "user" }, {})
	} else if (choice === "Show its log") {
		await showLog(picked.label)
	} else if (choice === "Remove it") {
		const sure = await vscode.window.showWarningMessage(
			`Remove "${picked.label}" from the vault? Connectors that use it will ask for it again. It can't be undone.`,
			{ modal: true },
			"Remove",
		)
		if (sure === "Remove") {
			arborVault().remove(picked.label, { who: "user" })
		}
	}
}

export function registerVault(context: vscode.ExtensionContext): void {
	secretStorage = context.secrets
	const run = (work: () => Promise<void>) => async () => {
		try {
			await work()
		} catch (error) {
			Logger.error("[Arbor vault]", error)
			void vscode.window.showErrorMessage(`Arbor's vault: ${error instanceof Error ? error.message : String(error)}`)
		}
	}
	context.subscriptions.push(
		vscode.commands.registerCommand(COMMANDS.add, run(addSecret)),
		vscode.commands.registerCommand(COMMANDS.manage, run(manage)),
		vscode.commands.registerCommand(
			COMMANDS.log,
			run(() => showLog()),
		),
		{ dispose: () => shared?.close() },
	)
}
