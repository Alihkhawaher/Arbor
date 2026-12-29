import { type Child, names, useId, useLayoutEffect, useRef } from "../view";

/**
 * A window over the page: a question, or a small form. The browser keeps the keyboard in it. Esc or a press beside it is
 * `onClose`: the way out that changes nothing.
 */
export function Dialog(p: {
	title: string;
	/** Its buttons, the way out first: it has the keyboard, unless there is a field before it. */
	foot?: Child;
	wide?: boolean;
	/** As large as the window. */
	whole?: boolean;
	onClose: () => void;
	children?: Child;
}) {
	const box = useRef<HTMLDialogElement | null>(null);
	const title = useId();
	const close = useRef(p.onClose);
	close.current = p.onClose;
	useLayoutEffect(() => {
		const before = document.activeElement as HTMLElement | null;
		const dialog = box.current;
		// One that comes or goes late, after an answer, takes the keyboard from no other window: here it does so by itself.
		if (dialog) dialog.inert = !document.hasFocus(), dialog.showModal(), dialog.inert = false;
		// Not left to the browser: at the second Esc in a row it closes all windows at once, and asks nobody.
		const keys = (event: KeyboardEvent) => {
			if (event.key !== "Escape" || event.isComposing || event.defaultPrevented || [...document.querySelectorAll("dialog[open]")].at(-1) !== dialog) return;
			event.preventDefault();
			close.current();
		};
		addEventListener("keydown", keys);
		return () => {
			removeEventListener("keydown", keys);
			// While it is open, nothing beside it can have the keyboard.
			if (document.hasFocus()) dialog?.close(), before?.isConnected && before.focus();
		};
	}, []);
	return (
		<dialog
			ref={box}
			className={names("dialog", p.wide && "wide", p.whole && "whole")}
			aria-labelledby={title}
			onCancel={(event) => {
				if (event.target === box.current) {
					event.preventDefault();
					p.onClose();
				}
			}}
			onMouseDown={(event) => {
				const edge = box.current?.getBoundingClientRect();
				const { clientX: x, clientY: y } = event;
				if (edge && event.target === box.current && (x < edge.left || x > edge.right || y < edge.top || y > edge.bottom)) {
					p.onClose();
				}
			}}
		>
			<h2 id={title}>{p.title}</h2>
			{p.children}
			{p.foot && <div className="foot">{p.foot}</div>}
		</dialog>
	);
}
