import { type Child, type Happening, names, useId, useLayoutEffect, useMemo, useRef, useState } from "../view";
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
	/** Under the list: what isn't there yet. */
	notes?: string[];
}

/** From here on a search field stands over the list. */
const LONG = 9;
/** More are not drawn: the search is quicker than scrolling. */
const MOST = 100;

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
	return (
		<>
			<button
				type="button"
				ref={button}
				id={p.id}
				className={names("button choice", p.bare && "bare")}
				disabled={p.disabled}
				role="combobox"
				aria-expanded={open}
				aria-haspopup="listbox"
				aria-controls={open ? id : undefined}
				aria-label={`${p.label}: ${chosen?.label ?? p.none ?? "none"}`}
				data-tip={p.tip}
				onClick={() => setOpen(!open)}
				onKeyDown={(event) => {
					if (event.key === "ArrowDown" || event.key === "ArrowUp") {
						event.preventDefault();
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

type OptionsProps<T> = ChoiceProps<T> & { id: string; at: Element; onClose: () => void; onLeave: () => void };

function Options<T>({ options, notes = [], value, label, id, at, onChange, onClose, onLeave }: OptionsProps<T>) {
	const [typed, setTyped] = useState("");
	const [on, setOn] = useState(() => Math.max(0, options.findIndex((option) => option.value === value)));
	const box = useRef<HTMLDivElement | null>(null);
	const long = options.length >= LONG;
	const finder = useMemo(
		() => new Finder(options, (option) => `${option.label} ${option.detail ?? ""} ${option.group ?? ""}`),
		[options],
	);
	const found = typed.trim() ? finder.search(typed).map(({ item }) => item) : options;
	// Around the chosen one, which may be far down.
	const from = Math.max(0, Math.min(on - MOST / 2, found.length - MOST));
	const drawn = found.slice(from, from + MOST);
	useLayoutEffect(() => {
		box.current?.querySelector<HTMLElement>("input, [role=listbox]")?.focus();
	}, []);
	useLayoutEffect(() => {
		box.current?.querySelector(".on")?.scrollIntoView({ block: "nearest" });
	}, [on]);
	const keys = (event: Happening<KeyboardEvent>) => {
		let to = -1;
		if (event.key === "Escape" || event.key === "Tab") {
			event.preventDefault();
			onLeave();
		} else if ((event.key === "Enter" || (event.key === " " && !long)) && !event.nativeEvent.isComposing) {
			event.preventDefault();
			if (found[on]) {
				onChange(found[on].value);
			}
		} else if (!long || !["Home", "End"].includes(event.key)) {
			to = nextIndex(event.key, on, found.length);
			if (to < 0 && !long) {
				to = byLetter(event.key, on, found.map((option) => option.label));
			}
		}
		if (to >= 0) {
			event.preventDefault();
			setOn(to);
		}
	};
	const list = { "aria-activedescendant": found[on] ? `${id}-${on}` : undefined, "aria-label": label };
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
								setOn(0);
							}}
						/>
					</div>
				)}
				<div role="listbox" id={id} tabIndex={-1} {...list}>
					{drawn.map((option, index) => {
						const at = from + index;
						return [
							option.group && option.group !== drawn[index - 1]?.group && !typed && (
								<div className="head" key={`head-${at}`}>
									{option.group}
								</div>
							),
							<div
								key={at}
								id={`${id}-${at}`}
								role="option"
								aria-selected={option.value === value}
								className={names("item", at === on && "on")}
								onClick={() => onChange(option.value)}
							>
								{option.value === value ? <Check size={16} /> : (option.icon ?? <i style={{ width: 16 }} />)}
								<span className="cut">
									{option.label}
									{option.detail && <span className="quiet">{` ${option.detail}`}</span>}
								</span>
								{option.end && <span className="number end">{option.end}</span>}
							</div>,
						];
					})}
				</div>
				{found.length === 0 && (typed || !notes.length) && <div className="head">Nothing found</div>}
				{found.length > drawn.length && <div className="head">{found.length - drawn.length} more: type to find them</div>}
				{notes.map((note) => <div className="head" role="status" key={note}>{note}</div>)}
			</div>
		</Float>
	);
}
