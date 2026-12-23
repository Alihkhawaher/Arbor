import * as fs from "node:fs"
import os from "node:os"
import path from "node:path"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { getSkillsDirectoriesForScan } from "@/core/storage/skill-directories"
import { resolveDataDirFromEnv } from "@/shared/storage/storage-context"
import { copyClineFolderOnFirstRun, type FirstRunUi } from "./fork-first-run"

let home: string
let told: string[]
let answers: (string | undefined)[]
let asked: string[]

const ui: FirstRunUi = {
	progress: (_title, work) => work(() => {}),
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
