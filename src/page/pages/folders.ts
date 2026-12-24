/** What the page "Files" works out by itself: paths, the order of a folder, the rows of its tree. Paths are whole, Windows' or others'. */

import type { FileEntry, GitMark } from "../../api";
import { type FileKind, kindOf } from "../parts/file-icon";
import type { Twig } from "../parts/tree";
import { nameOf, size } from "../say";

const isShare = (path: string) => /^[\\/]{2}[^\\/]+[\\/][^\\/]+$/.test(path);

/** Null: it is a drive, another computer's share, or the root. */
export function parentOf(path: string): string | null {
	const bare = path.replace(/[\\/]+$/, "");
	const at = Math.max(bare.lastIndexOf("/"), bare.lastIndexOf("\\"));
	if (at < 0 || isShare(bare)) return null;
	const up = bare.slice(0, at);
	return !up || /^[a-z]:$/i.test(up) ? bare.slice(0, at + 1) : up;
}

/** From the drive down to the folder itself. */
export function wayTo(path: string): { path: string; name: string }[] {
	const up = parentOf(path);
	return [...(up === null ? [] : wayTo(up)), { path, name: up === null && !/^[a-z]:/i.test(path) ? path : nameOf(path) }];
}

/** Windows takes capitals and small letters for the same, and both slashes. */
const plain = (path: string) => (/^([a-z]:|\\\\)/i.test(path) ? path.replaceAll("/", "\\").toLowerCase() : path).replace(/[\\/]+$/, "");
export const isSame = (one: string, other: string): boolean => plain(one) === plain(other);
export const isIn = (path: string, folder: string): boolean => isSame(path, folder) || plain(path).replaceAll("\\", "/").startsWith(`${plain(folder).replaceAll("\\", "/")}/`);
/** From the folder on, for what was found below it: "src/reminders". */
export const below = (path: string, folder: string): string => (isIn(path, folder) ? path.slice(folder.replace(/[\\/]+$/, "").length + 1) : path);

const SAYS: Record<FileKind, string> = {
	folder: "Folder", folderOpen: "Folder", javascript: "JavaScript", typescript: "TypeScript", python: "Python", rust: "Rust", web: "Web page", style: "Style sheet",
	data: "Data", script: "Script", code: "Code", markdown: "Markdown", text: "Text", document: "Document", table: "Table", slides: "Slides", pdf: "PDF",
	picture: "Picture", drawing: "Drawing", sound: "Sound", video: "Video", archive: "Archive", database: "Database", program: "Program", settings: "Settings", file: "File",
};
export const kindSaid = ({ name, folder }: FileEntry): string => SAYS[folder ? "folder" : kindOf(name)];

const MARKS: Record<GitMark, string> = { M: "Changed since the last commit", A: "New, and git knows it", U: "New, and git doesn't know it", I: "Left out of git" };
export const markSaid = (mark: GitMark, folder: boolean): string => (folder && mark === "M" ? "Something in it was changed" : MARKS[mark]);

/** 24 Dec 2026 14:20 */
export const dayAndTime = (at: number): string => new Date(at).toLocaleString("en-GB", { day: "numeric", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit" }).replace(",", "");

export type SortBy = "name" | "changed" | "kind" | "size";
export interface Sort { by: SortBy; down: boolean }
const names = new Intl.Collator(undefined, { numeric: true, sensitivity: "base" });
const byName = (a: FileEntry, b: FileEntry) => names.compare(a.name, b.name) || names.compare(a.path, b.path);
const ORDERS: Record<SortBy, (a: FileEntry, b: FileEntry) => number> = {
	name: byName, changed: (a, b) => b.changed - a.changed, size: (a, b) => b.size - a.size, kind: (a, b) => names.compare(kindSaid(a), kindSaid(b)),
};
/** Folders first, whichever way; the newest and the biggest first, unless it is turned round. Numbers in names count: "part 2" before "part 10". */
export function sorted(entries: readonly FileEntry[], { by, down }: Sort): FileEntry[] {
	const turn = down ? -1 : 1;
	return [...entries].sort((a, b) => Number(b.folder) - Number(a.folder) || turn * ORDERS[by](a, b) || byName(a, b));
}

export interface EntryRow extends Twig { entry: FileEntry; mark?: GitMark; place: string }
/** `from`: the folder that was searched, null when it is only shown. `cut`: what waits to be moved. */
export function entryRows(entries: readonly FileEntry[], marks: Record<string, GitMark>, from: string | null, cut: readonly string[] = []): EntryRow[] {
	return entries.map((entry, at) => {
		const { path, name, folder, hidden, changed } = entry;
		const mark = from === null && Object.hasOwn(marks, name) ? marks[name] : undefined;
		const up = parentOf(path);
		const place = from === null || up === null ? "" : below(up, from);
		const words = [name, kindSaid(entry), place && `in ${place}`, mark && markSaid(mark, folder), dayAndTime(changed), !folder && size(entry.size)].filter(Boolean).join(", ");
		return { id: path, name, words, level: 1, at: at + 1, of: entries.length, dim: hidden || mark === "I" || cut.includes(path), entry, mark, place };
	});
}

export interface Root { path: string; name: string; drive: boolean }
export interface FolderRow extends Twig { path: string; root: Root }
const idOf = (root: Root, path: string) => `${root.path}\n${path}`;
/** `inside`: the folders of those that were looked into. Of one that was not, nobody knows yet whether it can be opened, so it looks as if. */
export function folderRows(roots: readonly Root[], inside: ReadonlyMap<string, readonly FileEntry[]>, open: ReadonlySet<string>): FolderRow[] {
	const rows: FolderRow[] = [];
	const add = (root: Root, path: string, name: string, level: number, at: number, of: number) => {
		const id = idOf(root, path);
		const found = inside.get(path);
		const isOpen = open.has(id) && found !== undefined;
		rows.push({ id, name, words: `${name}, ${path === root.path && root.drive ? "drive" : "folder"}`, level, at, of, open: found?.length === 0 ? undefined : isOpen, path, root });
		if (isOpen) found.forEach((one, index) => add(root, one.path, one.name, level + 1, index + 1, found.length));
	};
	roots.forEach((root, at) => add(root, root.path, root.name, 1, at + 1, roots.length));
	return rows;
}

/** Where the tree shows a folder: below the root that is nearest to it. `ways`: the folders over it there, each has to be open. */
export function placeIn(roots: readonly Root[], folder: string): { id: string; ways: { id: string; path: string }[] } | null {
	const root = roots.filter(({ path }) => isIn(folder, path)).sort((a, b) => b.path.length - a.path.length)[0];
	if (!root) return null;
	const ways: { id: string; path: string }[] = [];
	for (let up = isSame(folder, root.path) ? null : parentOf(folder); up !== null; up = isSame(up, root.path) ? null : parentOf(up)) {
		const path = isSame(up, root.path) ? root.path : up;
		ways.unshift({ id: idOf(root, path), path });
	}
	return { id: idOf(root, isSame(folder, root.path) ? root.path : folder), ways };
}
