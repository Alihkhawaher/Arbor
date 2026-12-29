/** The screen of one session. */

import type { ChatForm, Message, MessageItem, NoteItem, Project, SessionChange, SessionInfo, SettingValue, State } from "../../api";
import { FolderPlus, Globe, Lightbulb, MoreHorizontal } from "../../view/icons";
import { Files } from "../files";
import { openBeside } from "../pages/browser";
import { Button, IconButton } from "../parts/button";
import { Dialog } from "../parts/dialog";
import { Field, Segments, Switch } from "../parts/field";
import { isEscOurs } from "../parts/keys";
import { LongList, type LongListHold } from "../parts/long-list";
import { Empty } from "../parts/mark";
import { MenuButton, type MenuItems } from "../parts/menu";
import { FormDialog, Sure } from "../parts/sheet";
import { draftOf, keepDraft } from "../kept";
import { arbor, begun, go, notice, run, say, useAsked, useSession } from "../program";
import { nameOf } from "../say";
import type { Child } from "../view";
import { useEffect, useMemo, useRef, useState } from "../view";
import { Beside, Fill, Numbers, Parent } from "./beside";
import { FolderName, MessageBox } from "./box";
import { failureOf, type Shown, useFollowed, waiting } from "./follow";
import { type Hand, Row } from "./items";
import { useFileMenu } from "./named";
import { Marking, type Piece, point, unwritten } from "./pieces";
import { type Asks, RewindList, RewindSheet } from "./rewind";
import { partsOf, SHOWS, type Shows, ShowsMenu, showsContext } from "./shows";

