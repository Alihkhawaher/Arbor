/** The side bar: the main screens, the projects with their sessions, and the small icons. Beside every screen in a browser, and all of Arbor's side bar in VS Code. */

import type { Project, SessionInfo } from "../../api";
import { ChevronDown, ChevronRight, Clock, Folder, FolderPlus, MoreHorizontal, Plus, Search, Square, Terminal, X, Zap } from "../../view/icons";
import { Finder } from "../../view/search";
import { formOf, keepForm } from "../kept";
import { titlesOf } from "../models";
import { Button, IconButton } from "../parts/button";
import { Field } from "../parts/field";
import { giveKeys } from "../parts/keys";
import { Mark } from "../parts/mark";
import { Menu, MenuButton, type MenuItems } from "../parts/menu";
import { ProviderIcon } from "../parts/provider-icon";
import { Sure } from "../parts/sheet";
import { Tree } from "../parts/tree";
import { arbor, begun, firstProjects, front, go, place, run, sessions, useAsked, useClock } from "../program";
import { stateOf } from "../session/items";
import { type Asked, NewProject, Rename, SessionAsked, sessionItems } from "../session/session";
import { type Child, useEffect, useLayoutEffect, useMemo, useRef, useState } from "../view";
import { Bell } from "./notices";
import { foundRows, type Hand, iconOf, rowsOf, sameRows, type SideRow } from "./rows";
import { Small, Top, Waiting } from "./top";

/** In a browser for every tab of it, in VS Code for its window. */
const KEY = "arbor.side";
function handOf(): Hand {
	try {
		return (begun.where === "browser" ? JSON.parse(localStorage.getItem(KEY) ?? "null") : formOf<Hand>(KEY)) ?? {};
	} catch {
		return {};
	}
}
function keepHand(hand: Hand): void {
	if (begun.where !== "browser") return keepForm(KEY, Object.keys(hand).length ? hand : null);
	try {
		localStorage.setItem(KEY, JSON.stringify(hand));
	} catch {} // A browser may refuse: then it is as at first after the next start.
}
/** The schedules under their line: folded by hand alone. */
const DUE = "due";

const infoOf = (id: string) => sessions.value.find((info) => info.id === id);
/** All sub sessions of one, also theirs. */
const insideOf = (id: string): SessionInfo[] => sessions.value.filter(({ parent }) => parent === id).flatMap((info) => [info, ...insideOf(info.id)]);
/** What was given, or why nothing was: a file that can't be read is named over the rows until it is mended, and takes no session away. */
const told = <T,>(asking: Promise<T>) => asking.then((value) => ({ value, why: "" }), (error) => ({ value: undefined, why: error instanceof Error ? error.message : String(error) }));
async function lookAtExample(): Promise<void> {
	const found = (await arbor.backend.templates()).find(({ recorded }) => recorded);
	if (!found) throw new Error("The example isn't there.");
	go({ page: "chat", session: (await arbor.backend.useTemplate(found.id, true)).id });
}
const openLog = (path: string) => void run(arbor.shell.openFile(path, null));

/** The last one that was there. */
function useLast<T>(value: T | undefined): T | undefined {
	const last = useRef(value);
	if (value !== undefined) last.current = value;
	return last.current;
}

