/**
 * Fork: what the vault's tab (hosts/vscode/fork-vault-panel.ts) can ask for, apart from VS Code so it can be tested.
 * The page gets names, kinds, labels and the log. A value goes to it only when the user presses Show, and that is
 * logged like any other use; Copy goes to the clipboard without passing through the page.
 */
import { SECRET_KINDS, type SecretKind, type Vault, type VaultEntry, type VaultLogRow, type VaultUse } from "./fork-vault"

export type VaultPageRequest =
	| { type: "ready" }
	/** `original` is the secret being edited; without it a new one is added. No value: the kept one stays. */
	| { type: "save"; original?: string; name: string; kind: string; label: string; value?: string }
	| { type: "show" | "copy" | "remove" | "log"; name: string }

export type VaultPageReply =
	| { type: "entries"; entries: VaultEntry[] }
	| { type: "saved" | "copied" | "removed"; name: string }
	| { type: "value"; name: string; value: string }
	| { type: "log"; name: string; rows: VaultLogRow[] }
	| { type: "error"; text: string }

export interface VaultPageDeps {
	vault: () => Vault
	copy: (text: string) => Promise<void>
	confirmRemove: (name: string) => Promise<boolean>
}

const LOG_ROWS = 50
const by = (reason?: string): VaultUse => ({ who: "user", reason })

async function answer(request: VaultPageRequest, deps: VaultPageDeps): Promise<VaultPageReply[]> {
	const vault = deps.vault()
	const entries = (): VaultPageReply => ({ type: "entries", entries: vault.list() })
	const valueOf = async (name: string, reason: string) => {
		const value = await vault.get(name, by(reason))
		if (value === undefined) {
			throw new Error(`"${name}" is no longer in the vault.`)
		}
		return value
	}
	switch (request.type) {
		case "ready":
			return [entries()]
		case "save": {
			if (!SECRET_KINDS.includes(request.kind as SecretKind)) {
				throw new Error(`"${request.kind}" is not a kind of secret.`)
			}
			const change = { kind: request.kind as SecretKind, label: request.label.trim(), value: request.value || undefined }
			const name = request.original
				? await vault.edit(request.original, { ...change, name: request.name }, by())
				: await vault.add(request.name, change.value ?? "", by(), change)
			return [entries(), { type: "saved", name }]
		}
		case "show":
			return [{ type: "value", name: request.name, value: await valueOf(request.name, "shown in the vault's tab") }]
		case "copy":
			await deps.copy(await valueOf(request.name, "copied from the vault's tab"))
			return [{ type: "copied", name: request.name }]
		case "remove":
			if (!(await deps.confirmRemove(request.name))) {
				return []
			}
			vault.remove(request.name, by())
			return [entries(), { type: "removed", name: request.name }]
		case "log":
			return [{ type: "log", name: request.name, rows: vault.log(LOG_ROWS, request.name) }]
		default:
			return []
	}
}

export async function answerVaultPage(request: VaultPageRequest, deps: VaultPageDeps): Promise<VaultPageReply[]> {
	try {
		return await answer(request, deps)
	} catch (error) {
		return [{ type: "error", text: error instanceof Error ? error.message : String(error) }]
	}
}
