/** The rows of the Sessions view, worked out from the sessions and projects alone. */

import type { Job, KnownProvider, Project, Provider, SessionInfo, State } from "../api";

export type Row =
	| { type: "project"; id: string; project: Project; rows: Row[] }
	| { type: "group"; id: string; name: string; rows: Row[] }
	| { type: "session"; id: string; info: SessionInfo; rows: Row[] }
	| { type: "job"; id: string; session: string; job: Job; rows: Row[] };
export type SessionRow = Extract<Row, { type: "session" }>;

const DAY = 86_400_000;
const RANK: Record<State, number> = { waitsForYou: 0, working: 1, waitsForOthers: 1, failed: 2, idle: 2 };

/**
 * Projects by name, then the other sessions by when they were last used. What waits for the user or works comes first, also
 * for the sake of a sub session, so that nothing waits unseen inside a closed row.
 */
export function rowsOf(sessions: Iterable<SessionInfo>, projects: Project[], now = Date.now()): Row[] {
	const byId = new Map<string, SessionRow>();
	for (const info of sessions) {
		const jobs = info.jobs.map((job): Row => ({ type: "job", id: `j:${info.id}:${job.id}`, session: info.id, job, rows: [] }));
		byId.set(info.id, { type: "session", id: `s:${info.id}`, info, rows: jobs });
	}
	const top: SessionRow[] = [];
	for (const row of byId.values()) (parentOf(row, byId)?.rows ?? top).push(row);

	const place = new Map<Row, { rank: number; at: number }>();
	const weigh = (row: Row): { rank: number; at: number } => {
		const own = row.type === "session" ? { rank: RANK[row.info.state], at: row.info.updated } : { rank: -1, at: 0 };
		const all = row.rows.map(weigh).filter(({ rank }) => rank >= 0);
		const weight = { rank: Math.min(own.rank, ...all.map(({ rank }) => rank)), at: Math.max(own.at, ...all.map(({ at }) => at)) };
		place.set(row, weight);
		row.rows.sort(order);
		return weight;
	};
	const order = (one: Row, other: Row) => {
		const [a, b] = [place.get(one)!, place.get(other)!];
		return a.rank - b.rank || b.at - a.at;
	};
	top.forEach(weigh);
	top.sort(order);

	const rows: Row[] = projects
		.toSorted((a, b) => a.name.localeCompare(b.name))
		.map((project) => ({
			type: "project", id: `p:${project.id}`, project, rows: top.filter(({ info }) => info.project === project.id),
		}));
	const known = new Set(projects.map(({ id }) => id));
	const today = new Date(now).setHours(0, 0, 0, 0);
	for (const row of top) {
		if (row.info.project !== null && known.has(row.info.project)) continue;
		const { rank, at } = place.get(row)!;
		const name =
			rank < 2 ? "Now" : at >= today ? "Today" : at >= today - DAY ? "Yesterday" : at >= today - 7 * DAY ? "Last 7 Days" : "Older";
		const last = rows.at(-1);
		if (last?.type === "group" && last.name === name) last.rows.push(row);
		else rows.push({ type: "group", id: `g:${name}`, name, rows: [row] });
	}
	return rows;
}

/** The row it goes under. None when the parent is gone, or when the parents lead back to itself. */
function parentOf(row: SessionRow, byId: Map<string, SessionRow>): SessionRow | undefined {
	const parent = byId.get(row.info.parent ?? "");
	for (let above = parent, steps = 0; above; above = byId.get(above.info.parent ?? "")) {
		if (above === row || ++steps > byId.size) return undefined;
	}
	return parent;
}

/** The sessions as they stand in the view, from the top down. */
export function inOrder(rows: Row[]): SessionInfo[] {
	return rows.flatMap((row) => (row.type === "session" ? [row.info, ...inOrder(row.rows)] : inOrder(row.rows)));
}

export function ago(at: number, now = Date.now()): string {
	const minutes = Math.max(0, now - at) / 60_000;
	if (minutes < 1) return "now";
	if (minutes < 60) return `${Math.floor(minutes)} min`;
	if (minutes < 24 * 60) return `${Math.floor(minutes / 60)} h`;
	return `${Math.floor(minutes / 60 / 24)} d`;
}

const LOCAL = /^(localhost|127\.|10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.|\[|[^.]+$|.*\.(local|lan)$)/;
const FAMILIES: [RegExp, string][] = [
	[/omni/, "omni"], [/anthropic|claude/, "claude"], [/openrouter/, "openrouter"], [/openai|azure/, "openai"], [/google|gemini|vertex/, "gemini"],
];

/** The icon a provider is shown with: `icons/<name>.svg`. */
export function iconOf(provider: Provider, known: KnownProvider | undefined): string {
	const family = FAMILIES.find(([words]) => words.test(provider.known))?.[1];
	if (family) return family;
	const url = provider.values.url ?? "";
	return known?.local || (URL.canParse(url) && LOCAL.test(new URL(url).hostname)) ? "local" : "cloud";
}
