/** What stands in a line of Markdown: strong and leaning words, code, links, pictures. Everything else is its own text. */

export type Inline =
	| string
	| { type: "strong" | "em" | "gone"; inside: Inline[] }
	| { type: "code"; text: string }
	| { type: "link"; to: string; inside: Inline[] }
	| { type: "picture"; from: string; about: string }
	| { type: "break" };

/** Signs that may open or close something; what is left of them in the end is text. */
interface Run {
	run: string;
	count: number;
	opens: boolean;
	closes: boolean;
}

const SPECIAL = /[\\`*_~![<\n]|\bhttps?:\/\//g;
const WORD = /[\p{L}\p{N}]/u;
const SIGN = /[\p{P}\p{S}]/u;
// No two parts of it can take the same letters in turn: a text made for that would freeze the page.
const TO = /^\(\s*(?!\s)(?:<([^<>\n]*)>|((?:[^\s()\\]|\\.|\([^\s()]*\))*))(?:\s+(?:"[^"]*"|'[^']*'))?\s*\)/;
/** A link's text is not looked for further than this. */
const FAR = 2000;

/** Where each bracket that is closed has its end. */
function closings(text: string): Map<number, number> {
	const open: number[] = [];
	const ends = new Map<number, number>();
	for (let index = 0; index < text.length; index++) {
		const sign = text[index];
		if (sign === "\\") {
			index++;
		} else if (sign === "[") {
			open.push(index);
		} else if (sign === "]" && open.length) {
			ends.set(open.pop() as number, index);
		}
	}
	return ends;
}

/** An address in plain text goes on to the next space, without the full stop or bracket that belongs to the sentence. */
function bare(text: string, at: number): string {
	const found = /^[^\s<>"`|]+/.exec(text.slice(at, at + FAR))?.[0] ?? "";
	const count = (sign: string) => found.split(sign).length;
	/** Closed more often than opened. */
	const over: Record<string, number> = { ")": count(")") - count("("), "]": count("]") - count("[") };
	let end = found.length;
	for (; end; end--) {
		const last = found[end - 1];
		if (over[last] > 0) over[last]--;
		else if (!/[.,;:!?'*_~]/.test(last)) break;
	}
	return found.slice(0, end);
}

/** A link's name has no links of its own: a press would go to another place than the tip says. */
const unlinked = (list: Inline[]): Inline[] =>
	list.flatMap((part) => (typeof part === "string" || !("inside" in part) ? [part] : part.type === "link" ? unlinked(part.inside) : [{ ...part, inside: unlinked(part.inside) }]));

/** `open`: the text is still coming in, so what is begun counts as ended here, and is not shown as signs first. */
export function parseInline(text: string, open = false): Inline[] {
	const parts: (Inline | Run)[] = [];
	let brackets: Map<number, number> | undefined;
	let from = 0;
	let at = 0;
	const add = (part: Inline | Run, to: number) => {
		if (at > from) {
			parts.push(text.slice(from, at));
		}
		parts.push(part);
		from = to;
		at = to;
	};
	while (at < text.length) {
		SPECIAL.lastIndex = at;
		const next = SPECIAL.exec(text);
		if (!next) {
			break;
		}
		at = next.index;
		const sign = text[at];
		const rest = () => text.slice(at, at + FAR);
		if (sign === "\\") {
			const after = text[at + 1] ?? "";
			if (after === "\n") {
				add({ type: "break" }, at + 2);
			} else if (after && SIGN.test(after) && after.charCodeAt(0) < 128) {
				add(after, at + 2);
			} else {
				at++;
			}
		} else if (sign === "`") {
			const ticks = /^`+/.exec(text.slice(at))?.[0] ?? "`";
			let end = text.indexOf(ticks, at + ticks.length);
			while (end >= 0 && (text[end + ticks.length] === "`" || text[end - 1] === "`")) {
				end = text.indexOf(ticks, end + ticks.length + 1);
			}
			if (end >= 0 || open) {
				const code = text.slice(at + ticks.length, end < 0 ? undefined : end).replace(/\n/g, " ");
				add(
					code ? { type: "code", text: code.startsWith(" ") && code.endsWith(" ") && code.trim() ? code.slice(1, -1) : code } : "",
					end < 0 ? text.length : end + ticks.length,
				);
			} else {
				at += ticks.length;
			}
		} else if (sign === "*" || sign === "_" || sign === "~") {
			let end = at;
			while (text[end] === sign) {
				end++;
			}
			const before = text[at - 1] ?? " ";
			const after = text[end] ?? " ";
			const left = !/\s/.test(after) && (!SIGN.test(after) || /\s/.test(before) || SIGN.test(before));
			const right = !/\s/.test(before) && (!SIGN.test(before) || /\s/.test(after) || SIGN.test(after));
			if (sign === "~" && end - at !== 2) {
				at = end;
			} else {
				const word = sign === "_";
				// "*.ts" is meant as it stands far more often than words that begin with a full stop.
				const glob = sign === "*" && /[./]/.test(after);
				const run = { run: sign, count: end - at, opens: left && !glob && !(word && WORD.test(before)), closes: right && !(word && WORD.test(after)) };
				// At the very end of a text that goes on, nobody knows yet what it is.
				add(open && end === text.length && !run.closes ? "" : run, end);
			}
		} else if (sign === "[" || (sign === "!" && text[at + 1] === "[")) {
			const picture = sign === "!";
			const first = at + (picture ? 1 : 0);
			brackets ??= closings(text);
			const found = brackets.get(first) ?? -1;
			const end = found - first < FAR ? found : -1;
			const to = end < 0 ? null : TO.exec(text.slice(end + 1, end + 1 + FAR));
			const name = text.slice(first + 1, end);
			if (to) {
				const where = (to[1] ?? to[2] ?? "").replace(/\\(?=[^\w\s])/g, "");
				add(
					picture ? { type: "picture", from: where, about: name } : { type: "link", to: where, inside: unlinked(parseInline(name)) },
					end + 1 + to[0].length,
				);
			} else if (open && end >= 0 && text.length - end <= FAR && /^\([^)\n]*$/.test(text.slice(end + 1))) {
				add(picture ? "" : { type: "link", to: "", inside: unlinked(parseInline(name)) }, text.length);
			} else {
				at = first + 1;
			}
		} else if (sign === "<") {
			const tag = /^<(?:(https?:\/\/[^\s<>]+|[\w.+-]+@[\w.-]+\.\w+)|(br)\s*\/?)>/i.exec(rest());
			if (tag?.[1]) {
				add({ type: "link", to: tag[1].includes("://") ? tag[1] : `mailto:${tag[1]}`, inside: [tag[1]] }, at + tag[0].length);
			} else if (tag) {
				add({ type: "break" }, at + tag[0].length);
			} else {
				at++;
			}
		} else if (sign === "\n") {
			const words = text.slice(from, at);
			const hard = words.endsWith("  ");
			if (hard) {
				if (words.trim()) parts.push(words.trimEnd());
				from = at;
			}
			add(hard ? { type: "break" } : " ", at + 1);
		} else if (sign === "h") {
			const to = bare(text, at);
			add({ type: "link", to, inside: [to] }, at + to.length);
		} else {
			at++;
		}
	}
	if (from < text.length) {
		parts.push(text.slice(from));
	}
	return pair(parts, open);
}

/** A run of the letters that files' names have, with their folders, and a line's number. */
const RUN = /((?:[A-Za-z]:(?=[\\/])|~(?=[\\/]))?[\p{L}\p{N}_@.+\\/-]+)(:\d+(?:-\d+|:\d+)?)?/gu;
/** Longer than any path that is worth a link, and slow to look through. */
const TOO_LONG = 300;

/** What could be the name of a file in a plain text: "src/a.ts:12". The full stop of the sentence isn't part of it. */
export function filesIn(text: string): { at: number; name: string }[] {
	const found: { at: number; name: string }[] = [];
	for (const { index, 1: run, 2: line = "" } of text.matchAll(RUN)) {
		if (run.length > TOO_LONG) continue;
		const name = run.replace(/[^\p{L}\p{N}_]+$/u, "");
		if (/[\p{L}\p{N}_-]\.[A-Za-z]\w{0,9}$/u.test(name)) found.push({ at: index, name: name === run ? name + line : name });
	}
	return found;
}

const isRun = (part: Inline | Run): part is Run => typeof part === "object" && "run" in part;

function plain(parts: (Inline | Run)[]): Inline[] {
	const list: Inline[] = [];
	for (const part of parts) {
		const inline = isRun(part) ? part.run.repeat(part.count) : part;
		if (typeof inline === "string" && typeof list.at(-1) === "string") {
			list[list.length - 1] += inline;
		} else if (inline !== "") {
			list.push(inline);
		}
	}
	return list;
}

/** Signs in signs deeper than this stay signs: nobody means them, and a text made of them would end the page. */
const DEEP = 20;

/** Each sign that can close something goes with the nearest one before it that can open the same. */
function pair(parts: (Inline | Run)[], open: boolean): Inline[] {
	const done: (Inline | Run)[] = [];
	/** Under this there is nothing to open with, for each sign: it was looked through already. */
	const floor: Record<string, number> = {};
	const depths = new Map<Inline | Run, number>();
	/** Gives whether it could. */
	const wrap = (at: number, two: boolean): boolean => {
		let depth = 1;
		for (let index = at + 1; index < done.length; index++) {
			depth = Math.max(depth, 1 + (depths.get(done[index]) ?? 0));
		}
		if (depth > DEEP) {
			return false;
		}
		const opener = done[at] as Run;
		const inside = plain(done.splice(at + 1));
		opener.count -= two ? 2 : 1;
		if (opener.count === 0) {
			done.pop();
		}
		const made: Inline = { type: opener.run === "~" ? "gone" : two ? "strong" : "em", inside };
		depths.set(made, depth);
		done.push(made);
		return true;
	};
	for (const part of parts) {
		if (isRun(part) && part.closes) {
			const kind = `${part.run}${part.opens}${part.count % 3}`;
			let at = done.length - 1;
			while (part.count > 0 && at >= (floor[kind] ?? 0)) {
				const opener = done[at];
				if (
					isRun(opener) &&
					opener.run === part.run &&
					opener.opens &&
					!((opener.closes || part.opens) && (opener.count + part.count) % 3 === 0 && (opener.count % 3 || part.count % 3))
				) {
					const two = opener.count >= 2 && part.count >= 2;
					if (!wrap(at, two)) {
						break;
					}
					part.count -= two ? 2 : 1;
					at = done.length - 1;
				}
				at--;
			}
			if (part.count > 0) {
				floor[kind] = done.length;
			}
		}
		if (!isRun(part) || part.count > 0) {
			done.push(part);
		}
	}
	if (open) {
		for (let at = done.length - 1; at >= 0; at--) {
			const part = done[at];
			if (isRun(part) && part.opens && part.run === "*" && part.count === 2 && !wrap(at, true)) {
				break;
			}
		}
	}
	return plain(done);
}

/** What looks like a host, by a name or by numbers, anywhere in a text. It is looked for only where a word begins, and has few parts, or a long word takes seconds. */
const HOST = /(?<![\p{L}\p{N}-])(?:[\p{L}\p{N}-]+\.){1,30}(?:[xX][nN]--[a-zA-Z\d-]+|\p{L}{2,})(?::\d+)?(?:[/?#]\S*)?|(?<![\d.])\d{1,3}(?:\.\d{1,3}){3}(?::\d+)?(?![\d.])/gu;

/**
 * What stands beside a link in whose name is an address, but not the one it leads to, and beside each address with a user's name before
 * its host. The host as the net knows it, without look-alike letters.
 */
export function leadsElsewhere(name: string, to: string): string | null {
	try {
		const real = new URL(to);
		if (real.username || real.password) return real.host;
		const host = (url: string) => new URL(url).host.replace(/^www\./, "");
		const whole = [...name.matchAll(/https?:\/\//gi)].map(({ index }) => bare(name, index));
		// Letters that nobody sees are out, and what only looks like a full stop is one.
		const rest = name.replace(/https?:\/\/\S*/gi, " ").normalize("NFKC").replace(/\p{Default_Ignorable_Code_Point}/gu, "").replace(/[\u3002\ua4f8\u0701\u0702]/g, ".");
		const said = [...whole, ...(rest.match(HOST) ?? []).map((one) => `${real.protocol}//${one}`)];
		if (said.some((one) => host(one) !== host(to))) return real.host;
		return !whole.length || new URL(whole[0]).href.replace(/\/$/, "") === real.href.replace(/\/$/, "") ? null : to;
	} catch {
		return to;
	}
}

/** The words alone. */
export function wordsOf(list: Inline[], code = true): string {
	return list
		.map((part) => {
			if (typeof part === "string") {
				return part;
			}
			return "inside" in part ? wordsOf(part.inside, code) : part.type === "code" && code ? part.text : " ";
		})
		.join("");
}

const RIGHT_TO_LEFT = /[\u0590-\u08ff\ufb1d-\ufdff\ufe70-\ufefc\u{10800}-\u{10fff}\u{1e800}-\u{1efff}]/u;

/** The direction of the first strong letter. Code and addresses say nothing about the text around them. */
export function directionOf(text: string | Inline[]): "rtl" | "ltr" | undefined {
	const words = typeof text === "string" ? text : wordsOf(text, false);
	const letter = /\p{L}/u.exec(words.replace(/https?:\/\/\S+/g, " "))?.[0];
	return letter === undefined ? undefined : RIGHT_TO_LEFT.test(letter) ? "rtl" : "ltr";
}
