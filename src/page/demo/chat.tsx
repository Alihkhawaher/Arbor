import { type Child, memo, useCallback, useEffect, useMemo, useRef, useState } from "../view";
import {
	ArrowUp, Folder, Home, Paperclip, Play, Plus, RotateCcw, Square,
} from "../../view/icons";
import { Button, IconButton, Link } from "../parts/button";
import { Choice, type Option } from "../parts/choice";
import { Field, Segments } from "../parts/field";
import { LongList } from "../parts/long-list";
import { type MarkState, Progress } from "../parts/mark";
import { MenuButton, useMenu } from "../parts/menu";
import { Row } from "../parts/row";
import { Answers, Ask, Mine, Path, Step } from "../parts/turn";
import { Change, type Leads, Text } from "../text/text";
import * as made from "./made-up";

const leads: Leads = {
	file: (name) => (made.FILES.has(name.replace(/:\d.*$/, "")) ? () => {} : undefined),
	picture: (from) => (from === "shelf.svg" ? made.PICTURE : undefined),
	open: () => {},
};

/** One row of the chat's list. */
export type Entry = { key: string; first?: boolean; last?: boolean } & (
	| { type: "mine"; text: string }
	| { type: "said"; text: string; streaming?: boolean }
	| { type: "thought"; text: string; time: string }
	| { type: "read"; files: string[]; time: string }
	| { type: "search"; what: string; found: string[] }
	| { type: "edit"; path: string; before: string; after: string; from: number; closed?: boolean }
	| { type: "run"; command: string; output: string; time: string; state: MarkState }
	| { type: "tasks"; tasks: { title: string; state: MarkState; detail: string; end: string }[] }
	| { type: "failed"; verb: string; what: string; why: string }
	| { type: "made"; what: string; time: string; sound?: boolean }
	| { type: "allow"; command: string }
	| { type: "ask"; question: string; answers: string[] }
);

function Sound() {
	return (
		<div className="sound">
			<IconButton icon={<Play size={16} />} label="Play" />
			<Progress value={0.32} label="Played" />
			<span className="number">0:04 of 0:12</span>
		</div>
	);
}

const Message = ({ text }: { text: string }) => {
	const { open, menu } = useMenu(
		() => [
			{ label: "Copy", keys: "Ctrl C", onPick: () => {} },
			{ label: "Change and send again", onPick: () => {} },
			"-",
			{ label: "Go back to before this: files", icon: <RotateCcw size={16} />, onPick: () => {} },
			{ label: "Go back to before this: files and chat", onPick: () => {} },
		],
		"Your message",
	);
	return (
		<>
			<Mine onMenu={open}>{text}</Mine>
			{menu}
		</>
	);
};