export function Sessions() {
	const all = sessions.use();
	const now = useClock(true, 60_000);
	const here = place.use();
	const before = front.use();
	const at = begun.where === "browser" ? here : before;
	const [asked1] = useAsked(() => told(arbor.backend.projects()), [], "projects");
	const [asked2] = useAsked(() => told(Promise.all([arbor.backend.providers(), arbor.backend.knownProviders()])), [], "providers");
	// Those that were known stay while their file can't be read.
	const projects = useLast(asked1?.value) ?? firstProjects;
	const providers = useLast(asked2?.value);
	const icons = useMemo(() => new Map(providers?.[0].map((one) => [one.id, iconOf(one, providers[1])])), [providers]);
	const titles = useMemo(() => titlesOf(providers?.[0] ?? []), [providers]);
	const [words, setWords] = useState("");
	const [hand, setHand] = useState(handOf);
	const [menu, setMenu] = useState<{ row: SideRow; at: Element | { x: number; y: number } } | null>(null);
	const [asked, setAsked] = useState<{ what: Asked; info: SessionInfo } | { what: "rename" | "remove"; project: Project } | { folder: string } | null>(null);
	const close = () => setAsked(null);
	const finder = useMemo(() => new Finder(all, ({ title }) => title), [all]);
	const found = words.trim() ? finder.search(words).map(({ item }) => item) : null;
	const on = at?.page === "chat" ? at.session : null;
	const drawn = useRef(new Map<string, { says: string; row: SideRow }>()).current;
	const rows = sameRows(found ? foundRows(found, { icons, titles, now }) : rowsOf(all, projects ?? [], { on, hand, icons, titles, now }), drawn);

	const fold = (id: string, open: boolean) => {
		// What is again as it was at first goes by itself from then on. What is gone needs no place.
		const lives = projects && new Set(["", DUE, ...all.map((info) => info.id), ...projects.map((project) => project.id)]);
		const rest = Object.entries(hand).filter(([key]) => key !== id && (!lives || lives.has(key.slice(key.lastIndexOf(":") + 1))));
		const next = Object.fromEntries(id in hand ? rest : [...rest, [id, open]]);
		setHand(next);
		keepHand(next);
	};
	const press = (row: SideRow) => {
		if (row.type === "session") go({ page: "chat", session: row.session });
		else if (row.type === "job") {
			const log = infoOf(row.session)?.jobs.find(({ id }) => id === row.job)?.log;
			if (log) openLog(log);
			else go({ page: "chat", session: row.session });
		} else if (row.type === "older") fold(row.id, !hand[row.id]);
		else if (row.open !== undefined) fold(row.id, !row.open);
	};
	const projectOf = (id: string | null) => projects?.find((project) => project.id === id);
	const items = (row: SideRow): MenuItems => {
		if (row.type === "session") {
			const info = infoOf(row.session);
			return info ? sessionItems(info, (what) => setAsked({ what, info })) : [];
		}
		if (row.type === "job") {
			const log = infoOf(row.session)?.jobs.find(({ id }) => id === row.job)?.log;
			return [log ? { label: "Open its output", onPick: () => openLog(log) } : null, { label: row.kind === "timer" ? "Take the timer away" : "Stop the command", risky: true, onPick: () => void run(arbor.backend.stopJob(row.session, row.job)) }];
		}
		const project = row.type === "project" && projectOf(row.project);
		if (!project) return [];
		return [
			{ label: "New session", onPick: () => go({ page: "chat", session: null, under: { project: project.id } }) },
			{ label: "Rename", keys: "F2", onPick: () => setAsked({ what: "rename", project }) },
			{ label: "Open its folder", onPick: () => void run(arbor.shell.openFile(project.folder, null)) },
			{ label: "Change its folder…", onPick: () => void run(arbor.shell.pickFolder().then((folder) => (folder ? arbor.backend.saveProject({ ...project, folder }) : null))) },
			{ label: "Look for private things", onPick: () => go({ page: "privacy", folder: project.folder }) },
			"-",
			{ label: "Remove the project", keys: "Del", risky: true, onPick: () => setAsked({ what: "remove", project }) },
		];
	};
	const key = (row: SideRow, pressed: string) => {
		if (row.type === "session") {
			const info = infoOf(row.session);
			if (info) setAsked({ what: pressed === "F2" ? "name" : "remove", info });
		} else if (row.type === "project") {
			const project = projectOf(row.project);
			if (project) setAsked({ what: pressed === "F2" ? "rename" : "remove", project });
		} else if (row.type === "job" && pressed === "Delete") void run(arbor.backend.stopJob(row.session, row.job));
	};

	/** What a row has beside its words. It is drawn again only when the row says something else, so it asks for the rest when it is pressed. */
	// In VS Code it has the side bar's own colours.
	useLayoutEffect(() => {
		if (begun.where === "vscode") document.body.dataset.place = "side";
	}, []);
	// VS Code's "Focus on Arbor" gives the window the keyboard, and no element of it. A press gives it to what is pressed, and nothing may move before.
	// The window has it only after that press, by which a chat may open that has it at once.
	useEffect(() => {
		if (begun.where !== "vscode") return;
		const leaves = new AbortController(), { signal } = leaves;
		let timer: ReturnType<typeof setTimeout> | undefined, pressed = -Infinity;
		const ends = () => clearTimeout(timer);
		const lands = () => document.activeElement === document.body && giveKeys(document.querySelector<HTMLElement>('.tree > [tabindex="0"]') ?? document.querySelector<HTMLElement>(".side-head input"));
		addEventListener("focus", ({ timeStamp }) => (ends(), timeStamp - pressed > 500 && (timer = setTimeout(lands, 100))), { signal });
		addEventListener("blur", ends, { signal });
		addEventListener("pointerdown", ({ timeStamp }) => (ends(), (pressed = timeStamp)), { signal, capture: true });
		return () => (ends(), leaves.abort());
	}, []);
	const latest = useRef(items);
	latest.current = items;
	const draw = useRef((row: SideRow): Child => {
		const more = <MenuButton icon={<MoreHorizontal size={16} />} label={`More for ${row.name}`} items={() => latest.current(row)} />;
		const folds = row.open !== undefined && <span className={row.open ? "fold" : "fold closed"}>{row.open ? <ChevronDown size={12} /> : <ChevronRight size={12} />}</span>;
		const title = <bdi className="title cut" data-tip={"tip" in row ? row.tip : undefined}>{row.name}</bdi>;
		if (row.type === "older") return <><span className="lead" /><span className="quiet">{row.name}</span></>;
		if (row.type === "project") {
			return (
				<>
					<span className="lead">{row.project !== null && <Folder size={14} />}</span>{title}{folds}
					{row.waits + row.works > 0 && <span className="end"><Waiting short waits={row.waits} works={row.works} among={() => sessions.value.filter(({ project }) => (project ?? null) === row.project)} /></span>}
					{row.project !== null && <span className="acts"><IconButton icon={<Plus size={16} />} label={`New session in ${row.name}`} onPress={() => go({ page: "chat", session: null, under: { project: row.project as string } })} />{more}</span>}
				</>
			);
		}
		const state = row.type === "session" ? stateOf(row.state) : undefined;
		return (
			<>
				<span className="lead">{row.type === "job" ? (row.waits ? <Mark state="waits" /> : row.kind === "timer" ? <Clock size={14} /> : <Terminal size={14} />) : state && <Mark state={state} />}</span>{title}{folds}
				<span className="end">
					{row.type === "session" && (
						<>
							{row.waits + row.works > 0 && <Waiting short waits={row.waits} works={row.works} among={() => insideOf(row.session)} />}
							{row.bypass && <span className="small-sign"><Zap size={12} /></span>}
							{row.icon && <span className="small-sign"><ProviderIcon of={row.icon} size={12} /></span>}
						</>
					)}
					{row.type === "session" && row.want ? <span className="wants">{row.want}</span> : !(row.type === "session" && row.waits) && <span className="number">{row.end}</span>}
				</span>
				<span className="acts">
					{row.type === "session" && row.state === "working" && <IconButton icon={<Square size={14} />} label="Stop" onPress={() => void run(arbor.backend.stop(row.session))} />}
					{row.type === "job" && <IconButton icon={<X size={14} />} label={row.kind === "timer" ? "Take the timer away" : "Stop the command"} onPress={() => void run(arbor.backend.stopJob(row.session, row.job))} />}
					{more}
				</span>
			</>
		);
	}).current;

	const add = async () => {
		const folder = await arbor.shell.pickFolder();
		if (folder) setAsked({ folder });
	};
	const count = (state: SessionInfo["state"]) => all.filter((info) => info.state === state).length;
	return (
		<nav className="sessions" aria-label="Arbor">
			<div className="side-head">
				<Field value={words} onChange={setWords} label="Find a session" placeholder="Find a session" icon={<Search size={16} />} onEnter={() => rows.length > 0 && found && press(rows[0])} />
				<Bell />
			</div>
			<div className="scrolls">
				{!found && (
					<>
						<Top at={at} now={now} folded={hand[DUE] !== undefined} onFold={() => fold(DUE, false)} />
						<div className="title-line"><h2>Projects</h2><IconButton icon={<FolderPlus size={16} />} label="New project" onPress={() => void run(add())} /></div>
						<Waiting waits={count("waitsForYou")} works={count("working")} among={() => sessions.value} />
					</>
				)}
				{[asked1?.why, asked2?.why].filter(Boolean).map((why) => <p key={why} className="trouble" role="alert">{why}</p>)}
				{(projects || asked1) && (
					<Tree
						rows={rows} label={found ? "Found sessions" : "Projects and sessions"} on={on && `s:${on}`} draw={draw} onPress={press} onFold={(row) => fold(row.id, !row.open)} onKey={key}
						onMenu={(row, event) => {
							event.preventDefault();
							if (row.type !== "older") setMenu({ row, at: event.clientX || event.clientY ? { x: event.clientX, y: event.clientY } : (event.target as Element) });
						}}
					/>
				)}
				{!all.length && (
					<div className="none">
						<p className="quiet">No session yet. Before a model is set up, a finished one can be read.</p>
						<Button onPress={() => go({ page: "chat", session: null })}>New session</Button>
						<Button kind="plain" onPress={() => void run(lookAtExample())}>Look at the example</Button>
					</div>
				)}
				{found?.length === 0 && all.length > 0 && <p className="quiet">No session has this name. <Button kind="plain" onPress={() => go({ page: "memory" })}>Look inside them</Button></p>}
			</div>
			<Small at={at} />
			{menu && items(menu.row).length > 0 && <Menu items={items(menu.row)} at={menu.at} label={menu.row.name} onClose={() => setMenu(null)} />}
			{asked && "folder" in asked && <NewProject folder={asked.folder} onClose={close} />}
			{asked && "info" in asked && <SessionAsked {...asked} onClose={close} />}
			{asked && "project" in asked && (asked.what === "rename" ? (
				<Rename title="The project's name" name={asked.project.name} onClose={close} onName={(name) => arbor.backend.saveProject({ ...asked.project, name })} />
			) : (
				<Sure title={`Remove “${asked.project.name}”?`} does="Remove" onClose={close} onYes={() => void run(arbor.backend.removeProject(asked.project.id))}>Its sessions stay, outside any project. Its folder is not touched.</Sure>
			))}
		</nav>
	);
}
