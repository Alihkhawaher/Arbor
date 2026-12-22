/**
 * Fork: the vault's tools for the model (fork-vault.ts). vault_list shows the secrets' names, what they are for and
 * when they were last used; vault_ask asks the user to put one in, in a password box. Neither ever returns a value:
 * a secret reaches only a connector's action that asks for it by name.
 */
import { type AgentTool, createTool } from "@cline/shared"
import { checkSecretName, SECRET_KINDS, type SecretKind, type Vault, type VaultEntry } from "./fork-vault"

export const VAULT_TOOLS = ["vault_list", "vault_ask"] as const

export interface VaultToolsDeps {
	vault: () => Vault
	/** Asks the user for the secret in a password box and puts it in; false when the user declines. */
	askUser: (request: { name: string; kind: SecretKind; label: string; why: string; sessionId?: string }) => Promise<boolean>
}

function when(ms: number | undefined): string {
	return ms ? new Date(ms).toLocaleString() : "never"
}

export function formatVaultList(entries: readonly VaultEntry[], filter = ""): string {
	const words = filter.toLowerCase().split(/\s+/).filter(Boolean)
	const shown = entries.filter((e) => words.every((w) => `${e.name} ${e.label} ${e.kind}`.toLowerCase().includes(w)))
	if (shown.length === 0) {
		return entries.length === 0
			? "The vault is empty."
			: `No secret in the vault matches "${filter}" (${entries.length} in all).`
	}
	return [
		`${shown.length} secret(s) in the vault (names only; values are never shown):`,
		...shown.map(
			(e) => `- ${e.name} (${e.kind})${e.label ? `: ${e.label}` : ""}; last used ${when(e.lastUsedMs)}, ${e.uses} use(s)`,
		),
		"A connector's action gets one with ctx.secrets.get(name); a connector's own secrets are named connectors/<connector>/<name>.",
	].join("\n")
}

export function createVaultTools(deps: VaultToolsDeps): AgentTool[] {
	const list = createTool<{ filter?: string }, string>({
		name: "vault_list",
		description:
			"List the secrets in Arbor's vault (API keys, tokens, passwords): their names, kind, what they are for and when they were last used. Values are never shown to you. Use it before writing a connector that needs a key, to find the name it is kept under.",
		inputSchema: {
			type: "object",
			properties: { filter: { type: "string", description: "Only secrets whose name or label has these words." } },
			additionalProperties: false,
		},
		execute: async (input) => formatVaultList(deps.vault().list(), String(input.filter ?? "")),
	})

	const ask = createTool<{ name: string; kind?: string; label?: string; why: string }, string>({
		name: "vault_ask",
		description:
			"Ask the user to put a secret in the vault under a name: they type it in a password box, and you never see it. Use it when a task needs a key that isn't there (vault_list). Then a connector's action can use it by that name. Never ask the user to paste a secret into the chat.",
		inputSchema: {
			type: "object",
			properties: {
				name: { type: "string", description: "The name to keep it under, e.g. weather/api_key." },
				kind: { type: "string", enum: [...SECRET_KINDS], description: "What it is (default api_key)." },
				label: { type: "string", description: "What it is for, shown in the vault, e.g. 'OpenWeather API key'." },
				why: { type: "string", description: "Why it is needed now, shown to the user when asked." },
			},
			required: ["name", "why"],
			additionalProperties: false,
		},
		execute: async (input, context) => {
			const name = checkSecretName(String(input.name ?? ""))
			const kind = SECRET_KINDS.includes(input.kind as SecretKind) ? (input.kind as SecretKind) : "api_key"
			const vault = deps.vault()
			const had = vault.has(name)
			const given = await deps.askUser({
				name,
				kind,
				label: String(input.label ?? "").trim(),
				why: String(input.why ?? "").trim(),
				sessionId: context.sessionId,
			})
			if (!given) {
				return `The user didn't give the secret "${name}"${had ? "; the one already in the vault is unchanged" : ""}. Don't ask again in this turn; tell them what it is needed for.`
			}
			return `The user ${had ? "changed" : "put"} the secret "${name}" in the vault. A connector's action can use it with ctx.secrets.get("${name}").`
		},
	})

	return [list, ask] as AgentTool[]
}
