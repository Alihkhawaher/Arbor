/**
 * Runs connector code outside the extension host, one child process per call (connectors/runner.mjs).
 *
 * - A fresh process each time: a connector just changed is read again (Node keeps a module once imported), and one
 *   that loops, hangs or exits takes nothing else down. It is killed at its time limit, or when the call is stopped.
 * - The child is VS Code's own Node (its executable with ELECTRON_RUN_AS_NODE); in tests, the Node that runs them.
 * - Secrets travel by message: the child asks, the host answers from its store. Every secret handed out during a call
 *   is taken out of the result, the error and the log lines, so no secret reaches the model or a log file.
 */

import { type ChildProcess, spawn } from "node:child_process"
import * as path from "node:path"
import type { DescribedAction } from "./connectors"

/** Where a connector's secrets come from: VS Code's secret storage in Arbor, a map in tests. */
export interface ConnectorSecrets {
	/** The secret; when missing, the store may ask the user for it (prompt says what it is), else undefined. */
	get(connector: string, name: string, prompt?: string): Promise<string | undefined>
	set(connector: string, name: string, value: string): Promise<void>
}

/** Who asks for a secret, for the vault's log: the connector's action and the session. */
export interface SecretUse {
	action: string
	sessionId?: string
}

/** Secrets that know who asks (the vault logs it); a plain ConnectorSecrets is used as it is. */
export function secretsFor(
	secrets: ConnectorSecrets & { withUse?: (use: SecretUse) => ConnectorSecrets },
	use: SecretUse,
): ConnectorSecrets {
	return secrets.withUse ? secrets.withUse(use) : secrets
}

export interface RunRequest {
	file: string
	connector: string
	action: string
	args: Record<string, unknown>
	dataDir: string
	cwd: string
	timeoutMs: number
	signal?: AbortSignal
	secrets: ConnectorSecrets
	onLog?: (text: string) => void
	checkOnly?: boolean
}

export type RunResult =
	| { ok: true; value: unknown }
	/** refused: the check of the action's guard said no, so the action didn't run; error is its reason. */
	| { ok: false; error: string; timedOut?: boolean; stopped?: boolean; refused?: boolean }

export interface TestResult {
	passed: boolean
	timedOut?: boolean
	output: string
}

export interface ConnectorRunnerOptions {
	/** connectors/runner.mjs. */
	runnerPath: string
	/** The Node to run it with; default the process's own executable. */
	execPath?: string
}

/** Grace for a child to start and load before its time limit counts against the action. */
const START_GRACE_MS = 5_000
const MAX_OUTPUT = 200_000

/** Removes every secret value from a text: as it is, and as it appears inside JSON. */
export function redactSecrets(text: string, secrets: Iterable<string>): string {
	let out = text
	for (const secret of secrets) {
		if (!secret || secret.length < 4) {
			continue
		}
		const forms = new Set([secret, JSON.stringify(secret).slice(1, -1)])
		for (const form of forms) {
			out = out.split(form).join("[secret]")
		}
	}
	return out
}

export class ConnectorRunner {
	constructor(private readonly options: ConnectorRunnerOptions) {}

	private start(args: string[], cwd: string, ipc: boolean): ChildProcess {
		return spawn(this.options.execPath ?? process.execPath, args, {
			cwd,
			env: { ...process.env, ELECTRON_RUN_AS_NODE: "1" },
			stdio: ipc ? ["ignore", "pipe", "pipe", "ipc"] : ["ignore", "pipe", "pipe"],
			windowsHide: true,
		})
	}

	async describe(file: string, timeoutMs: number): Promise<DescribedAction[]> {
		const result = await this.request(
			{ op: "describe", file },
			{ cwd: path.dirname(file), timeoutMs, secrets: undefined, onLog: undefined, signal: undefined },
		)
		if (!result.ok) {
			throw new Error(result.timedOut ? `Loading actions.mjs did not finish within ${timeoutMs / 1000} s` : result.error)
		}
		return result.value as DescribedAction[]
	}

	/** Runs an action, after the check of its guard; with checkOnly, the check alone. */
	run(request: RunRequest): Promise<RunResult> {
		return this.request(
			{
				op: request.checkOnly ? "check" : "run",
				file: request.file,
				action: request.action,
				args: request.args,
				connector: request.connector,
				dataDir: request.dataDir,
			},
			request,
		)
	}

	/** Runs test files with node:test. */
	test(files: string[], cwd: string, timeoutMs: number, signal?: AbortSignal): Promise<TestResult> {
		return new Promise((resolve) => {
			const child = this.start(["--test", ...files], cwd, false)
			let output = ""
			const keep = (chunk: Buffer) => {
				output = (output + chunk.toString("utf8")).slice(-MAX_OUTPUT)
			}
			child.stdout?.on("data", keep)
			child.stderr?.on("data", keep)
			let timedOut = false
			const timer = setTimeout(() => {
				timedOut = true
				child.kill()
			}, timeoutMs)
			const stop = () => child.kill()
			signal?.addEventListener("abort", stop, { once: true })
			child.on("error", (error) => {
				output += `\n${error.message}`
			})
			child.on("close", (code) => {
				clearTimeout(timer)
				signal?.removeEventListener("abort", stop)
				resolve({ passed: code === 0 && !timedOut, timedOut, output })
			})
		})
	}

