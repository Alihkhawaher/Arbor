/** The parts of the side bar around the projects: the list of the main screens, what waits or works, and the small icons under all of it. */

import type { Place, ScheduleInfo, SessionInfo } from "../../api";
import { Brain, ChartColumn, ChevronDown, ChevronRight, Clock, FolderOpen, Globe, History, Plug, Plus, Settings, Vault } from "../../view/icons";
import { IconButton } from "../parts/button";
import { useArrows } from "../parts/keys";
import { Mark } from "../parts/mark";
import { Menu } from "../parts/menu";
import { List, Row } from "../parts/row";
import { arbor, begun, go, sessions, useAsked } from "../program";
import { ago, soon } from "../say";
import { stateOf } from "../session/items";
import { type Child, useState } from "../view";
import { wantOf } from "./rows";

type Way = [name: string, icon: Child, to: Place];
const MAIN: Way[] = [
	["New session", <Plus size={16} />, { page: "chat", session: null }],
	["Schedules", <Clock size={16} />, { page: "schedules" }],
	["Browser", <Globe size={16} />, { page: "browser", id: null }],
	["Files", <FolderOpen size={16} />, { page: "files", folder: null }],
	["History", <History size={16} />, { page: "history" }],
];
const SMALL: Way[] = [
	["Settings", <Settings size={16} />, { page: "settings", at: "" }],
	["Vault", <Vault size={16} />, { page: "vault" }],
	["Connectors", <Plug size={16} />, { page: "connectors" }],
	["Session memory", <Brain size={16} />, { page: "memory" }],
	["Use of models", <ChartColumn size={16} />, { page: "stats", session: null }],
];
const isAt = (at: Place | null, to: Place) => at?.page === to.page && !("session" in at && at.session);

/** So many schedules stand under their line. */
const MOST = 4;
export interface Due { id: string; name: string; next: number | null; session: SessionInfo | null }
/** What runs now, then what comes next. */
export function dueOf(list: readonly ScheduleInfo[], all: readonly SessionInfo[]): Due[] {
	const runs = (id: string) => all.find(({ origin, state }) => origin.by === "schedule" && origin.id === id && state !== "idle" && state !== "failed") ?? null;
	return list.map(({ id, name, next }) => ({ id, name, next, session: runs(id) }))
		.filter(({ next, session }) => session || next !== null)
		.sort((a, b) => Number(!a.session) - Number(!b.session) || (a.next ?? 0) - (b.next ?? 0)).slice(0, MOST);
}
const whenOf = ({ next, session }: Due, now: number) => (session ? (session.state === "waitsForYou" ? "waits" : "runs now") : soon(next ?? 0, now));

/** `at`: what is shown now. `folded`: the schedules under their line, by hand. */
export function Top({ at, now, folded, onFold }: { at: Place | null; now: number; folded: boolean; onFold: () => void }) {
	const all = sessions.use();
	const [list = []] = useAsked(() => arbor.schedules.list(), [], "schedules");
	const due = dueOf(list, all);
	return (
		<div className="top">
			<List label="Arbor">
				{MAIN.map(([name, icon, to]) => {
					const dues = name === "Schedules" && due.length > 0;
					return [
						<Row
							key={name} title={name} lead={icon} on={isAt(at, to)} onPress={() => go(to)}
							end={dues && <>
								{folded && <span className={due[0].session ? "number more" : "number"}>{whenOf(due[0], now)}</span>}
								<IconButton icon={folded ? <ChevronRight size={14} /> : <ChevronDown size={14} />} label={folded ? "Show the next ones" : "Fold the next ones"} onPress={onFold} />
							</>}
						/>,
						dues && !folded && <div key="due" className="due" role="presentation">{due.map((one) => (
							<Row
								key={one.id} title={one.name} lead={one.session && <Mark state={stateOf(one.session.state) ?? "done"} />} end={<span className={one.session ? "number more" : "number"}>{whenOf(one, now)}</span>}
								onPress={() => go(one.session ? { page: "chat", session: one.session.id } : { page: "schedules" })}
							/>
						))}</div>,
					];
				})}
			</List>
		</div>
	);
}

/** Always in sight: one stop for the Tab key. At the end the version, which leads to what is new in it. */
export function Small({ at }: { at: Place | null }) {
	const [connectors = []] = useAsked(() => arbor.connectors.list(), [], "connectors");
	const waits = connectors.some(({ on, missing }) => on && missing.length > 0);
	return (
		<div className="icons" role="toolbar" aria-label="More of Arbor" {...useArrows("button", { across: true })}>
			{SMALL.map(([name, icon, to]) => <IconButton key={name} icon={icon} label={name} dot={name === "Connectors" && waits} on={isAt(at, to)} onPress={() => go(to)} />)}
			<button type="button" className="version-link" aria-label={`Arbor ${begun.version}: what's new`} data-tip="What's new" aria-current={at?.page === "news" ? "true" : undefined} onClick={() => go({ page: "news" })}>{begun.version}</button>
		</div>
	);
}

const SAID = [["waitsForYou", "waits", "waits", "wait", " for you"], ["working", "working", "works", "work", ""]] as const;
/**
 * How many wait and work: a press goes to the one, or lists them, the longest wait on top. `among`: the sessions it is about, asked at the press.
 * `short`: marks and numbers alone, and nothing where there is none.
 */
export function Waiting({ waits, works, among, short }: { waits: number; works: number; among: () => SessionInfo[]; short?: boolean }) {
	const [open, setOpen] = useState<{ at: Element; list: SessionInfo[]; label: string } | null>(null);
	const press = (at: Element, state: SessionInfo["state"], label: string) => {
		const list = among().filter((info) => info.state === state).sort((a, b) => (a.now?.since ?? a.updated) - (b.now?.since ?? b.updated));
		if (list.length === 1) go({ page: "chat", session: list[0].id });
		else if (list.length) setOpen({ at, list, label });
	};
	return (
		<div className="waiting">
			{!short && !waits && !works && <span className="quiet">Nothing waits for you</span>}
			{SAID.map(([state, mark, one, more, rest], index) => {
				const count = [waits, works][index];
				const word = count === 1 ? one : more;
				return count > 0 && (
					<button
						type="button" key={mark} className={mark} aria-label={`${count} ${word}${rest}`} data-tip={short ? `${count} ${word}${rest}` : undefined} aria-haspopup={count > 1 ? "menu" : undefined}
						onClick={(event) => press(event.currentTarget as Element, state, `${count} ${word}${rest}`)}
					>
						<Mark state={mark} />{short ? count : <span>{count} {word}<span className="wide">{rest}</span></span>}
					</button>
				);
			})}
			{open && (
				<Menu
					at={open.at} label={open.label} onClose={() => setOpen(null)}
					items={open.list.map((info) => ({ label: info.title, detail: [wantOf(info), info.now?.title].filter(Boolean).join(" "), icon: <Mark state={stateOf(info.state) ?? "done"} />, keys: ago(info.now?.since ?? info.updated), onPick: () => go({ page: "chat", session: info.id }) }))}
				/>
			)}
		</div>
	);
}
