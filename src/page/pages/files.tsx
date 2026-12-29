/** The files of this computer: the folders as a tree, what is in one as a list, and what one does with files everywhere. */

import type { FileEntry, GitMark, Moved } from "../../api";
import {
	ArrowDown, ArrowLeft, ArrowRight, ArrowUp, ChevronDown, ChevronRight, Copy, Cut, Drive, FilePlus, FolderPlus, Laptop, MessageSquare, Paste, Pencil, RefreshCw, Search, Trash2,
} from "../../view/icons";
import { Button, IconButton } from "../parts/button";
import { Field } from "../parts/field";
import { FileIcon, kindOf } from "../parts/file-icon";
import type { Place as Spot } from "../parts/float";
import { giveKeys } from "../parts/keys";
import { Mark } from "../parts/mark";
import { Menu, MenuButton, type MenuItems } from "../parts/menu";
import { Tree } from "../parts/tree";
import { arbor, begun, go, notice, run, say, sessions, Store, useAsked } from "../program";
import { many, nameOf, size } from "../say";
import { showIn } from "../session/named";
import { Rename } from "../session/session";
import { copyPlain } from "../text/copy";
import { type Child, type Happening, names, useEffect, useMemo, useRef, useState } from "../view";
import { dayAndTime, type EntryRow, entryRows, type FolderRow, folderRows, isSame, kindSaid, markSaid, parentOf, placeIn, type Root, type Sort, type SortBy, sorted, wayTo } from "./folders";

/** What was cut or copied here. Not the system's clipboard: a page can't put files there. */
const taken = new Store<{ paths: string[]; how: "copy" | "move" } | null>(null);
const COLUMNS: [by: SortBy, label: string][] = [["name", "Name"], ["changed", "Changed"], ["kind", "Kind"], ["size", "Size"]];

interface Shown { folder: string; words: string; found: FileEntry[]; more: boolean; why: string }
type Asked = { what: "folder" | "file"; folder: string } | { what: "name"; entry: FileEntry };

