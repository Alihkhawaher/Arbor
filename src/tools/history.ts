/** Whose change it is: what a session did to each file, turn by turn, and whether nobody else touched the file since. */

import type { Item, SessionInfo } from "../api";
import { isInside, leadsFar, realPath, spelled } from "./files";

/** A turn, from its message to its end; or a restore, which has no `item`. Its place in the list is its number. */
export interface Turn {
	item: number | null;
	began: number; ended: number | null; by: number; // The process, which may have been ended before the turn was.
	from: string | null; to: string | null; // The files before and after it, as trees. Without the second nobody knows what else it changed.
	out: string | null; // The file with the names that were there and aren't in `from`.
	turned?: string | null; turnedTo?: string | null; // Those with the names whose bytes git holds otherwise, before and after it. Not there at all in a turn of 5.0.1.
	plain: boolean; // Only Arbor's own tools changed files, and they wrote down which.
	alone: boolean; // No other session was at work in the folder.
	/** A restore that didn't get through. "open": `to` says what it was to do, and nobody looked yet what it did. "some": `to` is what it did. */
	part?: "open" | "some";
	was?: number | null; // Of a restore of all files, its undo, or what puts one back that failed: `State.undo` from before it.
}

/** What a file is: not there, an object of git's, a content by its print (`copy`: it is in `Changes`), or what nobody can say. */
export type Side = null | "?" | { id: string; mode: string; turned?: boolean | "?" } | { print: string; copy?: string; mode?: number };
/** `own`: from the tools' own list. Not `sure`: another session, or nobody knows who, may have done it. */
export interface Step { before: Side; after: Side; sure: boolean; own: boolean }

const isObject = (side: Side): side is { id: string; mode: string } => typeof side === "object" && side !== null && "id" in side;
/** Two that only their content can compare. */
const isOpen = (a: Side, b: Side) => a !== null && b !== null && a !== "?" && b !== "?" && (isObject(a) || isObject(b))
	&& !(isObject(a) && isObject(b) && a.id === b.id);
const pairsOf = (steps: Step[], now: Side): [Side, Side][] =>
	[[steps[0].before, now], ...steps.map(({ after }, at): [Side, Side] => [after, at + 1 < steps.length ? steps[at + 1].before : now])];

/** The objects whose content has to be known before `verdict` is asked. None where the ids alone say that the file goes back. */
export function openIn(steps: Step[], now: Side): string[] {
	const [target, ...links] = pairsOf(steps, now);
	if (steps.every(({ sure }) => sure) && links.every(([a, b]) => isSame(a, b, new Map()))) return [];
	return [target, ...links].filter(([a, b]) => isOpen(a, b)).flat().filter(isObject).map(({ id }) => id);
}

export function isSame(a: Side, b: Side, prints: Map<string, string>): boolean {
	if (a === null || b === null || a === "?" || b === "?") return a === null && b === null;
	if (isObject(a) && isObject(b) && a.id === b.id) return true;
	const [one, two] = [a, b].map((side) => (isObject(side) ? prints.get(side.id) : side.print));
	return one !== undefined && one === two;
}

/**
 * "same": it is already as it was before these steps; "ends": but for its line ends, maybe. "back": all that happened to it since is the session's, so it may go back.
 * Else it stays: somebody else "changed" it, or it is "unclear" who did.
 */
export function verdict(steps: Step[], now: Side, prints: Map<string, string>): "same" | "ends" | "back" | "changed" | "unclear" {
	const [target, ...links] = pairsOf(steps, now).map(([a, b]) => isSame(a, b, prints));
	if (target) return links.every(Boolean) && steps.every(({ sure }) => sure) ? "ends" : "same";
	return steps.some(({ sure }) => !sure) ? "unclear" : links.every(Boolean) ? "back" : "changed";
}

/** The other sessions that work in the same folder, in one above or in one below it. Those that this one started work for it. */
export function neighbours({ id, folder }: SessionInfo, all: SessionInfo[]): SessionInfo[] {
	const parents = new Map(all.map((one) => [one.id, one.parent]));
	const isOwn = (one: string) => {
		for (let at: string | null | undefined = one; at; at = parents.get(at)) if (at === id) return true;
		return false;
	};
	const own = realPath(folder);
	return all.filter((one) => {
		if (leadsFar(one.folder) || isOwn(one.id)) return false;
		const other = realPath(one.folder);
		return isInside(own, other) || isInside(other, own);
	});
}

export const isBusy = ({ state, jobs }: SessionInfo) =>
	state === "working" || state === "waitsForYou" || jobs.some(({ kind }) => kind === "command");

/** Whether something ran that doesn't say which files it changes: a command, a server's tool, a sub session. */
export const isUnseen = (items: Item[]) =>
	items.some((item) => item.type === "tool" && !["read", "web", "question", "memory", "edit"].includes(item.kind));

/** A path by one spelling, whatever case it is written in. */
export class ByPath<Kind> extends Map<string, Kind> {
	private readonly names = new Map<string, string>();
	nameOf(path: string): string {
		const name = this.names.get(spelled(path)) ?? path;
		this.names.set(spelled(path), name);
		return name;
	}
}
