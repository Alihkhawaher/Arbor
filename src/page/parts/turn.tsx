import { type Child, type Happening, names, useEffect, useLayoutEffect, useRef, useState } from "../view";
import { ChevronRight, MoreHorizontal } from "../../view/icons";
import { Button } from "./button";
import { isEscOurs } from "./keys";
import { Mark, type MarkState } from "./mark";
import { isTheirs, MenuButton, type MenuItems, useMenu } from "./menu";

/** Your message, or one from elsewhere. `items`: what can be done with it, by its button and by the right mouse button. */
export function Mine({ children, items }: { children?: Child; items?: () => MenuItems }) {
	const { open, menu } = useMenu(items ?? (() => []), "This message");
	return (
		<>
			<div className="mine" onContextMenu={items && ((event) => isTheirs(event) || open(event))}>
				{items && <MenuButton icon={<MoreHorizontal size={16} />} label="This message" items={items} />}
				{children}
			</div>
			{menu}
		</>
	);
}

/** A path, cut in its folders and not in its name when there is no room. */
export function Path({ children }: { children: string }) {
	const cut = Math.max(children.lastIndexOf("/"), children.lastIndexOf("\\")) + 1;
	return (
		<span className="path" title={children}>
			<span>{children.slice(0, cut)}</span>
			<span>{children.slice(cut)}</span>
		</span>
	);
}

export interface StepProps {
	state?: MarkState;
	/** What was done, in a word: Read, Search, Edit, Run. */
	verb?: Child;
	/** To what. */
	what?: Child;
	/** All of the line, for when it is cut. */
	tip?: string;
	/** At the end of the line: how long, how many, how much changed. */
	end?: Child;
	/** Under the line. With `onOpen` it opens and closes. */
	children?: Child;
	open?: boolean;
	onOpen?: (open: boolean) => void;
	/** The trunk begins or ends here. */
	first?: boolean;
	last?: boolean;
}

/** A step of a turn: one mark on the trunk, one line of text, and under it what there is to see. Text has no mark. */
export function Step(p: StepProps) {
	const open = p.open ?? true;
	const folds = Boolean(p.onOpen);
	const line = (
		<>
			<span className="verb">{p.verb}</span>
			{p.what && <span className="cut">{p.what}</span>}
			{folds && <ChevronRight size={14} className="fold" />}
			{p.end && <span className="number end">{p.end}</span>}
		</>
	);
	return (
		<div className={names("step", p.first && "first", p.last && "last")}>
			{p.state && <Mark state={p.state} />}
			{p.verb &&
				(folds ? (
					<button type="button" className="step-line" data-tip={p.tip} aria-expanded={open} onClick={() => p.onOpen?.(!open)}>
						{line}
					</button>
				) : (
					<div className="step-line">{line}</div>
				))}
			{p.children && open && (p.verb ? <div className="step-inside">{p.children}</div> : p.children)}
		</div>
	);
}

/** Keys count only from here on: what was being typed when the question came must not answer it. */
const DEAF = 500;

/** Brings a card to where it can be read. False: it was there already. One that is higher than the view shows its end, with the buttons. */
function bring(card: HTMLElement): boolean {
	const view = (card.closest(".long-list > [tabindex]") ?? document.documentElement).getBoundingClientRect();
	const from = Math.max(0, view.top);
	const to = Math.min(innerHeight, view.bottom);
	const { top, bottom, height } = card.getBoundingClientRect();
	const high = height > to - from;
	if (bottom <= to + 1 && bottom > from && (high || top >= from - 1)) return false;
	card.scrollIntoView({ block: high ? "end" : "center" });
	return true;
}

/**
 * For a card whose yes counts only when all of it was open. `seen()`: whether it is; if not, it is open now, and what is pressed
 * in the next half second doesn't count. `long` is for every `Long` of the card: they open together. `what` is another object when
 * something else is asked.
 */
export function useSeen(what: unknown) {
	const [all, setAll] = useState(false);
	const card = useRef<HTMLDivElement | null>(null);
	const { current: state } = useRef({ folded: new Set<Element>(), since: -DEAF, brings: false });
	useLayoutEffect(() => setAll(false), [what]);
	useLayoutEffect(() => {
		if (all && state.brings && card.current) bring(card.current);
		state.brings = false;
	}, [all]);
	const seen = (): boolean => {
		if (performance.now() - state.since <= DEAF) return false;
		if (!state.folded.size) return true;
		state.since = performance.now();
		state.brings = true;
		setAll(true);
		return false;
	};
	return { card, seen, long: { all, onAll: () => setAll(true), onFolded: (at: Element, folded: boolean) => void (folded ? state.folded.add(at) : state.folded.delete(at)) } };
}

/**
 * Something waits for you, answered where it stands. `keys` are called for Enter, Ctrl+Enter and Esc on the page; while another
 * card has them, or none, there are none here. `what` is another object when something else is asked.
 */
