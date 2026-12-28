/** What happened while the user looked at something else: behind the bell, and all of it on a page of its own. */

import type { Notice, NoticeKind, Place } from "../../api";
import { Bell as BellIcon, CheckCheck, Clock, Info, Search } from "../../view/icons";
import { Button, IconButton } from "../parts/button";
import { Choice } from "../parts/choice";
import { Field, Segments } from "../parts/field";
import { Float } from "../parts/float";
import { Mark } from "../parts/mark";
import { List, Row } from "../parts/row";
import { Sheet } from "../parts/sheet";
import { arbor, go, run, say, sessions, useAsked, useSession } from "../program";
import { ago, seen, since } from "../say";
import { type Child, useEffect, useRef, useState } from "../view";
import { daysOf } from "./history";

const KINDS: Record<NoticeKind, [name: string, icon: Child]> = {
	waits: ["Waits for you", <Mark state="waits" />], failed: ["Sessions that failed", <Mark state="failed" />], schedule: ["Schedules that failed", <Clock size={14} />],
	done: ["Finished", <Mark state="done" />], news: ["New versions", <Info size={14} />],
};

/** Where it can be seen or mended. */
const placeOf = ({ kind, session }: Notice): Place => (kind === "news" ? { page: "news" } : session ? { page: "chat", session } : { page: "schedules" });

/** `time`: at the end, where it doesn't stand over the row already. `onGo`: it was pressed. */
function One({ row, fresh, time, onGo }: { row: Notice; fresh: boolean; time: string; onGo?: () => void }) {
	const press = () => {
		if (!row.seen) void run(arbor.notices.seen({ ids: [row.id] }));
		onGo?.();
		go(placeOf(row));
	};
	const often = row.count > 1 && `${row.count.toLocaleString("en")} times, first ${since(row.since)}`;
	return (
		<div className={fresh ? "told fresh" : "told"}>
			<Row title={row.title} lead={KINDS[row.kind][1]} end={time} onPress={press} detail={<><bdi>{seen(row.text)}</bdi>{often && <span>{often}</span>}</>} />
		</div>
	);
}

/** Always in sight, with the number of what is new. What it shows has been seen from then on, and stays there until it is settled. */
export function Bell() {
	const [list] = useAsked(() => arbor.notices.list({ open: true }, null), [], "notices");
	const [at, setAt] = useState<Element | null>(null);
	/** Those that were new as it was opened. */
	const [news, setNews] = useState<Set<string>>(new Set());
	const box = useRef<HTMLDivElement | null>(null);
	const { rows = [], fresh = 0 } = list ?? {};
	const unseen = at ? rows.filter((row) => !row.seen).map(({ id }) => id) : [];
	useEffect(() => {
		if (!unseen.length) return;
		setNews((before) => new Set([...before, ...unseen]));
		void run(arbor.notices.seen({ ids: unseen }));
	}, [unseen.join()]);
	useEffect(() => void (at && box.current?.querySelector<HTMLElement>(".row > button, .button")?.focus()), [at]);
	const close = () => (setAt(null), setNews(new Set()));
	const count = fresh > 99 ? "99+" : String(fresh);
	return (
		<span className="bell">
			<IconButton icon={<BellIcon size={16} />} label={fresh ? `Notifications, ${count} new` : "Notifications"} open={at !== null} onPress={(event) => (at ? close() : setAt(event.currentTarget as Element))} />
			{fresh > 0 && <i aria-hidden="true">{count}</i>}
			{at && (
				<Float at={at} end className="bell-list" onClose={close} role="dialog" aria-label="Notifications">
					<div ref={box}>
						{rows.length ? <List label="Notifications">{rows.map((row) => <One key={row.id} row={row} fresh={news.has(row.id) || !row.seen} time={ago(row.at)} onGo={close} />)}</List> : <p className="quiet">Nothing is open.</p>}
						<Button kind="plain" onPress={() => (close(), go({ page: "notices" }))}>See all</Button>
					</div>
				</Float>
			)}
		</span>
	);
}

/** A session that is in front of the user needs no bell. In front: this page has the keyboard. */
export function useLooked(session: string | null): void {
	const info = useSession(session);
	useEffect(() => {
		if (!session) return;
		const tell = () => document.hasFocus() && void arbor.notices.seen({ session }).catch(() => {});
		// The program hears of the end of a turn when the page does, and writes its line then.
		const timer = setTimeout(tell, 300);
		addEventListener("focus", tell);
		return () => (clearTimeout(timer), removeEventListener("focus", tell));
	}, [session, info?.state, info?.updated]);
}

