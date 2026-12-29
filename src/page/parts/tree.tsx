import { type Child, flushSync, type Happening, memo, names, useEffect, useLayoutEffect, useRef, useState } from "../view";
import { giveKeys, held, typing } from "./keys";

/** A row of a tree, which is a flat list here: `at` of `of` in its own level. */
export interface Twig {
	id: string; name: string;
	/** All of it in words, for a screen reader. */
	words: string;
	level: number; at: number; of: number;
	/** Undefined: there is nothing under it. */
	open?: boolean;
	/** Quieter than the others. */
	dim?: boolean;
}
/** As high as a row is, in look.css, too. */
const LINE = 30;
/** Rows are drawn this far beyond what shows, and in steps of as many. */
const BEYOND = 10;

const usual = (level: number) => 10 + Math.max(0, level - 2) * 20;

interface ItemProps { row: Twig; index: number; on: boolean; stop: boolean; inset: (level: number) => number; list: boolean; draw: (row: never) => Child }
const Item = memo(({ row, index, on, stop, inset, list, draw }: ItemProps) => (
	<div
		role={list ? "option" : "treeitem"} aria-label={row.words} aria-level={list ? undefined : row.level} aria-setsize={row.of} aria-posinset={row.at} aria-expanded={row.open}
		aria-current={on && !list ? "true" : undefined} aria-selected={list ? on : undefined}
		className={names("row", on && "on", row.level > 2 && "sub", row.dim && "dim")} data-row={index} tabIndex={stop ? 0 : -1} style={{ top: index * LINE, "--in": `${inset(row.level)}px` }}
	>
		{draw(row as never)}
	</div>
));

export interface TreeProps<T extends Twig> {
	rows: readonly T[];
	label: string;
	/** The row of what is shown now. It is brought into sight once, when it changes. */
	on: string | null;
	/** What is in a row. Stays the same function. */
	draw: (row: T) => Child;
	onPress: (row: T, byKey: boolean) => void;
	onFold: (row: T) => void;
	/** The right mouse button, or the menu key. */
	onMenu: (row: T, event: Happening<MouseEvent>) => void;
	/** F2 or Delete. */
	onKey: (row: T, key: string) => void;
	/** How far in a row of this level begins. Stays the same function. */
	inset?: (level: number) => number;
	/**
	 * With these it is a list of which several can be chosen, as in any window with files: a press chooses, two open, Ctrl adds or takes away, Shift goes on
	 * to there; the arrows choose, Space adds or takes away, Enter opens. What `on` brings into sight has the Tab key, too.
	 */
	chosen?: ReadonlySet<string>;
	onChoose?: (row: T, how: "only" | "also" | "to") => void;
}

/**
 * Rows of one height that fold, inside of an element that scrolls (`.scrolls`) with other things. Only those in sight are drawn.
 * It is one stop for the Tab key: up, down, Home, End, a page and the first letters of a name go through it, left and right fold or go to the parent.
 * The keyboard stays on its row wherever that goes, and when it is gone, on the one that took its place.
 */
