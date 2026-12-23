import { type Child, memo, useEffect, useLayoutEffect, useMemo, useRef, useState } from "../view";
import { Check, Copy, CornerDownLeft } from "../../view/icons";
import { IconButton } from "../parts/button";
import { type Block, Reader } from "./blocks";
import { Colored, languageOf, type Piece } from "./colors";
import type { Hidden, Line } from "./compare";
import type { Inline } from "./inline";

/** What the text of a message leads to. Keep one object while it says the same: a new one draws all of the text again. */
export interface Leads {
	/** Opens the file with this name, "src/a.ts:12" too; nothing when there is no such file. */
	file?: (name: string) => (() => void) | undefined;
	/** Opens an address in place of the browser. */
	open?: (address: string) => void;
	/** Where a picture of the text really is; nothing when it is not to be shown. */
	picture?: (from: string) => string | undefined;
}

const FILE = /(?:[A-Za-z]:[\\/]|~?\.{0,2}[\\/])?(?:[\p{L}\p{N}_@.+-]+[\\/])*[\p{L}\p{N}_@.+-]*\.?[\p{L}\p{N}_-]+\.[A-Za-z]\w{0,9}(?::\d+(?:-\d+|:\d+)?)?/gu;
const SAFE = /^(https?:|mailto:)/i;

const File = ({ open, children }: { open: () => void; children?: Child }) => (
	<button type="button" className="file" dir="ltr" onClick={open}>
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
	for (const found of text.matchAll(FILE)) {
		const open = file(found[0]);
		if (open) {
			parts.push(text.slice(from, found.index), <File key={found.index} open={open}>{found[0]}</File>);
			from = found.index + found[0].length;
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
			return open ? <File open={open}>{code}</File> : code;
		}
		case "picture": {
			const from = leads.picture?.(part.from);
			return from ? <img src={from} alt={part.about} loading="lazy" /> : <span className="quiet">{part.about || part.from}</span>;
		}
		case "link": {
			const file = SAFE.test(part.to) ? undefined : leads.file?.(decode(part.to));
			if (file) {
				return <File open={file}>{inlines(part.inside, {})}</File>;
			}
			// Only addresses go anywhere: javascript:, command: and the like are words.
			return SAFE.test(part.to) ? (
				<a
					href={part.to}
					data-tip={part.to}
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
			) : (
				inlines(part.inside, leads)
			);
		}
	}
}

function decode(address: string): string {
	try {
		return decodeURIComponent(address.replace(/^file:\/+/, ""));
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

/** A message as elements. `streaming`: it is still coming in. */
export const Text = memo(function Text(p: { text: string; streaming?: boolean; leads?: Leads }) {
	const reader = useRef<Reader | null>(null);
	reader.current ??= new Reader();
	return (
		<div className="text">
			<Blocks blocks={reader.current.read(p.text, p.streaming ?? false)} leads={p.leads ?? NOWHERE} />
		</div>
	);
});

/** Copies, and says so for a moment. */
export function CopyButton({ text }: { text: string }) {
	const [done, setDone] = useState(false);
	useEffect(() => {
		const timer = done && setTimeout(() => setDone(false), 1500);
		return () => void (timer && clearTimeout(timer));
	}, [done]);
	return (
		<IconButton
			icon={done ? <Check size={16} /> : <Copy size={16} />}
			label={done ? "Copied" : "Copy"}
			onPress={() => navigator.clipboard.writeText(text).then(() => setDone(true))}
		/>
	);
}

const colored = (pieces: Piece[]): Child =>
	pieces.map(([kind, text], key) => (kind ? <span key={key} className={`t-${kind}`}>{text}</span> : text));

const CodeLine = memo(({ pieces }: { pieces: Piece[] }) => <div>{colored(pieces)}</div>);

/** A piece of code in its colours. When it grows, only the lines that are new are read and drawn. */
export function Code({ text, language }: { text: string; language: string }) {
	const colors = useRef<Colored | null>(null);
	colors.current ??= new Colored();
	const box = useRef<HTMLPreElement | null>(null);
	const [wraps, setWraps] = useState(false);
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
				{(long || wraps) && <IconButton icon={<CornerDownLeft size={16} />} label="Wrap long lines" pressed={wraps} onPress={() => setWraps(!wraps)} />}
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
		const pieces = new Colored().read(own.map(({ text }) => text).join("\n"), languageOf(path));
		own.forEach((line, index) => colors.set(line, pieces[index]));
	}
	return colors;
}

/** What changed, in one column: what went is red with a minus, what came is green with a plus. */
export const Change = memo(function Change({ path, lines }: { path: string; lines: (Line | Hidden)[] }) {
	const [opened, setOpened] = useState<Hidden[]>([]);
	const [all, setAll] = useState(false);
	const colors = useMemo(() => colorsOf(lines, path), [lines, path]);
	const flat = lines.flatMap((each) => (each.kind === "hidden" && opened.includes(each) ? each.lines : [each]));
	const shown = all ? flat : flat.slice(0, ENOUGH);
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
							<span>{colored(colors.get(each) ?? [["", each.text]])}</span>
						</div>
					) : each.lines.length ? (
						<button type="button" className="unfold" key={index} onClick={() => setOpened([...opened, each])}>
							{each.lines.length} lines that are the same
						</button>
					) : (
						<div className="unfold" key={index}>…</div>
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