const Shown = memo(function Shown({ entry }: { entry: Entry }): Child {
	const ends = { first: entry.first, last: entry.last };
	switch (entry.type) {
		case "mine":
			return <Message text={entry.text} />;
		case "said":
			return (
				<Step {...ends}>
					<div className="step-inside said">
						<Text text={entry.text} streaming={entry.streaming} leads={leads} />
					</div>
				</Step>
			);
		case "thought":
			return (
				<Step {...ends} state="done" verb="Thought" end={entry.time} folds="closed">
					<div className="thinking">{entry.text}</div>
				</Step>
			);
		case "read":
			return entry.files.length === 1 ? (
				<Step {...ends} state="done" verb="Read" what={<Path>{entry.files[0]}</Path>} end={entry.time} />
			) : (
				<Step {...ends} state="done" verb="Read" what={`${entry.files.length} files`} end={entry.time} folds="closed">
					{entry.files.map((file) => (
						<div key={file}>
							<Path>{file}</Path>
						</div>
					))}
				</Step>
			);
		case "search":
			return (
				<Step {...ends} state="done" verb="Search" what={<span className="mono">{entry.what}</span>} end={`${entry.found.length} found`} folds="closed">
					<pre className="output">{entry.found.join("\n")}</pre>
				</Step>
			);
		case "edit": {
			const { added, removed } = made.counted(entry);
			const end = (
				<>
					{added > 0 && <span className="more">+{added}</span>}
					{removed > 0 && <span className="less"> −{removed}</span>}
				</>
			);
			return (
				<Step {...ends} state="done" verb="Edit" what={<Path>{entry.path}</Path>} end={end} folds={entry.closed ? "closed" : "open"}>
					<Change before={entry.before} after={entry.after} path={entry.path} from={entry.from} />
				</Step>
			);
		}
		case "run":
			return (
				<Step {...ends} state={entry.state} verb="Run" what={<span className="mono">{entry.command}</span>} end={entry.time} folds="open">
					<pre className="output">{entry.output}</pre>
				</Step>
			);
		case "tasks":
			return entry.tasks.map((task, index) => (
				<Step
					key={task.title}
					state={task.state}
					verb="Sub task"
					what={
						<button type="button" className="link">
							<bdi>{task.title}</bdi>
						</button>
					}
					end={task.end}
					first={entry.first && index === 0}
				>
					<div className="quiet">{task.detail}</div>
				</Step>
			));
		case "failed":
			return (
				<Step {...ends} state="failed" verb={entry.verb} what={entry.what}>
					<span className="quiet">{entry.why} </span>
					<Link onPress={() => {}}>Try again</Link>
				</Step>
			);
		case "made":
			return (
				<Step {...ends} state="done" verb={entry.sound ? "Made a sound" : "Made a picture"} what={entry.what} end={entry.time}>
					<div className="media">{entry.sound ? <Sound /> : <img src={made.PICTURE} alt={entry.what} />}</div>
				</Step>
			);
		case "allow":
			return (
				<Step {...ends} state="waits">
					<Ask title="Run this command?" about="in seed-library" keys={(key) => (document.body.dataset.answer = key)}>
						<div className="command mono">{entry.command}</div>
						<div className="buttons">
							<Button kind="go" keys="Enter">Allow</Button>
							<Button keys="Ctrl Enter">Allow for this chat</Button>
							<Button kind="plain" keys="Esc">Reject</Button>
						</div>
					</Ask>
				</Step>
			);
		case "ask":
			return (
				<Step {...ends} state="waits">
					<Ask title="A question for you">
						<div dir="auto">{entry.question}</div>
						<Answers answers={entry.answers} onPick={() => {}} />
					</Ask>
				</Step>
			);
	}
});

const drawEntry = (entry: Entry): Child => (
	<div className="column">
		<Shown entry={entry} />
	</div>
);

const MODELS: Option[] = made.MODELS.map((model) => ({ ...model, icon: model.home ? <Home size={16} /> : undefined }));

export interface BoxProps {
	state?: "waits" | "working";
	text?: string;
	placeholder?: string;
	fill?: number;
	speeds?: boolean;
}

