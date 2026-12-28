/** Files that a session's tools read and change: what it knows of them, and a copy of each from before every turn's first change. */

import { createHash } from "node:crypto";
import { chmodSync, existsSync, mkdirSync, readFileSync, rmSync, statSync } from "node:fs";
import { dirname, join } from "node:path";
import { readOwn, spelled, writeWhole } from "./files";

/** Larger files have no copy: neither here nor in a checkpoint. */
export const LARGE = 100 * 2 ** 20;

/**
 * `turn`: its place in the session's list, see `checkpoints.ts`. `copy`: null when the file wasn't there. `after`: the print of what
 * the session's tools made of it, null when they took it away; missing when nothing came of it. `mixed`: something else changed it
 * between two of their changes. `goal`: the copy that a restore made it again.
 */
export interface Before { turn: number; path: string; copy: string | null; mode?: number; after?: string | null; mixed?: true; goal?: string }

/** The same for the same text, however its lines end: git may turn them. */
export const print = (bytes: Buffer) =>
	createHash("sha256").update(bytes.includes(13) ? Buffer.from(bytes.toString("latin1").replaceAll("\r", ""), "latin1") : bytes).digest("hex");
export function printOf(path: string): string | null {
	const found = statSync(path, { throwIfNoEntry: false });
	return found ? (found.isFile() && found.size <= LARGE ? print(readFileSync(path)) : "?") : null;
}

export class Changes {
	private readonly seen = new Map<string, string>(); // By session and path: when it was read, as time and size.
	private readonly known = new Map<string, Before[]>();
	private readonly turns = new Map<string, number>();
	/** What tools made of each file last, of whatever session: by its path. */
	private readonly last = new Map<string, { at: number; after: string | null }>();
	/** Sessions in whose turn something ran that doesn't say which files it changed. */
	readonly unseen = new Set<string>();

	/** `folder`: where all sessions' copies are. */
	constructor(private readonly folder: string) {}

	private stamp(path: string): string | null {
		const found = statSync(path, { throwIfNoEntry: false });
		return found ? `${found.mtimeMs} ${found.size}` : null;
	}

	/** The session has read or written it as it is now. */
	saw = (session: string, path: string) => void this.seen.set(`${session} ${spelled(path)}`, this.stamp(path) ?? "");
	/** Whether the session knows what is in it now. */
	knows = (session: string, path: string) => this.seen.get(`${session} ${spelled(path)}`) === this.stamp(path);
	/** From now on this turn runs. */
	begin = (session: string, turn: number) => void this.turns.set(session, turn);

	/** All copies of a session, the oldest first. */
	of(session: string): Before[] {
		let known = this.known.get(session);
		if (!known) {
			known = readOwn<Before[]>(join(this.folder, session, "before.json"), []);
			this.known.set(session, known);
		}
		return known;
	}

	/** Each path's oldest copy since a turn. */
	since(session: string, turn: number): Before[] {
		const oldest = new Map<string, Before>();
		for (const one of this.of(session)) if (one.turn >= turn && !oldest.has(spelled(one.path))) oldest.set(spelled(one.path), one);
		return [...oldest.values()];
	}

	/** Keeps what is there before the session changes it. Fails when it can't: then nothing may be changed. */
	keep(session: string, path: string): void {
		const one = this.now(session, path);
		if (!one) return this.add(session, [this.copyOf(session, this.turns.get(session) ?? 0, path)]);
		if (one.after !== undefined && one.after !== printOf(path)) one.mixed = true;
	}

	/** After it was changed. Whether it can be taken back. */
	wrote(session: string, path: string): boolean {
		const one = this.now(session, path);
		if (one) this.last.set(spelled(path), { at: Date.now(), after: one.after = printOf(path) });
		this.add(session, []);
		return one !== undefined && !one.mixed;
	}

	/**
	 * What a command made of a file, once it is through. `was`: from before it, `since` then. Null: a tool did it meanwhile, here or in another
	 * session, and it is on that one's list. The list is written by `add`, and has what this gives.
	 */
	did(session: string, was: Before, since: number, isMixed: boolean): Before | null {
		const { path, copy } = was;
		const [key, after, last] = [spelled(path), printOf(path), this.last.get(spelled(path))];
		const isBetween = last !== undefined && last.at >= since;
		if (isBetween && last.after === after) return null;
		let one = this.now(session, path);
		if (one && one.after !== undefined && one.after !== (copy && print(this.content(session, copy)))) one.mixed = true;
		if (!one) this.of(session).push(one = { ...was, turn: this.turns.get(session) ?? 0 });
		if (isMixed || isBetween) one.mixed = true;
		one.after = after;
		this.last.set(key, { at: Date.now(), after });
		return one;
	}

	private now = (session: string, path: string) =>
		this.of(session).find((one) => one.turn === (this.turns.get(session) ?? 0) && spelled(one.path) === spelled(path));

	add(session: string, more: Before[]): void {
		const all = this.of(session);
		for (const one of more) all.push(one);
		writeWhole(join(this.folder, session, "before.json"), JSON.stringify(all));
	}

	/** `stores`: else it only tells what its copy would be called. */
	copyOf(session: string, turn: number, path: string, stores = true): Before {
		const folder = join(this.folder, session, "copies");
		if (stores) mkdirSync(folder, { recursive: true });
		const found = statSync(path, { throwIfNoEntry: false });
		if (!found?.isFile()) return { turn, path, copy: null };
		const bytes = readFileSync(path);
		const copy = createHash("sha256").update(bytes).digest("hex");
		if (stores && !existsSync(join(folder, copy))) writeWhole(join(folder, copy), bytes);
		return { turn, path, copy, mode: found.mode };
	}

	placeOf = (session: string, copy: string) => join(this.folder, session, "copies", copy);
	content = (session: string, copy: string) => readFileSync(this.placeOf(session, copy));

	/** Puts a file back as this copy is. */
	restore(session: string, { path, copy, mode }: Before): void {
		if (!copy) return;
		const isThere = existsSync(path);
		mkdirSync(dirname(path), { recursive: true });
		writeWhole(path, this.content(session, copy));
		if (!isThere && mode !== undefined) chmodSync(path, mode);
	}

	forget(session: string): void {
		for (const map of [this.known, this.turns, this.unseen]) map.delete(session);
		for (const key of this.seen.keys()) if (key.startsWith(`${session} `)) this.seen.delete(key);
		rmSync(join(this.folder, session), { recursive: true, force: true });
	}
}
