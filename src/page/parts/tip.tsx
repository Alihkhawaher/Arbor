import { useEffect, useState } from "../view";
import { Float } from "./float";

const WAIT = 500;

/** Words that stand there already need a tip only where they are cut. */
const isNeeded = (at: Element, text: string) => at.textContent !== text || [...at.querySelectorAll("*")].some((each) => each.clientWidth > 0 && each.scrollWidth > each.clientWidth);

/**
 * Once on a page: shows the words in `data-tip` of what is pointed at, after a moment, or of what the keyboard reaches, at
 * once. Esc takes them away.
 */
export function Tips() {
	const [on, setOn] = useState<{ at: Element; text: string } | null>(null);
	useEffect(() => {
		let timer: ReturnType<typeof setTimeout> | undefined;
		let current: Element | null = null;
		const show = (from: EventTarget | null, wait: number) => {
			const at = from instanceof Element ? from.closest("[data-tip]") : null;
			if (at === current) {
				return;
			}
			current = at;
			clearTimeout(timer);
			setOn(null);
			const text = at?.getAttribute("data-tip");
			if (at && text && isNeeded(at, text)) {
				timer = setTimeout(() => at.isConnected && setOn({ at, text: at.getAttribute("data-tip") ?? text }), wait);
			}
		};
		const over = (event: Event) => show(event.target, WAIT);
		// What can be typed or dragged has its words beside it, and its Esc is for what it stands in.
		const focus = (event: Event) => (event.target as Element).matches(":focus-visible:not(input)") && show(event.target, 0);
		const hide = (event: Event) => {
			if (!(event instanceof KeyboardEvent) || event.key === "Escape") {
				// It is all that this Esc closes.
				if (event instanceof KeyboardEvent && document.querySelector(".tip")) event.preventDefault();
				const kept = current;
				show(null, 0);
				current = kept;
			}
		};
		const all: [string, (event: Event) => void][] = [
			["pointerover", over],
			["focusin", focus],
			["focusout", hide],
			["pointerdown", hide],
			["keydown", hide],
			["scroll", hide],
		];
		for (const [type, call] of all) {
			document.addEventListener(type, call, true);
		}
		return () => {
			clearTimeout(timer);
			for (const [type, call] of all) {
				document.removeEventListener(type, call, true);
			}
		};
	}, []);
	// What it is about can change while it is there, as the name of a session does.
	useEffect(() => {
		if (!on) return;
		const watch = new MutationObserver(() => {
			const text = on.at.getAttribute("data-tip");
			setOn(text ? { at: on.at, text } : null);
		});
		watch.observe(on.at, { attributeFilter: ["data-tip"] });
		return () => watch.disconnect();
	}, [on]);
	return (
		on && (
			<Float at={on.at} className="tip" role="tooltip">
				{on.text}
			</Float>
		)
	);
}
