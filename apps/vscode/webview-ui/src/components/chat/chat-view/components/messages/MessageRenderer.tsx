import type { ClineMessage } from "@shared/ExtensionMessage"
import type React from "react"
import { useCallback, useMemo, useRef } from "react"
import BrowserSessionRow from "@/components/chat/BrowserSessionRow"
import ChatRow from "@/components/chat/ChatRow"
import { useRowState } from "@/context/fork-row-state"
import { cn } from "@/lib/utils"
import type { MessageHandlers } from "../../types/chatTypes"
import { findReasoningForApiReq, isToolGroup } from "../../utils/messageUtils"
import { ToolGroupRenderer } from "./ToolGroupRenderer"

/** Fork: the rows whose options buttons send the typed text with the chosen option. */
function usesInputValue(message: ClineMessage): boolean {
	return message.ask === "followup" || message.ask === "plan_mode_respond"
}

interface MessageRendererProps {
	index: number
	messageOrGroup: ClineMessage | ClineMessage[]
	groupedMessages: (ClineMessage | ClineMessage[])[]
	modifiedMessages: ClineMessage[]
	expandedRows: Record<number, boolean>
	onToggleExpand: (ts: number, options?: { preserveAutoScroll?: boolean }) => void
	onHeightChange: (isTaller: boolean) => void
	onLastRowContentChange: () => void
	onSetQuote: (quote: string | null) => void
	inputValue: string
	messageHandlers: MessageHandlers
	footerActive: boolean
}

/**
 * Specialized component for rendering different message types
 * Handles browser sessions, regular messages, and checkpoint logic
 */
const MessageRenderer: React.FC<MessageRendererProps> = ({
	index,
	messageOrGroup,
	groupedMessages,
	modifiedMessages,
	expandedRows,
	onToggleExpand,
	onHeightChange,
	onLastRowContentChange,
	onSetQuote,
	inputValue,
	messageHandlers,
	footerActive,
}) => {
	const { mode } = useRowState()

	const isLastMessage = useMemo(() => index === groupedMessages?.length - 1, [groupedMessages, index])

	// Fork: a row's handlers keep one identity and call the newest, so ChatRow's memo holds while a reply streams.
	const handlersRef = useRef(messageHandlers)
	handlersRef.current = messageHandlers
	const onCancelCommand = useCallback(() => handlersRef.current.executeButtonAction({ type: "cancel" }), [])
	const sendMessageFromChatRow = useCallback(
		(text: string, images: string[], files: string[]) => handlersRef.current.handleSendMessage(text, images, files),
		[],
	)
	const retryFailedRequest = useCallback(() => handlersRef.current.retryFailedRequest(), [])
	// toggleRowExpansion is new whenever the rows are (every streamed piece); the others may be.
	const callbacksRef = useRef({ onToggleExpand, onHeightChange, onLastRowContentChange, onSetQuote })
	callbacksRef.current = { onToggleExpand, onHeightChange, onLastRowContentChange, onSetQuote }
	const onToggleRow = useCallback(
		(ts: number, options?: { preserveAutoScroll?: boolean }) => callbacksRef.current.onToggleExpand(ts, options),
		[],
	)
	const onRowHeightChange = useCallback((isTaller: boolean) => callbacksRef.current.onHeightChange(isTaller), [])
	const onRowContentChange = useCallback(() => callbacksRef.current.onLastRowContentChange(), [])
	const onRowSetQuote = useCallback((quote: string | null) => callbacksRef.current.onSetQuote(quote), [])

	// Get reasoning content and response status for api_req_started messages
	const reasoningData = useMemo(() => {
		if (!Array.isArray(messageOrGroup) && messageOrGroup.say === "api_req_started") {
			// Use the same message source-of-truth that `groupedMessages` is derived from.
			return findReasoningForApiReq(messageOrGroup.ts, modifiedMessages)
		}
		return { reasoning: undefined, responseStarted: false }
	}, [messageOrGroup, modifiedMessages])

	// Tool group (low-stakes tools grouped together)
	// Determine if this is the last tool group to show active items
	const isLastToolGroup = useMemo(() => {
		if (!isToolGroup(messageOrGroup)) {
			return false
		}
		// Find the last tool group in groupedMessages
		for (let i = groupedMessages.length - 1; i >= 0; i--) {
			if (isToolGroup(groupedMessages[i])) {
				return i === index
			}
		}
		return false
	}, [messageOrGroup, groupedMessages, index])

	if (isToolGroup(messageOrGroup)) {
		return <ToolGroupRenderer allMessages={modifiedMessages} isLastGroup={isLastToolGroup} messages={messageOrGroup} />
	}

	// Browser session group
	if (Array.isArray(messageOrGroup)) {
		return (
			<BrowserSessionRow
				expandedRows={expandedRows}
				isLast={isLastMessage}
				key={messageOrGroup[0]?.ts}
				lastModifiedMessage={modifiedMessages.at(-1)}
				messages={messageOrGroup}
				onHeightChange={onRowHeightChange}
				onSetQuote={onRowSetQuote}
				onToggleExpand={onToggleRow}
			/>
		)
	}

	// Regular message
	return (
		<div
			className={cn({
				"pb-2.5": isLastMessage && !footerActive,
			})}
			data-message-ts={messageOrGroup.ts}>
			<ChatRow
				// Fork: only the rows that read them get the typed text and the newest message.
				inputValue={usesInputValue(messageOrGroup) ? inputValue : undefined}
				isExpanded={expandedRows[messageOrGroup.ts] || false}
				isLast={isLastMessage}
				key={messageOrGroup.ts}
				lastModifiedMessage={
					isLastMessage || messageOrGroup.say === "cloud_provisioning" ? modifiedMessages.at(-1) : undefined
				}
				message={messageOrGroup}
				mode={mode}
				onCancelCommand={onCancelCommand}
				onHeightChange={onRowHeightChange}
				onLastRowContentChange={onRowContentChange}
				onSetQuote={onRowSetQuote}
				onToggleExpand={onToggleRow}
				reasoningContent={reasoningData.reasoning}
				responseStarted={reasoningData.responseStarted}
				retryFailedRequest={retryFailedRequest}
				sendMessageFromChatRow={sendMessageFromChatRow}
			/>
		</div>
	)
}

/**
 * Factory function to create the itemContent callback for Virtuoso
 * This allows us to encapsulate the rendering logic while maintaining performance
 */
export const createMessageRenderer = (
	groupedMessages: (ClineMessage | ClineMessage[])[],
	modifiedMessages: ClineMessage[],
	expandedRows: Record<number, boolean>,
	onToggleExpand: (ts: number, options?: { preserveAutoScroll?: boolean }) => void,
	onHeightChange: (isTaller: boolean) => void,
	onLastRowContentChange: () => void,
	onSetQuote: (quote: string | null) => void,
	inputValue: string,
	messageHandlers: MessageHandlers,
	footerActive: boolean,
) => {
	return (index: number, messageOrGroup: ClineMessage | ClineMessage[]) => (
		<MessageRenderer
			expandedRows={expandedRows}
			footerActive={footerActive}
			groupedMessages={groupedMessages}
			index={index}
			inputValue={inputValue}
			messageHandlers={messageHandlers}
			messageOrGroup={messageOrGroup}
			modifiedMessages={modifiedMessages}
			onHeightChange={onHeightChange}
			onLastRowContentChange={onLastRowContentChange}
			onSetQuote={onSetQuote}
			onToggleExpand={onToggleExpand}
		/>
	)
}
