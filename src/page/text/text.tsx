import { honest } from "../../api";
import { type Child, memo, useEffect, useLayoutEffect, useMemo, useRef, useState } from "../view";
import { type Block, filesIn, type Inline, leadsElsewhere, lineByLine, Reader, wordsOf } from "../../markdown";
import { Check, ChevronDown, Copy, CornerDownLeft } from "../../view/icons";
import { IconButton } from "../parts/button";
import { MenuButton, type MenuItems } from "../parts/menu";
import { run } from "../program";
import { pathOf } from "../say";
import { Colored, languageOf, type Piece } from "./colors";
import type { Hidden, Line } from "./compare";
import { copyAs, type Way, WAYS } from "./copy";

/** What the text of a message leads to. Keep one object while it says the same: a new one draws all of the text again. */
export interface Leads {
	/** Opens the file with this name, "src/a.ts:12" too; nothing when there is no such file. */
	file?: (name: string) => (() => void) | undefined;
	/** Opens an address in place of the browser. */
	open?: (address: string) => void;
	/** Where a picture of the text really is; nothing when it is not to be shown. */
	picture?: (from: string) => string | undefined;
}

/** An address of the net. Every other one, javascript: and command: but mailto: too, leads nowhere: it stays text. */
const NET = /^https?:/i;
const ADDRESS = /^[a-z][\w+.-]+:(?!\d)/i;

const File = ({ name, open, children }: { name: string; open: () => void; children?: Child }) => (
	<button type="button" className="file" dir="ltr" data-file={name} onClick={open}>
		{children}
	</button>
);

/** Plain text, with the files it names. */
function withFiles(text: string, { file }: Leads): Child {
	if (!file || !text.includes(".")) {
		return text;
	}
	const parts: Child[] = [];
	let from = 0;
	for (const { at, name } of filesIn(text)) {
		const open = file(name);
		if (open) {
			parts.push(text.slice(from, at), <File key={at} name={name} open={open}>{name}</File>);
			from = at + name.length;
		}
	}
	return from ? [...parts, text.slice(from)] : text;
}

const inlines = (list: Inline[], leads: Leads): Child => list.map((part, key) => <Part key={key} part={part} leads={leads} />);

function Part({ part, leads }: { part: Inline; leads: Leads }): Child {
	if (typeof part === "string") {
		return withFiles(part, leads);
	}
	switch (part.type) {
		case "strong":
			return <strong>{inlines(part.inside, leads)}</strong>;
		case "em":
			return <em>{inlines(part.inside, leads)}</em>;
		case "gone":
			return <s>{inlines(part.inside, leads)}</s>;
		case "break":
			return <br />;
		case "code": {
			const open = leads.file?.(part.text);
			const code = <code dir="ltr">{part.text}</code>;
			return open ? <File name={part.text} open={open}>{code}</File> : code;
		}
		case "picture": {
			const from = leads.picture?.(part.from);
			return from ? <img src={from} alt={part.about} loading="lazy" /> : <span className="quiet">{part.about || part.from}</span>;
		}
		case "link": {
			const name = decode(part.to);
			const file = ADDRESS.test(part.to) && !/^file:/i.test(part.to) ? undefined : leads.file?.(name);
			if (file) {
				return <File name={name} open={file}>{inlines(part.inside, {})}</File>;
			}
			if (!NET.test(part.to)) {
				return inlines(part.inside, leads);
			}
			const elsewhere = leadsElsewhere(wordsOf(part.inside), part.to);
			const link = (
				<a
					href={part.to}
					data-tip={honest(part.to)}
					target="_blank"
					rel="noreferrer"
					onClick={(event) => {
						if (leads.open) {
							event.preventDefault();
							leads.open(part.to);
						}
					}}
				>
					{inlines(part.inside, {})}
				</a>
			);
			return elsewhere ? <>{link} <bdi className="quiet">({honest(elsewhere)})</bdi></> : link;
		}
	}
}

