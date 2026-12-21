// Fork: the two parts of a chat row that need the whole chat read it here, so the rest of the row is not drawn
// again for every streamed piece of text (see context/fork-row-state.tsx).
import type React from "react"
import { memo } from "react"
import { useExtensionState } from "@/context/ExtensionStateContext"
import { canRestoreWorkspaceFromMessage } from "./chat-view/utils/messageUtils"
import { RequestStartRow } from "./RequestStartRow"
import UserMessage from "./UserMessage"

type RequestStartRowProps = React.ComponentProps<typeof RequestStartRow>

export const RequestStartRowWithChat: React.FC<Omit<RequestStartRowProps, "clineMessages">> = (props) => {
	const { clineMessages } = useExtensionState()
	return <RequestStartRow {...props} clineMessages={clineMessages} />
}

const MemoUserMessage = memo(UserMessage)

type UserMessageProps = React.ComponentProps<typeof UserMessage>

/** A user message, with whether the workspace can be restored to before it worked out from the chat. */
export const UserMessageWithRestore: React.FC<Omit<UserMessageProps, "canRestoreWorkspace"> & { noRestore?: boolean }> = ({
	noRestore,
	...props
}) => {
	const { clineMessages } = useExtensionState()
	const canRestoreWorkspace = !noRestore && canRestoreWorkspaceFromMessage(clineMessages, props.messageTs)
	return <MemoUserMessage {...props} canRestoreWorkspace={canRestoreWorkspace} />
}
