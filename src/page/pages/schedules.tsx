/** Schedules: messages of the user's that begin a session by themselves, at their times. */

import type { Mode, ModelRef, Schedule, ScheduleInfo, Thinking } from "../../api";
import { Pencil, Play, Plus, Trash2 } from "../../view/icons";
import { formOf, useKept } from "../kept";
import { Button, IconButton } from "../parts/button";
import { Choice } from "../parts/choice";
import { Field, Segments, Switch, Tick } from "../parts/field";
import { Empty, Mark } from "../parts/mark";
import { FormDialog, Sheet, Sure } from "../parts/sheet";
import { Waiting } from "../parts/waiting";
import { nameOfRef } from "../models";
import { arbor, begun, run, useAsked, useSession } from "../program";
import { ahead, nameOf, seen, since } from "../say";
import { Choices, MODES, THINKING } from "../session/box";
import { SessionLink, stateOf } from "../session/items";
import { Attached } from "../session/media";
import { useEffect, useId, useRef, useState } from "../view";

export function SchedulesScreen() {
	const [list] = useAsked(() => arbor.schedules.list(), [], "schedules");
	const [form, setForm] = useState<ScheduleInfo | "new" | null>(null);
	const [gone, setGone] = useState<ScheduleInfo | null>(null);
	const add = <Button icon={<Plus size={16} />} onPress={() => setForm("new")}>New schedule</Button>;
	return (
		<Sheet
			title="Schedules" end={list?.length ? add : undefined}
			about={<>Each begins a new session with your message, at its times. They only go off while Arbor runs: VS Code, or <span className="mono">arbor web</span>.</>}
		>
			{list?.map((one) => one.waits ? <Strange key={one.id} one={one} onRemove={() => setGone(one)} /> : <One key={one.id} one={one} onChange={() => setForm(one)} onRemove={() => setGone(one)} />)}
			{list?.length === 0 && <Empty title="No schedule yet">What you would ask for again and again begins by itself: the tests each night, say, or what is due each morning. {add}</Empty>}
			{form && <ScheduleForm schedule={form === "new" ? null : form} onClose={() => setForm(null)} />}
			{gone && <Sure title={`Delete “${gone.name}”?`} does="Delete" onClose={() => setGone(null)} onYes={() => void run(arbor.schedules.remove(gone.id))}>It doesn't go off any more. The sessions it began stay.</Sure>}
		</Sheet>
	);
}

function One({ one, onChange, onRemove }: { one: ScheduleInfo; onChange: () => void; onRemove: () => void }) {
	const { words, next, past: [last], waits, fellBack, ...schedule } = one;
	const begins = useRef(false);
	// Pressed twice it is still one session.
	const now = async () => {
		if (begins.current) return;
		begins.current = true;
		await run(arbor.schedules.run(one.id));
		begins.current = false;
	};
	return (
		<article className="schedule" aria-label={one.name}>
			<div className="title-line">
				<h2><bdi>{one.name}</bdi></h2>
				<span className="acts">
					<IconButton icon={<Play size={16} />} label="Run it now" onPress={() => void now()} />
					<IconButton icon={<Pencil size={16} />} label="Change it" onPress={onChange} />
					<IconButton icon={<Trash2 size={16} />} label="Delete it" onPress={onRemove} />
				</span>
				<Switch label={`${one.name}: on`} on={one.on} onChange={(on) => void run(arbor.schedules.save({ ...schedule, on }))} />
			</div>
			<p>{words}{next !== null && typeof one.when === "string" && <span className="quiet">, next {ahead(next)}</span>}</p>
			{last && <Last last={last} />}
		</article>
	);
}

/** One whose file Arbor didn't write: all that it would begin. The yes is for what stands here, whatever the file says by then. */
function Strange({ one, onRemove }: { one: ScheduleInfo; onRemove: () => void }) {
	const { words, next, past: [last], waits, fellBack, ...schedule } = one;
	const { message, project, folder, model, thinking, mode, asking } = schedule;
	const [projects = []] = useAsked(() => arbor.backend.projects(), [], "projects");
	const known = projects.find(({ id }) => id === project);
	const facts: [name: string, value: string | null | undefined][] = [
		["When", words],
		["Files", message.files.join("\n")],
		["Project", known ? `${known.name}, ${known.folder}` : project],
		["Folder", folder],
		["Model", model ? nameOfRef(model) : "The one for new sessions"],
		["Thinking", THINKING[thinking ?? "default"]],
		["Mode", MODES.find(({ value }) => value === (mode ?? "act"))?.label],
		["Asking", asking === "bypass" ? "Bypass: only what has no copy, or leaves this computer, still asks" : null],
	];
	return (
		<article className="schedule" aria-label={one.name}>
			<div className="with-mark"><Mark state="waits" /><h2><bdi>{seen(one.name)}</bdi></h2></div>
			<Waiting
				why={waits} careful="Allow it only if you know where it comes from: at its times this message goes to a model as if you had sent it." text={message.text}
				onAllow={() => void run(arbor.schedules.save({ ...schedule, on: true }))} onRemove={onRemove}
			>
				<table className="facts">
					<tbody>{facts.map(([name, value]) => value && <tr key={name}><th scope="row">{name}</th><td>{seen(value)}</td></tr>)}</tbody>
				</table>
			</Waiting>
			{last && <Last last={last} />}
		</article>
	);
}

/** What came of its last time, with the way to that session. */
function Last({ last: { at, what, session, why } }: { last: ScheduleInfo["past"][number] }) {
	const state = stateOf(useSession(session)?.state ?? "");
	return (
		<p className="with-mark">
			<Mark state={what === "failed" ? "failed" : (state ?? "done")} />
			<span>
				{what === "began" && <>Began <SessionLink id={session ?? ""} /> <span className="quiet">{since(at)}</span></>}
				{what === "passed" && <>Passed over <span className="quiet">{since(at)}</span>, as <SessionLink id={session ?? ""} /> wasn't done</>}
				{what === "failed" && <>Didn't begin <span className="quiet">{since(at)}</span>: <span dir="auto">{why}</span></>}
			</span>
		</p>
	);
}

/** The plain choices, each with the five fields that it writes. */
const OFTEN = [
	...[5, 10, 15, 20, 30].map((count) => ({ value: `*/${count} * * * *`, label: `Every ${count} minutes` })), { value: "0 * * * *", label: "Every hour" },
	...[2, 3, 4, 6, 8, 12].map((count) => ({ value: `0 */${count} * * *`, label: `Every ${count} hours` })),
];
const HOW = [
	{ value: "often" as const, label: "Every so often" }, { value: "day" as const, label: "Each day" }, { value: "week" as const, label: "On days of the week" },
	{ value: "once" as const, label: "Once" }, { value: "fields" as const, label: "By the five fields of cron" },
];
const DAYS: [name: string, day: number][] = [["Mon", 1], ["Tue", 2], ["Wed", 3], ["Thu", 4], ["Fri", 5], ["Sat", 6], ["Sun", 0]];

/** What the form has of a time. Each way keeps its own, so that one can look at another and come back. `own`: the fields were typed, not filled in. */
export interface Times { how: (typeof HOW)[number]["value"]; often: string; time: string; days: number[]; once: string; fields: string; own?: boolean }

/** As a field for a day and a time has it: by this computer's clock. */
const local = (at: Date) => new Date(at.getTime() - at.getTimezoneOffset() * 60_000).toISOString().slice(0, 16);

export function timesOf(when: Schedule["when"], now = new Date()): Times {
	const usual: Times = { how: "day", often: "0 * * * *", time: "08:00", days: [1, 2, 3, 4, 5], once: local(new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1, 8)), fields: "" };
	if (typeof when === "number") return { ...usual, how: "once", once: local(new Date(when)) };
	const fields = when.trim().split(/\s+/).join(" ");
	if (OFTEN.some(({ value }) => value === fields)) return { ...usual, how: "often", often: fields, fields };
	const [, minute, hour, days] = /^([0-5]?\d) ([01]?\d|2[0-3]) \* \* (\*|[0-7](?:-[0-7])?(?:,[0-7](?:-[0-7])?)*)$/.exec(fields) ?? [];
	if (!days) return { ...usual, how: "fields", fields, own: true };
	const time = `${hour.padStart(2, "0")}:${minute.padStart(2, "0")}`;
	if (days === "*") return { ...usual, time, fields };
	const each = days.split(",").flatMap((part) => {
		const [from, to = from] = part.split("-").map(Number);
		return Array.from({ length: Math.max(0, to - from + 1) }, (_, index) => (from + index) % 7);
	});
	// "5-1" has no day in it: the program says what is wrong with it.
	return each.length ? { ...usual, how: "week", time, days: [...new Set(each)].sort(), fields } : { ...usual, how: "fields", fields, own: true };
}

/** Null: something is missing yet. */
export function whenOf({ how, often, time, days, once, fields }: Times): Schedule["when"] | null {
	const at = time && time.split(":").map(Number).reverse().join(" ");
	const inRow = days.length > 2 && days[days.length - 1] - days[0] === days.length - 1;
	switch (how) {
		case "often": return often;
		case "day": return at ? `${at} * * *` : null;
		case "week": return at && days.length ? `${at} * * ${inRow ? `${days[0]}-${days[days.length - 1]}` : days.join(",")}` : null;
		case "once": return once ? new Date(once).getTime() : null;
		case "fields": return fields.trim() || null;
	}
}

/** What the program reads in it: its words and the next times, or what is wrong. */
function useReading(when: Schedule["when"] | null) {
	const [reading, setReading] = useState({ words: "", next: [] as number[], wrong: "" });
	useEffect(() => {
		let asked = true;
		const take = (read: Partial<typeof reading>) => asked && setReading({ words: "", next: [], wrong: "", ...read });
		const timer = setTimeout(() => (when === null ? take({}) : void arbor.schedules.read(when).then(take, (error) => take({ wrong: String(error.message ?? error) }))), 200);
		return () => ((asked = false), clearTimeout(timer));
	}, [when]);
	return reading;
}

interface Typed { name: string; text: string; files: string[]; project?: string | null; folder?: string; model?: ModelRef; thinking?: Thinking; mode?: Mode; times: Times }

function ScheduleForm({ schedule, onClose }: { schedule: ScheduleInfo | null; onClose: () => void }) {
	const key = `schedule ${schedule?.id ?? ""}`;
	const [first] = useState<Typed>(() => {
		const { name = "", message = { text: "", files: [] }, project, folder, model, thinking, mode, when = "0 8 * * *" } = schedule ?? {};
		return { name, ...message, project, folder, model, thinking, mode, times: timesOf(when) };
	});
	const [typed, setTyped] = useState<Typed>(() => formOf<Typed>(key) ?? first);
	const changed = JSON.stringify(typed) !== JSON.stringify(first);
	useKept(key, changed ? typed : null);
	const [projects = []] = useAsked(() => arbor.backend.projects(), [], "projects");
	const [problem, setProblem] = useState("");
	const [saving, setSaving] = useState(false);
	const id = useId();
	const change = (next: Partial<Typed>) => setTyped((before) => ({ ...before, ...next }));
	const { name, text, files, model, thinking, mode, times } = typed;
	const setTimes = (next: Partial<Times>) => change({ times: { ...times, ...next } });
	const when = whenOf(times);
	const { words, next, wrong } = useReading(when);
	// Until something is chosen it is the open folder, or its project.
	const [open] = begun.folders;
	const usual = projects.find(({ folder }) => folder === open)?.id;
	const { project, folder } = typed.project || typed.folder ? typed : usual ? { project: usual } : { folder: open };
	const save = async () => {
		if (when === null) return;
		setSaving(true);
		try {
			await arbor.schedules.save({ id: schedule?.id ?? "", on: schedule?.on ?? true, name: name.trim(), message: { text: text.trim(), files }, when, model, thinking, mode, ...(project ? { project } : { folder }) });
			onClose();
		} catch (error) {
			setProblem(error instanceof Error ? error.message : String(error));
			setSaving(false);
		}
	};
	const place = (value: string) => {
		if (value) return change(value.startsWith("in ") ? { folder: value.slice(3), project: null } : { project: value, folder: undefined });
		void run(arbor.shell.pickFolder().then((path) => path && change({ folder: path, project: null })));
	};
	const time = <Field value={times.time} onChange={(at) => setTimes({ time: at })} type="time" label="At" />;
	return (
		<FormDialog
			title={schedule ? `Change “${schedule.name}”` : "New schedule"} onClose={onClose} changed={changed}
			go={<Button kind="go" disabled={saving || !name.trim() || !text.trim() || !(project || folder) || when === null || wrong !== ""} onPress={() => void save()}>Save</Button>}
		>
			<div className="form">
				<div><label htmlFor={`${id}-name`}>Name</label><Field id={`${id}-name`} value={name} onChange={(next) => change({ name: next })} /></div>
				<div>
					<label htmlFor={`${id}-text`}>Message</label>
					<Field id={`${id}-text`} value={text} onChange={(next) => change({ text: next })} lines={3} placeholder="What should it do?" />
					<Attached files={files} onRemove={(path) => change({ files: files.filter((each) => each !== path) })} />
				</div>
				<div>
					<label htmlFor={`${id}-when`}>When</label>
					<div className="when">
						<Choice id={`${id}-when`} label="When" value={times.how} options={HOW} onChange={(how) => setTimes({ how, ...(how === "fields" && typeof when === "string" && !(times.own && times.fields.trim()) && { fields: when, own: false }) })} />
						{times.how === "often" && <Choice label="How often" value={times.often} options={OFTEN} onChange={(often) => setTimes({ often })} />}
						{(times.how === "day" || times.how === "week") && time}
						{times.how === "once" && <Field value={times.once} onChange={(once) => setTimes({ once })} type="datetime-local" label="Day and time" />}
						{times.how === "fields" && <Field value={times.fields} onChange={(fields) => setTimes({ fields, own: true })} mono label="Minute, hour, day, month, day of the week" placeholder="0 8 * * 1-5" wrong={wrong} />}
					</div>
					{times.how === "week" && (
						<div className="days" role="group" aria-label="Days">
							{DAYS.map(([label, day]) => <Tick key={day} on={times.days.includes(day)} onChange={(on) => setTimes({ days: (on ? [...times.days, day] : times.days.filter((each) => each !== day)).sort() })}>{label}</Tick>)}
						</div>
					)}
					{times.how === "fields" && <p className="quiet">Minute, hour, day of the month, month, day of the week.</p>}
					{wrong && times.how !== "fields" && <p className="field-wrong" role="alert">{wrong}</p>}
					<p role="status">{words}{next.length > 0 && times.how !== "once" && <span className="quiet">. Next {next.map((at) => ahead(at)).join(", ")}</span>}</p>
				</div>
				<div>
					<label htmlFor={`${id}-place`}>Project or folder</label>
					<Choice
						id={`${id}-place`} label="Project or folder" value={project ?? (folder && `in ${folder}`)} onChange={place}
						options={[...projects.map((each) => ({ value: each.id, label: each.name, detail: nameOf(each.folder) })), ...(folder ? [{ value: `in ${folder}`, label: nameOf(folder), detail: folder }] : []), { value: "", label: "Another folder…" }]}
					/>
				</div>
				<div>
					<b>Model</b>
					<div className="when">
						<Choices usual="The one for new sessions" chosen={{ model: model ?? null, thinking: thinking ?? "default", mode: mode ?? "act", asking: "auto" }} onChange={change} />
						<Segments label="Mode" value={mode ?? "act"} options={MODES} onChange={(next) => change({ mode: next })} />
					</div>
				</div>
				{problem && <p className="field-wrong" role="alert">{problem}</p>}
			</div>
		</FormDialog>
	);
}
