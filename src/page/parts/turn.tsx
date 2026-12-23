import { type Child, type Happening, names, useEffect, useRef, useState } from "../view";
import { ChevronRight } from "../../view/icons";
import { Button } from "./button";
import { Mark, type MarkState } from "./mark";

/** Your message. */
export const Mine = ({ children, onMenu }: { children?: Child; onMenu?: (event: Happening<MouseEvent>) => void }) => (
	<div className="mine" onContextMenu={onMenu}>
		{children}
	</div>
);

/** A path, cut in its folders and not in its name when there is no room. */
export function Path({ children }: { children: string }) {
	const cut = Math.max(children.lastIndexOf("/"), children.lastIndexOf("\\")) + 1;
	return (
		<span className="path" title={children}>
			<span>{children.slice(0, cut)}</span>
			<span>{children.slice(cut)}</span>
		</span>
	);
}

export interface StepProps {
	state?: MarkState;
	/** What was done, in a word: Read, Search, Edit, Run. */
	verb?: Child;
	/** To what. */
	what?: Child;
	/** At the end of the line: how long, how many, how much changed. */
	end?: Child;
	/** Under the line. With `folds` it opens and closes. */
	children?: Child;
	folds?: "open" | "closed";
	/** The trunk begins or ends here. */
	first?: boolean;
	last?: boolean;
}

/** A step of a turn: one mark on the trunk, one line of text, and under it what there is to see. Text has no mark. */
export function Step(p: StepProps) {
	const [open, setOpen] = useState(p.folds !== "closed");
	const folds = Boolean(p.folds && p.children);
	const line = (
		<>
			<span className="verb">{p.verb}</span>
			{p.what && <span className="cut">{p.what}</span>}
			{folds && <ChevronRight size={14} className="fold" />}
			{p.end && <span className="number end">{p.end}</span>}
		</>
	);
	return (
		<div className={names("step", p.first && "first", p.last && "last")}>
			{p.state && <Mark state={p.state} />}
			{p.verb &&
				(folds ? (
					<button type="button" className="step-line" aria-expanded={open} onClick={() => setOpen(!open)}>
						{line}
					</button>
				) : (
					<div className="step-line">{line}</div>
				))}
			{p.children && (!folds || open) && (p.verb ? <div className="step-inside">{p.children}</div> : p.children)}
		</div>
	);
}

/** Keys count only from here on: what was being typed when the question came must not answer it. */
const DEAF = 500;

/** Something waits for you, answered where it stands. `keys` are called for Enter, Ctrl+Enter and Esc on the page. */
export function Ask(p: { title: string; about?: Child; keys?: (key: "yes" | "always" | "no") => void; children?: Child }) {
	const keys = useRef(p.keys);
	keys.current = p.keys;
	// Once, not at each drawing: the half second must end while something else goes on on the page.
	useEffect(() => {
		const since = performance.now();
		const listen = (event: KeyboardEvent) => {
			const key = event.key === "Escape" ? "no" : event.key !== "Enter" ? "" : event.ctrlKey || event.metaKey ? "always" : "yes";
			const at = event.target as HTMLElement;
			// A field with text in it, or a button that has the keyboard, takes Enter for itself.
			const busy = at.matches?.("button, a, [role=menu] *, [role=listbox], input") || Boolean((at as HTMLTextAreaElement).value);
			const floats = document.querySelector("dialog[open], :popover-open:not(.tip)");
			if (!keys.current || !key || event.defaultPrevented || event.repeat || floats || (key !== "no" && busy)) {
				return;
			}
			event.preventDefault();
			if (performance.now() - since > DEAF) {
				keys.current(key);
			}
		};
		// Before the message box, which would send.
		addEventListener("keydown", listen, true);
		return () => removeEventListener("keydown", listen, true);
	}, []);
	return (
		// biome-ignore lint/a11y/useSemanticElements: a <fieldset> is for forms.
		<div className="ask" role="group" aria-label={p.title}>
			<h3>
				{p.title}
				{p.about && <span className="cut">{p.about}</span>}
			</h3>
			{p.children}
		</div>
	);
}

/** Answers to choose from, one under the other. */
export const Answers = (p: { answers: string[]; onPick: (answer: string) => void }) => (
	<div className="answers">
		{p.answers.map((answer) => (
			<Button key={answer} onPress={() => p.onPick(answer)}>
				<bdi>{answer}</bdi>
			</Button>
		))}
	</div>
);
