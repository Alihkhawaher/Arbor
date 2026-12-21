// Fork: a streamed piece of the last message draws the last row again, and no other.
import type { ClineMessage } from "@shared/ExtensionMessage"
import { render } from "@testing-library/react"
import type React from "react"
import { describe, expect, it, vi } from "vitest"
import { ExtensionStateContext, type ExtensionStateContextType } from "@/context/ExtensionStateContext"
import { RowStateProvider } from "@/context/fork-row-state"
import type { MessageHandlers } from "../../types/chatTypes"
import { createMessageRenderer } from "./MessageRenderer"

const drawn = vi.hoisted(() => new Map<string, number>())

// Every draw of a row's content goes through its copy button.
vi.mock("@/components/common/CopyButton", () => ({
	WithCopyButton: ({ textToCopy, children }: { textToCopy?: string; children?: React.ReactNode }) => {
		drawn.set(textToCopy ?? "", (drawn.get(textToCopy ?? "") ?? 0) + 1)
		return <div>{children}</div>
	},
	CopyButton: () => null,
}))
vi.mock("@/components/chat/MarkdownRow", () => ({
	MarkdownRow: ({ markdown }: { markdown?: string }) => <span>{markdown}</span>,
}))
vi.mock("@/services/grpc-client", () => ({ FileServiceClient: {}, UiServiceClient: {}, TaskServiceClient: {} }))

const text = (ts: number, words: string): ClineMessage => ({ ts, seq: ts, epoch: 1, type: "say", say: "text", text: words })

const handlers = (): MessageHandlers =>
	({
		executeButtonAction: vi.fn(),
		handleSendMessage: vi.fn(),
		retryFailedRequest: vi.fn(),
	}) as unknown as MessageHandlers

const state = (clineMessages: ClineMessage[]) =>
	({
		clineMessages,
		mode: "act",
		mcpServers: [],
		navigateToSettings: vi.fn(),
	}) as unknown as ExtensionStateContextType

// As in ChatView: these keep their identity while a reply streams.
const onHeightChange = () => {}
const onLastRowContentChange = () => {}
const onSetQuote = () => {}

function Chat({ messages, inputValue }: { messages: ClineMessage[]; inputValue: string }) {
	const value = state(messages)
	// As MessagesArea does: all new on each change of the chat.
	const renderRow = createMessageRenderer(
		messages,
		messages,
		{},
		() => {}, // toggleRowExpansion is new on each change of the rows
		onHeightChange,
		onLastRowContentChange,
		onSetQuote,
		inputValue,
		handlers(),
		false,
	)
	return (
		<ExtensionStateContext.Provider value={value}>
			<RowStateProvider value={value}>
				{messages.map((message, index) => (
					<div key={message.ts}>{renderRow(index, message)}</div>
				))}
			</RowStateProvider>
		</ExtensionStateContext.Provider>
	)
}

describe("chat rows while a reply streams", () => {
	it("draw only the last row again", () => {
		const first = [text(1, "one"), text(2, "two"), text(3, "three")]
		const { rerender } = render(<Chat inputValue="" messages={first} />)
		expect([drawn.get("one"), drawn.get("two"), drawn.get("three")]).toEqual([1, 1, 1])

		rerender(<Chat inputValue="" messages={[first[0], first[1], { ...first[2], text: "three more", seq: 9 }]} />)
		rerender(<Chat inputValue="typed" messages={[first[0], first[1], { ...first[2], text: "three more", seq: 9 }]} />)

		expect(drawn.get("one")).toBe(1)
		expect(drawn.get("two")).toBe(1)
		expect(drawn.get("three more")).toBe(1)
	})
})
