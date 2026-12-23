/** Words as the memory compares them, and pieces of texts for lists. */

/** Marks over and under letters, the stretch between Arabic ones, and signs that only steer the direction. */
const MARKS = /[\u0300-\u036f\u0610-\u061a\u0640\u064b-\u065f\u0670\u06d6-\u06ed\u061c\u200b-\u200f\u202a-\u202e\u2060-\u2069\ufeff]/g;
const LETTERS: Record<string, string> = {
	"ى": "ي", "ی": "ي", "ې": "ي", "ة": "ه", "ہ": "ه", "ھ": "ه", "ە": "ه", "ک": "ك", "ٱ": "ا",
	...Object.fromEntries([..."٠١٢٣٤٥٦٧٨٩", ..."۰۱۲۳۴۵۶۷۸۹"].map((digit, n) => [digit, String(n % 10)])),
};
const OTHERS = new RegExp(`[${Object.keys(LETTERS).join("")}]`, "g");

/** One form for all spellings of a word: small letters, no marks ("école" is "ecole"), one alef, yeh, heh and kaf, plain digits. */
export function fold(text: string): string {
	const small = text.toLowerCase();
	// biome-ignore lint/suspicious/noControlCharactersInRegex: all of ASCII
	if (/^[\x00-\x7f]*$/.test(small)) return small;
	return small.normalize("NFKD").replace(MARKS, "").replace(OTHERS, (letter) => LETTERS[letter]);
}

export const wordsOf = (query: string): string[] => [...new Set(fold(query).split(/\s+/).filter(Boolean))].slice(0, 20);

/** The first `most` characters. A letter of two is never cut in half. */
export function clip(text: string, most: number): string {
	return text.length <= most ? text : `${text.slice(0, most - 1).replace(/[\ud800-\udbff]$/, "").trimEnd()}…`;
}

/** The start and the end: of a command's output the end mostly matters more. */
export function clipEnds(text: string, most: number): string {
	if (text.length <= most) return text;
	return `${clip(text, most >> 1)}\n${text.slice(-(most >> 1)).replace(/^[\udc00-\udfff]/, "").trimStart()}`;
}

/** The part of a text that shows why it was found: around the first of the words, on one line. */
export function snippet(text: string, words: string[], most: number): string {
	if (text.length > most) {
		const word = words.find((word) => word.length > 2) ?? words[0];
		const at = word ? place(text, word) : 0;
		const from = Math.max(0, at - (most >> 2));
		text = `${from ? "…" : ""}${clip(text.slice(from).replace(/^[\udc00-\udfff]/, ""), most)}`;
	}
	return text.replace(/\s+/g, " ").trim();
}

/** Where a folded word stands in the text itself. A piece that folds to nothing makes the two differ, so it is looked for by halves. */
function place(text: string, word: string): number {
	const at = fold(text).indexOf(word);
	if (at <= 0) return 0;
	let [low, high] = [0, text.length];
	while (low < high) {
		const middle = (low + high) >> 1;
		if (fold(text.slice(0, middle)).length < at + 1) low = middle + 1;
		else high = middle;
	}
	return low - 1;
}
