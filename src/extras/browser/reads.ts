/**
 * Whether a script only looks at a page. It is read, not run: called may be only what the browser and the language have for reading,
 * and functions of the script itself; set may be only what the script made. All else counts as doing something, also where it is
 * merely unclear, as then the user is asked. A page that gives its own code the names of these functions isn't seen through.
 */

const list = (text: string) => new Set(text.split(/\s+/));

/** Of the page and its elements, of texts, lists, numbers, times. */
const METHODS = list(`querySelector querySelectorAll getElementById getElementsByClassName getElementsByTagName getElementsByName closest matches contains
	getAttribute getAttributeNames hasAttribute hasAttributes hasChildNodes getBoundingClientRect getClientRects getComputedStyle getPropertyValue checkVisibility
	elementFromPoint elementsFromPoint item namedItem getItem createTreeWalker nextNode getEntries getEntriesByType getEntriesByName now matchMedia getSelection
	getAnimations assignedNodes assignedElements getRootNode scrollIntoView scrollTo scrollBy map forEach filter find findLast findIndex findLastIndex some every
	reduce reduceRight flatMap flat slice concat join includes indexOf lastIndexOf at keys values entries has toSorted toReversed from of isArray fromEntries hasOwn
	getOwnPropertyNames test exec match matchAll replaceAll split trim trimStart trimEnd toLowerCase toUpperCase toLocaleLowerCase toLocaleUpperCase padStart
	padEnd startsWith endsWith charAt charCodeAt codePointAt substring substr repeat normalize localeCompare toString toFixed toPrecision toISOString toLocaleString
	toLocaleDateString toLocaleTimeString getTime getFullYear getMonth getDate getDay getHours getMinutes getSeconds stringify parse abs ceil floor round max min pow
	sqrt trunc sign hypot log error warn info table isInteger isFinite isNaN`);
/** They change a list: one that the script made. */
const CHANGE = list("push unshift pop shift splice add set delete clear sort reverse fill");
/** A text is their holder. Something else's `replace` changes the page, or leaves it. */
const TEXTS = list("href src innerText textContent value title text innerHTML outerHTML className id name pathname search hash join trim toString toLowerCase toUpperCase String slice");
const HOLDS = list("searchParams headers");
/** What may be asked of an address. Alone it could be sent elsewhere under another name. */
const ADDRESS = list("href pathname search hash host hostname origin port protocol");
const FUNCTIONS = list(`parseInt parseFloat isNaN isFinite Number String Boolean Array BigInt Date encodeURIComponent decodeURIComponent encodeURI decodeURI
	getComputedStyle matchMedia getSelection scrollTo scrollBy`);
const MAKES = list("Set Map WeakSet WeakMap Date URL URLSearchParams RegExp Array Error");
/** Which of their arguments is a function: one of the page's given there would be called. */
const GIVEN: Record<string, number> = {
	map: 0, forEach: 0, filter: 0, find: 0, findLast: 0, findIndex: 0, findLastIndex: 0, some: 0, every: 0, reduce: 0, reduceRight: 0, flatMap: 0, sort: 0, toSorted: 0,
	from: 1, replace: 1, replaceAll: 1, stringify: 1, parse: 1, createTreeWalker: 2,
};
const HARMLESS = list("Boolean String Number null undefined true false");
const DECLARES = list("const let var");
/** After them comes a value, so that "/" begins a pattern there. */
const BEFORE = list("return typeof case in instanceof void else do throw");
const HEADS = list("if for while switch catch");
const WORDS = new Set([...BEFORE, ...HEADS, ...DECLARES, "await", "of", "function", "async", "new"]);
/** Ways around all this; and what the language calls by itself. */
const NEVER = list("eval Function constructor prototype __proto__ Reflect Proxy Symbol call apply bind import export class super with yield debugger arguments callee");
const HOOKS = list("toString valueOf toJSON then location");
const SETS = list("= += -= *= /= %= **= <<= >>= >>>= &= |= ^= &&= ||= ??=");
const SIGNS = [">>>=", "===", "!==", "**=", "<<=", ">>=", ">>>", "&&=", "||=", "??=", "...", "=>", "==", "!=", "<=", ">=", "+=", "-=", "*=", "/=", "%=", "&=", "|=", "^=", "++", "--", "?.", "&&", "||", "??", "**", "<<", ">>"];
const CLOSES: Record<string, string> = { ")": "(", "]": "[", "}": "{" };

/** `pair`: of a bracket, where the other one is. `around`: the bracket that it stands in, or -1. */
interface Token { is: "name" | "text" | "template" | "number" | "pattern" | "sign"; v: string; pair: number; around: number }
/** What a name stands for between two places. `given`: anything, so it is neither set nor called. */
interface Named { from: number; to: number; kind: "value" | "function" | "made" | "given" }

