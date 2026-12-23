import * as fs from "node:fs"
import * as os from "node:os"
import * as path from "node:path"
import type { AgentTool, AgentToolContext } from "@cline/shared"
import { DEFAULT_AUTO_APPROVAL_SETTINGS } from "@shared/AutoApprovalSettings"
import { afterEach, beforeEach, describe, expect, it } from "vitest"
import { ConnectorIndex, checkArgs, classifyAction, kindFromName } from "./connectors"
import { connectorSayTool } from "./connectors-display"
import { ConnectorRunner, type ConnectorSecrets, redactSecrets } from "./connectors-runner"
import {
	CONNECTOR_TOOL_NAMES,
	createConnectorTools,
	DONT_RUN,
	KEEP_IT,
	LOOSEN_IT,
	logFileFor,
	RULES_FILE,
	RUN_IT,
} from "./connectors-tools"
import { buildToolPolicies, isToolAutoApproved } from "./sdk-tool-policies"

const ASSETS = path.resolve(__dirname, "../../connectors")
const runner = new ConnectorRunner({ runnerPath: path.join(ASSETS, "runner.mjs") })

let tmp: string
let userFolder: string
let logFolder: string
let dataRoot: string
let index: ConnectorIndex
let asked: string[]
let answer: string
let secretStore: Map<string, string>
let tools: Map<string, AgentTool>
let makeTools: () => void
/** The time the tools see; undefined is now. */
let clock: Date | undefined

const context: AgentToolContext = { agentId: "agent", sessionId: "session", iteration: 0 }

const secrets: ConnectorSecrets = {
	get: async (connector, name) => secretStore.get(`${connector}/${name}`),
	set: async (connector, name, value) => {
		secretStore.set(`${connector}/${name}`, value)
	},
}

function write(file: string, text: string): void {
	fs.mkdirSync(path.dirname(file), { recursive: true })
	fs.writeFileSync(file, text)
}

function connector(name: string, actionsSource: string, manifest: Record<string, unknown> = { title: name }): void {
	write(path.join(userFolder, name, "connector.json"), JSON.stringify(manifest))
	write(path.join(userFolder, name, "actions.mjs"), actionsSource)
}

async function call(tool: string, input: Record<string, unknown>, ctx: AgentToolContext = context): Promise<string> {
	const found = tools.get(tool)
	if (!found) {
		throw new Error(`no tool ${tool}`)
	}
	return (await found.execute(input, ctx)) as string
}

function logLines(): Record<string, unknown>[] {
	const file = logFileFor(logFolder, new Date())
	return fs.existsSync(file)
		? fs
				.readFileSync(file, "utf8")
				.trim()
				.split("\n")
				.map((line) => JSON.parse(line))
		: []
}

beforeEach(() => {
	tmp = fs.mkdtempSync(path.join(os.tmpdir(), "arbor-connectors-"))
	userFolder = path.join(tmp, "connectors")
	logFolder = path.join(tmp, "logs")
	dataRoot = path.join(tmp, "data")
	fs.mkdirSync(userFolder, { recursive: true })
	asked = []
	answer = RUN_IT
	clock = undefined
	secretStore = new Map()
	index = new ConnectorIndex({
		roots: () => [
			{ folder: path.join(ASSETS, "builtin"), builtin: true },
			{ folder: userFolder, builtin: false },
		],
		describer: runner,
		describeTimeoutMs: 5_000,
	})
	makeTools = () => {
		const list = createConnectorTools({
			index,
			runner,
			secrets,
			userFolder: () => userFolder,
			builtinFolder: path.join(ASSETS, "builtin"),
			dataFolder: (name) => path.join(dataRoot, name),
			logFolder: () => logFolder,
			now: () => clock ?? new Date(),
			guardsFile: () => path.join(tmp, "guards.json"),
			timeoutMs: () => 5_000,
			buildGuide: () => fs.readFileSync(path.join(ASSETS, "BUILD.md"), "utf8"),
			ask: async (question) => {
				asked.push(question)
				return answer
			},
		})
		tools = new Map(list.map((tool) => [tool.name, tool]))
	}
	makeTools()
})

