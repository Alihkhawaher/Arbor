/** A whole message for the clipboard: formatted, as plain text, or as HTML. */

import { type Block, parse } from "./blocks";
import { directionOf, type Inline } from "./inline";

/** As the page has it: every other address leads nowhere. */
const NET = /^https?:/i;

function words(list: Inline[]): string {
	return list.map((part) => {
		if (typeof part === "string") return part;
		if (part.type === "break") return "\n";
		if (part.type === "code") return part.text;
		if (part.type === "picture") return part.about || part.from;
		const inside = words(part.inside);
		return part.type === "link" && NET.test(part.to) && !inside.includes(part.to.replace(/^https?:\/\/|\/$/gi, "")) ? `${inside} (${part.to})` : inside;
	}).join("");
}

/** Without the marks of Markdown. Lists keep their points and numbers, tables a tab between two cells. */
export function textOf(blocks: Block[], between = "\n\n"): string {
	return blocks.map((block) => {
		switch (block.type) {
			case "paragraph": case "heading": return words(block.inside);
			case "code": return block.text;
			case "quote": return textOf(block.blocks);
			case "rule": return "";
			case "table": return [block.head, ...block.rows].map((row) => row.map((cell) => words(cell).replace(/\s+/g, " ")).join("\t")).join("\n");
			case "list": return block.items.map(({ ticked, blocks }, at) => {
				const mark = ticked !== undefined ? (ticked ? "☑ " : "☐ ") : block.start === undefined ? "• " : `${block.start + at}. `;
				return mark + textOf(blocks, "\n").replace(/\n(?=.)/g, `\n${" ".repeat(mark.length)}`);
			}).join("\n");
		}
	}).filter(Boolean).join(between);
}

const safe = (text: string): string => text.replace(/[&<>"]/g, (sign) => `&${{ "&": "amp", "<": "lt", ">": "gt", '"': "quot" }[sign]};`);
const TAGS = { strong: "strong", em: "em", gone: "s" };
const MONO = ' style="font-family: Consolas, monospace"';

/** `dressed`: with the little that Word and mail need to show code and tables as such. */
export function htmlOf(blocks: Block[], dressed = false): string {
	const mono = dressed ? MONO : "";
	const line = (list: Inline[]): string => list.map((part) => {
		if (typeof part === "string") return safe(part);
		if (part.type === "break") return "<br>";
		if (part.type === "code") return `<code${mono}>${safe(part.text)}</code>`;
		// It would be fetched from wherever it is pasted.
		if (part.type === "picture") return safe(part.about || part.from);
		if (part.type !== "link") return `<${TAGS[part.type]}>${line(part.inside)}</${TAGS[part.type]}>`;
		return NET.test(part.to) ? `<a href="${safe(part.to)}">${line(part.inside)}</a>` : line(part.inside);
	}).join("");
	return blocks.map((block): string => {
		const dir = "dir" in block && block.dir === "rtl" ? ' dir="rtl"' : "";
		switch (block.type) {
			case "paragraph": return `<p${dir}>${line(block.inside)}</p>`;
			case "heading": return `<h${block.level}${dir}>${line(block.inside)}</h${block.level}>`;
			case "code": return `<pre${mono}><code>${safe(block.text)}</code></pre>`;
			case "quote": return `<blockquote${dir}>\n${htmlOf(block.blocks, dressed)}\n</blockquote>`;
			case "rule": return "<hr>";
			case "list": {
				const tag = block.start === undefined ? "ul" : "ol";
				const from = (block.start ?? 1) === 1 ? "" : ` start="${block.start}"`;
				const items = block.items.map(({ ticked, blocks: [first, ...rest] }) => {
					const box = ticked === undefined ? "" : ticked ? "☑ " : "☐ ";
					// The first paragraph stands beside its point, not under it.
					const begins = first?.type === "paragraph" ? line(first.inside) : first ? htmlOf([first], dressed) : "";
					return `<li>${box}${[begins, rest.length && `\n${htmlOf(rest, dressed)}`].filter(Boolean).join("")}</li>`;
				});
				return `<${tag}${dir}${from}>\n${items.join("\n")}\n</${tag}>`;
			}
			case "table": {
				const row = (cells: Inline[][], tag: string) => `<tr>${cells.map((cell, at) => `<${tag}${block.align[at] ? ` style="text-align: ${block.align[at]}"` : ""}>${line(cell)}</${tag}>`).join("")}</tr>`;
				const lines = dressed ? ' border="1" cellspacing="0" cellpadding="6" style="border-collapse: collapse"' : "";
				return `<table${dir}${lines}>\n<thead>${row(block.head, "th")}</thead>\n<tbody>\n${block.rows.map((cells) => row(cells, "td")).join("\n")}\n</tbody>\n</table>`;
			}
		}
	}).join("\n");
}

/** What the user typed is no Markdown for the page: its lines alone, and what they quote. */
const typed = (text: string): Block[] =>
	text.trim().split(/\n\s*\n/).map((part): Block => {
		const [dir, lines] = [directionOf(part), part.split("\n")];
		if (lines.every((line) => /^>( |$)/.test(line))) return { type: "quote", dir, blocks: typed(lines.map((line) => line.slice(2)).join("\n")) };
		return { type: "paragraph", dir, inside: lines.flatMap((line, at): Inline[] => (at ? [{ type: "break" }, line] : [line])) };
	});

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
