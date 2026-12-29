/** What a session is made of, a row each: messages, words, thoughts, and what was done, with its questions where they stand. */

import { type Answer, type Ask as Asked, type BrowserPage, honest, type MessageItem, type NoteItem, type Origin, type Provider, type TextItem, type ToolItem } from "../../api";
import { Clock, RotateCcw, Terminal } from "../../view/icons";
import { titlesOf, useModelOptions, useOffered } from "../models";
import { Finds } from "../pages/privacy";
import { ProviderDialog } from "../pages/providers";
import { Button, IconButton, Link } from "../parts/button";
import { Choice } from "../parts/choice";
import { Field } from "../parts/field";
import { giveKeys } from "../parts/keys";
import { Mark, type MarkState } from "../parts/mark";
import { isTheirs, type MenuItems, useMenu } from "../parts/menu";
import { Answers, Ask, Long, Mine, Path, Step, useSeen } from "../parts/turn";
import { arbor, go, notice, run, useClock, useSession } from "../program";
import { lasted, short, nameOf } from "../say";
import { count, isWhole, unified } from "../text/compare";
import { Change, Code, type Leads, Text, useCopying } from "../text/text";
import { type Child, memo, names, useEffect, useLayoutEffect, useMemo, useState } from "../view";
import type { Followed, Shown } from "./follow";
import { Attached, Media } from "./media";
import { partsOf } from "./pieces";
import type { Asks } from "./rewind";
import { leaves, plain, type Shows } from "./shows";

/** What a row may do. The same object as long as the leads are the same. */
export interface Hand {
	followed: Followed;
	leads: Leads;
	/** What stands in the chat, and what of it is open but for what was folded by hand. */
	shows: Shows;
	/** Asks how to go back to before a message, or to undo that. Missing: nothing goes back here. While the session works it says so. */
	back?: (asks: Asks) => void;
	/** Whether it rests now, not when the row was drawn: only then it can go back. */
	rests: () => boolean;
	/** Shows where a piece that this message quotes stands in the chat. */
	lead: (item: MessageItem, quote: string) => void;
	/** A reply to a file in the chat. Missing: nothing can be said here. */
	reply?: (quote: string, file: string) => void;
}

export const stateOf = (state: string): MarkState | undefined =>
	({ working: "working", waitsForYou: "waits", waitsForOthers: "others", failed: "failed" } as const)[state];

/** The name of another session, which leads there. */
export function SessionLink({ id }: { id: string }) {
	const info = useSession(id);
	return info ? (
		<Link onPress={() => go({ page: "chat", session: id })}><bdi>{info.title}</bdi></Link>
	) : (
		<span className="quiet">A session that is gone</span>
	);
}

/** The browser's page that a session works on: the last one it opened, as the pages stand in the order in which they were opened. */
export const pageOf = (pages: readonly BrowserPage[], session: string): BrowserPage | undefined => pages.filter((page) => page.session === session).at(-1);
const showPage = (session: string) => void run(arbor.browser.pages().then((pages) => {
	const page = pageOf(pages, session);
	if (page) go({ page: "browser", id: page.id, session });
	else notice.set({ text: "The page that this session used in the browser is closed.", bad: false });
}));

const from = (origin: Origin): Child =>
	origin.by === "session" ? <>From <SessionLink id={origin.session} /></> : origin.by === "itself" ? "From this session's timer or command"
	: origin.by === "schedule" ? <>From the schedule <Link onPress={() => go({ page: "schedules" })}><bdi>{origin.name}</bdi></Link></> : origin.by === "elsewhere" ? `From ${origin.name}` : null;

/** The user's own words; what they quote leads to its place. */
const Typed = ({ item, hand }: { item: MessageItem; hand: Hand }): Child =>
	partsOf(item.text).map(({ quote, text }, index) => (quote ? (
		<button type="button" key={index} className="quoted" dir="auto" data-tip="Show where it stands" onClick={() => hand.lead(item, text)}>{item.files.includes(text) ? nameOf(text) : text}</button>
	) : <Text key={index} text={text} leads={hand.leads} typed />));