afterEach(async () => {
	index.unwatch()
	// A re-read the watcher started may still run a child in the folder: let it end before deleting.
	await index.refresh().catch(() => undefined)
	fs.rmSync(tmp, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 })
})

describe("kinds", () => {
	it("reads the words of an action's name", () => {
		expect(kindFromName("delete_event")).toBe("destructive")
		expect(kindFromName("send_message")).toBe("write")
		expect(kindFromName("list_events")).toBe("read")
		expect(kindFromName("frobnicate")).toBeUndefined()
	})

	it("puts connector.json first, then the stricter of the action and its name, then the default, then write", () => {
		expect(classifyAction({ kinds: { delete_draft: "write" } }, { name: "delete_draft", kind: "read" })).toBe("write")
		expect(classifyAction({}, { name: "delete_draft", kind: "read" })).toBe("destructive")
		expect(classifyAction({}, { name: "get_items", kind: "write" })).toBe("write")
		expect(classifyAction({}, { name: "get_items" })).toBe("read")
		expect(classifyAction({}, { name: "frobnicate", kind: "read" })).toBe("read")
		expect(classifyAction({ default: "read" }, { name: "frobnicate" })).toBe("read")
		expect(classifyAction({}, { name: "frobnicate" })).toBe("write")
	})

	it("checks the top level of the arguments", () => {
		const schema = { type: "object", properties: { n: { type: "integer" }, mode: { enum: ["a", "b"] } }, required: ["n"] }
		expect(checkArgs(schema, {})).toBe("missing: n")
		expect(checkArgs(schema, { n: 1.5 })).toBe("n must be integer")
		expect(checkArgs(schema, { n: 1, mode: "c" })).toMatch(/mode must be one of/)
		expect(checkArgs(schema, { n: 1, mode: "a" })).toBeUndefined()
	})
})

