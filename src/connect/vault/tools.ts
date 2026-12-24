/** What a model can do with the vault: see the names, and ask the user for one. No tool ever shows it a value. */

import type { Args, Check, Tool } from "../../api";
import { textOf } from "../util";
import type { VaultStore } from "./store";

/** Names that are Arbor's own business: no model asks for them and no connector reads them. */
const OWN = /^(provider|mcp|connectors|arbor|media|github)\/|\/sign-in$/;
export const isOpenName = (name: string) => !OWN.test(name);

export function vaultTools(vault: VaultStore): Tool[] {
	const check = (title: (args: Args) => string) => (args: Args): Check => ({ title: title(args), inPlan: true, changes: [] });
	return [{
		name: "vault_list", kind: "question", beyond: "the vault",
		about: "Lists the names of the keys that the user keeps in Arbor's vault, never their values. A connector's code can "
			+ "read one by its name.",
		schema: { type: "object", properties: {}, additionalProperties: false },
		check: check(() => "List the names in the vault"),
		async run() {
			const all = (await vault.list()).filter(
				({ name, kind }) => kind === "key" && (isOpenName(name) || name.startsWith("connectors/"))
			);
			return {
				ok: true,
				text: all.map(({ name, label }) => (label === name ? name : `${name}: ${label}`)).join("\n")
					|| "There is nothing for you in the vault yet.",
			};
		},
	}, {
		name: "vault_ask", kind: "question", beyond: "the vault",
		about: "Asks the user to type a secret (a key, a password, a token) into Arbor's vault, where a connector can read it. "
			+ "You never see it. Never ask for a secret in the chat.",
		schema: {
			type: "object", required: ["name", "why"], additionalProperties: false, properties: {
				name: {
					type: "string",
					description: "Its name in the vault, e.g. \"weather/api_key\"; for a connector's own secret "
						+ "\"connectors/<connector>/<name>\".",
				},
				why: { type: "string", description: "One sentence for the user: what it is for and where they find it." },
			},
		},
		check: check(({ why }) => `Ask for a secret: ${textOf(why)}`),
		async run(args, context) {
			const name = textOf(args.name);
			if (!/^[A-Za-z0-9][A-Za-z0-9._/-]{0,119}$/.test(name))
				return { ok: false, text: "A name has letters, digits, \".\", \"_\", \"-\" and \"/\", 120 at most." };
			if (!isOpenName(name) && !/^connectors\/[a-z0-9-]+\/[A-Za-z0-9._-]+$/.test(name))
				return { ok: false, text: "That name is Arbor's own. The user sets it in the settings." };
			const given = await context.askSecret(name, textOf(args.why) || "Arbor needs it.");
			return { ok: given, text: given ? `"${name}" is in the vault now.` : "The user didn't give it." };
		},
	}];
}
