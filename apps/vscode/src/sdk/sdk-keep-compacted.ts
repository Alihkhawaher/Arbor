/**
 * Fork (keepCompacted): the compacted chat goes on when an edited message is sent again or a checkpoint is
 * restored.
 *
 * After a compaction Cline works with a shortened copy of the chat and keeps the full history beside it. Both
 * actions start a new session from the full history without that copy, so every message ever sent went to the
 * model again: first as a summary request read from zero, then as a chat too long for the window. The copy is
 * read before the old session ends and handed to the new one before it sends anything, where Cline's own check
 * (message count and hash) decides whether it fits.
 */

import { fitSessionCompactionState, type SessionCompactionState } from "@cline/core"
import { isForkSwitchOn } from "@cline/shared/storage"
import { Logger } from "@/shared/services/Logger"
import { readCurrentMessages, type SdkInitialMessages, type SdkSessionHost } from "./session-host"

export interface KeptCompaction {
	state: SessionCompactionState
	messages: SdkInitialMessages
}

type CompactionReader = Pick<SdkSessionHost, "readMessages" | "readLiveMessages" | "readSessionCompactionState">
type CompactionWriter = Pick<SdkSessionHost, "readMessages" | "updateSessionCompactionState">

/** The old session's compacted copy and the messages it was made from, while the session still exists. */
export async function readKeptCompaction(
	host: CompactionReader | undefined,
	sessionId: string | undefined,
): Promise<KeptCompaction | undefined> {
	if (!host?.readSessionCompactionState || !sessionId || !isForkSwitchOn("keepCompacted")) {
		return undefined
	}
	try {
		const state = await host.readSessionCompactionState(sessionId)
		if (!state) {
			return undefined
		}
		return { state, messages: await readCurrentMessages(host, sessionId) }
	} catch (error) {
		Logger.error("[KeepCompacted] The compacted chat could not be read:", error)
		return undefined
	}
}

/** Hands the copy to the new session. True when Cline took it. */
export async function carryKeptCompaction(
	kept: KeptCompaction | undefined,
	host: CompactionWriter | undefined,
	sessionId: string | undefined,
): Promise<boolean> {
	if (!kept || !sessionId || !host?.updateSessionCompactionState) {
		return false
	}
	try {
		const state = fitSessionCompactionState({
			state: kept.state,
			previousMessages: kept.messages,
			newMessages: await host.readMessages(sessionId),
			conversationId: sessionId,
		})
		const result = state && (await host.updateSessionCompactionState(sessionId, { ...state, conversation_id: sessionId }))
		Logger.log(
			result?.updated
				? "[KeepCompacted] The compacted chat goes on in the new session"
				: "[KeepCompacted] The compacted chat does not fit the new session: the full history is used",
		)
		return !!result?.updated
	} catch (error) {
		Logger.error("[KeepCompacted] The compacted chat could not be kept:", error)
		return false
	}
}
