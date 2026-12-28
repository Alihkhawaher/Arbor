/** Replies to pieces of the chat: several are marked, each gets its own words, and all go out as one message, as quotations in Markdown. */

import type { Item } from "../../api";
import { Copy, Reply } from "../../view/icons";
import { Button } from "../parts/button";
import { Float, type Place } from "../parts/float";
import { held } from "../parts/keys";
import { Menu } from "../parts/menu";
import { type Child, type Happening, useEffect, useRef, useState } from "../view";

/** `file`: a picture, a video or a sound is meant, which goes with the message; `quote` is its path or its address then. */
export interface Piece { quote: string; says: string; file?: string }

/** What was marked: its lines stay as they are, empty ones around it go. */
export const trimmed = (marked: string): string => marked.replace(/\r\n?/g, "\n").replace(/[^\S\n]+$/gm, "").replace(/^\n+|\n+$/g, "");

/** The message as it is sent: each piece with its reply under it, then the rest. */
export function written(pieces: readonly Piece[], text: string): string {
	const quoted = (quote: string) => quote.split("\n").map((line) => (line ? `> ${line}` : ">")).join("\n");
	return [...pieces.flatMap(({ quote, says }) => [quoted(quote), says.trim()]), text.trim()].filter(Boolean).join("\n\n");
}

/** A text in its quotations and what stands between them. */
export function partsOf(text: string): { quote: boolean; text: string }[] {
	const parts: { quote: boolean; lines: string[] }[] = [];
	let code = false;
	for (const line of text.split("\n")) {
		if (/^\s*(```[^`]*|~~~.*)$/.test(line)) code = !code;
		const quote = !code && /^>( |$)/.test(line);
		if (parts.at(-1)?.quote !== quote) parts.push({ quote, lines: [] });
		parts.at(-1)!.lines.push(quote ? line.slice(2) : line);
	}
	return parts.map(({ quote, lines }) => ({ quote, text: trimmed(lines.join("\n")) })).filter((part) => part.text);
}

/** The way back, for a message that is changed. Where the last reply ends nobody can tell: its first paragraph is taken for it. */
export function unwritten(text: string): { pieces: Piece[]; text: string } {
	const parts = partsOf(text);
	if (!parts[0]?.quote) return { pieces: [], text };
	const pieces: Piece[] = [];
	for (const part of parts) {
		if (part.quote) pieces.push({ quote: part.text, says: "" });
		else pieces.at(-1)!.says = part.text;
	}
	const last = pieces.at(-1)!;
	const [says, ...rest] = last.says.split(/\n{2,}/);
	last.says = says;
	return { pieces, text: rest.join("\n\n") };
}

