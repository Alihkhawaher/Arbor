import { homedir } from "node:os"
import path from "node:path"
import { DEFAULT_AUTO_APPROVAL_SETTINGS } from "@shared/AutoApprovalSettings"
import { describe, expect, it } from "vitest"
import type { McpHub } from "@/services/mcp/McpHub"
import { buildToolPolicies, isCallAutoApproved, isToolAutoApproved } from "./sdk-tool-policies"

describe("isToolAutoApproved", () => {
	it("does not auto-approve command tools by default", () => {
		expect(isToolAutoApproved("run_commands", DEFAULT_AUTO_APPROVAL_SETTINGS)).toBe(false)
	})

	it("uses executeSafeCommands as the single command approval flag", () => {
		const settings = {
			...DEFAULT_AUTO_APPROVAL_SETTINGS,
			actions: {
				...DEFAULT_AUTO_APPROVAL_SETTINGS.actions,
				executeSafeCommands: false,
				executeAllCommands: true,
			},
		}

		expect(isToolAutoApproved("run_commands", settings)).toBe(false)
	})

	it("auto-approves all MCP tools when the Use MCP servers toggle is on", () => {
		const settings = {
			...DEFAULT_AUTO_APPROVAL_SETTINGS,
			actions: { ...DEFAULT_AUTO_APPROVAL_SETTINGS.actions, useMcp: true },
		}

		expect(isToolAutoApproved("firecrawl__scrape", settings)).toBe(true)
	})

	it("prompts for MCP tools when the Use MCP servers toggle is off", () => {
		const settings = {
			...DEFAULT_AUTO_APPROVAL_SETTINGS,
			actions: { ...DEFAULT_AUTO_APPROVAL_SETTINGS.actions, useMcp: false },
		}

		expect(isToolAutoApproved("firecrawl__scrape", settings)).toBe(false)
	})
})

describe("isCallAutoApproved", () => {
	const settings = (actions: Partial<typeof DEFAULT_AUTO_APPROVAL_SETTINGS.actions>) => ({
		...DEFAULT_AUTO_APPROVAL_SETTINGS,
		actions: { ...DEFAULT_AUTO_APPROVAL_SETTINGS.actions, ...actions },
	})
	const mcpHub = {
		getServers: () => [
			{
				name: "my notes",
				tools: [
					{ name: "list", autoApprove: true },
					{ name: "add" },
					{ name: "show", annotations: { readOnlyHint: true } },
					{ name: "wipe", annotations: { destructiveHint: true } },
					{ name: "clear", annotations: { destructiveHint: true }, autoApprove: true },
				],
			},
		],
	} as unknown as McpHub
	const context = { folder: process.cwd(), mcpHub }
	const command = (text: string) => ({ toolName: "run_commands", input: { commands: [text] } })

	it("asks before a command that may lose files, also when commands are approved", () => {
		const approved = settings({ executeSafeCommands: true })
		expect(isCallAutoApproved(command("git status"), approved, context)).toBe(true)
		expect(isCallAutoApproved(command("rm -rf build"), approved, context)).toBe(false)
		expect(isCallAutoApproved(command("echo x > package.json"), approved, context)).toBe(false)
		expect(isCallAutoApproved(command("git status"), settings({ executeSafeCommands: false }), context)).toBe(false)
	})

	it("runs everything in Bypass but what may delete or overwrite files", () => {
		const nothing = settings({
			readFiles: false,
			editFiles: false,
			executeSafeCommands: false,
			useBrowser: false,
			useMcp: false,
		})
		const bypass = { ...context, asking: "bypass" as const }
		const patch = (text: string) => ({ toolName: "apply_patch", input: { input: `*** Begin Patch\n${text}\n*** End Patch` } })
		const runs = [
			command("npm install"),
			{ toolName: "editor", input: { path: path.resolve("a.ts"), old_text: "a", new_text: "b" } },
			{ toolName: "browser_act", input: {} },
			{ toolName: "delete_files", input: { paths: ["a.ts"] } },
			{ toolName: "notes__delete_all", input: {} },
			patch("*** Update File: package.json\n@@\n-a\n+b"),
			patch("*** Update File: package.json\n*** Move to: not-there.json"),
		]
		for (const call of runs) {
			expect([call, isCallAutoApproved(call, nothing, bypass)]).toEqual([call, true])
			expect([call, isCallAutoApproved(call, nothing, { ...context, asking: "auto" })]).toEqual([call, false])
		}
		const asks = [
			command("rm -rf build"),
			command("Remove-Item -Recurse build"),
			command("echo x > package.json"),
			patch("*** Delete File: package.json"),
			patch("*** Update File: a.json\n*** Move to: package.json"),
		]
		for (const call of asks) {
			expect([call, isCallAutoApproved(call, nothing, bypass)]).toEqual([call, false])
			expect([call, isCallAutoApproved(call, settings({ editFiles: true, executeSafeCommands: true }), context)]).toEqual([
				call,
				false,
			])
		}
	})

	it("asks before Arbor's own settings are changed, also in Bypass", () => {
		const own = path.join(homedir(), ".arbor", "data")
		const bypass = { ...context, asking: "bypass" as const, settings: [own] }
		const edit = (file: string) => ({ toolName: "editor", input: { path: file, new_text: "x" } })
		const approved = settings({})
		expect(isCallAutoApproved(edit(path.join(own, "globalState.json")), approved, bypass)).toBe(false)
		expect(isCallAutoApproved(edit(`${own}-notes.md`), approved, bypass)).toBe(true)
		expect(isCallAutoApproved(command("node set.mjs ~/.arbor/data/globalState.json"), approved, bypass)).toBe(false)
		expect(isCallAutoApproved(command(`node set.mjs "${own}"`), approved, bypass)).toBe(false)
		expect(isCallAutoApproved(command("ls ~/.arbor/skills"), approved, bypass)).toBe(true)
	})

	it("knows a tool of a server whose name can't be a tool's name", () => {
		const [list, add, show, wipe, clear] = Object.keys(buildToolPolicies(settings({}), mcpHub)).filter((name) =>
			name.includes("__"),
		)
		expect(list).toMatch(/^my_notes__list_[0-9a-f]{8}$/)
		const ask = settings({ useMcp: false })
		expect(isCallAutoApproved({ toolName: list, input: {} }, ask, context)).toBe(true)
		expect(isCallAutoApproved({ toolName: add, input: {} }, ask, context)).toBe(false)
		expect(isCallAutoApproved({ toolName: add, input: {} }, settings({ useMcp: true }), context)).toBe(true)
		// What its server says of it: in Auto, in Bypass.
		const runs = (toolName: string) => [
			isCallAutoApproved({ toolName, input: {} }, DEFAULT_AUTO_APPROVAL_SETTINGS, context),
			isCallAutoApproved({ toolName, input: {} }, DEFAULT_AUTO_APPROVAL_SETTINGS, { ...context, asking: "bypass" }),
		]
		expect(runs(add)).toEqual([false, true])
		expect(runs(show)).toEqual([true, true])
		expect(runs(wipe)).toEqual([false, false])
		expect(runs(clear)).toEqual([true, true])
		expect(isCallAutoApproved({ toolName: wipe, input: {} }, settings({ useMcp: true }), context)).toBe(false)
	})
})
