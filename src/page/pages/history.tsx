/** What was done, in all sessions and by the user: files, commands, settings, what left this computer. Each change with before and after, and a way back. */

import type { Changed, ChangedKind, HistoryRow } from "../../api";
import { Brain, ChevronRight, Clock, FlaskConical, Globe, Image, Info, MessageSquare, MoreHorizontal, Pencil, Plug, RotateCcw, Search, Settings, Terminal, Zap } from "../../view/icons";
import { Button } from "../parts/button";
import { Choice } from "../parts/choice";
import { Field } from "../parts/field";
import { FileIcon, kindOf } from "../parts/file-icon";
import { MenuButton } from "../parts/menu";
import { Sheet, Sure } from "../parts/sheet";
import { Path } from "../parts/turn";
import { arbor, go, run, say, sessions, useAsked, useSession } from "../program";
import { nameOf, seen } from "../say";
import { Counts, SessionLink } from "../session/items";
import { Change } from "../text/text";
import { unified } from "../text/compare";
import { type Child, names, useEffect, useRef, useState } from "../view";
import { useChanges } from "./memory";

type About = Parameters<typeof arbor.history.list>[0];
const KINDS: [kind: ChangedKind, name: string][] = [
	["file", "Files"], ["skill", "Skills"], ["rules", "Rules"], ["hooks", "Hooks"], ["connector", "Connectors"], ["server", "MCP servers"], ["memory", "Memory"], ["schedule", "Schedules"], ["setting", "Settings"],
];
const WHAT: { value: string; label: string; about: About }[] = [
	{ value: "", label: "Everything", about: {} }, { value: "changes", label: "All changes", about: { only: "changes" } },
	...KINDS.map(([kind, label]) => ({ value: kind as string, label, about: { kind } })),
	{ value: "commands", label: "Commands", about: { only: "commands" } }, { value: "left", label: "Left this computer", about: { only: "left" } },
];
const WHO: { value: "" | "sessions" | "user"; label: string }[] = [{ value: "", label: "Anyone" }, { value: "sessions", label: "The sessions" }, { value: "user", label: "You" }];
const BY: Record<HistoryRow["by"], [short: string, whole: string]> = {
	user: ["you allowed it", "You, just then"], earlier: ["allowed before", "Your earlier “Don't ask again”"], setting: ["by your settings", "Your settings"], bypass: ["in Bypass", "Bypass"], itself: ["", ""],
};
const ICONS: Record<string, Child> = {
	edit: <Pencil size={14} />, command: <Terminal size={14} />, web: <Globe size={14} />, browser: <Globe size={14} />, mcp: <Plug size={14} />, connector: <Plug size={14} />, media: <Image size={14} />, memory: <Brain size={14} />,
	session: <MessageSquare size={14} />, back: <RotateCcw size={14} />, own: <Settings size={14} />,
	skill: <FlaskConical size={14} />, rules: <Info size={14} />, hooks: <Zap size={14} />, server: <Plug size={14} />, schedule: <Clock size={14} />, setting: <Settings size={14} />,
};
const isUser = ({ kind }: HistoryRow) => kind === "back" || kind === "own";

/** The days of what is there, the newest first, each with its rows. */
export function daysOf<T extends { at: number }>(rows: readonly T[], now = Date.now()): { day: string; rows: T[] }[] {
	const start = (at: number) => new Date(at).setHours(0, 0, 0, 0);
	const days: { day: string; from: number; rows: T[] }[] = [];
	for (const row of rows) {
		const from = start(row.at);
		const ago = Math.round((start(now) - from) / 86_400_000);
		const year = new Date(from).getFullYear() === new Date(now).getFullYear() ? undefined : "numeric";
		if (days.at(-1)?.from !== from) days.push({ from, day: ago === 0 ? "Today" : ago === 1 ? "Yesterday" : new Date(from).toLocaleDateString("en-GB", { weekday: "long", day: "numeric", month: "long", year }), rows: [] });
		days.at(-1)!.rows.push(row);
	}
	return days.map(({ day, rows }) => ({ day, rows }));
}
/** Rows of a day, and in it those of one session that follow each other. */
export const groupsOf = (rows: readonly HistoryRow[], now = Date.now()): { day: string; parts: HistoryRow[][] }[] =>
	daysOf(rows, now).map(({ day, rows }) => {
		const parts: HistoryRow[][] = [];
		for (const row of rows) parts.at(-1)?.[0].session === row.session ? parts.at(-1)!.push(row) : parts.push([row]);
		return { day, parts };
	});

/** The first page anew, in front of what is there already: a row that is written stays as it is. Without one in common the new page counts alone. */
export function joined(before: readonly HistoryRow[], fresh: readonly HistoryRow[]): HistoryRow[] {
	const at = fresh.findIndex(({ id }) => id === before[0]?.id);
	return at < 0 ? [...fresh] : [...fresh.slice(0, at), ...before];
}

