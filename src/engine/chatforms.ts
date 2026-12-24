/** The three forms of a chat's file. In each, what somebody wrote stays in its place: it is no part of the file's own. */

import type { ChatForm } from "../api";
import { type Block, htmlOf, linked, parse, safe, textOf, typed } from "../markdown";

export const oneLine = (text: string) => text.replace(/\s+/g, " ").trim();
const html = (text: string) => oneLine(text).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
/** One line of words, without a meaning in Markdown. */
const plain = (text: string) => oneLine(text).replace(/[\\`*_~[\]<>#|!&$]/g, "\\$&");

/** Backticks, one more than there are in a row in the text. */
function ticks(text: string, least: number): string {
	let most = least - 1;
	for (const [run] of text.matchAll(/`+/g)) most = Math.max(most, run.length);
	return "`".repeat(most + 1);
}

function code(text: string): string {
	const line = text.replace(/[\r\n]+/g, " ");
	const [mark, room] = [ticks(line, 1), line.includes("`") ? " " : ""];
	return mark + room + line + room + mark;
}

function block(text: string, language = ""): string {
	const mark = ticks(text, 3);
	return `${mark}${language}\n${text}\n${mark}`;
}

/** The start of a block of code, with the mark of a list that it may stand behind. */
const FENCE = /^(\s*(?:(?:[-*+]|\d+[.)])\s+)?)(`{3,}(?=[^`]*$)|~{3,})[ \t]*([\w+#.-]*)[^]*$/;
/** A heading, with the marks of quotes and lists that it stands behind. */
const HEADING = /^((?:[ \t]*(?:>|(?:[-*+]|\d{1,9}[.)])(?=[ \t])))*[ \t]*)(#{1,6})(?=[ \t]|$)/;
const LISTED = /^[ \t>]*(?:[-*+]|\d{1,9}[.)])(?:[ \t]|$)/;
/** What Markdown takes for an empty line. Other signs that look empty are words to it. */
const isEmpty = (line = "") => !/[^ \t]/.test(line);
/** In a line: an escaped sign, a whole piece of code, backticks without a partner, the start of a picture, what could begin HTML. */
const SIGNS = /\\[\\`<]|(`+)(?!`)([^]*?[^`])\1(?!`)|`+|!(?=\[)|</g;

/**
 * Blocks of code are moved to the start of the line: only there it is sure, without all rules of Markdown, where they begin and end. In the
 * rest "<" is written so that it is no HTML, but for pieces of code that end in their own line. A picture becomes a link, so that
 * opening the file loads nothing. `breaks`: each end of a line counts, as in what the user typed.
 */
export function contained(text: string, breaks = false): string {
	const out: string[] = [];
	let fence = "";
	let indent = 0;
	/** Backticks before, in the same paragraph, may have their partner here: then what looks like code is none. */
	let open = false;
	let isList = false;
	for (const line of text.replace(/\r\n?/g, "\n").trimEnd().split("\n")) {
		if (fence) {
			const bare = line.trim();
			const ends = bare.length >= fence.length && !bare.replaceAll(fence[0], "");
			out.push(ends ? fence : line.slice(Math.min(indent, line.search(/\S|$/))));
			if (ends) fence = "";
			continue;
		}
		const begins = FENCE.exec(line);
		if (begins) {
			const [, before, mark, language] = begins;
			if (before.trim()) out.push("", before.trimEnd()); // Right below a line of words a "-" would make a heading of that.
			[fence, indent, open] = [mark, before.length, false];
			out.push(mark + language);
			continue;
		}
		if (isEmpty(line)) open = false;
		// With the line before it this would be a heading as high as the file's own.
		if (/^[\s>]*(=+|-+)\s*$/.test(line) && !isEmpty(out.at(-1))) {
			out.push("");
			open = false;
		}
		let sure = !open;
		const signs = line.replace(SIGNS, (sign, mark?: string, inside?: string) => {
			if (sign === "<") return "&lt;";
			if (sign === "!") return "";
			if (sign[0] !== "`") return sign;
			if (!mark) open = true;
			// In a table that is where a cell ends, before anything else counts.
			else if (inside?.includes("|")) sure = false;
			return sign;
		});
		const safe = sure ? signs : line.replace(/!(?=\[)/g, "").replaceAll("<", "&lt;");
		if (LISTED.test(line)) isList = true;
		else if (/^\S/.test(line)) isList = false;
		// So far in, it is a heading only within a list; elsewhere it is code.
		const lower = (all: string, room: string, marks: string) => (/^( {4}| *\t)/.test(room) && !isList ? all : `${room}${`##${marks}`.slice(0, 6)}`);
		out.push(safe.replace(HEADING, lower) + (breaks && !isEmpty(line) ? "  " : ""));
	}
	if (fence) out.push(fence);
	return out.join("\n");
}

type Fact = [name: string, value: string, code?: boolean];
/** All that a form is given is raw. `words` is somebody's text, `said` to the model, and `own` as the user typed it; `note` is Arbor's own word. */
const markdown = {
	ending: "md",
	top: (title: string, facts: Fact[]) => `# ${plain(title)}\n\n${facts.map(([name, value, isCode]) => `- ${name}: ${isCode ? code(value) : value}`).join("\n")}`,
	head: (words: string) => `## ${plain(words)}`,
	words: (text: string, said: boolean, own: boolean) => (said ? `> ${contained(text, own).replaceAll("\n", "\n> ")}` : contained(text, own)),
	files: (files: string[]) => files.map((file) => `- ${code(file)}`).join("\n"),
	note: (text: string) => `*${plain(text)}*`,
	code: block,
	step: (title: string, state: string, rows: string[]) => [`<details>\n<summary>${html(title)}${state}</summary>`, ...rows, "</details>"].join("\n\n"),
	whole: (rows: string[], _title: string) => `${rows.join("\n\n")}\n`,
};
export type Form = typeof markdown;

const blocksOf = (text: string, own = false): Block[] => linked(own ? typed(text) : parse(text));
const mono = (text: string) => `<code>${safe(oneLine(text))}</code>`;
const STYLE = `:root { color-scheme: light dark; } body { max-width: 50rem; margin: 2rem auto; padding: 0 1rem; font: 1rem/1.5 system-ui, sans-serif; overflow-wrap: anywhere; }
h1, h2 { line-height: 1.25; } h2 { margin-top: 2rem; font-size: 1rem; } h3, h4, h5, h6 { font-size: 1.1rem; } summary { cursor: pointer; }
.said, blockquote, details[open] { margin: 1rem 0; padding: .1rem 1rem; border-inline-start: 3px solid #8888; } code { font-family: Consolas, Menlo, monospace; }
pre { padding: .75rem; background: #8882; overflow: auto; overflow-wrap: normal; } table { border-collapse: collapse; } th, td { padding: .25rem .5rem; border: 1px solid #8888; }`;
/** Even if a sign got through one day: nothing in the file runs, and nothing is fetched. */
const POLICY = "default-src 'none'; style-src 'unsafe-inline'; base-uri 'none'; form-action 'none'";
const page: Form = {
	ending: "html",
	top: (title, facts) => `<h1 dir="auto">${safe(oneLine(title))}</h1>\n<ul>\n${facts.map(([name, value, isCode]) => `<li>${name}: ${isCode ? mono(value) : safe(value)}</li>`).join("\n")}\n</ul>`,
	head: (words) => `<h2 dir="auto">${safe(oneLine(words))}</h2>`,
	words(text, said, own) {
		// Nobody's heading is as high as the file's own. Every "<" of theirs is written as "&lt;" by now.
		const words = htmlOf(blocksOf(text, own)).replace(/(<\/?h)([1-6])/g, (_, tag, level) => `${tag}${Math.min(6, Number(level) + 2)}`);
		return said ? `<div class="said">\n${words}\n</div>` : words;
	},
	files: (files) => `<ul>\n${files.map((file) => `<li>${mono(file)}</li>`).join("\n")}\n</ul>`,
	note: (text) => `<p dir="auto"><em>${safe(oneLine(text))}</em></p>`,
	code: (text) => `<pre><code>${safe(text)}</code></pre>`,
	step: (title, state, rows) => ["<details>", `<summary dir="auto">${safe(oneLine(title))}${state}</summary>`, ...rows, "</details>"].join("\n"),
	whole: (rows, title) => `<!DOCTYPE html>
<html><head><meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="${POLICY}">
<meta name="viewport" content="width=device-width"><title>${safe(oneLine(title))}</title>
<style>${STYLE}</style></head>
<body>\n${rows.join("\n")}\n</body></html>\n`,
};

/** Only the file's own lines begin at the edge. */
const inward = (text: string) => text.replace(/\r\n?|[\u2028\u2029]/g, "\n").replace(/^(?=.)/gm, "  ");
const text: Form = {
	ending: "txt",
	top: (title, facts) => [oneLine(title), "", ...facts.map(([name, value]) => `${name}: ${oneLine(value)}`)].join("\n"),
	head: oneLine,
	words: (words, _, own) => inward(own ? words.trimEnd() : textOf(blocksOf(words))),
	files: (files) => inward(files.map((file) => `- ${oneLine(file)}`).join("\n")),
	note: (words) => `(${oneLine(words)})`,
	code: inward,
	step: (title, state, rows) => inward([`- ${oneLine(title)}${state}`, ...rows].join("\n\n")),
	whole: (rows) => `${rows.join("\n\n")}\n`,
};

export const FORMS: Record<ChatForm, Form> = { markdown, html: page, text };
