/**
 * What happened while the user looked at something else: what stands behind the bell, and all that was. One file for all programs on this
 * folder: whoever changes a row writes it whole once more, and the last line of a row counts. So one that the disk cuts off loses nothing else.
 */

import { randomBytes } from "node:crypto";
import { appendFileSync, closeSync, mkdirSync, openSync, readSync, statSync } from "node:fs";
import { dirname } from "node:path";
import type { Event, Host, Notice, Notices, SessionInfo, State } from "../api";
import { writeWhole } from "./disk";
import { fold } from "./memory/text";

const PAGE = 200;
/** Rows that are kept, the newest, and from how many lines on the file is written anew. */
const KEPT = 5_000;
const LINES = 4 * KEPT;

/** `mark`: which time it was, so that two programs that hear of the same end make one row of it. */
interface Row extends Notice { key: string; mark: number }
type Given = Parameters<Notices["put"]>[1];

/** "3 min": so long a session worked. */
const long = (ms: number) => (ms < 60_000 ? `${Math.max(1, Math.round(ms / 1_000))} s` : ms < 3_600_000 ? `${Math.round(ms / 60_000)} min` : `${(ms / 3_600_000).toFixed(1)} h`);
const line = (text: string) => ((one) => (one.length > 300 ? `${one.slice(0, 300)}…` : one))(text.replace(/\s+/g, " ").trim());
const ASKS = { approval: "Asks whether it may", question: "Asks you", secret: "Needs a secret", use: "Asks for something of your vault" };

export class Bell {
	private host: Host | null = null;
	private readonly rows = new Map<string, Row>();
	/** The row of each key and mark. */
	private readonly marks = new Map<string, string>();
	/** How far the file is read, and which one it is. */
	private read = { file: 0n, to: 0, lines: 0 };
	private looked = 0;
	/** What each session did when it was last heard of. */
	private readonly states = new Map<string, State>();

	constructor(private readonly file: string) {}

	start(host: Host): void {
		this.host = host;
		setImmediate(() => this.safely(() => {
			const sessions = host.sessions();
			for (const { id, state } of sessions) if (!this.states.has(id)) this.states.set(id, state);
			this.follow();
			if (this.read.lines > LINES) this.rewrite([...this.rows.values()].sort((a, b) => b.at - a.at).slice(0, KEPT).reverse());
			// A program that ended while a session asked, or deleted one, couldn't say so.
			const open = this.open().filter(({ session }) => session);
			this.change(open.filter(({ kind, session }) => kind === "waits" && this.states.get(session ?? "") !== "waitsForYou"), { settled: true });
			for (const session of new Set(open.map(({ session }) => session))) if (session && !sessions.some(({ id }) => id === session)) this.forget(session);
		}));
	}

	private readonly broke = (error: unknown) => console.error(`The notifications failed: ${error instanceof Error ? error.message : error}`);
	private safely(work: () => void): void {
		try {
			work();
		} catch (error) {
			this.broke(error);
		}
	}

	/** Takes in what was written since, by this program or another one. Whether there was something. */
	private follow(): boolean {
		const found = statSync(this.file, { throwIfNoEntry: false, bigint: true });
		if (!found || found.ino !== this.read.file || found.size < this.read.to) {
			this.rows.clear();
			this.marks.clear();
			this.read = { file: found?.ino ?? 0n, to: 0, lines: 0 };
		}
		const bytes = Buffer.alloc(Number(found?.size ?? 0) - this.read.to);
		if (!bytes.length) return false;
		const file = openSync(this.file, "r");
		let got = 0;
		try {
			for (let more = 1; more && got < bytes.length; got += more) more = readSync(file, bytes, got, bytes.length - got, this.read.to + got);
		} finally {
			closeSync(file);
		}
		// Another program may be in the middle of a line.
		const end = bytes.lastIndexOf(10, got - 1) + 1;
		this.read.to += end;
		for (const text of bytes.toString("utf8", 0, end).split("\n")) {
			this.read.lines++;
			try {
				const row: Row | null = JSON.parse(text || "null");
				if (row && typeof row.id === "string" && typeof row.key === "string" && typeof row.title === "string" && typeof row.text === "string") this.take(row);
			} catch {} // A line that broke off.
		}
		return end > 0;
	}

	private take(row: Row): void {
		const mark = `${row.mark} ${row.key}`;
		const twin = this.marks.get(mark) ?? row.id;
		if (twin < row.id && this.rows.has(twin)) return;
		if (twin !== row.id) this.rows.delete(twin);
		this.marks.set(mark, row.id);
		this.rows.set(row.id, row);
	}

	private write(rows: Row[]): void {
		if (!rows.length) return;
		mkdirSync(dirname(this.file), { recursive: true });
		appendFileSync(this.file, `\n${rows.map((row) => JSON.stringify(row)).join("\n")}\n`);
		this.follow();
		this.host?.tell({ type: "changed", what: "notices" });
	}

	private change = (rows: Row[], fields: Partial<Row>) => this.write(rows.map((row) => ({ ...row, ...fields })));
	private open = () => [...this.rows.values()].filter(({ settled }) => !settled);

	/** Nothing of these rows stays on the disk. */
	private rewrite(rows: Row[]): void {
		mkdirSync(dirname(this.file), { recursive: true });
		writeWhole(this.file, rows.map((row) => `${JSON.stringify(row)}\n`).join(""));
		this.follow();
		this.host?.tell({ type: "changed", what: "notices" });
	}

