// Fork: the first-run copy in a process of its own (built to dist/fork-first-run.js, started by
// fork-first-run-process.ts). SQLite and large databases would otherwise stop every extension in the window.
//
//   node fork-first-run.js <home folder>        one JSON message per line on stdout
import { runForkFirstRunCopy } from "@cline/shared/db"
import type { FirstRunMessage } from "./fork-first-run-process"

// VS Code's Electron shows an .asar file as a folder; here it is a file like any other.
;(process as { noAsar?: boolean }).noAsar = true
// The window was closed: finish the copy anyway, the next start uses it.
process.stdout.on("error", () => {})

const say = (message: FirstRunMessage) => process.stdout.write(`${JSON.stringify(message)}\n`)

let lastReport = 0
say({ type: "started" })
runForkFirstRunCopy({
	homeDir: process.argv[2] ?? "",
	onProgress: ({ copiedBytes, totalBytes }) => {
		if (Date.now() - lastReport < 100 && copiedBytes < totalBytes) return
		lastReport = Date.now()
		say({ type: "progress", copiedBytes, totalBytes })
	},
}).then(
	(result) => say({ type: "result", result }),
	(error) => say({ type: "error", message: error instanceof Error ? error.message : String(error) }),
)
