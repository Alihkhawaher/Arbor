// Fork: a state post's chat messages into the page's replica: the whole chat, or only what changed since the last
// post (`clineMessagesDelta`, see `src/shared/fork-message-delta.ts`).
import type { ExtensionState } from "@shared/ExtensionMessage"
import { applyStateSnapshot, type ReplicaState } from "@/components/chat/chat-view/messageReducer"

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
	}
	const next = applyStateSnapshot(
		replica,
		delta ? delta.messages : (state.clineMessages ?? []),
		state.epoch ?? 0,
		state.stateVersion ?? 0,
		state.turnState,
	)
	const missing = !!delta && delta.epoch === next.epoch && next.messages.length < delta.total
	return { replica: next, missing }
}

/**
 * The whole chat, asked for after a missed post: it replaces the page's, in its order (a merge would put what was
 * missed at the end), keeping any newer copy the page already has of a message.
 */
export function applyWholeStateMessages(replica: ReplicaState, state: ExtensionState): ReplicaState {
	const epoch = state.epoch ?? 0
	return applyStateSnapshot(
		epoch === replica.epoch ? { ...replica, transcriptCarriedForward: true } : replica,
		state.clineMessages ?? [],
		epoch,
		state.stateVersion ?? 0,
		state.turnState,
	)
}