export function FilesScreen({ folder: asked }: { folder: string | null }) {
	const [places] = useAsked(() => arbor.files.places());
	const [projects] = useAsked(() => arbor.backend.projects(), [], "projects");
	const roots = useMemo(() => {
		const own = [...(projects ?? []).map(({ name, folder }) => ({ path: folder, name, drive: false })), ...begun.folders.map((path) => ({ path, name: nameOf(path), drive: false })), ...(places ?? [])];
		return own.filter(({ path }, at) => path && own.findIndex((other) => isSame(other.path, path)) === at);
	}, [places, projects]);
	const folder = asked ?? begun.folders[0] ?? (places && projects ? (roots[0]?.path ?? null) : null);

	const [typed, setTyped] = useState("");
	const [words, setWords] = useState("");
	const work = useRef(`files ${Math.random()}`).current;
	const [shown, again] = useAsked<Shown | undefined>(async () => {
		if (folder === null) return undefined;
		try {
			return { folder, words, why: "", ...(await (words ? arbor.files.search(folder, words, work) : arbor.files.list(folder))) };
		} catch (error) {
			return { folder, words, found: [], more: false, why: (error as Error).message };
		}
	}, [folder, words]);
	const [marked] = useAsked(async () => ({ of: folder, marks: folder && !words ? await arbor.files.marks(folder).catch((): Record<string, GitMark> => ({})) : {} }), [shown]);
	const isNow = shown?.folder === folder && shown?.words === words;

	const [sort, setSort] = useState<Sort>({ by: "name", down: false });
	const [chosen, setChosen] = useState<ReadonlySet<string>>(new Set());
	const [on, setOn] = useState<{ id: string } | null>(null);
	const [ask, setAsk] = useState<Asked | null>(null);
	const [menu, setMenu] = useState<{ items: MenuItems; at: Spot; label: string } | null>(null);
	const [busy, setBusy] = useState<{ words: string; work: string } | null>(null);
	const [address, setAddress] = useState<string | null>(null);
	const held = taken.use();
	const rows = useMemo(
		() => (isNow && shown ? entryRows(sorted(shown.found, sort), marked?.of === folder ? marked.marks : {}, words ? folder : null, held?.how === "move" ? held.paths : []) : []),
		[shown, isNow, sort, marked, held],
	);
	const picked = rows.filter(({ id }) => chosen.has(id)).map(({ entry }) => entry);

	/** Chosen once the list has it: what was made, or the folder one came from. "first": the first row. The keyboard goes there. */
	const next = useRef<string[] | "first" | null>(null);
	const from = useRef<string | null>(null);
	const list = useRef<HTMLDivElement | null>(null);
	const search = useRef<HTMLTextAreaElement | HTMLInputElement | null>(null);
	const lastShown = useRef("");
	useEffect(() => {
		if (!shown || !isNow) return;
		const at = `${shown.folder}\n${shown.words}`;
		if (at !== lastShown.current && list.current) list.current.scrollTop = 0;
		lastShown.current = at;
		const wanted = next.current;
		next.current = null;
		const there = wanted === "first" ? rows.slice(0, 1).map(({ id }) => id) : wanted?.filter((path) => rows.some(({ id }) => id === path));
		setChosen((before) => new Set(there ?? [...before].filter((path) => rows.some(({ id }) => id === path))));
		setOn(there?.length ? { id: there[0] } : null);
	}, [shown, isNow]);
	useEffect(() => {
		if (on && !document.querySelector("dialog, :popover-open")) giveKeys(list.current?.querySelector<HTMLElement>('.tree > [tabindex="0"]'));
	}, [on]);

	// Nobody watches a folder: it is looked at again when a turn ends, and when the user comes back.
	const working = sessions.use().filter(({ state }) => state === "working").length;
	const worked = useRef(working);
	useEffect(() => {
		if (working < worked.current) again();
		worked.current = working;
	}, [working]);
	useEffect(() => {
		addEventListener("focus", again);
		return () => (removeEventListener("focus", again), void arbor.files.stop(work).catch(() => {}));
	}, []);
	useEffect(() => {
		const timer = setTimeout(() => setWords(typed.trim()), 300);
		return () => clearTimeout(timer);
	}, [typed]);

	// The way that was gone, for Back and Forward.
	const trail = useRef({ list: [] as string[], at: -1 }).current;
	if (folder !== null && trail.list[trail.at] !== folder) trail.list.splice(++trail.at, Infinity, folder);
	const to = (path: string, choose: typeof next.current = null) => {
		if (path !== folder) next.current = choose ?? (folder && parentOf(folder) !== null && isSame(parentOf(folder) as string, path) ? [folder] : null);
		setTyped("");
		setWords("");
		setAddress(null);
		if (path === folder) again();
		else go({ page: "files", folder: path }, true);
	};
	const walk = (step: number) => {
		const path = trail.list[trail.at + step];
		if (path === undefined) return;
		trail.at += step;
		to(path);
	};
	const up = folder === null ? null : parentOf(folder);

	const open = (entry: FileEntry, byKey = false) => (entry.folder ? to(entry.path, byKey ? "first" : null) : void run(arbor.shell.openFile(entry.path, null)));
	/** Says what stayed as it was, and looks again. */
	const move = async (saying: string, stayed: string, doing: (work: string) => Promise<Moved>) => {
		const work = `move ${Math.random()}`;
		setBusy({ words: saying, work });
		try {
			const { done, not } = await doing(work);
			if (not.length) say(new Error(`${many(not.length, "item")} ${stayed}. ${not.slice(0, 3).map(({ path, why }) => `${nameOf(path)}: ${why}`).join(" ")}${not.length > 3 ? ` And ${not.length - 3} more.` : ""}`));
			return done;
		} catch (error) {
			say(error);
			return [];
		} finally {
			setBusy(null);
			again();
		}
	};
	const take = (how: "copy" | "move", entries = picked) => entries.length > 0 && taken.set({ paths: entries.map(({ path }) => path), how });
	const paste = async (into: string) => {
		if (!held || busy) return;
		// Cut and pasted where it is: nothing is to do.
		const paths = held.how === "copy" ? held.paths : held.paths.filter((path) => !isSame(parentOf(path) ?? "", into));
		if (held.how === "move") taken.set(null);
		if (!paths.length) return;
		const done = await move(held.how === "copy" ? "Copying" : "Moving", held.how === "copy" ? "couldn't be copied" : "stayed where it was", (work) => arbor.files.put(paths, into, held.how, work));
		if (into === folder) next.current = done;
	};
	const bin = async (entries = picked) => {
		if (!entries.length || busy) return;
		const index = rows.findIndex(({ id }) => id === entries[0].path);
		const done = await move("Moving to the recycle bin", "isn't in the recycle bin", (work) => arbor.files.bin(entries.map(({ path }) => path), work));
		const after = rows.slice(index).find(({ id }) => !done.includes(id)) ?? rows.slice(0, Math.max(0, index)).at(-1);
		if (after) next.current = [after.id];
		if (done.length === entries.length) notice.set({ text: `${done.length === 1 ? nameOf(done[0]) : many(done.length, "item")} went to the recycle bin.`, bad: false });
	};

	const startIn = (path: string) => go({ page: "chat", session: null, under: { folder: path } });
	const showing = (path: string) => ({ label: showIn(path), onPick: () => void run(arbor.shell.showFile(path)) });
	const copying = (paths: string[]) => ({ label: paths.length > 1 ? "Copy the paths" : "Copy the path", onPick: () => void run(copyPlain(paths.join("\n"))) });
	const pasting = (into: string, label = "Paste") => ({ label, icon: <Paste size={16} />, keys: into === folder ? "Ctrl V" : undefined, disabled: !held, onPick: () => void paste(into) });
	const entryItems = (entries: FileEntry[]): MenuItems => {
		const [one] = entries;
		const only = entries.length === 1;
		return [
			only && { label: "Open", keys: "Enter", onPick: () => open(one) },
			only && words !== "" && parentOf(one.path) !== null && { label: "Go to its folder", onPick: () => to(parentOf(one.path) as string, [one.path]) },
			only && one.folder && { label: "Start a session here", icon: <MessageSquare size={16} />, onPick: () => startIn(one.path) },
			only && showing(one.path),
			"-",
			{ label: "Cut", icon: <Cut size={16} />, keys: "Ctrl X", onPick: () => take("move", entries) },
			{ label: "Copy", icon: <Copy size={16} />, keys: "Ctrl C", onPick: () => take("copy", entries) },
			only && one.folder && pasting(one.path, "Paste into it"),
			copying(entries.map(({ path }) => path)),
			"-",
			only && { label: "Rename", icon: <Pencil size={16} />, keys: "F2", onPick: () => setAsk({ what: "name", entry: one }) },
			{ label: "To the recycle bin", icon: <Trash2 size={16} />, keys: "Del", onPick: () => void bin(entries) },
		];
	};
	const makes = (into: string): MenuItems => [
		{ label: "New folder", icon: <FolderPlus size={16} />, onPick: () => setAsk({ what: "folder", folder: into }) }, { label: "New file", icon: <FilePlus size={16} />, onPick: () => setAsk({ what: "file", folder: into }) },
	];
	const folderItems = (path: string): MenuItems => [
		!isSame(path, folder ?? "") && { label: "Open", onPick: () => to(path) }, ...makes(path), pasting(path), "-",
		{ label: "Start a session here", icon: <MessageSquare size={16} />, onPick: () => startIn(path) }, showing(path), copying([path]),
	];
	const menuAt = (event: Happening<MouseEvent>, items: MenuItems, label: string) => {
		event.preventDefault();
		event.stopPropagation();
		setMenu({ items, label, at: event.clientX || event.clientY ? { x: event.clientX, y: event.clientY } : (event.target as Element) });
	};

	const choose = (row: EntryRow, how: "only" | "also" | "to") => {
		if (how === "to") {
			const ends = [rows.findIndex(({ id }) => id === from.current), rows.indexOf(row)].map((at) => Math.max(0, at)).sort((a, b) => a - b);
			return setChosen(new Set(rows.slice(ends[0], ends[1] + 1).map(({ id }) => id)));
		}
		from.current = row.id;
		if (how === "only") return setChosen(new Set([row.id]));
		const now = new Set(chosen);
		if (!now.delete(row.id)) now.add(row.id);
		setChosen(now);
	};

	const keys = (event: KeyboardEvent) => {
		const target = event.target as Element;
		if (event.defaultPrevented || document.querySelector("dialog[open]") || (target !== document.body && (!target.closest(".files") || target.closest("input, textarea, dialog, [popover]")))) return;
		const press = [(event.ctrlKey || event.metaKey) && "Ctrl", event.altKey && "Alt", event.key.length === 1 ? event.key.toLowerCase() : event.key].filter(Boolean).join(" ");
		// What is marked with the mouse is copied as words.
		if (press === "Ctrl c" && String(getSelection())) return;
		const does: Record<string, () => unknown> = {
			"Ctrl a": () => setChosen(new Set(rows.map(({ id }) => id))), "Ctrl c": () => take("copy"), "Ctrl x": () => take("move"), "Ctrl v": () => folder && void paste(folder),
			"Ctrl f": () => search.current?.focus(), "Ctrl l": () => setAddress(folder ?? ""), "Alt ArrowLeft": () => walk(-1), "Alt ArrowRight": () => walk(1), "Alt ArrowUp": () => up !== null && to(up),
			Backspace: () => walk(-1), F5: again, Escape: () => (typed ? setTyped("") : setChosen(new Set())),
		};
		if (!Object.hasOwn(does, press)) return;
		event.preventDefault();
		event.stopPropagation();
		does[press]();
	};
	const latest = useRef(keys);
	latest.current = keys;
	useEffect(() => {
		const hear = (event: KeyboardEvent) => latest.current(event);
		// Not on the window: there VS Code's frame hears it first, and does its own with Ctrl C or Alt ←.
		document.addEventListener("keydown", hear);
		return () => document.removeEventListener("keydown", hear);
	}, []);

	const [count, weight] = [shown?.found.length ?? 0, picked.reduce((sum, entry) => sum + entry.size, 0)];
	return (
		<div className="screen narrow-aware files">
			<div className="files-head">
				<IconButton icon={<ArrowLeft size={16} />} label="Back" keys="Alt ←" disabled={trail.at < 1} onPress={() => walk(-1)} />
				<IconButton icon={<ArrowRight size={16} />} label="Forward" keys="Alt →" disabled={trail.at >= trail.list.length - 1} onPress={() => walk(1)} />
				<IconButton icon={<ArrowUp size={16} />} label="Up" keys="Alt ↑" disabled={up === null} onPress={() => up !== null && to(up)} />
				<IconButton icon={<RefreshCw size={16} />} label="Look again" keys="F5" onPress={again} />
				{address === null ? (
					<Address folder={folder} roots={roots} onGo={to} onType={() => setAddress(folder ?? "")} />
				) : (
					<Field value={address} onChange={setAddress} label="Folder" mono autoFocus onEnter={() => address.trim() && to(address.trim())} onLeave={() => setAddress(null)} onKeyDown={(event) => event.key === "Escape" && (event.stopPropagation(), setAddress(null))} />
				)}
				<Field value={typed} onChange={setTyped} label={folder ? `Search in ${nameOf(folder)}` : "Search"} placeholder="Search" icon={<Search size={16} />} hold={search} onEnter={() => setWords(typed.trim())} onKeyDown={(event) => event.key === "Escape" && typed && (event.stopPropagation(), setTyped(""))} />
			</div>
			<div className="files-tools" role="toolbar" aria-label="What to do">
				<IconButton icon={<FolderPlus size={16} />} label="New folder" disabled={!folder} onPress={() => folder && setAsk({ what: "folder", folder })} />
				<IconButton icon={<FilePlus size={16} />} label="New file" disabled={!folder} onPress={() => folder && setAsk({ what: "file", folder })} />
				<i />
				<IconButton icon={<Cut size={16} />} label="Cut" keys="Ctrl X" disabled={!picked.length} onPress={() => take("move")} />
				<IconButton icon={<Copy size={16} />} label="Copy" keys="Ctrl C" disabled={!picked.length} onPress={() => take("copy")} />
				<IconButton icon={<Paste size={16} />} label="Paste" keys="Ctrl V" disabled={!held || !folder || busy !== null} onPress={() => folder && void paste(folder)} />
				<i />
				<IconButton icon={<Pencil size={16} />} label="Rename" keys="F2" disabled={picked.length !== 1} onPress={() => setAsk({ what: "name", entry: picked[0] })} />
				<IconButton icon={<Trash2 size={16} />} label="To the recycle bin" keys="Del" disabled={!picked.length || busy !== null} onPress={() => void bin()} />
				{folder && <Button icon={<MessageSquare size={16} />} kind="plain" onPress={() => startIn(folder)}>Start a session here</Button>}
			</div>
			<div className="files-both">
				<Folders roots={roots} folder={folder} shown={shown && !shown.words && !shown.why ? shown : undefined} onGo={to} onMenu={(path, event) => menuAt(event, folderItems(path), nameOf(path))} />
				<div className={names("files-list", words && "found")}>
					<div className="files-columns" role="group" aria-label="Order">
						{COLUMNS.map(([by, label]) => (
							<button type="button" key={by} aria-pressed={sort.by === by} aria-label={`By ${label.toLowerCase()}`} onClick={() => setSort({ by, down: sort.by === by && !sort.down })}>
								{label}{sort.by === by && ((by === "name" || by === "kind") === sort.down ? <ArrowDown size={12} /> : <ArrowUp size={12} />)}
							</button>
						))}
					</div>
					<div
						className="scrolls" ref={list} onContextMenu={(event) => folder && menuAt(event, folderItems(folder), nameOf(folder))}
						onClick={(event) => event.target === event.currentTarget && setChosen(new Set())}
					>
						<Tree
							rows={rows} label={words ? "What was found" : folder ? nameOf(folder) : "Files"} on={on?.id ?? null} draw={drawEntry} chosen={chosen} onChoose={choose}
							onPress={({ entry }, byKey) => open(entry, byKey)} onFold={() => {}}
							onMenu={(row, event) => {
								if (!chosen.has(row.id)) choose(row, "only");
								menuAt(event, entryItems(chosen.has(row.id) ? picked : [row.entry]), row.name);
							}}
							onKey={(row, key) => (key === "F2" ? setAsk({ what: "name", entry: row.entry }) : void bin(chosen.has(row.id) ? picked : [row.entry]))}
						/>
						{isNow && shown && !count && <p className="quiet" role={shown.why ? "alert" : undefined}>{shown.why || (words ? `Nothing here has "${words}" in its name.` : "This folder is empty.")}</p>}
					</div>
				</div>
			</div>
			<div className="files-foot" role="status">
				{busy ? <><Mark state="working" />{busy.words}<Button kind="plain" onPress={() => void run(arbor.files.stop(busy.work))}>Stop</Button></> : !isNow ? (words ? <><Mark state="working" />Searching</> : null) : (
					<>
						<span>{shown?.more ? `The first ${count.toLocaleString("en")}, there are more` : words ? `${count.toLocaleString("en")} found` : many(count, "item")}</span>
						{picked.length > 0 && <span>{picked.length.toLocaleString("en")} chosen{weight > 0 && `, ${size(weight)}`}</span>}
						{held && <span>{many(held.paths.length, "item")} to {held.how === "copy" ? "copy" : "move"}: go to a folder and paste</span>}
					</>
				)}
			</div>
			{menu && <Menu {...menu} onClose={() => setMenu(null)} />}
			{ask && (ask.what === "name" ? (
				<Rename
					title={ask.entry.folder ? "The folder's name" : "The file's name"} name={ask.entry.name} onClose={() => setAsk(null)}
					// As everywhere, what comes after the last dot stays as it is.
					marks={ask.entry.folder || ask.entry.name.lastIndexOf(".") < 1 ? undefined : ask.entry.name.lastIndexOf(".")}
					onName={async (name) => {
						if (name !== ask.entry.name) next.current = [await arbor.files.rename(ask.entry.path, name)];
						again();
					}}
				/>
			) : (
				<Rename
					title={ask.what === "folder" ? "New folder" : "New file"} name="" does="Make it" onClose={() => setAsk(null)}
					onName={async (name) => {
						const path = await arbor.files.make(ask.folder, name, ask.what === "folder");
						if (isSame(ask.folder, folder ?? "")) next.current = [path], again();
						else to(ask.folder, [path]);
					}}
				/>
			))}
		</div>
	);
}

