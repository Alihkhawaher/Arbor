/** The message box: what to do next, with which files, by which model, and how much it may do without asking. */

import { type Asking, type Message, type Mode, type ModelRef, offered, type SessionChange, type SessionInfo, type Thinking } from "../../api";
import { ArrowUp, Brain, Folder, Plus, Square, X, Zap } from "../../view/icons";
import { modelOf, nameOfRef, refOf, useModelOptions, useOffered } from "../models";
import { IconButton } from "../parts/button";
import { Choice } from "../parts/choice";
import { Segments, Switch } from "../parts/field";
import { Float } from "../parts/float";
import { giveKeys, nextIndex } from "../parts/keys";
import { draftOf, isKept, keepDraft } from "../kept";
import { arbor, run } from "../program";
import { kindOf } from "../files";
import { nameOf, pathOf } from "../say";
import { type Child, type Happening, names, useEffect, useLayoutEffect, useRef, useState } from "../view";
import { type OfSession, ofPage, useCommands } from "./commands";
import { Draw } from "./draw";
import { Attached } from "./media";
import { type Piece, written } from "./pieces";
import { Written } from "./spelling";

interface Begun extends Message { pieces: Piece[] }
const NOTHING: Begun = { text: "", files: [], pieces: [] };
const messageOf = (key: string): Begun => (({ text, files, pieces = [] }) => ({ text, files, pieces }))(draftOf(key));
const whole = ({ text, files, pieces }: Begun): Message => ({ text: written(pieces, text), files: [...new Set([...files, ...pieces.flatMap(({ file }) => file ?? [])])] });

export const THINKING: Record<Thinking, string> = { default: "Thinks as it likes", off: "Doesn't think", low: "Thinks a little", medium: "Thinks", high: "Thinks a lot", max: "Thinks most" };
export interface Chosen { model: ModelRef | null; thinking: Thinking; mode: Mode; asking: Asking; keptBypass?: SessionInfo["keptBypass"]; web?: boolean; browser?: boolean }

/** Model and thinking. `usual`: what no model means, where that can be chosen; it stands in a form then. */
export function Choices({ chosen, usual, opens, onChange }: { chosen: Chosen; usual?: string; opens?: { typed: string } | null; onChange: (change: SessionChange) => void }) {
	const value = nameOfRef(chosen.model);
	const { options, groups } = useModelOptions(value);
	const levels = modelOf(useOffered(), chosen.model)?.thinking ?? [];
	const isSwitch = levels.length === 2 && levels.includes("off") && levels.includes("high");
	return (
		<>
			<Choice
				opens={opens} bare={!usual} label="Model" none={usual ?? "Choose a model"} options={usual ? [{ value: "", label: usual }, ...options] : options} groups={groups} value={value || undefined}
				 onChange={(name) => onChange({ model: refOf(name) ?? undefined })}
			/>
			{isSwitch ? (
				<span className="level on-off" data-tip="Whether the model thinks before it answers">
					<Switch label="Thinking" on={chosen.thinking !== "off"} onChange={(on) => onChange({ thinking: on ? "high" : "off" })} /><Brain size={16} /><span className="cut" aria-hidden="true">Thinks</span>
				</span>
			) : levels.length > 0 && (
				<span className="level">
					<Choice
						bare={!usual} label="Thinking" value={chosen.thinking} onChange={(thinking) => onChange({ thinking })} icon={<Brain size={16} />}
						tip={`How much the model thinks: ${THINKING[chosen.thinking]}`}
						options={(["default", ...levels] as Thinking[]).map((level) => ({ value: level, label: THINKING[level] }))}
					/>
				</span>
			)}
		</>
	);
}

export const MODES = [
	{ value: "plan" as const, label: "Plan", tip: "Only reads and thinks, changes nothing" },
	{ value: "act" as const, label: "Act", tip: "Edits files and runs commands" },
];
const ASKING = [
	{ value: "auto" as const, label: "Auto", tip: "Asks before it changes something, but for what you have allowed" },
	{ value: "bypass" as const, label: "Bypass", icon: <Zap size={12} fill="currentColor" />, tip: "Doesn't ask. Only what is gone for good, or costs money, still asks" },
	{ value: "secure" as const, label: "Secure", tip: "Only the project folder; no vault, no connectors, no local network" },
];