	private request(
		message: Record<string, unknown>,
		how: Pick<RunRequest, "timeoutMs" | "signal" | "onLog"> & {
			cwd?: string
			secrets?: ConnectorSecrets
			connector?: string
		},
	): Promise<RunResult> {
		const served = new Set<string>()
		const clean = (text: string) => redactSecrets(text, served)
		return new Promise((resolve) => {
			const child = this.start([this.options.runnerPath], how.cwd ?? process.cwd(), true)
			let stderr = ""
			let settled = false
			let timer: ReturnType<typeof setTimeout> | undefined
			let timedOut = false
			child.stderr?.on("data", (chunk: Buffer) => {
				stderr = (stderr + chunk.toString("utf8")).slice(-4000)
			})
			child.stdout?.on("data", () => {
				// The runner turns prints into log messages; anything else on stdout is dropped.
			})
			const finish = (result: RunResult) => {
				if (settled) {
					return
				}
				settled = true
				if (timer) {
					clearTimeout(timer)
				}
				how.signal?.removeEventListener("abort", stop)
				if (child.exitCode === null) {
					child.kill()
				}
				resolve(result.ok ? result : { ...result, error: clean(result.error) })
			}
			// The time limit is paused while the user is asked for a secret.
			const arm = (ms: number) => {
				if (timer) {
					clearTimeout(timer)
				}
				timer = setTimeout(() => {
					timedOut = true
					finish({
						ok: false,
						timedOut: true,
						error: `It did not finish within ${Math.round(how.timeoutMs / 1000)} s and was stopped.`,
					})
				}, ms)
			}
			const stop = () => finish({ ok: false, stopped: true, error: "The call was stopped." })
			if (how.signal?.aborted) {
				stop()
				return
			}
			how.signal?.addEventListener("abort", stop, { once: true })
			arm(how.timeoutMs + START_GRACE_MS)

			child.on("message", (raw) => {
				const msg = raw as Record<string, unknown>
				switch (msg?.type) {
					case "ready":
						child.send(message)
						break
					case "log":
						how.onLog?.(clean(String(msg.text ?? "")))
						break
					case "secret":
						void this.answerSecret(child, msg, how, served, arm)
						break
					case "described":
						finish({ ok: true, value: msg.actions })
						break
					case "result": {
						let value = msg.value
						if (served.size) {
							value = JSON.parse(clean(JSON.stringify(value ?? null)))
						}
						finish({ ok: true, value })
						break
					}
					case "refused":
						finish({ ok: false, refused: true, error: String(msg.message ?? "") })
						break
					case "error":
						finish({ ok: false, error: [msg.message, msg.stack].filter(Boolean).join("\n") })
						break
				}
			})
			child.on("error", (error) => finish({ ok: false, error: `The connector could not start: ${error.message}` }))
			// "close", not "exit": by then every message the child sent has been read.
			child.on("close", (code, signal) => {
				if (!timedOut) {
					const why = stderr.trim().split("\n").slice(-6).join("\n")
					finish({
						ok: false,
						error: `The connector ended without an answer (exit ${code ?? signal})${why ? `:\n${why}` : ""}`,
					})
				}
			})
		})
	}

	private async answerSecret(
		child: ChildProcess,
		msg: Record<string, unknown>,
		how: { secrets?: ConnectorSecrets; timeoutMs: number; connector?: string },
		served: Set<string>,
		arm: (ms: number) => void,
	): Promise<void> {
		const id = msg.id
		// The connector is the one this call is for, whatever the child says.
		const connector = how.connector ?? ""
		const name = String(msg.name ?? "")
		const reply = (body: Record<string, unknown>) => {
			if (child.connected) {
				child.send({ type: "secret-reply", id, ...body })
			}
		}
		if (!how.secrets) {
			reply({ error: "Secrets are not available here." })
			return
		}
		// A name with a slash (weather/api_key) is one in the vault that any connector may use.
		if (!/^[A-Za-z0-9][A-Za-z0-9_./-]{0,119}$/.test(name)) {
			reply({ error: "A secret's name is letters, digits, _, ., - and / (up to 120)." })
			return
		}
		// Waiting for the user doesn't count against the action's time.
		arm(24 * 60 * 60 * 1000)
		try {
			if (msg.op === "set") {
				const value = String(msg.value ?? "")
				served.add(value)
				await how.secrets.set(connector, name, value)
				reply({ value: true })
			} else {
				const prompt = typeof msg.value === "string" ? msg.value : undefined
				const value = await how.secrets.get(connector, name, prompt)
				if (value === undefined) {
					reply({ error: `The secret "${name}" is not set, and the user did not give it.` })
				} else {
					served.add(value)
					reply({ value })
				}
			}
		} catch (error) {
			reply({ error: error instanceof Error ? error.message : String(error) })
		} finally {
			arm(how.timeoutMs)
		}
	}
}