class Unclear extends Error {}
const unclear = (): never => {
	throw new Unclear();
};

/** Takes a script apart. The `${}` of a template stand there as `+ ( )`. */
function tokens(script: string): Token[] {
	const found: Token[] = [], open: number[] = [], templates: number[] = [];
	let at = 0;
	const add = (is: Token["is"], v: string) => {
		const from = is === "sign" && CLOSES[v] ? (open.pop() ?? unclear()) : -1;
		if (from >= 0) {
			if (found[from].v !== CLOSES[v]) unclear();
			found[from].pair = found.length;
		}
		found.push({ is, v, pair: from, around: open.at(-1) ?? -1 });
		if (is === "sign" && "([{".includes(v)) open.push(found.length - 1);
	};
	const take = (is: Token["is"], pattern: RegExp): boolean => {
		pattern.lastIndex = at;
		const text = pattern.exec(script)?.[0];
		if (!text) return false;
		add(is, is === "text" ? text.slice(1, -1) : text);
		at += text.length;
		return true;
	};
	const template = () => {
		for (; script[at] !== "`"; at++) {
			if (at >= script.length) unclear();
			if (script[at] === "\\") at++;
			else if (script.startsWith("${", at)) {
				at += 2;
				add("sign", "+");
				add("sign", "(");
				templates.push(open.length);
				return;
			}
		}
		at++;
	};
	/** A pattern or a division? Where that isn't plain, a quote in it could hide the rest. */
	const divides = (): boolean => {
		const last = found.at(-1);
		if (!last) return false;
		if (last.is === "name" && !isSign(found.at(-2), ".", "?.")) return BEFORE.has(last.v) ? false : WORDS.has(last.v) ? unclear() : true;
		if (last.is !== "sign" || last.v === "]") return true;
		if (last.v === ")") return HEADS.has(found[last.pair - 1]?.v) ? unclear() : true;
		return ["}", "++", "--"].includes(last.v) ? unclear() : false;
	};
	if (script.length > 20_000 || /<!--|-->/.test(script)) unclear();
	const space = /(?:\s|\/\/.*|\/\*[^]*?\*\/)+/y;
	for (;;) {
		space.lastIndex = at;
		at += space.exec(script)?.[0].length ?? 0;
		if (at >= script.length) break;
		if (take("name", /[\p{ID_Start}$_][\p{ID_Continue}$]*/uy) || take("text", /"(?:[^"\\\n]|\\[^])*"|'(?:[^'\\\n]|\\[^])*'/y)) continue;
		if (take("number", /0[xob][\da-f_]+n?|(?:\d[\d_]*(?:\.[\d_]*)?|\.\d+)(?:e[-+]?\d+)?n?/iy)) continue;
		if (script[at] === "`") {
			at++;
			add("template", "");
			template();
		} else if (script[at] === "}" && templates.at(-1) === open.length) {
			at++;
			templates.pop();
			add("sign", ")");
			template();
		} else if (script[at] === "/" && !divides()) {
			if (!take("pattern", /\/(?:[^/\\[\n]|\\.|\[(?:[^\]\\\n]|\\.)*\])+\/[a-z]*/y)) unclear();
		} else {
			const sign = SIGNS.find((sign) => script.startsWith(sign, at)) ?? script[at];
			if (!/^[-+*/%=<>!&|^~?:.,;()[\]{}]+$/.test(sign)) unclear();
			add("sign", sign);
			at += sign.length;
		}
	}
	return open.length ? unclear() : found;
}

const isSign = (token: Token | undefined, ...signs: string[]) => token?.is === "sign" && signs.includes(token.v);

export function onlyReads(script: string): boolean {
	try {
		const all = tokens(script);
		check(all, learn(all));
		return true;
	} catch (error) {
		if (error instanceof Unclear) return false;
		throw error;
	}
}

/** Where a value ends: at a comma, a semicolon or the bracket around it. */
function ends(all: Token[], at: number): number {
	while (at < all.length && !isSign(all[at], ",", ";", ")", "]", "}")) at = isSign(all[at], "(", "[", "{") ? all[at].pair + 1 : at + 1;
	return at;
}

/** What follows a value that stands alone. */
const isOver = (all: Token[], at: number) => at >= all.length || all[at].is === "name" || isSign(all[at], ",", ";", ")", "]", "}");

