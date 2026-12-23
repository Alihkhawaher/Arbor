/** Text that the user says yes to. */

/** Letters that nobody sees, or that turn the order of the others around, and what steers a terminal; the tab and the line's end are none. */
const HIDDEN = /\r(?!\n)|[\x00-\x08\x0b\x0c\x0e-\x1f\x7f-\x9f\u00ad\u061c\u180e\u200b-\u200f\u2028-\u202e\u2060-\u206f\ufeff\u{e0000}-\u{e007f}]/gu;

/** The same text with these shown by number: a command must not look like another one. */
export const honest = (text: string): string =>
	text.replace(HIDDEN, (hidden) => `<U+${hidden.codePointAt(0)!.toString(16).toUpperCase().padStart(4, "0")}>`);
