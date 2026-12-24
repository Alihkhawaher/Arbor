/**
 * Files and folders by colour and shape, drawn for 16 pixels. Code is a tile with its letters, a document a sheet with a folded corner,
 * and what is looked at or listened to a wide frame. No two are told apart by their colour alone.
 */

import type { Child } from "../view";

const line = { fill: "none", stroke: "var(--file-on)", strokeWidth: 1.3, strokeLinecap: "round", strokeLinejoin: "round" };
const Line = ({ d, on, width }: { d: string; on?: string; width?: number }) => <path d={d} {...line} {...(on && { stroke: on })} {...(width && { strokeWidth: width })} />;
/** `dark`: what is written on it is dark, as on yellow. */
const tile = (color: string, d: string, dark = false) => <><rect x="1" y="1" width="14" height="14" rx="3" fill={`var(--file-${color})`} /><Line d={d} on={dark ? "var(--file-dark)" : undefined} /></>;
const sheet = (color: string, inside: Child) => <><path d="M3.5 1H10l3.5 3.5V14a1 1 0 0 1-1 1h-9a1 1 0 0 1-1-1V2a1 1 0 0 1 1-1Z" fill={`var(--file-${color})`} /><path d="M10 1v2.5a1 1 0 0 0 1 1h2.5Z" fill="var(--file-on)" opacity="0.55" />{inside}</>;
const frame = (color: string, inside: Child) => <><rect x="1" y="2.5" width="14" height="11" rx="2" fill={`var(--file-${color})`} />{inside}</>;
const ON = "var(--file-on)";

const DRAWN = {
	folder: <><path d="M1 4a1.5 1.5 0 0 1 1.5-1.5h3.2l1.8 2h6A1.5 1.5 0 0 1 15 6v6a1.5 1.5 0 0 1-1.5 1.5h-11A1.5 1.5 0 0 1 1 12Z" fill="var(--file-folder-back)" /><path d="M1 7h14v5a1.5 1.5 0 0 1-1.5 1.5h-11A1.5 1.5 0 0 1 1 12Z" fill="var(--file-folder)" /></>,
	folderOpen: <><path d="M1 4a1.5 1.5 0 0 1 1.5-1.5h3.2l1.8 2h5A1.5 1.5 0 0 1 14 6v7H2.5A1.5 1.5 0 0 1 1 12Z" fill="var(--file-folder-back)" /><path d="M3.6 7.5h11.2a.7.7 0 0 1 .7.9l-1.2 4.2a1.2 1.2 0 0 1-1.2.9H2.2a.7.7 0 0 1-.7-.9l1.3-4.5a.8.8 0 0 1 .8-.6Z" fill="var(--file-folder)" /></>,
	javascript: tile("yellow", "M6.5 5v4.3a1.6 1.6 0 0 1-3.1.5M12.4 6.1C12 5.3 11.3 5 10.6 5c-1 0-1.8.5-1.8 1.4 0 2 3.8 1 3.8 3.1 0 .9-.8 1.5-1.9 1.5-1 0-1.7-.4-2-1.2", true),
	typescript: tile("blue", "M2.9 5h4.2M5 5v6M12.4 6.1C12 5.3 11.3 5 10.6 5c-1 0-1.8.5-1.8 1.4 0 2 3.8 1 3.8 3.1 0 .9-.8 1.5-1.9 1.5-1 0-1.7-.4-2-1.2"),
	python: tile("green", "M3.8 11V5h1.6a1.8 1.8 0 0 1 0 3.6H3.8M8.8 5l2 3.2L12.8 5M10.8 8.2V11"),
	rust: tile("rust", "M3.5 11V5h1.7a1.65 1.65 0 0 1 0 3.3H3.5M5.3 8.3 7 11M12.6 6.1C12.2 5.3 11.5 5 10.8 5 9.8 5 9 5.5 9 6.4c0 2 3.8 1 3.8 3.1 0 .9-.8 1.5-1.9 1.5-1 0-1.7-.4-2-1.2"),
	web: tile("orange", "M5.5 5 2.8 8l2.7 3M10.5 5l2.7 3-2.7 3M9 4.2 7 11.8"),
	style: tile("purple", "M6.6 4 5.4 12M10.6 4 9.4 12M4 6.5h8.5M3.5 9.5H12"),
	data: tile("olive", "M6 4.2c-1.3 0-1.7.5-1.7 1.6 0 1.3-.2 1.9-1.3 2.2 1.1.3 1.3.9 1.3 2.2 0 1.1.4 1.6 1.7 1.6M10 4.2c1.3 0 1.7.5 1.7 1.6 0 1.3.2 1.9 1.3 2.2-1.1.3-1.3.9-1.3 2.2 0 1.1-.4 1.6-1.7 1.6"),
	script: tile("ink", "M4 5l2.8 3L4 11M8.5 11H12"),
	code: tile("teal", "M4 4.5h5M6 7h6M6 9.5h4M4 12h4"),
	markdown: sheet("sky", <Line d="M4.8 12V8l1.7 2 1.7-2v4M10.7 8v3.8M9.5 10.7l1.2 1.2 1.2-1.2" width={1.1} />),
	text: sheet("grey", <Line d="M5 7.5h6M5 10h6M5 12.5h3.5" width={1.1} />),
	document: sheet("blue", <><rect x="4.5" y="7" width="3.2" height="3.2" fill={ON} /><Line d="M9.5 7.6h2M9.5 9.7h2M5 12.5h6.5" width={1.1} /></>),
	table: sheet("green", <path d="M4.5 6.5h7V13h-7ZM5.6 7.6v1.2h1.8V7.6Zm2.9 0v1.2h1.9V7.6ZM5.6 9.9v2h1.8v-2Zm2.9 0v2h1.9v-2Z" fill={ON} fillRule="evenodd" />),
	slides: sheet("orange", <path d="M4.5 13V9.5h1.7V13ZM7.2 13V7h1.7v6ZM9.9 13v-4.5h1.7V13Z" fill={ON} />),
	pdf: sheet("red", <><rect x="1" y="7" width="14" height="6.5" rx="1" fill="var(--file-red)" /><path d="M3 12V8h2.5v2.5H4V12ZM4 9v.6h.6V9ZM6.5 12V8h1.7l.9.9v2.2l-.9.9ZM7.5 9v2h.6V9ZM10.2 12V8h2.8v1h-1.8v.7h1.4v.9h-1.4V12Z" fill={ON} fillRule="evenodd" /></>),
	picture: frame("sky", <><circle cx="11" cy="5.8" r="1.5" fill="var(--file-yellow)" /><path d="M1 11.5 5.5 7l3.2 3.2L10.5 8.5 15 12a2 2 0 0 1-2 1.5H3a2 2 0 0 1-2-2Z" fill="var(--file-green)" /></>),
	drawing: frame("orange", <><Line d="M4.5 10.5C5 5.5 11 10.5 11.5 5.5" /><rect x="3" y="9.2" width="2.6" height="2.6" fill={ON} /><rect x="10.2" y="4.2" width="2.6" height="2.6" fill={ON} /></>),
	sound: frame("pink", <Line d="M4 7v2M6 5.5v5M8 6.5v3M10 4.8v6.4M12 7v2" />),
	video: frame("purple", <path d="M6.3 5.2v5.6a.5.5 0 0 0 .8.4l4.3-2.8a.5.5 0 0 0 0-.8L7.1 4.8a.5.5 0 0 0-.8.4Z" fill={ON} />),
	archive: <><rect x="2" y="1" width="12" height="14" rx="1.5" fill="var(--file-brown)" /><path d="M7 1h1v1.5h1V4H8v1.5h1V7H8v1H7V6.5H6V5h1V3.5H6V2h1Z" fill={ON} /><rect x="6" y="8.5" width="3" height="3.5" rx=".7" fill={ON} /></>,
	database: <><path d="M2 3.5v9C2 13.9 4.7 15 8 15s6-1.1 6-2.5v-9Z" fill="var(--file-teal)" /><ellipse cx="8" cy="3.5" rx="6" ry="2.5" fill="var(--file-teal)" /><Line d="M2.7 4.5C3.5 5.5 5.6 6 8 6s4.5-.5 5.3-1.5M2.7 8.5C3.5 9.5 5.6 10 8 10s4.5-.5 5.3-1.5" width={1.1} /></>,
	program: <><rect x="1" y="2" width="14" height="12" rx="2" fill="var(--file-blue)" /><path d="M2 5.5h12V12a1 1 0 0 1-1 1H3a1 1 0 0 1-1-1Z" fill={ON} /><path d="M4 7.5h4V11H4Z" fill="var(--file-blue)" /></>,
	settings: tile("grey", "M3.5 5.5h9M3.5 10.5h9M6 4v3M10 9v3"),
	file: sheet("grey", null),
};
export type FileKind = keyof typeof DRAWN;

