/** How much a chat shows: Simple, Steps, Everything, or the user's own choice of the parts. It is only a matter of the page: the chat keeps all. */

import type { Item, SettingValue, ToolItem } from "../../api";
import { ChevronDown, Eye } from "../../view/icons";
import { Segments, Switch } from "../parts/field";
import { Menu } from "../parts/menu";
import { arbor, run } from "../program";
import { useRef, useState } from "../view";

export const SHOWS = "look.shows";
/** "steps": a row for each. Without it what the model does between two texts is one line in plain words. */
type Part = "steps" | "commands" | "changes" | "numbers";
export type Parts = ReadonlySet<Part>;
export interface Shows { parts: Parts; /** What the model thinks, which has a switch of its own. */ thinks: boolean }

const VIEWS: { name: string; tip: string; parts: Part[] }[] = [
	{ name: "Simple", tip: "The answers, and one line for the work between them", parts: [] },
	{ name: "Steps", tip: "A row for each step", parts: ["steps", "changes", "numbers"] },
	{ name: "Everything", tip: "Commands and what they say are open, too", parts: ["steps", "commands", "changes", "numbers"] },
];
const SWITCHES: [Part, string][] = [["commands", "Commands and output"], ["changes", "Changes in files"], ["numbers", "Times and speeds"]];

export const partsOf = (value: SettingValue | undefined): Parts => new Set((Array.isArray(value) ? value : []) as Part[]);
const viewOf = (parts: Parts): string => VIEWS.find((view) => view.parts.length === parts.size && view.parts.every((part) => parts.has(part)))?.name ?? "Own";
const set = (parts: Iterable<Part>) => void run(arbor.backend.set(SHOWS, [...parts]));
const turned = (parts: Parts, part: Part) => (parts.has(part) ? [...parts].filter((each) => each !== part) : [...parts, part]);

/** Under a chat. */
export function ShowsMenu({ parts }: { parts: Parts }) {
	const [open, setOpen] = useState(false);
	const button = useRef<HTMLButtonElement | null>(null);
	const now = viewOf(parts);
	return (
		<>
			<button type="button" ref={button} className="shows" aria-haspopup="menu" aria-expanded={open} aria-label={`How much the chat shows: ${now}`} data-tip="How much the chat shows" onClick={() => setOpen(!open)}>
				<Eye size={14} />{now}<ChevronDown size={12} />
			</button>
			{open && button.current && (
				<Menu
					at={button.current} end label="How much the chat shows" onClose={() => setOpen(false)}
					items={[
						...VIEWS.map((view) => ({ label: view.name, detail: view.tip, checked: view.name === now, onPick: () => set(view.parts) })),
						"-",
						...SWITCHES.map(([part, label]) => ({ label, checked: parts.has(part), onPick: () => set(turned(parts, part)) })),
					]}
				/>
			)}
		</>
	);
}

/** In the settings. */
export function ShowsControl({ value }: { value: SettingValue }) {
	const parts = partsOf(value);
	const now = viewOf(parts);
	return (
		<div className="shows-control">
			<Segments
				label="How much a chat shows" value={now} onChange={(name) => set(VIEWS.find((view) => view.name === name)?.parts ?? parts)}
				options={[...VIEWS.map(({ name, tip }) => ({ value: name, label: name, tip })), ...(now === "Own" ? [{ value: now, label: now }] : [])]}
			/>
			{SWITCHES.map(([part, label]) => (
				<label key={part}><Switch label={label} on={parts.has(part)} onChange={() => set(turned(parts, part))} /><span aria-hidden="true">{label}</span></label>
			))}
		</div>
	);
}

// ---- One line for several steps

/** Whether an item goes into the line. A question, what the user is told, pictures and sub sessions always stand by themselves. */
export function isFolded(item: Item, { parts, thinks }: Shows): boolean {
	if (parts.has("steps")) return false;
	if (item.type === "thinking") return !thinks;
	if (item.type !== "tool" || (item.state === "waits" && item.ask) || item.files.length || item.session || item.kind === "question") return false;
	return !(item.kind === "command" && parts.has("commands")) && !(item.kind === "edit" && parts.has("changes"));
}

