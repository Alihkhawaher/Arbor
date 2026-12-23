// Fork: the chat's box doesn't take the keyboard from where the user types.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { focusWhenHere } from "./fork-focus-input"

describe("focusWhenHere", () => {
	let box: HTMLTextAreaElement
	let button: HTMLButtonElement
	const here = (value: boolean) => vi.spyOn(document, "hasFocus").mockReturnValue(value)
	const come = () => window.dispatchEvent(new Event("focus"))

	beforeEach(() => {
		box = document.body.appendChild(document.createElement("textarea"))
		button = document.body.appendChild(document.createElement("button"))
	})
	afterEach(() => {
		vi.restoreAllMocks()
		document.body.replaceChildren()
	})

	it("focuses at once when the user is on the page", () => {
		here(true)
		focusWhenHere(() => box)
		expect(document.activeElement).toBe(box)
	})

	it("waits when the user is elsewhere, and focuses once they come", () => {
		here(false)
		focusWhenHere(() => box)
		expect(document.activeElement).toBe(document.body)
		come()
		expect(document.activeElement).toBe(box)
		box.blur()
		come()
		expect(document.activeElement).toBe(document.body)
	})

	it("leaves the place the user chose, and can be called off", () => {
		here(false)
		focusWhenHere(() => box)
		button.focus()
		come()
		expect(document.activeElement).toBe(button)
		button.blur()
		focusWhenHere(() => box)()
		come()
		expect(document.activeElement).toBe(document.body)
	})
})
