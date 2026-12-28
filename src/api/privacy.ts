/** What is private and about to leave: in what goes public, and in a question to an adviser. `src/tools` finds it. */

/** One thing that was found. Its value is never in it, nor in any text about it: neither a page, a model nor a log has it. */
export interface Private {
	mark: string; // Stands for the value, for `Privacy.fine` and `takeOut`. Nobody can try out values against it.
	what: string; // "the password of “Shop”", "a private key", "a mail address".
	place: string; // As the user reads it: "src/config.js, line 12 (commit a1b2c3d)", "the message of commit a1b2c3d", "line 3".
	path: string | null; line: number; // To open it. Null, 0: it is in no file that is there.
}

export interface Privacy {
	/**
	 * Of the repository this folder is in: every branch and tag with its history, and what isn't committed. 500 at most, `more`: how many besides.
	 * `remotes`: the names of those that have some of these commits, for `takeOut`.
	 */
	look(folder: string): Promise<{ found: Private[]; more: number; remotes: string[] }>;
	fine(marks: string[]): Promise<void>; // The user's word that these may be public, for good and wherever they stand.
	/**
	 * A stand-in where they stood, also in the commits; the old ones stay in this repository. `there`: the remotes get the new commits in place
	 * of the old, which the user has to agree to. Gives what was done, in words for the user.
	 */
	takeOut(folder: string, marks: string[], there: boolean): Promise<string>;
}

/** For the engine, before a text goes to an adviser: what is private in it. Where the vault can't be read, by the shapes alone. */
export type FindPrivate = (text: string) => Promise<Private[]>;

/** Passwords and stand-ins for a key that everybody has. */
const COMMON = new Set(("password passwort passw0rd passphrase secret admin administrator root user username guest test testing tester default changeme change-me letmein "
	+ "welcome qwerty monkey dragon master login hello iloveyou none null true false empty undefined localhost postgres mysql redis ollama lm-studio llama.cpp "
	+ "not-needed no-key no-key-required sk-no-key-required token key").split(" "));
/** Such a value says nothing of whose it is. */
export function isCommon(value: string): boolean {
	const plain = value.trim().toLowerCase();
	return new Set(plain).size < 3 || COMMON.has(plain) || COMMON.has(plain.replace(/[\d!.@#$*_-]+$/, "")) || "01234567890987654321".includes(plain);
}

const MADE_UP = /example|sample|placeholder|your|change.?me|dummy|redacted|xxxx|\*{4}|\.{4}|insert|replace|made.?up|abcdef|123456789|987654321|\$\{|\{\{|\}\}|\$\(|%\(|<|todo/i;
/** `sk-your-key-here`: written to show what goes there. */
export const isMadeUp = (value: string): boolean => MADE_UP.test(value);

/** Letters and digits that no word and no name in a program is made of. Whether it is an example, `isMadeUp` says: nothing in a vault is one. */
export function isRandom(value: string): boolean {
	const kinds = value.replace(/[a-z]/g, "a").replace(/[A-Z]/g, "A").replace(/\d/g, "0").replace(/[^aA0]/g, "-");
	const turns = kinds.split("").filter((kind, at) => at > 0 && kind !== kinds[at - 1]).length;
	const isMixed = turns * 5 >= value.length || /^[\da-f]{24,}$/i.test(value);
	// `auth.password_2`, `getToken`, `2026-12-31`: each part is a word or a number.
	const isNamed = value.split(/[._\-/:@#]/).every((part) => /^(?:\d{0,4}|[a-z]+)$/i.test(part));
	return value.length >= 8 && new Set(value).size > 5 && /\d/.test(value) && /[a-z]/i.test(value) && isMixed && !isNamed && !value.includes("://");
}