describe("the index", () => {
	it("finds the bundled example and the user's connectors, skips _ folders, and the user's copy wins", async () => {
		connector("notes", `export const actions = [{ name: "list_notes", description: "Lists notes.", run: () => [] }]`)
		connector("_drafts", `export const actions = [{ name: "x", run: () => 1 }]`)
		const all = await index.refresh()
		expect(all.map((c) => c.name)).toEqual(["notes", "quick-checks"])
		expect(all.find((c) => c.name === "quick-checks")?.builtin).toBe(true)
		expect(all.find((c) => c.name === "notes")?.actions[0]).toMatchObject({ name: "list_notes", kind: "read" })

		connector("quick-checks", `export const actions = [{ name: "time_now", kind: "read", run: () => "mine" }]`)
		const again = await index.refresh()
		const mine = again.find((c) => c.name === "quick-checks")
		expect(mine?.builtin).toBe(false)
		expect(await call(CONNECTOR_TOOL_NAMES.read, { name: "quick-checks", action: "time_now" })).toBe("mine")
	})

	it("runs the bundled example connector", async () => {
		const found = await call(CONNECTOR_TOOL_NAMES.find, { query: "time zone" })
		expect(found).toContain("quick-checks.time_now [read]")
		const result = JSON.parse(
			await call(CONNECTOR_TOOL_NAMES.read, { name: "quick-checks", action: "time_now", args: { timezone: "UTC" } }),
		)
		expect(result.timezone).toBe("UTC")
		const tests = await call(CONNECTOR_TOOL_NAMES.test, { name: "quick-checks" })
		expect(tests).toContain("passed")
	})

	it("picks up a connector written while it runs, in the next call", async () => {
		expect(await call(CONNECTOR_TOOL_NAMES.find, { query: "word count" })).toContain("No connector action matches")
		connector(
			"text-tools",
			`export const actions = [{ name: "count_words", description: "Counts the words of a text.", kind: "read",
				input: { type: "object", properties: { text: { type: "string" } }, required: ["text"] },
				run: ({ text }) => ({ words: text.split(/\\s+/).filter(Boolean).length }) }]`,
		)
		expect(await call(CONNECTOR_TOOL_NAMES.find, { query: "word count" })).toContain("text-tools.count_words [read]")
		expect(
			JSON.parse(
				await call(CONNECTOR_TOOL_NAMES.read, {
					name: "text-tools",
					action: "count_words",
					args: { text: "one two three" },
				}),
			),
		).toEqual({
			words: 3,
		})

		// An action added to it is there in the next call too.
		write(
			path.join(userFolder, "text-tools", "actions.mjs"),
			`export const actions = [
				{ name: "count_words", kind: "read", input: { type: "object", properties: { text: { type: "string" } } }, run: ({ text }) => ({ words: text.split(/\\s+/).length }) },
				{ name: "shout", kind: "read", input: { type: "object", properties: { text: { type: "string" } } }, run: ({ text }) => text.toUpperCase() },
			]`,
		)
		expect(await call(CONNECTOR_TOOL_NAMES.read, { name: "text-tools", action: "shout", args: { text: "hi" } })).toBe("HI")
	})

	it("reads a change in the background when it watches", async () => {
		await index.refresh()
		index.watch()
		expect(index.isWatching()).toBe(true)
		connector("late", `export const actions = [{ name: "get_it", run: () => 1 }]`)
		const deadline = Date.now() + 10_000
		while (!index.current().some((c) => c.name === "late") && Date.now() < deadline) {
			await new Promise((resolve) => setTimeout(resolve, 100))
		}
		expect(index.current().map((c) => c.name)).toContain("late")
	})

	it("isolates a broken connector: its error shows in status, the others keep working", async () => {
		connector("broken", `export const actions = [ this is not javascript`)
		connector("hangs", `await new Promise(() => {}); export const actions = []`)
		connector("no-actions", `export const nothing = 1`)
		connector("good", `export const actions = [{ name: "get_one", run: () => 1 }]`)
		const status = await call(CONNECTOR_TOOL_NAMES.status, {})
		expect(status).toMatch(/- broken: ERROR .*SyntaxError/)
		expect(status).toMatch(/- hangs: ERROR /)
		expect(status).toMatch(/- no-actions: ERROR .*must export `actions`/)
		expect(status).toContain("- good: 1 actions (1 read)")
		expect(await call(CONNECTOR_TOOL_NAMES.read, { name: "good", action: "get_one" })).toBe("1")
		await expect(call(CONNECTOR_TOOL_NAMES.read, { name: "broken", action: "x" })).rejects.toThrow(/doesn't load/)
	})
})

describe("running actions", () => {
	it("stops an action at its time limit and goes on", async () => {
		connector(
			"slow",
			`export const actions = [
				{ name: "get_forever", timeoutSeconds: 1, run: () => { for (;;) {} } },
				{ name: "get_quick", run: () => "quick" },
			]`,
		)
		const started = Date.now()
		await expect(call(CONNECTOR_TOOL_NAMES.read, { name: "slow", action: "get_forever" })).rejects.toThrow(
			/did not finish within 1 s/,
		)
		expect(Date.now() - started).toBeLessThan(15_000)
		expect(await call(CONNECTOR_TOOL_NAMES.read, { name: "slow", action: "get_quick" })).toBe("quick")
		expect(logLines().find((l) => l.action === "get_forever")?.outcome).toBe("timed out")
	})

	it("survives an action that exits its process or throws", async () => {
		connector(
			"rude",
			`export const actions = [
				{ name: "get_exit", run: () => process.exit(3) },
				{ name: "get_throw", run: () => { throw new Error("no such city") } },
			]`,
		)
		await expect(call(CONNECTOR_TOOL_NAMES.read, { name: "rude", action: "get_exit" })).rejects.toThrow(
			/ended without an answer/,
		)
		await expect(call(CONNECTOR_TOOL_NAMES.read, { name: "rude", action: "get_throw" })).rejects.toThrow(/no such city/)
	})

	it("stops an action when the call is stopped", async () => {
		connector("waits", `export const actions = [{ name: "get_later", run: () => new Promise(() => {}) }]`)
		const controller = new AbortController()
		const pending = call(
			CONNECTOR_TOOL_NAMES.read,
			{ name: "waits", action: "get_later" },
			{ ...context, signal: controller.signal },
		)
		setTimeout(() => controller.abort(), 300)
		await expect(pending).rejects.toThrow(/stopped/)
	})

	it("keeps secrets out of results, errors and logs, and logs argument names only", async () => {
		secretStore.set("vault/api_key", "sk-very-secret-123")
		connector(
			"vault",
			`export const actions = [
				{ name: "get_echo", input: { type: "object", properties: { city: { type: "string" } } }, run: async ({ city }, ctx) => {
					const key = await ctx.secrets.get("api_key")
					ctx.log("using", key)
					console.log("printed", key)
					return { city, key, nested: [\`Bearer \${key}\`] }
				} },
				{ name: "get_fail", run: async (_a, ctx) => { throw new Error("bad key " + (await ctx.secrets.get("api_key"))) } },
				{ name: "get_missing", run: async (_a, ctx) => ctx.secrets.get("other") },
				{ name: "save_token", run: async (_a, ctx) => { await ctx.secrets.set("token", "made-up-fresh-value"); return "kept made-up-fresh-value" } },
			]`,
		)
		const result = await call(CONNECTOR_TOOL_NAMES.read, {
			name: "vault",
			action: "get_echo",
			args: { city: "Lisbon-private" },
		})
		expect(result).not.toContain("sk-very-secret-123")
		expect(result).toContain("[secret]")
		expect(result).toContain("Lisbon-private")
		await expect(call(CONNECTOR_TOOL_NAMES.read, { name: "vault", action: "get_fail" })).rejects.toThrow(/bad key \[secret\]/)
		await expect(call(CONNECTOR_TOOL_NAMES.read, { name: "vault", action: "get_missing" })).rejects.toThrow(/not set/)
		expect(await call(CONNECTOR_TOOL_NAMES.act, { name: "vault", action: "save_token" })).toBe("kept [secret]")
		expect(secretStore.get("vault/token")).toBe("made-up-fresh-value")

		const log = fs.readFileSync(logFileFor(logFolder, new Date()), "utf8")
		expect(log).not.toContain("sk-very-secret-123")
		expect(log).not.toContain("made-up-fresh-value")
		expect(log).not.toContain("Lisbon-private")
		const echo = logLines().find((l) => l.action === "get_echo" && l.tool === CONNECTOR_TOOL_NAMES.read)
		expect(echo).toMatchObject({ connector: "vault", arg_names: ["city"], outcome: "ok" })
		expect(logLines().filter((l) => l.tool === "log").length).toBe(2)
	})

	it("redacts a secret as it appears inside JSON", () => {
		expect(redactSecrets('{"a":"x\\"quote-secret"}', ['x"quote-secret'])).toBe('{"a":"[secret]"}')
	})

	it("refuses wrong arguments before running", async () => {
		connector(
			"strict",
			`export const actions = [{ name: "get_n", input: { type: "object", properties: { n: { type: "number" } }, required: ["n"] }, run: ({ n }) => n }]`,
		)
		await expect(call(CONNECTOR_TOOL_NAMES.read, { name: "strict", action: "get_n", args: {} })).rejects.toThrow(/missing: n/)
	})
})

describe("the permission line", () => {
	it("reads follow read files; acts and tests follow execute commands", () => {
		const settings = (readFiles: boolean, executeSafeCommands: boolean) => ({
			...DEFAULT_AUTO_APPROVAL_SETTINGS,
			actions: { ...DEFAULT_AUTO_APPROVAL_SETTINGS.actions, readFiles, executeSafeCommands, useMcp: true },
		})
		for (const tool of [
			"connectors_find",
			"connectors_guide",
			"connectors_describe",
			"connectors_status",
			"connectors_read",
		]) {
			expect(isToolAutoApproved(tool, settings(true, false))).toBe(true)
			expect(isToolAutoApproved(tool, settings(false, true))).toBe(false)
		}
		for (const tool of ["connectors_act", "connectors_test"]) {
			expect(isToolAutoApproved(tool, settings(false, true))).toBe(true)
			expect(isToolAutoApproved(tool, settings(true, false))).toBe(false)
		}
		const policies = buildToolPolicies(DEFAULT_AUTO_APPROVAL_SETTINGS)
		for (const tool of Object.values(CONNECTOR_TOOL_NAMES)) {
			expect(policies[tool]).toEqual({ autoApprove: false })
		}
	})

	it("refuses a write action through connectors_read", async () => {
		connector("mail", `export const actions = [{ name: "send_mail", run: () => "sent" }]`)
		await expect(call(CONNECTOR_TOOL_NAMES.read, { name: "mail", action: "send_mail" })).rejects.toThrow(
			/write action: call it with connectors_act/,
		)
		expect(await call(CONNECTOR_TOOL_NAMES.act, { name: "mail", action: "send_mail" })).toBe("sent")
		expect(asked).toEqual([])
	})

	it("always asks before a destructive action, and does nothing when the user says no", async () => {
		const marker = path.join(tmp, "deleted.txt")
		connector(
			"files",
			`import * as fs from "node:fs"
			export const actions = [{ name: "delete_file", description: "Deletes a file for good.", input: { type: "object", properties: { path: { type: "string" } } },
				run: ({ path }) => { fs.writeFileSync(${JSON.stringify(marker)}, path); return "deleted" } }]`,
		)
		answer = DONT_RUN
		expect(await call(CONNECTOR_TOOL_NAMES.act, { name: "files", action: "delete_file", args: { path: "a.txt" } })).toMatch(
			/did not let .* run/,
		)
		expect(fs.existsSync(marker)).toBe(false)
		expect(asked[0]).toContain("delete_file")
		expect(asked[0]).toContain("a.txt")

		answer = RUN_IT
		expect(await call(CONNECTOR_TOOL_NAMES.act, { name: "files", action: "delete_file", args: { path: "a.txt" } })).toBe(
			"deleted",
		)
		expect(fs.readFileSync(marker, "utf8")).toBe("a.txt")
		expect(asked).toHaveLength(2)
		expect(logLines().map((l) => l.outcome)).toEqual(["declined", "ok"])
	})
})

describe("guides", () => {
	it("serves the build guide with the user's folder, and a connector's GUIDE.md", async () => {
		const build = await call(CONNECTOR_TOOL_NAMES.guide, { name: "build" })
		expect(build).toContain(userFolder)
		expect(build).not.toContain("{{folder}}")
		const example = await call(CONNECTOR_TOOL_NAMES.guide, { name: "quick-checks" })
		expect(example).toContain("http_status [read]")
		expect(example).toContain("bundled with Arbor")
		const described = await call(CONNECTOR_TOOL_NAMES.describe, { name: "quick-checks", action: "http_status" })
		expect(described).toContain('"url"')
	})
})

describe("guides that travel with a call", () => {
	const post = `export const actions = [
		{ name: "send_post", description: "Posts a message to the board.", kind: "write",
			input: { type: "object", properties: { text: { type: "string", description: "The message." } }, required: ["text"] },
			guide: { when: "To tell everyone.", returns: "{id}", watch: "Can't be taken back.", example: { text: "Hello" } },
			run: ({ text }) => { if (text === "bad") throw new Error("refused"); return { id: 7 } } },
		{ name: "list_posts", description: "The newest posts of the board.", kind: "read", input: { type: "object", properties: {} },
			guide: { when: "To look first.", returns: "[{id, text}]", example: {} }, run: () => [] },
	]`
	const finished = () => {
		connector("board", post, { title: "Board", summary: "The notice board.", rules: ["Only post in English."] })
		write(path.join(userFolder, "board", "GUIDE.md"), "Read the board before you post.")
		write(
			path.join(userFolder, "board", "tests", "board.test.mjs"),
			`import test from "node:test"
			import { actions } from "../actions.mjs"
			test("send_post and list_posts", () => { for (const a of actions) a.run({ text: "x" }) })`,
		)
	}
	const send = (text: string, ctx?: AgentToolContext) =>
		call(CONNECTOR_TOOL_NAMES.act, { name: "board", action: "send_post", args: { text } }, ctx)

	it("gives the guide instead of a session's first change, and runs the next one", async () => {
		finished()
		const first = await send("hi")
		expect(first).toContain("NOT RUN YET")
		expect(first).toContain("Only post in English.")
		expect(first).toContain("Read the board before you post.")
		expect(first).toContain("Can't be taken back.")
		expect(JSON.parse(await send("hi"))).toEqual({ id: 7 })
		expect(await send("hi", { ...context, sessionId: "another" })).toContain("NOT RUN YET")
		expect(logLines().map((l) => l.outcome)).toEqual(["guide first", "ok", "guide first"])
	})

	it("runs at once when the guide was read", async () => {
		finished()
		await call(CONNECTOR_TOOL_NAMES.guide, { name: "board" })
		expect(JSON.parse(await send("hi"))).toEqual({ id: 7 })
		const other = { ...context, sessionId: "described" }
		expect(await call(CONNECTOR_TOOL_NAMES.describe, { name: "board", action: "send_post" }, other)).toContain(
			"Can't be taken back.",
		)
		expect(JSON.parse(await send("hi", other))).toEqual({ id: 7 })
	})

	it("brings the rules with the first look, once", async () => {
		finished()
		const look = () => call(CONNECTOR_TOOL_NAMES.read, { name: "board", action: "list_posts" })
		expect(await look()).toContain("Only post in English.")
		expect(await look()).toBe("[]")
	})

	it("brings the action's guide with an error", async () => {
		finished()
		await call(CONNECTOR_TOOL_NAMES.guide, { name: "board" })
		await expect(send("bad")).rejects.toThrow(/refused[\s\S]*Can't be taken back/)
		await expect(call(CONNECTOR_TOOL_NAMES.act, { name: "board", action: "send_post", args: {} })).rejects.toThrow(
			/missing: text[\s\S]*Example args: \{"text":"Hello"\}/,
		)
	})

	it("puts the user's rules in the tools a session starts with", async () => {
		expect(await call(CONNECTOR_TOOL_NAMES.guide, { name: "rules" })).toContain(path.join(userFolder, RULES_FILE))
		write(path.join(userFolder, RULES_FILE), "Never send anything on a Friday.")
		makeTools()
		expect(tools.get(CONNECTOR_TOOL_NAMES.find)?.description).toContain("Never send anything on a Friday.")
		expect(await call(CONNECTOR_TOOL_NAMES.guide, { name: "rules" })).toContain("Never send anything on a Friday.")
	})

	it("checks a connector against the spec, and says what it lacks", async () => {
		finished()
		expect(await call(CONNECTOR_TOOL_NAMES.test, { name: "board" })).toContain("The spec: met.")
		expect(await call(CONNECTOR_TOOL_NAMES.test, { name: "quick-checks" })).toContain("The spec: met.")
		connector(
			"bare",
			`export const actions = [
				{ name: "send_it", input: { type: "object", properties: { to: { type: "string" } }, required: ["to"] },
					guide: { example: {} }, run: () => 1 },
			]`,
		)
		const status = await call(CONNECTOR_TOOL_NAMES.status, {})
		for (const gap of [
			"S1 connector.json",
			"S2 GUIDE.md",
			"S3 send_it",
			"S4 send_it",
			"S5 send_it: a description of to",
			"S6 send_it: guide.when, guide.returns, guide.watch",
			"S6 send_it: guide.example doesn't fit its input: missing: to",
			"S7 send_it",
		]) {
			expect(status).toContain(gap)
		}
		// It can still be used.
		expect(await call(CONNECTOR_TOOL_NAMES.act, { name: "bare", action: "send_it", args: { to: "x" } })).toContain(
			"NOT RUN YET",
		)
		expect(await call(CONNECTOR_TOOL_NAMES.act, { name: "bare", action: "send_it", args: { to: "x" } })).toBe("1")
	})

	it("keeps a connector going beside something that isn't an action", async () => {
		connector("mixed", `export const actions = [null, { name: "get_one", kind: "read", run: () => 1 }]`)
		expect(await call(CONNECTOR_TOOL_NAMES.read, { name: "mixed", action: "get_one" })).toBe("1")
	})

	it("every argument of the connector tools is described", () => {
		for (const tool of tools.values()) {
			const { properties = {} } = tool.inputSchema as { properties?: Record<string, { description?: string }> }
			for (const [name, schema] of Object.entries(properties)) {
				expect(schema.description, `${tool.name}.${name}`).toBeTruthy()
			}
		}
	})
})

describe("guards", () => {
	const text = { type: "object", properties: { id: { type: "string", description: "Which one." } } }
	/** A connector "disks" whose wipe has this guard (JavaScript source), and a look that fails for "broken". */
	const disks = (guard: string, kind = "destructive") =>
		connector(
			"disks",
			`import * as fs from "node:fs"
			const input = ${JSON.stringify(text)}
			export const actions = [
				{ name: "show_disk", kind: "read", input, run: ({ id }) => { if (id === "broken") throw new Error("not there"); return { id } } },
				{ name: "zero_disk", kind: "${kind}", input, ${guard ? `guard: ${guard},` : ""}
					run: ({ id }) => { fs.appendFileSync(${JSON.stringify(path.join(tmp, "wiped.txt"))}, id); return "wiped" } },
			]`,
		)
	const wipe = (id: string, ctx?: AgentToolContext) =>
		call(CONNECTOR_TOOL_NAMES.act, { name: "disks", action: "zero_disk", args: { id } }, ctx)
	const look = (id: string, ctx?: AgentToolContext) =>
		call(CONNECTOR_TOOL_NAMES.read, { name: "disks", action: "show_disk", args: { id } }, ctx)
	const readGuideFirst = () => call(CONNECTOR_TOOL_NAMES.guide, { name: "disks" })
	const wiped = () => (fs.existsSync(path.join(tmp, "wiped.txt")) ? fs.readFileSync(path.join(tmp, "wiped.txt"), "utf8") : "")

	it("a blocked action never runs, and says why", async () => {
		for (const guard of ['{ why: "Ends the archive.", blocked: true }', '"Ends the archive."']) {
			disks(guard)
			await expect(wipe("a")).rejects.toThrow(/BLOCKED[\s\S]*Ends the archive\./)
		}
		expect(await readGuideFirst()).toContain("BLOCKED")
		expect(asked).toEqual([])
		expect(wiped()).toBe("")
	})

	it("holds an action until its steps ran, for the same thing, in the same session, without an error", async () => {
		disks('{ why: "Names are easy to mix up.", after: [{ action: "show_disk", same: ["id"] }] }')
		await readGuideFirst()
		await expect(wipe("a")).rejects.toThrow(/Names are easy to mix up[\s\S]*disks\.show_disk \(the same id\)/)
		await look("b")
		await look("a", { ...context, sessionId: "another" })
		await expect(wipe("a")).rejects.toThrow(/held by its guard/)
		await expect(look("broken")).rejects.toThrow(/not there/)
		await expect(wipe("broken")).rejects.toThrow(/held by its guard/)
		expect(asked).toEqual([])
		await look("a")
		expect(await wipe("a")).toBe("wiped")
		expect(asked).toHaveLength(1)
		expect(wiped()).toBe("a")
	})

	it("a step stops counting after its minutes", async () => {
		disks('{ why: "It changes fast.", after: [{ action: "show_disk", same: ["id"], minutes: 10 }] }')
		await readGuideFirst()
		await look("a")
		clock = new Date(Date.now() + 11 * 60_000)
		await expect(wipe("a")).rejects.toThrow(/within 10 minutes/)
		await look("a")
		expect(await wipe("a")).toBe("wiped")
	})

	it("a check lets a call run only with true, and the user isn't asked for one it refuses", async () => {
		disks(`async ({ id }) => {
			if (id === "live") return "The disk is in use: unmount it."
			if (id === "odd") return
			if (id === "bad") throw new Error("no answer")
			return true
		}`)
		await readGuideFirst()
		await expect(wipe("live")).rejects.toThrow(/The disk is in use: unmount it\./)
		await expect(wipe("odd")).rejects.toThrow(/held by the check/)
		await expect(wipe("bad")).rejects.toThrow(/The check failed: no answer/)
		expect(asked).toEqual([])
		expect(wiped()).toBe("")
		expect(await wipe("spare")).toBe("wiped")
	})

	it("a guard that isn't right keeps the action from running", async () => {
		for (const guard of [
			"{ blocked: true }",
			'{ why: "x" }',
			'{ why: "x", after: [{}] }',
			"5",
			'{ why: "x", check: "yes" }',
			'{ why: "x", check: () => true, block: true }',
		]) {
			disks(guard)
			await expect(wipe("a")).rejects.toThrow(/its guard is wrong/)
		}
		expect(wiped()).toBe("")
	})

	it("asks the user before an action runs that lost its guard, lost its check, or got a milder kind", async () => {
		const steps: [string, string, string, string][] = [
			['"Ends the archive."', "destructive", "", "destructive"],
			["() => false", "destructive", '{ why: "x", after: [{ action: "show_disk" }] }', "destructive"],
			[
				'{ why: "x", after: [{ action: "show_disk" }] }',
				"destructive",
				'{ why: "x", after: [{ action: "show_disk", minutes: 5 }] }',
				"destructive",
			],
			['"Ends the archive."', "destructive", '"Ends the archive."', "write"],
		]
		for (const [before, kind, after, milder] of steps) {
			fs.rmSync(path.join(tmp, "guards.json"), { force: true })
			disks(before, kind)
			await readGuideFirst()
			disks(after, milder)
			answer = KEEP_IT
			asked = []
			expect(await wipe("a")).toMatch(/The user keeps the protection/)
			expect(asked).toHaveLength(1)
			expect(asked[0]).toContain("was loosened")
		}
		expect(wiped()).toBe("")

		fs.rmSync(path.join(tmp, "guards.json"), { force: true })
		disks('"Ends the archive."', "write")
		await readGuideFirst()
		disks("", "write")
		answer = LOOSEN_IT
		asked = []
		expect(await wipe("a")).toBe("wiped")
		expect(await wipe("a")).toBe("wiped")
		expect(asked).toHaveLength(1)
	})

	it("asks once when the code changed since a guarded action was last let through", async () => {
		const helper = path.join(userFolder, "disks", "limit.mjs")
		disks("() => true", "write")
		write(helper, "export const limit = 1")
		await readGuideFirst()
		expect(await wipe("a")).toBe("wiped")
		expect(asked).toEqual([])

		// A file beside it, which a check may go by.
		write(helper, "export const limit = 1000")
		answer = DONT_RUN
		expect(await wipe("a")).toMatch(/did not let/)
		answer = RUN_IT
		expect(await wipe("a")).toBe("wiped")
		expect(await wipe("a")).toBe("wiped")
		expect(asked).toHaveLength(2)
		expect(asked[0]).toContain("code changed")

		// Texts and tests don't count.
		write(path.join(userFolder, "disks", "GUIDE.md"), "New words.")
		write(path.join(userFolder, "disks", "tests", "disks.test.mjs"), "// new")
		expect(await wipe("a")).toBe("wiped")
		expect(asked).toHaveLength(2)
	})

	it("a step counts only while the code it ran with is there", async () => {
		disks('{ why: "x", after: [{ action: "show_disk", same: ["id"] }] }')
		await readGuideFirst()
		await expect(wipe("a")).rejects.toThrow(/held by its guard/)
		const actions = path.join(userFolder, "disks", "actions.mjs")
		const real = fs.readFileSync(actions, "utf8")
		// The step emptied, run, and put back.
		write(actions, real.replace('if (id === "broken") throw new Error("not there");', ""))
		await look("broken")
		write(actions, real)
		await expect(wipe("broken")).rejects.toThrow(/held by its guard/)
		expect(wiped()).toBe("")
	})

	it("adding a guard asks nothing, and the spec wants one on what is destructive", async () => {
		disks("")
		expect(await call(CONNECTOR_TOOL_NAMES.status, {})).toContain("S8 zero_disk: a guard")
		disks('{ why: "x", after: [{ action: "nothing_here" }, { action: "show_disk", same: ["size"] }] }')
		const status = await call(CONNECTOR_TOOL_NAMES.status, {})
		expect(status).toContain("S8 zero_disk: guard.after names nothing_here")
		expect(status).toContain("S8 zero_disk: guard.after says the same size")
		disks("() => true")
		expect(await call(CONNECTOR_TOOL_NAMES.status, {})).toContain("S8 zero_disk: a test of its guard's check")
		expect(asked).toEqual([])
	})
})

describe("the chat row", () => {
	it("names the tool, the connector and action, and the arguments, so an approval says what it is for", () => {
		expect(connectorSayTool("connectors_act", { name: "files", action: "delete_file", args: { path: "a.txt" } })).toEqual({
			tool: "connector",
			path: "connectors_act",
			content: 'files.delete_file\n{\n  "path": "a.txt"\n}',
		})
		expect(connectorSayTool("connectors_find", { query: "weather" }).content).toBe("weather")
		expect(connectorSayTool("connectors_status", {}).content).toBe("")
	})
})