export function HistoryScreen({ session }: { session?: string }) {
	const changes = useChanges("history");
	const [projects = []] = useAsked(() => arbor.backend.projects(), [], "projects");
	const [words, setWords] = useState("");
	const [project, setProject] = useState("");
	const [what, setWhat] = useState("");
	const [who, setWho] = useState<(typeof WHO)[number]["value"]>("");
	const [{ rows, more }, setRows] = useState<{ rows: HistoryRow[] | null; more: boolean }>({ rows: null, more: false });
	/** Null: all of it. */
	const [forget, setForget] = useState<{ session: string | null; title: string } | null>(null);
	const last = useRef(0);
	const look = async (how: "anew" | "news" | "more") => {
		const own = ++last.current;
		const about: About = { ...WHAT.find(({ value }) => value === what)?.about, ...(words.trim() && { words: words.trim() }), ...(project && { project }), ...(session && { session }), ...(who && { who }) };
		try {
			const page = await arbor.history.list(about, how === "more" ? (rows?.at(-1)?.id ?? null) : null);
			if (own !== last.current) return;
			setRows(({ rows: before, more }) => {
				if (how === "more") return { rows: [...(before ?? []), ...page.rows], more: page.more };
				const all = how === "news" && before ? joined(before, page.rows) : page.rows;
				return { rows: all, more: all.length > page.rows.length ? more : page.more };
			});
		} catch (error) {
			if (own === last.current) say(error);
		}
	};
	useEffect(() => {
		const timer = setTimeout(() => void look("anew"), words ? 200 : 0);
		return () => clearTimeout(timer);
	}, [words, project, what, who, session]);
	useEffect(() => void (changes && look("news")), [changes]);
	const known = sessions.use();
	const title = session && (known.find(({ id }) => id === session)?.title ?? rows?.[0]?.title ?? "one session");
	return (
		<Sheet
			title="History" about={title ? <>What was done in <bdi>{title}</bdi>.</> : "What was done in all sessions, and what you changed in Arbor. What only reads isn't here."}
			end={<>
				{session && <Button onPress={() => go({ page: "history" }, true)}>Of all sessions</Button>}
				<MenuButton icon={<MoreHorizontal size={16} />} label="More" items={[{ label: session ? "Forget this session's history" : "Forget the whole history", risky: true, onPick: () => setForget({ session: session ?? null, title: title ?? "" }) }]} />
			</>}
		>
			<div className="look-for">
				<Field value={words} onChange={setWords} label="Search in the history" placeholder="A file, a command, a place" icon={<Search size={16} />} autoFocus />
				<Choice label="What" value={what} onChange={setWhat} options={WHAT.map(({ value, label }) => ({ value, label }))} />
				<Choice label="Who" value={who} onChange={setWho} options={WHO} />
				{!session && projects.length > 0 && <Choice label="Project" value={project} onChange={setProject} options={[{ value: "", label: "Every project" }, ...projects.map(({ id, name }) => ({ value: id, label: name }))]} />}
			</div>
			{rows && groupsOf(rows).map(({ day, parts }) => (
				<section key={day} className="history" aria-label={day}>
					<h2>{day}</h2>
					{parts.map((part) => (
						<div key={part.at(-1)?.id} role="group" aria-label={part[0].title || "You"}>
							{!session && (
								<div className="line-row">
									<span className="cut">{part[0].session === null ? "You" : known.some(({ id }) => id === part[0].session) ? <SessionLink id={part[0].session} /> : <bdi>{part[0].title}</bdi>}</span>
									<span className="quiet cut">{projects.find(({ id }) => id === part[0].project)?.name}</span>
									{part[0].session !== null && <MenuButton icon={<MoreHorizontal size={14} />} label={`More of ${part[0].title}`} items={[
										{ label: "Only this session", onPick: () => go({ page: "history", session: part[0].session as string }, true) },
										{ label: "Forget this session's history", risky: true, onPick: () => setForget({ session: part[0].session, title: part[0].title }) },
									]} />}
								</div>
							)}
							{part.map((row) => <Done key={row.id} row={row} there={known.some(({ id }) => id === row.session)} />)}
						</div>
					))}
				</section>
			))}
			{rows?.length === 0 && <p className="quiet">{words || project || what || who ? "Nothing here fits this." : "Nothing yet. What your sessions change, run and send will be here."}</p>}
			{more && <Button kind="plain" onPress={() => void look("more")}>Older ones</Button>}
			{forget && (
				<Sure title={forget.session ? `Forget the history of “${forget.title}”?` : "Forget the whole history?"} does="Forget" onClose={() => setForget(null)} onYes={() => void run(arbor.history.forget(forget.session).then(() => look("anew")))}>
					These lines go for good, and with them the way to bring single changes back. The files, the sessions and what was changed stay as they are.
				</Sure>
			)}
		</Sheet>
	);
}