const TIMES = [{ value: "", label: "Any time" }, { value: "1", label: "Today" }, { value: "7", label: "Last 7 days" }, { value: "30", label: "Last 30 days" }];
/** The first moment of the day so many days ago, today being one of them. */
export const dayBack = (days: number, now = Date.now()): number => {
	const day = new Date(now);
	return new Date(day.getFullYear(), day.getMonth(), day.getDate() - days + 1).getTime();
};

export function NoticesScreen() {
	const [projects = []] = useAsked(() => arbor.backend.projects(), [], "projects");
	const [words, setWords] = useState("");
	const [kind, setKind] = useState<NoticeKind | "">("");
	const [project, setProject] = useState("");
	const [time, setTime] = useState("");
	const [which, setWhich] = useState<"all" | "new">("all");
	const [{ rows, more, fresh }, setPage] = useState<{ rows: Notice[] | null; more: boolean; fresh: number }>({ rows: null, more: false, fresh: 0 });
	const known = sessions.use();
	const last = useRef(0);
	/** So many rows at least, as far as there are: an old one may have changed as well, so all that are shown are asked for again. */
	const look = async (least: number) => {
		const own = ++last.current;
		const about = { ...(words.trim() && { words: words.trim() }), ...(kind && { kind }), ...(project && { project }), ...(time && { since: dayBack(Number(time)) }), ...(which === "new" && { unseen: true }) };
		try {
			const all: Notice[] = [];
			for (let more = true, fresh = 0; more; ) {
				const page = await arbor.notices.list(about, all.at(-1)?.id ?? null);
				if (own !== last.current) return;
				all.push(...page.rows);
				[more, fresh] = [page.more && page.rows.length > 0, page.fresh];
				if (!more || all.length >= least) return setPage({ rows: all, more, fresh });
			}
		} catch (error) {
			if (own === last.current) say(error);
		}
	};
	const latest = useRef(() => {});
	latest.current = () => void look(rows?.length ?? 1);
	useEffect(() => {
		const timer = setTimeout(() => void look(1), words ? 200 : 0);
		return () => clearTimeout(timer);
	}, [words, kind, project, time, which]);
	useEffect(() => arbor.listen((event) => event.type === "changed" && event.what === "notices" && latest.current()), []);
	const nameOf = (row: Notice) => projects.find(({ id }) => id === (row.project ?? known.find(({ id }) => id === row.session)?.project))?.name;
	const chosen = words || kind || project || time || which === "new";
	return (
		<Sheet
			title="Notifications" about="What finished, failed or waited for you while you looked at something else."
			end={<Button icon={<CheckCheck size={16} />} disabled={!fresh} onPress={() => void run(arbor.notices.seen("all"))}>Mark all as seen</Button>}
		>
			<div className="look-for">
				<Field value={words} onChange={setWords} label="Search in the notifications" placeholder="A session, a schedule, a word" icon={<Search size={16} />} autoFocus />
				<Segments label="Which" value={which} onChange={setWhich} options={[{ value: "all", label: "All" }, { value: "new", label: "New" }]} />
				<Choice label="Kind" value={kind} onChange={setKind} options={[{ value: "" as const, label: "Every kind" }, ...(Object.keys(KINDS) as NoticeKind[]).map((value) => ({ value, label: KINDS[value][0] }))]} />
				{projects.length > 0 && <Choice label="Project" value={project} onChange={setProject} options={[{ value: "", label: "Every project" }, ...projects.map(({ id, name }) => ({ value: id, label: name }))]} />}
				<Choice label="Time" value={time} onChange={setTime} options={TIMES} />
			</div>
			{rows && daysOf(rows).map(({ day, rows }) => (
				<section key={day} aria-label={day}>
					<h2>{day}</h2>
					<List label={day}>
						{rows.map((row) => (
							<One key={row.id} row={row} fresh={!row.seen} time={[nameOf(row), row.settled && "settled", new Date(row.at).toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit" })].filter(Boolean).join(" · ")} />
						))}
					</List>
				</section>
			))}
			{rows?.length === 0 && <p className="quiet">{chosen ? "Nothing here fits this." : "Nothing yet. What finishes or fails while you look elsewhere will be here."}</p>}
			{more && <Button kind="plain" onPress={() => void look((rows?.length ?? 0) + 1)}>Older ones</Button>}
		</Sheet>
	);
}
