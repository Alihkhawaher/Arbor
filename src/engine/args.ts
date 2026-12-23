/**
 * The arguments of a call as models write them: nearly always JSON, and from small models sometimes only almost. What can mean
 * one thing only is read. A text that was cut off is not: half a file must never be written.
 */

import type { Args } from "../api";

/** Its message goes to the model, after "its arguments can't be read:". */
export class BadArgs extends Error {}

export const CUT = "they end in the middle. Send the call again, and long content in several smaller calls.";
const NOT_JSON = 'they are not valid JSON. Inside a text, a quote is written \\" and a line end \\n.';
const NO_OBJECT = 'they have to be one JSON object, like {"name": "value"}.';

export function readArgs(text: string): Args {
	let rest = text.trim();
	rest = /^```(?:json)?\s*([\s\S]*?)\s*(?:```)?$/.exec(rest)?.[1] ?? rest;
	if (!rest) return {};
	let value: unknown;
	try {
		value = JSON.parse(rest);
	} catch {
		value = new Reader(rest).whole();
	}
	// The object once more within a text.
	if (typeof value === "string" && value.trimStart().startsWith("{")) return readArgs(value);
	if (value === null) return {};
	if (typeof value !== "object" || Array.isArray(value)) throw new BadArgs(NO_OBJECT);
	return value as Args;
}

type Schema = { type?: string | string[]; properties?: Record<string, Schema>; items?: Schema };

/** A list, an object, a number or a yes that came as a text becomes what the schema says that it is. */
export function fitArgs(value: unknown, schema: Schema | undefined): unknown {
	if (!schema || typeof schema !== "object") return value;
	const types = [schema.type ?? []].flat();
	if (typeof value === "string" && !types.includes("string")) {
		const start = value.trim()[0];
		const wanted =
			(start === "[" && types.includes("array")) || (start === "{" && types.includes("object")) ||
			(/^\s*(true|false)\s*$/.test(value) && types.includes("boolean")) ||
			(/^\s*-?\d+(\.\d+)?\s*$/.test(value) && (types.includes("number") || types.includes("integer")));
		if (!wanted) return value;
		try {
			return fitArgs(JSON.parse(value), schema);
		} catch {
			return value;
		}
	}
	if (Array.isArray(value)) return value.map((entry) => fitArgs(entry, schema.items));
	if (value && typeof value === "object") {
		return Object.fromEntries(Object.entries(value).map(([key, entry]) => [key, fitArgs(entry, schema.properties?.[key])]));
	}
	return value;
}

export function isObject(json: string): boolean {
	try {
		const value = JSON.parse(json);
		return value !== null && typeof value === "object" && !Array.isArray(value);
	} catch {
		return false;
	}
}

const ESCAPES: Record<string, string> = {
	n: "\n",
	t: "\t",
	r: "\r",
	b: "\b",
	f: "\f",
	'"': '"',
	"\\": "\\",
	"/": "/",
	"'": "'",
	"`": "`",
};
const WORDS: Record<string, unknown> = {
	true: true,
	True: true,
	false: false,
	False: false,
	null: null,
	None: null,
	undefined: null,
};

/** Reads JSON with line ends and lone backslashes in its texts, commas too many, and its last brackets missing. */
class Reader {
	#at = 0;
	#depth = 0;

	constructor(private readonly text: string) {}

	whole(): unknown {
		if (!'{["'.includes(this.text[0])) throw new BadArgs(NO_OBJECT);
		const value = this.#value();
		// A bracket too many is common. Anything else shows that it was read wrongly.
		if (!/^[\s\]}]*$/.test(this.text.slice(this.#at))) throw new BadArgs(NOT_JSON);
		return value;
	}

	#next(): string | undefined {
		while (/\s/.test(this.text[this.#at] ?? "x")) this.#at++;
		return this.text[this.#at];
	}

	#value(): unknown {
		if (++this.#depth > 200) throw new BadArgs(NOT_JSON);
		const next = this.#next();
		if (next === undefined) throw new BadArgs(CUT);
		const value = next === "{" ? this.#object() : next === "[" ? this.#list() : next === '"' ? this.#string() : this.#word();
		this.#depth--;
		return value;
	}

	#object(): Args {
		const entries: [string, unknown][] = [];
		let comma = false;
		this.#at++;
		for (;;) {
			const next = this.#next();
			if (next === undefined) {
				// Every value is whole, only the brackets behind them are missing.
				if (entries.length && !comma) break;
				throw new BadArgs(CUT);
			}
			if (next === "}") {
				this.#at++;
				break;
			}
			if (next === "," && entries.length) {
				comma = true;
				this.#at++;
				continue;
			}
			if (next !== '"') throw new BadArgs(NOT_JSON);
			const key = this.#string();
			const colon = this.#next();
			if (colon !== ":") throw new BadArgs(colon === undefined ? CUT : NOT_JSON);
			this.#at++;
			entries.push([key, this.#value()]);
			comma = false;
		}
		return Object.fromEntries(entries);
	}

	#list(): unknown[] {
		const list: unknown[] = [];
		this.#at++;
		for (;;) {
			const next = this.#next();
			if (next === undefined) throw new BadArgs(CUT);
			if (next === "]") {
				this.#at++;
				return list;
			}
			if (next === "}" && list.length) return list; // {"a": ["x"}
			if (next === "," && list.length) this.#at++;
			else list.push(this.#value());
		}
	}

	#word(): unknown {
		const word = /[\w.+-]*/y;
		word.lastIndex = this.#at;
		const found = word.exec(this.text)?.[0] ?? "";
		this.#at += found.length;
		if (this.#at === this.text.length) throw new BadArgs(CUT); // 12 may be the start of 120.
		if (Object.hasOwn(WORDS, found)) return WORDS[found];
		if (!/^-?\d+(\.\d+)?([eE][+-]?\d+)?$/.test(found)) throw new BadArgs(NOT_JSON);
		return Number(found);
	}

	#string(): string {
		const plain = /[^"\\]*/y;
		let out = "";
		this.#at++;
		for (;;) {
			plain.lastIndex = this.#at;
			const part = plain.exec(this.text)?.[0] ?? "";
			out += part;
			this.#at += part.length;
			const sign = this.text[this.#at++];
			if (sign === '"') return out;
			const escaped = this.text[this.#at++];
			if (sign === undefined || escaped === undefined) throw new BadArgs(CUT);
			const code = escaped === "u" ? /^[\da-fA-F]{4}/.exec(this.text.slice(this.#at, this.#at + 4))?.[0] : undefined;
			if (code) {
				out += String.fromCharCode(Number.parseInt(code, 16));
				this.#at += 4;
			} else out += ESCAPES[escaped] ?? `\\${escaped}`; // A backslash that nobody escaped: C:\Users, \d+.
		}
	}
}
