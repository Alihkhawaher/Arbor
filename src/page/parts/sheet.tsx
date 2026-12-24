import { type Child, useState } from "../view";
import { Button } from "./button";
import { Dialog } from "./dialog";

/** A screen that is read from the top: its name, what it is about, and what it has. */
export const Sheet = (p: { title: string; about?: Child; end?: Child; children?: Child }) => (
	<div className="screen narrow-aware">
		<div className="scrolls">
			<div className="column sheet">
				<div className="title-line"><h1>{p.title}</h1>{p.end}</div>
				{p.about && <p className="quiet">{p.about}</p>}
				{p.children}
			</div>
		</div>
	</div>
);

/**
 * A window with a form. What was typed (`changed`) goes only after a question, by whichever way out; what saves it closes it itself.
 * `end` is before its other buttons, `go` is the one that saves.
 */
export function FormDialog(p: { title: string; changed: boolean; out?: string; end?: Child; go?: Child; onClose: () => void; children?: Child }) {
	const [asks, setAsks] = useState(false);
	const close = () => (p.changed ? setAsks(true) : p.onClose());
	return (
		<Dialog title={p.title} onClose={close} foot={<>{p.end}<Button kind="plain" keys="Esc" onPress={close}>{p.out ?? "Cancel"}</Button>{p.go}</>}>
			{p.children}
			{asks && <Sure title="Throw away what you typed?" does="Throw it away" onClose={() => setAsks(false)} onYes={p.onClose}>It isn't saved yet.</Sure>}
		</Dialog>
	);
}

/** Asks before something that can't be taken back. */
export const Sure = (p: { title: string; does: string; onClose: () => void; onYes: () => void; children?: Child }) => (
	<Dialog
		title={p.title} onClose={p.onClose}
		foot={<>
			<Button kind="plain" keys="Esc" onPress={p.onClose}>Cancel</Button>
			<Button kind="risky" onPress={() => (p.onClose(), p.onYes())}>{p.does}</Button>
		</>}
	>
		<p className="quiet">{p.children}</p>
	</Dialog>
);

/** A long list by pieces: the first of them, and a button for the others. */
export function Some<T>({ all, first, draw }: { all: readonly T[]; first: number; draw: (item: T) => Child }) {
	const [whole, setWhole] = useState(false);
	return (
		<>
			{(whole ? all : all.slice(0, first)).map(draw)}
			{!whole && all.length > first && <div role="listitem"><Button kind="plain" onPress={() => setWhole(true)}>Show all {all.length.toLocaleString("en")}</Button></div>}
		</>
	);
}