/** By what a name ends with. */
const ENDS: Partial<Record<FileKind, string>> = {
	javascript: "js mjs cjs jsx", typescript: "ts tsx mts cts", python: "py pyw ipynb", rust: "rs", web: "html htm vue svelte astro", style: "css scss sass less",
	data: "json jsonc json5 jsonl yaml yml toml xml", script: "sh bash zsh fish ps1 psm1 bat cmd", code: "c h cc cpp hpp cs go java kt swift rb php lua r dart scala zig pl ex exs hs",
	markdown: "md mdx markdown", text: "txt log rst srt vtt", document: "doc docx odt rtf epub", table: "xls xlsx ods csv tsv", slides: "ppt pptx odp", pdf: "pdf",
	picture: "png jpg jpeg gif webp bmp ico avif heic tif tiff", drawing: "svg ai eps fig drawio psd", sound: "mp3 wav ogg flac m4a aac opus mid", video: "mp4 mkv mov webm avi m4v",
	archive: "zip 7z rar gz tgz tar xz bz2 zst vsix jar", database: "db sqlite sqlite3 sql mdb parquet", program: "exe msi dll so dylib app deb rpm apk wasm bin", settings: "ini cfg conf env properties lock editorconfig",
};
const BY_END = new Map(Object.entries(ENDS).flatMap(([kind, ends]) => ends.split(" ").map((end) => [end, kind as FileKind] as const)));
const BY_NAME = new Map<string, FileKind>([["dockerfile", "script"], ["makefile", "script"], ["license", "text"], ["notice", "text"], ["readme", "text"]]);

export function kindOf(name: string): FileKind {
	const small = name.toLowerCase();
	// ".gitignore", ".env.local": how something is set.
	const dot = small.lastIndexOf(".");
	return BY_NAME.get(small) ?? (dot > 0 ? BY_END.get(small.slice(dot + 1)) : undefined) ?? (small.startsWith(".") ? "settings" : "file");
}

/** Beside the name, which says it to a screen reader. */
export const FileIcon = ({ kind, size = 16 }: { kind: FileKind; size?: number }) => <svg className="file-icon" width={size} height={size} viewBox="0 0 16 16" aria-hidden="true">{DRAWN[kind]}</svg>;
export const FILE_KINDS = Object.keys(DRAWN) as FileKind[];
