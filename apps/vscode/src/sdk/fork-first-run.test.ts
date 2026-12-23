import * as fs from "node:fs"
import os from "node:os"
import path from "node:path"
import { runForkFirstRunCopy } from "@cline/shared/db"
import { build } from "esbuild"
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest"
import { getSkillsDirectoriesForScan } from "@/core/storage/skill-directories"
import { resolveDataDirFromEnv } from "@/shared/storage/storage-context"
import { copyClineFolderOnFirstRun as copyWith, type FirstRunUi } from "./fork-first-run"
import { copyInOwnProcess } from "./fork-first-run-process"

const buildDir = fs.mkdtempSync(path.join(os.tmpdir(), "arbor-first-run-build-"))
const script = path.join(buildDir, "fork-first-run.cjs")

beforeAll(() =>
	build({
		entryPoints: [path.join(__dirname, "fork-first-run-child.ts")],
		outfile: script,
		bundle: true,
		platform: "node",
		format: "cjs",
		banner: { js: "const _importMetaUrl=require('url').pathToFileURL(__filename)" },
		define: { "import.meta.url": "_importMetaUrl" },
	}),
)
afterAll(() => fs.rmSync(buildDir, { recursive: true, force: true }))

const copyClineFolderOnFirstRun = (homes: string[], ui: FirstRunUi) =>
	copyWith(homes, ui, (request) => copyInOwnProcess(script, request))

let home: string
let told: string[]
let answers: (string | undefined)[]
let asked: string[]
let shown: string[]

const ui: FirstRunUi = {
	progress: (_title, work) => work((_percent, text) => shown.push(text), new AbortController().signal),
	ask: async (message, detail) => {
		asked.push(`${message} ${detail}`)
		return answers.shift()
	},
	tell: (message) => told.push(message),
}

const inHome = (...parts: string[]) => path.join(home, ...parts)

/** A file where the copy's work folder belongs: the copy can't be made. */
const block = () => fs.writeFileSync(inHome(".arbor.copying"), "")

beforeEach(() => {
	home = fs.mkdtempSync(path.join(os.tmpdir(), "arbor-first-run-"))
	fs.mkdirSync(inHome(".cline", "data"), { recursive: true })
	fs.writeFileSync(inHome(".cline", "data", "globalState.json"), "{}")
	told = []
	asked = []
	shown = []
	answers = []
	vi.stubEnv("CLINE_DIR", "")
	vi.stubEnv("CLINE_DATA_DIR", "")
})

afterEach(() => {
	vi.unstubAllEnvs()
	vi.restoreAllMocks()
	fs.rmSync(home, { recursive: true, force: true })
})

describe("first start", () => {
	it("copies Cline's folder and says so once", async () => {
		await copyClineFolderOnFirstRun([home, home], ui)
		await copyClineFolderOnFirstRun([home, home], ui)
		expect(fs.existsSync(inHome(".arbor", "data", "globalState.json"))).toBe(true)
		expect(told).toHaveLength(1)
		expect(told[0]).toContain("which was not changed")
		expect(shown.at(-1)).toBe("1 MB of 1 MB")
	})

	it("can be cancelled, and leaves nothing behind", async () => {
		for (let n = 0; n < 40; n++) {
			fs.writeFileSync(inHome(".cline", "data", `${n}.bin`), Buffer.alloc(2_000_000))
		}
		const before = fs.readdirSync(inHome(".cline", "data"))
		const cancelling: FirstRunUi = {
			...ui,
			progress: (_title, work) => {
				const cancel = new AbortController()
				return work(() => cancel.abort(), cancel.signal)
			},
		}
		await expect(copyClineFolderOnFirstRun([home], cancelling)).rejects.toThrow("cancelled")
		// The lock stays while a copy is needed; Start Empty or the next copy removes it.
		expect(fs.readdirSync(home)).toEqual([".arbor.copying", ".cline"])
		expect(fs.readdirSync(inHome(".arbor.copying"))).toEqual(["lock.db"])
		expect(fs.readdirSync(inHome(".cline", "data"))).toEqual(before)
		await copyClineFolderOnFirstRun([home], ui)
		expect(fs.existsSync(inHome(".arbor", "data", "39.bin"))).toBe(true)
	})

	it("counts as made when the cancel comes after the last step", async () => {
		const late: FirstRunUi = { ...ui, progress: (_title, work) => work(() => {}, AbortSignal.abort()) }
		await copyWith([home], late, async (request) => {
			await runForkFirstRunCopy({ homeDir: home })
			return await copyInOwnProcess(script, request)
		})
		expect(asked).toEqual([])
		expect(told[0]).toContain("which was not changed")
		expect(fs.readdirSync(home)).toEqual([".arbor", ".cline"])
	})

	it("copies in this process when no other can be started", async () => {
		await copyWith([home], ui, (request) => copyInOwnProcess(inHome("missing.js"), request))
		expect(fs.existsSync(inHome(".arbor", "data", "globalState.json"))).toBe(true)
	})

	it("says once that nothing was copied over data of Arbor's own", async () => {
		fs.mkdirSync(inHome(".arbor", "data"), { recursive: true })
		fs.writeFileSync(inHome(".arbor", "data", "globalState.json"), "mine")
		await copyClineFolderOnFirstRun([home], ui)
		await copyClineFolderOnFirstRun([home], ui)
		expect(told).toHaveLength(1)
		expect(told[0]).toContain("nothing was copied")
		expect(fs.readFileSync(inHome(".arbor", "data", "globalState.json"), "utf8")).toBe("mine")
	})

	it("asks after a failure and tries again", async () => {
		block()
		answers = ["Try Again"]
		const retry: FirstRunUi = {
			...ui,
			ask: (message, detail) => {
				fs.rmSync(inHome(".arbor.copying"))
				return ui.ask(message, detail)
			},
		}
		await copyClineFolderOnFirstRun([home], retry)
		expect(asked[0]).toContain("Nothing in")
		expect(fs.existsSync(inHome(".arbor", "data", "globalState.json"))).toBe(true)
	})

	it("starts empty only when the user says so twice", async () => {
		block()
		answers = ["Start Empty", undefined, "Start Empty", "Start Empty"]
		await copyClineFolderOnFirstRun([home], ui)
		expect(asked).toHaveLength(4)
		expect(fs.readdirSync(inHome(".arbor", "data"))).toEqual(["arbor"])
		expect(told).toEqual([])
	})

	it("doesn't start when the question is closed", async () => {
		block()
		await expect(copyClineFolderOnFirstRun([home], ui)).rejects.toThrow("could not copy")
		expect(fs.existsSync(inHome(".arbor"))).toBe(false)
	})
})

describe("Arbor's folder", () => {
	it("is ~/.arbor, and CLINE_DIR and CLINE_DATA_DIR still choose another", () => {
		vi.spyOn(os, "homedir").mockReturnValue(home)
		const globalSkills = () => getSkillsDirectoriesForScan(inHome("project")).at(-2)?.path
		expect(resolveDataDirFromEnv()).toBe(inHome(".arbor", "data"))
		expect(globalSkills()).toBe(inHome(".arbor", "skills"))
		vi.stubEnv("CLINE_DIR", inHome("mine"))
		expect(resolveDataDirFromEnv()).toBe(inHome("mine", "data"))
		expect(globalSkills()).toBe(inHome("mine", "skills"))
		vi.stubEnv("CLINE_DATA_DIR", inHome("elsewhere"))
		expect(resolveDataDirFromEnv()).toBe(inHome("elsewhere"))
	})
})
