import { type Child, type Happening, names, useState } from "../view";
import { ChevronRight } from "../../view/icons";
import { Down } from "./button";
import { useArrows } from "./keys";

/** Rows under each other: one stop for the Tab key, arrows from row to row. */
export function List({ label, children }: { label: string; children?: Child }) {
	return (
		<div role="list" aria-label={label} {...useArrows(".row > button:first-child", { letters: true })}>
			{children}
		</div>
	);
}

export interface RowProps {
	/** A Mark or an icon. `null` keeps its place free, beside rows that have one. */
	lead?: Child;
	title: string;
	/** A second line, quieter. */
	detail?: Child;
	/** At the end: how long ago, how fast. */
	end?: Child;
	/** Buttons that take the end's place while the row is pointed at. */
	acts?: Child;
	/** The one that is open. */
	on?: boolean;
	/** Hangs on the row above it. */
	sub?: boolean;
	onPress?: () => void;
	onMenu?: (event: Happening<MouseEvent>) => void;
	/** F2. */
	onRename?: () => void;
}
export const Row = (p: RowProps) => (
	<div role="listitem" className={names("row", p.on && "on", p.sub && "sub")} onContextMenu={p.onMenu} onKeyDown={(event) => event.key === "F2" && p.onRename?.()}>
		<button type="button" aria-current={p.on ? "true" : undefined} onClick={p.onPress}>
			{p.lead !== undefined && <span className="lead">{p.lead}</span>}
			<bdi className="title cut">{p.title}</bdi>
			{p.detail && <span className="detail cut">{p.detail}</span>}
		</button>
		{p.end && <span className="end">{typeof p.end === "string" ? <span className="number">{p.end}</span> : p.end}</span>}
		{p.acts && <span className="acts">{p.acts}</span>}
	</div>
);

/** Rows that belong together, under a heading with how many there are. `closed` makes it one that folds. */
export function Group(p: { title: string; count?: number; icon?: Child; closed?: boolean; acts?: Child; children?: Child }) {
	const [closed, setClosed] = useState(p.closed ?? false);
	const head = (
		<>
			{p.closed === undefined ? p.icon : closed ? <ChevronRight size={14} /> : <Down />}
			{p.title}
			{p.count !== undefined && <span className="number">{p.count}</span>}
		</>
	);
	return (
		// biome-ignore lint/a11y/useSemanticElements: a <fieldset> is for forms.
		<div className="group" role="group" aria-label={p.title}>
			{p.closed === undefined ? (
				<div className="head">{head}</div>
			) : (
				<button type="button" className="head" aria-expanded={!closed} onClick={() => setClosed(!closed)}>
					{head}
				</button>
			)}
			{p.acts && <span className="acts">{p.acts}</span>}
			{!closed && p.children}
		</div>
	);
}

/** Several views of one thing. What is shown under them is a `role="tabpanel"` with `aria-labelledby={`tab-${id}`}`. */
export function Tabs<T extends string>(p: {
	tabs: { id: T; label: string; end?: Child }[];
	on: T;
	onChange: (id: T) => void;
	label: string;
}) {
	return (
		<div className="tabs" role="tablist" aria-label={p.label} {...useArrows("button", { across: true, pick: true })}>
			{p.tabs.map(({ id, label, end }) => (
				<button
					type="button"
					role="tab"
					key={id}
					id={`tab-${id}`}
					aria-selected={id === p.on}
					onClick={() => id !== p.on && p.onChange(id)}
				>
					{label}
					{end}
				</button>
			))}
		</div>
	);
}
