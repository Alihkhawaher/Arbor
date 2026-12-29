/** What `find` would find, looked up here: also what a test is right for that can't be told, so it may be more, and is never less. */

import { type Dirent, readdirSync } from "node:fs";
import { basename, join, relative } from "node:path";
import { entryAt, isFar, isFolder, leadsFar, onWindows, slashes } from "./files";
import { globPattern } from "./ignore";
import { isRemade } from "./kept";
import type { Piece } from "./line";

/** Null: nobody can say it here. */
type Is = boolean | null;
interface Found { path: string; name: string; from: string; isFolder: boolean; isLink: boolean }
type Test = (one: Found) => Is;

const MOST = 20_000;
/** All in these folders that fits, but for what is made again. Null: too much to look through, or on another computer. */
export function below(folders: string[], fits: (one: Found) => boolean, deepest = Infinity): string[] | null {
	const found: string[] = [];
	const left = folders.map((path) => ({ path, from: path, depth: 1 }));
	let count = 0;
	for (let at = left.pop(); at; at = left.pop()) {
		if (isFar(at.path) || leadsFar(at.path)) return null;
		let entries: Dirent[] = [];
		try {
			entries = readdirSync(at.path, { withFileTypes: true });
		} catch {} // It isn't there, or can't be read: a command finds nothing in it either.
		for (const entry of entries) {
			if (++count > MOST) return null;
			const path = join(at.path, entry.name);
			const isFolder = entry.isDirectory();
			if (isFolder && isRemade(path)) continue;
			if (fits({ path, name: entry.name, from: at.from, isFolder, isLink: entry.isSymbolicLink() })) found.push(path);
			if (isFolder && at.depth < deepest && !(entry.name === "objects" && basename(at.path) === ".git")) left.push({ path, from: at.from, depth: at.depth + 1 });
		}
	}
	return found;
}

/** Whether a name fits one of these patterns, as shells and `find` have them. */
export function fitsOne(patterns: string[], isCaseless = onWindows): (name: string) => boolean {
	const all = patterns.map((pattern) => {
		try {
			return new RegExp(`^${globPattern(pattern).replaceAll("[^/]", "[^]")}$`, isCaseless ? "i" : "");
		} catch {
			return /^/;
		}
	});
	return (name) => all.some((one) => one.test(name));
}

const DAY = 86_400_000;
const ACTION = /^-(?:delete|exec(?:dir)?|ok(?:dir)?|print0?|ls|quit)$/;
const ALONE = /^-(?:daystart|depth|d|follow|mount|noleaf|nogroup|nouser|xdev|readable|writable|executable|true|false|warn|nowarn|prune)$/;

function testOf(words: Piece[]): Test {
	let at = 0;
	const text = () => words[at]?.text ?? "";
	const not = (test: Test): Test => (one) => {
		const is = test(one);
		return is === null ? null : !is;
	};
	const any = (): Test => {
		const all = [every()];
		while (/^(?:-or?|,)$/.test(text())) {
			at++;
			all.push(every());
		}
		return (one) => {
			const is = all.map((test) => test(one));
			return is.includes(true) || (is.includes(null) ? null : false);
		};
	};
	const every = (): Test => {
		const all: Test[] = [];
		let isDone = false; // What stands behind `-delete` keeps nothing from it.
		while (at < words.length && !/^(?:-or?|,|\))$/.test(text())) {
			const isAction = ACTION.test(text());
			const test = single();
			if (!isDone && !isAction) all.push(test);
			isDone ||= isAction;
		}
		return (one) => {
			const is = all.map((test) => test(one));
			return is.includes(false) ? false : is.includes(null) ? null : true;
		};
	};
	const single = (): Test => {
		const word = words[at++].text;
		if (/^-a(?:nd)?$/.test(word)) return () => true;
		if (/^(?:!|-not)$/.test(word)) return at < words.length ? not(single()) : () => null;
		if (word === "(") {
			const test = any();
			at++;
			return test;
		}
		if (/^-(?:exec|ok)/.test(word)) while (at < words.length && !/^[;+]$/.test(words[at++].text));
		if (ACTION.test(word)) return () => true;
		if (word === "-empty") return ({ path, isFolder }) => (isFolder ? !readdirSync(path).length : entryAt(path)?.size === 0);
		if (ALONE.test(word)) return () => null;
		const value = words[at++];
		if (/^-m(?:ax|in)depth$/.test(word)) return () => true;
		if (!value || value.open) return () => null;
		if (/^-i?name$/.test(word)) {
			const fits = fitsOne([value.text], onWindows || word === "-iname");
			return ({ name }) => fits(name);
		}
		if (/^-(?:i?path|i?wholename)$/.test(word)) {
			// `find .` writes `./a`, `find src` writes `src/a`: of both only what follows is known.
			const fits = fitsOne([value.text], onWindows || word.startsWith("-i"));
			return ({ path, from }) => fits(`./${slashes(relative(from, path))}`) || (value.text.startsWith("*") && !fits(slashes(path)) ? false : null);
		}
		if (word === "-type") return ({ isFolder, isLink }) => value.text.split(",").includes(isFolder ? "d" : isLink ? "l" : "f");
		const [, sign, number] = /^([-+]?)(\d+)$/.exec(value.text) ?? [];
		if (number && /^-m(?:time|min)$/.test(word)) return ({ path }) => {
			const age = (Date.now() - (entryAt(path)?.mtimeMs ?? 0)) / (word === "-mtime" ? DAY : 60_000) - Number(number);
			return Math.abs(age) < 2 ? null : sign === "+" ? age > 0 : sign === "-" && age < 0;
		};
		return () => null;
	};
	const test = any();
	return at < words.length ? () => null : test;
}

/** `words`: what follows the folders. What stands in a folder that is found is as good as found itself. */
export function foundBy(folders: string[], words: Piece[]): string[] | null {
	const test = testOf(words);
	const depth = words.findIndex(({ text }) => text === "-maxdepth");
	const deepest = depth < 0 ? Infinity : Number(words[depth + 1]?.text);
	const least = words.some(({ text }, at) => text === "-mindepth" && Number(words[at + 1]?.text) > 0);
	const own = least ? [] : folders.filter((path) => !isFar(path) && entryAt(path) && test({ path, name: basename(path), from: path, isFolder: isFolder(path), isLink: false }) !== false);
	const more = Number.isNaN(deepest) || deepest > 0 ? below(folders, (one) => test(one) !== false, deepest || Infinity) : [];
	return more && [...own, ...more];
}
