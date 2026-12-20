// Fork: select any text in the chat and reply to it. A Reply button appears at the selection; it quotes the text
// above the message box. It replaces Cline's quote button, which only worked on some kinds of message.
import { ReplyIcon } from "lucide-react"
import { type RefObject, useCallback, useEffect, useState } from "react"
import { createPortal } from "react-dom"
import { Button } from "@/components/ui/button"

interface SelectionReplyProps {
	/** The messages: only a selection inside them can be replied to. */
	containerRef: RefObject<HTMLElement | null>
	onReply: (text: string) => void
}

interface Place {
	text: string
	top: number
	left: number
}

const BUTTON_HEIGHT = 28
const BUTTON_WIDTH = 78
const GAP = 4

function placeFor(container: HTMLElement | null): Place | undefined {
	const selection = window.getSelection()
	const text = selection?.toString().trim()
	if (!container || !selection || selection.isCollapsed || selection.rangeCount === 0 || !text) {
		return undefined
	}
	const range = selection.getRangeAt(0)
	if (!container.contains(range.startContainer) || !container.contains(range.endContainer)) {
		return undefined
	}
	const rect = range.getBoundingClientRect()
	const bounds = container.getBoundingClientRect()
	// Above the selection; below it when there is no room, and never outside the messages.
	const above = rect.top - BUTTON_HEIGHT - GAP
	const top = above >= bounds.top ? above : Math.min(rect.bottom + GAP, bounds.bottom - BUTTON_HEIGHT - GAP)
	const left = Math.min(Math.max(rect.left, bounds.left + GAP), Math.max(bounds.right - BUTTON_WIDTH - GAP, bounds.left + GAP))
	return { text, top, left }
}

export const SelectionReply = ({ containerRef, onReply }: SelectionReplyProps) => {
	const [place, setPlace] = useState<Place>()

	useEffect(() => {
		let timer: ReturnType<typeof setTimeout> | undefined
		// The browser updates the selection after the event.
		const show = () => {
			clearTimeout(timer)
			timer = setTimeout(() => setPlace(placeFor(containerRef.current)), 0)
		}
		const hide = () => setPlace(undefined)
		const onSelectionChange = () => {
			if (window.getSelection()?.isCollapsed !== false) {
				hide()
			}
		}
		const onKeyUp = (event: KeyboardEvent) =>
			event.key === "Escape" ? hide() : event.shiftKey || event.key === "Shift" ? show() : undefined
		document.addEventListener("mouseup", show)
		document.addEventListener("keyup", onKeyUp)
		document.addEventListener("selectionchange", onSelectionChange)
		// Capture: the messages scroll inside their own element.
		document.addEventListener("scroll", hide, true)
		window.addEventListener("resize", hide)
		return () => {
			clearTimeout(timer)
			document.removeEventListener("mouseup", show)
			document.removeEventListener("keyup", onKeyUp)
			document.removeEventListener("selectionchange", onSelectionChange)
			document.removeEventListener("scroll", hide, true)
			window.removeEventListener("resize", hide)
		}
	}, [containerRef])

	const reply = useCallback(() => {
		if (place) {
			onReply(place.text)
		}
		window.getSelection()?.removeAllRanges()
		setPlace(undefined)
	}, [onReply, place])

	if (!place) {
		return null
	}
	return createPortal(
		<div style={{ position: "fixed", top: place.top, left: place.left, zIndex: 50 }}>
			<Button
				aria-label="Reply to the selected text"
				onClick={reply}
				// Pressing the button must not clear the selection it replies to.
				onMouseDown={(event) => event.preventDefault()}
				size="sm"
				title="Reply to the selected text">
				<ReplyIcon className="size-3" />
				Reply
			</Button>
		</div>,
		document.body,
	)
}
