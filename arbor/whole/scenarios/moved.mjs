/** What the Arbor before this one left behind comes along: read by the code of the extension, without VS Code. */

import { execFile } from "node:child_process"
import { createCipheriv, createHash, randomBytes } from "node:crypto"
import { mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs"
import { dirname, join } from "node:path"
import { DatabaseSync } from "node:sqlite"
import { promisify } from "node:util"
import { until } from "../page.mjs"
import { bundle } from "../world.mjs"

/** As `src/vscode/index.ts` does it at the first start: opens the program with the old vault, moves, and closes. */
const MOVER = `import { homedir } from "node:os"
import { openArbor } from "@/program"
import { moveOver } from "@/vscode/move"
const { key, storage, documents, settings } = JSON.parse(process.argv[2])
const data = homedir() + "/.arbor"
const old = { file: data + "/data/arbor/vault.db", key: async () => key }
const parts = await openArbor({ data, old, files: (part) => "@/" + part + "/files", openLink: async () => {} })
const moved = await moveOver({ data, storage, setting: (name) => settings[name], documents: async () => [documents], parts })
const alive = setInterval(() => {}, 1000)
const begun = Date.now()
await parts.close()
console.log(JSON.stringify({ ...moved, problems: parts.problems, closing: Date.now() - begun }))
process.exit()`

const said = (text, ts) => ({ role: "user", ts, content: [{ type: "text", text: `<user_input mode="act">${text}</user_input>` }] })
const answer = (ts, ...content) => ({ role: "assistant", ts, content, modelInfo: { id: "birch-small", provider: "openai-compatible" }, metrics: { inputTokens: 900, outputTokens: 40, cacheReadTokens: 800 } })

/** The old vault's file, with this key. */
function oldVault(file, key, values) {
	const db = new DatabaseSync(file)
	db.exec("CREATE TABLE secrets (name TEXT PRIMARY KEY, kind TEXT, label TEXT, iv TEXT, tag TEXT, data TEXT, added_ms INTEGER, changed_ms INTEGER)")
	for (const [name, value] of Object.entries({ "\u0000vault-check": "arbor-vault", ...values })) {
		const iv = randomBytes(12)
		const cipher = createCipheriv("aes-256-gcm", key, iv).setAAD(Buffer.from(name))
		const data = Buffer.concat([cipher.update(value, "utf8"), cipher.final()])
		db.prepare("INSERT INTO secrets VALUES (?, 'text', 'Old one', ?, ?, ?, 1, 2)").run(name, ...[iv, cipher.getAuthTag(), data].map((part) => part.toString("base64")))
	}
	db.close()
}

/** All an old Arbor may have had. `put` writes a file, an object as JSON. */
function oldData(w, put, storage, documents) {
	const session = (id, prompt, messages, metadata = {}) => {
		put(`${w.data}/data/sessions/${id}/${id}.json`, { session_id: id, started_at: "2026-11-02T03:04:05.000Z", provider: "openai-compatible", model: "birch-small", cwd: w.project, prompt, metadata })
		put(`${w.data}/data/sessions/${id}/${id}.messages.json`, { messages })
	}
	put(`${w.data}/data/settings/providers.json`, { lastUsedProvider: "openai-compatible", providers: {
		"openai-compatible": { settings: { provider: "openai-compatible", apiKey: w.server.key, model: "birch-small", baseUrl: w.server.url } }, strange: { settings: { apiKey: "x" } },
	} })
	put(`${w.data}/data/settings/cline_mcp_settings.json`, { mcpServers: {
		notes: { type: "stdio", command: process.execPath, args: [join(import.meta.dirname, "../mcp.mjs")], env: { NOTES_KEY: "an old key" }, autoApprove: ["note_down"] },
		resting: { type: "streamableHttp", url: "https://example.invalid/mcp", disabled: true },
	} })
	put(`${w.data}/data/arbor/projects.json`, { projects: [{ id: "hats", name: "Hat shop", folder: w.project, createdMs: 1 }], members: { talk: "hats" } })
	put(`${w.data}/data/arbor/subtasks.json`, { look: "talk" })
	const pixel = { type: "image", source: { type: "base64", media_type: "image/png", data: "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==" } }
	session("talk", "The hats are green", [
		{ ...said("The hats are green", 1e12), content: [...said("The hats are green").content, pixel] },
		answer(1e12 + 1, { type: "thinking", thinking: "I look." }, { type: "text", text: "I look." }, { type: "tool_use", id: "one", name: "read_files", input: { paths: ["test.js", "src/greet.js"] } }, { type: "tool_use", id: "two", name: "search_codebase", input: { queries: ["hat"] } }),
		{ role: "user", ts: 1e12 + 2, content: [{ type: "tool_result", tool_use_id: "one", content: [{ query: "test.js", result: "one test", success: true }, { query: "src/greet.js", result: "a greeting", success: true }] }] },
		answer(1e12 + 3, { type: "text", text: "All hats are green, القبعات خضراء." }),
		said("And the shoes?", 1e12 + 4), // It was stopped before an answer came.
	], { title: "Green hats" })
	session("look", "Look at the hats", [said("Look at the hats", 1e12 + 5), answer(1e12 + 6, { type: "text", text: "Looked." })])
	put(`${storage}/state/taskHistory.json`, [{ id: "1767000000000", ts: 1767000099000, task: "The oldest of all", cwdOnTaskInitialization: w.project, apiProvider: "openai", modelId: "birch-small" }])
	put(`${storage}/tasks/1767000000000/api_conversation_history.json`, [{ role: "user", content: "<task>\nThe oldest of all\n</task>" }, { role: "assistant", content: "It was so." }])
	put(`${storage}/fork/connectors/old-shop/connector.json`, { name: "old-shop", about: "The old shop", actions: {} })
	put(`${storage}/fork/continue-timers.json`, [{ id: "t", dueMs: 2e12, note: "Water the birch" }])
	put(`${documents}/Cline/Rules/tone.md`, "Speak of hats only in rhyme.\n")
	put(`${documents}/Cline/Rules/off.md`, "---\ndisabled: true\n---\nNever speak.\n")
}

const files = (folder) => readdirSync(folder, { recursive: true, withFileTypes: true }).filter((one) => one.isFile()).map((one) => join(one.parentPath, one.name)).sort()
	.map((file) => `${file} ${createHash("sha256").update(readFileSync(file)).digest("hex")}`).join("\n")

export default {
	moved: {
		about: "The old Arbor's data: providers, project, rules, MCP servers, connector, vault and chats come once, work, and stay as they were", needs: ["engine", "connect"], fresh: true, server: { key: "made-up-key-1123" },
		async run(w) {
			const [storage, documents, key] = [join(w.home, "storage"), join(w.home, "Documents"), randomBytes(32)]
			oldData(w, (file, what) => (mkdirSync(dirname(file), { recursive: true }), writeFileSync(file, typeof what === "string" ? what : JSON.stringify(what))), storage, documents)
			oldVault(join(w.data, "data/arbor/vault.db"), key, { "old-shop/token": "made-up-secret-5772" })
			const before = files(join(w.data, "data")) + files(storage)
			const mover = bundle("mover", MOVER, w.built.source)
			const move = async () => JSON.parse((await promisify(execFile)(process.execPath, [mover, JSON.stringify({ key: key.toString("hex"), storage, documents, settings: { "media.outputFolder": "pictures" } })], { cwd: w.project, env: w.env(), windowsHide: true })).stdout)
			const first = await move()
			w.check("All comes over, nothing fails", !first.failed.length && !first.problems.length && ["1 provider", "1 project", "2 MCP servers", "1 connector", "3 sessions", "1 rule"].every((one) => first.moved.includes(one)), first)
			w.check("What stays behind is named", ["strange", "timer", "off"].every((word) => first.left.some(({ what }) => what.includes(word))), first.left)
			const second = await move()
			w.check("A second start moves nothing", !second.moved.length && !second.failed.length, second)
			w.check("The old files are as they were", files(join(w.data, "data")) + files(storage) === before)

			await w.start()
			const { backend, mcp, vault, connectors } = w.program
			const all = await backend.sessions()
			const [talk, look, oldest] = ["Green hats", "Look at the hats", "The oldest of all"].map((title) => all.find((one) => one.title === title))
			w.check("The chats have their names, project, parent and times", talk?.project === "hats" && look?.parent === talk.id && talk.updated === 1e12 + 4 && oldest?.updated === 1767000099000, all)
			w.check("The vault has the old secret", (await vault.list()).some(({ name }) => name === "old-shop/token"), await vault.list())
			w.check("The connector is there", (await connectors.list()).some(({ name }) => name === "old-shop"), await connectors.list())
			const h = await w.hand()
			await h.open(talk.id)
			await h.show?.(talk.id)
			await h.sees("القبعات خضراء")
			w.check("A picture in it is kept as a file", h.items[0].files.length === 1 && readFileSync(h.items[0].files[0]).subarray(1, 4).toString() === "PNG", h.items[0])
			w.check("Nothing in it still goes on", !h.items.some((item) => item.type === "thinking" && item.took === null), h.items)
			await h.picture(w.shot("old-chat"))
			await until("the old MCP server", async () => (await mcp.list()).some(({ name, state }) => name === "notes" && state === "ready"))
			const named = ({ body }) => body.tools.map((tool) => tool.function.name).find((name) => name.endsWith("note_down")) ?? "note_down"
			w.server.script("Note the shoes", [(request) => ({ calls: [{ tool: named(request), args: { text: "shoes" } }] }), { say: "The shoes are noted." }])
			await h.say("Note the shoes")
			await h.sees("The shoes are noted.")
			await h.rests()
			const { raw } = w.server.requests[0]
			w.check("The model gets the old chat, and its calls with an answer each", ["a greeting", "The hats are green", "And the shoes?"].every((words) => raw.includes(words)), raw.slice(-1500))
			w.check("And the user's old rules, but for the one that was off", raw.includes("only in rhyme") && !raw.includes("Never speak"))
			w.check("The old server has its key and still may do this unasked", h.items.some(({ output }) => output?.includes('note_down did "shoes" with its key')), h.end())
		},
		last: { secrets: ["made-up-secret-5772"] },
	},
}
