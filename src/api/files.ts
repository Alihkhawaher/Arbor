/** Files as the user sees them: the page "Files", and the history of what was done in all sessions. */

import type { ToolKind } from "./tools";

/** `path`: from the session's folder on where it is in it. Lines are 0 where nobody can count them. */
export interface FileChange { path: string; state: "new" | "changed" | "gone"; added: number; removed: number }

export interface FileEntry {
	path: string; name: string; folder: boolean;
	link: boolean; hidden: boolean;
	size: number; changed: number; // The size is 0 for a folder.
	git: "" | "M" | "A" | "U" | "I"; // Changed, added, not known to git, left out by `.gitignore`.
}

/**
 * The user's own hand on this computer's files; no tool gets here. Paths are whole. Nothing is ever written over: a copy gets a
 * free name, a move or a new name that is taken fails, in words for the user. Nobody watches a folder: the page lists it again after
 * what it did, when a session's turn ends and when the user comes back. What a session changed: `Workspace.changes`. To open one: `Shell`.
 */
export interface Files {
	places(): Promise<{ path: string; name: string; drive: boolean }[]>; // The user's folders and the drives, for the tree.
	list(folder: string): Promise<{ found: FileEntry[]; more: boolean }>; // Unsorted, 10,000 at most.
	search(folder: string, words: string): Promise<{ found: FileEntry[]; more: boolean }>; // By name, all below it, 500 at most. Ends the search before it.
	make(folder: string, name: string, isFolder: boolean): Promise<string>; // This and the next give the new path.
	rename(path: string, name: string): Promise<string>;
	put(paths: string[], folder: string, how: "copy" | "move"): Promise<NotDone[]>;
	bin(paths: string[]): Promise<NotDone[]>; // Not for what the bin can't keep: from here nothing is deleted for good.
}
export interface NotDone { path: string; why: string } // All others are done.

/**
 * One call that did something, in any session; what only reads or was refused isn't in it. What a turn's commands changed in files is a
 * row of its own at the turn's end, as no one can say which command it was. A row stays when its session goes; of the oldest some go
 * when there are over 100,000. What a session did before Arbor 5.1 isn't in it.
 */
export interface HistoryRow {
	id: string; at: number;
	session: string; item: number; // The place in the chat: the call, or the message that began the turn.
	title: string; project: string | null; // The session's, also when it is gone.
	kind: ToolKind | "back"; // "back": the user brought files back, here or by `Backend.restore`.
	what: string; // The call's title: "npm install vitest".
	state: "done" | "failed" | "stopped"; // Also the last two may have done a part. A command left running is "done" when it has begun.
	files: FileChange[];
	to: string[]; // Where it sent something, as the user reads it: "github.com/a/b".
	secrets: string[]; // The labels of the vault's entries that it used.
	/** Who let it: the user just then, an earlier "Don't ask again", a setting, Bypass; the first of these that had a part in it. "itself": nobody had to. */
	by: "user" | "earlier" | "setting" | "bypass" | "itself";
}

/**
 * `says`: what bringing it back means, "Back to before your message of 14:55. Its later changes go too.", or why it can't be: the
 * session works, there is no copy, something else changed it since. `change`: what was done to it, as a unified diff; empty: not known.
 */
export interface WayBack { can: boolean; says: string; change: string }

export interface History {
	/** The newest first, 200 at most; `before`: the last row's id of the page before. "left": what left this computer. */
	list(about: { words?: string; project?: string; session?: string; only?: "files" | "commands" | "left" }, before: string | null): Promise<{ rows: HistoryRow[]; more: boolean }>;
	look(id: string, path: string): Promise<WayBack>; // For the row that is open or pointed at: it looks at the disk.
	/** Fails with the reason, and then nothing has changed. It is a row of its own, and that can be brought back in turn. */
	bringBack(id: string, path: string): Promise<void>;
}
