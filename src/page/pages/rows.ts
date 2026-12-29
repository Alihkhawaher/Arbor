/** The rows of the side bar under its list: projects, their sessions, and what those left running. Worked out from what the program tells alone. */

import { type Family, groupsOf, type Job, type KnownProvider, membersOf, type Project, type Provider, type SessionInfo } from "../../api";
import type { Twig } from "../parts/tree";
import { ago, seen, soon } from "../say";

/** All that is drawn of a row, and nothing else: a session that works changes many times a second, its row hardly ever. */
export type SideRow = Twig & (
	| { type: "project"; project: string | null; waits: number; works: number; tip?: string }
	/** `waits`: sub sessions that wait and aren't in sight. `works`: all that work. `tip`: what there is no room for. */
	| { type: "session"; session: string; state: SessionInfo["state"]; want: string; end: string; icon: string; bypass: boolean; waits: number; works: number; tip: string }
	| { type: "job"; session: string; job: string; kind: Job["kind"]; end: string; waits: boolean }
	| { type: "older" }
);
/** What was opened (true) or folded (false) by hand, by the row's id. */
export type Hand = Record<string, boolean>;

/** What a session wants of the user, in one word. */
const WANTS: Record<NonNullable<NonNullable<SessionInfo["now"]>["asks"]>, string> = { approval: "Allow", use: "Allow", question: "Asks", secret: "Needs" };
export const wantOf = ({ state, now }: SessionInfo): string => (state === "waitsForYou" && now?.asks ? WANTS[now.asks] : "");
const STATES: Record<SessionInfo["state"], string> = { idle: "", working: "works", waitsForYou: "waits for you", waitsForOthers: "waits for others", failed: "failed" };

/** So many sessions of a project stand there besides those that wait or work. */
const FIRST = 6;

