/** What stands around a session's text: what waits or runs beside it, how full its context is, and how fast it goes. */

import type { ContextUse, Live, SessionInfo } from "../../api";
import { ChevronRight, FileText, Globe, X } from "../../view/icons";
import { Button, IconButton, Link } from "../parts/button";
import { Dialog } from "../parts/dialog";
import { Field, Segments } from "../parts/field";
import { Float } from "../parts/float";
import { giveKeys } from "../parts/keys";
import { Mark, Progress } from "../parts/mark";
import { Path } from "../parts/turn";
import { Waiting } from "../parts/waiting";
import { arbor, begun, go, notice, run, sessions, useAsked, useClock, useSession } from "../program";
import { ago, lasted, many, money, seen, short, since, speed, tokensOf } from "../say";
import { compare, fold } from "../text/compare";
import { Change } from "../text/text";
import { type Child, useMemo, useRef, useState } from "../view";
import { Grips } from "./grips";
import { Counts, pageOf, stateOf } from "./items";

type Changes = Awaited<ReturnType<typeof arbor.workspace.changes>>;

/** One line over the message box, which opens: messages that wait, sub sessions, commands and timers, changed files. */
/** `restored`: differs after each restore, and after one that was undone. The session itself tells nothing of them. */
export function Beside({ info, restored, onTakeBack }: { info: SessionInfo; restored: string; onTakeBack: (text: string, files: string[]) => void }) {
	const [open, setOpen] = useState(false);
	const [shown, setShown] = useState("");
	const subs = sessions.use().filter(({ parent }) => parent === info.id);
	// Asked again at the end of each turn, and when files were brought back.
	const [changes = []] = useAsked<Changes>(() => arbor.workspace.changes(info.id), [info.id, info.updated, info.state === "working", restored]);
	const [pages = []] = useAsked(() => arbor.browser.pages(), [], "browser");
	const page = info.state === "working" || info.state === "waitsForYou" ? pageOf(pages, info.id) : undefined;
	const now = useClock(open && info.jobs.length > 0);
	const [strange, jobs] = [info.jobs.filter(({ waits }) => waits), info.jobs.filter(({ waits }) => !waits)];
	const parts = [
		strange.length > 0 && `${many(strange.length, "timer")} ${strange.length === 1 ? "waits" : "wait"} for your yes`,
		subs.length > 0 && many(subs.length, "sub session"),
		jobs.length > 0 && many(jobs.length, "job"),
		changes.length > 0 && many(changes.length, "changed file"),
	].filter(Boolean);
	const sum = { added: changes.reduce((all, { added }) => all + added, 0), removed: changes.reduce((all, { removed }) => all + removed, 0) };
	const lead = strange.length > 0 ? "waits" : subs.map(({ state }) => stateOf(state)).find((state) => state === "waits") ?? (subs.some(({ state }) => state === "working") || jobs.length ? "working" : undefined);
	const unqueue = async (id: string, edit: boolean) => {
		const message = await arbor.backend.unqueue(info.id, id);
		if (!message) notice.set({ text: "This message has gone in already.", bad: false });
		else if (edit) onTakeBack(message.text, message.files);
	};
	return (
		<div className="column beside">
			{info.queued.map(({ id, text }) => (
				<div className="line-row queued" key={id}>
					<span className="quiet">Goes in at the next step</span>
					<bdi className="cut">{text}</bdi>
					<span className="end"><Link tip="All that wait go in at once. What it is doing now is broken off, what it wrote stays" onPress={() => void run(arbor.backend.sendNow(info.id))}>Send now</Link><Link onPress={() => void run(unqueue(id, true))}>Edit</Link><Link onPress={() => void run(unqueue(id, false))}>Remove</Link></span>
				</div>
			))}
			{page && (
				<button type="button" className="line-row" data-tip="Show it in Arbor's browser" onClick={() => go({ page: "browser", id: page.id, session: info.id })}>
					<Globe size={14} />
					<span className="quiet">In the browser</span>
					<bdi className="cut">{page.title || page.url}</bdi>
				</button>
			)}
			{parts.length > 0 && (
				<button type="button" className="line-row" aria-expanded={open} onClick={() => setOpen(!open)}>
					<ChevronRight size={14} className="fold" />
					{lead && <Mark state={lead} />}
					<span className="cut">{parts.join(", ")}</span>
					<span className="number end"><Counts {...sum} /></span>
				</button>
			)}
			{open && parts.length > 0 && (
				<div className="opened">
					{strange.map(({ id, title, waits }) => waits && (
						<div key={id}>
							<div className="line-row"><Mark state="waits" /><bdi className="cut">{seen(title)}</bdi></div>
							<Waiting
								why={waits.why} careful="Allow it only if you know where it comes from: what it runs or looks at, it does by itself, again and again, without asking you."
								text={waits.whole} onAllow={() => void run(arbor.backend.allowJob(info.id, id, waits.whole))} onRemove={() => void run(arbor.backend.stopJob(info.id, id))}
							/>
						</div>
					))}
					{subs.map((sub) => (
						<div className="line-row" key={sub.id}>
							<Mark state={stateOf(sub.state) ?? "done"} />
							<span className="cut"><Link onPress={() => go({ page: "chat", session: sub.id })}><bdi>{sub.title}</bdi></Link></span>
							<span className="number end">{ago(sub.updated)}</span>
						</div>
					))}
					{jobs.map((job) => (
						<div className="line-row" key={job.id}>
							<Mark state={job.kind === "timer" ? "others" : "working"} />
							<span className={job.kind === "command" ? "cut mono" : "cut"}>{job.title}</span>
							<span className="number end">{job.until ? `in ${lasted(Math.max(0, job.until - now))}` : lasted(now - job.since)}</span>
							{job.log && <IconButton icon={<FileText size={14} />} label="Open its output" onPress={() => void run(arbor.shell.openFile(job.log as string, null))} />}
							<IconButton icon={<X size={14} />} label={job.kind === "timer" ? "Take the timer away" : "Stop the command"} onPress={() => void run(arbor.backend.stopJob(info.id, job.id))} />
						</div>
					))}
					{changes.map((change) => (
						<button
							type="button" className="line-row" key={change.path} data-file={change.path}
							onClick={() => (begun.where === "vscode" ? void run(arbor.shell.openChange(info.id, change.path)) : setShown(change.path))}
						>
							<Path>{change.path}</Path>
							{change.state !== "changed" && <span className="quiet">{change.state === "new" ? "new" : "gone"}</span>}
							<span className="number end"><Counts {...change} /></span>
						</button>
					))}
				</div>
			)}
			{shown && <Compared session={info.id} path={shown} onClose={() => setShown("")} />}
		</div>
	);
}

