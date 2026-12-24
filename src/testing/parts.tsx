/** Every part of the page in every state, on one wall: for the tests of their keys, and to look at. */

import { createRoot } from "../view";
import { Folder, Globe, MoreHorizontal, Pencil, Settings as Gear, Trash2 } from "../view/icons";
import { watchLook } from "../page/look";
import { Button, IconButton, Link } from "../page/parts/button";
import { Choice } from "../page/parts/choice";
import { Dialog } from "../page/parts/dialog";
import { Field, Segments, Switch, Tick } from "../page/parts/field";
import { FILE_KINDS, FileIcon, kindOf } from "../page/parts/file-icon";
import { Empty, Mark, type MarkState, Progress } from "../page/parts/mark";
import { MenuButton } from "../page/parts/menu";
import { Group, List, Row, Tabs } from "../page/parts/row";
import { Tips } from "../page/parts/tip";
import { type Child, useState } from "../page/view";

const MODELS = [
	...["birch-coder-30b", "wren-8b", "heron-embed"].map((name) => ({ value: name, label: name, group: "Workshop", end: "200k" })),
	...["large", "large-thinking", "medium", "small", "small-fast", "coder", "vision", "mini"].map((name) => ({
		value: `lighthouse-${name}`, label: `lighthouse-${name}`, group: "Harbour gateway",
	})),
];

const more = (
	<MenuButton
		icon={<MoreHorizontal size={16} />}
		label="More"
		items={[
			{ label: "Rename", icon: <Pencil size={16} />, keys: "F2", onPick: () => {} },
			{ label: "Keep at the top", checked: true, onPick: () => {} },
			{ label: "Open the folder", icon: <Folder size={16} />, disabled: true, onPick: () => {} },
			"-",
			{ label: "Delete", icon: <Trash2 size={16} />, risky: true, onPick: () => {} },
		]}
	/>
);

const NAMES = ["images/", "src/", "build.js", "checkout.html", "Dockerfile", ".gitignore", "header.css", "loans.sqlite", "logo.svg", "main.rs", "orders.xlsx", "package.json", "README.md", "server.ts", "setup.exe", "shelf.jpg", "spring.pdf", "start.ps1", "talk.pptx", "tide.py", "welcome.txt", "winter.mp4", "winter.zip"];

function Rows() {
	const [on, setOn] = useState("Loans end a day late");
	const row = (title: string, state?: MarkState, rest: object = {}) => (
		<Row key={title} title={title} lead={state ? <Mark state={state} /> : null} on={title === on} onPress={() => setOn(title)} acts={more} {...rest} />
	);
	return (
		<List label="Sessions">
			<Group title="Waits for you" count={2}>
				{row("Loans end a day late", "waits", { detail: "Allow npm test" })}
				{row("Longer loans in winter", "waits")}
			</Group>
			<Group title="Seed library" count={4} closed={false}>
				{row("Get the reminder ready for spring", "others")}
				{row("ترجمة رسالة التذكير", "working", { end: "31 t/s", sub: true })}
				{row("Smaller pictures for the app", "fresh", { end: "4 min" })}
				{row("Read the old catalogue", "failed", { end: "Mon" })}
			</Group>
			<Group title="No project" count={12} closed />
		</List>
	);
}