/** A function written here: where its body begins, and what comes after it. */
function functionAt(all: Token[], at: number): { body: number; end: number } | null {
	if (all[at]?.is === "name" && all[at].v === "async") at++;
	if (all[at]?.is === "name" && all[at].v === "function") {
		const params = all[at + 1]?.is === "name" ? at + 2 : at + 1;
		if (!isSign(all[params], "(")) return unclear();
		const body = all[params].pair + 1;
		return { body, end: all[body].pair + 1 };
	}
	const arrow = isSign(all[at], "(") ? all[at].pair + 1 : all[at]?.is === "name" ? at + 1 : -1;
	if (!isSign(all[arrow], "=>")) return null;
	return { body: arrow + 1, end: isSign(all[arrow + 1], "{") ? all[arrow + 1].pair + 1 : ends(all, arrow + 1) };
}

interface Own { named: (name: string, at: number) => Named["kind"] | null; sites: Set<number> }

/** What the script gives a name to, and where that name holds. `sites`: the places where this is done. */
function learn(all: Token[]): Own {
	const names = new Map<string, Named[]>(), sites = new Set<number>(), bodies: [number, number][] = [];
	const name = (at: number, from: number, to: number, kind: Named["kind"]) => {
		if (all[at].v === "location") unclear();
		sites.add(at);
		names.set(all[at].v, [...(names.get(all[at].v) ?? []), { from, to, kind }]);
	};
	/** All names in the brackets of a pattern or of a function's parameters. */
	const pattern = (open: number, from: number, to: number, kind: Named["kind"]) => {
		sites.add(all[open].pair);
		for (let at = open + 1; at < all[open].pair; at++) {
			if (all[at].is !== "name" || !isSign(all[at + 1], ",", "}", "]", ")", "=")) continue;
			name(at, from, to, kind);
			if (isSign(all[at + 1], "=")) at = ends(all, at + 2) - 1;
		}
	};
	const isWord = (at: number, ...words: string[]) => all[at]?.is === "name" && words.includes(all[at].v) && !isSign(all[at - 1], ".", "?.") && !isSign(all[at + 1], ":");
	all.forEach((token, at) => {
		if (isWord(at, "function")) {
			const { body, end } = functionAt(all, at) ?? unclear();
			bodies.push([body, end]);
			pattern(isSign(all[at + 1], "(") ? at + 1 : at + 2, at, end, "given");
		} else if (isSign(token, "=>")) {
			const end = isSign(all[at + 1], "{") ? all[at + 1].pair + 1 : ends(all, at + 1);
			bodies.push([at, end]);
			if (isSign(all[at - 1], ")")) pattern(all[at - 1].pair, all[at - 1].pair, end, "given");
			else name(at - 1, at - 1, end, "given");
		} else if (isWord(at, "catch") && isSign(all[at + 1], "(")) pattern(at + 1, at, ends(all, at + 1), "given");
	});
	const inside = (at: number) => bodies.some(([from, to]) => from < at && at < to);
	all.forEach((token, at) => {
		const from = token.around;
		const to = from < 0 ? all.length : isWord(from - 1, "for") ? ends(all, all[from].pair + 1) : all[from].pair;
		// Outside of a function these two belong to the page.
		if (isWord(at, "function") && all[at + 1]?.is === "name" && (at === 0 || all[at - 1].is === "name" || isSign(all[at - 1], ";", "{", "}", ")"))) {
			if (!inside(at)) unclear();
			name(at + 1, from, to, "function");
		}
		if (!isWord(at, "const", "let", "var")) return;
		if (token.v === "var" && !inside(at)) unclear();
		for (let next = at + 1; ; next++) {
			if (isSign(all[next], "{", "[")) {
				pattern(next, from, to, "value");
				next = all[next].pair;
			} else if (all[next]?.is !== "name") unclear();
			else name(next, from, to, token.v === "const" && isSign(all[next + 1], "=") ? kindOf(next + 2) : "value");
			next = ends(all, next + 1);
			if (!isSign(all[next], ",")) return;
		}
	});

	function kindOf(at: number): Named["kind"] {
		const made = functionAt(all, at);
		if (made) return isOver(all, made.end) ? "function" : "value";
		const open = isWord(at, "new") && MAKES.has(all[at + 1]?.v) ? at + 2 : at;
		return isSign(all[open], open === at ? "{" : "(", open === at ? "[" : "(") && isOver(all, all[open].pair + 1) ? "made" : "value";
	}

	return {
		sites,
		named: (name, at) => {
			const here = (names.get(name) ?? []).filter(({ from, to }) => from <= at && at <= to).sort((a, b) => a.to - a.from - (b.to - b.from));
			if (!here.length) return null;
			return here[1] && here[1].to - here[1].from === here[0].to - here[0].from ? "given" : here[0].kind;
		},
	};
}