/** A changed file, before and after. */
function Compared({ session, path, onClose }: { session: string; path: string; onClose: () => void }) {
	const [both] = useAsked(() => arbor.workspace.change(session, path), [session, path]);
	const lines = useMemo(() => both && fold(compare(both.before ?? "", both.after ?? "")), [both]);
	return (
		<Dialog title={path} wide onClose={onClose} foot={<Button keys="Esc" onPress={onClose}>Close</Button>}>
			{lines && <Change path={path} lines={lines} />}
		</Dialog>
	);
}

const PARTS: Record<keyof ContextUse["parts"], string> = {
	system: "Arbor's own words", rules: "Your rules", tools: "Tools", user: "Your messages", answers: "Answers", results: "What tools gave", media: "Pictures and sound", summary: "In place of the older part",
};

/** From where on the older part is made shorter, and a limit of this session's own: some to press, any other typed. */
function Limit({ info: { id, limit, state }, use: { window, compactAt, least }, all }: { info: SessionInfo; use: ContextUse; all: number }) {
	const [typed, setTyped] = useState("");
	const [wrong, setWrong] = useState("");
	const set = (limit: number | null) => (setTyped(""), setWrong(""), void run(arbor.backend.change(id, { limit })));
	const enter = () => {
		const tokens = tokensOf(typed, window);
		if (tokens) set(tokens);
		else setWrong(window ? "A number of tokens, such as 120k, or a share, such as 60%." : "A number of tokens, such as 120k.");
	};
	const some = (window ? [0.25, 0.5, 0.75].map((share) => Math.round((share * window) / 1000) * 1000) : [64_000, 128_000, 256_000]).filter((tokens) => tokens >= least);
	return (
		<>
			{compactAt > 0 && (
				<p className="quiet">
					At {short(compactAt)} the older part is made shorter{limit === compactAt ? ", as you chose for this session" : ""}.
					{limit !== null && least > 0 && limit !== compactAt && ` The ${short(limit)} that you chose ${limit < compactAt ? "is too little to work with here" : "doesn't fit into this model's window"}.`}
				</p>
			)}
			{limit !== null && least === 0 && <p className="quiet">The limit of {short(limit)} doesn't count now: this model's window is too small for one.</p>}
			{compactAt > 0 && all >= compactAt && <p>The older part leaves {state === "working" ? "at the next step" : "with your next message"}.</p>}
			{(least > 0 || limit !== null) && (
				<div className="own-limit">
					<b>Limit of this session</b>
					<Segments
						label="Limit of this session" value={String(limit ?? "")} onChange={(value) => set(value ? Number(value) : null)}
						options={[{ value: "", label: "Default" }, ...(least > 0 ? some : []).map((tokens) => ({ value: String(tokens), label: short(tokens) }))]}
					/>
					{least > 0 && <Field value={typed} onChange={(text) => (setTyped(text), setWrong(""))} label="Another limit" placeholder={window ? "Another, such as 120k or 60%" : "Another, such as 120k"} wrong={wrong} onEnter={enter} />}
				</div>
			)}
		</>
	);
}