/** `item`: what is shown first, in place of the end. */
export function SessionScreen({ id, item }: { id: string; item?: number }) {
	const info = useSession(id);
	const followed = useFollowed(id);
	const [again, setAgain] = useState(0);
	const files = useMemo(() => new Files(info?.folder ?? ""), [info?.folder]);
	// What was named before it was there may have been made since.
	useEffect(() => files.again(), [files, info?.state]);
	const leads = files.leads.use();
	const working = info?.state === "working";
	const latest = useRef(info);
	latest.current = info;
	/** Whether something stands in the message box, and which question waited when it was begun. */
	const [writes, setWrites] = useState(() => draftOf(id).text !== "" || Boolean(draftOf(id).pieces?.length));
	const onWrites = (on: boolean) => {
		const draft = draftOf(id);
		// Kept with the text: it is still the answer when the page was loaded again meanwhile.
		if (on && draft.asked === undefined) keepDraft(id, { ...draft, asked: followed.chat?.items.find(waiting)?.id ?? null });
		setWrites(on);
	};

	/** Puts a text into the message box, in front of what is there. */
	const putBack = (text: string, own: string[]) => {
		const { text: typed, files: with_, pieces = [], ...draft } = draftOf(id);
		const back = unwritten(text);
		// A file that a piece is about stands with it, and nowhere else.
		const about = back.pieces.map((piece) => (own.includes(piece.quote) ? { ...piece, file: piece.quote } : piece));
		const rest = own.filter((path) => !about.some(({ file }) => file === path));
		keepDraft(id, { ...draft, text: [back.text, typed].filter(Boolean).join("\n\n"), files: [...new Set([...rest, ...with_])], pieces: [...about, ...pieces] });
		setAgain((count) => count + 1);
	};
	const reply = (quote: string, file?: string) => {
		const draft = draftOf(id);
		keepDraft(id, { ...draft, pieces: [...(draft.pieces ?? []), { quote, says: "", ...(file && { file }) } satisfies Piece] });
		setAgain((count) => count + 1);
	};
	const named = useFileMenu(files, info?.recorded ? undefined : reply);
	const list = useRef<LongListHold | null>(null);
	/** What the user is asked before anything goes back; "list": to before which message. */
	const [rewinds, setRewinds] = useState<Asks | "list" | null>(null);
	const rests = () => ["idle", "failed"].includes(latest.current?.state ?? "");
	const back = (asks: Asks | "list") => {
		if (rests()) return setRewinds(asks);
		notice.set({ text: "It works now. Stop it first, then it can go back.", bad: false });
	};
	const [values = known] = useAsked(() => arbor.backend.settings().then(({ values }) => values, (error): Record<string, SettingValue> => (say(error), {})), [], "settings");
	known = values;
	const thinks = values?.[THINKS] === true;
	const context = showsContext(values);
	const wanted = JSON.stringify(values?.[SHOWS]);
	const shows = useMemo<Shows>(() => ({ parts: partsOf(values?.[SHOWS]), thinks }), [wanted, thinks]);
	/** Another item at the end, or more of it. Not that it ended or was opened. */
	const end = followed.chat?.items.at(-1);
	const news = end && `${end.id} ${end.type === "tool" ? end.output.length : end.type === "compacted" ? 0 : end.text.length}`;
	const draw = useMemo(() => {
		const lead = async (item: MessageItem, quote: string) => {
			const key = await followed.holder(quote, item.id);
			if (!key) return notice.set({ text: key === false ? "This piece wasn't found yet. Press it again to look further up." : "This piece isn't in the chat any more.", bad: false });
			list.current?.show(key);
			// Rows that come into sight are measured first.
			for (let frame = 0; frame < 3; frame++) await new Promise(requestAnimationFrame);
			const row = list.current?.row(key);
			if (row) point(row, quote);
		};
		const hand: Hand = { followed, leads, shows, rests, back: latest.current?.recorded ? undefined : back, lead: (item, quote) => void lead(item, quote), reply: latest.current?.recorded ? undefined : reply };
		return (row: Shown): Child => <div className="column"><Row row={row} hand={hand} /></div>;
	}, [followed, leads, shows]);

	const ready = Boolean(followed.chat && values);
	useEffect(() => {
		if (!ready || !item) return;
		void followed.reach((items) => items.find((each) => each.id === item)).then(async (key) => {
			if (!key) return;
			list.current?.show(key);
			for (let frame = 0; frame < 3; frame++) await new Promise(requestAnimationFrame);
			list.current?.row(key)?.animate([{ background: "var(--soft)" }, { background: "var(--soft)" }], 3000);
		});
	}, [ready, item]);

	const restored = followed.chat?.items.findLast((item): item is NoteItem => item.type === "note" && item.undo !== undefined);
	const stop = () => void run(arbor.backend.stop(id));
	useEffect(() => {
		if (!working) return;
		const listen = (event: KeyboardEvent) => {
			if (event.key !== "Escape" || event.isComposing || event.defaultPrevented || !isEscOurs(event)) return;
			event.preventDefault();
			stop();
		};
		// Before what it closes is gone, or that would not be seen.
		addEventListener("keydown", listen, true);
		return () => removeEventListener("keydown", listen, true);
	}, [working, id]);

	if (!info) return <div className="screen"><Empty title="This session is gone"><Button onPress={() => go({ page: "chat", session: null }, true)}>New session</Button></Empty></div>;

	// Until it is known how much is to show, nothing does: else rows would come and go again.
	const rows = values ? followed.shown(working, !writes, shows) : [];
	const asked = followed.chat?.items.find(waiting);
	const send = async (message: Message): Promise<boolean> => {
		// Words that were begun while something waits are the answer to it, and to nothing else. What waits now, not at the last drawing.
		const asked = followed.chat?.items.find(waiting);
		const meant = draftOf(id).asked ?? null;
		if (meant !== null && meant !== asked?.id) {
			keepDraft(id, { ...draftOf(id), asked: null });
			notice.set({ text: "What you were answering doesn't wait any more. Your text is still here: send it again if it should go as a message.", bad: false });
			return false;
		}
		if (meant === null) return run(arbor.backend.send(id, message));
		if (asked?.ask?.type === "question" && !message.files.length) return run(arbor.backend.answer(id, asked.id, { type: "question", text: message.text }));
		if (asked?.ask?.type === "approval" && !message.files.length) return run(arbor.backend.answer(id, asked.id, { type: "approval", yes: false, again: false, words: message.text }));
		return run(arbor.backend.send(id, message));
	};
	const change = async (next: SessionChange, message: Message) => {
		try {
			if (next.mode === "act" && info.mode === "plan") {
				if (await arbor.backend.carryOut(id, message)) keepDraft(id, { text: "", files: [] }), setAgain((count) => count + 1);
			} else await arbor.backend.change(id, next);
		} catch (error) {
			say(error);
		}
	};
	const placeholder = asked?.ask?.type === "question" ? "Or type your own answer" : asked?.ask?.type === "approval" ? "Or say what to do instead" : working ? "Say more: it is read at the next step" : "Say what to do next";
	// What was begun while something waited is the answer to it.
	const answers = asked?.ask && draftOf(id).asked === asked.id ? asked.ask.type : null;
	const effect = answers === "approval" ? `Enter rejects the ${asked?.kind === "command" ? "command" : "step"} and sends this.` : answers === "question" ? "Enter sends this as your answer." : undefined;
	return (
		<div className="screen narrow-aware" onContextMenuCapture={named.open}>
			{named.menu}
			{rewinds === "list" && <RewindList followed={followed} onClose={() => setRewinds(null)} onPick={(item) => setRewinds({ item })} />}
			{rewinds && rewinds !== "list" && (
				<RewindSheet
					session={id} asks={rewinds} onClose={() => setRewinds(null)}
					onDone={() => {
						if (rewinds.edit && rewinds.item) putBack(rewinds.item.text, rewinds.item.files);
						// There stands what came of it, with its Undo.
						list.current?.toEnd();
					}}
				/>
			)}
			<Head info={info} />
			<LongList
				key={id} items={rows} keyOf={(row) => row.key} draw={draw} keep={(row) => row.asks} follow label="Session" guess={36} hold={list}
				onStart={() => void followed.older()} news={news} asks={info.state === "waitsForYou" ? rows.findLast(({ items }) => items.some(waiting))?.key : undefined}
			/>
			{!info.recorded && <Marking onReply={reply} />}
			<Beside info={info} restored={restored ? `${restored.id} ${restored.undo}` : ""} onTakeBack={putBack} />
			<Told state={info.state} why={failureOf(followed.chat?.items ?? [])?.text} />
			<div className="column">
				{info.recorded ? (
					<><Recorded /><div className="speeds"><span /><ShowsMenu parts={shows.parts} context={context} /><Thinking on={thinks} /></div></>
				) : (
					<>
						<MessageBox
							draft={id} folder={info.folder} placeholder={placeholder} effect={effect} chosen={info} again={again}
							onChange={(next, message) => void change(next, message)} onSend={async (message) => {
								const went = await send(message);
								// Who read further up, as one does for a reply, sees it arrive.
								if (went) list.current?.toEnd();
								return went;
							}} onWrites={onWrites}
							onSession={(does) => (does === "rewind" ? back("list") : void run(arbor.backend.compact(id)))}
							onStop={working || info.state === "waitsForYou" ? stop : undefined}
							first={info.adviser ? <span className="folder" data-tip="It sees only what is written to it, and has no tools">Adviser</span> : <FolderName folder={info.folder} />} fill={<Fill info={info} always={context} />}
						/>
						<Numbers info={info} live={followed.live} numbers={shows.parts.has("numbers")}><ShowsMenu parts={shows.parts} context={context} /><Thinking on={thinks} /></Numbers>
					</>
				)}
			</div>
		</div>
	);
}