/** Every part in every state, on one wall. */
function Wall() {
	const [text, setText] = useState("");
	const [secret, setSecret] = useState("made-up-secret");
	const [tick, setTick] = useState(true);
	const [mode, setMode] = useState<"one" | "two" | "three">("two");
	const [tab, setTab] = useState<"changes" | "output" | "browser">("changes");
	const [asked, setAsked] = useState(false);
	const [model, setModel] = useState("wren-8b");
	const part = (title: string, inside: Child) => (
		<section aria-label={title}>
			<h2 className="full">{title}</h2>
			{inside}
		</section>
	);
	return (
		<div className="screen narrow-aware">
			<div className="scrolls">
				<div className="wall">
					{part("Marks", (["done", "working", "waits", "others", "failed", "fresh"] as MarkState[]).map((state) => <Mark key={state} state={state} />))}
					{part("Buttons", <>
						<Button kind="go" keys="Enter">Allow</Button>
						<Button icon={<Folder size={16} />}>Choose a folder</Button>
						<Button kind="plain">Cancel</Button>
						<Button kind="risky" onPress={() => setAsked(true)}>Delete</Button>
						<Button disabled>Not now</Button>
						<IconButton icon={<Gear size={16} />} label="Settings" keys="Ctrl ," dot />
						{more}
						<Link to="https://example.org">A link</Link>
					</>)}
					{part("Fields", <>
						<div className="full"><Field value={text} onChange={setText} label="Name" placeholder="A name" /></div>
						<div className="full"><Field value={secret} onChange={setSecret} label="Key" secret /></div>
						<div className="full"><Field value="C:\made-up" onChange={() => {}} label="Folder" mono wrong="There is no such folder." /></div>
						<div className="full"><Field value={text} onChange={setText} label="Rules" lines={3} placeholder="Several lines" /></div>
						<Tick on={tick} onChange={setTick}>Keep a copy</Tick>
						<Switch on={tick} onChange={setTick} label="Keep a copy" />
						<Segments label="Which" value={mode} onChange={setMode} options={[{ value: "one", label: "One" }, { value: "two", label: "Two" }, { value: "three", label: "Three" }]} />
						<Choice label="Model" value={model} onChange={setModel} options={MODELS} />
					</>)}
					{part("Tabs and rows", <>
						<div className="full">
							<Tabs label="Panel" on={tab} onChange={setTab} tabs={[{ id: "changes", label: "Changes", end: <span className="number">2</span> }, { id: "output", label: "Output" }, { id: "browser", label: "Browser" }]} />
							<div role="tabpanel" aria-labelledby={`tab-${tab}`}>
								<Empty icon={<Globe size={24} />} title="No page is open">
									What a session opens in its browser is shown here.
									<Button>Open a page</Button>
								</Empty>
							</div>
						</div>
						<div className="full"><Progress value={0.4} line={0.9} label="Done" /></div>
					</>)}
					{part("A list", <div className="full"><Rows /></div>)}
					{part("Files", <>
						{FILE_KINDS.map((kind) => <span key={kind} className="kind"><FileIcon kind={kind} size={32} /><FileIcon kind={kind} />{kind}</span>)}
						<div className="names">{NAMES.map((name) => <span key={name}><FileIcon kind={name.endsWith("/") ? "folder" : kindOf(name)} />{name}</span>)}</div>
					</>)}
				</div>
			</div>
			{asked && (
				<Dialog
					title="Delete “Longer loans in winter”?"
					onClose={() => setAsked(false)}
					foot={<>
						<Button kind="plain" keys="Esc" onPress={() => setAsked(false)}>Cancel</Button>
						<Button kind="risky" onPress={() => setAsked(false)}>Delete</Button>
					</>}
				>
					<p className="quiet">It goes to the trash folder in Arbor's data. The files it changed stay as they are.</p>
				</Dialog>
			)}
		</div>
	);
}

watchLook();
const style = document.head.appendChild(document.createElement("style"));
style.textContent = `.wall { display: grid; gap: 20px; max-width: 760px; margin: 0 auto; padding: 24px; }
.wall > section { display: flex; flex-wrap: wrap; align-items: center; gap: 12px; }
.wall > section > .full { flex: 1 1 100%; }
.kind { display: grid; grid-template-columns: 32px 16px; gap: 6px; align-items: center; width: 76px; font-size: 11px; }
.names { columns: 3 160px; flex: 1 1 100%; } .names > span { display: flex; align-items: center; gap: 8px; height: 26px; break-inside: avoid; }`;
createRoot(document.body).render(<main className="arbor"><Wall /><Tips /></main>);