const WAYS = [{ value: "summary", label: "Summary" }, { value: "slide", label: "Slide" }] as const;
/** What becomes of the older part, for this session alone. */
const Way = ({ info: { id, whenFull } }: { info: SessionInfo }) => (
	<div className="own-way">
		<b>The older part</b>
		<Segments label="The older part" value={whenFull} onChange={(whenFull) => void run(arbor.backend.change(id, { whenFull }))} options={[...WAYS]} />
		<p className="quiet">
			{whenFull === "slide"
				? "It is taken out at once, with a note of what was in it, and the model can look it up. Quicker where a server reads or writes slowly."
				: "The model writes a summary of it, which stands in its place."}
		</p>
	</div>
);

/** How full the context is; a press says of what, and makes it shorter. Not `always`: only a bar, and only when it is nearly full. */
export function Fill({ info, always }: { info: SessionInfo; always: boolean }) {
	const [use] = useAsked(() => arbor.backend.context(info.id), [info.id, info.usage?.at, info.model?.model, info.state, info.limit, info.stays]);
	const [open, setOpen] = useState(false);
	const button = useRef<HTMLButtonElement | null>(null);
	if (!use) return null;
	const parts = (Object.keys(PARTS) as (keyof ContextUse["parts"])[]).map((name) => [name, use.parts[name]] as const).filter(([, tokens]) => tokens > 0);
	const all = parts.reduce((sum, [, tokens]) => sum + tokens, 0);
	const window = use.window || Math.max(all, 1);
	const isNear = use.window > 0 && all >= (use.compactAt || window) - 0.05 * window;
	if (!always && !isNear && !open) return null;
	return (
		<>
			<button
				type="button" ref={button} className="fill" aria-expanded={open} aria-label={`Context: ${short(all)} of ${use.window ? short(use.window) : "an unknown number of"} tokens`}
				onClick={() => setOpen(!open)}
			>
				<Progress value={all} max={window} line={use.compactAt || undefined} label="How full the context is" />
				{always && <span className="number">{short(all)}</span>}
			</button>
			{open && button.current && (
				<Float at={button.current} end onClose={() => setOpen(false)}>
					<div className="uses">
						<b>{short(all)}{use.window > 0 && ` of ${short(use.window)}`} tokens</b>
						<Grips info={info} use={use} all={all} />
						<table>
							<tbody>
								{parts.map(([name, tokens]) => (
									<tr key={name}><td>{PARTS[name]}</td><td className="number">{short(tokens)}</td></tr>
								))}
							</tbody>
						</table>
						<Limit info={info} use={use} all={all} />
						<Way info={info} />
						<Button autoFocus disabled={info.state === "working"} onPress={() => (setOpen(false), void run(arbor.backend.compact(info.id)))}>Make it shorter now</Button>
					</div>
				</Float>
			)}
		</>
	);
}

