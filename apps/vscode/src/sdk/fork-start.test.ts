import { execFileSync } from "node:child_process"
import fs from "node:fs"
import os from "node:os"
import path from "node:path"
import { afterEach, beforeEach, describe, expect, it } from "vitest"

const START = path.resolve(__dirname, "../fork-start.cjs")

describe("fork-start", () => {
	let dir: string

	beforeEach(() => {
		dir = fs.mkdtempSync(path.join(os.tmpdir(), "arbor-start-"))
		fs.copyFileSync(START, path.join(dir, "start.js"))
		writeBundle("one")
	})

	afterEach(() => {
		fs.rmSync(dir, { recursive: true, force: true })
	})

	function writeBundle(name: string) {
		fs.writeFileSync(
			path.join(dir, "extension.js"),
			`const fs = require("node:fs"); module.exports = { name: ${JSON.stringify(name)}, file: __filename,
				dir: __dirname, read: typeof fs.readFileSync, load: async () => typeof (await import("node:os")).cpus }`,
		)
	}

	/** Loads start.js in a new process; the cache is written at once instead of after a while. */
	function start() {
		const script = `
			const later = setTimeout
			globalThis.setTimeout = (run) => { const timer = later(run, 0); return { unref: () => timer } }
			const loaded = require(${JSON.stringify(path.join(dir, "start.js"))})
			loaded.load().then((dynamic) =>
				console.log(JSON.stringify({ ...loaded, dynamic, how: globalThis[Symbol.for("arbor.start")] })))`
		return JSON.parse(execFileSync(process.execPath, ["-e", script], { encoding: "utf8" }))
	}

	const cacheFile = () => {
		const name = fs.readdirSync(dir).find((file) => file.endsWith(".cache"))
		return name && path.join(dir, name)
	}

	it("loads the bundle as a normal module, and from the cache the next time", () => {
		const expected = {
			name: "one",
			file: path.join(dir, "extension.js"),
			dir,
			read: "function",
			dynamic: "function",
		}
		expect(start()).toEqual({ ...expected, how: "compiled" })
		expect(start()).toEqual({ ...expected, how: "cached" })
		expect(fs.readdirSync(dir).filter((file) => file.endsWith(".tmp"))).toEqual([])
	})

	it("doesn't use the cache of another bundle", () => {
		start()
		writeBundle("two")
		expect(start()).toMatchObject({ name: "two", how: "compiled" })
		expect(start()).toMatchObject({ name: "two", how: "cached" })
	})

	it("doesn't use a damaged cache", () => {
		start()
		const file = cacheFile() as string
		const bytes = fs.readFileSync(file)
		bytes[bytes.length - 20] ^= 0xff
		fs.writeFileSync(file, bytes)
		expect(start()).toMatchObject({ name: "one", how: "compiled" })
	})

	it("starts when the cache can't be written", () => {
		start()
		const file = cacheFile() as string
		fs.rmSync(file)
		fs.mkdirSync(file)
		expect(start()).toMatchObject({ name: "one", how: "compiled" })
		expect(start()).toMatchObject({ name: "one", how: "compiled" })
	})
})