/** One thing that was done. A press shows all that is known of it. */
function Done({ row, there }: { row: HistoryRow; there: boolean }) {
	const [open, setOpen] = useState(false);
	const { changed, more, to, secrets, state } = row;
	const sum = changed.reduce((all, { added, removed }) => ({ added: all.added + added, removed: all.removed + removed }), { added: 0, removed: 0 });
	const by = isUser(row) ? "by you" : BY[row.by][0];
	const what = seen(row.what);
	const letters = row.kind === "command" && !changed.length ? "mono" : undefined;
	const facts: [string, Child, string?][] = [
		["What", what.length > 60 && what, letters], ["How it ended", state !== "done" && `It ${state === "failed" ? "failed" : "was stopped"}. A part of it may have been done.`],
		isUser(row) ? ["Done by", "You"] : ["Allowed by", BY[row.by][1]], ["Sent to", seen(to.join(", "))], ["From the vault", seen(secrets.join(", "))],
	];
	return (
		<div className="done">
			<button type="button" className="line-row" aria-expanded={open} onClick={() => setOpen(!open)}>
				<span className="number">{new Date(row.at).toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit" })}</span>
				<span className="lead">{ICONS[row.kind]}</span>
				<span className={names("cut", letters)} data-tip={what}><bdi>{what.split("\n")[0]}</bdi></span>
				{state !== "done" && <span className={state === "failed" ? "bad" : "quiet"}>{state}</span>}
				{to.length > 0 && <span className="quiet cut to">→ {seen(to.join(", "))}</span>}
				<ChevronRight size={14} className="fold" />
				<span className="end"><Counts {...sum} /></span>
				<span className="quiet by">{by}</span>
			</button>
			{open && (
				<div className="opened-row">
					<dl>{facts.map(([name, fact, letters]) => fact && [<dt key={name}>{name}</dt>, <dd key={`${name} is`} className={letters}>{fact}</dd>])}</dl>
					{changed.map((one, at) => <One key={at} row={row} at={at} one={one} alone={changed.length === 1} />)}
					{more > 0 && <p className="quiet">And {more.toLocaleString("en")} more.</p>}
					{there && row.session && <Button kind="plain" icon={<MessageSquare size={14} />} onPress={() => go({ page: "chat", session: row.session, item: row.item })}>Show it in its session</Button>}
				</div>
			)}
		</div>
	);
}

/** One of what was changed: before and after, and the way back. Asked for only when it is opened. */
function One({ row, at, one, alone }: { row: HistoryRow; at: number; one: Changed; alone: boolean }) {
	const [open, setOpen] = useState(alone);
	const kind = KINDS.find(([kind]) => kind === one.kind)?.[1] ?? "Other";
	const name = seen(one.name);
	return (
		<div className="done">
			<button type="button" className="line-row" aria-expanded={open} onClick={() => setOpen(!open)}>
				<span className="lead">{one.kind === "file" ? <FileIcon kind={kindOf(nameOf(one.name))} /> : (ICONS[one.kind] ?? <Info size={14} />)}</span>
				{one.kind === "file" ? <Path>{name}</Path> : <span className="cut"><bdi>{name}</bdi> <span className="quiet">{kind}{one.path && `, ${seen(nameOf(one.path))}`}</span></span>}
				{one.state !== "changed" && <span className="quiet">{one.state}</span>}
				<ChevronRight size={14} className="fold" />
				<span className="end"><Counts {...one} /></span>
			</button>
			{open && <Back row={row} at={at} one={one} />}
		</div>
	);
}

function Back({ row: { id, session }, at, one }: { row: HistoryRow; at: number; one: Changed }) {
	// Nothing is brought back while the session works: what it says then doesn't hold when the turn is over.
	const [way] = useAsked(() => arbor.history.look(id, at), [id, at, useSession(session)?.state], "history");
	const [sent, setSent] = useState(false);
	const bring = () => (setSent(true), void run(arbor.history.bringBack(id, at)).then(() => setSent(false)));
	if (!way) return null;
	const files = unified(way.change);
	return (
		<div className="opened-row">
			{files.map(({ lines }, index) => <Change key={index} path={one.path ?? one.name} lines={lines} />)}
			{!files.length && <p className="quiet">{way.change ? <span className="output">{seen(way.change)}</span> : "What was in it isn't known."}</p>}
			<div className="buttons">{way.can && <Button icon={<RotateCcw size={14} />} disabled={sent} onPress={bring}>Bring it back</Button>}<span className="quiet">{way.says}</span></div>
		</div>
	);
}