const THINKS = "look.thinking";
/** The settings as they were last: the next chat is drawn by them at once. */
let known: Record<string, SettingValue> | undefined;
/** For all chats at once. How much the model thinks is chosen with it, in the message box. */
const Thinking = ({ on }: { on: boolean }) => (
	<span className="shows" data-tip="Show what the model thinks">
		<Lightbulb size={14} /><span aria-hidden="true">Thoughts</span><Switch label="Show what the model thinks" on={on} onChange={(next) => void run(arbor.backend.set(THINKS, next))} />
	</span>
);

const TOLD: Partial<Record<State, string>> = { idle: "The turn is over.", waitsForYou: "A question waits for you.", waitsForOthers: "It waits for others.", failed: "It failed" };

/** Says to a screen reader, once and in a few words, what the session has come to while it was looked at. */
function Told({ state, why }: { state: State; why?: string }) {
	const first = useRef(state);
	if (state !== first.current) first.current = "working";
	return <p className="unseen" role="status">{first.current === state ? "" : state !== "failed" ? TOLD[state] : why ? `It failed: ${why} “Try again” is under it.` : "It failed."}</p>;
}

const Recorded = () => (
	<div className="recorded">
		<span className="quiet">This session was recorded and came with Arbor. It is there to look at.</span>
		<Button onPress={() => go({ page: "chat", session: null })}>Begin your own</Button>
	</div>
);

/** Its name, and what can be done with all of it. In VS Code the tab has the name, so there it is only over a sub session. */
function Head({ info }: { info: SessionInfo }) {
	const [asked, setAsked] = useState<Asked | null>(null);
	useEffect(() => {
		const listen = (event: KeyboardEvent) => {
			if (event.key !== "F2" || event.defaultPrevented || document.querySelector("dialog[open]")) return;
			event.preventDefault();
			setAsked("name");
		};
		addEventListener("keydown", listen);
		return () => removeEventListener("keydown", listen);
	}, []);
	return (
		<div className="session-head">
			<div>
				{begun.where === "browser" && <bdi className="title cut">{info.title}</bdi>}
				{info.parent && <Parent id={info.parent} />}
			</div>
			{!info.recorded && <IconButton icon={<Globe size={16} />} label="Open the browser beside this chat" onPress={() => openBeside(info.id)} />}
			<MenuButton icon={<MoreHorizontal size={16} />} label="This session" items={sessionItems(info, setAsked)} />
			{asked && <SessionAsked what={asked} info={info} onClose={() => setAsked(null)} />}
		</div>
	);
}

