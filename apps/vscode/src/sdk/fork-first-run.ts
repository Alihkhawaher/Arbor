import {
	describeForkCopyNotMade,
	describeForkFirstRunCopy,
	type ForkFirstRunCopyResult,
	isForkFirstRunCopyNeeded,
	noteForkCopyNotMade,
	runForkFirstRunCopy,
	startForkWithoutCopy,
} from "@cline/shared/db"
import type { CopyRequest } from "./fork-first-run-process"

/** What the first start needs from VS Code. */
export interface FirstRunUi {
	/** Shows progress, with a Cancel button, while `work` runs. `report` takes 0 to 100 and a text. */
	progress<T>(
		title: string,
		work: (report: (percent: number, text: string) => void, cancelled: AbortSignal) => Promise<T>,
	): Promise<T>
	/** Asks, in front of everything, and returns the chosen button; undefined when closed. */
	ask(message: string, detail: string, ...buttons: string[]): Promise<string | undefined>
	tell(message: string): void
}

const TRY_AGAIN = "Try Again"
const START_EMPTY = "Start Empty"

/**
 * Arbor has its own folder, ~/.arbor. On the first start it copies what is in
 * Cline's there (see fork-first-run-copy.ts in @cline/shared). Must finish
 * before anything reads or writes the folder; throws when the user closes the
 * question after a failure, so that Arbor doesn't start with a folder that
 * isn't ready.
 */
export async function copyClineFolderOnFirstRun(
	homes: readonly string[],
	ui: FirstRunUi,
	copy: (request: CopyRequest) => Promise<ForkFirstRunCopyResult>,
): Promise<void> {
	for (const home of new Set(homes)) {
		while (isForkFirstRunCopyNeeded(home)) {
			try {
				const result = await ui.progress(
					"Arbor: copying your settings, keys and chats from Cline's folder",
					(report, signal) =>
						copy({
							homeDir: home,
							signal,
							onProgress: ({ copiedBytes, totalBytes }) =>
								report(
									totalBytes ? (100 * copiedBytes) / totalBytes : 100,
									`${formatSize(copiedBytes)} of ${formatSize(totalBytes)}`,
								),
						}),
				)
				if (result.status === "copied") {
					ui.tell(describeForkFirstRunCopy(result))
				}
			} catch (error) {
				await askAfterFailure(home, error, ui)
			}
		}
		// Makes no copy here; it says when Arbor's folder has data that isn't from one.
		const state = await runForkFirstRunCopy({ homeDir: home })
		if (state.status === "has-own-data") {
			ui.tell(describeForkCopyNotMade(state))
			await noteForkCopyNotMade(home)
		}
	}
}

function formatSize(bytes: number): string {
	return bytes >= 1024 ** 3 ? `${(bytes / 1024 ** 3).toFixed(1)} GB` : `${Math.ceil(bytes / 1024 ** 2)} MB`
}

function errorText(error: unknown): string {
	return error instanceof Error ? error.message : String(error)
}

async function askAfterFailure(home: string, error: unknown, ui: FirstRunUi): Promise<void> {
	const choice = await ui.ask("Arbor could not set up its own folder.", errorText(error), TRY_AGAIN, START_EMPTY)
	if (choice === START_EMPTY) {
		const sure = await ui.ask(
			"Start Arbor without your settings, keys and chats?",
			"They stay in Cline's folder, but Arbor won't offer to copy them again.",
			START_EMPTY,
		)
		if (sure === START_EMPTY) {
			// Refused while another window copies; the next round then waits for that one.
			await startForkWithoutCopy(home).catch((refusal) => ui.tell(errorText(refusal)))
		}
		return
	}
	if (choice !== TRY_AGAIN) {
		throw error
	}
}