const PHASES: Record<Live["phase"], string> = { waiting: "Waits for the server", reading: "Reads", thinking: "Thinks", writing: "Writes" };

/** A yes to any command of this session, given to a question. A press takes it back. */
const Allowed = ({ id }: { id: string }) => (
	<button
		type="button" className="allowed" aria-label="Commands allowed. Ask again"
		data-tip="Commands run here without asking, but for what can't be undone or leaves this computer. Press to be asked again."
		onClick={() => void run(arbor.backend.change(id, { commands: false }).then(() => giveKeys(document.querySelector<HTMLElement>(".composer textarea"))))}
	>
		Commands allowed<X size={12} />
	</button>
);

/** Under the message box: what goes on, and how fast the last request was. */
export function Numbers({ info, live, numbers, children }: { info: SessionInfo; live: Live | null; /** Times and speeds, too. */ numbers: boolean; children?: Child }) {
	const { usage, state } = info;
	const working = state === "working";
	const status: Child = live ? (
		<>
			<span className="working">{PHASES[live.phase]}</span>
			{numbers && live.phase === "reading" && live.toRead > 0 && ` ${short(live.read)} of ${short(live.toRead)}`}
			{numbers && live.written > 0 && ` ${short(live.written)} tokens`}{numbers && `, ${lasted(live.time)}`}, Esc stops
		</>
	) : (
		<>
			{working && <><span className="working">Works</span>, Esc stops</>}
			{state === "waitsForYou" && <span className="waits">Waits for you</span>}
			{state === "waitsForOthers" && "Waits for what runs beside it"}
			{state === "failed" && <span className="less">Failed</span>}
			{state === "idle" && usage && `Done ${since(info.ended ?? info.updated)}`}
			{numbers && info.turn && (state === "failed" || (state === "idle" && usage)) && `, took ${lasted(info.turn)}`}
		</>
	);
	const reads = live?.phase === "reading" ? live.speed : usage?.readSpeed;
	const writes = live?.phase === "writing" || live?.phase === "thinking" ? live.speed : usage?.writeSpeed;
	const cached = live?.toRead ? live.cached / live.toRead : usage?.prompt ? usage.cached / usage.prompt : 0;
	return (
		<div className="speeds">
			<span className="status" role="status">{status}</span>
			{info.commands && info.asking === "auto" && <Allowed id={info.id} />}
			{numbers && (
				<>
					{Boolean(reads) && <span>Read <b>{speed(reads as number)}</b></span>}
					{Boolean(writes) && <span>Write <b>{speed(writes as number)}</b></span>}
					{cached > 0 && <span>Cached <b>{Math.round(cached * 100)}%</b></span>}
					{Boolean(usage?.drafted) && <span>Guessed right <b>{Math.round((100 * (usage?.draftsKept ?? 0)) / (usage?.drafted ?? 1))}%</b></span>}
					{Boolean(usage?.cost) && <span>Last <b>{money(usage?.cost as number)}</b></span>}
				</>
			)}
			{children}
		</div>
	);
}

/** Over a sub session: where it hangs. */
export function Parent({ id }: { id: string }) {
	const parent = useSession(id);
	return parent ? (
		<>
			<span className="quiet">Sub session of</span>
			<span className="cut"><Link onPress={() => go({ page: "chat", session: id })}><bdi>{parent.title}</bdi></Link></span>
		</>
	) : null;
}
