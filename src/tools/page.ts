/** The text of a web page: headings, lists, links and code as in Markdown, without scripts, menus and looks. */

const DROPPED = new Set("title script style noscript svg template iframe nav footer form button select head".split(" "));
const BLOCKS = new Set("p div section article main header aside ul ol dl dt dd table tr blockquote figure figcaption details summary h1 h2 h3 h4 h5 h6 pre hr li".split(" "));
const NAMED: Record<string, string> = {
	amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", nbsp: " ", ndash: "–", mdash: "—", hellip: "…", laquo: "«", raquo: "»",
		lsquo: "‘", rsquo: "’",
	ldquo: "“", rdquo: "”", bull: "•", middot: "·", copy: "©", reg: "®", trade: "™", times: "×", deg: "°", euro: "€", pound: "£",
		rarr: "→", larr: "←",
};
const LONGEST_TAG = 20_000;

const plain = (text: string) => text.replace(/&(?:#(\d{1,7})|#x([\da-f]{1,6})|([a-z]{2,8}));/gi, (all, number, hex, name) => {
	const code = number ? Number(number) : hex ? Number.parseInt(hex, 16) : 0;
	return code ? (code <= 0x10ffff ? String.fromCodePoint(code) : all) : (NAMED[name] ?? all);
});

/** Where a tag ends: at the first ">" outside of quotes. */
function endOf(html: string, start: number): number {
	let quote = "";
	const most = Math.min(html.length, start + LONGEST_TAG);
	for (let at = start; at < most; at++) {
		const sign = html[at];
		if (quote) quote = sign === quote ? "" : quote;
		else if (sign === ">") return at;
		else if ((sign === '"' || sign === "'") && /[=\s]/.test(html[at - 1])) quote = sign;
	}
	return html.indexOf(">", start);
}

const attribute = (tag: string, name: string) => {
	const found = new RegExp(`\\s${name}\\s*=\\s*(?:"([^"]*)"|'([^']*)'|([^\\s>]+))`, "i").exec(tag);
	return found && plain(found[1] ?? found[2] ?? found[3]).trim();
};

export function pageText(html: string, address: string): string {
	const out: string[] = [];
	let link: { at: number; to: string } | null = null; // None is in another one.
	let [title, dropped, depth, code] = ["", "", 0, 0];
	const linkOf = (to: string | null) => (to && !/^(?:#|javascript:|data:)/i.test(to) && URL.canParse(to, address)
		? new URL(to, address).href : "");
	for (let at = 0; at < html.length; ) {
		const open = html.indexOf("<", at);
		const text = html.slice(at, open < 0 ? undefined : open);
		if (text && !dropped) out.push(code ? plain(text) : plain(text.replace(/\s+/g, " ")));
		if (open < 0) break;
		if (html.startsWith("<!--", open)) {
			const end = html.indexOf("-->", open + 4);
			if (end < 0) break;
			at = end + 3;
			continue;
		}
		const [, slash, raw] = /^<(\/?)([a-z][a-z\d-]*)/i.exec(html.slice(open, open + 40)) ?? [];
		if (!raw) {
			if (html[open + 1] === "!" || html[open + 1] === "?") {
				const end = html.indexOf(">", open);
				if (end < 0) break;
				at = end + 1;
			} else {
				if (!dropped) out.push("<");
				at = open + 1;
			}
			continue;
		}
		const name = raw.toLowerCase();
		const end = endOf(html, open);
		if (end < 0) break;
		const tag = html.slice(open, end);
		at = end + 1;
		if (name === "title" && !slash && !title) title = plain(html.slice(at, html.indexOf("<", at))).replace(/\s+/g, " ").trim();
		if (dropped) {
			if (name === dropped) depth += slash ? -1 : 1;
			if (!depth) dropped = "";
			continue;
		}
		if (DROPPED.has(name) && !slash) {
			// What is in these is no markup: only their own end counts.
			if (name === "script" || name === "style") {
				const close = new RegExp(`</${name}`, "gi");
				close.lastIndex = at;
				const found = close.exec(html);
				if (!found) break;
				at = found.index;
			}
			[dropped, depth] = [name, 1];
			continue;
		}
		if (name === "pre") {
			code = Math.max(0, code + (slash ? -1 : 1));
			out.push(slash ? "\n```\n\n" : "\n\n```\n");
		} else if (name === "code" && !code) out.push("`");
		else if (name === "br") out.push("\n");
		else if (name === "a" && !slash) link = { at: out.length, to: linkOf(attribute(tag, "href")) };
		else if (name === "a" && link) {
			const text = out.splice(link.at).join("").trim();
			if (text) out.push(link.to && !text.includes("\n") ? `[${text}](${link.to})` : text);
			link = null;
		} else if (name === "img") {
			const words = attribute(tag, "alt");
			if (words) out.push(`[Picture: ${words}]`);
		} else if (/^h[1-6]$/.test(name)) out.push(slash ? "\n\n" : `\n\n${"#".repeat(Number(name[1]))} `);
		else if (name === "li") out.push(slash ? "" : "\n- ");
		else if (name === "tr") out.push("\n");
		else if (name === "td" || name === "th") out.push(slash ? " | " : "");
		else if (BLOCKS.has(name) && out.at(-1) !== "\n- ") out.push("\n\n");
	}
	const parts = out.join("").split(/(\n```\n(?:[^`]|`(?!``))*\n```\n)/);
	const tidy = (part: string) =>
		part.replace(/[ \t]+/g, " ").replace(/ ?\n ?/g, "\n").replace(/\n(?:- ?\n)+/g, "\n").replace(/\n{3,}/g, "\n\n")
			.replace(/^\n+|\n+$/g, "\n");
	const text = parts.map((part, n) => (n % 2 ? part : tidy(part))).join("").trim();
	return title && !text.startsWith(`# ${title}`) ? `${title}\n\n${text}`.trim() : text;
}
