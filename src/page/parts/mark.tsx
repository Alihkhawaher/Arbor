import { type Child, names } from "../view";

/** `others`: it waits for sub sessions or an answer to its message, nothing for you to do. `fresh`: done since you looked. */
export type MarkState = "done" | "working" | "waits" | "others" | "failed" | "fresh";

const WORDS: Record<MarkState, string> = {
	done: "Done",
	working: "Working",
	waits: "Waits for you",
	others: "Waits for others",
	failed: "Failed",
	fresh: "New",
};
const line = { fill: "none", stroke: "currentColor", strokeWidth: 2, strokeLinecap: "round" };
const SHAPES: Record<MarkState, Child> = {
	done: <circle cx="7" cy="7" r="3" fill="currentColor" />,
	fresh: <circle cx="7" cy="7" r="3.5" fill="currentColor" />,
	working: <circle cx="7" cy="7" r="5.25" {...line} strokeDasharray="25 8" />,
	waits: <path d="M7 .75 13.25 7 7 13.25.75 7Z" fill="currentColor" />,
	others: <path d="M7 1.75 12.25 7 7 12.25 1.75 7Z" {...line} strokeWidth={1.5} strokeLinejoin="round" />,
	failed: <path d="m2.5 2.5 9 9m0-9-9 9" {...line} />,
};

/** The state of a step, a session, a server. The same everywhere, and a shape of its own beside its colour. */
export const Mark = ({ state }: { state: MarkState }) => (
	<svg
		className={names("mark", state)}
		viewBox={state === "done" ? "3 3 8 8" : "0 0 14 14"}
		role="img"
		aria-label={WORDS[state]}
	>
		{SHAPES[state]}
	</svg>
);

/** How much of something is done or full. `line`: where it is compacted, say. */
export const Progress = (p: { value: number; max?: number; line?: number; label: string }) => {
	const share = (value: number) => `${Math.min(100, Math.max(0, (100 * value) / (p.max ?? 1)))}%`;
	return (
		// biome-ignore lint/a11y/useFocusableInteractive: it only tells.
		<div
			className="bar"
			role="progressbar"
			aria-label={p.label}
			aria-valuemin={0}
			aria-valuemax={p.max ?? 1}
			aria-valuenow={p.value}
		>
			{p.value > 0 && <i style={{ width: share(p.value) }} />}
			{p.line !== undefined && <u style={{ left: share(p.line) }} />}
		</div>
	);
};

/** What stands where nothing is yet: what will be here, and the one thing to do about it. */
export const Empty = (p: { icon?: Child; title: string; children?: Child }) => (
	<div className="empty">
		{p.icon}
		<b>{p.title}</b>
		{p.children}
	</div>
);
