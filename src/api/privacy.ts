/** What is private and about to leave: in what goes public, and in a question to an adviser. `src/tools` finds it. */

/** One thing that was found. Its value is never in it, nor in any text about it: neither a page, a model nor a log has it. */
export interface Private {
	mark: string; // Stands for the value, for `Privacy.fine` and `takeOut`. Nobody can try out values against it.
	what: string; // "the password of “Shop”", "a private key", "a mail address".
	place: string; // As the user reads it: "src/config.js, line 12 (commit a1b2c3d)", "the message of commit a1b2c3d", "line 3".
	path: string | null; line: number; // To open it. Null, 0: it is in no file that is there.
}

export interface Privacy {
	/** Of the repository this folder is in: every branch and tag with its history, and what isn't committed. 500 at most, `more`: how many besides. */
	look(folder: string): Promise<{ found: Private[]; more: number }>;
	fine(marks: string[]): Promise<void>; // The user's word that these may be public, for good and wherever they stand.
	/** A stand-in where they stood, also in the commits; the old ones stay in this repository. Gives what was done, in words for the user. */
	takeOut(folder: string, marks: string[]): Promise<string>;
}

/** For the engine, before a text goes to an adviser: what is private in it. Where the vault can't be read, by the shapes alone. */
export type FindPrivate = (text: string) => Promise<Private[]>;
