import {
	describeForkFirstRunCopy,
	type ForkFirstRunCopyResult,
	isForkFirstRunCopyNeeded,
	runForkFirstRunCopy,
	startForkWithoutCopy,
} from "@cline/shared/db"

/** What the first start needs from VS Code. */
export interface FirstRunUi {
	/** Shows progress while `work` runs. `report` takes 0 to 100. */
	progress<T>(title: string, work: (report: (percent: number) => void) => Promise<T>): Promise<T>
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
export async function copyClineFolderOnFirstRun(homes: readonly string[], ui: FirstRunUi): Promise<void> {
	for (const home of new Set(homes)) {
		while (isForkFirstRunCopyNeeded(home)) {
			let result: ForkFirstRunCopyResult
			try {
				result = await ui.progress("Arbor: copying your settings, keys and chats from Cline's folder", (report) =>
					runForkFirstRunCopy({
						homeDir: home,
						onProgress: ({ copiedBytes, totalBytes }) => report(totalBytes ? (100 * copiedBytes) / totalBytes : 100),
					}),
				)
			} catch (error) {
				await askAfterFailure(home, error, ui)
				continue
			}
			if (result.status === "copied") {
				ui.tell(describeForkFirstRunCopy(result))
			}
		}
	}
}

async function askAfterFailure(home: string, error: unknown, ui: FirstRunUi): Promise<void> {
	const reason = error instanceof Error ? error.message : String(error)
	const choice = await ui.ask("Arbor could not set up its own folder.", reason, TRY_AGAIN, START_EMPTY)
	if (choice === START_EMPTY) {
		const sure = await ui.ask(
			"Start Arbor without your settings, keys and chats?",
			"They stay in Cline's folder, but Arbor won't offer to copy them again.",
			START_EMPTY,
		)
		if (sure === START_EMPTY) {
			await startForkWithoutCopy(home)
		}
		return
	}
	if (choice !== TRY_AGAIN) {
		throw error
	}
}