const LETTER = /[\p{L}\p{N}]/u;
const letters = (text: string): string => [...text].filter((sign) => LETTER.test(sign)).join("");
/** Markdown without what the page doesn't show of it: addresses of links, fences, numbers of a list. */
const shown = (text: string): string => letters(text.replace(/\]\([^)\s]*\)/g, "]").replace(/^\s*(```|~~~).*$/gm, "").replace(/^\s*\d+[.)]\s/gm, ""));
const wordsOf = (item: Item): string =>
	item.type === "tool" ? [item.title, item.detail, item.output, item.show?.url, ...item.files].join("\n") : item.type === "message" ? [item.text, ...item.files].join("\n") : item.type === "compacted" ? item.summary : item.text;
/** Enough of a piece to know it by, when it goes on in the next row. */
const START = 60;

/** The item that a piece was taken from: the last that has all of it, else the last that has its beginning. */
export function holderOf(items: readonly Item[], quote: string): Item | undefined {
	const all = shown(quote);
	if (!all) return;
	const texts = items.map((item) => shown(wordsOf(item)));
	const at = texts.findLastIndex((text) => text.includes(all));
	return items[at >= 0 ? at : texts.findLastIndex((text) => text.includes(all.slice(0, START)))];
}

/** Where a piece stands in what is drawn. */
export function rangeOf(row: Element, quote: string): Range | null {
	const places: [Node, number][] = [];
	let text = "";
	const walk = document.createTreeWalker(row, NodeFilter.SHOW_TEXT);
	for (let node = walk.nextNode(); node; node = walk.nextNode()) {
		let at = 0;
		for (const sign of node.nodeValue ?? "") {
			// As many places as it has parts in a string, which is what `indexOf` counts.
			if (LETTER.test(sign)) for (let part = 0; part < sign.length; part++) places.push([node, at + part]), (text += sign[part]);
			at += sign.length;
		}
	}
	const all = letters(quote);
	const wanted = text.includes(all) ? all : all.slice(0, START);
	const from = wanted ? text.indexOf(wanted) : -1;
	if (from < 0) return null;
	const range = document.createRange();
	range.setStart(...places[from]);
	const [end, at] = places[from + wanted.length - 1];
	range.setEnd(end, at + 1);
	return range;
}

let fades: ReturnType<typeof setTimeout> | undefined;
/** Shows a piece where it stands, for a moment, a little under the upper edge of what scrolls. */
export function point(row: Element, quote: string): void {
	const range = rangeOf(row, quote);
	const box = row.closest<HTMLElement>("[tabindex]");
	if (!range || !box) return;
	box.scrollTop += range.getBoundingClientRect().top - box.getBoundingClientRect().top - 60;
	if (!CSS.highlights) return;
	CSS.highlights.set("piece", new Highlight(range));
	clearTimeout(fades);
	fades = setTimeout(() => CSS.highlights.delete("piece"), 3000);
}

/** What is marked in the chat, and in nothing else. */
function marked(): { quote: string; at: { x: number; y: number } | null } | null {
	const selection = getSelection();
	if (!selection?.rangeCount || selection.isCollapsed) return null;
	const chat = (node: Node | null) => (node instanceof Element ? node : node?.parentElement)?.closest(".screen .long-rows");
	const list = chat(selection.anchorNode);
	const quote = trimmed(selection.toString());
	if (!list || list !== chat(selection.focusNode) || !quote) return null;
	const range = selection.getRangeAt(0);
	const rects = [...range.getClientRects()].filter(({ width }) => width > 0);
	// Beside the end that was moved last.
	const back = range.startContainer === selection.focusNode && range.startOffset === selection.focusOffset;
	const rect = back ? rects[0] : rects.at(-1);
	const sight = list.parentElement!.getBoundingClientRect();
	const y = rect && (back ? rect.top : rect.bottom);
	return { quote, at: rect && y !== undefined && y >= sight.top && y <= sight.bottom ? { x: back ? rect.left : rect.right, y: rect.bottom } : null };
}

/** Where the letters are others, such as Arabic ones, it is the key in the same place. */
const isR = ({ key, code }: KeyboardEvent): boolean => (/^[a-z]$/i.test(key) ? key.toLowerCase() === "r" : code === "KeyR");

/** Where one reads. Elsewhere, as in a list of rows, a letter has a meaning of its own. */
const isRead = (at: Element): boolean => (at === document.body || Boolean(at.closest(".long-list"))) && !at.closest("input, textarea");

/** "Reply" beside what is marked, in its menu and by the key R. Esc takes it away. */
export function Marking({ onReply }: { onReply: (quote: string) => void }): Child {
	const [at, setAt] = useState<{ x: number; y: number } | null>(null);
	const [menu, setMenu] = useState<{ at: Place; quote: string } | null>(null);
	const reply = (quote = marked()?.quote) => {
		if (!quote) return;
		getSelection()?.removeAllRanges();
		setAt(null);
		onReply(quote);
	};
	const latest = useRef({ at, reply });
	latest.current = { at, reply };
	useEffect(() => {
		let timer: ReturnType<typeof setTimeout> | undefined;
		let pressed = false;
		const look = () => {
			clearTimeout(timer);
			// While it is being drawn over the text nothing stands in its way.
			timer = setTimeout(() => setAt(pressed || document.querySelector("dialog[open], [role=menu]") ? null : marked()?.at ?? null), 100);
		};
		const down = (event: Event) => void (pressed = event instanceof PointerEvent && event.button === 0);
		const up = () => ((pressed = false), look());
		const scrolled = () => latest.current.at && look();
		const key = (event: KeyboardEvent) => {
			const { at, reply } = latest.current;
			// What is open over the page has the keys first.
			if ((event.target as Element).closest("dialog, [role=menu]")) return;
			if (at && event.key === "Escape") setAt(null);
			// Also where the end of what is marked is out of sight, and "Reply" with it.
			else if (isR(event) && !event.shiftKey && !held(event as unknown as Happening<KeyboardEvent>) && isRead(event.target as Element) && marked()) reply();
			else return;
			event.preventDefault();
			event.stopPropagation();
		};
		const open = (event: MouseEvent) => {
			const quote = getSelection()?.containsNode(event.target as Node, true) && marked()?.quote;
			if (!quote) return;
			event.preventDefault();
			event.stopPropagation();
			setAt(null);
			setMenu({ quote, at: event.clientX || event.clientY ? { x: event.clientX, y: event.clientY } : (event.target as Element) });
		};
		const all: [string, (event: never) => void][] = [["selectionchange", look], ["pointerdown", down], ["pointerup", up], ["pointercancel", up], ["scroll", scrolled], ["keydown", key], ["contextmenu", open]];
		for (const [type, call] of all) document.addEventListener(type, call as EventListener, true);
		return () => {
			clearTimeout(timer);
			for (const [type, call] of all) document.removeEventListener(type, call as EventListener, true);
		};
	}, []);
	return (
		<>
			{at && !menu && (
				<Float at={at} className="marking" onClose={() => setAt(null)} onMouseDown={(event: Event) => event.preventDefault()}>
					<Button kind="plain" icon={<Reply size={14} />} keys="R" onPress={() => reply()}>Reply</Button>
				</Float>
			)}
			{menu && (
				<Menu
					at={menu.at} label="What is marked" onClose={() => setMenu(null)}
					items={[
						{ label: "Reply", icon: <Reply size={16} />, keys: "R", onPick: () => reply(menu.quote) },
						// The browser's own way, which keeps the look of what is marked.
						{ label: "Copy", icon: <Copy size={16} />, onPick: () => void document.execCommand("copy") },
					]}
				/>
			)}
		</>
	);
}
