/**
 * Fork: the file VS Code loads (copied to dist/start.js by esbuild.mjs). It loads the bundle, extension.js.
 *
 * Compiling that much source takes most of an extension start. V8 can hand out what it compiled, so it is
 * kept in a file beside the bundle and given back at the next start. Whatever goes wrong with that, the
 * bundle is loaded the plain way. Node's own compile cache isn't an option: VS Code has it on already, for
 * its own files only.
 */
const { createHash } = require("node:crypto")
const fs = require("node:fs")
const Module = require("node:module")
const path = require("node:path")
const vm = require("node:vm")
const { isMainThread } = require("node:worker_threads")

const BUNDLE = path.join(__dirname, "extension.js")
/** One per VS Code build, as V8 rejects what another version compiled. */
const CACHE = path.join(__dirname, `start-${process.versions.electron ?? process.versions.node}-${process.arch}.cache`)
/** Written this long after the start, when what a start runs has been compiled too. */
const WRITE_DELAY_MS = 15_000
const DIGEST_BYTES = 32

/** Ties the compiled code to this bundle, and shows a damaged file: V8 itself checks neither well enough. */
function digest(bundleStat, code) {
	return createHash("sha256").update(`${bundleStat.size} ${bundleStat.mtimeMs}\n`).update(code).digest()
}

function readCache(bundleStat) {
	try {
		const file = fs.readFileSync(CACHE)
		const code = file.subarray(DIGEST_BYTES)
		return digest(bundleStat, code).equals(file.subarray(0, DIGEST_BYTES)) ? code : undefined
	} catch {
		return undefined
	}
}

function writeCache(bundleStat, script) {
	const unfinished = `${CACHE}.${process.pid}.tmp`
	try {
		// First, so that nothing is compiled for a folder that can't be written.
		fs.writeFileSync(unfinished, "")
		const code = script.createCachedData()
		fs.writeFileSync(unfinished, Buffer.concat([digest(bundleStat, code), code]))
		fs.renameSync(unfinished, CACHE)
	} catch {
		fs.rmSync(unfinished, { force: true })
	}
}

/** The bundle as a CommonJS module function, and how it was compiled. Undefined: load it the plain way. */
function compile() {
	try {
		const bundleStat = fs.statSync(BUNDLE)
		const [before, after] = Module.wrapper
		const cachedData = readCache(bundleStat)
		const script = new vm.Script(before + fs.readFileSync(BUNDLE, "utf8") + after, {
			filename: BUNDLE,
			columnOffset: -before.length,
			cachedData,
			// The bundle's import() calls are for Node's own modules only.
			importModuleDynamically: vm.constants.USE_MAIN_CONTEXT_DEFAULT_LOADER,
		})
		const cached = cachedData !== undefined && !script.cachedDataRejected
		if (!cached && isMainThread) {
			setTimeout(() => writeCache(bundleStat, script), WRITE_DELAY_MS).unref()
		}
		return { run: script.runInThisContext(), how: cached ? "cached" : "compiled" }
	} catch {
		return undefined
	}
}

const compiled = compile()
// Read by extension.ts for the log.
globalThis[Symbol.for("arbor.start")] = compiled?.how ?? "plain"
if (compiled) {
	// This file's own require: VS Code tells by it which extension asks for "vscode".
	compiled.run.call(module.exports, module.exports, require, module, BUNDLE, __dirname)
} else {
	module.exports = require("./extension.js")
}
