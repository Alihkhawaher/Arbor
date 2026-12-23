import { execFile } from "node:child_process"
import { promisify } from "node:util"

const run = promisify(execFile)

/** Runs a program without a shell and gives what it wrote. Throws when it can't start or ends with an error. */
export async function runFile(program: string, args: string[], options: { cwd?: string } = {}): Promise<{ stdout: string }> {
	const { stdout } = await run(program, args, { ...options, windowsHide: true, encoding: "utf8", maxBuffer: 64 * 1024 * 1024 })
	return { stdout }
}
