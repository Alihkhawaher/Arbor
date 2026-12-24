/** What was typed and isn't sent or saved yet. It is still there after the page was loaded again: VS Code throws one away as soon as its tab is hidden. */

import type { Message, NewSession } from "../api";
import { arbor, begun } from "./program";
import { useEffect } from "./view";

/** `own`: what was chosen for a session that isn't there yet. `asked`: the question that waited when the text was begun. */
interface Draft extends Message { own?: NewSession; asked?: number | null }

/** The messages, by session, and the forms, by what they are for. */
let all: { drafts: Map<string, Draft>; forms: Map<string, unknown> } | undefined;
let keeping: ReturnType<typeof setTimeout> | undefined;
let last = 0;
let listens = false;

function read() {
	const kept = begun.kept as { drafts?: Record<string, Draft>; forms?: Record<string, unknown> } | null;
	return (all ??= { drafts: new Map(Object.entries(kept?.drafts ?? {})), forms: new Map(Object.entries(kept?.forms ?? {})) });
}

/** So many characters are given at every key: VS Code writes all of them anew each time. */
const LIGHT = 20_000;

/** At once, as a window that is closed takes the page with it and doesn't wait. Only where a lot was typed, what follows soon goes together. */
function soon(): void {
	const heavy = [...read().drafts.values()].reduce((sum, { text }) => sum + text.length, 0) > LIGHT;
	if (!heavy || (!keeping && Date.now() - last >= 400)) keepNow();
	else keeping ??= setTimeout(keepNow, 400);
	if (listens) return;
	listens = true;
	for (const leaves of ["visibilitychange", "pagehide"]) addEventListener(leaves, () => keeping && keepNow());
}
/** The last twenty messages, the newest first, and no more than the place for them takes. */
function keepNow(): void {
	clearTimeout(keeping);
	keeping = undefined;
	last = Date.now();
	let room = 500_000;
	const { drafts, forms } = read();
	const kept = [...drafts].slice(-20).reverse().filter(([, { text }]) => (room -= text.length) > 0);
	void arbor.shell.keep({ drafts: Object.fromEntries(kept.reverse()), ...(forms.size && { forms: Object.fromEntries(forms) }) }).catch(() => {});
}

export const draftOf = (key: string): Draft => read().drafts.get(key) ?? { text: "", files: [] };
export function keepDraft(key: string, draft: Draft): void {
	const { drafts } = read();
	drafts.delete(key);
	if (draft.text || draft.files.length || Object.keys(draft.own ?? {}).length) drafts.set(key, draft);
	soon();
}

/** What such a form had when the page went. */
export const formOf = <T>(key: string): T | undefined => read().forms.get(key) as T | undefined;
/** Keeps what is typed into a form until it is closed. Nothing secret may be in it. */
export function useKept(key: string, typed: unknown): void {
	const now = JSON.stringify(typed);
	useEffect(() => {
		read().forms.set(key, typed);
		soon();
	}, [key, now]);
	useEffect(() => () => {
		read().forms.delete(key);
		soon();
	}, [key]);
}