function decode(address: string): string {
	try {
		return /^file:\/\//i.test(address) ? pathOf(address) : decodeURIComponent(address);
	} catch {
		return address;
	}
}

const Blocks = ({ blocks, leads }: { blocks: Block[]; leads: Leads }) => (
	<>
		{blocks.map((block, key) => (
			<Shown key={key} block={block} leads={leads} />
		))}
	</>
);

const Shown = memo(function Shown({ block, leads }: { block: Block; leads: Leads }): Child {
	switch (block.type) {
		case "paragraph":
			return <p dir={block.dir}>{inlines(block.inside, leads)}</p>;
		case "heading": {
			const Heading = `h${Math.min(4, block.level)}` as "h1";
			return <Heading dir={block.dir}>{inlines(block.inside, leads)}</Heading>;
		}
		case "code":
			return <Code text={block.text} language={block.language} />;
		case "rule":
			return <hr />;
		case "quote":
			return (
				<blockquote dir={block.dir}>
					<Blocks blocks={block.blocks} leads={leads} />
				</blockquote>
			);
		case "list": {
			const List = block.start === undefined ? "ul" : "ol";
			return (
				<List dir={block.dir} start={block.start}>
					{block.items.map(({ ticked, blocks }, key) => (
						<li key={key} className={ticked === undefined ? undefined : "ticked"}>
							{ticked !== undefined && <input type="checkbox" className="tick" checked={ticked} disabled aria-label={ticked ? "Done" : "To do"} />}
							<Blocks blocks={blocks} leads={leads} />
						</li>
					))}
				</List>
			);
		}
		case "table": {
			const cells = (row: Inline[][], Cell: "th" | "td") =>
				row.map((cell, key) => (
					<Cell key={key} style={{ textAlign: block.align[key] }}>
						{inlines(cell, leads)}
					</Cell>
				));
			return (
				<div className="table" dir={block.dir}>
					<table>
						<thead>
							<tr>{cells(block.head, "th")}</tr>
						</thead>
						<tbody>
							{block.rows.map((row, key) => (
								<tr key={key}>{cells(row, "td")}</tr>
							))}
						</tbody>
					</table>
				</div>
			);
		}
	}
});

const NOWHERE: Leads = {};

/** A message as elements. `streaming`: it is still coming in. `typed`: by the user, so each line stays one. */
export const Text = memo(function Text(p: { text: string; streaming?: boolean; typed?: boolean; leads?: Leads }) {
	const reader = useRef<Reader | null>(null);
	reader.current ??= new Reader();
	return (
		<div className="text">
			<Blocks blocks={reader.current.read(p.typed ? lineByLine(p.text) : p.text, p.streaming ?? false)} leads={p.leads ?? NOWHERE} />
		</div>
	);
});

/** Whether something was copied just now. */
function useDone(): [boolean, () => void] {
	const [done, setDone] = useState(false);
	useEffect(() => {
		const timer = done && setTimeout(() => setDone(false), 1500);
		return () => void (timer && clearTimeout(timer));
	}, [done]);
	return [done, () => setDone(true)];
}

/** What copies a whole message: its button with the menu beside it, and the entries for the right mouse button. */
/** `more`: a button beside it. */
export function useCopying(text: string, own = false, more?: Child): { entries: () => MenuItems; buttons: Child } {
	const [done, setDone] = useDone();
	const copy = (way: Way) => void run(copyAs(way, text, own).then(setDone));
	const entries = () => WAYS.map(([way, label]) => ({ label, onPick: () => copy(way) }));
	return {
		entries,
		buttons: (
			<div className="copying">
				{more}
				<IconButton icon={done ? <Check size={14} /> : <Copy size={14} />} label={done ? "Copied" : WAYS[0][1]} onPress={() => copy("formatted")} />
				<MenuButton icon={<ChevronDown size={12} />} label="Other ways to copy" items={entries} />
			</div>
		),
	};
}