/** What woke the session: Arbor's own words about it, taken apart. Null: it says something else. */
export function wokenBy(text: string): { what: "timer" | "command"; when: string; note: string; says: string; log: string; output: string; bad: boolean } | null {
	const [, set, note, more = ""] = /^The timer you set at (\S+ \S+) went off: (.*)(?:\n([^]*))?$/.exec(text) ?? [];
	if (set) return { what: "timer", when: `set ${set}`, note, says: more, log: "", output: "", bad: false };
	const [, line, how, rest] = /^The command `(.+?)` (that was left running .+?, after [\d,]+ \w+|has ended, but .+?|was stopped by the user|that went on .+?)\. ([^]*)$/.exec(text) ?? [];
	if (!line) return null;
	const [, says, log, output] = /^([^]*?)All its output is in (.+?); it ends so:\n([^]*)$/.exec(rest) ?? ["", rest, "", ""];
	return { what: "command", when: how.replace(/^that was left running |^that /, ""), note: line, says: says.trim(), log, output, bad: /^that was left running failed/.test(how) };
}

/** A timer that went off, or a command that ended: what it is, when, and its note or its line. */
function Woken({ item, leads }: { item: MessageItem; leads: Leads }): Child {
	const woken = useMemo(() => wokenBy(item.text), [item.text]);
	if (!woken) return <><div className="from">{from(item.from)}</div><Text text={item.text} leads={leads} /></>;
	const { what, when, note, says, log, output, bad } = woken;
	return (
		<div className="woken">
			<div className="from">{what === "timer" ? <Clock size={14} /> : <Terminal size={14} />}<b>{what === "timer" ? "Timer" : "Command"}</b><span className={bad ? "less" : undefined}>{when}</span></div>
			{what === "timer" ? <Text text={note} leads={leads} typed /> : <Code text={honest(note)} language="sh" whole />}
			{says && <Text text={says} leads={leads} typed />}
			{output && <pre className="output">{output}</pre>}
			{log && <Link onPress={() => void run(arbor.shell.openFile(log, null))}>Open its output</Link>}
		</div>
	);
}

function Message({ item, hand }: { item: MessageItem; hand: Hand }) {
	const own = item.from.by === "user";
	const { back } = hand;
	const rewind = () => back?.({ item });
	const { entries, buttons } = useCopying(item.text, own, own && back && <IconButton icon={<RotateCcw size={14} />} label="Rewind to before this message" onPress={rewind} />);
	const menu = (): MenuItems => (own && back ? ["-", { label: "Rewind to before this message", icon: <RotateCcw size={16} />, disabled: !hand.rests(), onPick: rewind }, { label: "Change and send again", disabled: !hand.rests(), onPick: () => back({ item, edit: true }) }] : []);
	return (
		<Mine items={() => [...entries(), ...menu()]}>
			{own ? <Typed item={item} hand={hand} /> : item.from.by === "itself" || item.from.by === "elsewhere" ? <Woken item={item} leads={hand.leads} /> : (
				<><div className="from">{from(item.from)}</div><Text text={item.text} leads={hand.leads} /></>
			)}
			<Attached files={item.files} />
			{buttons}
		</Mine>
	);
}

/** The model's words. */
function Said({ item, row, leads }: { item: TextItem; row: Shown; leads: Leads }) {
	const { entries, buttons } = useCopying(item.text);
	const { open, menu } = useMenu(entries, "This message");
	return (
		<Step first={row.first} last={row.last}>
			<div className={names("step-inside said", row.last && "ends")} onContextMenu={(event) => row.grows || isTheirs(event) || open(event)}>
				<Text text={item.text} streaming={row.grows} leads={leads} />
				{!row.grows && buttons}
			</div>
			{menu}
		</Step>
	);
}

/** The line under a question that says what "don't ask again" means for any command. It names its button, as in a narrow page it stands under "Reject". */
const COMMANDS = "any-command";

/** "for `npm test` in this project": the names in it are code. */
export const withCode = (text: string): Child => text.split("`").map((part, index) => (index % 2 ? <code key={index} className="mono">{part}</code> : part));

