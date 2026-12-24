/** Words in the message box that aren't spelled right: a wavy line under them, and what is meant by a right click. Where the browser does it by itself, nothing. */

import { Field, type FieldProps } from "../parts/field";
import { Menu } from "../parts/menu";
import type { Place } from "../parts/float";
import { arbor, run, Store, useAsked } from "../program";
import { type Child, type Happening, useEffect, useMemo, useRef, useState } from "../view";

export const SPELLING = "look.spelling";
interface Word { word: string; from: number; to: number }

/** Longer than anybody types: a text that was pasted isn't looked through. */
const LONGEST = 20_000;
const REST = 250;
/** Whether each word that was asked about is right, for all boxes of this page. */
const known = new Map<string, boolean>();
const changed = new Store(0);
/** Nobody here can say. */
let none = false;

/** Code, and files and skills with a space in their name. */
const APART = /```[\s\S]*?(?:```|$)|`[^`\n]*`|[@/]"[^"\n]*"/g;
/** Files, skills, addresses, paths, options and names in code, as far as the next space. */
const NAMES = /[@/\\_=<>{}#\p{N}]|\p{L}[.:]\p{L}|^-+\p{L}/u;
const WORDS = /\p{L}[\p{L}\p{M}]*(?:['’]\p{L}[\p{L}\p{M}]*)*/gu;

/** What can be spelled wrong in a text. */
export function wordsOf(text: string): Word[] {
	const found: Word[] = [];
	for (const { 0: part, index } of text.replace(APART, (code) => " ".repeat(code.length)).matchAll(/\S+/g)) {
		if (NAMES.test(part)) continue;
		for (const { 0: word, index: at } of part.matchAll(WORDS)) {
			if (word.length > 1 && word.length <= 64 && !/.\p{Lu}/u.test(word)) found.push({ word, from: index + at, to: index + at + word.length });
		}
	}
	return found;
}

/** Puts words in as if they were typed, so that Ctrl+Z takes them back. */
function put(box: HTMLTextAreaElement, words: string): void {
	box.focus();
	document.execCommand("insertText", false, words);
}

/** A `Field` of several lines whose spelling is checked. */
export function Written(p: FieldProps & { lines: number }) {
	const own = useRef<HTMLTextAreaElement | HTMLInputElement | null>(null);
	const field = (p.hold ?? own) as { current: HTMLTextAreaElement | null };
	const [on] = useAsked(() => arbor.backend.settings().then(({ values }) => values[SPELLING] !== false, () => false), [], "settings");
	const checks = on === true && !none && p.value.length <= LONGEST;
	const seen = changed.use();
	/** Where the last letter was typed, until the caret goes elsewhere: the word there isn't finished. */
	const [typed, setTyped] = useState(-1);
	const words = useMemo(() => (checks ? wordsOf(p.value) : []).filter(({ from, to }) => typed < from || typed > to), [checks, p.value, typed]);
	const wrong = useMemo(() => words.filter(({ word }) => known.get(word) === false), [words, seen]);
	const asked = [...new Set(words.filter(({ word }) => !known.has(word)).map(({ word }) => word))].join("\n");
	useEffect(() => {
		if (!asked) return;
		const timer = setTimeout(async () => {
			const all = asked.split("\n");
			// What failed is asked again with the next change.
			const found = await arbor.shell.misspelled(all).catch(() => undefined);
			if (found === undefined) return;
			none = found === null;
			for (const word of all) known.set(word, !found?.includes(word));
			changed.set(changed.value + 1);
		}, REST);
		return () => clearTimeout(timer);
	}, [asked]);
	useEffect(() => {
		const box = field.current;
		if (!box || typed < 0) return;
		const leaves = () => setTyped(-1);
		const moves = () => box.selectionStart !== typed && leaves();
		box.addEventListener("blur", leaves);
		document.addEventListener("selectionchange", moves);
		return () => {
			box.removeEventListener("blur", leaves);
			document.removeEventListener("selectionchange", moves);
		};
	}, [typed]);
	const onChange = (text: string) => {
		const { selectionStart: from, selectionEnd: to } = field.current!;
		// What Ctrl+Z brings back is marked, and nobody is typing it.
		setTyped(from === to ? from : -1);
		p.onChange(text);
	};

	const [menu, setMenu] = useState<{ at: Place; word: string; meant: string[] } | null>(null);
	const open = (event: Happening<MouseEvent>) => {
		const box = field.current!;
		// The press has put the caret there. On anything else the window's own menu comes.
		const one = wrong.find(({ from, to }) => from <= box.selectionStart && box.selectionEnd <= to);
		if (!one) return;
		event.preventDefault();
		event.stopPropagation();
		const at = event.clientX || event.clientY ? { x: event.clientX, y: event.clientY } : box;
		box.setSelectionRange(one.from, one.to);
		void arbor.shell.meant(one.word).catch(() => []).then((meant) => setMenu({ at, word: one.word, meant }));
	};
	const isRight = (word: string, lasts: boolean) => void run(arbor.shell.spellsRight(word, lasts).then(() => {
		known.set(word, true);
		changed.set(changed.value + 1);
	}));
	return (
		<>
			<Field {...p} hold={field} onChange={onChange} onMenu={open} under={checks ? <Wavy text={p.value} words={wrong} /> : null} />
			{menu && (
				<Menu
					at={menu.at} label={`Spelling of ${menu.word}`} onClose={() => setMenu(null)}
					items={[
						...menu.meant.map((label) => ({ label, onPick: () => put(field.current!, label) })),
						!menu.meant.length && { label: "Nothing like it is known", disabled: true, onPick: () => {} },
						"-",
						{ label: "Add to the dictionary", detail: "Of Windows, for every program that asks it", onPick: () => isRight(menu.word, true) },
						{ label: "Ignore", detail: "Until VS Code is closed", onPick: () => isRight(menu.word, false) },
						"-",
						{ label: "Cut", onPick: () => void document.execCommand("cut") },
						{ label: "Copy", onPick: () => void document.execCommand("copy") },
						{ label: "Paste", onPick: () => void run(navigator.clipboard.readText().then((text) => put(field.current!, text))) },
					]}
				/>
			)}
		</>
	);
}

/** The same text once more under the field's own, unseen but for the lines. The last sign keeps the height of an empty last line. */
function Wavy({ text, words }: { text: string; words: Word[] }): Child {
	if (!words.length) return null;
	return (
		<>
			{words.map(({ from, to }, index) => [text.slice(words[index - 1]?.to ?? 0, from), <u key={index}>{text.slice(from, to)}</u>])}
			{`${text.slice(words.at(-1)!.to)}\u200b`}
		</>
	);
}
