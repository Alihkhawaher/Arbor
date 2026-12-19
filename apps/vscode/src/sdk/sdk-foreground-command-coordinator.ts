/**
 * Tracks in-flight foreground (VS Code terminal) command executions so the
 * "Proceed While Running" button can detach them: each pending tool call
 * returns with its partial output while the command keeps running in the
 * user's terminal, streaming further output to a log file.
 *
 * Owned by SdkController so it outlives session rebuilds (which recreate the
 * tool set and its reused executor closure). Handles are registered per tool
 * invocation — never on the reused executor — so parallel commands in one
 * tool call each get their own handle and log file.
 */

import { RunCommandExecutionController, type RunningCommandRegistration } from "@cline/core"
import { Logger } from "@/shared/services/Logger"

export interface ForegroundCommandHandle {
	/**
	 * Stop waiting for the command: flush the output captured so far to a
	 * log file, keep appending until the command completes, and resolve the
	 * pending tool execution with the partial output. Idempotent.
	 */
	detach(): void
}

/** Fork: continue triggers. A command that was left running ("Proceed While Running", or its time ran out) and has now ended. */
export interface EndedCommand {
	sessionId?: string
	toolCallId?: string
	/** The command as the model gave it. */
	command: string
	/** Its full output. */
	logPath: string
	/** How it ended, one line: "exited with code 0", "terminal closed", … */
	outcome: string
}

export interface SdkForegroundCommandCoordinatorOptions {
	/** Called whenever isRunning flips; used to push the flag to the webview. */
	onRunningChanged?: (running: boolean) => void
	/** Fork: continue triggers. Called once when a command that was left running ends. */
	onCommandEnded?: (ended: EndedCommand) => void
}

export class SdkForegroundCommandCoordinator {
	private readonly handles = new Set<ForegroundCommandHandle>()

	constructor(private readonly options: SdkForegroundCommandCoordinatorOptions = {}) {}

	/** Whether any foreground command is currently awaited by a tool call. */
	get isRunning(): boolean {
		return this.handles.size > 0
	}

	/**
	 * Track one in-flight foreground execution. Returns an unregister
	 * function the caller must invoke when the execution settles (completes,
	 * fails, aborts, or detaches) — typically from a `finally` block.
	 */
	register(handle: ForegroundCommandHandle): () => void {
		const wasRunning = this.isRunning
		this.handles.add(handle)
		this.notifyIfChanged(wasRunning)
		return () => {
			const wasRunningBefore = this.isRunning
			if (this.handles.delete(handle)) {
				this.notifyIfChanged(wasRunningBefore)
			}
		}
	}

	/**
	 * Detach every in-flight foreground command ("Proceed While Running").
	 * Each pending tool execution resolves with its partial output and log
	 * file path; the commands keep running in their terminals.
	 *
	 * @returns the number of commands detached (0 when none were running).
	 */
	proceedWhileRunning(): number {
		const handles = [...this.handles]
		for (const handle of handles) {
			try {
				handle.detach()
			} catch (error) {
				Logger.error("[ForegroundCommands] Failed to detach foreground command:", error)
			}
		}
		return handles.length
	}

	/** Fork: continue triggers. A command that was left running has ended. Never throws. */
	commandEnded(ended: EndedCommand): void {
		try {
			this.options.onCommandEnded?.(ended)
		} catch (error) {
			Logger.error("[ForegroundCommands] Failed to report an ended command:", error)
		}
	}

	/**
	 * Fork: continue triggers. An execution controller for the SDK's background executor
	 * (backgroundExec mode). Its commands can be detached like foreground ones: they show the
	 * "Proceed While Running" button, and the executor leaves them running when their time is up.
	 */
	executionController(): RunCommandExecutionController {
		const coordinator = this
		return new (class extends RunCommandExecutionController {
			override register(command: RunningCommandRegistration): () => void {
				const unregister = super.register(command)
				const unregisterButton = coordinator.register({ detach: () => void command.detach() })
				return () => {
					unregister()
					unregisterButton()
				}
			}
		})()
	}

	private notifyIfChanged(wasRunning: boolean): void {
		if (this.isRunning !== wasRunning) {
			this.options.onRunningChanged?.(this.isRunning)
		}
	}
}
