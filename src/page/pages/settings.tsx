/** The settings: drawn from the table of all parts, with the lists that are more than a value between them. */

import { type BrowserRule, OWN, type Setting as Line, type SettingValue } from "../../api";
import { RotateCcw, Search, X } from "../../view/icons";
import { Finder } from "../../view/search";
import { formOf, keepForm } from "../kept";
import { nameOfRef, refOf, useModelOptions } from "../models";
import { Button, IconButton } from "../parts/button";
import { Choice } from "../parts/choice";
import { Field, Segments, Setting, Switch } from "../parts/field";
import { Empty } from "../parts/mark";
import { List, Row } from "../parts/row";
import { Sure } from "../parts/sheet";
import { arbor, go, run, useAsked } from "../program";
import { seen } from "../say";
import { withCode } from "../session/items";
import { ShowsControl, SHOWS } from "../session/shows";
import { type Child, useEffect, useMemo, useRef, useState } from "../view";
import { McpServers } from "./mcp";
import { Providers } from "./providers";
import { USUAL_FOLDER } from "./start";

/** What stands on a page besides the values, over them or under them. */
const MORE: Record<string, { over?: () => Child; under?: () => Child }> = {
	Models: { over: Providers }, Approvals: { under: Allowed }, "MCP servers": { over: McpServers }, Browser: { under: Rules },
};

export function SettingsScreen({ at }: { at: string }) {
	const [settings] = useAsked(() => arbor.backend.settings(), [], "settings");
	const [words, setWords] = useState("");
	const table = settings?.table ?? [];
	const finder = useMemo(() => new Finder(table, ({ label, help, page }) => `${label} ${help} ${page}`), [table]);
	if (!settings) return <div className="screen" />;
	const pages = [...new Set(["Models", "Approvals", ...table.map(({ page }) => page), "MCP servers"])];
	const wanted = table.find(({ key }) => key === at)?.page ?? at;
	const on = pages.find((page) => page.toLowerCase() === wanted.toLowerCase()) ?? pages[0];
	const show = (page: string) => (setWords(""), go({ page: "settings", at: page }, true));
	const found = words.trim() ? finder.search(words).map(({ item }) => item) : null;
	const line = (each: Line) => <Value key={each.key} line={each} value={settings.values[each.key] ?? each.default} />;
	const { over: Over, under: Under } = MORE[on] ?? {};
	const find = <Field value={words} onChange={setWords} label="Find a setting" placeholder="Find a setting" icon={<Search size={16} />} />;
	return (
		<div className="screen narrow-aware">
			<div className="settings">
				<nav aria-label="Settings">
					{find}
					<List label="Pages">{pages.map((page) => <Row key={page} title={page} on={!found && page === on} onPress={() => show(page)} />)}</List>
					<Choice label="Page" value={on} onChange={show} options={pages.map((page) => ({ value: page, label: page }))} />
				</nav>
				<div className="scrolls">
					{found ? (
						<>
							<h1>Found</h1>
							{found.map(line)}
							{!found.length && <Empty title="Nothing found">No setting has these words.</Empty>}
						</>
					) : (
						<>
							<h1>{on}</h1>
							{Over && <Over />}
							{table.filter(({ page }) => page === on).map(line)}
							{Under && <Under />}
						</>
					)}
				</div>
			</div>
		</div>
	);
}

const same = (one: SettingValue, other: SettingValue) => JSON.stringify(one) === JSON.stringify(other);

/** So long after the last key a long text counts, also when its field isn't left. */
const SOON = 2000;

