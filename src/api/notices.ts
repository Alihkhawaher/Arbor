/** What happened while the user looked at something else: behind the bell, and on a page of its own with all that was. `src/extras` keeps it. */

/** "schedule": one that failed. "failed", "done", "waits": of a session. "news": this Arbor is new. */
export type NoticeKind = "schedule" | "failed" | "done" | "waits" | "news";

/** The same again and again is one row: `count` says how often, `since` from when on, `at` when last. */
export interface Notice {
	id: string; kind: NoticeKind; at: number; since: number; count: number;
	session: string | null; schedule: string | null; project: string | null; // Where a press leads. The project is the session's, for the filter.
	title: string; text: string; // The session's or the schedule's name; what happened, in one line.
	seen: boolean; // The user has looked at it. The number at the bell is of the others that aren't settled.
	settled: boolean; // There is nothing to do about it any more: it was answered, or went well since. It leaves the bell, and stays on the page.
}

export interface Notices {
	/** The newest first, 200 at most; `before`: the last row's id of the page before. `open`: only what isn't settled. `fresh`: the number at the bell. */
	list(about: { words?: string; kind?: NoticeKind; project?: string; since?: number; unseen?: boolean; open?: boolean }, before: string | null): Promise<{ rows: Notice[]; more: boolean; fresh: number }>;
	seen(about: { ids: string[] } | { session: string } | "all"): Promise<void>; // A page that shows a session in front says so of it, too.
	/** For the program's own parts. The same `key` as one that isn't settled is that row again. */
	put(key: string, notice: Pick<Notice, "kind" | "title" | "text"> & Partial<Pick<Notice, "session" | "schedule" | "project">>): Promise<void>;
	settle(key: string): Promise<void>;
}

/** What a version brought, in plain lines for the user. */
export interface News { version: string; day: string; fresh: string[]; better: string[]; fixed: string[] } // `day`: "2026-12-31".
