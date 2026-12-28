/** The screens' side: files for "@", links in answers, and what a session changed. */

import { existsSync } from "node:fs";
import { basename, isAbsolute } from "node:path";
import type { Host, SessionInfo, Workspace } from "../api";
import type { Skills } from "./ask";
import type { OwnCheckpoints } from "./checkpoints";
import { isStrange, pathOf, realPath, shown, slashes, spelled } from "./files";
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

	constructor(private readonly checkpoints: OwnCheckpoints, private readonly own: Skills) {}

	async find(folder: string, words: string, most: number): Promise<string[]> {
		if (!folder) return [];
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
		const own = realPath(folder);
		return paths.map((path) => {
			if (!folder && !isAbsolute(path.trim()) && !/^~[\\/]/.test(path.trim())) return null;
			const whole = pathOf(folder, path);
			// Asking for another computer's file would send it this user's name.
			return !isStrange(whole, own) && existsSync(whole) ? whole : null;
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
		const folder = realPath(session.folder);
		const list: Row[] = [];
		for (const { path, before, after, added, removed } of await this.checkpoints.changed(session)) {
			const row = { path: shown(folder, path), state: before === null ? "new" : after === null ? "gone" : "changed" } as const;
			if (added !== null && removed !== null) {
				list.push({ ...row, added, removed });
				continue;
			}
			const [old, now] = await Promise.all([before, after].map((side) => this.checkpoints.content(session, path, side)));
			const [one, two] = [old && textOf(old), now && textOf(now)];
			if (one !== two) list.push({ ...row, ...sizeOf(compare(linesOf(one ?? ""), linesOf(two ?? ""))) });
		}
		return list.sort((a, b) => (a.path < b.path ? -1 : 1));
	}

	async change(id: string, path: string): Promise<{ before: string | null; after: string | null }> {
		const session = this.session(id);
		const whole = realPath(pathOf(session.folder, path));
		// Only what the session changed: a page can't read any other file by this.
		const one = (await this.checkpoints.changed(session)).find((row) => spelled(row.path) === spelled(whole));
		if (!one) throw new Error("The session changed no such file.");
		const [before, after] = await Promise.all([one.before, one.after].map((side) => this.checkpoints.content(session, one.path, side)));
		return { before: before && textOf(before), after: after && textOf(after) };
	}
}

const textOf = (bytes: Buffer): string => decode(bytes)?.text.replaceAll("\r\n", "\n")
	?? `[${bytes.length} bytes that aren't text]`;
