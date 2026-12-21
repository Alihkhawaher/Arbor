// Fork: a state post's chat messages into the page's replica: the whole chat, or only what changed since the last
// post (`clineMessagesDelta`, see `src/shared/fork-message-delta.ts`).
import type { ExtensionState } from "@shared/ExtensionMessage"
import { applyStateSnapshot, applyTurnState, mergeMessages, type ReplicaState } from "@/components/chat/chat-view/messageReducer"

export interface AppliedStateMessages {
	replica: ReplicaState
	/** The page holds fewer messages than the chat: a post was missed. Ask for the whole state again. */
	missing: boolean
}

export function applyStateMessages(replica: ReplicaState, state: ExtensionState): AppliedStateMessages {
	const delta = state.clineMessagesDelta
	if (delta) {
		if (delta.epoch < replica.epoch) {
			// A straggler from a chat the page has left.
			return { replica, missing: false }
		}
		if (delta.epoch > replica.epoch || replica.transcriptCarriedForward) {
			// The post that started this chat never came; only the whole chat can stand in for it.
			return { replica, missing: true }
		}
		// Its messages are merged even when a newer post came first: they are what changed, each kept only if it
		// is newer than the page's copy (by seq). A whole chat of an older post is still left out, as before.
		let next = mergeMessages(replica, delta.messages)
		const version = state.stateVersion ?? 0
		if (version > next.stateVersion) {
			next = { ...next, stateVersion: version }
		}
		next = applyTurnState(next, state.turnState)
		return { replica: next, missing: next.messages.length < delta.total }
	}
	const next = applyStateSnapshot(
		replica,
		state.clineMessages ?? [],
		state.epoch ?? 0,
		state.stateVersion ?? 0,
		state.turnState,
	)
	return { replica: next, missing: false }
}

/**
 * The whole chat, asked for after a missed post: it replaces the page's, in its order (a merge would put what was
 * missed at the end), keeping any newer copy the page already has of a message.
 */
export function applyWholeStateMessages(replica: ReplicaState, state: ExtensionState): ReplicaState {
	const epoch = state.epoch ?? 0
	const next = applyStateSnapshot(
		epoch === replica.epoch ? { ...replica, transcriptCarriedForward: true } : replica,
		state.clineMessages ?? [],
		epoch,
		state.stateVersion ?? 0,
		state.turnState,
	)
	// A post that came while the whole state was on its way is not undone by it.
	return next.epoch === replica.epoch && next.stateVersion < replica.stateVersion
		? { ...next, stateVersion: replica.stateVersion }
		: next
}