/** A setting with the control that its kind has. A switch or a choice counts at once, what is typed when the field is left. */
function Value({ line, value }: { line: Line; value: SettingValue }) {
	const { key, kind, label, help, default: usual } = line;
	/** What was there when the user began to type. An agent may write the user's rules meanwhile: then the first try to save only says so. */
	const began = useRef(value);
	const set = async (next: SettingValue | null) => {
		const well = await run(key === "rules.own" && typed !== null ? arbor.backend.set(key, next, began.current) : arbor.backend.set(key, next));
		began.current = well && next !== null ? next : now.current;
		return well;
	};
	const now = useRef(value);
	now.current = value;
	const [back, setBack] = useState(false);
	const [typed, setTyped] = useState(() => formOf<string>(`setting ${key}`) ?? null);
	const type = (next: string | null) => {
		if (typed === null) began.current = value;
		setTyped(next);
	};
	const reset = () => (setTyped(null), void set(null));
	const shows = key === SHOWS;
	const large = shows || kind.type === "list" || (kind.type === "text" && kind.lines);
	return (
		<div className={large ? "large" : undefined}>
			<Setting title={label} about={help}>
				{(id) => (
					<div className="value">
						{!shows && !same(value, usual) && <IconButton icon={<RotateCcw size={16} />} label="Back to what it was at first" onPress={() => (large ? setBack(true) : reset())} />}
						<Control id={id} line={line} value={value} set={set} typed={typed} onType={type} />
					</div>
				)}
			</Setting>
			{back && <Sure title={`“${label}” back to what it was at first?`} does="Put it back" onClose={() => setBack(false)} onYes={reset}>What you wrote there goes, and can't be brought back.</Sure>}
		</div>
	);
}

interface ControlProps { id: string; line: Line; value: SettingValue; set: (value: SettingValue) => Promise<boolean>; typed: string | null; onType: (typed: string | null) => void }
function Control({ id, line: { key, kind, label }, value, set, typed, onType }: ControlProps): Child {
	const form = `setting ${key}`;
	/** What was saved last, until the value has changed. `out`: whether that went well isn't known yet. */
	const saved = useRef<{ text: string; out: boolean } | null>(null);
	const left = useRef(false);
	/** For a field with text: saves it, as it is when the field is left, or while it still has the keyboard. */
	const save = useRef((_leaves: boolean) => {});
	// The value is what was typed: then it is shown again. What was typed since stays, whoever changed the value.
	const settled = useRef(() => {});
	useEffect(() => settled.current(), [JSON.stringify(value)]);
	const long = kind.type === "text" && kind.lines;
	useEffect(() => {
		if (typed === null || !long) return;
		const timer = setTimeout(() => save.current(false), SOON);
		return () => clearTimeout(timer);
	}, [typed]);
	useEffect(() => keepForm(form, typed), [typed]);
	useEffect(() => {
		// The page went before the field was left.
		save.current(true);
		return () => {
			save.current(true);
			// Until it is saved it stays kept: when that fails it is in the field the next time.
			if (!saved.current?.out) keepForm(form, null);
		};
	}, []);
	const text = (now: string, read: (text: string) => SettingValue, more: object = {}, wrong = "") => {
		settled.current = () => {
			const last = saved.current;
			if (typed !== null && (same(read(typed), value) || (left.current && last?.text === typed && !last.out))) onType(null);
			// From now on the same words are something new.
			if (!last?.out) saved.current = null;
		};
		save.current = (leaves) => {
			if (typed === null || wrong) return;
			left.current = leaves;
			const last = saved.current;
			if (last?.out && last.text === typed) return;
			if (last?.text === typed || (!last?.out && same(read(typed), value))) return void (leaves && onType(null));
			const now = { text: typed, out: true };
			saved.current = now;
			void set(read(typed)).then((well) => {
				now.out = false;
				if (!well && saved.current === now) saved.current = null;
				if (well && formOf(form) === now.text) keepForm(form, null);
			});
		};
		const leave = () => save.current(true);
		return <Field id={id} value={typed ?? now} onChange={onType} onLeave={leave} onEnter={"lines" in more ? undefined : leave} wrong={wrong || undefined} {...more} />;
	};
	switch (kind.type) {
		case "switch":
			return <Switch id={id} on={value === true} onChange={(on) => void set(on)} />;
		case "number": {
			const { min, max, unit } = kind;
			const number = Number((typed ?? "").replace(/[\s,]/g, ""));
			const wrong = typed !== null && !(typed.trim() && number >= min && number <= max) ? `From ${min.toLocaleString("en")} to ${max.toLocaleString("en")}` : "";
			return <div className="amount">{text(Number(value).toLocaleString("en"), () => number, {}, wrong)}<span className="quiet">{unit}</span></div>;
		}
		case "choice":
			return kind.choices.length <= 3 && kind.choices.every((choice) => choice.label.length <= 12) ? (
				<Segments label={label} value={String(value)} options={kind.choices} onChange={(next) => void set(next)} />
			) : (
				<Choice id={id} label={label} value={String(value)} options={kind.choices} onChange={(next) => void set(next)} />
			);
		case "model":
			return <ModelChoice id={id} label={label} value={String(value)} set={set} />;
		case "list":
			if (key === SHOWS) return <ShowsControl value={value} />;
			return text((value as string[]).join("\n"), (all) => all.split("\n").map((one) => one.trim()).filter(Boolean), { lines: 3, mono: true, placeholder: "One on a line" });
		case "folder":
			return (
				<div className="amount">
					{text(String(value), (path) => path.trim(), { mono: true, ...(key === OWN.folder && { placeholder: USUAL_FOLDER }) })}
					<Button onPress={() => void run(arbor.shell.pickFolder().then((path) => (path ? (onType(null), set(path)) : null)))}>Choose</Button>
				</div>
			);
		case "text":
			return text(String(value), (all) => all, kind.lines ? { lines: 6 } : {});
	}
}

function ModelChoice({ id, label, value, set }: { id: string; label: string; value: string; set: (value: string) => void }) {
	const { options, groups } = useModelOptions(nameOfRef(refOf(value)));
	return <Choice id={id} label={label} none="None" value={value || undefined} onChange={set} options={[{ value: "", label: "None" }, ...options]} groups={groups} />;
}

/** The lasting answers of "Don't ask again", to take back. */
function Allowed() {
	const [allowed = []] = useAsked(() => arbor.backend.allowed(), [], "settings");
	return (
		<section aria-label="Allowed for good">
			<h2>Allowed for good</h2>
			<p className="quiet">{allowed.length ? "What you answered with “don't ask again”. Taken away, it asks again." : "Nothing yet. What you answer with “don't ask again” will be here."}</p>
			{allowed.map(({ key, label, folder }) => (
				<div className="line-row" key={`${key} ${folder}`}>
					<span className="cut">{withCode(label)}</span>
					<span className="quiet cut end">{folder ?? "Everywhere"}</span>
					<IconButton icon={<X size={14} />} label={`Ask again: ${label.replace(/`/g, "")}`} onPress={() => void run(arbor.backend.forbid(key, folder))} />
				</div>
			))}
		</section>
	);
}

/** What the browser leaves out besides its lists: the user's rules and those of the agents, to add and to take away. */
function Rules() {
	const [rules = [], again] = useAsked(() => arbor.browser.rules(), [], "browser");
	const [typed, setTyped] = useState("");
	const [wrong, setWrong] = useState("");
	const add = () => {
		if (!typed.trim()) return;
		// What is wrong with a rule stands under it, not over the page.
		arbor.browser.addRule(typed.trim(), "").then(() => (setTyped(""), again()), (error) => setWrong(error instanceof Error ? error.message : String(error)));
	};
	const from = ({ by, site }: BrowserRule) => `${by === "user" ? "You" : "An agent"}${site && `, on ${seen(site)}`}`;
	return (
		<section aria-label="Browser rules">
			<h2>Browser rules</h2>
			<p className="quiet">Yours and those that agents added, beside the lists that come along. <code>||ads.example^</code> leaves a site out, <code>@@||cdn.example^</code> lets one in, <code>shop.example##.banner</code> hides a part of a page.</p>
			<div className="add-line">
				<Field value={typed} onChange={(text) => (setTyped(text), setWrong(""))} label="Another rule" placeholder="Another rule" mono wrong={wrong || undefined} onEnter={add} />
				<Button disabled={!typed.trim()} onPress={add}>Add</Button>
			</div>
			{rules.map((rule) => (
				<div className="line-row" key={rule.id}>
					<code className="cut" data-tip={seen(rule.text)}>{seen(rule.text)}</code>
					<span className="quiet cut end">{from(rule)}</span>
					<IconButton icon={<X size={14} />} label={`Take away: ${seen(rule.text)}`} onPress={() => void run(arbor.browser.removeRule(rule.id).then(again))} />
				</div>
			))}
		</section>
	);
}