/** The message box: what to do next, in which folder, by which model, and how full its head is. */
export function MessageBox({ state, text = "", placeholder = "Say what to do next", fill = 0, speeds = true }: BoxProps) {
	const [typed, setTyped] = useState(text);
	const [model, setModel] = useState("birch-coder-30b");
	const [mode, setMode] = useState<"plan" | "act">("act");
	return (
		<div className="column">
			<div className="composer">
				<Field value={typed} onChange={setTyped} lines={1} label="Message" placeholder={placeholder} onEnter={() => setTyped("")} />
				<div className="tools">
					<div>
						<MenuButton
							icon={<Plus size={16} />}
							label="Add"
							items={[
								{ label: "Files or pictures", icon: <Paperclip size={16} />, onPick: () => {} },
								{ label: "Another folder", icon: <Folder size={16} />, onPick: () => {} },
							]}
						/>
						<button type="button" className="button choice bare" data-tip="C:\made-up\seed-library">
							<Folder size={16} />
							<span className="cut">seed-library</span>
						</button>
						<Choice bare label="Model" options={MODELS} value={model} onChange={setModel} />
					</div>
					<Segments
						label="Mode"
						value={mode}
						onChange={setMode}
						options={[
							{ value: "plan", label: "Plan", tip: "Only reads and thinks, changes nothing" },
							{ value: "act", label: "Act", tip: "Edits files and runs commands" },
						]}
					/>
					{fill > 0 && (
						<span className="fill" data-tip="66k of 200k tokens. At 180k the chat is made shorter.">
							<Progress value={fill} line={0.9} label="How full the context is" />
							<span className="number">{Math.round(fill * 200)}k</span>
						</span>
					)}
					{state && !typed ? (
						<button type="button" className="send stop" aria-label="Stop" data-tip="Stop  Esc">
							<Square size={12} fill="currentColor" />
						</button>
					) : (
						<button type="button" className="send" aria-label="Send" data-tip="Send  Enter" disabled={!typed.trim()} style={{ marginLeft: fill ? undefined : "auto" }}>
							<ArrowUp size={18} />
						</button>
					)}
				</div>
			</div>
			{speeds ? (
				<div className="speeds">
					<span className="status">
						{state === "waits" && <span className="waits">Waits for you</span>}
						{state === "working" && (
							<>
								<span className="working">Writing</span> 1:24, Esc stops
							</>
						)}
						{!state && "Done in 2:06"}
					</span>
					<span>Read <b>1,260 t/s</b></span>
					<span>Write <b>31.9 t/s</b></span>
					<span>Cached <b>95%</b></span>
				</div>
			) : (
				<div style={{ height: 16 }} />
			)}
		</div>
	);
}

export function Chat({ entries, box }: { entries: Entry[]; box?: BoxProps }) {
	return (
		<div className="screen narrow-aware">
			<LongList items={entries} keyOf={(entry) => entry.key} draw={drawEntry} follow role="log" label="Chat" guess={36} />
			<MessageBox {...box} />
		</div>
	);
}

/** The same screen, its answer coming in piece by piece; and a list of any length, to measure. */
export function Growing({ rows, pieces }: { rows: number; pieces: number }) {
	const all = useMemo(() => made.long(rows), [rows]);
	const [entries, setEntries] = useState(all);
	const count = useRef(0);
	useEffect(() => {
		const text = made.ANSWER.repeat(6);
		const size = Math.ceil(text.length / pieces);
		(globalThis as any).piece = () => {
			count.current++;
			const entry: Entry = { key: "answer", type: "said", text: text.slice(0, size * count.current), streaming: true };
			setEntries([...all, entry]);
		};
		(globalThis as any).change = (change: (all: Entry[]) => Entry[]) => setEntries(change);
	}, []);
	const draw = useCallback(drawEntry, []);
	return (
		<div className="screen narrow-aware">
			<LongList items={entries} keyOf={(entry) => entry.key} draw={draw} follow role="log" label="Chat" guess={36} />
			<MessageBox state="working" fill={0.33} />
		</div>
	);
}

/** A new chat: which project, and what was going on in it. */
export function NewChat() {
	return (
		<div className="screen narrow-aware">
			<div className="scrolls" style={{ display: "flex", flexDirection: "column", justifyContent: "flex-end" }}>
				<div className="column" style={{ paddingBottom: 16 }}>
					<h1>Seed library</h1>
					<div className="quiet" style={{ marginBottom: 12 }}>
						<Path>{"C:\\made-up\\seed-library"}</Path>
					</div>
					<div role="list" aria-label="Last chats" style={{ margin: "0 -10px" }}>
						{made.LAST.map((row) => (
							<Row key={row.title} {...row} />
						))}
					</div>
				</div>
			</div>
			<MessageBox placeholder="What should it do?" speeds={false} />
		</div>
	);
}