function drawEntry({ entry, name, mark, place }: EntryRow): Child {
	return (
		<>
			<span className="lead"><FileIcon kind={entry.folder ? "folder" : kindOf(name)} /></span>
			<span className="title cut" data-tip={name}><bdi>{name}</bdi>{entry.link && <small className="quiet"> → link</small>}{place && <small className="quiet"> <bdi className="mono">{place}</bdi></small>}</span>
			<span className={names("git", mark)} data-tip={mark && markSaid(mark, entry.folder)}>{mark === "I" ? "" : entry.folder && mark === "M" ? "•" : mark}</span>
			<span className="number">{dayAndTime(entry.changed)}</span>
			<span className="kind cut">{kindSaid(entry)}</span>
			<span className="number size">{entry.folder ? "" : size(entry.size)}</span>
		</>
	);
}

/** The way to the folder, each step to press; the free room beside it is for typing. */
function Address({ folder, roots, onGo, onType }: { folder: string | null; roots: Root[]; onGo: (path: string) => void; onType: () => void }) {
	return (
		<div className="address" onClick={(event) => event.target instanceof Element && !event.target.closest("button, [popover]") && onType()}>
			<MenuButton icon={<Laptop size={16} />} label="Other places" items={roots.map(({ path, name, drive }) => ({ label: name, detail: path, icon: drive ? <Drive size={16} /> : <FileIcon kind="folder" />, onPick: () => onGo(path) }))} />
			<div role="group" aria-label="Folder">
				{folder !== null && wayTo(folder).map(({ path, name }, at, all) => (
					<span key={path}>{at > 0 && <ChevronRight size={12} />}<button type="button" className="cut" aria-current={at === all.length - 1 ? "true" : undefined} onClick={() => (at === all.length - 1 ? onType() : onGo(path))}><bdi>{name}</bdi></button></span>
				))}
			</div>
		</div>
	);
}