	/** A session is deleted. */
	private forget(session: string): void {
		this.follow();
		const left = [...this.rows.values()].filter((row) => row.session !== session);
		if (left.length < this.rows.size) this.rewrite(left);
	}

	/** Something happened. The same `mark` once more is the same time, and changes nothing. */
	note(key: string, { kind, title, text, session = null, schedule = null, project = null }: Given, mark = Date.now()): void {
		this.follow();
		const same = [...this.rows.values()].filter((row) => row.key === key);
		// Each version is news once, by its title, also after it was looked at.
		if (same.some((row) => row.mark === mark || (kind === "news" && row.title === line(title)))) return;
		const row = same.find(({ settled }) => !settled);
		const at = Date.now();
		this.write([{
			id: row?.id ?? randomBytes(6).toString("hex"), key, mark, kind, at, since: row?.since ?? at, count: (row?.count ?? 0) + 1,
			session, schedule, project, title: line(title), text: line(text), seen: false, settled: false,
		}]);
	}

	settle(...keys: string[]): void {
		this.follow();
		this.change(this.open().filter(({ key, id }) => keys.includes(key) || keys.includes(id)), { settled: true });
	}

	/** For the schedules, which go on when the disk doesn't take a row. */
	readonly schedules = { note: (...given: Parameters<Bell["note"]>) => this.safely(() => this.note(...given)), settle: (key: string) => this.safely(() => this.settle(key)) };

	/** All that the engine tells its pages. */
	heard = (event: Event): void => this.safely(() => {
		if (event.type === "sessionGone") {
			this.states.delete(event.session);
			this.forget(event.session);
		}
		if (event.type !== "session") return;
		// Another window has written something: the number at the bell changes here, too.
		if (Date.now() - this.looked > 1_000) {
			this.looked = Date.now();
			if (this.follow()) this.host?.tell({ type: "changed", what: "notices" });
		}
		const { info } = event;
		const was = this.states.get(info.id);
		this.states.set(info.id, info.state);
		if (info.state === "waitsForYou") this.waits(info);
		else if (was === "waitsForYou") this.settle(`waits:${info.id}`);
		if (was === undefined || was === info.state) return;
		// It goes on: what came of it before is no news any more.
		if (info.state === "working") this.settle(`done:${info.id}`, `failed:${info.id}`);
		if (info.parent === null && info.ended !== undefined && info.state === "idle") this.done(info, info.ended);
		if (info.parent === null && info.state === "failed") void this.failed(info).catch(this.broke);
	});

	private waits({ id, title, project, now }: SessionInfo): void {
		// Null: another window has it, and that one tells of it.
		if (now?.asks) this.note(`waits:${id}`, { kind: "waits", session: id, project, title: title || "New session", text: `${ASKS[now.asks]}${now.title && `: ${now.title}`}` }, now.since);
	}

	private done({ id, title, project, origin, turn }: SessionInfo, ended: number): void {
		const isPlanned = origin.by === "schedule";
		if (isPlanned) this.settle(`schedule:${origin.id}`);
		// The good ends of one schedule are one row.
		this.note(`done:${isPlanned ? `schedule:${origin.id}` : id}`, {
			kind: "done", session: id, project, schedule: isPlanned ? origin.id : null, title: isPlanned ? origin.name : title || "New session", text: turn ? `Finished after ${long(turn)}` : "Finished",
		}, ended);
	}

	private async failed({ id, title, project, origin, ended = Date.now() }: SessionInfo): Promise<void> {
		const last = (await this.host?.items(id).catch(() => []))?.findLast((item) => item.type === "note" && item.level === "error");
		if (this.states.get(id) !== "failed") return;
		const what = { session: id, project, text: last?.type === "note" ? last.text : "It broke off" };
		if (origin.by === "schedule") this.note(`schedule:${origin.id}`, { ...what, kind: "schedule", schedule: origin.id, title: origin.name }, ended);
		else this.note(`failed:${id}`, { ...what, kind: "failed", title: title || "New session" }, ended);
	}

	readonly notices: Notices = {
		list: async ({ words = "", kind, project, since, unseen, open }, before) => {
			this.follow();
			const wanted = fold(words).split(/\s+/).filter(Boolean);
			const all = [...this.rows.values()].reverse().sort((a, b) => b.at - a.at);
			// The page before ends with this row, which may be filtered out by now.
			const left = all.slice(before === null ? 0 : all.findIndex(({ id }) => id === before) + 1).filter((row) => {
				const text = wanted.length ? fold(`${row.title} ${row.text}`) : "";
				return wanted.every((word) => text.includes(word)) && (!kind || row.kind === kind) && (!project || row.project === project) && (!since || row.at >= since) && !(unseen && row.seen) && !(open && row.settled);
			});
			const rows = left.slice(0, PAGE).map(({ key: _, mark: __, ...row }) => row);
			return { rows, more: left.length > PAGE, fresh: all.filter(({ seen, settled }) => !seen && !settled).length };
		},
		seen: async (about) => {
			this.follow();
			const hits = [...this.rows.values()].filter((row) => (about === "all" ? !row.settled : "ids" in about ? about.ids.includes(row.id) : row.session === about.session && !row.settled));
			// Who looks at the session itself has nothing more to do about its end.
			const over = (row: Row) => row.settled || (typeof about === "object" && "session" in about && (row.kind === "done" || row.kind === "failed"));
			this.write(hits.filter((row) => !row.seen || over(row) !== row.settled).map((row) => ({ ...row, seen: true, settled: over(row) })));
		},
		put: async (key, notice) => this.note(key, notice),
		settle: async (key) => this.settle(key),
	};
}