/** Bypass from before a start, as long as the vault hasn't said that it still counts. */
const UNREAD = {
	reading: "Bypass, as you chose. Arbor is still opening the vault, where that is kept. What would ask waits until then",
	failed: "Bypass was chosen before, but the vault couldn't be opened to look. Until then Arbor asks. It looks again with your next message; press here to choose Bypass now",
};

const SWITCHES = [
	{ key: "web" as const, label: "Web search", tip: "The words it searches for leave this PC" },
	{ key: "browser" as const, label: "Browser", tip: "Opens web pages in incognito" },
];

interface BoxProps {
	/** Under which the text is kept until it is sent. */
	draft: string;
	folder: string;
	placeholder: string;
	/** What sending does here besides, said as soon as something is in the box. */
	effect?: string;
	chosen: Chosen;
	onChange: (change: SessionChange, message: Message) => void;
	/** Gives whether it went: only then the box is empty. */
	onSend: (message: Message) => Promise<boolean>;
	/** `/compact` and `/rewind`. Missing: the session isn't there yet. */
	onSession?: (does: OfSession) => void;
	/** Something was begun in the box, or it is empty again. */
	onWrites?: (on: boolean) => void;
	/** The session works: with an empty box the button stops it. */
	onStop?: () => void;
	/** Before the model: the folder of a new session. */
	first?: Child;
	/** How full the context is. */
	fill?: Child;
	/** Changed when `keepDraft` has put another text in. */
	again?: number;
	/** Where the keyboard is in it then, if not where the field has it. */
	caret?: number;
}