function SaveChat({ id, onClose }: { id: string; onClose: () => void }) {
	const [as, setAs] = useState<ChatForm>("markdown");
	const save = async () => {
		onClose();
		// VS Code asks where to; a browser downloads it from the address that comes.
		const address = await arbor.shell.saveChat(id, as);
		if (address) Object.assign(document.createElement("a"), { href: address, download: "" }).click();
	};
	return (
		<FormDialog title="Save the chat as a file" changed={false} onClose={onClose} go={<Button kind="go" onPress={() => void run(save())}>Save</Button>}>
			<Segments label="Form" value={as} onChange={setAs} options={[{ value: "markdown", label: "Markdown" }, { value: "html", label: "HTML" }, { value: "text", label: "Text" }]} />
			<p className="quiet" style={{ marginTop: 12 }}>Everything but the thinking is in it. Secrets that stand in the chat aren't looked for.</p>
		</FormDialog>
	);
}

export type Asked = "name" | "remove" | "move" | "save";
/** What can be done with a session, on its screen and in the side bar. `ask` opens the window for what needs one: `SessionAsked`. */
export const sessionItems = (info: SessionInfo, ask: (what: Asked) => void): MenuItems => [
	info.state === "working" && { label: "Stop", onPick: () => void run(arbor.backend.stop(info.id)) },
	{ label: "Rename", keys: "F2", onPick: () => ask("name") },
	{ label: "Move to a project", onPick: () => ask("move") },
	!info.recorded && { label: "New sub session", onPick: () => go({ page: "chat", session: null, under: { parent: info.id } }) },
	{ label: "Its requests and costs", onPick: () => go({ page: "stats", session: info.id }) },
	{ label: "Save as a file…", onPick: () => ask("save") },
	!info.adviser && { label: "Open its folder", onPick: () => void run(arbor.shell.openFile(info.folder, null)) },
	"-",
	{ label: "Delete", risky: true, onPick: () => ask("remove") },
];
export function SessionAsked({ what, info, onClose }: { what: Asked; info: SessionInfo; onClose: () => void }) {
	if (what === "name") return <Rename title="The session's name" name={info.title} onClose={onClose} onName={(title) => arbor.backend.change(info.id, { title })} />;
	if (what === "move") return <Move info={info} onClose={onClose} />;
	if (what === "save") return <SaveChat id={info.id} onClose={onClose} />;
	return (
		<Sure title={`Delete “${info.title}”?`} does="Delete" onClose={onClose} onYes={() => void run(arbor.backend.remove(info.id))}>
			It goes into the trash folder in Arbor's data, with its sub sessions. The files it changed stay as they are.
		</Sure>
	);
}

/** Asks for a name. */
export function Rename({ title, name, does = "Save", marks, onClose, onName }: {
	title: string; name: string; does?: string;
	/** So many letters are marked, for typing over them. */
	marks?: number;
	onClose: () => void; onName: (name: string) => Promise<unknown>;
}) {
	const [typed, setTyped] = useState(name);
	const field = useRef<HTMLTextAreaElement | HTMLInputElement | null>(null);
	useEffect(() => field.current?.setSelectionRange(0, marks ?? name.length), []);
	const save = () => typed.trim() && void run(onName(typed.trim())).then((well) => well && onClose());
	return (
		<FormDialog title={title} onClose={onClose} changed={typed !== name} go={<Button kind="go" disabled={!typed.trim()} onPress={save}>{does}</Button>}>
			<Field value={typed} onChange={setTyped} label={title} onEnter={save} hold={field} />
		</FormDialog>
	);
}

/** `then`: what is done with it once it is there. */
export function NewProject({ folder, onClose, then }: { folder: string; onClose: () => void; then?: (project: Project) => Promise<unknown> }) {
	const add = async (name: string) => {
		const project = await arbor.backend.saveProject({ id: "", name, folder });
		await then?.(project);
	};
	return <Rename title="The new project's name" name={nameOf(folder)} onClose={onClose} onName={add} />;
}

function Move({ info, onClose }: { info: SessionInfo; onClose: () => void }) {
	const [projects = []] = useAsked(() => arbor.backend.projects());
	const [folder, setFolder] = useState<string | null>(null);
	if (folder) return <NewProject folder={folder} onClose={onClose} then={({ id }) => arbor.backend.change(info.id, { project: id })} />;
	const move = (project: string | null) => (onClose(), void run(arbor.backend.change(info.id, { project })));
	return (
		<Dialog title="Move to a project" onClose={onClose} foot={<Button kind="plain" keys="Esc" onPress={onClose}>Cancel</Button>}>
			<div className="answers">
				{projects.filter(({ id }) => id !== info.project).map(({ id, name }) => <Button key={id} onPress={() => move(id)}><bdi>{name}</bdi></Button>)}
				{info.project && <Button onPress={() => move(null)}>Out of its project</Button>}
				<Button icon={<FolderPlus size={16} />} onPress={() => void run(arbor.shell.pickFolder().then(setFolder))}>A new project…</Button>
			</div>
		</Dialog>
	);
}
