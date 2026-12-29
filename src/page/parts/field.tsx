import { type Child, type Happening, type Holder, names, useId, useLayoutEffect, useRef, useState } from "../view";
import { Eye, EyeOff } from "../../view/icons";
import { IconButton } from "./button";
import { useArrows } from "./keys";

export interface FieldProps {
	value: string;
	onChange: (value: string) => void;
	/** Its name for a screen reader, where no <label> has its `id`. */
	label?: string;
	id?: string;
	placeholder?: string;
	icon?: Child;
	/** Grows with what is typed; Enter is a new line unless `onEnter` takes it. */
	lines?: number;
	/** Dots in place of letters, until the eye is pressed. */
	secret?: boolean;
	/** A time, or a day and a time: the browser's own field for it. */
	type?: "time" | "datetime-local";
	/** A path, an address, a command: the code's letters, left to right. */
	mono?: boolean;
	disabled?: boolean;
	autoFocus?: boolean;
	/** What is wrong with it, said under it. */
	wrong?: string;
	onEnter?: () => void;
	/** The keyboard goes elsewhere. */
	onLeave?: () => void;
	onKeyDown?: (event: Happening<KeyboardEvent>) => void;
	onPaste?: (event: Happening<ClipboardEvent>) => void;
	onMenu?: (event: Happening<MouseEvent>) => void;
	/** Of several lines: its text once more, drawn under it. Null for now, missing for good. */
	under?: Child;
	hold?: Holder<HTMLTextAreaElement | HTMLInputElement | null>;
}

/** One line of text, several that grow, or a secret. What is typed takes the direction of its first strong letter. */
export function Field(p: FieldProps) {
	const [seen, setSeen] = useState(false);
	const own = useRef<HTMLTextAreaElement | HTMLInputElement | null>(null);
	const field = p.hold ?? own;
	const wrong = useId();
	useLayoutEffect(() => {
		// Where the browser can't do it by itself yet.
		if (p.lines && field.current && !CSS.supports("field-sizing", "content")) {
			field.current.style.height = "auto";
			field.current.style.height = `${field.current.scrollHeight}px`;
		}
	}, [p.value]);
	const shared = {
		ref: field as Holder<any>,
		id: p.id,
		value: p.value,
		placeholder: p.placeholder,
		disabled: p.disabled,
		autoFocus: p.autoFocus,
		className: p.mono ? "mono" : undefined,
		dir: p.mono || p.secret ? "ltr" : "auto",
		spellCheck: !p.mono && !p.secret,
		"aria-label": p.label,
		"aria-invalid": p.wrong ? true : undefined,
		"aria-describedby": p.wrong ? wrong : undefined,
		onChange: (event: Happening) => p.onChange(event.target.value),
		onPaste: p.onPaste,
		onContextMenu: p.onMenu,
		onBlur: p.onLeave,
		onKeyDown: (event: Happening<KeyboardEvent>) => {
			p.onKeyDown?.(event);
			// Enter that ends a word of Chinese or Japanese is not meant for us.
			if (event.key === "Enter" && !event.shiftKey && p.onEnter && !event.defaultPrevented && !event.nativeEvent.isComposing) {
				event.preventDefault();
				p.onEnter();
			}
		},
	};
	const under = useRef<HTMLDivElement | null>(null);
	const follow = () => under.current && (under.current.scrollTop = field.current!.scrollTop);
	const lines = p.lines && <textarea {...shared} onScroll={follow} rows={p.lines} style={{ minHeight: `calc(${p.lines}lh + 12px)` }} />;
	useLayoutEffect(() => void follow());
	return (
		<>
			<div className={names("field", p.wrong && "wrong")} onClick={() => field.current?.focus()}>
				{p.icon}
				{lines ? (
					p.under === undefined ? lines : <div className="spelled"><div className="wavy" dir="auto" aria-hidden="true" ref={under}>{p.under}</div>{lines}</div>
				) : (
					<input {...shared} type={p.secret && !seen ? "password" : (p.type ?? "text")} autoComplete="off" />
				)}
				{p.secret && (
					<IconButton
						icon={seen ? <EyeOff size={16} /> : <Eye size={16} />}
						label={seen ? "Hide" : "Show"}
						onPress={() => setSeen(!seen)}
					/>
				)}
			</div>
			{p.wrong && (
				<div className="field-wrong" id={wrong} role="alert">
					{p.wrong}
				</div>
			)}
		</>
	);
}

interface OnOff {
	on: boolean;
	onChange: (on: boolean) => void;
	disabled?: boolean;
}

/** One of several that can be on together, or a yes that counts once something else is pressed. */
export const Tick = (p: OnOff & { children?: Child }) => (
	<label className="tick-line">
		<input
			type="checkbox"
			className="tick"
			checked={p.on}
			disabled={p.disabled}
			onChange={(event) => p.onChange(event.target.checked)}
		/>
		{p.children}
	</label>
);

/** On or off, and it counts at once. `id` is that of the <label>, `label` its name where there is none. */
export const Switch = (p: OnOff & { id?: string; label?: string }) => (
	<button
		type="button"
		role="switch"
		id={p.id}
		className="switch"
		aria-checked={p.on}
		aria-label={p.label}
		disabled={p.disabled}
		onClick={() => p.onChange(!p.on)}
	/>
);

/** One of two or three that are all in sight: Plan | Act. Arrows choose. */
export function Segments<T extends string>(p: {
	options: { value: T; label: string; icon?: Child; tip?: string }[];
	value: T;
	/** Why the value isn't sure yet. It looks so then, and can be chosen like the others. */
	unsure?: string;
	onChange: (value: T) => void;
	label: string;
}) {
	const arrows = useArrows("button", { across: true, pick: true });
	return (
		<div className="segments" role="radiogroup" aria-label={p.label} {...arrows}>
			{p.options.map(({ value, label, icon, tip }) => (
				<button
					type="button"
					role="radio"
					key={value}
					aria-checked={value === p.value}
					className={names(value === p.value && p.unsure && "unsure")}
					data-tip={(value === p.value && p.unsure) || tip}
					onClick={() => (value !== p.value || p.unsure) && p.onChange(value)}
				>
					{icon}
					{label}
				</button>
			))}
		</div>
	);
}

/** A line of a settings page: what it is, what it means, and its control, which takes the id. */
export function Setting(p: { title: string; about?: Child; children: (id: string) => Child }) {
	const id = useId();
	return (
		<div className="setting">
			<div>
				<label htmlFor={id}>{p.title}</label>
				{p.about && <div className="quiet">{p.about}</div>}
			</div>
			{p.children(id)}
		</div>
	);
}