const counted = (count: number, one: string) => `${count} ${one}${count === 1 ? "" : "s"}`;
const times = (what: string) => (count: number) => (count === 1 ? what : `${what} ${count} times`);
const some = (verb: string, one: string) => (count: number) => `${verb} ${count === 1 ? `a ${one}` : counted(count, one)}`;
/** What is said of each kind, in the order it is said: what changed something or left this computer first, as the end may be cut. */
const WORDS: [ToolItem["kind"][], now: string, past: (count: number) => string][] = [
	[["edit"], "Changes a file", some("changed", "file")],
	[["command"], "Runs a command", some("ran", "command")],
	[["connector", "mcp"], "Uses a connected tool", times("used a connected tool")],
	[["media"], "Uses a media model", times("used a media model")],
	[["browser"], "Uses the browser", times("used the browser")],
	[["web"], "Looks on the web", times("looked on the web")],
	[["memory"], "Uses its memory", times("used its memory")],
	[["read"], "Reads", some("read", "file")],
	[["session", "question"], "Works on it", (count) => (count === 1 ? "took another step" : `took ${count} other steps`)],
];
/** Only "Read a.ts" reads a file; a search and a list are looks. */
const isLook = (item: ToolItem) => item.kind === "read" && !/^Read /.test(item.title);
/** One plain call of the usual ways to run a project's tests: with more behind it, its good end isn't theirs. */
const isTest = ({ detail }: ToolItem) => /^((npm|pnpm|yarn|bun|deno|cargo|go|dotnet)( run)? test|(npx )?(pytest|jest|vitest))(\s[^|;&<>\n]*)?$/.test(detail.trim());
const isLeft = ({ output }: ToolItem) => /\bleft running, as process \d+\./.test(output);
const isTested = (item: ToolItem) => isTest(item) && !isLeft(item);
/** Programs that send something to another computer, by their names in the line. */
const SENDS = /(?:^|[|;&(\n]|\bsudo\s)\s*(?:(git)\s+(?:-\S+\s+\S+\s+)*(push)|(npm|pnpm|yarn|bun|cargo)\s+(publish)|(docker)\s+(push)|(curl|wget|scp|sftp|ssh|rsync|gh|iwr|irm|Invoke-WebRequest|Invoke-RestMethod))(?=\s|$)/gi;

/**
 * What these steps did, in plain words. It says only what the rows know: what was called, how often, and how each ended; never what it
 * was good for. `state`: "failed" when nothing came after a failure.
 */
export function plain(items: readonly Item[]): { words: string; state: "working" | "failed" | "done" } {
	const tools = items.filter((item) => item.type === "tool");
	const said: string[] = [];
	const running = tools.findLast(({ state }) => state === "running" || state === "writing" || state === "waits");
	const thinks = items.some((item) => item.type === "thinking" && item.took === null);
	if (running) said.push(running.state === "running" ? (WORDS.find(([kinds]) => kinds.includes(running.kind))?.[1] ?? "") : running.state === "waits" ? "Waits" : "Prepares a step");
	else if (thinks) said.push("Thinks");
	const of = (state: ToolItem["state"]) => tools.filter((item) => item.state === state);
	const name = (those: ToolItem[], how: string) => those.length && said.push(`${counted(those.length, those.every(({ kind }) => kind === "command") ? "command" : "step")} ${how}`);
	const failed = of("failed");
	name(failed, "failed");
	let commands = of("done").filter(({ kind }) => kind === "command");
	const lastFailed = failed.at(-1);
	if (lastFailed && failed.every(({ kind }) => kind === "command")) {
		const after = commands.filter((item) => tools.indexOf(item) > tools.indexOf(lastFailed)).length;
		if (after) said.push(`${after} more ran after ${failed.length === 1 ? "it" : "them"}`);
		if (commands.length > after) said.push(`${commands.length - after} ran before`);
		commands = commands.filter(isLeft);
	}
	name(of("refused"), "refused");
	name(of("stopped"), "stopped");
	/** What some of the steps did. `tests`: what is said of the project's tests. */
	const tell = (some: ToolItem[], tests: string): string[] => WORDS.flatMap(([kinds, , past]) => {
		const own = some.filter((item) => kinds.includes(item.kind) && !isLook(item));
		if (kinds[0] === "command") {
			const counts = own.filter((item) => commands.includes(item));
			const left = counts.filter(isLeft).length;
			const ran = counts.filter(isTested).length;
			const rest = counts.length - left - ran;
			const sent = own.flatMap(({ detail }) => [...detail.matchAll(SENDS)]).map(([, ...parts]) => parts.filter(Boolean).join(" "));
			return [
				rest && past(rest), ran && tests, left && `left ${left === 1 ? "a command" : counted(left, "command")} running`, sent.length && `used ${[...new Set(sent)].join(", ")}`,
			].filter((words) => typeof words === "string");
		}
		// A file that was changed three times is one file.
		const count = kinds[0] === "edit" || kinds[0] === "read" ? new Set(own.map(({ title }) => title.replace(/^\S+ /, ""))).size : own.length;
		const looks = kinds[0] === "read" ? some.filter(isLook).length : 0;
		return [count && past(count), looks && times("searched the files")(looks)].filter((words) => typeof words === "string");
	});
	const done = of("done");
	const last = commands.findLast(isTested);
	// The good end of the tests says something of what was there then, and nothing of what was changed after it.
	const isOver = last && tools.slice(tools.indexOf(last) + 1).some(({ kind, state }) => !["read", "web", "memory"].includes(kind) && state !== "refused");
	if (last && isOver) {
		const later = tell(done.slice(done.indexOf(last) + 1), "");
		said.push(...tell(done.slice(0, done.indexOf(last) + 1), "ran the project's tests"), ...later.map((words, index) => (index ? words : `then ${words}`)));
	} else said.push(...tell(done, "ran the project's tests, no error"));
	const words = said.join(", ") || "Thought";
	return { words: words[0].toUpperCase() + words.slice(1), state: running || thinks ? "working" : lastFailed && lastFailed === tools.at(-1) ? "failed" : "done" };
}
