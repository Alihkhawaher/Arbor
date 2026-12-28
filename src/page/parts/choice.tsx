import { type Child, type Happening, names, useEffect, useId, useLayoutEffect, useMemo, useRef, useState } from "../view";
import { Check, Search } from "../../view/icons";
import { Finder } from "../../view/search";
import { Down } from "./button";
import { Float } from "./float";
import { byLetter, nextIndex } from "./keys";

export interface Option<T = string> {
	value: T;
	label: string;
	/** Beside the name, quieter. Found by the search, too. */
	detail?: string;
	/** At the end: a size, a price. */
	end?: string;
	/** Options of one group follow each other; its name stands over them. */
	group?: string;
	icon?: Child;
	/** Why it can't be used any more, said at the choice itself while it is the chosen one. */
	wrong?: string;
}
/** One that is in sight in any case. `Option.group` is its `id` then. `note`: what is to be said of it, as why nothing is in it. */
export interface Group {
	id: string;
	name: string;
	note?: string;
}

interface ChoiceProps<T> {
	options: Option<T>[];
	value: T | undefined;
	onChange: (value: T) => void;
	/** What is chosen here: "Model". */
	label: string;
	/** Shown while nothing is chosen. */
	none?: string;
	icon?: Child;
	/** Without a frame, as in the message box. */
	bare?: boolean;
	disabled?: boolean;
	id?: string;
	/** Beside the choice's own keys, those that open it from elsewhere. */
	tip?: string;
	/** Opened from elsewhere, anew with each new object. `typed`: what stands in its search then. */
	opens?: { typed: string } | null;
	/** In this order, also those with no option. */
	groups?: Group[];
}

/** From here on a search field stands over the list. */
const LONG = 9;
/** More are not drawn: the search is quicker than scrolling. */
const MOST = 100;
/** So many of each group when all together are more than that. */
const FEW = 8;

/** One of several, in a list that opens. Letters search; arrows, Enter and Esc as in any list. */
export function Choice<T>(p: ChoiceProps<T>) {
	const [open, setOpen] = useState(false);
	const button = useRef<HTMLButtonElement | null>(null);
	const id = useId();
	const chosen = p.options.find((option) => option.value === p.value);
	const close = () => {
		setOpen(false);
		button.current?.focus();
	};
	const typed = useRef("");
	useEffect(() => {
		if (!p.opens) return;
		typed.current = p.opens.typed;
		setOpen(true);
	}, [p.opens]);
	return (
		<>
			<button
				type="button"
				ref={button}
				id={p.id}
				className={names("button choice", p.bare && "bare", chosen?.wrong && "wrong")}
				disabled={p.disabled}
				role="combobox"
				aria-expanded={open}
				aria-haspopup="listbox"
				aria-controls={open ? id : undefined}
				aria-label={`${p.label}: ${chosen?.label ?? p.none ?? "none"}${chosen?.wrong ? `. ${chosen.wrong}` : ""}`}
				data-tip={chosen?.wrong ?? p.tip}
				onClick={() => ((typed.current = ""), setOpen(!open))}
				onKeyDown={(event) => {
					if (event.key === "ArrowDown" || event.key === "ArrowUp") {
						event.preventDefault();
						typed.current = "";
						setOpen(true);
					}
				}}
			>
				{chosen?.icon ?? p.icon}
				<span className="cut">{chosen?.label ?? p.none ?? "Choose"}</span>
				<Down />
			</button>
			{open && button.current && (
				<Options
					{...p}
					typed={typed.current}
					id={id}
					at={button.current}
					onChange={(value) => {
						close();
						p.onChange(value);
					}}
					onClose={() => setOpen(false)}
					onLeave={close}
				/>
			)}
		</>
	);
}

type OptionsProps<T> = ChoiceProps<T> & { typed: string; id: string; at: Element; onClose: () => void; onLeave: () => void };

