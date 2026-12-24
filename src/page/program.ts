/** What every screen has: the program behind the page, the sessions, the place that is shown, and a line for what failed. */

import type { Event, First, Place, Program, Project, SessionInfo } from "../api";
import { useEffect, useRef, useState, useStore } from "./view";

/** A value that several parts show. */
export class Store<T> {
	private readonly drawn = new Set<() => void>();
	constructor(public value: T) {}
	set(value: T): void {
		this.value = value;
		for (const draw of [...this.drawn]) draw();
	}
	readonly subscribe = (draw: () => void) => {
		this.drawn.add(draw);
		return () => void this.drawn.delete(draw);
	};
	use = (): T => useStore(this.subscribe, () => this.value);
}

type Begun = Awaited<ReturnType<Program["shell"]["begin"]>>;
/** The program's calls: `arbor.backend.stop(id)`. Set before anything is drawn. */
export let arbor: Program;
export let begun: Begun;
export const place = new Store<Place>({ page: "chat", session: null });
export const sessions = new Store<SessionInfo[]>([]);
/** What the tab in front shows: told only to VS Code's side bar, which is a page beside it. */
export const front = new Store<Place | null>(null);
/** Said over the page until it is taken away: what failed, or what one should know. `stays`: what fails after it is only its result. */
export const notice = new Store<{ text: string; bad: boolean; stays?: boolean; act?: { label: string; run: () => void } } | null>(null);

/** An agent changed the user's rules or skills: a line in the corner, which goes by itself. Several that come close together are one. */
export const news = new Store<{ text: string; count: number; to: Place } | null>(null);
function hearNews({ session, text, item }: Extract<Event, { type: "notice" }>) {
	const count = (news.value?.count ?? 0) + 1;
	news.set(count === 1 ? { text, count, to: { page: "chat", session, item } } : { text: `${count} changes to your rules and skills.`, count, to: { page: "history" } });
}

export const say = (error: unknown) => notice.value?.stays || notice.set({ text: error instanceof Error ? error.message : String(error), bad: true });
/** Does something that can fail, says why, and gives whether it went well. */
export const run = (doing: Promise<unknown>): Promise<boolean> => doing.then(() => true, (error) => (say(error), false));

/** The projects as they came with the page, until the program has told them. */
export let firstProjects: Project[] | undefined;

/** Takes a program into use. Gives what ends it. With a list in the page it doesn't wait for the program: what that says then counts. */
export async function begin(program: Program): Promise<() => void> {
	arbor = program;
	const early: Event[] = [];
	let hear = (event: Event) => void early.push(event);
	const leave = program.listen((event) => hear(event));
	const page = globalThis as { arborFirst?: First };
	const { arborFirst: written } = page;
	delete page.arborFirst;
	const take = (now: Begun, list: SessionInfo[]) => {
		begun = now;
		sessions.set(list);
		if (now.front !== undefined) front.set(now.front);
	};
	if (written) {
		take(written.begun, written.sessions);
		firstProjects = written.projects;
		place.set(written.begun.place);
	}
	const told = Promise.all([program.shell.begin(), program.backend.sessions()]).then(([now, list]) => {
		const known = new Map(list.map((info) => [info.id, info]));
		hear = (event) => {
			if (event.type === "session") known.set(event.info.id, event.info);
			else if (event.type === "sessionGone") known.delete(event.session);
			else return void (event.type === "front" ? front.set(event.place) : event.type === "notice" && hearNews(event));
			sessions.set([...known.values()]);
		};
		take(now, list);
		early.forEach(hear);
		if (!written) place.set(now.place);
	});
	if (written) told.catch(say);
	else await told;
	return leave;
}

export const useSession = (id: string | null): SessionInfo | undefined => sessions.use().find((info) => info.id === id);

/** Goes to a place: in a browser here, in VS Code in a tab of its own. `here`: in this one in any case. */
export function go(to: Place, here = begun.where === "browser"): void {
	if (!here) return void run(arbor.shell.openPlace(to));
	place.set(to);
	void run(arbor.shell.shows(to));
}

type Changed = Extract<Event, { type: "changed" }>["what"];
/**
 * What the program answers; nothing until it does. Asked again when `about` changes, when the program says that `what` has
 * changed, and by the function beside it.
 */
export function useAsked<T>(ask: () => Promise<T>, about: unknown[] = [], what?: Changed): [answer: T | undefined, again: () => void] {
	const [answer, setAnswer] = useState<T | undefined>(undefined);
	const [times, setTimes] = useState(0);
	const last = useRef(0);
	const again = () => setTimes((before) => before + 1);
	useEffect(() => {
		// A slow answer to an earlier question must not take the place of a later one.
		const own = ++last.current;
		ask().then((given) => own === last.current && setAnswer(() => given), (error) => own === last.current && say(error));
		return () => void last.current++;
	}, [...about, times]);
	useEffect(() => (what ? arbor.listen((event) => event.type === "changed" && event.what === what && again()) : undefined), [what]);
	return [answer, again];
}

/** Draws again each second, or as often as `every` says, while `on`, for what counts time. */
export function useClock(on: boolean, every = 1000): number {
	const [now, setNow] = useState(Date.now());
	useEffect(() => {
		if (!on) return;
		const timer = setInterval(() => setNow(Date.now()), every);
		return () => clearInterval(timer);
	}, [on]);
	return on ? Math.max(now, Date.now()) : now;
}
