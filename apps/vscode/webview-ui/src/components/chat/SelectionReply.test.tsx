// Fork: select text in the chat and reply to it.
import { act, fireEvent, render, screen, waitFor } from "@testing-library/react"
import { createRef } from "react"
import { beforeAll, describe, expect, it, vi } from "vitest"
import { SelectionReply } from "./SelectionReply"

function setup() {
	const onReply = vi.fn()
	const container = createRef<HTMLDivElement>()
	render(
		<>
			<div ref={container}>
				<p data-testid="message">A made-up answer to reply to</p>
				<pre data-testid="output">made-up command output</pre>
			</div>
			<p data-testid="outside">Not part of the messages</p>
			<SelectionReply containerRef={container} onReply={onReply} />
		</>,
	)
	return onReply
}

function select(testId: string) {
	window.getSelection()?.selectAllChildren(screen.getByTestId(testId))
	fireEvent.mouseUp(document)
}

const button = () => screen.queryByRole("button", { name: "Reply to the selected text" })

describe("SelectionReply", () => {
	beforeAll(() => {
		// jsdom has no layout.
		Range.prototype.getBoundingClientRect = () => new DOMRect(10, 100, 50, 20)
	})

	it.each(["message", "output"])("offers a reply to selected %s text and passes it on", async (testId) => {
		const onReply = setup()
		select(testId)
		await waitFor(() => expect(button()).not.toBeNull())

		fireEvent.click(button() as HTMLElement)

		expect(onReply).toHaveBeenCalledWith(screen.getByTestId(testId).textContent)
		expect(button()).toBeNull()
	})

	it("offers nothing for text outside the messages", async () => {
		setup()
		select("outside")
		await act(() => new Promise((resolve) => setTimeout(resolve, 10)))
		expect(button()).toBeNull()
	})

	it("goes away when the messages scroll or Escape is pressed", async () => {
		setup()
		for (const leave of [() => fireEvent.scroll(document), () => fireEvent.keyUp(document, { key: "Escape" })]) {
			select("message")
			await waitFor(() => expect(button()).not.toBeNull())
			leave()
			expect(button()).toBeNull()
		}
	})
})
