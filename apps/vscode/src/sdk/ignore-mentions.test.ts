// A folder mentioned with @ leaves out the text of the files that .arborignore keeps from the agent.
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { afterEach, expect, it, vi } from "vitest"

// The tests' stand-in for @cline/core has no loadIgnoreRules: this is the real one.
vi.mock("@cline/core", async () => {
	return {
		loadIgnoreRules: (await import("../../../../sdk/packages/core/src/services/workspace/ignore-rules")).loadIgnoreRules,
	}
})
vi.mock("@/hosts/vscode/terminal/get-latest-output", () => ({ getLatestTerminalOutput: vi.fn() }))
vi.mock("@services/browser/UrlContentFetcher", () => ({ UrlContentFetcher: class {} }))
vi.mock("@integrations/misc/open-file", () => ({ openFile: vi.fn() }))
vi.mock("@services/telemetry", () => ({ telemetryService: { captureMentionUsed: vi.fn(), captureMentionFailed: vi.fn() } }))

import { parseMentions } from "@/core/mentions"

const project = mkdtempSync(join(tmpdir(), "mention-ignore-"))
afterEach(() => rmSync(project, { recursive: true, force: true }))

it("lists a kept file in a mentioned folder without its text; a file named by the user is sent", async () => {
	mkdirSync(join(project, ".git"))
	mkdirSync(join(project, "app"))
	writeFileSync(join(project, ".arborignore"), "*.key\n")
	writeFileSync(join(project, "app", "open.ts"), "made-up open text")
	writeFileSync(join(project, "app", "my.key"), "made-up kept text")

	const folder = await parseMentions("Look in @/app/", project, {} as never)
	expect(folder).toContain("made-up open text")
	expect(folder).toContain("my.key")
	expect(folder).not.toContain("made-up kept text")

	expect(await parseMentions("Read @/app/my.key", project, {} as never)).toContain("made-up kept text")
})
