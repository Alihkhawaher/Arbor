/** Text that the user says yes to. */

/**
 * Letters that nobody sees, or that turn the order of the others around, and what steers a terminal. None are the tab, the line's
 * end, and the sign after an emoji that gives it its colours.
 */
const HIDDEN = /\r(?!\n)|[\x00-\x08\x0b\x0c\x0e-\x1f\x7f-\x9f\u2028\u2029]|(?!(?<=\p{Extended_Pictographic})\ufe0f)\p{Default_Ignorable_Code_Point}/gu;

/** The same text with these shown by number: a command must not look like another one. */
export const honest = (text: string): string =>
	text.replace(HIDDEN, (hidden) => `<U+${hidden.codePointAt(0)!.toString(16).toUpperCase().padStart(4, "0")}>`);
