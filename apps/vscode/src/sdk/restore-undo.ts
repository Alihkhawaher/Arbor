import { readWorktreeRestoreUndo, undoWorktreeRestore, type WorktreeRestoreUndo } from "@cline/core"
import { HostProvider } from "@/hosts/host-provider"
import { ShowMessageType } from "@/shared/proto/host/window"
import { Logger } from "@/shared/services/Logger"

/** A restore that was just made: what it changed, and how to show the chat as it was. */
export interface Restore {
	/** Set when the files were restored: their folder, and what the checkpoint left out. */
	files?: { cwd: string; leftOut?: WorktreeRestoreUndo["leftOut"] }
	/** Set when the chat was restored, which goes on as a new task: opens the one before it. */
	openChatBefore?: () => Promise<void>
	/** Whether the task works now: its files must not change under it. */
	isWorking: () => boolean
}

type PendingUndo = Restore & { worktree?: WorktreeRestoreUndo }

/** The last restore in this window, until it is undone. */
let last: PendingUndo | undefined

/** Tells the user a restore was made, with a button to take it back. */
export async function offerRestoreUndo(restore: Restore): Promise<void> {
	const worktree = restore.files ? await readWorktreeRestoreUndo(restore.files.cwd, restore.files.leftOut) : undefined
	const undo: PendingUndo = { ...restore, worktree }
	last = undo
	const what = restore.files && restore.openChatBefore ? "chat and files are" : restore.files ? "files are" : "chat is"
	const { selectedOption } = await HostProvider.window.showMessage({
		type: ShowMessageType.INFORMATION,
		message: `Arbor: the ${what} back as before that message.`,
		options: { items: ["Undo"] },
	})
	if (selectedOption === "Undo") {
		await undoLastRestore(undo)
	}
}

/** Takes the last restore back, once. `undo`: only if it is still that one. */
export async function undoLastRestore(undo = last): Promise<void> {
	const say = (type: ShowMessageType, message: string) =>
		HostProvider.window.showMessage({ type, message: `Arbor: ${message}`, options: { items: [] } })
	if (!undo || undo !== last) {
		await say(ShowMessageType.INFORMATION, "there is no restore to undo.")
		return
	}
	if (undo.isWorking()) {
		await say(ShowMessageType.WARNING, "the session is working. Stop it first, then undo the restore.")
		return
	}
	last = undefined
	try {
		if (undo.worktree) {
			await undoWorktreeRestore(undo.worktree)
		}
		await undo.openChatBefore?.()
	} catch (error) {
		Logger.error("[RestoreUndo] Failed:", error)
		await say(ShowMessageType.ERROR, error instanceof Error ? error.message : String(error))
	}
}
