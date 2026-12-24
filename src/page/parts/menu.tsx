import { type Child, type Happening, names, useLayoutEffect, useRef, useState } from "../view";
import { Check } from "../../view/icons";
import { IconButton } from "./button";
import { Float, type Place } from "./float";
import { useArrows } from "./keys";

export interface MenuItem {
	label: string;
	/** What it means or belongs to, quieter, in a line under it. */
	detail?: string;
	icon?: Child;
	keys?: string;
	/** For one that is on or off. */
	checked?: boolean;
	risky?: boolean;
	disabled?: boolean;
	onPick: () => void;
}
/** "-" is a line between two groups. */
export type MenuItems = (MenuItem | "-" | false | null | undefined)[];

interface MenuProps {
	items: MenuItems;
	at: Place;
	end?: boolean;
	label: string;
	onClose: () => void;
}

/** What can be done with something. Arrows and first letters go through it, Enter does it, Esc and Tab leave. */
export function Menu({ items, at, end, label, onClose }: MenuProps) {
	const { ref, onFocus, onKeyDown } = useArrows(".item", { letters: true });
	const before = useRef<Element | null>(null);
	// One with an icon or a tick: the names of the others stand under its name.
	const marked = items.some((item) => item && item !== "-" && (item.icon || item.checked !== undefined));
	useLayoutEffect(() => {
		before.current = document.activeElement;
		ref.current?.querySelector<HTMLElement>(".item")?.focus();
	}, []);
	const close = () => {
		(before.current as HTMLElement | null)?.focus?.();
		onClose();
	};
	const keys = (event: Happening<KeyboardEvent>) => {
		if (event.key === "Escape" || event.key === "Tab") {
			event.preventDefault();
			close();
		} else {
			onKeyDown(event);
		}
	};
	return (
		<Float at={at} end={end} onClose={onClose} onKeyDown={keys}>
			<div role="menu" aria-label={label} ref={ref} onFocus={onFocus}>
				{items.map((item, index) =>
					item === "-" ? (
						<hr key={index} />
					) : (
						item && (
							<button
								type="button"
								key={index}
								role={item.checked === undefined ? "menuitem" : "menuitemcheckbox"}
								aria-checked={item.checked}
								aria-disabled={item.disabled ? true : undefined}
								className={names("item", item.risky && "risky")}
								onClick={() => {
									if (!item.disabled) {
										close();
										item.onPick();
									}
								}}
							>
								{(item.checked ? <Check size={16} /> : item.icon) ?? (marked && <i style={{ width: 16 }} />)}
								<span className="cut">{item.detail ? <><bdi>{item.label}</bdi><small><bdi>{item.detail}</bdi></small></> : item.label}</span>
								{item.keys && <span className="keys end">{item.keys}</span>}
							</button>
						)
					),
				)}
			</div>
		</Float>
	);
}

/** An icon that opens a menu. `items` as a function: asked when it opens. */
export function MenuButton(p: { icon: Child; label: string; items: MenuItems | (() => MenuItems); keys?: string; dot?: boolean }) {
	const [open, setOpen] = useState(false);
	const button = useRef<HTMLButtonElement | null>(null);
	return (
		<>
			<IconButton {...p} open={open} hold={button} onPress={() => setOpen(!open)} />
			{open && button.current && (
				<Menu items={typeof p.items === "function" ? p.items() : p.items} at={button.current} end label={p.label} onClose={() => setOpen(false)} />
			)}
		</>
	);
}

/** Where the browser's own menu has more to give: a link, a picture, what is marked. */
export const isTheirs = ({ target }: Happening<MouseEvent>): boolean => {
	const selection = getSelection();
	return Boolean((target as Element).closest("a, img") || (selection && !selection.isCollapsed && selection.containsNode(target as Node, true)));
};

/** The menu of the right mouse button and the menu key: `open` goes to onContextMenu, `menu` anywhere beside it. */
export function useMenu(items: () => MenuItems, label: string): { open: (event: Happening<MouseEvent>) => void; menu: Child } {
	const [at, setAt] = useState<Place | null>(null);
	const open = (event: Happening<MouseEvent>) => {
		event.preventDefault();
		// The menu key has no point: under what has the keyboard.
		setAt(event.clientX || event.clientY ? { x: event.clientX, y: event.clientY } : event.target);
	};
	return { open, menu: at && <Menu items={items()} at={at} label={label} onClose={() => setAt(null)} /> };
}