export function Ask(p: { title: string; about?: Child; what?: unknown; seen?: ReturnType<typeof useSeen>; keys?: (key: "yes" | "always" | "no") => void; /** Called in place of a yes when Enter alone is pressed on a button that allows. */ notByEnter?: () => void; children?: Child }) {
	const keys = useRef(p.keys);
	keys.current = p.keys;
	const seen = useRef(p.seen);
	seen.current = p.seen;
	const own = useRef<HTMLDivElement | null>(null);
	const card = p.seen?.card ?? own;
	// Not at each drawing: the half second begins when the keys become this card's, and must end while something else goes on on the page.
	useEffect(() => {
		if (!keys.current) return;
		let since = performance.now();
		const listen = (event: KeyboardEvent) => {
			if (event.isComposing) return;
			const key = event.key === "Escape" ? "no" : event.key !== "Enter" || event.shiftKey || event.altKey ? "" : event.ctrlKey || event.metaKey ? "always" : "yes";
			const at = event.target as HTMLElement;
			// A field with text in it, or a button that has the keyboard, takes Enter for itself.
			const busy = at.matches?.("button, a, [role=menu] *, [role=listbox], input") || Boolean((at as HTMLTextAreaElement).value);
			const floats = document.querySelector("dialog[open], :popover-open:not(.tip)");
			if (!keys.current || !key || event.defaultPrevented || event.repeat || floats || (key === "no" ? !isEscOurs(event) : busy)) {
				return;
			}
			event.preventDefault();
			if (performance.now() - since <= DEAF) return;
			// Nothing is allowed that is folded or out of sight: the first press only shows it.
			if (key !== "no" && (seen.current?.seen() === false || (card.current && bring(card.current)))) since = performance.now();
			else keys.current(key);
		};
		// Before the message box, which would send.
		addEventListener("keydown", listen, true);
		return () => removeEventListener("keydown", listen, true);
	}, [Boolean(p.keys), p.what]);
	return (
		<div ref={card} className="ask" role="group" aria-label={p.title} onKeyDown={(event) => {
			onlyBare(event);
			const { key, ctrlKey, metaKey } = event.nativeEvent;
			// Any button that says yes, for once or for good; not "Reject", nor what only opens more lines. Space presses them as ever: nobody
			// sends a message with it, so it is no habit, and it is the key for a button.
			if (!p.notByEnter || key !== "Enter" || ctrlKey || metaKey || !(event.target as HTMLElement).matches(".buttons > .button:not(.plain)")) return;
			event.preventDefault();
			p.notByEnter();
		}}>
			<h3>
				{p.title}
				{p.about && <span className="cut">{p.about}</span>}
			</h3>
			{p.children}
		</div>
	);
}

/** A button that has the keyboard is pressed by Enter alone, and once: not by Shift+Enter, nor again and again while it is held. */
const onlyBare = (event: Happening<KeyboardEvent>) => {
	const { key, repeat, shiftKey, altKey } = event.nativeEvent;
	if (key === "Enter" && (repeat || shiftKey || altKey) && (event.target as HTMLElement).matches("button")) event.preventDefault();
};

/** Its first lines, how many more there are, and a button for them: what is asked for is never cut without a word. */
export function Long({ all, onAll, onFolded, children }: ReturnType<typeof useSeen>["long"] & { children?: Child }) {
	const box = useRef<HTMLDivElement | null>(null);
	const [more, setMore] = useState(0);
	useLayoutEffect(() => {
		const at = box.current;
		const inside = at?.firstElementChild as HTMLElement | undefined;
		if (!at || !inside) return;
		const measure = () => {
			const line = Number.parseFloat(getComputedStyle(inside.firstElementChild ?? inside).lineHeight) || 20;
			const lines = Math.max(0, Math.ceil((inside.offsetHeight - at.clientHeight - 1) / line));
			setMore(lines);
			onFolded(at, lines > 0);
		};
		measure();
		const observer = new ResizeObserver(measure);
		observer.observe(inside);
		return () => (observer.disconnect(), onFolded(at, false));
	});
	return (
		<>
			<div ref={box} className={names("long", all && "all")}><div>{children}</div></div>
			{more > 0 && <div className="more-lines"><Button onPress={onAll}>{more === 1 ? "1 more line" : `${more.toLocaleString("en")} more lines`}</Button></div>}
		</>
	);
}

/** Answers to choose from, one under the other. */
export const Answers = (p: { answers: string[]; disabled?: boolean; onPick: (answer: string) => void }) => (
	<div className="answers">
		{p.answers.map((answer) => (
			<Button key={answer} disabled={p.disabled} onPress={() => p.onPick(answer)}>
				<bdi>{answer}</bdi>
			</Button>
		))}
	</div>
);