/** Copies, and says so for a moment. */
export function CopyButton({ text }: { text: string }) {
	const [done, setDone] = useDone();
	return (
		<IconButton
			icon={done ? <Check size={16} /> : <Copy size={16} />}
			label={done ? "Copied" : "Copy"}
			onPress={() => navigator.clipboard.writeText(text).then(setDone)}
		/>
	);
}

const colored = (pieces: Piece[]): Child =>
	pieces.map(([kind, text], key) => (kind ? <span key={key} className={`t-${kind}`}>{text}</span> : text));

const CodeLine = memo(({ pieces }: { pieces: Piece[] }) => <div>{colored(pieces)}</div>);

/** A piece of code in its colours. When it grows, only the lines that are new are read and drawn. `whole`: long lines are wrapped from the start. */
export function Code({ text, language, whole = false }: { text: string; language: string; whole?: boolean }) {
	const colors = useRef<Colored | null>(null);
	colors.current ??= new Colored();
	const box = useRef<HTMLPreElement | null>(null);
	const [wraps, setWraps] = useState(whole);
	const [long, setLong] = useState(false);
	useLayoutEffect(() => {
		if (box.current && !wraps) setLong(box.current.scrollWidth > box.current.clientWidth);
	}, [text, wraps]);
	return (
		<div className="code" dir="ltr">
			<pre ref={box} className={wraps ? "wraps" : undefined}>
				{colors.current.read(text, language).map((pieces, key) => (
					<CodeLine key={key} pieces={pieces} />
				))}
			</pre>
			<div className="acts">
				{!whole && (long || wraps) && <IconButton icon={<CornerDownLeft size={16} />} label="Wrap long lines" pressed={wraps} onPress={() => setWraps(!wraps)} />}
				<CopyButton text={text} />
			</div>
		</div>
	);
}

/** Longer changes begin with this many lines. */
const ENOUGH = 300;
const SIGNS = { same: "  ", added: " +", removed: " −" };

/** The old lines and the new ones are each a text of their own: a remark may begin in one and not in the other. */
function colorsOf(all: (Line | Hidden)[], path: string): Map<Line, Piece[]> {
	const lines = all.flatMap((each) => (each.kind === "hidden" ? each.lines : [each]));
	const colors = new Map<Line, Piece[]>();
	for (const gone of ["added", "removed"]) {
		const own = lines.filter(({ kind }) => kind !== gone);
		const pieces = new Colored().read(honest(own.map(({ text }) => text).join("\n")), languageOf(path));
		own.forEach((line, index) => colors.set(line, pieces[index]));
	}
	return colors;
}

/** What changed, in one column: what went is red with a minus, what came is green with a plus. */
export const Change = memo(function Change({ path, lines, whole = false }: { path: string; lines: (Line | Hidden)[]; whole?: boolean }) {
	const [opened, setOpened] = useState<Hidden[]>([]);
	const [all, setAll] = useState(false);
	const colors = useMemo(() => colorsOf(lines, path), [lines, path]);
	const flat = lines.flatMap((each) => (each.kind === "hidden" && opened.includes(each) ? each.lines : [each]));
	const shown = all || whole ? flat : flat.slice(0, ENOUGH);
	return (
		<div className="change" dir="ltr">
			<div>
				{shown.map((each, index) =>
					each.kind !== "hidden" ? (
						<div className={`line ${each.kind}`} key={index}>
							<span>
								{each.kind === "removed" ? each.old : each.now}
								{SIGNS[each.kind]}
							</span>
							<span>{colored(colors.get(each) ?? [])}</span>
						</div>
					) : each.lines.length ? (
						<button type="button" className="unfold" key={index} onClick={() => setOpened([...opened, each])}>
							{each.lines.length} lines that are the same
						</button>
					) : (
						<div className="unfold" key={index}>{honest(each.words ?? "…")}</div>
					),
				)}
				{flat.length > shown.length && (
					<button type="button" className="unfold" onClick={() => setAll(true)}>
						{flat.length - shown.length} more lines
					</button>
				)}
			</div>
		</div>
	);
});