export function MessageBox(p: BoxProps) {
	const [message, setMessage] = useState<Begun>(() => messageOf(p.draft));
	const [sending, setSending] = useState(false);
	/** The picture that lies over the window, and whose message it is in. */
	const [large, setLarge] = useState<{ draft: string; path: string } | null>(null);
	const busy = useRef(false);
	const field = useRef<HTMLTextAreaElement | null>(null);
	const box = useRef<HTMLDivElement | null>(null);
	/** Another text was put in: the keyboard goes there once it is drawn. */
	const comes = useRef(false);
	const latest = useRef(message);
	const shown = useRef(p.draft);
	shown.current = p.draft;
	const change = (next: Partial<Begun>) => {
		latest.current = { ...latest.current, ...next };
		setMessage(latest.current);
		keepDraft(p.draft, { ...draftOf(p.draft), ...latest.current, pieces: latest.current.pieces.length ? latest.current.pieces : undefined });
	};
	useEffect(() => {
		latest.current = messageOf(p.draft);
		setMessage(latest.current);
		comes.current = Boolean(p.again);
	}, [p.draft, p.again]);
	useLayoutEffect(() => {
		if (!comes.current) return;
		comes.current = false;
		// A piece that was just marked waits for its reply.
		const last = latest.current.pieces.at(-1)?.says === "" && [...box.current!.querySelectorAll<HTMLElement>(".piece textarea")].at(-1);
		giveKeys(last || field.current);
		if (p.caret !== undefined) field.current?.setSelectionRange(p.caret, p.caret);
	}, [message]);

	useEffect(() => {
		// What the user sent here from the editor comes after what is typed already.
		const take = async () => {
			const brought = await arbor.shell.brought();
			if (!brought) return;
			const { text, files } = latest.current;
			change({ text: [text.trimEnd(), brought.text].filter(Boolean).join("\n\n"), files: [...new Set([...files, ...brought.files])] });
			field.current?.focus();
		};
		void run(take());
		return arbor.listen((event) => event.type === "changed" && event.what === "brought" && void run(take()));
	}, [p.draft]);

	const empty = !message.text.trim() && !message.files.length && !message.pieces.length;
	useLayoutEffect(() => p.onWrites?.(!empty), [empty, p.draft]);
	/** Whether all that was dropped or pasted could be stored. */
	const storing = useRef(Promise.resolve(true));
	const addFiles = (paths: string[]) => change({ files: [...new Set([...latest.current.files, ...paths])] });
	const keep = async (files: Iterable<File>) => {
		for (const file of files) {
			const base64 = await new Promise<string>((done, fail) => {
				const reader = new FileReader();
				reader.onload = () => done(String(reader.result).replace(/^[^,]*,/, ""));
				reader.onerror = () => fail(new Error(`"${file.name}" can't be read.`));
				reader.readAsDataURL(file);
			});
			const name = file.name || "pasted.png";
			addFiles([await arbor.backend.keepFile(kindOf(name) === "picture" ? name.replace(/\s+/g, "-") : name, base64)]);
		}
	};
	/** Nothing is sent before it, as before what was pasted. */
	const wait = (work: Promise<unknown>) => {
		const stored = run(work);
		storing.current = storing.current.then(async (well) => (await stored) && well);
	};
	/** In the place of the picture that was drawn on, also when another message is in the box by now. */
	const swap = ({ draft, path }: { draft: string; path: string }, picture: string) => {
		const swapped = (files: string[]) => [...new Set(files.map((each) => (each === path ? picture : each)))];
		if (draft !== shown.current) return keepDraft(draft, { ...draftOf(draft), files: swapped(draftOf(draft).files) });
		change({ files: swapped(latest.current.files) });
		giveKeys(field.current);
	};
	const take = (event: { preventDefault(): void }, data: DataTransfer | null) => {
		const paths = (data?.getData("text/uri-list") ?? "").split(/\r?\n/).filter((line) => line.startsWith("file:")).map(pathOf);
		if (paths.length) addFiles(paths);
		// Excel and Word give a picture of their text along with it.
		else if (data?.files.length && !data.getData("text/plain")) {
			wait(keep([...data.files]));
		} else return;
		event.preventDefault();
	};
	const [opens, setOpens] = useState<{ typed: string } | null>(null);
	// What stands in the box is the command: nothing of it goes along.
	const commands = useCommands({ folder: p.folder, onChange: (next) => p.onChange(next, { text: "", files: [] }), onSession: p.onSession, onModels: (typed) => setOpens({ typed }) });
	const isCommand = !message.files.length && !message.pieces.length && Boolean(ofPage(message.text));
	const send = async () => {
		if (busy.current) return;
		close();
		const { text, files, pieces } = latest.current;
		if (!files.length && !pieces.length && ofPage(text)) {
			if (commands.does(text)) change(NOTHING);
			return;
		}
		busy.current = true;
		setSending(true);
		await deliver();
		busy.current = false;
		setSending(false);
	};
	const deliver = async () => {
		// A picture that is still being stored goes along; when that fails, nothing goes.
		const stored = await storing.current;
		storing.current = Promise.resolve(true);
		const sent = latest.current;
		const message = whole(sent);
		if (!stored || !(message.text || message.files.length)) return;
		if (await p.onSend(message)) {
			// What was typed since then stays.
			if (latest.current === sent) change(NOTHING);
		}
	};
	// Dropped anywhere on the page it is meant for the message, but for a window over it.
	const drop = useRef(take);
	drop.current = take;
	useEffect(() => {
		const listen = (event: DragEvent) => void (document.querySelector("dialog[open]") || drop.current(event, event.dataTransfer));
		addEventListener("drop", listen);
		return () => removeEventListener("drop", listen);
	}, []);
	const { suggested, onKeyDown, close } = useSuggestions(p.folder, field, (text) => change({ text }), () => void send());
	const { pieces } = message;
	return (
		<div className={names("composer", p.chosen.asking === "bypass" && "free")} ref={box}>
			{pieces.length > 0 && (
				<div className="pieces" role="group" aria-label="Replies to pieces of the chat">
					{pieces.map(({ quote, says, file }, index) => (
						<div className="piece" key={index}>
							{file ? <Attached files={[file]} /> : <blockquote dir="auto">{quote}</blockquote>}
							<IconButton icon={<X size={14} />} label="Take this piece out" onPress={() => (change({ pieces: pieces.filter((_, at) => at !== index) }), field.current?.focus())} />
							<Written
								value={says} lines={1} label={`Reply to: ${(file ? nameOf(file) : quote).slice(0, 80)}`} placeholder="Your reply to this" onEnter={() => field.current?.focus()}
								onChange={(next) => change({ pieces: latest.current.pieces.map((piece, at) => (at === index ? { ...piece, says: next } : piece)) })}
							/>
						</div>
					))}
				</div>
			)}
			<Attached files={message.files} onSee={(path) => setLarge({ draft: p.draft, path })} onRemove={(path) => change({ files: latest.current.files.filter((each) => each !== path) })} />
			{large?.draft === p.draft && <Draw path={large.path} onClose={() => setLarge(null)} onDrawn={(picture) => wait(picture.then((path) => swap(large, path)))} />}
			<Written
				value={message.text} onChange={(text) => change({ text })} lines={1} label="Message" placeholder={pieces.length ? "Anything else? Enter sends all of it" : p.placeholder} hold={field}
				onEnter={() => void send()} onKeyDown={onKeyDown} onPaste={(event) => take(event, event.nativeEvent.clipboardData)}
			/>
			{suggested}
			{commands.window}
			{p.effect && !empty && !message.files.length && !isCommand && <p className="quiet" role="status">{p.effect}</p>}
			{!isKept(p.draft) && <p className="quiet" role="status">This text is too long to be kept: it is gone when you leave this page.</p>}
			<div className="tools">
				<div>
					<IconButton icon={<Plus size={16} />} label="Add files or pictures" onPress={() => void run(arbor.shell.pickFiles().then(addFiles))} />
					{p.first}
					<Choices chosen={p.chosen} opens={opens} onChange={(next) => p.onChange(next, whole(latest.current))} />
				</div>
				{p.fill}
				<div className="how">
					<Segments label="Mode" value={p.chosen.mode} options={MODES} onChange={(mode) => p.onChange({ mode }, whole(latest.current))} />
					<Segments label="What asks" value={p.chosen.keptBypass ? "bypass" : p.chosen.asking} unsure={p.chosen.keptBypass && UNREAD[p.chosen.keptBypass]} options={ASKING} onChange={(asking) => p.onChange({ asking }, whole(latest.current))} />
					{p.chosen.asking === "secure" && SWITCHES.map(({ key, label, tip }) => (
						<span key={key} className="web" data-tip={tip}>
							<Switch label={label} on={p.chosen[key] ?? true} onChange={(on) => p.onChange({ [key]: on }, whole(latest.current))} />{label}
						</span>
					))}
				</div>
				{p.onStop && empty ? (
					<button type="button" className="send stop" aria-label="Stop" data-tip="Stop  Esc" onClick={p.onStop}><Square size={12} fill="currentColor" /></button>
				) : (
					<button type="button" className="send" aria-label="Send" data-tip="Send  Enter" disabled={empty || sending} onClick={() => void send()}><ArrowUp size={18} /></button>
				)}
			</div>
		</div>
	);
}