interface Told { on?: string | null; hand?: Hand; icons?: ReadonlyMap<string, string>; titles?: ReadonlyMap<string, string>; now?: number }
/** `on`: the session in front, which is never hidden. `icons`: of each provider, by its id; `titles`: what it is called. */
export function rowsOf(all: readonly SessionInfo[], projects: readonly Project[], { on = null, hand = {}, icons = new Map(), titles = new Map(), now = Date.now() }: Told = {}): SideRow[] {
	const has = (one: Family): boolean => one.info.id === on || one.under.some(has);
	const iconOf = ({ model }: SessionInfo) => icons.get(model?.provider ?? "") ?? "";
	const differ = new Set(all.map(iconOf).filter(Boolean)).size > 1;
	type Part = { id: string; name: string; open?: boolean; says: (string | false)[]; own: object; under: () => Part[] };

	const job = (info: SessionInfo, { id, kind, title, since, until, waits }: Job): Part => {
		const end = waits ? "" : until ? soon(until, now) : ago(since, now);
		return { id: `j:${info.id}:${id}`, name: seen(title), says: [waits ? "waits for you" : kind === "timer" ? "timer" : "runs", end], own: { type: "job", session: info.id, job: id, kind, end, waits: !!waits }, under: () => [] };
	};
	const session = (one: Family): Part => {
		const { info, under } = one;
		const id = `s:${info.id}`;
		const parent = under.length > 0 || info.jobs.length > 0;
		const open = parent ? hand[id] ?? (has(one) || info.jobs.length > 0 || membersOf(under).some(({ state }) => state !== "idle")) : undefined;
		const want = wantOf(info);
		const end = info.state === "working" && info.usage?.writeSpeed ? `${Math.round(info.usage.writeSpeed)} t/s` : ago(info.updated, now);
		const icon = differ ? iconOf(info) : "";
		const name = info.title || "New session";
		const bypass = info.asking === "bypass" || !!info.keptBypass;
		const inside = membersOf(under);
		const waits = open ? 0 : inside.filter(({ state }) => state === "waitsForYou").length;
		const works = inside.filter(({ state }) => state === "working").length;
		const model = info.model && [info.model.model, titles.get(info.model.provider)].filter(Boolean).join(", ");
		return {
			id, name, open, says: [STATES[info.state], want, bypass && "bypass", differ && (info.model?.model ?? false), waits > 0 && `${waits} inside waiting for you`, works > 0 && `${works} inside working`, end],
			own: { type: "session", session: info.id, state: info.state, want, end, icon, bypass, waits, works, tip: [name, info.adviser ? "Adviser" : info.folder, model, bypass && (info.keptBypass ? "Bypass: not read from the vault yet" : "Bypass: it asks for nothing"), info.state !== "working" && `Last used ${new Date(info.updated).toLocaleString()}`].filter(Boolean).join("\n") },
			under: () => (open ? [...info.jobs.map((each) => job(info, each)), ...some(under, id)] : front(under)),
		};
	};
	/** In what is folded only the one in front is seen. */
	const front = (list: Family[]): Part[] => list.flatMap((one) => (one.info.id === on ? [session(one)] : front(one.under)));
	/** The first ones, and a row that opens the others. */
	const some = (list: Family[], of: string): Part[] => {
		const id = `o:${of}`;
		let room = FIRST;
		const first = list.filter((one) => one.rank > 0 || room-- > 0 || has(one));
		const rest = list.length - first.length;
		if (!rest) return list.map(session);
		const open = hand[id] ?? false;
		return [...(open ? list : first).map(session), { id, name: open ? "Show fewer" : `${rest} older`, says: [], own: { type: "older" }, under: () => [] }];
	};
	const group = (project: Project | null, list: Family[]): Part => {
		const id = `p:${project?.id ?? ""}`;
		const open = hand[id] ?? true;
		const [waits, works] = ["waitsForYou", "working"].map((what) => (open ? 0 : membersOf(list).filter(({ state }) => state === what).length));
		return {
			id, name: project?.name ?? (projects.length ? "No project" : "Sessions"), open: list.length ? open : undefined, says: ["project", waits > 0 && `${waits} waiting for you`, works > 0 && `${works} working`],
			own: { type: "project", project: project?.id ?? null, waits, works, tip: project?.folder }, under: () => (open ? some(list, id) : front(list)),
		};
	};

	const top = groupsOf(all, projects).map(({ project, families }) => group(project, families));
	const flat = (parts: Part[], level: number): SideRow[] => parts.flatMap(({ id, name, open, says, own, under }, index) => [
		{ id, name, open, level, at: index + 1, of: parts.length, words: [name, ...says].filter(Boolean).join(", "), ...own } as SideRow,
		...flat(under(), level + 1),
	]);
	return flat(top, 1);
}

/** The rows of what was searched for, without their projects. */
export const foundRows = (list: readonly SessionInfo[], told?: Told): SideRow[] =>
	list.map((info, index) => ({ ...rowsOf([{ ...info, jobs: [] }], [], told)[1], level: 1, at: index + 1, of: list.length }));

/** The rows as they were, where they say the same: those are not drawn again. */
export function sameRows(rows: SideRow[], before: Map<string, { says: string; row: SideRow }>): SideRow[] {
	const kept = new Map(before);
	before.clear();
	return rows.map((row) => {
		const says = JSON.stringify(row);
		const old = kept.get(row.id);
		const one = old?.says === says ? old : { says, row };
		before.set(row.id, one);
		return one.row;
	});
}

const FAMILIES: [RegExp, string][] = [[/omni/, "omni"], [/anthropic|claude/, "claude"], [/openrouter/, "openrouter"], [/openai|azure/, "openai"], [/google|gemini|vertex/, "gemini"]];
/** In the user's own network, as far as the address says it. */
const NEAR = /^(localhost|[\w-]+|.*\.(localhost|local|lan|internal|home\.arpa)|127\..*|10\..*|192\.168\..*|172\.(1[6-9]|2\d|3[01])\..*|\[(::1|f[cd].*|fe80.*)\])$/;
/** The icon that a provider is shown with. */
export function iconOf({ known, values }: Provider, all: readonly KnownProvider[]): string {
	const family = FAMILIES.find(([words]) => words.test(known))?.[1];
	if (family) return family;
	const url = values.url ?? "";
	return all.find(({ id }) => id === known)?.local || (URL.canParse(url) && NEAR.test(new URL(url).hostname)) ? "local" : "cloud";
}
