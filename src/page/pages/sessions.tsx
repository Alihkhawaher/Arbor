/** All sessions by project, and the ways to the other screens: beside every screen in a browser, or a screen of its own. */

import type { Place, Project, SessionInfo } from "../../api";
import { Activity, Brain, Clock, FolderOpen, FolderLock, Globe, MoreHorizontal, Plug, Plus, Search, Settings } from "../../view/icons";
import { Finder } from "../../view/search";
import { Button, IconButton } from "../parts/button";
import { Field } from "../parts/field";
import { Mark } from "../parts/mark";
import { MenuButton, type MenuItems, useMenu } from "../parts/menu";
import { Group, List, Row } from "../parts/row";
import { Some, Sure } from "../parts/sheet";
import { arbor, go, place, run, sessions, useAsked } from "../program";
import { ago, nameOf } from "../say";
import { stateOf } from "../session/items";
import { Rename, useSessionMenu } from "../session/session";
import { type Child, useMemo, useState } from "../view";

const WAYS: [name: string, icon: Child, to: Place][] = [
	["Use of models", <Activity size={16} />, { page: "stats", session: null }],
	["Schedules", <Clock size={16} />, { page: "schedules" }],
	["Session memory", <Brain size={16} />, { page: "memory" }],
	["Browser", <Globe size={16} />, { page: "browser", id: null }],
	["Connectors", <Plug size={16} />, { page: "connectors" }],
	["Vault", <FolderLock size={16} />, { page: "vault" }],
	["Settings", <Settings size={16} />, { page: "settings", at: "" }],
];

/** What waits for the user comes first, then what was used last. */
export const inOrder = (list: SessionInfo[]): SessionInfo[] =>
	list.toSorted((a, b) => Number(b.state === "waitsForYou") - Number(a.state === "waitsForYou") || b.updated - a.updated);

function Line({ info, sub, on }: { info: SessionInfo; sub?: boolean; on: boolean }) {
	const { items, asked, rename } = useSessionMenu(info);
	const { open, menu } = useMenu(() => items, info.title);
	const state = stateOf(info.state);
	return (
		<>
			<Row
				title={info.title} lead={state ? <Mark state={state} /> : null} sub={sub} on={on} end={ago(info.updated)} onMenu={open}
				onPress={() => go({ page: "chat", session: info.id })} onRename={rename}
				acts={<MenuButton icon={<MoreHorizontal size={16} />} label="More" items={items} />}
			/>
			{menu}
			{asked}
		</>
	);
}

export function Sessions() {
	const all = sessions.use();
	const at = place.use();
	const [projects = []] = useAsked(() => arbor.backend.projects(), [], "projects");
	const [words, setWords] = useState("");
	const [open, setOpen] = useState<{ what: "rename" | "remove"; project: Project } | null>(null);
	const finder = useMemo(() => new Finder(all, ({ title }) => title), [all]);
	const on = at.page === "chat" ? at.session : null;
	const close = () => setOpen(null);

	const line = (info: SessionInfo) => <Line key={info.id} info={info} on={info.id === on} />;
	/** With its sub sessions while one of them has something to say, or is looked at. */
	const family = (info: SessionInfo): Child => {
		const subs = inOrder(all.filter(({ parent }) => parent === info.id));
		const looked = info.id === on || subs.some(({ id }) => id === on);
		return [line(info), ...subs.filter((sub) => looked || sub.state !== "idle").map((sub) => <Line key={sub.id} info={sub} sub on={sub.id === on} />)];
	};
	const heads = inOrder(all.filter(({ parent }) => !parent || !all.some(({ id }) => id === parent)));
	const known = new Set(projects.map(({ id }) => id));
	const loose = heads.filter(({ project }) => !project || !known.has(project));
	const add = async () => {
		const folder = await arbor.shell.pickFolder();
		if (folder) await arbor.backend.saveProject({ id: "", name: nameOf(folder), folder });
	};
	const more = (project: Project): MenuItems => [
		{ label: "New session", onPick: () => go({ page: "chat", session: null, under: { project: project.id } }) },
		{ label: "Rename", onPick: () => setOpen({ what: "rename", project }) },
		{ label: "Open its folder", onPick: () => void run(arbor.shell.openFile(project.folder, null)) },
		"-",
		{ label: "Remove the project", risky: true, onPick: () => setOpen({ what: "remove", project }) },
	];
	return (
		<nav className="sessions" aria-label="Sessions">
			<div className="top">
				<Button icon={<Plus size={16} />} onPress={() => go({ page: "chat", session: null })}>New session</Button>
				<IconButton icon={<FolderOpen size={16} />} label="Make a folder a project" onPress={() => void run(add())} />
			</div>
			<Field value={words} onChange={setWords} label="Find a session" placeholder="Find a session" icon={<Search size={16} />} />
			<div className="scrolls">
				<List label="Sessions">
					{words.trim() ? (
						<Some key={words} all={finder.search(words).map(({ item }) => item)} first={50} draw={line} />
					) : (
						<>
							{projects.map((project) => {
								const own = heads.filter((info) => info.project === project.id);
								return (
									<Group key={project.id} title={project.name} count={own.length} closed={false} acts={<MenuButton icon={<MoreHorizontal size={16} />} label={`More for ${project.name}`} items={more(project)} />}>
										<Some all={own} first={10} draw={family} />
									</Group>
								);
							})}
							{loose.length > 0 && <Group title={projects.length ? "No project" : "Sessions"} count={loose.length} closed={false}><Some all={loose} first={10} draw={family} /></Group>}
						</>
					)}
				</List>
				{!all.length && <p className="quiet">Your sessions will be here.</p>}
				{words.trim() && !finder.search(words).length && <p className="quiet">No session has this name. <Button kind="plain" onPress={() => go({ page: "memory" })}>Look inside them</Button></p>}
			</div>
			<List label="Arbor">{WAYS.map(([name, icon, to]) => <Row key={name} title={name} lead={icon} on={at.page === to.page} onPress={() => go(to)} />)}</List>
			{open?.what === "rename" && <Rename title="The project's name" name={open.project.name} onClose={close} onName={(name) => arbor.backend.saveProject({ ...open.project, name })} />}
			{open?.what === "remove" && (
				<Sure title={`Remove “${open.project.name}”?`} does="Remove" onClose={close} onYes={() => void run(arbor.backend.removeProject(open.project.id))}>Its sessions stay, outside any project. Its folder is not touched.</Sure>
			)}
		</nav>
	);
}
