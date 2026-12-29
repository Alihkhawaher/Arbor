/**
 * The user's and the agent's own rules for what the browser leaves out, in the writing that ad blockers' lists have, as far as it says something
 * here: an address that isn't fetched, one that is let through all the same, a place on a page that is hidden. They stand in a file of their own,
 * a line each, and over each who added it. A person may edit the file: what can't be read in it does nothing, and stays.
 */

import type { BrowserRule } from "../../api";
import { date } from "../args";
import { readText, writeWhole } from "../disk";

/** `allows`: it takes other rules away. `match`: which addresses; missing: it hides `place`. `watch`: the same in the browser's own writing. */
interface Rule { allows: boolean; sites: string[]; not: string[]; match?: RegExp; watch?: string; types: string[]; notTypes: string[]; third?: boolean; first?: boolean; place?: string }

/** The kinds of requests by the lists' names, and by the browser's. */
const TYPES: Record<string, string[]> = {
	script: ["Script"], image: ["Image"], stylesheet: ["Stylesheet"], css: ["Stylesheet"], font: ["Font"], media: ["Media", "TextTrack"], xmlhttprequest: ["XHR", "Fetch", "EventSource"],
	xhr: ["XHR", "Fetch", "EventSource"], subdocument: ["Document"], frame: ["Document"], ping: ["Ping"], other: ["Other", "Manifest", "Prefetch", "SignedExchange", "CSPViolationReport"],
};
const HOW = "Write ||ads.example^ to leave an address out, @@||cdn.example^ to let one through, shop.example##.banner to hide a place";
const MOST = 2_000;

const host = (name: string) => /^(?=.*[a-z])[\p{L}\d-]+(\.[\p{L}\d-]+)*$/iu.test(name) || /^[\d.]+$/.test(name);
function sitesOf(names: string[]): Pick<Rule, "sites" | "not"> {
	const all = names.map((name) => name.trim().toLowerCase()).filter(Boolean);
	const wrong = all.find((name) => !host(name.replace(/^~/, "")));
	if (wrong) throw new Error(`"${wrong}" is no site. Write it as shop.example, without a path; all sites below it are meant, too.`);
	const named = (which: boolean) => all.filter((name) => name.startsWith("~") === which).map((name) => new URL(`http://${name.replace(/^~/, "")}`).hostname);
	return { sites: named(false), not: named(true) };
}

