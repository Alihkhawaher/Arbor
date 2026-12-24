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
	{ name: "Steps", tip: "A line for each step", parts: ["steps", "changes", "numbers"] },
	{ name: "Everything", tip: "Commands and what they said, all open", parts: ["steps", "commands", "changes", "numbers"] },
];
const SWITCHES: [Part, string][] = [["commands", "Commands and what they said"], ["changes", "Changes in files"], ["numbers", "Times and speeds"]];

/** A switch of its own, as what the model thinks has: no view changes it. */
const CONTEXT = "look.context";
export const showsContext = (values: Record<string, SettingValue> | undefined): boolean => values?.[CONTEXT] !== false;

export const partsOf = (value: SettingValue | undefined): Parts => new Set((Array.isArray(value) ? value : []) as Part[]);
const viewOf = (parts: Parts): string => VIEWS.find((view) => view.parts.length === parts.size && view.parts.every((part) => parts.has(part)))?.name ?? "Own";
const set = (parts: Iterable<Part>) => void run(arbor.backend.set(SHOWS, [...parts]));
const turned = (parts: Parts, part: Part) => (parts.has(part) ? [...parts].filter((each) => each !== part) : [...parts, part]);

/** Under a chat. */
export function ShowsMenu({ parts, context }: { parts: Parts; context: boolean }) {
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
						"-", { label: "Context: how full it is", checked: context, onPick: () => void run(arbor.backend.set(CONTEXT, !context)) }, "-",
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

const times = (what: string) => (count: number) => (count === 1 ? what : `${what} ${count} times`);
const some = (verb: string, one: string) => (count: number) => `${verb} ${count === 1 ? `a ${one}` : `${count} ${one}s`}`;
/** What is said of each kind, while it runs and after. */
const WORDS: [ToolItem["kind"][], now: string, past: (count: number) => string][] = [
	[["edit"], "changing a file", some("changed", "file")],
	[["command"], "running a command", some("ran", "command")],
	[["connector", "mcp"], "using a connected tool", times("used a connected tool")],
	[["media"], "using a media model", times("used a media model")],
	[["browser"], "using the browser", times("used the browser")],
	[["web"], "looking on the web", times("looked on the web")],
	[["memory"], "using its memory", times("used its memory")],
	[["read"], "reading a file", some("read", "file")],
	[["session", "question"], "working", (count) => (count === 1 ? "took another step" : `took ${count} other steps`)],
];
/** Only "Read a.ts" reads a file; a search and a list are looks. */
const isLook = (item: ToolItem) => item.kind === "read" && !/^Read /.test(item.title);
/** The computer that a page of the web came from. */
const pageOf = ({ kind, title }: ToolItem) => (kind === "web" && /^Get \w+:\/\/(?:[^/?#\s]*@)?([^/?#\s@]+)/.exec(title)?.[1]) || "";
/** One plain call of the usual ways to run tests: with more behind it, its good end isn't theirs. */
const isTest = ({ detail, left }: ToolItem) => !left && /^((npm|pnpm|yarn|bun|deno|cargo|go|dotnet)( run)? test|(npx )?(pytest|jest|vitest))(\s[^|;&<>\n]*)?$/.test(detail.trim());
/** Whether its end is known. In a chat from before there was `left`, only the output says that a command still ran. */
const isOver = ({ output }: ToolItem) => !/\bleft running, as process \d+\./.test(output);
/** Something of it ran, or may have. A call with wrong arguments failed before that. */
const isBegun = ({ state, took }: ToolItem) => state === "running" || state === "done" || state === "stopped" || (state === "failed" && took !== null);
/** Programs that send something to another computer, by their names in the line. */
const SENDS = /(?:^|[|;&(\n]|\bsudo\s)\s*(?:(git)(?:\.exe)?\s+(?:-\S+\s+\S+\s+)*(push)|(npm|pnpm|yarn|bun|cargo)\s+(publish)|(docker)\s+(push)|(curl|wget|scp|sftp|ssh|rsync|gh|iwr|irm|Invoke-WebRequest|Invoke-RestMethod)(?:\.exe)?)(?=\s|$)/gi;
/** With these in the line a part of it may have been left out or have failed, and still it ended well. */
const MAY_SKIP = /[|;\n{`]|\$\(|[^&>]&[^&>]|\bif\b/;
const isWhole = ({ kind, detail, left }: ToolItem) => !left && !(kind === "command" && MAY_SKIP.test(detail));

/** One of three: it goes on, it was done, it may have been. What a call sends is read from the line before it runs: only a good end tells that it got there. */
const sure = (item: ToolItem, now: string, past: string, perhaps: string) => (!isWhole(item) || !["running", "done"].includes(item.state) ? perhaps : item.state === "running" ? now : past);
const sends = (item: ToolItem) => sure(item, "sending data to", "sent data to", "may have sent data to");
/** For the opened row: all the places. */
export const leaves = (item: ToolItem): string => (item.to?.length && isBegun(item) ? `${sentence(sends(item))} ${item.to.join(", ")}` : "");
const few = (places: string[]) => (places.length > 2 ? `${places[0]}, ${places[1]} and ${places.length - 2} more` : places.join(" and "));
const sentence = (words: string) => words[0].toUpperCase() + words.slice(1);

/**
 * What these steps did, in plain words. It says only what the rows know: what was called, how often, and how each ended; never what it
 * was good for. In front stand what goes on, what went wrong and what left this computer, as the end may be cut; the rest stands in the order in which each
 * thing happened last. `state`: "failed" when nothing came after a failure.
 */
export function plain(items: readonly Item[]): { words: string; state: "working" | "failed" | "done" } {
	const tools = items.filter((item) => item.type === "tool");
	const front: string[] = [];
	const running = tools.findLast(({ state }) => state === "running" || state === "writing" || state === "waits");
	const thinks = items.some((item) => item.type === "thinking" && item.took === null);
	if (running?.state === "running") front.push(isLook(running) ? "searching the files" : (WORDS.find(([kinds]) => kinds.includes(running.kind))?.[1] ?? "working"));
	else if (running) front.push(running.state === "waits" ? "waiting" : "working");
	else if (thinks) front.push("thinking");

	const of = (state: ToolItem["state"]) => tools.filter((item) => item.state === state);
	const one = (count: number) => (count === 1 ? "one" : String(count));
	/** "one command", "2 changes". What never ran, as its arguments were wrong, is only a step. */
	const many = (those: ToolItem[]) => {
		const are = (kind: ToolItem["kind"]) => those.every((item) => item.kind === kind && (isBegun(item) || item.state === "refused"));
		return `${one(those.length)} ${are("command") ? "command" : are("edit") ? "change" : "step"}${those.length === 1 ? "" : "s"}`;
	};
	/** What was refused is named: the user reads what they said no to. */
	const named = (those: ToolItem[]) => ` (${those.slice(0, 2).map(({ title }) => `"${title.length > 60 ? `${title.slice(0, 59).trimEnd()}…` : title}"`).join(those.length > 2 ? ", " : " and ")}${those.length > 2 ? ` and ${those.length - 2} more` : ""})`;
	const was = (those: ToolItem[], how: string) => those.length && front.push(`${many(those)} ${those.length === 1 ? "was" : "were"} ${how}`);
	const failed = of("failed");
	const lastFailed = failed.at(-1);
	if (lastFailed) front.push(`${many(failed)} failed`);
	let commands = of("done").filter(({ kind }) => kind === "command");
	if (lastFailed && failed.every((item) => item.kind === "command" && isBegun(item))) {
		const after = commands.filter((item) => tools.indexOf(item) > tools.indexOf(lastFailed)).length;
		const those = failed.length === 1 ? "it" : "them";
		if (after) front.push(`${one(after)} more ran after ${those}`);
		if (commands.length > after) front.push(`${one(commands.length - after)} ran before ${those}`);
		commands = commands.filter(({ left }) => left);
	}
	const yours = of("refused").filter(({ refusedBy }) => refusedBy === "user");
	if (yours.length) front.push(`you said no to ${many(yours)}${named(yours)}`);
	const others = of("refused").filter(({ refusedBy }) => refusedBy !== "user");
	was(others, `refused${named(others)}`);
	was(of("stopped"), "stopped");

	const rest: { at: number; words: string }[] = [];
	const add = (those: ToolItem[], words: (count: number) => string, count = those.length) => {
		const last = those.at(-1);
		if (last) rest.push({ at: tools.indexOf(last), words: words(count) });
	};
	const done = of("done");
	for (const [kinds, , past] of WORDS) {
		const own = kinds[0] === "command" ? commands.filter((item) => !item.left && !isTest(item)) : done.filter((item) => kinds.includes(item.kind) && !isLook(item) && !pageOf(item));
		// A file that was changed three times is one file.
		add(own, past, kinds[0] === "edit" || kinds[0] === "read" ? new Set(own.map(({ title }) => title.replace(/^\S+ /, ""))).size : own.length);
	}
	add(commands.filter(({ left }) => left), (count) => `left ${count === 1 ? "a command" : `${count} commands`} running`);
	// The good end of the tests says something of the files as they were then.
	const tests = commands.filter(isTest);
	const last = tests.at(-1);
	const isTrue = last && isOver(last) && !tools.slice(tools.indexOf(last)).some((item) => item.kind === "edit" && isBegun(item));
	add(tests, () => `ran the test command${isTrue ? ", it ended without an error" : ""}`);
	add(done.filter(isLook), times("searched the files"));
	const pages = done.filter(pageOf);
	add(pages, () => `read from ${few([...new Set(pages.map(pageOf))])}`);
	// What left this computer, in front too: the places where Arbor knows them, else the programs that send.
	const left = new Map<string, { names: Set<string>; isPlace: boolean }>();
	const put = (how: string, names: string[], isPlace: boolean) => {
		const all = left.get(how) ?? { names: new Set(), isPlace };
		left.set(how, all);
		for (const name of names) all.names.add(name);
	};
	// While a line runs that may leave the sending out, nothing is said of it yet.
	for (const item of tools.filter((each) => isBegun(each) && !pageOf(each) && (each.state !== "running" || isWhole(each)))) {
		const { to = [] } = item;
		if (to.length) put(sends(item), to, true);
		const names = item.kind === "command" ? [...new Set([...item.detail.matchAll(SENDS)].map(([, ...parts]) => parts.filter(Boolean).join(" ")))] : [];
		// More of them than places: one of them sends to where Arbor didn't see it.
		if (names.length > to.length) put(sure(item, "using", "used", "may have used"), names, false);
	}
	for (const [how, { names, isPlace }] of left) front.push(`${how} ${isPlace ? few([...names]) : [...names].join(", ")}`);
	const words = [...front, ...rest.sort((a, b) => a.at - b.at).map(({ words }) => words)].join(", ") || "thought";
	return { words: sentence(words), state: running || thinks ? "working" : lastFailed && lastFailed === tools.at(-1) ? "failed" : "done" };
}
