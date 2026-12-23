/**
 * Fork: puts the cursor in the chat's box without taking the keyboard from elsewhere. A turn that ends, or a tab that
 * opens beside the user's work, must not catch what they type in the editor, the terminal or another tab. When this
 * page doesn't have the focus, the cursor goes there once the user comes to it. Gives a function that calls it off.
 */
export function focusWhenHere(input: () => HTMLElement | null | undefined): () => void {
	if (document.hasFocus()) {
		input()?.focus()
		return () => {}
	}
	const onFocus = () => {
		// A click or a key may have chosen another place on the page already.
		if (!document.activeElement || document.activeElement === document.body) {
			input()?.focus()
		}
	}
	window.addEventListener("focus", onFocus, { once: true })
	return () => window.removeEventListener("focus", onFocus)
}
