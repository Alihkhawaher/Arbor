import {
	type Child, type Holder, flushSync, memo, names, useLayoutEffect, useRef, useState,
} from "../view";
import { ArrowDown } from "../../view/icons";
import { IconButton } from "./button";
import { Mark } from "./mark";
import { Heights } from "./places";

/** Rows are drawn this far beyond what shows, so that scrolling finds them there. */
const BEYOND = 600;
/** As near to the end as this is at the end. */
const NEAR = 4;

export interface LongListHold {
	toEnd: () => void;
	/** Brings a row to the top. */
	show: (key: string) => void;
	/** A row that is drawn. */
	row: (key: string) => HTMLElement | undefined;
}
export interface LongListProps<T> {
	items: readonly T[];
	keyOf: (item: T) => string;
	/** Stays the same function while it draws the same: a row is drawn again only when its item or this changes. */
	draw: (item: T) => Child;
	/** The usual height of a row. */
	guess?: number;
	/** Those that are always on the page, also out of sight. */
	keep?: (item: T) => boolean;
	/** Begins at the end and stays there while the reader does: for a session. */
	follow?: boolean;
	/** Changes with what comes at the end: a dot tells who reads further up. */
	news?: string;
	/** The row with a question: the way to the end says so while that row is still below. */
	asks?: string;
	/** The reader comes near the beginning: there may be more before it. */
	onStart?: () => void;
	label: string;
	role?: string;
	className?: string;
	hold?: Holder<LongListHold | null>;
}

const Drawn = memo(({ item, draw }: { item: unknown; draw: (item: never) => Child }) => <>{draw(item as never)}</>);

/** What scrolling needs to know between two drawings. */
class Scroll {
	readonly rows = new Map<string, HTMLElement>();
	readonly heights: Heights;
	/** Where the list was last put or left. */
	top = 0;
	/** The row at the upper edge, and how far into it the edge is: this stays where it is when anything else changes. */
	anchor = { key: "", into: 0 };
	/** The rows are other ones: the edge is held by the one that stayed until all that is drawn was measured. */
	held = false;
	drawn: number[] = [];
	/** The keys of those that are always drawn. */
	kept: string[] = [];
	items: readonly unknown[] | null = null;

	constructor(
		public following: boolean,
		guess: number,
	) {
		this.heights = new Heights(guess);
	}

	/** The rows to draw: those in sight and near it, and those with the keyboard, the selection or a sound that plays, which must not go. */
	wanted(box: HTMLElement | null): number[] {
		const { heights } = this;
		const height = box?.clientHeight || 800;
		const top = this.following ? Math.max(0, heights.total - height) : this.top;
		const from = heights.find(top - BEYOND);
		const to = heights.count ? heights.find(top + height + BEYOND) : -1;
		const list = Array.from({ length: to - from + 1 }, (_, index) => from + index);
		const kept = [document.activeElement, document.getSelection()?.anchorNode].map((node) =>
			node && box?.contains(node) ? [...this.rows].find(([, row]) => row.contains(node))?.[0] : undefined,
		);
		for (const [key, row] of this.rows) {
			if ([...row.querySelectorAll<HTMLMediaElement>("audio, video")].some(({ paused }) => !paused)) kept.push(key);
		}
		for (const key of new Set([...kept, ...this.kept])) {
			const index = key === undefined ? -1 : heights.index(key);
			if (index >= 0 && (index < from || index > to)) {
				list.push(index);
			}
		}
		return list.sort((a, b) => a - b);
	}

	measure(): void {
		for (const [key, row] of this.rows) {
			this.heights.setHeight(key, row.getBoundingClientRect().height);
		}
	}