interface FoldersProps { roots: Root[]; folder: string | null; shown?: Shown; onGo: (path: string) => void; onMenu: (path: string, event: Happening<MouseEvent>) => void }
const drawFolder = (row: FolderRow): Child => (
	<>
		<span className={names("fold", !row.open && "closed")}>{row.open !== undefined && (row.open ? <ChevronDown size={12} /> : <ChevronRight size={12} />)}</span>
		<span className="lead">{row.root.drive && row.path === row.root.path ? <Drive size={16} /> : <FileIcon kind={row.open ? "folderOpen" : "folder"} />}</span>
		<bdi className="title cut" data-tip={row.path}>{row.name}</bdi>
	</>
);
const insetOf = (level: number) => 10 + (level - 1) * 14;

/** The folders alone. It opens down to the one that is shown, with what is in that, and else as the user folds it. */
function Folders({ roots, folder, shown, onGo, onMenu }: FoldersProps) {
	const [inside, setInside] = useState<ReadonlyMap<string, readonly FileEntry[]>>(new Map());
	const [open, setOpen] = useState<ReadonlySet<string>>(new Set());
	const put = (path: string, found: readonly FileEntry[]) => setInside((before) => new Map(before).set(path, sorted(found.filter((one) => one.folder), { by: "name", down: false })));
	const look = (path: string) => arbor.files.list(path).then(({ found }) => put(path, found), () => put(path, []));
	const place = useMemo(() => (folder === null ? null : placeIn(roots, folder)), [roots, folder]);
	useEffect(() => {
		if (!place) return;
		setOpen((before) => new Set([...before, place.id, ...place.ways.map(({ id }) => id)]));
		for (const { path } of place.ways) if (!inside.has(path)) void look(path);
	}, [place]);
	useEffect(() => shown && put(shown.folder, shown.found), [shown]);
	const rows = useMemo(() => folderRows(roots, inside, open), [roots, inside, open]);
	return (
		<div className="folders scrolls">
			<Tree
				rows={rows} label="Folders" on={place?.id ?? null} draw={drawFolder} inset={insetOf} onPress={({ path }) => onGo(path)}
				onFold={({ id, path, open: isOpen }) => {
					setOpen((before) => new Set(isOpen ? [...before].filter((one) => one !== id) : [...before, id]));
					if (!isOpen) void look(path);
				}}
				onMenu={({ path }, event) => onMenu(path, event)} onKey={() => {}}
			/>
		</div>
	);
}