function Options<T>({ options, groups, value, label, id, at, onChange, onClose, onLeave, typed: first }: OptionsProps<T>) {
	// A short list has no search to see it in, or to take it out of.
	const [typed, setTyped] = useState(options.length >= LONG ? first : "");
	const [opened, setOpened] = useState<readonly string[]>([]);
	/** The marked row, by its key: it stays marked when others come before it. `at`: where it was, for when it goes. */
	const mark = useRef({ key: keyOf(value), at: 0 });
	const [moves, setMoves] = useState(0);
	const box = useRef<HTMLDivElement | null>(null);
	const long = options.length >= LONG;
	const titles = useMemo(() => new Map(groups?.map((group) => [group.id, group.name])), [groups]);
	const finder = useMemo(
		() => new Finder(options, (option) => `${option.label} ${option.detail ?? ""} ${titles.get(option.group ?? "") ?? option.group ?? ""}`),
		[options, titles],
	);
	const searches = typed.trim() !== "";
	const found = searches ? finder.search(typed).map(({ item }) => item) : options;
	const rows: Line<T>[] = groups && !searches ? inGroups(options, groups, value, opened) : found.map((option) => ({ key: keyOf(option.value), option }));
	const same = rows.findIndex(({ key }) => key === mark.current.key);
	const on = same >= 0 ? same : Math.max(0, Math.min(mark.current.at, rows.length - 1));
	mark.current = { key: rows[on]?.key ?? "", at: on };
	const move = (key: string, at = 0) => {
		mark.current = { key, at };
		setMoves(moves + 1);
	};
	// Around the marked one, which may be far down.
	const from = groups && !searches ? 0 : Math.max(0, Math.min(on - MOST / 2, rows.length - MOST));
	const drawn = groups && !searches ? rows : rows.slice(from, from + MOST);
	useLayoutEffect(() => {
		box.current?.querySelector<HTMLElement>("input, [role=listbox]")?.focus();
	}, []);
	useLayoutEffect(() => {
		box.current?.querySelector(".on")?.scrollIntoView({ block: "nearest" });
	}, [moves]);
	// When others come or go before it, the marked row stays where the reader sees it.
	const heightOf = () => {
		const [row, list] = [box.current?.querySelector(".on"), box.current?.parentElement];
		return row && list ? row.getBoundingClientRect().top - list.getBoundingClientRect().top : null;
	};
	const before = heightOf();
	useLayoutEffect(() => {
		const now = heightOf();
		if (before !== null && now !== null) box.current!.parentElement!.scrollTop += now - before;
	}, [options]);
	const pick = ({ option, more }: Line<T>) => {
		if (option) return onChange(option.value);
		setOpened([...opened, more!.group]);
		move(more!.first);
	};
	const keys = (event: Happening<KeyboardEvent>) => {
		let to = -1;
		if (event.key === "Escape" || event.key === "Tab") {
			event.preventDefault();
			onLeave();
		} else if ((event.key === "Enter" || (event.key === " " && !long)) && !event.nativeEvent.isComposing) {
			event.preventDefault();
			if (rows[on]) pick(rows[on]);
		} else if (!long || !["Home", "End"].includes(event.key) || !typed) {
			to = nextIndex(event.key, on, rows.length);
			if (to < 0 && !long) {
				to = byLetter(event.key, on, rows.map(({ option }) => option?.label ?? ""));
			}
		}
		if (to >= 0) {
			event.preventDefault();
			move(rows[to].key, to);
		}
	};
	const list = { "aria-activedescendant": rows[on] ? `${id}-${on}` : undefined, "aria-label": label };
	const line = (row: Line<T>, at: number) => {
		const { option, more } = row;
		const chosen = option !== undefined && option.value === value;
		const beside = option?.detail ?? (searches && titles.get(option?.group ?? ""));
		return (
			<div key={row.key} id={`${id}-${at}`} role="option" aria-selected={chosen} className={names("item", at === on && "on")} onClick={() => pick(row)}>
				{chosen ? <Check size={16} /> : (option?.icon ?? <i style={{ width: 16 }} />)}
				<span className={names("cut", more && "quiet")}>
					{more ? `${more.count} more` : option?.label}
					{beside && <span className="quiet">{` ${beside}`}</span>}
				</span>
				{option?.end && <span className="number end">{option.end}</span>}
			</div>
		);
	};
	const noted = (group: Group) => <div className="head" role={group.note && "status"} key={`head ${group.id}`}>{group.name}{group.note && `: ${group.note}`}</div>;
	return (
		<Float at={at} wide onClose={onClose} onKeyDown={keys}>
			<div ref={box}>
				{long && (
					<div className="field search">
						<Search size={16} />
						<input
							{...list}
							role="combobox"
							aria-expanded="true"
							aria-controls={id}
							placeholder="Find"
							value={typed}
							onChange={(event) => {
								setTyped(event.target.value);
								move("");
							}}
						/>
					</div>
				)}
				<div role="listbox" id={id} tabIndex={-1} {...list}>
					{groups && !searches
						? [{ id: "", name: "" }, ...groups].map((group) => [
								group.id && noted(group),
								...rows.map((row, at) => (row.option ? (row.option.group ?? "") : row.more!.group) === group.id && line(row, at)),
							])
						: drawn.map((row, index) => {
								const group = row.option?.group;
								return [
									group && group !== drawn[index - 1]?.option?.group && !searches && <div className="head" key={`head-${from + index}`}>{group}</div>,
									line(row, from + index),
								];
							})}
				</div>
				{rows.length === 0 && (searches || !groups?.length) && <div className="head">Nothing found</div>}
				{rows.length > drawn.length && <div className="head">{rows.length - drawn.length} more: type to find them</div>}
				{searches && groups?.filter(({ note }) => note).map(noted)}
			</div>
		</Float>
	);
}

/** A row of the list: an option, or what opens the others of its group. */
interface Line<T> {
	key: string;
	option?: Option<T>;
	more?: { group: string; count: number; first: string };
}
const keyOf = (value: unknown) => `= ${String(value)}`;

/** Every group is in sight: of a big one there are the first few and the chosen one, until it is opened. */
function inGroups<T>(options: Option<T>[], groups: Group[], value: T | undefined, opened: readonly string[]): Line<T>[] {
	const all = options.length <= MOST;
	return ["", ...groups.map((group) => group.id)].flatMap((id) => {
		const own = options.filter((option) => (option.group ?? "") === id);
		const isShown = (option: Option<T>, at: number) => all || !id || own.length <= FEW + 1 || opened.includes(id) || at < FEW || option.value === value;
		const rest = own.filter((option, at) => !isShown(option, at));
		return [
			...own.filter(isShown).map((option) => ({ key: keyOf(option.value), option })),
			...(rest.length ? [{ key: `more ${id}`, more: { group: id, count: rest.length, first: keyOf(rest[0].value) } }] : []),
		];
	});
}