const NAME = String.raw`(?:[\w-]|[^\x00-\x7f]|\\.)+`;
const PART = String.raw`(?:[#.]${NAME}|\[\s*${NAME}\s*(?:[~|^$*]?=\s*(?:""|${NAME})\s*[is]?\s*)?\]|::?[a-z-]+)`;
const ONE = String.raw`(?:(?:${NAME}|\*)${PART}*|${PART}+)`;
const SELECTOR = new RegExp(String.raw`^\s*${ONE}(?:\s*[\s>+~,]\s*${ONE})*\s*$`, "iu");
/** Why this names no place on a page; "": it does. */
function wrongPlace(selector: string): string {
	if (/^\+js\(|^\^/.test(selector)) return "Own rules run no scripts and change no page's code: they can only hide a place";
	let left = selector.replace(/\\["']/g, "").replace(/"[^"]*"|'[^']*'/g, '""');
	for (let before = ""; before !== left; ) {
		before = left;
		// From the inside out: what stands in the brackets is looked at, then counts as a plain word.
		left = left.replace(/:([a-z-]+)\(([^()]*)\)/gi, (all, name, inside) => {
			const fits = /^(is|where|not|has)$/i.test(name) ? SELECTOR.test(inside.replace(/^\s*[>+~]/, "")) : /^nth-(last-)?(child|of-type)$/i.test(name) && /^\s*(odd|even|[+-]?\d*n?(\s*[+-]\s*\d+)?)\s*$/i.test(inside);
			return fits ? ":fits" : all;
		});
	}
	const more = /:([a-z-]+)\(/i.exec(left)?.[1];
	if (more) return `":${more}(…)" is more than a style can do, or has something wrong in its brackets`;
	return SELECTOR.test(left) ? "" : `"${selector}" is no CSS selector`;
}

/** What a line says; fails with the reason when it can't be read. */
export function read(line: string): Rule {
	const text = line.trim();
	if (!text || /^(!|\[|#(?![@#?$%]))/.test(text)) throw new Error(`There is no rule in it. ${HOW}.`);
	if (text.length > MOST || /[\r\n]/.test(text)) throw new Error("A rule is one line, 2,000 characters at most.");
	const hides = /^([^#]*)#(@?)([?$%]?)#(.+)$/.exec(text);
	if (hides) {
		const [, names, allows, more, place] = hides;
		if (more) throw new Error(`"#${more}#" isn't known here. ${HOW}.`);
		const wrong = wrongPlace(place.trim());
		if (wrong) throw new Error(`${wrong}. A place is hidden by shop.example##.banner.`);
		return { allows: !!allows, ...sitesOf(names.split(",")), types: [], notTypes: [], place: place.trim() };
	}
	const allows = text.startsWith("@@");
	const [, address, options = ""] = /^(.*?)(?:\$([^$]*))?$/.exec(text.slice(allows ? 2 : 0)) as RegExpExecArray;
	const rule: Rule = { allows, sites: [], not: [], types: [], notTypes: [] };
	for (const option of options.split(",").filter(Boolean)) {
		const [, no, name, value] = /^(~?)([^=]*)=?(.*)$/.exec(option.trim().toLowerCase()) as RegExpExecArray;
		if (name === "domain" || name === "from") Object.assign(rule, sitesOf(value.split("|")));
		else if (Object.hasOwn(TYPES, name)) rule[no ? "notTypes" : "types"].push(...TYPES[name]);
		else if (["third-party", "3p", "first-party", "1p"].includes(name)) rule[/^(3p|third-party)$/.test(name) === !no ? "third" : "first"] = true;
		else if (/^(document|doc|all)$/.test(name)) throw new Error("A whole page can't be left out, and to let everything in on a site is its own switch.");
		else throw new Error(`"$${option.trim()}" isn't known here. There are domain=, third-party, first-party, and the kinds ${Object.keys(TYPES).join(", ")}.`);
	}
	if (/^\/.*\/$/.test(address) && /[\\()[\]{}+?|]/.test(address)) throw new Error("A regular expression isn't read here: write the address with * for anything, and ^ for its end or a stroke.");
	if (/\s/.test(address)) throw new Error(`An address has no spaces in it. ${HOW}.`);
	const inside = address.replace(/^\|\|?|\|$/g, "").replace(/\*+/g, "*");
	if (inside.replace(/[^\p{L}\d]/gu, "").length < 3 && !rule.sites.length) throw new Error("That would be nearly every address. Name more of it, or the site with $domain=shop.example.");
	const [start, end] = [address.startsWith("||") ? "^[\\w+.-]+://(?:[^/?#]*\\.)?" : address.startsWith("|") ? "^" : "", /[^|]\|$/.test(address) ? "$" : ""];
	const body = inside.replace(/[\\.+?${}()|[\]/-]/g, "\\$&").replaceAll("*", ".*").replaceAll("^", "(?:[^\\w%.-]|$)");
	return { ...rule, match: new RegExp(start + body + end, "i"), watch: `*${inside.replace(/[\\?]/g, "\\$&").replaceAll("^", "*")}*`.replace(/\*+/g, "*") };
}

const under = (host: string, names: string[]) => names.some((name) => host === name || host.endsWith(`.${name}`));
const isOn = ({ sites, not }: Rule, host: string) => (!sites.length || under(host, sites)) && !under(host, not);
/** The name that a site was bought by, nearly always: "co.uk" and the like count as one end. */
const bought = (host: string) => (/^[\d.]+$/.test(host) ? host : (/[^.]+\.(?:(?:com?|net|org|gov|ac|edu)\.[a-z]{2}|[^.]+)$/.exec(host)?.[0] ?? host));

/** `! by the user, 2026-12-31 18:05, shop.example`: what stands over a rule. */
const OVER = /^! by the (user|agent), (\d{4}-\d\d-\d\d) (\d\d:\d\d)(?:, (\S+))?$/;

export class OwnRules {
	private all: (BrowserRule & { rule: Rule })[] = [];

	constructor(private readonly file: string) {
		this.look();
	}

	get text(): string {
		return readText(this.file) ?? "";
	}

	/** What the file has now. Another program, or a person, may have changed it. */
	look(): string[] {
		const lines = this.text.split(/\r?\n/);
		const found = new Map<string, BrowserRule & { rule: Rule }>();
		for (const [n, line] of lines.entries()) {
			const text = line.trim();
			const [, by = "user", day, time, site = ""] = OVER.exec(lines[n - 1]?.trim() ?? "") ?? [];
			let rule: Rule | undefined;
			try {
				rule = read(text);
			} catch {
				// A comment, or nothing that can be read. The Windows app has rules that say nothing here: they are shown all the same.
				if (day && text && !text.startsWith("!")) rule = { allows: false, sites: [], not: [], types: [], notTypes: [] };
			}
			if (rule && !found.has(text)) found.set(text, { id: text, text, by: by === "agent" ? "model" : "user", at: day ? new Date(`${day}T${time}`).getTime() || 0 : 0, site, rule });
		}
		this.all = [...found.values()].reverse();
		return lines;
	}

	/** The newest first. */
	list(): BrowserRule[] {
		this.look();
		return this.all.map(({ rule: _, ...one }) => one);
	}

	add(line: string, by: BrowserRule["by"], site: string): BrowserRule {
		const text = line.trim();
		read(text);
		this.isNew(text);
		return this.put(text, by, site);
	}

	isNew(text: string): void {
		this.look();
		if (this.all.some((one) => one.text === text.trim())) throw new Error(`There is such a rule already: ${text.trim()}`);
	}

	/** Writes it down, whether it can be read here or not. */
	put(text: string, by: BrowserRule["by"], site: string): BrowserRule {
		const lines = this.look();
		while (lines.length && !lines.at(-1)?.trim()) lines.pop();
		writeWhole(this.file, `${[...lines, `! by the ${by === "model" ? "agent" : "user"}, ${date(Date.now())}${site && `, ${site}`}`, text].join("\n")}\n`);
		this.look();
		return this.list()[0];
	}

	remove(text: string): void {
		const lines = this.look();
		const at = lines.findIndex((line) => line.trim() === text.trim());
		if (at < 0 || !this.all.some((one) => one.text === text.trim())) throw new Error(`There is no own rule ${text}. What the browser's own list leaves out is let through by a rule of its own: @@||cdn.example^`);
		const over = OVER.test(lines[at - 1]?.trim() ?? "") ? 1 : 0;
		lines.splice(at - over, 1 + over);
		writeWhole(this.file, lines.join("\n"));
		this.look();
	}

	get has(): boolean {
		return this.all.length > 0;
	}

	/** For the browser: which addresses it has to ask about. */
	get watch(): string[] {
		return this.all.flatMap(({ rule: { watch, allows } }) => (watch && !allows ? [watch] : []));
	}

	/** What the own rules say about a request: the rule that leaves it out, "" when one lets it through, undefined when none is about it. */
	judge(url: string, type: string, page: string): string | undefined {
		const [to = "", from = ""] = [url, page].map((one) => (URL.canParse(one) ? new URL(one).hostname : ""));
		const third = bought(to) !== bought(from);
		const hits = this.all.filter(({ rule }) => rule.match?.test(url) && isOn(rule, from) && !(rule.third && !third) && !(rule.first && third)
			&& (!rule.types.length || rule.types.includes(type)) && !rule.notTypes.includes(type));
		return hits.some(({ rule }) => rule.allows) ? "" : hits[0]?.text;
	}

	/** For `HIDE`: the places, each with the sites on which it is hidden, and those on which it isn't. */
	get places(): [place: string, sites: string[], not: string[]][] {
		const shown = this.all.filter(({ rule }) => rule.place && rule.allows).map(({ rule }) => rule);
		return this.all.filter(({ rule }) => rule.place && !rule.allows).map(({ rule: { place = "", sites, not } }) => {
			const but = shown.filter((one) => one.place === place);
			// One without a site takes it away everywhere.
			return [place, sites, [...not, ...but.flatMap((one) => (one.sites.length ? one.sites : ["*"]))]];
		});
	}
}

/** Runs in each frame, in our own world, before the page's first line, and again when the rules change. `letIn`: the sites on which nothing is hidden. */
export const HIDE = String.raw`((places, letIn) => {
	const under = (host, names) => names.some((name) => name === "*" || host === name || host.endsWith("." + name));
	const around = location.ancestorOrigins, top = around.length ? around[around.length - 1] : location.origin;
	const host = location.hostname, page = URL.canParse(top) ? new URL(top).hostname : host;
	if (globalThis.arborHides?.of !== document) globalThis.arborHides = { of: document, sheet: new CSSStyleSheet() };
	const { sheet } = globalThis.arborHides;
	sheet.replaceSync("");
	for (const [place, sites, not] of under(page, letIn) ? [] : places) {
		if ((sites.length && !under(host, sites)) || under(host, not)) continue;
		try { sheet.insertRule(place + " { display: none !important }"); } catch {}
	}
	// A page that sets styles of its own this way would take ours out.
	const put = () => document.adoptedStyleSheets.includes(sheet) || document.adoptedStyleSheets.push(sheet);
	put();
	for (const type of ["DOMContentLoaded", "load"]) addEventListener(type, put, { once: true });
})`;
