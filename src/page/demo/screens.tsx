import { type Child, useState } from "../view";
import { Check, Folder, Globe, Home, MoreHorizontal, Pencil, Search, Settings as Gear, Trash2 } from "../../view/icons";
import { Button, IconButton, Link } from "../parts/button";
import { Choice } from "../parts/choice";
import { Dialog } from "../parts/dialog";
import { Field, Segments, Setting, Switch, Tick } from "../parts/field";
import { Empty, Mark, type MarkState, Progress } from "../parts/mark";
import { MenuButton } from "../parts/menu";
import { Group, List, Row, Tabs } from "../parts/row";
import { Step } from "../parts/turn";
import { MODELS } from "./made-up";

const Place = ({ count, state }: { count: number; state?: "done" | "now" }) => (
	<span className={`count ${state ?? ""}`}>{state === "done" ? <Check size={14} strokeWidth={3} /> : count}</span>
);

export function FirstStart() {
	const [address, setAddress] = useState("http://127.0.0.1:8080/v1");
	const [model, setModel] = useState("birch-coder-30b");
	return (
		<div className="screen narrow-aware">
			<div className="scrolls" style={{ display: "flex" }}>
				<div className="start" style={{ width: "100%" }}>
					<h1>Connect your model</h1>
					<p className="quiet" style={{ margin: "4px 0 26px" }}>
						llama.cpp, LM Studio, Ollama, or any address that speaks the format of OpenAI or Anthropic. Or <Link onPress={() => {}}>choose a known provider</Link>.
					</p>
					<Step first>
						<Place count={1} state="done" />
						<h2>Address</h2>
						<Field value={address} onChange={setAddress} label="Address" mono />
						<p className="quiet" style={{ marginTop: 6 }}>
							Answers, and has 3 models. <Link onPress={() => {}}>Add a key</Link>
						</p>
					</Step>
					<Step>
						<Place count={2} state="now" />
						<h2>Model</h2>
						<div role="listbox" aria-label="Model" style={{ margin: "0 -10px" }}>
							{MODELS.slice(0, 3).map(({ value, end }) => (
								<div key={value} role="option" aria-selected={value === model} className={value === model ? "item on" : "item"} onClick={() => setModel(value)}>
									{value === model ? <Check size={16} /> : <Home size={16} />}
									<span className="cut">{value}</span>
									<span className="number end">{end}</span>
								</div>
							))}
						</div>
					</Step>
					<Step last>
						<Place count={3} />
						<h2>Folder</h2>
						<div className="buttons">
							<Button icon={<Folder size={16} />}>Choose a folder</Button>
							<span className="quiet">where the model reads and edits files</span>
						</div>
						<div style={{ marginTop: 24 }}>
							<Button kind="go" disabled>Start the first chat</Button>
						</div>
					</Step>
				</div>
			</div>
		</div>
	);
}

const PAGES = ["Models", "Approvals", "Context", "Commands", "Rules", "Session memory", "MCP servers", "Vault", "About"];

export function Settings() {
	const [page, setPage] = useState("Approvals");
	const [on, setOn] = useState<Record<string, boolean>>({ read: true, web: true });
	const [mcp, setMcp] = useState("each");
	const [find, setFind] = useState("");
	const line = (key: string, title: string, about: string) => (
		<Setting title={title} about={about}>
			{(id) => <Switch id={id} on={on[key] ?? false} onChange={(value) => setOn({ ...on, [key]: value })} />}
		</Setting>
	);
	return (
		<div className="screen narrow-aware">
			<div className="settings">
				<nav aria-label="Settings">
					<List label="Pages">
						{PAGES.map((title) => (
							<Row key={title} title={title} on={title === page} onPress={() => setPage(title)} end={title === "MCP servers" && <Mark state="waits" />} />
						))}
					</List>
				</nav>
				<div>
					<Field value={find} onChange={setFind} placeholder="Search settings" label="Search settings" icon={<Search size={16} />} />
					<h1 style={{ marginTop: 20 }}>{page}</h1>
					<p className="quiet" style={{ marginBottom: 8 }}>What a chat may do without asking.</p>
					{line("read", "Read files", "Look at files and folders, and search them.")}
					{line("edit", "Edit files", "Change files in the chat's folder. Every change can be undone.")}
					{line("run", "Run commands", "Anything typed into the terminal. Deleting always asks.")}
					{line("web", "Open web pages", "Read a page or search the web.")}
					<Setting title="MCP tools" about="Each server has its own list under MCP servers.">
						{(id) => (
							<Choice
								id={id}
								label="MCP tools"
								value={mcp}
								onChange={setMcp}
								options={[
									{ value: "each", label: "Ask for each tool" },
									{ value: "read", label: "Allow what only reads" },
									{ value: "all", label: "Allow all" },
								]}
							/>
						)}
					</Setting>
				</div>
			</div>
		</div>
	);
}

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

/** The list of chats, as in the side bar. */
export function Chats() {
	const [on, setOn] = useState("Loans end a day late");
	const row = (title: string, state?: MarkState, rest: object = {}) => (
		<Row key={title} title={title} lead={state ? <Mark state={state} /> : null} on={title === on} onPress={() => setOn(title)} acts={more} {...rest} />
	);
	return (
		<div className="screen narrow-aware">
			<div className="scrolls" style={{ padding: "8px 6px" }}>
				<Field value="" onChange={() => {}} placeholder="Find a chat" label="Find a chat" icon={<Search size={16} />} />
				<List label="Chats">
					<Group title="Waits for you" count={2}>
						{row("Loans end a day late", "waits", { detail: <><span style={{ color: "var(--wait)" }}>Allow</span> npm test</> })}
						{row("Longer loans in winter", "waits", { detail: <><span style={{ color: "var(--wait)" }}>Asks</span> Which loans should be longer?</> })}
					</Group>
					<Group title="Working" count={2}>
						{row("Get the reminder ready for spring", "others", { detail: "Waits for a sub task" })}
						{row("ترجمة رسالة التذكير", "working", { detail: "Edit reminder.ar.html", end: "31 t/s", sub: true })}
					</Group>
					<Group title="Seed library" count={3} closed={false}>
						{row("Smaller pictures for the app", "fresh", { end: "4 min" })}
						{row("Why the search is slow with umlauts", undefined, { end: "2 h" })}
						{row("Read the old catalogue", "failed", { end: "Mon" })}
					</Group>
					<Group title="No project" count={12} closed />
				</List>
			</div>
		</div>
	);
}

/** Every part in every state, on one wall. */
export function Wall() {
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
									What a chat opens in its browser is shown here.
									<Button>Open a page</Button>
								</Empty>
							</div>
						</div>
						<div className="full"><Progress value={0.4} line={0.9} label="Done" /></div>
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
