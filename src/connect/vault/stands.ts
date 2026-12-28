/** Where values of the vault stand in a text, however they are written there. Nothing of a value leaves here but its place. */

import { isCommon, isRandom, type SecretKind } from "../../api";
import { isHidden } from "./entries";

export interface Kept { label: string; kind: SecretKind; fields: Record<string, string> }
export interface Stands { from: number; to: number; what: string }

const FIELDS: Record<string, string> = { otp: "key for codes", number: "card number", value: "key", user: "user name" };
const LONGEST = 120; // A longer value is known by its start.
const escaped = (text: string) => text.replace(/[\\^$.*+?()[\]{}|/]/g, "\\$&");
const WHOLE = ["(?<![\\p{L}\\p{N}_])", "(?![\\p{L}\\p{N}_])"];
/** Before a word that says little by itself: `password = `, `"key": `. */
const NAMED = /(?:pass|pwd|secret|token|key|login|credential|\bpin\b|مرور|السر)[^\n]{0,40}$/i;

/** Whether nobody writes this by chance: then it counts without a word beside it. */
function isStrong(value: string): boolean {
	const kinds = [/\d/, /\p{Ll}/u, /\p{Lu}/u, /[^\p{L}\p{N}\-_. /:]/u].filter((kind) => kind.test(value)).length;
	return (value.length >= 8 && kinds > 1 && !/^\p{Lu}\p{Ll}+$/u.test(value)) || /^\d{12,}$/.test(value) || value.length >= 20;
}

/** What to look for of a value. Of a note, a key of many lines or a whole answer in JSON, only what looks like a secret: the rest are words that stand elsewhere, too. */
function wordsOf(value: string, kind: SecretKind): string[] {
	const plain = value.trim();
	if (kind === "note" || /\n|^\{/.test(plain)) return plain.split(/[\s"',;]+/).filter(isRandom);
	return plain.length < 4 || isCommon(plain) || /^\w+:\/\/[^@?]*$/.test(plain) ? [] : [plain];
}

/** As it is, and as code, an address or a page writes it. */
function written(text: string): string[] {
	const inAddress = (free: RegExp, low: boolean) => [...Buffer.from(text)].map((byte) => {
		const [one, hex] = [String.fromCharCode(byte), byte.toString(16).padStart(2, "0")];
		return free.test(one) ? one : `%${low ? hex : hex.toUpperCase()}`;
	}).join("");
	const addresses = [/[\w.~-]/, /[\w.~!*'()-]/].flatMap((free) => [inAddress(free, false), inAddress(free, true)]);
	const inPage = text.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;").replaceAll("\"", "&quot;");
	return [...new Set([text, JSON.stringify(text).slice(1, -1), inPage, ...addresses])];
}

/** `names`: also the user names and card holders, for a text that is written to somebody. */
export function standsWith(all: Kept[]): (text: string, names: boolean) => Stands[] {
	const values: { sought: RegExp; what: string; isPlain: boolean; isName: boolean }[] = [];
	const forms: { form: string; what: string }[] = [];
	for (const { label, kind, fields } of all) for (const [field, value] of Object.entries(fields)) {
		const what = `the ${FIELDS[field] ?? field} of “${label}”`;
		if (!isHidden(kind, field)) {
			if (/^(?:user|holder)$/.test(field) && value.trim().length > 4 && !isCommon(value)) {
				values.push({ sought: new RegExp(WHOLE.join(escaped(value.trim())), "giu"), what, isPlain: false, isName: true });
			}
			continue;
		}
		for (const word of wordsOf(value, kind).map((word) => word.slice(0, LONGEST))) {
			const digits = word.replace(/[ -]/g, "");
			// A number is written in groups.
			if (/^\d{8,}$/.test(digits)) values.push({ sought: new RegExp(`(?<!\\d)${[...digits].join("[ -]?")}(?!\\d)`, "g"), what, isPlain: !isStrong(digits), isName: false });
			else if (isStrong(word)) forms.push(...written(word).map((form) => ({ form, what })));
			else values.push(...written(word).map((form) => ({ sought: new RegExp(WHOLE.join(escaped(form)), "gu"), what, isPlain: true, isName: false })));
		}
	}
	forms.sort((a, b) => b.form.length - a.form.length); // The longest first: another may be a part of it.
	return (text, names) => {
		const found: Stands[] = [];
		const add = (from: number, to: number, what: string) => {
			if (found.every((one) => one.to <= from || to <= one.from)) found.push({ from, to, what });
		};
		for (const { form, what } of forms) {
			for (let at = text.indexOf(form); at >= 0; at = text.indexOf(form, at + form.length)) add(at, at + form.length, what);
		}
		for (const { sought, what, isPlain, isName } of values) {
			if (isName && !names) continue;
			for (const { 0: { length }, index } of text.matchAll(sought)) {
				if (!isPlain || NAMED.test(text.slice(Math.max(0, index - 50), index))) add(index, index + length, what);
			}
		}
		return found.sort((a, b) => a.from - b.from);
	};
}
