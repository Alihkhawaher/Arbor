/** What a session or the user changed, in one form for all: files, skills, rules and whatever else. The history shows it, and is filtered by its kind. */

/** There may be more later: a page names one that it doesn't know "Other". "hooks", "rules": the user's own and a project's. */
export type ChangedKind = "file" | "skill" | "rules" | "hooks" | "connector" | "server" | "memory" | "schedule" | "setting";

/** A skill or a connector has one for each of its files, all of the same `name`. */
export interface Changed {
	kind: ChangedKind | (string & {});
	name: string; // As the user calls it: "src/main.ts", the skill "deploy", "Your rules".
	path: string | null; // As in `FileChange`, whole where it is outside of the session's folder. Null: it is no file, as the user's own rules.
	state: "new" | "changed" | "gone"; added: number; removed: number;
	/** Arbor could take it back when this was written: it has what was before, or it is new. If it still can says the history when it looks. */
	kept: boolean;
}

/**
 * One that is no file, as its part tells it to the engine. No list has the two texts. Null: it wasn't there, or isn't told. A key or a
 * password never stands in them, nor what holds one: then the name says it, "The key of X", and both are null. `edit`: the one place that
 * was changed, so that it alone can be taken back where `new` still stands exactly once, and what was written since stays. Null: all of it.
 * Where the vault took something out of one of these texts, `kept` is false: its marks never go back in place of the words.
 */
export interface Told extends Changed { path: null; before: string | null; after: string | null; edit: { old: string; new: string } | null }