/** One of the user's models is the answer. */
function ModelAnswer({ onPick }: { onPick: (name: string) => void }) {
	const [value, setValue] = useState("");
	const { options, groups } = useModelOptions(value);
	return (
		<div className="buttons">
			<Choice label="Model" none="Choose a model" options={options} groups={groups} value={value || undefined} onChange={setValue} />
			<Button kind="go" disabled={!value} onPress={() => onPick(value)}>Take this one</Button>
		</div>
	);
}

const TITLES: Partial<Record<ToolItem["kind"], string>> = { command: "Run this command?", edit: "Change this?", session: "Start this session?" };

function Question({ item, ask, hand, active }: { item: ToolItem; ask: Asked; hand: Hand; active: boolean }) {
	const [secret, setSecret] = useState("");
	const [sent, setSent] = useState(false);
	/** Enter was pressed where it isn't enough. */
	const [short, setShort] = useState(false);
	const seen = useSeen(ask);
	const missing = useMemo(() => item.detailKind === "diff" && !isWhole(item.detail), [item.detailKind, item.detail]);
	// Something else is asked: nothing of the answer before counts for it.
	useLayoutEffect(() => (setSecret(""), setSent(false), setShort(false)), [ask]);
	useEffect(() => void (item.cut && ask.type === "approval" && hand.followed.whole(item.id)), [item.cut, ask]);
	const answer = (given: Answer) => {
		if (sent) return;
		setSent(true);
		void run(arbor.backend.answer(hand.followed.session, item.id, given)).then((well) => well || setSent(false));
	};
	if (ask.type === "question" && item.tool === "hooks") {
		// A yes lets these commands run from now on: they stand here letter by letter, and all of them.
		const [, words, commands] = /^([^]*?)\n\n([^]*)$/.exec(ask.question) ?? ["", "", ask.question];
		return (
			<Ask title="A question for you" seen={seen}>
				<div className="what">{honest(words)}</div>
				<Long {...seen.long}><div className="command mono" dir="ltr">{honest(commands)}</div></Long>
				<Answers answers={ask.options} disabled={sent} onPick={(text) => (text !== ask.options[0] || seen.seen()) && answer({ type: "question", text })} />
			</Ask>
		);
	}
	if (ask.type === "question") {
		return (
			<Ask title="A question for you">
				<Text text={ask.question} leads={hand.leads} />
				{ask.found && <Finds found={ask.found} />}
				{ask.models ? <ModelAnswer onPick={(text) => answer({ type: "question", text })} /> : ask.options.length > 0 && <Answers answers={ask.options} onPick={(text) => answer({ type: "question", text })} />}
			</Ask>
		);
	}
	if (ask.type === "secret") {
		const give = () => secret && answer({ type: "secret", value: secret });
		return (
			<Ask title="A secret is needed" about={honest(ask.name)}>
				<p><span className="quiet">The model says why:</span> <bdi>{honest(ask.why)}</bdi></p>
				<div className="secret"><Field value={secret} onChange={setSecret} label={ask.name} secret onEnter={give} /></div>
				<p className="quiet">It goes into the vault. No model and no session sees it.</p>
				<div className="buttons">
					<Button kind="go" disabled={!secret || sent} onPress={give}>Keep it in the vault</Button>
					<Button kind="plain" disabled={sent} onPress={() => answer({ type: "secret", value: null })}>Don't give it</Button>
				</div>
			</Ask>
		);
	}
	if (ask.type === "use") {
		const use = (yes: boolean) => answer({ type: "use", yes });
		return (
			<Ask title={`Use “${honest(ask.label)}”?`} about={honest(ask.about)}>
				<p>{honest(ask.who[0].toUpperCase() + ask.who.slice(1))} wants its {ask.fields.join(", ")}{ask.at && <> for <bdi className="mono">{honest(ask.at)}</bdi></>}.</p>
				<p className="quiet">{ask.each ? "You chose to be asked each time, in Bypass too." : "It is the first time on this site."}</p>
				<div className="buttons">
					<Button kind="go" disabled={sent} onPress={() => use(true)}>Use it</Button>
					<Button kind="plain" disabled={sent} onPress={() => use(false)}>Don't</Button>
				</div>
			</Ask>
		);
	}
	const decide = (yes: boolean, again = false) => answer({ type: "approval", yes, again, words: "" });
	// Only what is here as a whole can be allowed.
	const ready = active && !item.cut && !missing;
	const allow = (again: boolean) => seen.seen() && decide(true, again);
	const hint = (keys: string) => (ready ? keys : undefined);
	/** What can't be undone or leaves this computer isn't allowed by Enter alone, which one also presses without looking. */
	const { warns } = ask;
	const again = ask.again === null ? null : honest(ask.again);
	return (
		<Ask
			title={TITLES[item.kind] ?? "Allow this?"}
			what={ask}
			seen={seen}
			keys={ready ? (key) => {
				if (key === "no") decide(false);
				else if (warns) key === "yes" ? setShort(true) : decide(true);
				else if (key === "yes" || ask.again !== null) decide(true, key === "always");
			} : undefined}
			notByEnter={warns ? () => setShort(true) : undefined}
		>
			{item.detailKind !== "command" && <div className="what" data-file={fileOf(item)}>{honest(item.title)}</div>}
			<Long {...seen.long}>{item.detailKind === "command" ? <div className="command mono" dir="ltr">{honest(item.detail)}</div> : <Detail item={item} whole />}</Long>
			{item.cut && <p className="why">This is only its beginning. <Link onPress={() => void hand.followed.whole(item.id)}>Load the rest</Link></p>}
			{missing && !item.cut && <p className="why">A part of this change is missing here, so it can't be allowed.</p>}
			{ask.why.map((why) => {
				// After an empty line stands what the reason is about, one in a line: the files that would be gone, say.
				const [, words, list] = /^([^]*)\n\n([^]*)$/.exec(why) ?? ["", why, ""];
				return (
					<div key={why}>
						<p className="why">{withCode(honest(words))}</p>
						{list && <Long {...seen.long}><div className="command mono" dir="ltr">{honest(list)}</div></Long>}
					</div>
				);
			})}
			<div className="buttons">
				<Button kind="go" keys={hint(warns ? "Ctrl Enter" : "Enter")} disabled={sent || item.cut || missing} onPress={() => allow(false)}>Allow</Button>
				{again !== null && (
					<Button keys={warns ? undefined : hint("Ctrl Enter")} disabled={sent || item.cut || missing} describedBy={ask.commands && COMMANDS} onPress={() => allow(true)}>Allow, and don't ask again {withCode(again)}</Button>
				)}
				<Button kind="plain" keys={hint("Esc")} disabled={sent} onPress={() => decide(false)}>Reject</Button>
			</div>
			{short && <p className="short" role="status">Enter alone isn't enough for this. Press Ctrl+Enter, or the button.</p>}
			{ask.commands && <p className="why" id={COMMANDS}>“Don't ask again” lets commands run without a question, but for what can't be undone or leaves this computer.</p>}
		</Ask>
	);
}

/** A change, or what else there is to read of a call. `whole`: all its lines at once. */
function Detail({ item, whole = false }: { item: ToolItem; whole?: boolean }): Child {
	const files = useMemo(() => (item.detailKind === "diff" ? unified(item.detail) : []), [item.detailKind, item.detail]);
	if (files.length) {
		return files.map(({ path, lines }, index) => (
			<div key={index}>
				{files.length > 1 && <div className="quiet" data-file={path}><Path>{honest(path)}</Path></div>}
				<Change path={path || item.title} lines={lines} whole={whole} />
			</div>
		));
	}
	return item.detail && <pre className="output">{honest(item.detail)}</pre>;
}

/** The file that a row is about, as our own tools for files name it. */
const fileOf = ({ kind, title }: ToolItem): string | undefined => (kind === "read" || kind === "edit" ? /^(?:Read|Edit|Make|Delete) ([^]+?)(?:, in every place)?$/.exec(title)?.[1] : undefined);

/** What was done, and to what: "Edit src/a.ts" has a verb, a command has not. */
function titleOf(item: ToolItem): [verb: string, what: Child] {
	const { kind, title, state } = item;
	if (state === "writing") return [title.replace(/_/g, " ").replace(/^\w/, (letter) => letter.toUpperCase()), null];
	if (kind === "command") return ["Run", <span className="mono">{title.split("\n")[0]}</span>];
	const [, verb, what] = /^(\S+)\s+([^]*)$/.exec(title) ?? [title, title, ""];
	return [verb, <span data-file={fileOf(item)}>{/[\\/]/.test(what) && !/\s|:\/\//.test(what) ? <Path>{what}</Path> : <bdi>{what}</bdi>}</span>];
}

const MARKS: Record<ToolItem["state"], MarkState> = {
	writing: "working", waits: "waits", running: "working", done: "done", failed: "failed", refused: "done", stopped: "done",
};

function Tool({ item, row, hand }: { item: ToolItem; row: Shown; hand: Hand }) {
	const ends = { first: row.first, last: row.last };
	const runs = item.state === "running";
	const now = useClock(runs);
	const other = useSession(item.session);
	const changed = useMemo(() => (item.detailKind === "diff" ? count(unified(item.detail).flatMap(({ lines }) => lines)) : null), [item.detailKind, item.detail]);
	if (item.state === "waits" && item.ask) {
		return <Step {...ends} state="waits"><Question item={item} ask={item.ask} hand={hand} active={row.asks} /></Step>;
	}
	const { parts } = hand.shows;
	const [verb, what] = titleOf(item);
	const words = { ...(parts.has("numbers") && { writing: `${short(item.written)} letters` }), refused: "Refused", stopped: "Stopped" } as Record<string, string>;
	const end = words[item.state] ?? (parts.has("numbers") && (runs ? lasted(now - item.at) : changed ? null : item.took !== null && item.took >= 50 && lasted(item.took)));
	const inside = [
		item.detail && (item.detailKind === "command" ? <Code key="detail" text={honest(item.detail)} language="sh" whole /> : <Detail key="detail" item={item} />),
		leaves(item) && <div key="to" className="quiet"><bdi>{honest(leaves(item))}</bdi></div>,
		item.output && <pre key="output" className="output">{item.output.trimEnd()}</pre>,
		item.cut && <Link key="cut" onPress={() => void hand.followed.whole(item.id)}>Show all of it</Link>,
	].filter(Boolean);
	const open = hand.followed.opened.get(row.key) ??
		(runs || item.state === "failed" || (item.state === "done" && ((item.kind === "edit" && parts.has("changes")) || (item.kind === "command" && parts.has("commands")))));
	const media = item.files.length > 0 && (
		<div className={names("media", item.show && item.files.length === 1 && "large")}>
			{item.files.map((path) => <Media key={path} path={path} show={item.show} onReply={hand.reply} />)}
			{item.show?.caption && <p className="quiet" dir="auto">{item.show.caption}</p>}
		</div>
	);
	return (
		<Step
			{...ends}
			state={(item.state === "done" && other && stateOf(other.state)) || MARKS[item.state]}
			verb={verb}
			what={item.session ? <SessionLink id={item.session} /> : item.kind === "browser" && what ? (
				<Link tip="Show it in Arbor's browser" onPress={(event) => (event.stopPropagation(), showPage(hand.followed.session))}>{what}</Link>
			) : what}
			end={<>{changed && <Counts {...changed} />} {end}</>}
			open={open || Boolean(media)}
			onOpen={inside.length ? () => hand.followed.fold(row.key, !open) : undefined}
		>
			{open && inside}
			{media}
		</Step>
	);
}

export const Counts = ({ added, removed }: { added: number; removed: number }) => (
	<>
		{added > 0 && <span className="more">+{added}</span>} {removed > 0 && <span className="less">−{removed}</span>}
	</>
);

/** The one failure that the button under it is about. */
const FAILURE = "failure";
/** Goes on with a turn that failed, for as long as nothing else has begun. When a provider was the reason its settings are beside it. */
function Again({ session, note }: { session: string; note: NoteItem }) {
	const info = useSession(session);
	const failed = info?.state === "failed" && !info.recorded;
	const [pressed, setPressed] = useState(false);
	useEffect(() => setPressed(false), [failed]);
	const providers = (useOffered() ?? []).map((each) => each.provider);
	const blamed = providers.find(({ id }) => id === note.provider);
	const title = titlesOf(providers).get(blamed?.id ?? "") ?? "";
	const [open, setOpen] = useState<{ provider: Provider; title: string } | null>(null);
	const again = async (button: Element) => {
		if (pressed) return;
		const list = button.closest<HTMLElement>("[tabindex]");
		setPressed(true);
		if (!(await run(arbor.backend.again(session)))) setPressed(false);
		// The button goes, and the keyboard was on it.
		else if ([button, document.body].includes(document.activeElement as Element)) giveKeys(list, { preventScroll: true });
	};
	return failed && (
		<div className="buttons">
			<Button icon={pressed ? <Mark state="working" /> : <RotateCcw size={16} />} describedBy={FAILURE} onPress={(event) => void again(event.currentTarget as Element)}>
				{pressed ? "Tries again" : "Try again"}
			</Button>
			{blamed && !pressed && <Button kind="plain" onPress={() => setOpen({ provider: blamed, title })}>Settings of {title}</Button>}
			{open && <ProviderDialog {...open} onClose={() => setOpen(null)} />}
		</div>
	);
}

/** Takes the last way back, back. While the session works it is there, but can't be pressed. */
function Undo({ session, onPress }: { session: string; onPress: () => void }) {
	const state = useSession(session)?.state;
	return <Button icon={<RotateCcw size={16} />} disabled={state !== "idle" && state !== "failed"} onPress={onPress}>Undo</Button>;
}

export const Row = memo(function Row({ row, hand }: { row: Shown; hand: Hand }): Child {
	const [item] = row.items;
	const ends = { first: row.first, last: row.last };
	const { followed } = hand;
	const folds = (open = followed.opened.get(row.key) ?? (item.type === "thinking" && hand.shows.thinks)) => ({ open, onOpen: () => followed.fold(row.key, !open) });
	const numbers = hand.shows.parts.has("numbers");
	const thinks = useClock(numbers && item.type === "thinking" && item.took === null);
	if (row.line) {
		const { words, state } = plain(row.items);
		return <Step {...ends} state={state} verb={<span className="summed">{honest(words)}</span>} tip={honest(words)} open={followed.opened.get(row.key) ?? false} onOpen={() => followed.fold(row.key, !followed.opened.get(row.key))} />;
	}
	if (row.items.length > 1) {
		const [, verb, what] = /^(\S+) (.+)$/.exec(plain(row.items).words) ?? [];
		return (
			<Step {...ends} {...folds()} state="done" verb={verb} what={what}>
				{row.items.map((each) => each.type === "tool" && <div key={each.id}>{titleOf(each)[1]}</div>)}
			</Step>
		);
	}
	switch (item.type) {
		case "message":
			return <Message item={item} hand={hand} />;
		case "text":
			return <Said item={item} row={row} leads={hand.leads} />;
		case "thinking":
			return (
				<Step {...ends} {...folds()} state={item.took === null ? "working" : "done"} verb={item.took === null ? "Thinks" : "Thought"} end={numbers && lasted(item.took ?? thinks - item.at)}>
					<div className="thinking"><Text text={item.text} streaming={item.took === null} /></div>
				</Step>
			);
		case "compacted":
			return (
				<Step {...ends} {...folds()} state="done" verb={item.way ? "Took the older part out" : "Made shorter"} end={numbers && item.after ? `${short(item.before)} to ${short(item.after)}` : undefined}>
					<div className="thinking"><Text text={item.summary} /></div>
				</Step>
			);
		case "note":
			return (
				<Step {...ends} state={item.level === "error" ? "failed" : undefined}>
					<div className="note quiet" dir="auto" id={row.fails ? FAILURE : undefined}>
						{withCode(item.text)}
						{(item.session || item.change) && <> <Link onPress={() => go(item.session ? { page: "chat", session: item.session, item: item.item } : { page: "history", session: followed.session })}>Show</Link></>}
					</div>
					{row.fails && <Again session={followed.session} note={item} />}
					{item.undo && hand.back && <Undo session={followed.session} onPress={() => hand.back?.({ item: null })} />}
				</Step>
			);
		case "tool":
			return <Tool item={item} row={row} hand={hand} />;
	}
});
