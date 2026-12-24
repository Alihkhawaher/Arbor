import { type Child, type Happening, names, useEffect, useLayoutEffect, useRef } from "../view";
import { placeBeside } from "./places";

/** Beside an element, or at a point of the page. */
export type Place = Element | { x: number; y: number };

export interface FloatProps {
	at: Place;
	/** Its right edge is the anchor's, not its left one. */
	end?: boolean;
	/** At least as wide as the anchor. */
	wide?: boolean;
	className?: string;
	onClose?: () => void;
	children?: Child;
	[attribute: string]: unknown;
}

/**
 * A box over the page, in the browser's own top layer: nothing cuts it off, and it is over a dialog, too. A press outside
 * it, or the window losing the keyboard, closes it. So does Esc, wherever the keyboard is, and what it was opened from has the keyboard then.
 */
export function Float({ at, end, wide, className, onClose, children, ...rest }: FloatProps) {
	const box = useRef<HTMLDivElement | null>(null);
	const place = () => {
		const own = box.current;
		if (!own) return;
		const anchor = at instanceof Element ? at.getBoundingClientRect() : { left: at.x, top: at.y, right: at.x, bottom: at.y };
		if (wide) {
			own.style.minWidth = `${anchor.right - anchor.left}px`;
		}
		const size = { width: own.offsetWidth, height: own.offsetHeight };
		const { left, top } = placeBeside(anchor, size, { width: innerWidth, height: innerHeight }, end);
		own.style.left = `${left}px`;
		own.style.top = `${top}px`;
	};
	const leave = (event: KeyboardEvent | Happening<KeyboardEvent>) => {
		event.preventDefault();
		event.stopPropagation();
		if (at instanceof HTMLElement) at.focus();
		onClose?.();
	};
	const isEsc = (event: KeyboardEvent) => onClose && event.key === "Escape" && !event.isComposing && !event.defaultPrevented;
	useLayoutEffect(() => {
		if (!box.current?.matches(":popover-open")) {
			box.current?.showPopover();
		}
		place();
	});
	useEffect(() => {
		const outside = (event: Event) => {
			const target = event.target as Node;
			if (!box.current?.contains(target) && !(at instanceof Element && at.contains(target))) {
				onClose?.();
			}
		};
		const away = () => onClose?.();
		// From outside it. A layer that was opened over it has the key first.
		const key = (event: KeyboardEvent) => {
			const layer = (event.target as Element).closest(":popover-open, dialog");
			if (isEsc(event) && (!layer || (at instanceof Element && layer.contains(at)))) leave(event);
		};
		const moved = (event: Event) => event.target !== box.current && place();
		document.addEventListener("pointerdown", outside, true);
		document.addEventListener("keydown", key, true);
		document.addEventListener("scroll", moved, true);
		addEventListener("resize", place);
		addEventListener("blur", away);
		return () => {
			document.removeEventListener("pointerdown", outside, true);
			document.removeEventListener("keydown", key, true);
			document.removeEventListener("scroll", moved, true);
			removeEventListener("resize", place);
			removeEventListener("blur", away);
		};
	}, [at, onClose]);
	// What is pressed in it is not also a press on the row it was opened from.
	const own = (call: unknown) => (event: Happening<any>) => {
		event.stopPropagation();
		(call as ((event: Happening<any>) => void) | undefined)?.(event);
	};
	return (
		<div
			{...rest}
			ref={box}
			popover="manual"
			className={names("float", className)}
			onClick={own(rest.onClick)}
			onKeyDown={(event: Happening<KeyboardEvent>) => (own(rest.onKeyDown)(event), isEsc(event.nativeEvent) && leave(event))}
			onContextMenu={own(rest.onContextMenu)}
		>
			{children}
		</div>
	);
}