	/** Puts the list where the reader is: at its end, or at the same line as before. */
	settle(box: HTMLElement): void {
		const { heights, anchor } = this;
		const index = heights.index(anchor.key);
		const top = this.following ? box.scrollHeight : index < 0 ? this.top : heights.top(index) + anchor.into;
		if (Math.abs(top - box.scrollTop) > 0.5) {
			box.scrollTop = top;
		}
		this.top = box.scrollTop;
		if (!this.held) this.remember();
	}

	remember(): void {
		this.held = false;
		const index = this.heights.find(this.top);
		this.anchor = { key: this.heights.key(index) ?? "", into: this.top - this.heights.top(index) };
	}

	/** Other rows. When the one at the edge is gone, as in another view of the same, the nearest that stays holds the place: one in sight, else the last before. */
	change(keys: string[], height: number): void {
		const { heights, anchor } = this;
		const edge = heights.index(anchor.key);
		// Nearly always it is where it was: with ten thousand rows nothing more may be asked at each piece of an answer.
		if (edge >= 0 && keys[edge] !== anchor.key && !keys.includes(anchor.key)) {
			const there = new Set(keys);
			let next = edge;
			while (next < heights.count && heights.top(next) < this.top + height && !there.has(heights.key(next) ?? "")) next++;
			const inSight = next < heights.count && heights.top(next) < this.top + height;
			if (!inSight) for (next = edge; next >= 0 && !there.has(heights.key(next) ?? ""); ) next--;
			// After one that is above comes what took the place of the rest.
			if ((this.held = next >= 0)) this.anchor = { key: heights.key(next) as string, into: inSight ? this.top - heights.top(next) : heights.top(next + 1) - heights.top(next) };
		}
		heights.setKeys(keys);
		const now = heights.index(this.anchor.key);
		if (now >= 0) this.top = Math.max(0, heights.top(now) + this.anchor.into);
	}

	/** The reader has scrolled. */
	moved(box: HTMLElement): void {
		const top = box.scrollTop;
		if (Math.abs(top - this.top) > 0.5) {
			if (box.scrollHeight - box.clientHeight - top <= NEAR) {
				this.following = true;
			} else if (top < this.top) {
				this.following = false;
			}
			this.top = top;
			this.remember();
		}
	}
}

/**
 * A list of any length: only what shows is on the page. It follows its end while the reader is there, and else keeps the
 * line the reader looks at where it is, whatever grows, shrinks or comes above it.
 */
