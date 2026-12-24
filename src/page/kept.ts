/** What was typed and isn't sent or saved yet. It is still there after the page was loaded again: VS Code throws one away as soon as its tab is hidden. */

import type { Message, NewSession } from "../api";
import { arbor, begun } from "./program";
import type { Piece } from "./session/pieces";
import { useEffect } from "./view";

/** `own`: what was chosen for a session that isn't there yet. `asked`: the question that waited when the text was begun. `pieces`: of the chat, with the replies to them. */
interface Draft extends Message { own?: NewSession; asked?: number | null; pieces?: Piece[] }
const sizeOf = ({ text, pieces = [] }: Draft): number => pieces.reduce((sum, { quote, says }) => sum + quote.length + says.length, text.length);

/** The messages, by session, and the forms, by what they are for. */
let all: { drafts: Map<string, Draft>; forms: Map<string, unknown> } | undefined;
let keeping: ReturnType<typeof setTimeout> | undefined;
let last = 0;
let listens = false;

interface Kept { drafts?: Record<string, Draft>; forms?: Record<string, unknown> }
/** Where the browser itself has it, from a page that loaded itself again when Arbor was back. */
const HERE = "arbor.kept";

function read() {
	if (all) return all;
	let kept = begun.kept as Kept | null;
	try {
		const here = sessionStorage.getItem(HERE);
		if (here) kept = JSON.parse(here), setTimeout(keepNow);
		sessionStorage.removeItem(HERE);
	} catch {} // A page of VS Code may have no such place, and never needs it.
	return (all = { drafts: new Map(Object.entries(kept?.drafts ?? {})), forms: new Map(Object.entries(kept?.forms ?? {})) });
}

/** So many characters are given at every key: VS Code writes all of them anew each time. */
const LIGHT = 20_000;

/** At once, as a window that is closed takes the page with it and doesn't wait. Only where a lot was typed, what follows soon goes together. */
function soon(): void {
	const heavy = [...read().drafts.values()].reduce((sum, draft) => sum + sizeOf(draft), 0) > LIGHT;
	if (!heavy || (!keeping && Date.now() - last >= 400)) keepNow();
	else keeping ??= setTimeout(keepNow, 400);
	if (listens) return;
	listens = true;
	for (const leaves of ["visibilitychange", "pagehide"]) addEventListener(leaves, () => keeping && keepNow());
}
/** So many characters of all messages together are kept. */
export const ROOM = 500_000;
/** The last twenty messages. Where there is no room for all, the long ones stay out: none takes a shorter one with it. */
function fitting(): [string, Draft][] {
	let room = ROOM;
	const last = [...read().drafts].slice(-20);
	const fit = new Set([...last].sort(([, one], [, other]) => sizeOf(one) - sizeOf(other)).filter(([, draft]) => (room -= sizeOf(draft)) >= 0));
	return last.filter((one) => fit.has(one));
}
/** False: this message is gone when the page goes. */
export const isKept = (key: string): boolean => !read().drafts.has(key) || fitting().some(([one]) => one === key);
function state(): Kept {
	const { forms } = read();
	return { drafts: Object.fromEntries(fitting()), ...(forms.size && { forms: Object.fromEntries(forms) }) };
}
/** Before the page loads itself again after a break: the program was given nothing since then. */
export function keepHere(): void {
	try {
		sessionStorage.setItem(HERE, JSON.stringify(state()));
	} catch {}
}
function keepNow(): void {
	clearTimeout(keeping);
	keeping = undefined;
	last = Date.now();
	void arbor.shell.keep(state()).catch(() => {});
}

export const draftOf = (key: string): Draft => read().drafts.get(key) ?? { text: "", files: [] };
export function keepDraft(key: string, draft: Draft): void {
	const { drafts } = read();
	drafts.delete(key);
	if (draft.text || draft.files.length || draft.pieces?.length || Object.keys(draft.own ?? {}).length) drafts.set(key, draft);
	soon();
}

/** What such a form had when the page went. */
export const formOf = <T>(key: string): T | undefined => read().forms.get(key) as T | undefined;
/** Null: nothing is to be kept any more. Nothing secret may be in it. */
export function keepForm(key: string, typed: unknown): void {
	const { forms } = read();
	if (typed === null ? forms.delete(key) : forms.set(key, typed)) soon();
}
/** Keeps what is typed into a form until it is closed; null: nothing yet. */
export function useKept(key: string, typed: unknown): void {
	useEffect(() => keepForm(key, typed), [key, JSON.stringify(typed)]);
	useEffect(() => () => keepForm(key, null), [key]);
}
