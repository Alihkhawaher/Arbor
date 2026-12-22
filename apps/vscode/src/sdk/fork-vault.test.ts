// Fork: Arbor's vault (fork-vault.ts) and its tools (fork-vault-tools.ts), on a made-up vault in a temporary folder.
import { randomBytes } from "node:crypto"
import * as fs from "node:fs"
import * as os from "node:os"
import * as path from "node:path"
import { afterEach, beforeEach, describe, expect, it } from "vitest"
import { Vault, VaultLockedError } from "./fork-vault"
import { createVaultTools, formatVaultList } from "./fork-vault-tools"

describe("the vault", () => {
	let dir: string
	let key: Buffer | undefined
	let vaults: Vault[]
	const make = () => {
		const vault = new Vault({
			file: path.join(dir, "vault.db"),
			key: async (create) => {
				if (!key && create) {
					key = randomBytes(32)
				}
				return key
			},
		})
		vaults.push(vault)
		return vault
	}

	beforeEach(() => {
		dir = fs.mkdtempSync(path.join(os.tmpdir(), "arbor-vault-"))
		key = undefined
		vaults = []
	})
	afterEach(() => {
		for (const vault of vaults) {
			vault.close()
		}
		fs.rmSync(dir, { recursive: true, force: true })
	})

	it("keeps a secret encrypted: the file never holds its text", async () => {
		const vault = make()
		await vault.put(
			"weather/api_key",
			"made-up-weather-key-123",
			{ who: "user" },
			{ kind: "api_key", label: "Made-up weather" },
		)
		expect(await vault.get("weather/api_key", { who: "connector weather.now" })).toBe("made-up-weather-key-123")
		vault.close()
		const bytes = fs.readFileSync(path.join(dir, "vault.db"))
		expect(bytes.includes(Buffer.from("made-up-weather-key-123"))).toBe(false)
		expect(bytes.includes(Buffer.from("weather/api_key"))).toBe(true)
	})

	it("lists names, kinds and uses, never values", async () => {
		const vault = make()
		await vault.put("a/token", "made-up-token", { who: "user" }, { kind: "token", label: "A" })
		await vault.get("a/token", { who: "connector a.x", sessionId: "s1" })
		await vault.get("a/token", { who: "connector a.y", sessionId: "s1" })
		const [entry] = vault.list()
		expect(entry).toMatchObject({ name: "a/token", kind: "token", label: "A", uses: 2 })
		const text = formatVaultList(vault.list())
		expect(text).toContain("a/token (token): A")
		expect(text).not.toContain("made-up-token")
	})

	it("logs every use: who, which session, and what was done", async () => {
		const vault = make()
		await vault.put("svc/key", "made-up-1", { who: "user" })
		await vault.put("svc/key", "made-up-2", { who: "user" })
		await vault.get("svc/key", { who: "connector svc.call", sessionId: "s9", reason: "list items" })
		await vault.get("nope", { who: "connector svc.call" })
		vault.remove("svc/key", { who: "user" })
		const log = vault.log()
		expect(log.map((r) => r.action)).toEqual(["remove", "missing", "read", "change", "add"])
		expect(log[2]).toMatchObject({ who: "connector svc.call", sessionId: "s9", reason: "list items" })
		expect(JSON.stringify(log)).not.toContain("made-up")
		expect(vault.has("svc/key")).toBe(false)
	})

	it("won't open with another key, and changes nothing", async () => {
		const vault = make()
		await vault.put("x/key", "made-up-x", { who: "user" })
		vault.close()
		key = randomBytes(32)
		const other = make()
		await expect(other.get("x/key", { who: "user" })).rejects.toBeInstanceOf(VaultLockedError)
		await expect(other.put("y/key", "made-up-y", { who: "user" })).rejects.toBeInstanceOf(VaultLockedError)
		expect(other.list().map((e) => e.name)).toEqual(["x/key"])
	})

	it("won't open when the keychain lost its key", async () => {
		const vault = make()
		await vault.put("x/key", "made-up-x", { who: "user" })
		vault.close()
		key = undefined
		await expect(make().get("x/key", { who: "user" })).rejects.toThrow(/not in this computer's keychain/)
	})

	it("binds a value to its name", async () => {
		const vault = make()
		await vault.put("one", "made-up-one", { who: "user" })
		await vault.put("two", "made-up-two", { who: "user" })
		// Swap the two rows' values in the file: neither opens under the other's name.
		const db = (vault as unknown as { database(): { exec(sql: string): void } }).database()
		db.exec(`UPDATE secrets SET name = 'tmp' WHERE name = 'one';
			UPDATE secrets SET name = 'one' WHERE name = 'two';
			UPDATE secrets SET name = 'two' WHERE name = 'tmp';`)
		await expect(vault.get("one", { who: "user" })).rejects.toThrow()
	})

	it("refuses bad names and empty values", async () => {
		const vault = make()
		await expect(vault.put("../x", "v", { who: "user" })).rejects.toThrow(/not a secret's name/)
		await expect(vault.put("ok", "", { who: "user" })).rejects.toThrow(/empty/)
	})

	it("vault_ask puts what the user types, and never says it", async () => {
		const vault = make()
		const asked: unknown[] = []
		const [list, ask] = createVaultTools({
			vault: () => vault,
			askUser: async (request) => {
				asked.push(request)
				await vault.put(request.name, "made-up-typed", { who: "user", sessionId: request.sessionId }, request)
				return true
			},
		})
		const context = { sessionId: "s1", agentId: "a", conversationId: "s1", iteration: 1 } as never
		const answer = String(
			await ask.execute({ name: "maps/key", label: "Made-up maps", why: "to find a place" } as never, context),
		)
		expect(answer).toContain('put the secret "maps/key" in the vault')
		expect(answer).not.toContain("made-up-typed")
		expect(asked[0]).toMatchObject({ name: "maps/key", kind: "api_key", why: "to find a place", sessionId: "s1" })
		expect(String(await list.execute({} as never, context))).toContain("maps/key (api_key): Made-up maps")
	})
})
