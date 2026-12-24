/** The order of the sessions, the same in every list and for "Next session". */

import type { Project, SessionInfo } from "./session";

/** A session with its sub sessions. It counts as the most urgent and the newest of them, so that nothing waits unseen. */
export interface Family { info: SessionInfo; under: Family[]; rank: number; at: number } // `rank`: 2 waits for the user, 1 works.
const rankOf = ({ state }: SessionInfo) => (state === "waitsForYou" ? 2 : Number(state === "working"));

/** What waits for the user is first, then what works, then what was used last. */
export function familiesOf(all: readonly SessionInfo[]): Family[] {
	const byId = new Map(all.map((info): [string, Family] => [info.id, { info, under: [], rank: rankOf(info), at: info.updated }]));
	const heads: Family[] = [];
	for (const one of byId.values()) {
		const parent = byId.get(one.info.parent ?? "");
		let above = parent;
		// Parents that lead back to itself: it stands by itself.
		for (let steps = 0; above && above !== one && steps < byId.size; steps++) above = byId.get(above.info.parent ?? "");
		(parent && !above ? parent.under : heads).push(one);
	}
	const settle = (list: Family[]): Family[] => {
		for (const one of list) for (const sub of settle(one.under)) [one.rank, one.at] = [Math.max(one.rank, sub.rank), Math.max(one.at, sub.at)];
		return list.sort((a, b) => b.rank - a.rank || b.at - a.at);
	};
	return settle(heads);
}

/** The projects by name, also those without a session, then what is in none. A sub session is where its parent is. */
export function groupsOf(all: readonly SessionInfo[], projects: readonly Project[]): { project: Project | null; families: Family[] }[] {
	const families = familiesOf(all);
	const known = new Set(projects.map(({ id }) => id));
	const loose = families.filter(({ info }) => !info.project || !known.has(info.project));
	const groups = projects.toSorted((a, b) => a.name.localeCompare(b.name)).map((project) => ({ project, families: families.filter(({ info }) => info.project === project.id) }));
	return loose.length ? [...groups, { project: null, families: loose }] : groups;
}

export const membersOf = (list: readonly Family[]): SessionInfo[] => list.flatMap(({ info, under }) => [info, ...membersOf(under)]);

/** All of them, from the top of the side bar to its end, whatever is folded there. */
export const inOrder = (all: readonly SessionInfo[], projects: readonly Project[]): SessionInfo[] => groupsOf(all, projects).flatMap(({ families }) => membersOf(families));