function check(all: Token[], { named, sites }: Own): void {
	const isMember = (at: number) => isSign(all[at - 1], ".", "?.");
	const isMade = (at: number) => all[at]?.is === "name" && !isMember(at) && named(all[at].v, at) === "made";
	/** May the script set what ends here? */
	const settable = (end: number): boolean => {
		const last = all[end];
		if (sites.has(end)) return true;
		if (last?.is === "name") return isMember(end) ? isMade(end - 2) : named(last.v, end) === "value";
		return isSign(last, "]") && isMade(last.pair - 1);
	};
	for (let at = 0; at < all.length; at++) {
		const { is, v } = all[at];
		const last = all[at - 1], next = all[at + 1];
		if (is === "text" && HOOKS.has(v)) unclear();
		if (is === "template" && last && (last.is === "name" ? !BEFORE.has(last.v) && !["await", "of"].includes(last.v) : last.is !== "sign" || isSign(last, ")", "]", "}"))) unclear();
		if (is === "name") {
			if (v === "location") {
				if (!isSign(next, ".", "?.") || !ADDRESS.has(all[at + 2]?.v)) unclear();
			} else if (NEVER.has(v) || (HOOKS.has(v) && !(v === "toString" && isMember(at) && isSign(next, "(")))) unclear();
			if (isMember(at)) continue;
			if (v === "delete") unclear();
			if (v === "for" && !(isSign(next, "(") && (DECLARES.has(all[at + 2]?.v) || isSign(all[at + 2], ";")))) unclear();
			if (v !== "new") continue;
			// Only to wait for a while.
			const waits = /^new Promise \( (?:\( (\w+) \)|(\w+)) => (?:setTimeout \( (?:\1|\2) , [\d_]+ \)|requestAnimationFrame \( (?:\1|\2) \)) \)/.exec(all.slice(at, at + 15).map(({ v }) => v).join(" "));
			if (waits) at += waits[0].split(" ").length - 1;
			else if (!MAKES.has(next?.v) || named(next.v, at)) unclear();
			else at++;
		}
		if (is !== "sign") continue;
		if (SETS.has(v) && !settable(at - 1)) unclear();
		if ((v === "++" || v === "--") && !settable(at - 1) && !(next?.is === "name" && settable(at + 1) && !isSign(all[at + 2], ".", "?.", "["))) unclear();
		if (v === "[" && isSign(last, "{", ",") && isSign(all[all[at].pair + 1], ":")) unclear();
		if (v === "(") call(at);
	}

	function call(at: number): void {
		const last = all[at - 1];
		if (!last || (last.is === "sign" && !isSign(last, ")", "]", "}", "?."))) return;
		// After "if (…)", or a function that is written and called at once.
		if (isSign(last, ")") && (HEADS.has(all[last.pair - 1]?.v) || functionAt(all, last.pair + 1)?.end === at - 1)) return;
		if (last.is !== "name") unclear();
		const name = last.v;
		if (!isMember(at - 1)) {
			const kind = named(name, at);
			if (kind ? kind === "function" : WORDS.has(name) || FUNCTIONS.has(name) || MAKES.has(all[at - 1].v) && all[at - 2]?.v === "new") return;
			if (all[at - 2]?.is !== "name" || all[at - 2].v !== "function") unclear();
			return;
		}
		const holder = all[at - 3];
		const giver = isSign(holder, ")") ? all[holder.pair - 1] : holder;
		if (name === "replace") {
			if (all[at + 1]?.is !== "pattern" && !["text", "template"].includes(holder?.is) && !(giver?.is === "name" && TEXTS.has(giver.v))) unclear();
		} else if (name === "get") {
			if (!isMade(at - 3) && !(giver !== holder ? MAKES : HOLDS).has(giver?.v)) unclear();
		} else if (CHANGE.has(name)) {
			const fresh = isSign(holder, ")") ? all[holder.pair - 1]?.is === "name" : isSign(holder, "]") && isSign(all[holder.pair - 1] ?? all[holder.pair], "(", "[", ",", "=", ";", "=>", "?", ":");
			if (!fresh && !isMade(at - 3)) unclear();
		} else if (!METHODS.has(name) || (name === "now" && !["performance", "Date"].includes(all[at - 3].v))) unclear();
		if (!Object.hasOwn(GIVEN, name) || isSign(all[at + 1], ")")) return;
		let from = at + 1;
		for (let n = 0; ; n++, from = ends(all, from) + 1) {
			if (from > all[at].pair) return; // It isn't given.
			if (isSign(all[from], "...")) unclear();
			if (n === GIVEN[name]) break;
		}
		const end = ends(all, from), one = all[from];
		if (one.is === "template" || functionAt(all, from)?.end === end) return;
		if (end !== from + 1 || (one.is === "name" ? !HARMLESS.has(one.v) && named(one.v, from) !== "function" : one.is === "sign")) unclear();
	}
}
