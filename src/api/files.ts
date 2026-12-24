/** Files as the user sees them: the page "Files", and the history of what was done in all sessions. */

import type { Changed, ChangedKind } from "./changed";
import type { ToolKind } from "./tools";

/** `path`: from the session's folder on where it is in it. Lines are 0 where nobody can count them. */
export interface FileChange { path: string; state: "new" | "changed" | "gone"; added: number; removed: number }

export interface FileEntry {
	path: string; name: string; folder: boolean;
	link: boolean; hidden: boolean;
	size: number; changed: number; // The size is 0 for a folder.
}
/** Changed, added, not known to git, left out by `.gitignore`. A folder is changed when something below it is. */
export type GitMark = "M" | "A" | "U" | "I";

/**
 * The user's own hand on this computer's files; no tool gets here. Paths are whole. Nothing is ever written over: a copy gets a free
 * name, a move or a new name that is taken fails, but for the same name with other capitals. Never changed: a drive itself, the user's own
 * folder and its main ones, the system's folders, Arbor's data. What fails says why in words for the user. Nobody watches a folder: the
 * page lists it again after what it did, when a session's turn ends and when the user comes back. What a session changed:
 * `Workspace.changes`. To open one: `Shell`.
 */
export interface Files {
	places(): Promise<{ path: string; name: string; drive: boolean }[]>; // The user's folders and the drives, for the tree.
	list(folder: string): Promise<{ found: FileEntry[]; more: boolean }>; // Unsorted, 10,000 at most.
	marks(folder: string): Promise<Record<string, GitMark>>; // What `list` can't wait for: by name, only those that have one.
	/** By name, all below it, 500 at most. `work`: the page's own word for it, here and below; a new search with the same ends the one before. */
	search(folder: string, words: string, work: string): Promise<{ found: FileEntry[]; more: boolean }>;
	make(folder: string, name: string, isFolder: boolean): Promise<string>; // This and the next give the new path.
	rename(path: string, name: string): Promise<string>;
	/** To another drive a move is a copy, and the one before goes into the bin. */
	put(paths: string[], folder: string, how: "copy" | "move", work: string): Promise<Moved>;
	bin(paths: string[], work: string): Promise<Moved>; // Not what the bin can't keep: from here nothing is deleted for good.
	stop(work: string): Promise<void>; // What is under way ends soon, and gives what it has. Nothing is left in halves.
}
/** `done`: the new paths, of the bin the old ones. */
export interface Moved { done: string[]; not: { path: string; why: string }[] }

/**
 * One call that did something, in any session, or one change that the user made on Arbor's pages. What only reads or was refused isn't in
 * it. What a turn's commands changed in files is a row of its own at the turn's end, as no one can say which command it was, and there is
 * none where nobody knows it (`changedIn`). A row stays when its session goes; of the oldest some go when there are over 100,000. What was
 * done before Arbor 5.1 isn't in it, but for changes of rules and skills in Bypass, which stand in the sessions from the first one on.
 */
export interface HistoryRow {
	id: string; at: number;
	session: string | null; item: number; // The place in the chat: the call, or the message that began the turn. Null, 0: the user, in no session.
	title: string; project: string | null; // The session's, also when it is gone; else "" and null.
	kind: ToolKind | "back" | "own"; // Both are the user's: brought something back, here or by `Backend.restore`; changed something on a page.
	what: string; // The call's title, without the vault's values: "npm install vitest".
	state: "done" | "failed" | "stopped"; // Also the last two may have done a part. A command left running is "done" when it has begun.
	changed: Changed[]; more: number; // 100 at most, plain files last, and how many there are besides.
	to: string[]; // Where Arbor saw it send something, as the user reads it: "github.com/a/b". What a program sends by itself nobody sees.
	secrets: string[]; // The labels of the vault's entries that it used.
	/** Who let it: the user just then, an earlier "Don't ask again", a setting, Bypass; the first of these that had a part in it. "itself": nobody had to. */
	by: "user" | "earlier" | "setting" | "bypass" | "itself";
}

/**
 * `says`: what bringing it back means, "Back to before your message of 14:55. Its later changes go too.", or why it can't be: the
 * session works, there is no copy, something else changed it since. `change`: what the call did to it, else what the turn did, as a
 * unified diff; empty: not known.
 */
export interface WayBack { can: boolean; says: string; change: string }

export interface History {
	/**
	 * The newest first, 200 at most; `before`: the last row's id of the page before. `who`: "user" is "back" and "own", "sessions" all else.
	 * `kind`: rows that changed one of this kind. "left": what left this computer.
	 */
	list(about: { words?: string; project?: string; session?: string; who?: "user" | "sessions"; only?: "changes" | "commands" | "left"; kind?: ChangedKind }, before: string | null): Promise<{ rows: HistoryRow[]; more: boolean }>;
	look(id: string, at: number): Promise<WayBack>; // For one of the row's `changed`, when it is opened, as it asks git.
	/** Fails with the reason, and then nothing has changed. It is a row of its own, and that can be brought back in turn. */
	bringBack(id: string, at: number): Promise<void>;
	forget(session: string | null): Promise<void>; // The rows of this session, or all, for good. The page asks before.
}
