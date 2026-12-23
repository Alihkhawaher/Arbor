/** The message box: what to do next, with which files, by which model, and how much it may do without asking. */

import type { Asking, Message, Mode, ModelRef, NewSession, SessionChange, Thinking } from "../../api";
import { ArrowUp, Folder, Plus, Square, Zap } from "../../view/icons";
import { modelOf, nameOfRef, refOf, useModelOptions, useOffered } from "../models";
import { IconButton } from "../parts/button";
import { Choice } from "../parts/choice";
import { Field, Segments } from "../parts/field";
import { Float } from "../parts/float";
import { nextIndex } from "../parts/keys";
import { arbor, begun, run } from "../program";
import { nameOf } from "../say";
import { type Child, type Happening, names, useEffect, useLayoutEffect, useRef, useState } from "../view";
import { Attached } from "./media";

/** `own`: what was chosen for a session that isn't there yet. `asked`: the question that waited when the text was begun. */
interface Draft extends Message { own?: NewSession; asked?: number | null }
/** What isn't sent yet, by session; it is still there after the page was loaded again. */
let drafts: Map<string, Draft> | undefined;
let keeping: ReturnType<typeof setTimeout> | undefined;
const NOTHING: Draft = { text: "", files: [] };

export function draftOf(key: string): Draft {
	drafts ??= new Map(Object.entries((begun.kept as { drafts?: Record<string, Draft> } | null)?.drafts ?? {}));
	return drafts.get(key) ?? NOTHING;
}
const messageOf = (key: string): Message => (({ text, files }) => ({ text, files }))(draftOf(key));
export function keepDraft(key: string, draft: Draft): void {
	draftOf(key);
	drafts?.delete(key);
	if (draft.text || draft.files.length || Object.keys(draft.own ?? {}).length) drafts?.set(key, draft);
	// While one types, too: VS Code throws the page away as soon as its tab is hidden.
	keeping ??= setTimeout(keepNow, 400);
}
/** The last twenty, the newest first, and no more than the place for them takes. */
function keepNow(): void {
	clearTimeout(keeping);
	keeping = undefined;
	let room = 500_000;
	const kept = [...(drafts ?? [])].slice(-20).reverse().filter(([, { text }]) => (room -= text.length) > 0);
	void arbor.shell.keep({ drafts: Object.fromEntries(kept.reverse()) }).catch(() => {});
}

const THINKING: Record<Thinking, string> = { default: "Thinks as it likes", off: "Doesn't think", low: "Thinks a little", medium: "Thinks", high: "Thinks a lot", max: "Thinks most" };
export interface Chosen { model: ModelRef | null; thinking: Thinking; mode: Mode; asking: Asking }