export function Tree<T extends Twig>(p: TreeProps<T>) {
	const { rows } = p;
	const box = useRef<HTMLDivElement | null>(null);
	const [stop, setStop] = useState<string | null>(null);
	const [[from, to], setRange] = useState([0, 0]);
	const last = useRef(0);
	/** Whether the keyboard is in it, or in a question or menu that comes from it and gives it back. A row that is moved or taken away loses it without a word. */
	const mine = useRef(false);
	const draws = useRef(false);
	const seen = useRef<string | null>(null);
	const byLetters = useRef(typing()).current;
	draws.current = true;

	const find = (id: string | null) => (id === null ? -1 : rows.findIndex((row) => row.id === id));
	// What comes into sight in a list has the Tab key at once, before anyone gives it the keyboard.
	const own = find(p.chosen && p.on !== null && p.on !== seen.current && find(p.on) >= 0 ? p.on : stop);
	const at = own >= 0 ? own : stop === null ? Math.max(0, find(p.on)) : Math.max(0, Math.min(last.current, rows.length - 1));
	last.current = at;

	const area = () => box.current!.closest(".scrolls") as HTMLElement;
	/** Where the first row is, seen from the upper edge of what scrolls. */
	const begins = () => box.current!.getBoundingClientRect().top - area().getBoundingClientRect().top;
	const look = () => {
		if (!box.current) return;
		const top = -begins() / LINE;
		const step = (row: number) => Math.floor(row / BEYOND) * BEYOND;
		const [first, end] = [step(top) - BEYOND, step(top + area().clientHeight / LINE) + 2 * BEYOND];
		if (first !== from || end !== to) setRange([first, end]);
	};
	const looks = useRef(look);
	looks.current = look;
	const show = (index: number) => {
		const top = begins() + index * LINE;
		const under = top + LINE - area().clientHeight;
		if (top < 0) area().scrollTop += top;
		else if (under > 0) area().scrollTop += under;
	};
	const take = () => giveKeys(box.current!.querySelector<HTMLElement>(':scope > [tabindex="0"]'), { preventScroll: true });
	const goTo = (index: number) => {
		if (index < 0 || index >= rows.length) return;
		show(index);
		flushSync(() => setStop(rows[index].id));
		take();
	};

	useLayoutEffect(() => {
		draws.current = false;
		// They are in the menu, too: the Tab key goes past them.
		for (const button of box.current!.querySelectorAll<HTMLElement>(":scope > .row button:not([tabindex])")) button.tabIndex = -1;
		if (mine.current && document.activeElement === document.body) take();
		const index = find(p.on);
		if (p.on === null) seen.current = null;
		else if (index >= 0 && seen.current !== p.on) {
			seen.current = p.on;
			show(index);
			if (p.chosen) setStop(p.on);
		}
		look();
	});
	useEffect(() => {
		const moved = () => flushSync(() => looks.current());
		const box = area();
		const watch = new ResizeObserver(moved);
		watch.observe(box);
		box.addEventListener("scroll", moved, { passive: true });
		return () => {
			watch.disconnect();
			box.removeEventListener("scroll", moved);
		};
	}, []);

	/** The row that something happened in; undefined when it was in a menu of it. */
	const rowOf = (event: Happening<Event>): T | undefined => {
		const target = event.target as Element;
		const line = target.closest<HTMLElement>("[data-row]");
		return line && !target.closest(":popover-open, dialog") ? rows[Number(line.dataset.row)] : undefined;
	};
	const keys = (event: Happening<KeyboardEvent>) => {
		const row = rowOf(event);
		if (!row || held(event)) return;
		const { key } = event;
		const index = rows.indexOf(row);
		const page = Math.max(1, Math.floor(area().clientHeight / LINE) - 1);
		const self = (event.target as Element).matches("[data-row]");
		if (key === " " && self && p.onChoose) p.onChoose(row, "also");
		else if ((key === "Enter" || key === " ") && self) p.onPress(row, true);
		else if (key === "F2" || key === "Delete") p.onKey(row, key);
		else if (key === "ArrowLeft" || key === "ArrowRight") {
			if (row.open === (key === "ArrowLeft")) p.onFold(row);
			else goTo(key === "ArrowRight" ? (row.open ? index + 1 : -1) : rows.findLastIndex((each, place) => place < index && each.level < row.level));
		} else {
			const steps: Record<string, number> = { ArrowDown: index + 1, ArrowUp: index - 1, Home: 0, End: rows.length - 1, PageDown: Math.min(rows.length - 1, index + page), PageUp: Math.max(0, index - page) };
			const next = steps[key] ?? byLetters(key, index, rows.map(({ name }) => name));
			if (!(key in steps) && next < 0) return;
			goTo(next);
			if (rows[next]) p.onChoose?.(rows[next], event.shiftKey && key in steps ? "to" : "only");
		}
		event.preventDefault();
		event.stopPropagation();
	};

	const drawn = rows.map((_, index) => index).filter((index) => (index >= from && index < to) || index === at);
	return (
		<div
			role={p.chosen ? "listbox" : "tree"} aria-multiselectable={p.chosen ? true : undefined} aria-label={p.label} className="tree" ref={box} style={{ height: rows.length * LINE }} onKeyDown={keys}
			onFocus={(event) => {
				mine.current = true;
				const row = rowOf(event);
				if (row) setStop(row.id);
			}}
			onBlur={(event) => !draws.current && !(event.relatedTarget as Element | null)?.closest("dialog, [popover]") && (mine.current = false)}
			onClick={(event) => {
				const row = rowOf(event);
				if (!row || event.target.closest("button")) return;
				if (event.target.closest(".fold")) p.onFold(row);
				else if (p.onChoose) p.onChoose(row, event.shiftKey ? "to" : event.ctrlKey || event.metaKey ? "also" : "only");
				else p.onPress(row, false);
			}}
			onDoubleClick={(event) => {
				const row = rowOf(event);
				if (row && p.onChoose && !held(event) && !event.shiftKey) p.onPress(row, false);
			}}
			onContextMenu={(event) => {
				const row = rowOf(event);
				if (row) p.onMenu(row, event);
			}}
		>
			{drawn.map((index) => <Item key={rows[index].id} row={rows[index]} index={index} on={p.chosen ? p.chosen.has(rows[index].id) : rows[index].id === p.on} stop={index === at} inset={p.inset ?? usual} list={p.chosen !== undefined} draw={p.draw as ItemProps["draw"]} />)}
		</div>
	);
}
