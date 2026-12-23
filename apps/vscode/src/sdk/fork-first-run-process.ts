import { spawn } from "node:child_process"
import { createInterface } from "node:readline"
import {
	type ForkFirstRunCopyResult,
	isForkFirstRunCopyNeeded,
	removeUnfinishedForkCopy,
	runForkFirstRunCopy,
} from "@cline/shared/db"

export type FirstRunMessage =
	| { type: "started" }
	| { type: "progress"; copiedBytes: number; totalBytes: number }
	| { type: "result"; result: ForkFirstRunCopyResult }
	| { type: "error"; message: string }

export interface CopyRequest {
	homeDir: string
	onProgress: (progress: { copiedBytes: number; totalBytes: number }) => void
	/** Stops the copy and removes what there is of it. */
	signal: AbortSignal
}

/** Makes the first-run copy in a process of its own, by `script` (fork-first-run-child.ts, built). */
export async function copyInOwnProcess(script: string, request: CopyRequest): Promise<ForkFirstRunCopyResult> {
	const { homeDir, onProgress, signal } = request
	let started = false
	let last: FirstRunMessage | undefined
	let errors = ""
	const ended = await new Promise<string>((done) => {
		const child = spawn(process.execPath, [script, homeDir], {
			env: { ...process.env, ELECTRON_RUN_AS_NODE: "1" },
			stdio: ["ignore", "pipe", "pipe"],
			windowsHide: true,
		})
		const stop = () => child.kill("SIGKILL")
		if (signal.aborted) stop()
		signal.addEventListener("abort", stop, { once: true })
		child.stderr.on("data", (data) => {
			errors = (errors + data).slice(-2000)
		})
		createInterface({ input: child.stdout }).on("line", (line) => {
			let message: FirstRunMessage
			try {
				message = JSON.parse(line)
			} catch {
				return
			}
			started = true
			if (message.type === "progress") onProgress(message)
			else last = message
		})
		child.on("error", (error) => done(error.message))
		child.on("close", (code, killedBy) => {
			signal.removeEventListener("abort", stop)
			done(`it ended with ${killedBy ?? code}`)
		})
	})
	if (last?.type === "result") return last.result
	if (last?.type === "error") throw new Error(last.message)
	// No process of our own here (a policy forbids it, say): then in this one.
	if (!started && !signal.aborted) return await runForkFirstRunCopy({ homeDir, onProgress })
	await removeUnfinishedForkCopy(homeDir)
	// It ended just after its last step, or another window made the copy.
	if (!isForkFirstRunCopyNeeded(homeDir)) return { status: "copied-elsewhere" }
	if (signal.aborted) throw new Error("The copy was cancelled. Nothing in Cline's folder was changed.")
	throw new Error(`The copy stopped before it was complete: ${ended}. ${errors}`.trim())
}
