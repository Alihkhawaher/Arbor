/**
 * Commands that outlived their Arbor, as it was killed. Each that runs is written down, beside its log, and gone from there at its
 * end: what the next start finds has outlived it, or ended without anybody seeing it.
 */

import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync } from "node:fs";
import { dirname, join } from "node:path";
import { onWindows, writeWhole } from "./files";
import { endAll, isAlive, partsOf, processes, type Process, type Started } from "./processes";

export interface Written extends Started {
	id: string; session: string; title: string; log: string;
	isLeft: boolean; // The session doesn't wait for it, and was promised a message at its end.
	foreign: boolean;
	seen: number; // It surely ran until then.
	owner: { pid: number; since: number }; // The Arbor that started it.
}

const FIRST = 1_000; // What ends sooner isn't written down.
const EACH = 3_000;
const LOOKS = 2_000;
const self = { pid: process.pid, since: Date.now() - process.uptime() * 1_000 };
const fileOf = (log: string) => log.replace(/\.log$/, ".json");

function put(one: Written): void {
	try {
		mkdirSync(dirname(one.log), { recursive: true });
		writeWhole(fileOf(one.log), JSON.stringify(one));
	} catch {} // A full disk: the command goes on all the same.
}

/** Writes a command down as long as it runs. */
export function writeDown(of: () => Omit<Written, "seen" | "owner">, over: Promise<void>): void {
	const now = () => put({ ...of(), seen: Date.now(), owner: self });
	let each: NodeJS.Timeout | undefined;
	const first = setTimeout(() => {
		now();
		each = setInterval(now, EACH);
		each.unref();
	}, FIRST);
	first.unref();
	void over.then(() => {
		clearTimeout(first);
		clearInterval(each);
		if (each) rmSync(fileOf(of().log), { force: true });
	});
}

export class Survivor {
	/** None: it has ended meanwhile. */
	constructor(readonly written: Written, readonly parts: Process[]) {}

	forget = () => rmSync(fileOf(this.written.log), { force: true });

	/** Settles when nothing of it runs any more. */
	over = (): Promise<void> => new Promise((resolve) => {
		const look = setInterval(() => {
			if (this.parts.some(({ pid }) => isAlive(pid))) return;
			clearInterval(look);
			resolve();
		}, LOOKS);
		look.unref();
	});

	/** Ends it: only what has the same number and the same start as when it was found. */
	async stop(): Promise<void> {
		const all = await processes();
		const same = this.parts.filter((part) => all.some(({ pid, time }) => pid === part.pid && time === part.time)).map(({ pid }) => pid);
		if (onWindows) await endAll(same);
		// As long as one of a group lives, its number is no other's.
		else if (same.length) process.kill(-this.written.pid, "SIGKILL");
		this.forget();
	}
}

/** What was written down by Arbors that are gone. */
export async function survivorsIn(folder: string): Promise<Survivor[]> {
	const files = (existsSync(folder) ? readdirSync(folder, { withFileTypes: true }) : []).filter((entry) => entry.isDirectory())
		.flatMap(({ name }) => readdirSync(join(folder, name)).filter((file) => file.endsWith(".json")).map((file) => join(folder, name, file)));
	if (!files.length) return [];
	const all = await processes();
	const found: Survivor[] = [];
	for (const file of files) {
		try {
			const written = JSON.parse(readFileSync(file, "utf8")) as Written;
			// Another window's Arbor, which looks after it itself.
			if (all.some(({ pid, time }) => pid === written.owner.pid && Math.abs(time - written.owner.since) < 5_000)) continue;
			const survivor = new Survivor(written, await partsOf(written, written.seen, all));
			if (survivor.parts.length) put({ ...written, owner: self });
			found.push(survivor);
		} catch {
			rmSync(file, { force: true }); // Damaged: nobody knows any more what it was.
		}
	}
	return found;
}