export function LongList<T>(p: LongListProps<T>) {
	const box = useRef<HTMLDivElement | null>(null);
	const kept = useRef<Scroll | null>(null);
	kept.current ??= new Scroll(p.follow ?? false, p.guess ?? 32);
	const scroll = kept.current;
	const [, again] = useState(0);
	const [away, setAway] = useState(false);
	const [below, setBelow] = useState(false);
	/** What stood at the end when the reader was last there. */
	const known = useRef(p.news);
	if (scroll.following) known.current = p.news;
	const { heights, rows } = scroll;
	if (scroll.items !== p.items) {
		scroll.items = p.items;
		scroll.change(p.items.map(p.keyOf), box.current?.clientHeight ?? 0);
		scroll.kept = p.keep ? p.items.filter(p.keep).map(p.keyOf) : [];
	}
	scroll.drawn = scroll.wanted(box.current);

	const check = useRef(() => {});
	check.current = () => {
		const wanted = scroll.wanted(box.current);
		if (wanted.length !== scroll.drawn.length || wanted.some((index, at) => index !== scroll.drawn[at])) {
			again((count) => count + 1);
		} else if (scroll.held) scroll.remember();
		setAway(Boolean(p.follow) && !scroll.following);
		const asks = p.asks === undefined ? -1 : heights.index(p.asks);
		// Its first line in sight is enough to see it.
		setBelow(asks >= 0 && heights.top(asks) + 40 > scroll.top + (box.current?.clientHeight ?? 0));
		if (p.items.length && wanted[0] === 0) p.onStart?.();
	};
	const observer = useRef<ResizeObserver | null>(null);
	useLayoutEffect(() => {
		// Told before the page is painted: what grew is never seen in the wrong place.
		observer.current = new ResizeObserver(() => {
			scroll.measure();
			if (box.current) {
				scroll.settle(box.current);
				check.current();
			}
		});
		observer.current.observe(box.current as HTMLElement);
		for (const row of rows.values()) {
			observer.current.observe(row);
		}
		return () => observer.current?.disconnect();
	}, []);
	useLayoutEffect(() => {
		if (box.current) {
			scroll.measure();
			scroll.settle(box.current);
			check.current();
		}
	});
	const keep = (key: string) => (row: HTMLElement | null) => {
		const before = rows.get(key);
		if (row && row !== before) {
			rows.set(key, row);
			observer.current?.observe(row);
		} else if (!row && before) {
			observer.current?.unobserve(before);
			rows.delete(key);
		}
	};
	// One function for each row, or each would be taken off and put on again at every drawing.
	const keepers = useRef(new Map<string, (row: HTMLElement | null) => void>()).current;
	const keeper = (key: string) => {
		const own = keepers.get(key) ?? keep(key);
		keepers.set(key, own);
		return own;
	};
	const go = (change: () => void) => {
		change();
		if (box.current) {
			scroll.settle(box.current);
			check.current();
		}
	};
	const hold: LongListHold = {
		toEnd: () => go(() => (scroll.following = true)),
		show: (key) =>
			go(() => {
				scroll.following = false;
				scroll.anchor = { key, into: 0 };
			}),
		row: (key) => rows.get(key),
	};
	if (p.hold) {
		p.hold.current = hold;
	}

	const parts: Child[] = [];
	let end = 0;
	const gap = (to: number) => {
		if (to > end) {
			parts.push(<div key={`gap-${parts.length ? "after" : "before"}-${end}`} style={{ height: heights.top(to) - heights.top(end), flex: "none" }} />);
		}
	};
	for (const index of scroll.drawn) {
		const key = heights.key(index);
		gap(index);
		parts.push(
			<div key={key} ref={keeper(key)} className="long-row" role="listitem" aria-setsize={p.items.length} aria-posinset={index + 1}>
				<Drawn item={p.items[index]} draw={p.draw as (item: never) => Child} />
			</div>,
		);
		end = index + 1;
	}
	gap(p.items.length);

	return (
		<div className={names("long-list", p.className)}>
			<div
				ref={box}
				role={p.role ?? "list"}
				aria-label={p.label}
				tabIndex={0}
				onScroll={() => {
					if (box.current) {
						scroll.moved(box.current);
						flushSync(check.current);
					}
				}}
				onClickCapture={(event) => {
					// What is opened by hand opens downwards: its own line stays, and the end is no longer followed.
					const row = event.target.closest("[aria-expanded]") && event.target.closest(".long-row");
					const own = row && [...rows].find(([, each]) => each === row);
					if (own && scroll.following) {
						scroll.following = false;
						scroll.anchor = { key: own[0], into: scroll.top - heights.top(heights.index(own[0])) };
						requestAnimationFrame(() => {
							if (box.current && box.current.scrollHeight - box.current.clientHeight - box.current.scrollTop <= NEAR) {
								scroll.following = true;
							}
							check.current();
						});
					}
				}}
			>
				<div className="long-rows">{parts}</div>
			</div>
			{away && (
				<div className="to-end">
					<IconButton
						icon={<>{below && <><Mark state="waits" /><span>Waiting for you</span></>}<ArrowDown size={16} />{!below && known.current !== p.news && <i className="dot" />}</>}
						label={below ? "Waiting for you: to the end" : known.current !== p.news ? "To the end, something new is there" : "To the end"}
						onPress={() => {
							// The button goes, and the keyboard was on it.
							box.current?.focus({ preventScroll: true });
							hold.toEnd();
						}}
					/>
				</div>
			)}
		</div>
	);
}