/** What is being written right before the caret: "@" and a part of a file's name, or "/" and one of a command's or a skill's. */
export function wantedAt(text: string, caret: number): { sign: "@" | "/"; words: string; from: number } | null {
	const before = text.slice(0, caret);
	const found = /(?:^|\s)@([^\s@]*)$/.exec(before) ?? /(?:^|\s)\/([^\s/]*)$/.exec(before);
	return found && { sign: found[0].includes("@") ? "@" : "/", words: found[1], from: caret - found[1].length - 1 };
}

/** `runs`: Enter does it at once, as nothing has to follow. */
interface Suggested { value: string; about: string; runs?: boolean }
/**
 * Files after "@", none while there is no folder yet; commands and skills after "/", within a sentence only the commands that the agent can give.
 * The keyboard stays in the message; arrows, Enter and Tab are for the list while it is there. `onRun`: the text is a whole command now.
 */
function useSuggestions(folder: string, field: { current: HTMLTextAreaElement | null }, onText: (text: string) => void, onRun: () => void) {
	const [found, setFound] = useState<{ text: string; from: number; to: number; list: Suggested[] } | null>(null);
	const [on, setOn] = useState(0);
	const asked = useRef(0);
	const caret = useRef(-1);
	useLayoutEffect(() => {
		if (caret.current >= 0) field.current?.setSelectionRange(caret.current, caret.current);
		caret.current = -1;
	});
	const look = async () => {
		const own = ++asked.current;
		const box = field.current;
		const wanted = box && box.selectionStart === box.selectionEnd ? wantedAt(box.value, box.selectionStart) : null;
		if (!wanted || !box) return setFound(null);
		const to = box.selectionStart, text = box.value;
		const within = text.slice(0, wanted.from).trim() !== "";
		const commands = wanted.sign === "@" ? [] : offered(wanted.words, within).map(({ name, words, about }) => ({ value: `/${name}`, about: words ? `${words}: ${about}` : about, runs: !within && (!words || words.startsWith("[")) }));
		const list: Suggested[] = await (wanted.sign === "@"
			? (folder ? arbor.workspace.find(folder, wanted.words, 12) : Promise.resolve([])).then((paths) => paths.map((path) => ({ value: `@${path}`, about: "" })))
			: within ? Promise.resolve(commands) : arbor.workspace.skills(folder).then((skills) => [
				...commands,
				...skills.filter(({ name }) => name.toLowerCase().includes(wanted.words.toLowerCase()) && !commands.some(({ value }) => value === `/${name}`)).slice(0, 12).map(({ name, about }) => ({ value: `/${name}`, about })),
			])
		).catch(() => commands);
		if (own !== asked.current) return;
		setOn(0);
		setFound(list.length ? { text, from: wanted.from, to, list } : null);
	};
	const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
	/** Also what is still on its way doesn't come any more. */
	const close = () => {
		clearTimeout(timer.current);
		asked.current++;
		setFound(null);
	};
	useEffect(() => {
		const box = field.current;
		// Only when the page has heard of the letter, too: drawn before that, the text without it is put back into the field.
		const soon = () => (clearTimeout(timer.current), (timer.current = setTimeout(look)));
		box?.addEventListener("input", soon);
		box?.addEventListener("click", soon);
		return () => (clearTimeout(timer.current), box?.removeEventListener("input", soon), box?.removeEventListener("click", soon));
	}, [folder]);
	const pick = ({ value, runs }: Suggested, goes = false) => {
		const box = field.current;
		if (!found || !box) return;
		const written = /\s/.test(value) ? `${value[0]}"${value.slice(1)}"` : value;
		caret.current = found.from + written.length + 1;
		onText(`${box.value.slice(0, found.from)}${written} ${box.value.slice(found.to).replace(/^ /, "")}`);
		setFound(null);
		box.focus();
		if (goes && runs) onRun();
	};
	const onKeyDown = (event: Happening<KeyboardEvent>) => {
		const box = field.current;
		if (!found || !box || event.nativeEvent.isComposing || !wantedAt(box.value, box.selectionStart)) return;
		// The list comes a moment after the letter. Until then Enter is for the message, as after a space: the list is of the letters before.
		if (event.key === "Enter" && box.value !== found.text) return;
		const to = event.key === "Home" || event.key === "End" ? -1 : nextIndex(event.key, on, found.list.length);
		if (to >= 0) setOn(to);
		else if (event.key === "Enter" || event.key === "Tab") box.value === found.text && pick(found.list[on], event.key === "Enter");
		else return;
		event.preventDefault();
		event.stopPropagation();
	};
	const suggested = found && field.current && (
		<Float at={field.current} onClose={() => setFound(null)}>
			<div role="listbox" aria-label="Suggestions">
				{found.list.map((one) => [one, one.value, one.about] as const).map(([one, value, about], index) => (
					<div key={value} role="option" aria-selected={index === on} className={names("item", index === on && "on")} onMouseDown={(event) => event.preventDefault()} onClick={() => pick(one)}>
						<span className="cut">{value.startsWith("@") ? nameOf(value.slice(1)) : value}</span>
						<span className="quiet cut end">{about || (nameOf(value) === value.slice(1) ? "" : value.slice(1))}</span>
					</div>
				))}
			</div>
		</Float>
	);
	return { suggested, onKeyDown, close };
}

/** The folder a session works in. */
export const FolderName = ({ folder }: { folder: string }) => (
	<span className="folder" data-tip={folder}>
		<Folder size={16} />
		<span className="cut">{nameOf(folder)}</span>
	</span>
);
