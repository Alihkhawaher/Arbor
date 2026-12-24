/** A whole message for the clipboard: formatted, as plain text, or as HTML. */

import { htmlOf, parse, textOf, typed } from "../../markdown";

export type Way = "formatted" | "text" | "html";
/** The words in the menu, in their order. */
export const WAYS: [Way, string][] = [["formatted", "Copy the message"], ["text", "Copy as text"], ["html", "Copy as HTML"]];

/** `own`: as the user typed it. */
export function kindsOf(way: Way, text: string, own: boolean): Record<string, string> {
	const blocks = own ? typed(text) : parse(text);
	if (way === "text") return { "text/plain": own ? text : textOf(blocks) };
	return way === "html" ? { "text/plain": htmlOf(blocks) } : { "text/html": htmlOf(blocks, true), "text/plain": text };
}
/** So it is where the address is neither https nor this computer's own. */
const CANT = "Nothing was copied: the browser doesn't let this page copy. It does over https, and at an address on this computer.";
export async function copyPlain(text: string): Promise<void> {
	if (!navigator.clipboard) throw new Error(CANT);
	await navigator.clipboard.writeText(text);
}
export async function copyAs(way: Way, text: string, own: boolean): Promise<void> {
	if (!navigator.clipboard?.write || !globalThis.ClipboardItem) throw new Error(CANT);
	await navigator.clipboard.write([new ClipboardItem(Object.fromEntries(Object.entries(kindsOf(way, text, own)).map(([type, words]) => [type, new Blob([words], { type })])))]);
}
