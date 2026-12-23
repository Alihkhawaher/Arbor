/** The screens' side: files for "@", links in answers, and what a session changed. */

import { existsSync, readFileSync, statSync } from "node:fs";
import { basename, join } from "node:path";
import type { Host, SessionInfo, Workspace } from "../api";
import type { Skills } from "./ask";
import type { Changes } from "./changes";
import type { OwnCheckpoints } from "./checkpoints";
import { isFar, isInside, pathOf, realPath, shown, slashes } from "./files";
import { keptIn } from "./ignore";
import { compare, decode, linesOf, sizeOf } from "./text";
import { walk } from "./walk";

const LISTED = 3_000; // How long a list of files serves the next letters that are typed, in ms.
type Row = Awaited<ReturnType<Workspace["changes"]>>[number];

/** How well a path fits what was typed: the letters in their order, best in the name's beginning. Below 0: not at all. */
export function fitness(path: string, words: string): number {
	const [whole, name] = [path.toLowerCase(), basename(path).toLowerCase()];
	let score = 0;
	for (const word of slashes(words).toLowerCase().split(/\s+/).filter(Boolean)) {
		if (name === word) score += 100;
		else if (name.startsWith(word)) score += 80;
		else if (name.includes(word)) score += 60;
		else if (whole.includes(word)) score += 40;
		else {
			let at = -1;
			for (const sign of word) if ((at = whole.indexOf(sign, at + 1)) < 0) return -1;
			score += 10;
		}
	}
	return score - path.length / 1000;
}

export class OwnWorkspace implements Workspace {
	host: Host | null = null;
	private listed: { folder: string; at: number; files: Promise<string[]> } | null = null;

	constructor(private readonly changesOf: Changes, private readonly checkpoints: OwnCheckpoints, private readonly own: Skills) {}

	async find(folder: string, words: string, most: number): Promise<string[]> {
		if (this.listed?.folder !== folder || Date.now() - this.listed.at > LISTED) {
			const files = walk(folder, folder, AbortSignal.timeout(10_000), true).catch(() => []);
			this.listed = { folder, at: Date.now(), files };
		}
		const top = `${slashes(folder).replace(/\/$/, "")}/`;
		const rows = (await this.listed.files).map((path) => path.slice(top.length))
			.map((path): [string, number] => [path, fitness(path, words)]);
		return rows.filter(([, score]) => score > -1).sort(([a, one], [b, two]) => two - one || (a < b ? -1 : 1)).slice(0, most)
			.map(([path]) => path);
	}

	async exist(folder: string, paths: string[]): Promise<(string | null)[]> {
		const kept = keptIn(folder);
		return paths.map((path) => {
			const whole = pathOf(folder, path);
			// Asking for another computer's file would send it this user's name.
			return !isFar(whole) && existsSync(whole) && !kept.has(whole) ? whole : null;
		});
	}

	skills = async (folder: string) => this.own.all(folder).map(({ name, about }) => ({ name, about }));

	private session(id: string): SessionInfo {
		const found = this.host?.sessions().find((session) => session.id === id);
		if (!found) throw new Error("This session isn't there any more.");
		return found;
	}

	async changes(id: string): Promise<Row[]> {
		const session = this.session(id);
		const { top, rows } = (await this.checkpoints.changed(session)) ?? { top: session.folder, rows: [] };
		const states: Record<string, Row["state"]> = { A: "new", D: "gone" };
		const folder = realPath(session.folder);
		const list = rows.filter(({ path }) => isInside(folder, join(top, path)))
			.map(({ path, state, added, removed }): Row =>
				({ path: shown(folder, join(top, path)), state: states[state] ?? "changed", added, removed }));
		// What git doesn't hold: outside the project, ignored, or there is no repository.
		for (const { path, copy } of this.changesOf.since(id, 0)) {
			const name = shown(folder, realPath(path));
			if (list.some((row) => row.path === name) || (await this.checkpoints.first(session, path))) continue;
			const [before, after] = [copy === null ? null : (textOf(this.changesOf.content(id, copy)) ?? ""), now(path)];
			if (before === after) continue;
			const { added, removed } = sizeOf(compare(linesOf(before ?? ""), linesOf(after ?? "")));
			list.push({ path: name, state: before === null ? "new" : after === null ? "gone" : "changed", added, removed });
		}
		return list.sort((a, b) => (a.path < b.path ? -1 : 1));
	}

	async change(id: string, path: string): Promise<{ before: string | null; after: string | null }> {
		const session = this.session(id);
		const whole = pathOf(session.folder, path);
		const copy = this.changesOf.since(id, 0).find((one) => realPath(one.path) === realPath(whole));
		// Only what the session changed: a page can't read any other file by this.
		const isOne = copy || (await this.changes(id)).some((row) => pathOf(session.folder, row.path) === whole);
		if (!isOne) throw new Error("The session changed no such file.");
		const bytes = (await this.checkpoints.first(session, whole)) ?? (copy?.copy ? this.changesOf.content(id, copy.copy) : null);
		return { before: bytes && textOf(bytes), after: now(whole) };
	}
}

const textOf = (bytes: Buffer): string => decode(bytes)?.text.replaceAll("\r\n", "\n")
	?? `[${bytes.length} bytes that aren't text]`;
const now = (path: string) => (statSync(path, { throwIfNoEntry: false })?.isFile() ? textOf(readFileSync(path)) : null);
