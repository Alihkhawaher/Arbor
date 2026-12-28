/**
 * Takes what is private out of commits by writing them anew: a stand-in where a value stood, and without a file that has no business there. The
 * old commits stay in this repository under a name of Arbor's own, which only a push of everything (`--mirror`) takes along.
 */

import { once } from "node:events";
import { copyFileSync, existsSync, mkdirSync, readFileSync, rmSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { writeWhole } from "../files";
import { ask, startGit } from "../git";
import { nameOf, need, type Row } from "./commits";

export const STAND_IN = "REMOVED";
/** Where the new commits are until all of them are there, and where the old ones stay. */
const NEW = "refs/arbor/taken-out/";
const BEFORE = "refs/arbor/before-taking-out/";
/** `git fast-import` puts a tag with a message under `refs/tags/`, whatever it is told. */
const NEW_TAG = "arbor-taken-out/";

/** What was done. `files`: changed in the folder. `moved`: branches and tags, `refs/heads/main`, with the commit before and now. */
export interface Taken { files: number; moved: { name: string; old: string; now: string }[] }

const isWord = (byte: number | undefined) => byte !== undefined && (byte > 127 || /\w/.test(String.fromCharCode(byte)));

/** What to take out, of any file. */
class Out {
	private readonly values: { bytes: Buffer; instead: Buffer; whole: boolean }[];
	readonly files: Set<string>;

	constructor(rows: Row[]) {
		const raws = new Map(rows.filter(({ line }) => line > 0).map(({ raw, personal }) => [raw, personal || raw.length < 8 || /^\p{L}+$/u.test(raw)]));
		// The longest first: another may be a part of it. Also as Windows writes it, with two bytes for each sign.
		this.values = [...raws].sort(([a], [b]) => b.length - a.length).flatMap(([raw, whole]) => (["utf8", "utf16le"] as const).map((as) => (
			{ bytes: Buffer.from(raw, as), instead: Buffer.from(STAND_IN, as), whole: whole && as === "utf8" })));
		this.files = new Set(rows.flatMap(({ line, file }) => (line === 0 && file ? [file] : [])));
	}

	/** Null: there is nothing of it in this. */
	of(text: Buffer): Buffer | null {
		let now = text;
		for (const { bytes, instead, whole } of this.values) {
			const parts: Buffer[] = [];
			let from = 0;
			for (let at = now.indexOf(bytes); at >= 0; at = now.indexOf(bytes, at + 1)) {
				if (at < from || (whole && (isWord(now[at - 1]) || isWord(now[at + bytes.length])))) continue;
				parts.push(now.subarray(from, at), instead);
				from = at + bytes.length;
			}
			if (from) now = Buffer.concat([...parts, now.subarray(from)]);
		}
		return now === text ? null : now;
	}
}

const lineOf = async (top: string, ...args: string[]) => (await need(top, args)).toString().trim();
const refAt = async (top: string, name: string) => (await ask(top, "rev-parse", "--verify", "--quiet", name))?.trim() || null;

/** The branches and tags that the words name. */
async function refsOf(top: string, words: string[]): Promise<string[]> {
	const places: Record<string, string> = { "--branches": "refs/heads", "--tags": "refs/tags", "--remotes": "refs/remotes" };
	const all = await Promise.all(words.map(async (word) => (places[word]
		? (await lineOf(top, "for-each-ref", "--format=%(refname) %(symref)", places[word])).split("\n").map((line) => line.trim()).filter((line) => !line.includes(" "))
		: [await lineOf(top, "rev-parse", "--symbolic-full-name", word)])));
	return [...new Set(all.flat().filter((name) => name.startsWith("refs/")))].sort();
}

/**
 * `words`: as `git rev-list` takes them, the commits that were looked at. The folder's files, and what is staged, lose the same; `keep` gets each
 * file before it is changed.
 */
export async function takeOut(top: string, words: string[], rows: Row[], keep: (file: string) => void, signal: AbortSignal): Promise<Taken> {
	const [committed, open] = [rows.filter(({ commit }) => commit), rows.filter(({ commit, file }) => !commit && file)];
	const git = (await ask(top, "rev-parse", "--absolute-git-dir"))?.trim() ?? "";
	if (["MERGE_HEAD", "CHERRY_PICK_HEAD", "REVERT_HEAD", "rebase-merge", "rebase-apply"].some((name) => existsSync(join(git, name)))) {
		throw new Error("Git is in the middle of a merge or a rebase: finish or abort it first.");
	}
	const moved: Taken["moved"] = [];
	const files = new Set<string>();
	const touch = (file: string) => void (files.has(file) || (files.add(file), keep(file)));
	if (committed.length) {
		const out = new Out(committed);
		const end = words.includes("--not") ? words.indexOf("--not") : words.length;
		const refs = await refsOf(top, words.slice(0, end));
		if (!refs.length) throw new Error("The folder is on no branch: make one first.");
		const before = await Promise.all(refs.map((name) => lineOf(top, "rev-parse", "--verify", name)));
		try {
			const changed = await writeAnew(top, [...refs, ...words.slice(end)], out, signal);
			let moves = "";
			const stamp = Date.now();
			for (const [at, name] of refs.entries()) {
				const old = before[at];
				// The commits of a tag stand under its name as well: one with a message of its own comes first.
				const tag = name.startsWith("refs/tags/") ? await refAt(top, `refs/tags/${NEW_TAG}${name.slice(10)}`) : null;
				const now = tag ? await underItsName(top, tag) : await refAt(top, NEW + name);
				if (!now || now === old || (tag && await isSame(top, old, now, out))) continue;
				moves += `create ${BEFORE}${stamp}/${name} ${old}\n`;
				if (!name.startsWith("refs/remotes/")) moves += `update ${name} ${now} ${old}\n`; // Those move with the push.
				moved.push({ name, old, now });
			}
			signal.throwIfAborted();
			// From here to the end, also after a stop: branch, index and files belong together.
			if (moved.length) {
				await need(top, ["update-ref", "--stdin"], { input: moves });
				await inFolder(top, changed, out, touch);
			}
		} finally {
			const left = await ask(top, "for-each-ref", "--format=delete %(refname)", NEW.slice(0, -1), `refs/tags/${NEW_TAG.slice(0, -1)}`);
			if (left?.trim()) await need(top, ["update-ref", "--stdin"], { input: left }).catch(() => {});
		}
	}
	await inOpen(top, open, touch);
	return { files: files.size, moved };
}

/** Whether nothing of a tag changed but its signature, which `fast-export` leaves out. */
const isSame = async (top: string, old: string, now: string, out: Out) =>
	(await refAt(top, `${old}^{}`)) === (await refAt(top, `${now}^{}`)) && !out.of(await need(top, ["cat-file", "tag", old]));

/** The same tag, which says its own name within as well: `git describe` reads it there. */
async function underItsName(top: string, tag: string): Promise<string> {
	const text = await need(top, ["cat-file", "tag", tag]);
	const [line, at] = [`\ntag ${NEW_TAG}`, text.indexOf(`\ntag ${NEW_TAG}`)];
	if (at < 0) return tag;
	const input = Buffer.concat([text.subarray(0, at), Buffer.from("\ntag "), text.subarray(at + line.length)]);
	return (await need(top, ["hash-object", "-t", "tag", "-w", "--stdin"], { input })).toString().trim();
}

/** A stream by lines, and by so many bytes. */
class Pieces {
	private left: Buffer = Buffer.alloc(0);
	private readonly from: AsyncIterator<Buffer>;

	constructor(from: AsyncIterable<Buffer>) {
		this.from = from[Symbol.asyncIterator]();
	}

	/** With its end. Null: there is no more. */
	async line(): Promise<Buffer | null> {
		for (;;) {
			const at = this.left.indexOf(10);
			if (at >= 0) return this.cut(at + 1);
			const { done, value } = await this.from.next();
			if (done) return this.left.length ? this.cut(this.left.length) : null;
			this.left = Buffer.concat([this.left, value]);
		}
	}

	async take(length: number): Promise<Buffer> {
		const parts = [this.left];
		for (let has = this.left.length; has < length; has += parts.at(-1)!.length) {
			const { done, value } = await this.from.next();
			if (done) throw new Error("git ended too early");
			parts.push(value);
		}
		this.left = Buffer.concat(parts);
		return this.cut(length);
	}

	private cut(length: number): Buffer {
		const cut = this.left.subarray(0, length);
		this.left = this.left.subarray(length);
		return cut;
	}
}

/** `git fast-export`, changed on its way into `git fast-import`: one pass, however long the history is. Gives the files that changed, the new id by the old. */
async function writeAnew(top: string, words: string[], out: Out, signal: AbortSignal): Promise<Map<string, string>> {
	const marks = resolve(top, await lineOf(top, "rev-parse", "--git-path", `arbor-marks-${process.pid}-${Date.now()}`));
	const ended = new AbortController();
	const either = AbortSignal.any([signal, ended.signal]);
	const from = startGit(top, ["-c", "core.quotePath=false", "fast-export", "--show-original-ids", "--reference-excluded-parents", "--signed-tags=strip", "--tag-of-filtered-object=rewrite",
		"--reencode=no", "--no-renames", ...words], signal);
	const to = startGit(top, ["fast-import", "--quiet", "--force", "--done", `--export-marks=${marks}`], signal);
	const closed = [from, to].map((child) => new Promise<number | null>((resolve) => child.on("close", resolve).on("error", () => resolve(null))));
	void closed[1].then(() => ended.abort());
	to.stdin.on("error", () => {});
	const write = async (bytes: Buffer | string) => void (to.stdin.write(bytes) || (await once(to.stdin, "drain", { signal: either })));
	const changed: [mark: string, id: string][] = [];
	try {
		const pieces = new Pieces(from.stdout);
		let [isFile, mark, id] = [false, "", ""];
		for (let line = await pieces.line(); line; line = await pieces.line()) {
			const text = line.toString().trimEnd();
			const [, word = "", rest = ""] = /^(\S+) ?(.*)$/s.exec(text) ?? [];
			if (word === "data") {
				const data = await pieces.take(Number(rest));
				const now = out.of(data);
				if (now && isFile) changed.push([mark, id]);
				await write(`data ${(now ?? data).length}\n`);
				await write(now ?? data);
				continue;
			}
			if (["blob", "commit", "reset", "tag"].includes(word)) isFile = word === "blob";
			if (word === "mark") mark = rest;
			if (word === "original-oid") id = rest;
			// `M 100644 :12 a/b.txt`, `D a/b.txt`
			const path = word === "M" ? rest.split(" ").slice(2).join(" ") : word === "D" ? rest : null;
			if (word === "original-oid" || (path !== null && out.files.has(nameOf(path)))) continue;
			await write(word === "commit" || word === "reset" ? `${word} ${NEW}${rest}\n` : word === "tag" ? `tag ${NEW_TAG}${rest}\n` : line);
		}
		if ((await closed[0]) !== 0) throw new Error("git can't give the commits");
		to.stdin.end("done\n");
		if ((await closed[1]) !== 0) throw new Error("git doesn't take the new commits");
		const written = new Map(readFileSync(marks, "utf8").split("\n").map((line) => line.split(" ") as [string, string]));
		return new Map(changed.flatMap(([mark, id]) => (written.has(mark) ? [[id, written.get(mark)!]] : [])));
	} catch (error) {
		signal.throwIfAborted();
		throw new Error(`The commits couldn't be written anew, and nothing was changed: ${(error as Error).message}`);
	} finally {
		for (const child of [from, to]) child.kill();
		rmSync(marks, { force: true });
	}
}

const intoIndex = async (top: string, rows: string[]) => void (rows.length && (await need(top, ["update-index", "-z", "--index-info"], { input: rows.map((row) => `${row}\0`).join("") })));

/** One file as it lies there. */
function change(top: string, name: string, out: Out, touch: (file: string) => void): void {
	const path = join(top, name);
	const now = existsSync(path) ? out.of(readFileSync(path)) : null;
	if (!now) return;
	touch(name);
	writeWhole(path, now);
}

/** What is staged, and the files as they lie there: else the next commit brings it all back. */
async function inFolder(top: string, changed: Map<string, string>, out: Out, touch: (file: string) => void): Promise<void> {
	const [index, left]: string[][] = [[], []];
	for (const entry of (await need(top, ["ls-files", "-s", "-z"])).toString().split("\0")) {
		const [, mode, id, name] = /^(\d+) (\w+) 0\t(.*)$/s.exec(entry) ?? [];
		if (!name) continue;
		if (out.files.has(name)) {
			index.push(`0 ${"0".repeat(id.length)}\t${name}`);
			left.push(name);
		} else if (changed.has(id)) {
			index.push(`${mode} ${changed.get(id)}\t${name}`);
			change(top, name, out, touch);
		}
	}
	await intoIndex(top, index);
	await leaveOut(top, left);
}

/** What is in no commit yet. */
async function inOpen(top: string, rows: Row[], touch: (file: string) => void): Promise<void> {
	const left: string[] = [];
	for (const [name, all] of Map.groupBy(rows, ({ file }) => file as string)) {
		if (all.some(({ line }) => line === 0)) {
			await need(top, ["rm", "--cached", "--force", "--quiet", "--ignore-unmatch", "--", name]);
			left.push(name);
			continue;
		}
		const out = new Out(all);
		const [, mode, id] = /^(\d+) (\w+) 0\t/.exec((await need(top, ["ls-files", "-s", "-z", "--", name])).toString()) ?? [];
		const now = id ? out.of(await need(top, ["cat-file", "blob", id])) : null;
		if (now) await intoIndex(top, [`${mode} ${(await need(top, ["hash-object", "-w", "--stdin"], { input: now })).toString().trim()}\t${name}`]);
		change(top, name, out, touch);
	}
	await leaveOut(top, left);
}

/** These files stay in the folder, and no `git add` takes them again: by the repository's own list, no file of the project. */
async function leaveOut(top: string, names: string[]): Promise<void> {
	if (!names.length) return;
	const list = resolve(top, await lineOf(top, "rev-parse", "--git-path", "info/exclude"));
	const there = existsSync(list) ? readFileSync(list, "utf8") : "";
	mkdirSync(dirname(list), { recursive: true });
	writeWhole(list, `${there}${!there || there.endsWith("\n") ? "" : "\n"}${names.map((name) => `/${name.replace(/[\\*?[]|[ ]$/g, "\\$&")}\n`).join("")}`);
}

/** Gives the remotes the new commits in place of the old, where they still have those that were looked at. Only once the user agreed to it. */
export async function send(top: string, { moved }: Taken, signal: AbortSignal): Promise<void> {
	const remotes = (await lineOf(top, "remote")).split("\n").filter(Boolean);
	for (const remote of remotes) {
		const start = `refs/remotes/${remote}/`;
		const branches = moved.filter(({ name }) => name.startsWith(start)).map((one) => ({ ...one, name: `refs/heads/${one.name.slice(start.length)}` }));
		const own = moved.filter(({ name }) => name.startsWith("refs/tags/"));
		const there = own.length ? (await need(top, ["ls-remote", "--tags", "--refs", remote], { signal })).toString().split("\n") : [];
		const all = [...branches, ...own.filter(({ name, old }) => there.includes(`${old}\t${name}`))]; // Its own tags may be others, or none.
		if (!all.length) continue;
		await need(top, ["push", "--atomic", "--no-follow-tags", ...all.map(({ name, old }) => `--force-with-lease=${name}:${old}`), "--", remote, ...all.map(({ name, now }) => `${now}:${name}`)], { signal })
			.catch((error: Error) => Promise.reject(new Error(`${remote} still has the old commits: ${error.message}`)));
	}
}

/** Puts a copy of a file aside, before it is changed. */
export function putAside(top: string, folder: string): (file: string) => void {
	return (file) => {
		const place = join(folder, file);
		mkdirSync(dirname(place), { recursive: true });
		copyFileSync(join(top, file), place);
	};
}
