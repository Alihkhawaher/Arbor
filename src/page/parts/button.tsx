import { type Child, type Happening, type Holder, names } from "../view";
import { ChevronDown } from "../../view/icons";

type Press = (event: Happening<MouseEvent>) => void;

/** Which keys do the same. Not for screen readers: they have `aria-keyshortcuts`. */
export const Keys = ({ children }: { children: string }) => (
	<kbd className="keys" aria-hidden="true">
		{children}
	</kbd>
);

export interface ButtonProps {
	/** `go`: the one thing to do next, once on a screen. `plain`: the way out. `risky`: it removes something. */
	kind?: "go" | "plain" | "risky";
	icon?: Child;
	/** Shown beside the words: "Ctrl Enter". */
	keys?: string;
	disabled?: boolean;
	autoFocus?: boolean;
	submit?: boolean;
	tip?: string;
	/** The `id` of the text that it is about, read out with it. */
	describedBy?: string;
	onPress?: Press;
	children?: Child;
}
export const Button = (p: ButtonProps) => (
	<button
		type={p.submit ? "submit" : "button"}
		className={names("button", p.kind)}
		disabled={p.disabled}
		autoFocus={p.autoFocus}
		data-tip={p.tip}
		aria-describedby={p.describedBy}
		aria-keyshortcuts={p.keys?.replace(/ /g, "+").replace("Ctrl", "Control")}
		onClick={p.onPress}
	>
		{p.icon}
		<span className="cut">{p.children}</span>
		{p.keys && <Keys>{p.keys}</Keys>}
	</button>
);

export interface IconButtonProps {
	icon: Child;
	/** What it does: its name for a screen reader, and its tip. */
	label: string;
	keys?: string;
	/** Something behind it waits for you. */
	dot?: boolean;
	/** For one that stays in: is it in? */
	pressed?: boolean;
	/** The way to what is shown now. */
	on?: boolean;
	open?: boolean;
	disabled?: boolean;
	onPress?: Press;
	hold?: Holder<HTMLButtonElement | null>;
}
export const IconButton = (p: IconButtonProps) => (
	<button
		type="button"
		ref={p.hold}
		className="icon-button"
		disabled={p.disabled}
		aria-label={p.dot ? `${p.label}, waits for you` : p.label}
		aria-pressed={p.pressed}
		aria-current={p.on ? "true" : undefined}
		aria-expanded={p.open}
		aria-haspopup={p.open === undefined ? undefined : "menu"}
		data-tip={p.keys ? `${p.label}  ${p.keys}` : p.label}
		onClick={p.onPress}
	>
		{p.icon}
		{p.dot && <i className="dot" />}
	</button>
);

/** Goes somewhere: to an address, or to what `onPress` opens. */
export const Link = (p: { to?: string; onPress?: Press; tip?: string; children?: Child }) =>
	p.to ? (
		<a className="link" href={p.to} data-tip={p.tip ?? p.to} target="_blank" rel="noreferrer" onClick={p.onPress}>
			{p.children}
		</a>
	) : (
		<button type="button" className="link" data-tip={p.tip} onClick={p.onPress}>
			{p.children}
		</button>
	);

export const Down = () => <ChevronDown size={14} />;
