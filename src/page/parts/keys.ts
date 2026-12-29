import { type Happening, useLayoutEffect, useRef } from "../view";

/**
 * Whether Esc is for the question or the turn: nothing is open that it closes first, a tip included, and the keyboard is in the message
 * box, in the question, or in nothing of its own, where a press on the chat or on the question puts it.
 */
export const isEscOurs = ({ target }: KeyboardEvent): boolean =>
	!document.querySelector("dialog[open], :popover-open") && (target === document.body || (target as Element).matches(".composer textarea, .ask *, .long-list > [tabindex]"));

/**
 * Gives the keyboard to an element when that comes later than the user's press: after an answer, by a timer, as something is drawn. The user may
 * be in another window by then, a chat beside this one or VS Code's editor, and `focus` would take it from there in the middle of a word.
 */
export const giveKeys = (to: HTMLElement | null | undefined, how?: FocusOptions): void => void (document.hasFocus() && to?.focus(how));

/** Where a key leads in a row or a column of `count` things. -1: this key leads nowhere. */
export function nextIndex(key: string, at: number, count: number, across = false, page = 10): number {
	if (count === 0) {
		return -1;
	}
	switch (key) {
		case across ? "ArrowRight" : "ArrowDown":
			return (at + 1) % count;
		case across ? "ArrowLeft" : "ArrowUp":
			return at <= 0 ? count - 1 : at - 1;
		case "Home":
			return 0;
		case "End":
			return count - 1;
		case "PageDown":
			return across ? -1 : Math.min(count - 1, at + page);
		case "PageUp":
			return across ? -1 : Math.max(0, at - page);
		default:
			return -1;
	}
}

/** The next thing after `at` whose words begin with this letter; -1 for none. */
export function byLetter(key: string, at: number, words: string[]): number {
	if (key.length !== 1 || key === " ") {
		return -1;
	}
	const letter = key.toLowerCase();
	for (let step = 1; step <= words.length; step++) {
		const index = (at + step) % words.length;
		if (words[index].trim().toLowerCase().startsWith(letter)) {
			return index;
		}
	}
	return -1;
}

/** The same for a list where letters typed quickly one after the other are the beginning of a word. One letter again and again goes on. */
export function typing(): typeof byLetter {
	let [text, last] = ["", -Infinity];
	return (key, at, words) => {
		if (key.length !== 1 || key === " ") return -1;
		const now = performance.now();
		text = (now - last < 800 ? text : "") + key.toLowerCase();
		last = now;
		if (new Set(text).size === 1) return byLetter(key, at, words);
		const from = words.findIndex((word, index) => index >= at && word.trim().toLowerCase().startsWith(text));
		return from >= 0 ? from : words.findIndex((word) => word.trim().toLowerCase().startsWith(text));
	};
}

export const held = (event: { ctrlKey: boolean; metaKey: boolean; altKey: boolean }): boolean => event.ctrlKey || event.metaKey || event.altKey;

/**
 * Several things that count as one for the Tab key; arrows go from one to the next. Tab comes back to where one was, else
 * to the chosen one. `pick`: going there presses it, too.
 */
export function useArrows(which: string, { across = false, pick = false, letters = false } = {}) {
	const box = useRef<HTMLDivElement | null>(null);
	const last = useRef<Element | null>(null);
	const all = () => [...(box.current?.querySelectorAll<HTMLElement>(which) ?? [])];
	const settle = () => {
		const list = all();
		const chosen = '[aria-checked="true"],[aria-selected="true"],[aria-current="true"]';
		const stop =
			(!pick && list.find((each) => each === last.current)) || list.find((each) => each.matches(chosen)) || list[0];
		for (const each of list) {
			each.tabIndex = each === stop ? 0 : -1;
		}
	};
	useLayoutEffect(settle);
	return {
		ref: box,
		onFocus: (event: Happening<FocusEvent>) => {
			last.current = event.target.closest(which);
			settle();
		},
		onKeyDown: (event: Happening<KeyboardEvent>) => {
			const list = all();
			const at = list.indexOf(event.target.closest(which));
			if (at < 0 || held(event)) {
				return;
			}
			let to = nextIndex(event.key, at, list.length, across);
			if (to < 0 && letters) {
				to = byLetter(event.key, at, list.map((each) => each.textContent ?? ""));
			}
			if (to >= 0) {
				event.preventDefault();
				list[to].focus();
				if (pick) {
					list[to].click();
				}
			}
		},
	};
}