/** Model, thinking, Plan or Act, Auto or Bypass. */
export function Choices({ chosen, onChange }: { chosen: Chosen; onChange: (change: SessionChange) => void }) {
	const value = nameOfRef(chosen.model);
	const options = useModelOptions(value);
	const levels = modelOf(useOffered(), chosen.model)?.thinking ?? [];
	return (
		<>
			<Choice bare label="Model" none="Choose a model" options={options} value={value || undefined} onChange={(name) => onChange({ model: refOf(name) ?? undefined })} />
			{levels.length > 0 && (
				<Choice
					bare label="Thinking" value={chosen.thinking} onChange={(thinking) => onChange({ thinking })}
					options={(["default", ...levels] as Thinking[]).map((level) => ({ value: level, label: THINKING[level] }))}
				/>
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
	{ value: "bypass" as const, label: "Bypass", icon: <Zap size={12} fill="currentColor" />, tip: "Doesn't ask. Only what has no copy, or leaves this computer, still asks" },
];

interface BoxProps {
	/** Under which the text is kept until it is sent. */
	draft: string;
	folder: string;
	placeholder: string;
	chosen: Chosen;
	onChange: (change: SessionChange, message: Message) => void;
	/** Gives whether it went: only then the box is empty. */
	onSend: (message: Message) => Promise<boolean>;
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
}

export function MessageBox(p: BoxProps) {
	const [message, setMessage] = useState<Message>(() => messageOf(p.draft));
	const [sending, setSending] = useState(false);
	const busy = useRef(false);
	const field = useRef<HTMLTextAreaElement | null>(null);
	const latest = useRef(message);
	const change = (next: Partial<Message>) => {
		latest.current = { ...latest.current, ...next };
		setMessage(latest.current);
		keepDraft(p.draft, { ...draftOf(p.draft), ...latest.current });
	};
	useEffect(() => {
		latest.current = messageOf(p.draft);
		setMessage(latest.current);
		if (p.again) field.current?.focus();
	}, [p.draft, p.again]);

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

	useEffect(() => {
		const leaving = () => keeping && keepNow();
		addEventListener("visibilitychange", leaving);
		addEventListener("pagehide", leaving);
		return () => (removeEventListener("visibilitychange", leaving), removeEventListener("pagehide", leaving));
	}, []);

	const empty = !message.text.trim() && !message.files.length;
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
			addFiles([await arbor.backend.keepFile(file.name || "pasted.png", base64)]);
		}
	};
	const take = (event: { preventDefault(): void }, data: DataTransfer | null) => {
		const paths = (data?.getData("text/uri-list") ?? "").split(/\r?\n/).filter((line) => line.startsWith("file:")).map(pathOf);
		if (paths.length) addFiles(paths);
		// Excel and Word give a picture of their text along with it.
		else if (data?.files.length && !data.getData("text/plain")) {
			const stored = run(keep([...data.files]));
			storing.current = storing.current.then(async (well) => (await stored) && well);
		} else return;
		event.preventDefault();
	};
	const send = async () => {
		if (busy.current) return;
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
		const { text, files } = sent;
		if (!stored || !(text.trim() || files.length)) return;
		if (await p.onSend({ text: text.trim(), files })) {
			// What was typed since then stays.
			if (latest.current === sent) change(NOTHING);
		}
	};
	const { suggested, onKeyDown } = useSuggestions(p.folder, field, (text) => change({ text }));
	return (
		<div
			className={names("composer", p.chosen.asking === "bypass" && "free")}
			onDragOver={(event) => event.preventDefault()}
			onDrop={(event) => take(event, event.nativeEvent.dataTransfer)}
		>
			<Attached files={message.files} onRemove={(path) => change({ files: latest.current.files.filter((each) => each !== path) })} />
			<Field
				value={message.text} onChange={(text) => change({ text })} lines={1} label="Message" placeholder={p.placeholder} hold={field}
				onEnter={() => void send()} onKeyDown={onKeyDown} onPaste={(event) => take(event, event.nativeEvent.clipboardData)}
			/>
			{suggested}
			<div className="tools">
				<div>
					<IconButton icon={<Plus size={16} />} label="Add files or pictures" onPress={() => void run(arbor.shell.pickFiles().then(addFiles))} />
					{p.first}
					<Choices chosen={p.chosen} onChange={(next) => p.onChange(next, latest.current)} />
				</div>
				{p.fill}
				<div className="how">
					<Segments label="Mode" value={p.chosen.mode} options={MODES} onChange={(mode) => p.onChange({ mode }, latest.current)} />
					<Segments label="What asks" value={p.chosen.asking} options={ASKING} onChange={(asking) => p.onChange({ asking }, latest.current)} />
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

/** file:///C:/a%20b.png is C:/a b.png. */
export function pathOf(url: string): string {
	const path = decodeURIComponent(new URL(url).pathname);
	return /^\/[a-z]:/i.test(path) ? path.slice(1) : path;
}

/** What is being written right before the caret: "@" and a part of a file's name, or "/" and one of a skill's at the very beginning. */
export function wantedAt(text: string, caret: number): { sign: "@" | "/"; words: string; from: number } | null {
	const before = text.slice(0, caret);
	const found = /(?:^|\s)@([^\s@]*)$/.exec(before) ?? /^\/([^\s/]*)$/.exec(before);
	return found && { sign: found[0].includes("@") ? "@" : "/", words: found[1], from: caret - found[1].length - 1 };
}

/** Files after "@", skills after "/". The keyboard stays in the message; arrows, Enter and Tab are for the list while it is there. */
function useSuggestions(folder: string, field: { current: HTMLTextAreaElement | null }, onText: (text: string) => void) {
	const [found, setFound] = useState<{ from: number; to: number; list: { value: string; about: string }[] } | null>(null);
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
		const to = box.selectionStart;
		const list = await (wanted.sign === "@"
			? arbor.workspace.find(folder, wanted.words, 12).then((paths) => paths.map((path) => ({ value: `@${path}`, about: "" })))
			: arbor.workspace.skills(folder).then((skills) => skills.filter(({ name }) => name.toLowerCase().includes(wanted.words.toLowerCase())).slice(0, 12).map(({ name, about }) => ({ value: `/${name}`, about })))
		).catch(() => []);
		if (own !== asked.current) return;
		setOn(0);
		setFound(list.length ? { from: wanted.from, to, list } : null);
	};
	useEffect(() => {
		const box = field.current;
		const soon = () => void look();
		box?.addEventListener("input", soon);
		box?.addEventListener("click", soon);
		return () => (box?.removeEventListener("input", soon), box?.removeEventListener("click", soon));
	}, [folder]);
	const pick = (value: string) => {
		const box = field.current;
		if (!found || !box) return;
		const written = /\s/.test(value) ? `${value[0]}"${value.slice(1)}"` : value;
		caret.current = found.from + written.length + 1;
		onText(`${box.value.slice(0, found.from)}${written} ${box.value.slice(found.to).replace(/^ /, "")}`);
		setFound(null);
		box.focus();
	};
	const onKeyDown = (event: Happening<KeyboardEvent>) => {
		if (!found || event.nativeEvent.isComposing) return;
		const to = event.key === "Home" || event.key === "End" ? -1 : nextIndex(event.key, on, found.list.length);
		if (to >= 0) setOn(to);
		else if (event.key === "Enter" || event.key === "Tab") pick(found.list[on].value);
		else if (event.key === "Escape") setFound(null);
		else return;
		event.preventDefault();
		event.stopPropagation();
	};
	const suggested = found && field.current && (
		<Float at={field.current} onClose={() => setFound(null)}>
			<div role="listbox" aria-label="Suggestions">
				{found.list.map(({ value, about }, index) => (
					<div key={value} role="option" aria-selected={index === on} className={names("item", index === on && "on")} onMouseDown={(event) => event.preventDefault()} onClick={() => pick(value)}>
						<span className="cut">{value.startsWith("@") ? nameOf(value.slice(1)) : value}</span>
						<span className="quiet cut end">{about || (nameOf(value) === value.slice(1) ? "" : value.slice(1))}</span>
					</div>
				))}
			</div>
		</Float>
	);
	return { suggested, onKeyDown };
}

/** The folder a session works in. */
export const FolderName = ({ folder }: { folder: string }) => (
	<span className="folder" data-tip={folder}>
		<Folder size={16} />
		<span className="cut">{nameOf(folder)}</span>
	</span>
);
