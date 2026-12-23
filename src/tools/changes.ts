/** Files that a session's tools read and change: what it knows of them, and a copy of each from before every message's first change. */

import { createHash } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, rmSync, statSync } from "node:fs";
import { dirname, join } from "node:path";
import { readOwn, spelled, writeWhole } from "./files";

/** Larger files have no copy: neither here nor in a checkpoint. */
export const LARGE = 100 * 2 ** 20;

/** `copy`: null when the file wasn't there. `item`: the message that was being answered. */
export interface Before { item: number; path: string; copy: string | null }

export class Changes {
	private readonly seen = new Map<string, string>(); // By session and path: when it was read, as time and size.
	private readonly known = new Map<string, Before[]>();
	private readonly items = new Map<string, number>();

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
	/** From now on this message is answered. */
	begin = (session: string, item: number) => void this.items.set(session, item);

	/** All copies of a session, the oldest first. */
	of(session: string): Before[] {
		let known = this.known.get(session);
		if (!known) {
			known = readOwn<Before[]>(join(this.folder, session, "before.json"), []);
			this.known.set(session, known);
		}
		return known;
	}

	/** Each path's oldest copy since a message. */
	since(session: string, item: number): Before[] {
		const oldest = new Map<string, Before>();
		for (const one of this.of(session)) if (one.item >= item && !oldest.has(spelled(one.path))) oldest.set(spelled(one.path), one);
		return [...oldest.values()];
	}

	/** Keeps what is there before the session changes it. Fails when it can't: then nothing may be changed. */
	keep(session: string, path: string): void {
		const [all, item] = [this.of(session), this.items.get(session) ?? 0];
		if (all.some((one) => one.item === item && spelled(one.path) === spelled(path))) return;
		all.push(this.copyOf(session, item, path));
		writeWhole(join(this.folder, session, "before.json"), JSON.stringify(all));
	}

	private copyOf(session: string, item: number, path: string): Before {
		const folder = join(this.folder, session, "copies");
		mkdirSync(folder, { recursive: true });
		if (!statSync(path, { throwIfNoEntry: false })?.isFile()) return { item, path, copy: null };
		const bytes = readFileSync(path);
		const copy = createHash("sha256").update(bytes).digest("hex");
		if (!existsSync(join(folder, copy))) writeWhole(join(folder, copy), bytes);
		return { item, path, copy };
	}

	content = (session: string, copy: string) => readFileSync(join(this.folder, session, "copies", copy));

	/** Copies of what is there now instead of these. */
	now = (session: string, copies: Before[]): Before[] => copies.map(({ item, path }) => this.copyOf(session, item, path));

	/** Puts files back as these copies are. */
	restore(session: string, copies: Before[]): void {
		for (const { path, copy } of copies) {
			if (copy === null) rmSync(path, { force: true });
			else {
				mkdirSync(dirname(path), { recursive: true });
				writeWhole(path, this.content(session, copy));
			}
		}
	}

	forget(session: string): void {
		for (const map of [this.known, this.items]) map.delete(session);
		for (const key of this.seen.keys()) if (key.startsWith(`${session} `)) this.seen.delete(key);
		rmSync(join(this.folder, session), { recursive: true, force: true });
	}
}
