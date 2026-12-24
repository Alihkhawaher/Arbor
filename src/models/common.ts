/** Small things every format uses. */

import { createHash, type Hash } from "node:crypto";

/** What a server said, whatever it is. It is read only with `?.` and the three below, so nothing it says can break Arbor. */
export type Json = any;

export const str = (value: Json): string => (typeof value === "string" ? value : "");
export const num = (value: Json): number => (typeof value === "number" && Number.isFinite(value) && value > 0 ? value : 0);
export const all = (value: Json): Json[] => (Array.isArray(value) ? value : []);
export const isObject = (value: Json): boolean => typeof value === "object" && value !== null && !Array.isArray(value);

/** What stands under a server's word. `words[word]` alone would find "constructor" in every object. */
export const under = <T>(words: Record<string, T>, word: string): T | undefined =>
	(Object.hasOwn(words, word) ? words[word] : undefined);

export function parse(text: string): Json {
	try {
		return JSON.parse(text);
	} catch {
		return undefined;
	}
}

/** A body's text. Half a pair of UTF-16, which a cut text can end in, is replaced: many servers refuse the whole request for it. */
export function bodyText(body: Json): string {
	const text = JSON.stringify(body);
	if (!/\\ud[89a-f]/.test(text)) return text;
	return JSON.stringify(body, (_, value) => (typeof value === "string" ? value.toWellFormed() : value));
}

/** The arguments of a call as an object, whatever the model wrote: one bad call must not spoil every request after it. */
export function argsOf(args: string): Json {
	const value = parse(args);
	if (isObject(value)) return value;
	return args.trim() ? { invalid_json: args } : {};
}

/** The same text, when it is an object already. */
export const argsText = (args: string): string => (isObject(parse(args)) ? args : JSON.stringify(argsOf(args)));

const short = (text: string) => createHash("sha256").update(text).digest("hex");

/** A call's id as other servers take it: letters, digits, "_" and "-", 64 at most. Always the same for the same id. */
export const fitId = (id: string): string => (/^[\w-]{1,64}$/.test(id) ? id : `call_${short(id).slice(0, 16)}`);
/** Mistral's rule: nine letters and digits. */
export const nineId = (id: string): string => (/^[A-Za-z0-9]{9}$/.test(id) ? id : short(id).slice(0, 9));

/** A print of everything before an answer: signed thinking goes back only while that hasn't changed. It is kept in sessions. */
export class Print {
	private readonly hash: Hash = createHash("sha256");
	add(value: Json) {
		this.hash.update(JSON.stringify(value) ?? "");
	}
	text(): string {
		return this.hash.copy().digest("hex").slice(0, 16);
	}
}
