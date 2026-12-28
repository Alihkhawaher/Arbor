/** The project's files before each message, as git trees with an index and a store of the session's own: the user's index, commits and
 * hooks are never touched. A restore takes back only what the session itself did, see `history.ts`. */

import { createHash } from "node:crypto";
import { closeSync, copyFileSync, existsSync, lstatSync, mkdirSync, openSync, readdirSync, readFileSync, rmdirSync, rmSync, statSync } from "node:fs";
import { dirname, isAbsolute, join, relative } from "node:path";
import type { Changed, Host, Restored, SessionInfo, Stayed, WayBack } from "../api";
import { count, reason } from "./args";
import { notKept } from "./kept";
import { LARGE, print, printOf, type Before, type Changes } from "./changes";
import { beginIn, clearIn } from "./begin";
import { neverDeleted } from "./delete";
import { atOnce, entryAt, foundAt, isFar, isInside, isTop, itselfAt, pathOf, readOwn, realPath, shown, slashes, spelled, upFrom, writeWhole } from "./files";
import { ask, git, type Answer } from "./git";
import { ByPath, isBusy, isSame, neighbours, openIn, verdict, type Side, type Step, type Turn } from "./history";
import type { Copies } from "./losses";
import { isAlive } from "./processes";
import { compare, decode, diffOf, linesOf, sizeOf } from "./text";
import { kindOf } from "./told";
import type { Trash } from "./trash";
import { indexed, isPointer, lookForTurned, names, objectOf, withReturns } from "./turned";
import { set } from "./words";

/** So many files go into one pack: a file for each is some ms of a virus scanner's time. */
const PACKED = 50;
/** Git's name of a folder without files, by the kind of its names. */
const NOTHING: Record<string, string> = {
	sha1: "4b825dc642cb6eb9a060e54bf8d69288fbee4904", sha256: "6ef19b41225c5369f1c104d45d8d85efa9b057b53b14b4b9b939dd74decc5321",
};
const MOST_NEW = 20_000; // Git takes one in about a ms.
const MOST_BYTES = 2 ** 30;
/** What a build makes again: git ignores it, and nobody misses it. */
const BUILT = set("target dist build out node_modules __pycache__ .next coverage");

interface State {
	turns: Turn[];
	undo: number | null; // The last restore of all files, or its undo, which can be taken back, by its place among the turns.
	told: string[]; // What the user was told: once is enough.
}
const DAY = 24 * 3600 * 1000;
/** `turned`: by their objects these files have other line ends, or are only a pointer. `left`: too large, too many, or not to be read. `out`: all that isn't in the tree, also what git ignores; a folder ends with a slash. */
interface Taken { tree: string; left: string[]; out: string[]; turned: string[] }
interface Repository {
	top: string;
	index: string; // The user's own.
	/** Settings and environment that leave every byte as it is: no line ends turned, no filter's program run. */
	exact: { settings: string[]; env: Record<string, string> };
	env: Record<string, string>;
	how?: string[]; // More settings.
	anyCase: boolean; // `core.ignorecase`: a folder may be `up` on the disk and `UP` in git's list, and is the same.
}
/** Before a name, that git finds it in any case. Without it, it does so only for a file that is asked about alone. */
const ANY_CASE = ":(icase,literal)";
const caseless = ({ anyCase }: Repository) => (name: string) => (anyCase ? name.toLowerCase() : name);

const exactly = (repository: Repository): Repository =>
	({ ...repository, env: { ...repository.env, ...repository.exact.env }, how: repository.exact.settings });
/** Whether a name is one of these, or lies in a folder of them. */
const among = (some: string[], as = (name: string) => name) => {
	const all = new Set(some.map(as));
	return (name: string) => all.has(as(name)) || [...name.matchAll(/\//g)].some(({ index }) => all.has(as(name.slice(0, index + 1))));
};
/** The folder that both are in, or one of them if the other is in it. */
const shared = (one: string, other: string): string =>
	(!one || `${other}/`.startsWith(`${one}/`) ? one : shared(one.slice(0, Math.max(0, one.lastIndexOf("/"))), other));
/** Names for one command line of git's each: Windows takes 32,767 signs. */
function inParts(all: string[]): string[][] {
	const parts: string[][] = [];
	let size = Infinity;
	for (const name of all) {
		if ((size += name.length + 3 + ANY_CASE.length) > 20_000) size = parts.push([]) && name.length;
		parts.at(-1)?.push(name);
	}
	return parts;
}
/** What git named there: only a link may lead elsewhere. */
function listedAt(path: string) {
	const found = lstatSync(path, { throwIfNoEntry: false });
	return found?.isSymbolicLink() ? foundAt(path) : found;
}
/** Whether another program has it open, so that nobody else may read it. */
function isHeld(path: string): boolean {
	try {
		if (foundAt(path)?.isFile()) closeSync(openSync(path, "r"));
		return false;
	} catch {
		return true;
	}
}
/** For one file alone: what would come of it. "held": another program has it open. "uncopied": there is no copy of how it is now. "none": of how it was. */
type Outcome = "back" | "goes" | "same" | "changed" | "unclear" | "held" | "uncopied" | "none";
interface One { path: string; does: boolean }
const WHY: Record<Exclude<Outcome, "back" | "goes">, string> = {
	same: "It is as it was then already.", changed: "Something else changed it since, so it stays as it is.",
	unclear: "It is unclear who changed it since, so it stays as it is.", held: "Another program has it open, or it can't be read.",
	uncopied: "There can't be a copy of how it is now, so it stays as it is.", none: "There is no copy of how it was then.",
};
const isRule = (name: string) => /(?:^|\/)\.gitignore$/.test(name);

const BIN = "bin"; // The mark of what came out of the recycle bin.
function timeOf(at: number): string {
	const [day, today] = [new Date(at), new Date()];
	const time = `${String(day.getHours()).padStart(2, "0")}:${String(day.getMinutes()).padStart(2, "0")}`;
	return day.toDateString() === today.toDateString() ? time : `${day.toLocaleDateString("en-GB", { day: "numeric", month: "long" })}, ${time}`;
}

/** Whether the last thing done was a restore of all files, or its undo, that ended in the middle. */
const isHalf = ({ turns }: State) => turns.at(-1)?.part !== undefined && turns.at(-1)?.was !== undefined;

export class OwnCheckpoints implements Copies {
	host: Host | null = null;
	private readonly running = new Map<string, Promise<unknown>>();
	/** The turns that run in this program, by session: their places in the list. */
	private readonly open = new Map<string, number>();

	constructor(private readonly folder: string, private readonly changes: Changes, private readonly trash: Trash | null = null) {}

	/** One after the other in a session, as they share an index. */
	private alone<Result>(session: string, run: () => Promise<Result>): Promise<Result> {
		const result = (this.running.get(session) ?? Promise.resolve()).then(run, run);
		this.running.set(session, result.catch(() => {}));
		return result;
	}

	private file = (session: string, name: string) => join(this.folder, session, name);
	private state(session: string): State {
		const none: State = { turns: [], undo: null, told: [] };
		const own = readOwn(this.file(session, "state.json"), none);
		return own.turns ? own : none; // Else it is from before there were turns.
	}
	private save(session: string, state: State): void {
		mkdirSync(join(this.folder, session), { recursive: true });
		writeWhole(this.file(session, "state.json"), JSON.stringify(state));
	}

	/** Null: the folder is in no repository, git isn't there, or the user wants no checkpoints. */
	async repository({ id, folder }: SessionInfo): Promise<Repository | null> {
		if (isFar(folder) || this.host?.setting("checkpoints.on") === false) return null;
		const [asked, anyCase] = await Promise.all([ask(folder, "rev-parse", "--show-toplevel", "--git-path", "objects", "--git-path", "index",
			"--show-object-format"), ask(folder, "config", "--type=bool", "--get", "core.ignorecase")]);
		const [top, objects, index, format] = asked?.trim().split("\n") ?? [];
		if (!top || !objects) return null;
		const whole = (path: string) => (isAbsolute(path) ? path : join(folder, path));
		mkdirSync(this.file(id, "objects"), { recursive: true });
		return {
			top: realPath(top),
			index: whole(index),
			anyCase: anyCase?.trim() === "true",
			exact: { settings: ["-c", "core.autocrlf=false"], env: { GIT_ATTR_SOURCE: NOTHING[format] ?? NOTHING.sha1 } },
			env: {
				GIT_INDEX_FILE: this.file(id, "index"), GIT_OBJECT_DIRECTORY: this.file(id, "objects"),
				GIT_ALTERNATE_OBJECT_DIRECTORIES: whole(objects),
			},
		};
	}

	private async run({ top, env, how = [], anyCase }: Repository, args: string[], input?: string, signal?: AbortSignal): Promise<Answer> {
		const settings = ["-c", "core.safecrlf=false", "-c", "core.longpaths=true", "-c", "core.quotePath=false", "-c",
			"core.splitIndex=false", "-c", "advice.addEmbeddedRepo=false"];
		const names = anyCase ? args.lastIndexOf("--") : -1;
		const all = names < 0 ? args : args.map((arg, at) => (at > names && arg !== "." ? ANY_CASE + arg : arg));
		return git(top, [...settings, ...how, ...all], { env: names < 0 ? env : { ...env, GIT_LITERAL_PATHSPECS: "0" }, input, signal, seconds: 300 });
	}
	private async need(repository: Repository, args: string[], input?: string, signal?: AbortSignal): Promise<Answer> {
		const answer = await this.run(repository, args, input, signal);
		if (!answer.ok) throw new Error(answer.error.split("\n").slice(-3).join(" ") || `git ${args[0]} failed`);
		return answer;
	}

	/** The session's folder by its name in the repository. */
	private ownIn = ({ top }: Repository, { folder }: SessionInfo) => slashes(relative(top, realPath(folder))) || ".";

	/** The files of the session's folder and `more` as they are now, as a tree, and what is left out of it. `also`: names that git may
	 * ignore by now. */
	private async take(session: SessionInfo, repository: Repository, signal?: AbortSignal, also: string[] = [], more: string[] = [], again = true): Promise<Taken> {
		const [index, list] = ["index", "turned"].map((name) => this.file(session.id, name));
		const under = ["--", ...new Set([this.ownIn(repository, session), ...more])];
		const odd: string[] = [];
		rmSync(`${index}.lock`, { force: true }); // Of a run that was killed: nobody else uses this index.
		try {
			if (!existsSync(index) || !existsSync(list)) {
				// 5.0.1 had no such list. For its turns only the sizes in these two say how lines ended.
				if (existsSync(index)) for (const [name, from] of [["index-501", index], ["index-501-user", repository.index]])
					if (existsSync(from) && !existsSync(this.file(session.id, name))) copyFileSync(from, this.file(session.id, name));
				rmSync(index, { force: true });
				// The user's own knows the time of every file, so that only what is new has to be read.
				if (existsSync(repository.index)) {
					copyFileSync(repository.index, index);
					// Files that the user told git not to look at: `assume-unchanged` has a small letter, `skip-worktree` an S.
					const marked = names(await this.need(repository, ["ls-files", "-v", "-z"])).filter((line) => /^[a-zS]/.test(line)).map((line) => line.slice(2));
					for (const mark of marked.length ? ["--no-assume-unchanged", "--no-skip-worktree"] : [])
						await this.need(repository, ["update-index", mark, "-z", "--stdin"], marked.join("\0"));
				} else await this.run(repository, ["read-tree", "HEAD"]); // Without a commit it stays empty.
				const found = await lookForTurned((args, input) => this.run({ ...repository, env: {} }, args, input, signal), under[1]);
				odd.push(...found.odd);
				// Else git takes them for known.
				if (odd.length) await this.need(repository, ["update-index", "--force-remove", "-z", "--stdin"], odd.join("\0"));
				writeWhole(list, found.turned.join("\0"));
			}
			const exact = exactly(repository);
			const listed = async (...what: string[]) =>
				names(await this.need(exact, ["ls-files", "-z", ...what, "--others", "--exclude-standard", ...under], undefined, signal));
			// `--directory` is an error of git's two folders deep in an ignored one.
			const [seen, hidden] = await Promise.all([listed("--modified"), listed("--ignored", "--directory").catch(() => listed("--ignored"))]);
			// Git lists a folder too when only all in it is ignored: what comes into it later may not be.
			const ignored = hidden.filter((name, at) => !name.endsWith("/") || !hidden[at + 1]?.startsWith(name));
			const isIgnored = among(ignored, caseless(repository));
			const wanted = [...seen, ...odd, ...also.filter((name) => isIgnored(name) && existsSync(join(repository.top, name)))];
			const left = new Set<string>();
			const others: string[] = [];
			let [all, bytes] = [0, 0];
			const paths = [...new Set(wanted)].filter((name) => {
				const found = listedAt(join(repository.top, name));
				// Another repository in this one has its own history.
				if (found?.isDirectory()) return others.push(name) < 0;
				if (!found || (found.size <= LARGE && ++all <= MOST_NEW && (bytes += found.size) <= MOST_BYTES)) return true;
				left.add(name);
				return false;
			});
			// From here on they are held as they stand.
			const known = readFileSync(list, "utf8").split("\0").filter(Boolean);
			const anew = new Set(paths);
			const turned = known.filter((name) => !anew.has(name));
			if (turned.length < known.length) writeWhole(list, turned.join("\0"));
			if (paths.length) {
				const [input, each] = [paths.join("\0"), ["add", "-A", "-f", "--ignore-errors", "--pathspec-from-file=-", "--pathspec-file-nul"]];
				const many = ["-c", "core.bigFileThreshold=1", "update-index", "--add", "--remove", "--replace", "-z", "--stdin"];
				let added = await this.run(exact, paths.length > PACKED ? many : each, input, signal);
				// It gives up at the first file that it can't read; `add` goes on.
				if (!added.ok && paths.length > PACKED) added = await this.run(exact, each, input, signal);
				// A file that another program has open: the others are in all the same.
				if (!added.ok) {
					const named = [...added.error.matchAll(/(?:open\("|unable to index file '|failed to insert ')([^"'\n]+)/g)].map(([, name]) => name);
					for (const name of named.length ? named : paths) left.add(name);
				}
			}
			return { tree: (await this.need(repository, ["write-tree"], undefined, signal)).out.toString().trim(),
				left: [...left], out: [...left, ...others, ...ignored], turned };
		} catch (error) {
			if (signal?.aborted || !again) throw error;
			rmSync(index, { force: true }); // It may be damaged. From the user's own once more.
			return this.take(session, repository, signal, also, more, false);
		}
	}

	/** The same list as before takes no room. */
	private list(session: string, some: string[]): string {
		const text = some.sort().join("\0");
		const name = `left-${createHash("sha256").update(text).digest("hex")}`;
		if (!existsSync(this.file(session, name))) writeWhole(this.file(session, name), text);
		return name;
	}

	make(session: SessionInfo, item: number, signal: AbortSignal): Promise<string | null> {
		const began = Date.now();
		return this.alone(session.id, async () => {
			const state = this.state(session.id);
			const last = state.turns[this.open.get(session.id) ?? -1]; // A message that came while it worked begins a turn of its own.
			if (last) last.ended = began;
			const turn: Turn = { item, began, ended: null, by: process.pid, from: null, to: null, out: null, plain: false,
				alone: !this.isCrowded(session, began) };
			this.changes.unseen.delete(session.id); // What a hook did before is in the files as they are now.
			this.open.set(session.id, state.turns.push(turn) - 1);
			this.changes.begin(session.id, state.turns.length - 1);
			this.save(session.id, state); // At once: other sessions look whether this one works.
			if (this.host?.setting("checkpoints.on") === false) return null;
			let said: string | null = "There is no git repository here, so a restore brings back only files that Arbor's own tools changed.";
			try {
				const repository = await this.repository(session);
				await this.settle(session, state, repository);
				if (repository) {
					const { tree, left, out, turned } = await this.take(session, repository, signal);
					[turn.from, turn.out, turn.turned] = [tree, this.list(session.id, out), this.list(session.id, turned)];
					if (last?.from) [last.to, last.turnedTo, last.alone] = [tree, turn.turned, last.alone && !this.isCrowded(session, last.began)];
					said = left.length ? `Not in the checkpoints, as they are too large, too many or can't be read: ${left.slice(0, 5).join(", ")}${left.length > 5 ? ` and ${count(left.length - 5, "other")}` : ""}.` : null;
				}
			} catch (error) {
				if (signal.aborted) return null;
				said = `There is no checkpoint of this message: ${(error as Error).message}`;
			}
			if (said && state.told.includes(said)) said = null;
			if (said) state.told.push(said);
			this.save(session.id, state);
			return said;
		});
	}

	/** Whether another session has worked in the folder since then, in this window or another one. */
	private isCrowded(session: SessionInfo, since: number): boolean {
		return neighbours(session, this.host?.sessions() ?? []).some((other) => {
			if (isBusy(other)) return true;
			const written = statSync(this.file(other.id, "state.json"), { throwIfNoEntry: false })?.mtimeMs ?? 0;
			return written > since - DAY && this.state(other.id).turns.some(({ began, ended, by }) =>
				(ended ?? ((by === process.pid ? this.open.has(other.id) : isAlive(by)) ? Date.now() : began)) >= since);
		});
	}

	/** The turn is over. `isUnseen`: something ran in it that doesn't say which files it changed. */
	ended(session: SessionInfo, isUnseen: boolean): void {
		const at = Date.now();
		const state = this.state(session.id);
		const turn = state.turns[this.open.get(session.id) ?? -1];
		if (turn) {
			// At once: what waits before `close` takes its time, and another session that begins meanwhile is alone.
			turn.ended = at;
			this.save(session.id, state);
		}
		void this.alone(session.id, () => this.close(session, at, isUnseen)).catch(() => {}); // What it changed isn't known then.
	}
	/** Until all is written down. */
	rest = () => Promise.all(this.running.values());

	private async close(session: SessionInfo, ended = Date.now(), isUnseen = true): Promise<void> {
		const state = this.state(session.id);
		const turn = state.turns[this.open.get(session.id) ?? -1];
		this.open.delete(session.id);
		if (!turn) return;
		turn.ended = ended;
		turn.plain = !this.changes.unseen.delete(session.id) && !isUnseen;
		this.save(session.id, state);
		const repository = turn.from && !turn.plain ? await this.repository(session) : null;
		if (!repository || !turn.from) return;
		// What git ignores by now was changed all the same.
		const also = names(await this.need(repository, ["ls-tree", "-r", "-z", "--name-only", turn.from]));
		const { tree, turned } = await this.take(session, repository, undefined, also);
		[turn.to, turn.turnedTo] = [tree, this.list(session.id, turned)];
		turn.alone &&= !this.isCrowded(session, turn.began);
		this.save(session.id, state);
	}

	hasGit = async (session: SessionInfo) => (await this.repository(session).catch(() => null)) !== null;

	now(session: SessionInfo, paths: string[], signal: AbortSignal): Promise<string> {
		return this.alone(session.id, async () => {
			const repository = await this.repository(session);
			if (!repository) throw new Error("there is no git repository here");
			const wanted = paths.map((path) => slashes(relative(repository.top, realPath(path))));
			// Too many for one command line: then the folder that they are all in.
			const named = inParts(wanted).length > 1 ? [wanted.reduce(shared)] : wanted;
			const under = named.length ? ["--", ...new Set(named.map((one) => one || "."))] : [];
			// What was added with -f is in the user's index only, and git ignores it.
			const also = names(await this.need({ ...repository, env: {} }, ["ls-files", "-z", ...under]));
			const { tree, left } = await this.take(session, repository, signal, also, named.map((one) => one || "."));
			const open = names(await this.need(exactly(repository), ["ls-files", "-z", "--modified", "--others", "--exclude-standard", ...under]));
			const as = caseless(repository);
			const all = wanted.map(as);
			const missing = [...new Set([...left, ...open])].filter((name) => !name.endsWith("/") && existsSync(join(repository.top, name))
				&& all.some((one) => !one || as(name) === one || as(name).startsWith(`${one}/`)));
			if (missing.length) throw new Error(`${missing.slice(0, 3).join(", ")}${missing.length > 3 ? ` and ${count(missing.length - 3, "other")}` : ""} can't be read, or there is too much that is new for one checkpoint`);
			return `The files as they were before it are in git's tree ${tree}, with GIT_ALTERNATE_OBJECT_DIRECTORIES=${slashes(repository.env.GIT_OBJECT_DIRECTORY)}: git restore --source=<tree> -- <file>`;
		});
	}

	/** What git lists of each of these names; null where it can't say. Many at a time: each question is a program started, and a thousand of
	 * them stop the computer. */
	private async ofEach(all: string[], as: (name: string) => string, list: (names: string[]) => Promise<string[]>): Promise<(name: string) => string[] | null | undefined> {
		const found = new Map<string, string[] | null>();
		let failed = 0;
		const go = async (some: string[]): Promise<void> => {
			const listed = await list(some.map((name) => name || ".")).catch(() => null);
			if (!listed && some.length > 1 && ++failed < 50) { // It may be for one of them alone.
				const half = some.length >> 1;
				await go(some.slice(0, half));
				return go(some.slice(half));
			}
			for (const name of some) found.set(as(name), listed && []);
			const folders = new Set(listed?.filter((one) => one.endsWith("/")).map(as));
			for (const one of listed ?? []) for (let up = as(one).replace(/\/$/, ""); ; up = up.includes("/") ? up.slice(0, up.lastIndexOf("/")) : "") {
				found.get(up)?.push(one);
				if (!up) break;
			}
			// Of a folder that is ignored as a whole it gives no more than that.
			if (folders.size) for (const name of some) for (const { index } of name.matchAll(/\//g)) if (folders.has(as(name.slice(0, index + 1)))) found.get(as(name))?.push(name.slice(0, index + 1));
		};
		for (const some of inParts([...new Set(all)])) await go(some);
		return (name) => found.get(as(name));
	}

	async without(session: SessionInfo, paths: string[]): Promise<(string | null)[]> {
		const repository = paths.length ? await this.repository(session).catch(() => null) : null;
		if (!repository) {
			// In Bypass a copy in the session's own store does it.
			const home = realPath(session.folder);
			return paths.map((path) => {
				const own = itselfAt(isInside(session.folder, path) ? join(home, relative(session.folder, path)) : path);
				return session.asking !== "bypass" ? "no checkpoint can be made here" : isInside(home, own) ? notKept(own, [own], false) : "it is outside the project";
			});
		}
		const { top } = repository;
		const users = { ...repository, env: {} };
		const all = atOnce(() => paths.map((path) => {
			const real = realPath(path);
			const isOther = (folder: string) => folder !== top && isInside(top, folder) && isTop(folder);
			return { real, name: slashes(relative(top, real)), isOut: !isInside(top, real), isElsewhere: !isInside(realPath(session.folder), real),
				isOther: isInside(top, real) && upFrom(dirname(real)).some(isOther) };
		}));
		// No restore brings back what is elsewhere, but git does what is committed.
		const as = caseless(repository);
		const open = await this.ofEach(all.filter((one) => !one.isOut && one.isElsewhere).map(({ name }) => name), as,
			async (some) => names(await this.need(users, ["ls-files", "-z", "--modified", "--others", "--", ...some])));
		const asked = all.filter((one) => !one.isOut && !one.isOther && !(one.isElsewhere && open(one.name)?.length !== 0)).map(({ name }) => name);
		const list = (...more: string[]) => (some: string[]) => this.need(users, ["ls-files", "-z", ...more, "--", ...some]).then(names);
		const hidden = ["--others", "--ignored", "--exclude-standard"];
		// `--directory` spares the names in a large folder, but is an error of git's two folders deep in an ignored one.
		const [ignored, fresh, known] = await Promise.all([this.ofEach(asked, as, (some) => list(...hidden, "--directory")(some).catch(() => list(...hidden)(some))),
			this.ofEach(asked, as, list("--others", "--exclude-standard")),
			// 160000: a submodule, of which git holds only a commit's name.
			this.ofEach(asked, as, async (some) => (await list("--stage")(some)).filter((one) => one.startsWith("160000 ")).map((one) => one.slice(one.indexOf("\t") + 1)))]);
		const isBuilt = (name: string) => name.split("/").some((part) => BUILT.has(part));
		return atOnce(() => all.map(({ real, name, isOut, isElsewhere, isOther }) => {
			if (isOut) return "it is outside the project";
			if (isElsewhere && open(name)?.length !== 0) return "it is outside this session's folder, and has changes that git doesn't hold";
			if (isOther) return "it is in another repository";
			const [out, others, inner] = [ignored, fresh, known].map((some) => some(name));
			if (!out || !others || !inner) return "git can't say what is in it";
			const lost = out.find((one) => !isBuilt(one));
			if (lost) return `${name}/`.startsWith(lost) || lost === name || lost === `${name}/` ? "git ignores it" : `git ignores ${lost}`;
			if (inner.length || others.some((one) => one.endsWith("/"))) return "there is another repository in it";
			const files = foundAt(real)?.isFile() ? [name] : others;
			const large = files.find((one) => (listedAt(join(top, one))?.size ?? 0) > LARGE);
			return large ? `${large} is too large for a checkpoint` : null;
		}));
	}

	/** With the folders that are empty then. */
	private remove(session: SessionInfo, path: string): void {
		if (entryAt(path)?.isDirectory()) return; // One that has come back in its place.
		rmSync(path, { force: true });
		const own = realPath(session.folder);
		for (let folder = dirname(path); folder !== own && isInside(own, folder); folder = dirname(folder)) {
			try {
				rmdirSync(folder);
			} catch {
				break; // Something else is in it.
			}
		}
	}

	/** Makes the session's folder as a tree has it. What is in neither stays, and what git ignored by its rules. One file that fails keeps
	 * no other from its place. */
	private async put(session: SessionInfo, repository: Repository, from: string, to: string, pointers: Set<string>, tries: (run: () => void) => void): Promise<void> {
		const { top } = repository;
		const changed = names(await this.need(repository, ["diff-tree", "-r", "-z", "--no-renames", from, to, "--", this.ownIn(repository, session)]));
		const gone: string[] = [];
		const back: string[] = [];
		for (let at = 0; at + 1 < changed.length; at += 2) {
			if (changed[at].endsWith(" D")) gone.push(changed[at + 1]);
			else back.push(changed[at + 1]);
		}
		await this.need(repository, ["read-tree", "-m", "-i", to]);
		const remove = (name: string) => tries(() => this.remove(session, join(top, name)));
		// Every byte as the tree has it. Only for a pointer the user's git has to find the file.
		const write = async (files: string[]) => {
			for (const isOwn of [true, false]) {
				const some = files.filter((name) => isOwn !== pointers.has(name));
				const { ok, error } = some.length ? await this.run(isOwn ? exactly(repository) : repository, ["checkout-index", "-f", "-u", "-z", "--stdin"], some.join("\0")) : { ok: true, error: "" };
				if (!ok) tries(() => {
					throw new Error(error);
				});
			}
		};
		// Git's rules first: what they ignore again was never in a tree.
		await write(back.filter(isRule));
		gone.filter(isRule).forEach(remove);
		const rest = gone.filter((name) => !isRule(name));
		// It takes no literal names, and fails when it ignores none.
		const rules = { ...repository, env: { ...repository.env, GIT_LITERAL_PATHSPECS: "0" } };
		const answer = await this.run(rules, ["check-ignore", "-z", "--stdin"], rest.map((name) => `./${name}`).join("\0"));
		if (/^fatal/m.test(answer.error)) throw new Error(answer.error);
		const ignored = new Set(names(answer).map((name) => name.slice(2)));
		rest.filter((name) => !ignored.has(name)).forEach(remove);
		await write(back.filter((name) => !isRule(name)));
	}

	/** The objects that git has under these names, `<tree>:<path>` or an id. */
	private async objects(repository: Repository, asked: string[]): Promise<(string | null)[]> {
		if (!asked.length) return [];
		const answer = await this.need(repository, ["cat-file", "--batch-check"], asked.map((one) => `${/\n/.test(one) ? "?" : one}\n`).join(""));
		return answer.out.toString().split("\n").map((row) => /^(\w+) (?:blob|tree) \d+$/.exec(row)?.[1] ?? null);
	}

	private async contents(repository: Repository, ids: string[]): Promise<Map<string, Buffer>> {
		const found = new Map<string, Buffer>();
		const all = [...new Set(ids)];
		for (let at = 0; at < all.length; at += 200) {
			const { out } = await this.need(repository, ["cat-file", "--batch"], all.slice(at, at + 200).map((id) => `${id}\n`).join(""));
			for (let from = 0; from < out.length; ) {
				const end = out.indexOf(10, from);
				const [id, , size] = out.toString("latin1", from, end).split(" ");
				if (size === undefined) throw new Error("The copy of the files is damaged, so nothing was changed.");
				found.set(id, out.subarray(end + 1, end + 1 + Number(size)));
				from = end + 2 + Number(size);
			}
		}
		return found;
	}

	/** What happened to each file in these turns, by its whole path. `now`: the files as they are, for a turn whose end nobody saw.
	 * `more`: copies that aren't on the session's list yet. */
	private async steps(session: SessionInfo, repository: Repository | null, turns: Turn[], first: number, now: string | null, more: Before[] = []):
		Promise<ByPath<Step[]>> {
		const found = new ByPath<Step[]>();
		const add = (path: string, step: Step) => void found.set(path, [...(found.get(path) ?? []), step]);
		const inGit = repository ? turns.map((turn, at) => {
			const to = turn.to ?? turns.slice(at + 1).find(({ from }) => from)?.from ?? now;
			return at >= first && !turn.plain && turn.from && to && turn.from !== to ? `${turn.from} ${to}` : "";
		}) : [];
		const diffs = new Map<string, string[]>();
		if (repository && inGit.some(Boolean)) {
			const own = this.ownIn(repository, session);
			let rows: string[] = [];
			for (const part of names(await this.need(repository, ["diff-tree", "-r", "-z", "--no-renames", "--stdin", "--", own],
				inGit.filter(Boolean).map((pair) => `${pair}\n`).join("")))) {
				const [, pair, row] = /^(?:(\w{40,} \w{40,})\n)?([^]*)$/.exec(part) as RegExpExecArray;
				if (pair) diffs.set(pair, rows = []);
				rows.push(row);
			}
		}
		const listed = (name?: string | null) => (name && existsSync(this.file(session.id, name)) ? readFileSync(this.file(session.id, name), "utf8").split("\0").filter(Boolean) : []);
		const [copies, folder] = [[...this.changes.of(session.id), ...more], realPath(session.folder)];
		for (let at = first; at < turns.length; at++) {
			const { item, to, alone, plain, out } = turns[at];
			const isClear = to !== null && alone;
			const written = new Map(copies.filter(({ turn }) => turn === at).map((one) => [spelled(realPath(one.path)), one]));
			const byTool = ({ path, copy, mode, after, mixed, goal }: Before) => add(found.nameOf(realPath(path)), {
				before: copy === null ? null : { print: print(this.changes.content(session.id, copy)), copy, mode },
				after: after === undefined || after === "?" ? "?" : after === null ? null : { print: after, ...(goal && { copy: goal }) }, sure: !mixed && after !== undefined, own: true });
			const rows = [...diffs.get(inGit[at] ?? "") ?? []];
			const wasThere = rows.length ? among(listed(out)) : () => false;
			const turned = new Set(inGit[at] || (repository && item === null) ? listed(turns[at].turned) : []);
			if (repository && turned.size && turns[at].turnedTo && turns[at].turnedTo !== turns[at].turned) {
				// Only its line ends are others: for git it is the same file.
				const [still, seen] = [new Set(listed(turns[at].turnedTo)), new Set(rows)];
				const ends = [...turned].filter((name) => !still.has(name) && !seen.has(name));
				const ids = await this.objects(repository, ends.flatMap((name) => [`${turns[at].from}:${name}`, `${to}:${name}`]));
				for (const [n, name] of ends.entries()) if (ids[2 * n] && ids[2 * n] === ids[2 * n + 1]) rows.push(`:100644 100644 ${ids[2 * n]} ${ids[2 * n]} M`, name);
			}
			for (let row = 0; row + 1 < rows.length; row += 2) {
				const [old, mode, was, id] = rows[row].slice(1).split(" ");
				const path = join(repository?.top ?? "", rows[row + 1]);
				// Git ignored it before, or it is the commit of another repository.
				if (/^160000$/.test(old) || /^160000$/.test(mode) || (/^0+$/.test(old) && wasThere(rows[row + 1]))) continue;
				const one = written.get(spelled(path));
				if (one && !isClear) continue;
				written.delete(spelled(path));
				found.nameOf(path);
				add(path, { before: /^0+$/.test(old) ? null : { id: was, mode: old, turned: turns[at].turned === undefined && old.startsWith("100") ? "?" : turned.has(rows[row + 1]) }, after: /^0+$/.test(mode) ? null : { id, mode }, sure: isClear, own: false });
			}
			const rest = [...written.values()];
			// Where a tree says all, a file that is in it and not among the rows is as it was. A restore writes down the others.
			const isIn = (path: string) => repository && isClear && !plain && item !== null && isInside(folder, realPath(path));
			const known = repository ? await this.objects(repository, rest.map(({ path }) =>
				(isIn(path) ? `${to}:${slashes(relative(repository.top, realPath(path)))}` : "?"))) : [];
			rest.forEach((one, at) => known[at] || byTool(one));
		}
		return found;
	}

	/** How files stood that 5.0.1 wrote down: as it kept them itself, as the size says that an index had, or as git gives them. */
	private async endsBefore(session: SessionInfo, repository: Repository, ids: string[]): Promise<(name: string, id: string, bytes: Buffer) => Promise<Buffer>> {
		const own = ids.length ? (await this.run({ ...repository, env: { ...repository.env, GIT_ALTERNATE_OBJECT_DIRECTORIES: "" } }, ["cat-file", "--batch-check"], ids.map((id) => `${id}\n`).join(""))).out.toString() : "";
		const kept = new Set([...own.matchAll(/^(\w+) blob/gm)].map(([, id]) => id));
		const sizes = new Set<string>();
		for (const index of ids.length ? [this.file(session.id, "index-501"), this.file(session.id, "index-501-user"), repository.index] : []) if (existsSync(index))
			for (const one of await indexed((args) => this.run({ ...repository, env: { GIT_INDEX_FILE: index } }, args), this.ownIn(repository, session))) sizes.add(`${one.size} ${one.id} ${one.name}`);
		return async (name, id, held) => {
			if (kept.has(id)) return held;
			const gits = (await this.need(repository, ["cat-file", "--filters", `--path=${name}`, id])).out;
			// What a filter makes of it only git knows.
			const bytes = print(gits) === print(held) ? held : Buffer.from(gits.toString("latin1").replaceAll("\r\n", "\n"), "latin1");
			const [turned, path] = [withReturns(bytes), join(repository.top, name)];
			if (sizes.has(`${bytes.length} ${id} ${name}`)) return bytes;
			if (sizes.has(`${turned.length} ${id} ${name}`)) return turned;
			const now = foundAt(path)?.isFile() ? readFileSync(path) : null;
			// One with a CR in it git holds as it stood.
			return now && !held.includes(13) && print(now) === print(bytes) ? now : gits;
		};
	}

	/** What stands there now, by the tree of now where the file is in it. */
	private async asNow(repository: Repository | null, taken: Taken | null, paths: string[]): Promise<Side[]> {
		const nameOf = (path: string) => slashes(relative(repository?.top ?? "", path));
		const ids = repository && taken ? await this.objects(repository, paths.map((path) =>
			(isInside(repository.top, path) ? `${taken.tree}:${nameOf(path)}` : "?"))) : [];
		return paths.map((path, at) => {
			const found = entryAt(path);
			if (ids[at] && !found?.isDirectory()) return { id: ids[at], mode: "" };
			// The same name in another case is another file for git. Of a folder each file has a place of its own here.
			const real = realPath(path);
			if (!found || found.isDirectory() || (real !== path && spelled(real) === spelled(path))) return null;
			try {
				const found = printOf(path);
				return found === null || found === "?" ? "?" : { print: found };
			} catch {
				return "?"; // Another program has it open.
			}
		});
	}

	private async enter(repository: Repository, files: Iterable<[string, Side]>, like: string): Promise<void> {
		const rows = [...files].map(([name, side]) =>
			(side && side !== "?" && "id" in side ? `${side.mode} ${side.id}\t${name}` : `0 ${"0".repeat(like.length)}\t${name}`));
		// What is taken out goes first: a file may stand where a folder was.
		await this.need(repository, ["update-index", "--add", "--replace", "-z", "--index-info"], rows.sort().map((row) => `${row}\0`).join(""));
	}

	/** A tree with these files instead of those that `base` has. */
	private async treeOf(session: SessionInfo, repository: Repository, base: string | null, files: Map<string, Side>): Promise<string> {
		if (base && !files.size) return base;
		const index = this.file(session.id, "index-next");
		rmSync(index, { force: true });
		const at = { ...repository, env: { ...repository.env, GIT_INDEX_FILE: index } };
		if (base) await this.need(at, ["read-tree", base]);
		await this.enter(at, files, base ?? "0".repeat(40));
		const tree = (await this.need(at, ["write-tree"])).out.toString().trim();
		rmSync(index, { force: true });
		return tree;
	}

	/** Writes down what a restore did that ended in the middle, as the program did or a file couldn't be written, instead of what it was to do.
	 * Gives the files that aren't back. `isNow`: it failed just now, so what stands there is its own doing. Later a file that is neither as it was
	 * nor as it was to be is somebody else's, unless it is gone: git takes the old one away first. */
	private async settle(session: SessionInfo, state: State, repository: Repository | null, isNow = false): Promise<string[]> {
		const at = state.turns.findLastIndex(({ part }) => part === "open");
		const turn = state.turns[at];
		if (!turn || (turn.from && !repository)) return [];
		const open: string[] = [];
		if (repository && turn.from && turn.to) {
			const rows = names(await this.need(repository, ["diff-tree", "-r", "-z", "--no-renames", turn.from, turn.to]));
			const wanted = rows.filter((_, n) => n % 2);
			const { tree, left } = await this.take(session, repository, undefined, wanted);
			const now = await this.objects(repository, wanted.map((name) => `${tree}:${name}`));
			const files = new Map<string, Side>();
			for (const [n, name] of wanted.entries()) {
				const [mode, next, id, to] = rows[2 * n].slice(1).split(" ");
				const [was, wanted] = [id, to].map((one) => (/^0+$/.test(one) ? null : one));
				const is = left.includes(name) ? was : now[n];
				if (is !== wanted && (isNow || is === was || !is)) files.set(name, is ? { id: is, mode: was ? mode : next } : null);
			}
			turn.to = await this.treeOf(session, repository, turn.to, files);
			// For a file that can't be read, the index still has what it was to be.
			const held = [...files].filter(([name]) => left.includes(name));
			if (held.length) await this.enter(repository, held, turn.to);
			open.push(...[...files.keys()].map((name) => join(repository.top, name)));
		}
		for (const one of this.changes.of(session.id).filter((one) => one.turn === at)) {
			const before = one.copy === null ? null : print(this.changes.content(session.id, one.copy));
			const is = isHeld(one.path) ? before : printOf(one.path);
			if (is === one.after || (!isNow && is !== before && is)) continue;
			one.after = is;
			delete one.goal;
			open.push(one.path);
		}
		this.changes.add(session.id, []);
		turn.part = "some";
		this.save(session.id, state);
		return open;
	}

	/**
	 * Takes back what the session did since a turn began. A file stays when something else changed it, or may have, or when there is no copy
	 * of it. All is written down before anything is changed, as a turn of its own: that is the way back, also when it fails halfway.
	 * "look": only what it would do. "mend": it takes back what failed, and is no restore that the user could undo.
	 */
	private async back(session: SessionInfo, state: State, first: number, how: "do" | "look" | "mend", one?: One): Promise<Restored & { outcome: Outcome; later: boolean }> {
		const { turns } = state;
		const trees = [...new Set(turns.slice(first).flatMap(({ from, to }) => [from, to]).filter((tree) => tree !== null))];
		const repository = trees.length ? await this.repository(session) : null;
		if (trees.length && !repository) throw new Error("The project's git repository isn't there any more.");
		if (repository && (await this.objects(repository, trees.map((tree) => `${tree}^{tree}`))).slice(0, trees.length).includes(null))
			throw new Error("The copy of the files is damaged, so nothing was changed.");
		const nameOf = (path: string) => slashes(relative(repository?.top ?? "", path));
		const nameAs = (path: string) => shown(realPath(session.folder), path);
		const some = (all: string[]) => all.slice(0, 10).map(nameAs).join(", ") + (all.length > 10 ? ` and ${count(all.length - 10, "other")}` : "");
		await this.settle(session, state, repository);
		let taken = repository && (await this.take(session, repository));
		const steps = await this.steps(session, repository, turns, first, taken?.tree ?? null);
		if (one) for (const path of [...steps.keys()]) if (spelled(path) !== spelled(one.path)) steps.delete(path);
		const paths = [...steps.keys()];
		let now = await this.asNow(repository, taken, paths);
		// What git ignores by now, and would be written over, needs its copy as well.
		const also = repository ? paths.filter((path, at) => isInside(repository.top, path) && now[at] && now[at] !== "?" && "print" in now[at]) : [];
		if (repository && also.length) {
			taken = await this.take(session, repository, undefined, also.map(nameOf));
			now = await this.asNow(repository, taken, paths);
		}
		const open = paths.flatMap((path, at) => openIn(steps.get(path) ?? [], now[at]));
		const prints = new Map(repository && open.length ? [...(await this.contents(repository, open))].map(([id, bytes]) => [id, print(bytes)]) : []);
		const stayed: Stayed[] = [];
		const stuck: string[] = [];
		let outcome: Outcome = steps.size ? "same" : "none";
		const files = new Map<string, Side>();
		const pointers = new Set<string>();
		const before = [...steps.values()].map(([{ before }]) => before).filter((side) => side && side !== "?" && "id" in side && side.turned === "?") as { id: string }[];
		const ends = repository && await this.endsBefore(session, repository, before.map(({ id }) => id));
		/** As it stood, byte for byte: also a file that git holds otherwise. */
		const whole = async (name: string, side: Side): Promise<Side> => {
			if (!repository || !ends || side === null || side === "?" || !("id" in side) || !side.turned) return side;
			const bytes = (await this.contents(repository, [side.id])).get(side.id) as Buffer;
			if (isPointer(bytes)) return pointers.add(name) && side;
			const { id, packed } = objectOf(side.turned === "?" ? await ends(name, side.id, bytes) : withReturns(bytes), side.id);
			if (id === side.id) return side;
			const place = this.file(session.id, join("objects", id.slice(0, 2), id.slice(2)));
			mkdirSync(dirname(place), { recursive: true });
			if (!existsSync(place)) writeWhole(place, packed);
			return { id, mode: side.mode };
		};
		let copies: Before[] = [];
		for (const [at, path] of paths.entries()) {
			const [{ before: held, own }] = steps.get(path) as Step[];
			let said = verdict(steps.get(path) as Step[], now[at], prints);
			if (said !== "same" && isHeld(path)) {
				stuck.push(path);
				continue;
			}
			const before = said === "back" || said === "ends" ? await whole(nameOf(path), held) : held;
			if (said === "ends") {
				const bytes = !pointers.has(nameOf(path)) && foundAt(path)?.isFile() ? await this.content(session, path, before) : null;
				said = bytes && !bytes.equals(readFileSync(path)) ? "back" : "same";
			}
			const isCopied = said !== "back" || !taken?.left.includes(nameOf(path)); // How it is now.
			const isLost = !isCopied || (said === "back" && before === "?");
			outcome = !isCopied ? "uncopied" : said === "back" ? (before === "?" ? "none" : before === null ? "goes" : "back") : said;
			if (isLost) stayed.push({ path: nameAs(path), why: "noCopy" });
			else if (said === "changed" || said === "unclear") stayed.push({ path: nameAs(path), why: said });
			if (isLost || said !== "back" || before === "?") continue;
			if (!own) files.set(nameOf(path), before);
			else copies.push({ turn: turns.length, path, copy: before && "copy" in before ? before.copy ?? null : null,
				...(before && "copy" in before && { mode: before.mode }) });
		}
		if (stuck.length && !one) throw new Error(`Another program has these open, or they can't be read: ${some(stuck)}. Nothing goes back before that is closed.`);
		// Too large, too many or not to be read, and changed since then: of how it was nobody has anything.
		const looked = new Set(paths.map(spelled));
		for (const name of one ? [] : taken?.left ?? []) {
			const path = join(repository?.top ?? "", name);
			const found = looked.has(spelled(path)) ? undefined : entryAt(path);
			if (found && Math.max(found.mtimeMs, found.birthtimeMs) >= turns[first].began) stayed.push({ path: nameAs(path), why: "noCopy" });
		}
		const goes = new Set([...[...files].filter(([, side]) => !side).map(([name]) => join(repository?.top ?? "", name)),
			...copies.filter(({ copy }) => !copy).map(({ path }) => path)]);
		// Nor is a file written where a folder has come with files of others in it, or below what is a file now.
		const known = new Map<string, boolean>();
		const isBelowFile = (folder: string): boolean => {
			const found = known.get(folder) ?? upFrom(folder).some((above) => !goes.has(above) && entryAt(above)?.isDirectory() === false);
			known.set(folder, found);
			return found;
		};
		const isBlocked = (path: string) => isBelowFile(dirname(path))
			|| (entryAt(path)?.isDirectory() === true && readdirSync(path, { recursive: true, withFileTypes: true })
				.some((one) => !one.isDirectory() && !goes.has(join(one.parentPath, one.name))));
		const blocked = new Set([...[...files].filter(([, side]) => side).map(([name]) => join(repository?.top ?? "", name)),
			...copies.filter(({ copy }) => copy).map(({ path }) => path)].filter(isBlocked));
		for (const path of blocked) {
			files.delete(nameOf(path));
			stayed.push({ path: nameAs(path), why: "changed" });
		}
		copies = copies.filter(({ path }) => !blocked.has(path));
		const later = one !== undefined && (steps.get(paths[0])?.length ?? 0) > 1;
		if (one) {
			outcome = stuck.length ? "held" : blocked.size ? "changed" : outcome;
			if (!one.does || !["back", "goes"].includes(outcome)) return { stayed, changed: [], mark: "", outcome, later };
		}
		const time = Date.now();
		const turn: Turn = { item: null, began: time, ended: time, by: process.pid, from: taken?.tree ?? null,
			to: repository && taken ? await this.treeOf(session, repository, taken.tree, files) : null,
			out: taken && this.list(session.id, taken.out), turned: taken && this.list(session.id, taken.turned), plain: !taken, alone: true, part: "open" };
		const own = copies.map(({ path, copy }): Before => ({ ...this.changes.copyOf(session.id, turns.length, path),
			after: copy && print(this.changes.content(session.id, copy)), ...(copy && { goal: copy }) }));
		const mark = turns.length;
		if (how === "look") return { stayed, changed: await this.changesOf(session, [...turns, turn], mark, true, own), mark: "", outcome, later };
		if (!one) turn.was = how === "mend" ? turns[first].was ?? null : state.undo;
		// One Undo is for all that it took to get through: what a try left halfway is nobody's wish.
		if (!one && how === "do" && (state.undo === null || !isHalf(state))) state.undo = mark;
		turns.push(turn);
		this.changes.add(session.id, own);
		this.save(session.id, state);
		let failed: Error | null = null;
		const tries = (run: () => void) => {
			try {
				run();
			} catch (error) {
				failed ??= error as Error;
			}
		};
		const rules = (are: boolean) => copies.filter(({ path }) => isRule(slashes(path)) === are)
			.forEach((one) => tries(() => (one.copy ? this.changes.restore(session.id, one) : this.remove(session, one.path))));
		rules(true);
		if (taken && repository && turn.to) await this.put(session, repository, taken.tree, turn.to, pointers, tries).catch((error) => {
			failed ??= error;
		});
		rules(false);
		if (failed) stuck.push(...await this.settle(session, state, repository, true));
		if (!stuck.length) delete turn.part;
		this.save(session.id, state);
		if (stuck.length) throw new Error(`Another program has these open, or they can't be written: ${some(stuck)}${failed ? ` (${(failed as Error).message.split("\n")[0]})` : ""}.`);
		return { stayed, changed: await this.changesOf(session, turns, mark, true).catch(() => []), mark: String(mark), outcome, later };
	}

	/** All files or none: what fails in the middle is put back at once. */
	private async whole(session: SessionInfo, state: State, first: number): Promise<Restored> {
		const at = state.turns.length;
		try {
			return await this.back(session, state, first, "do");
		} catch (error) {
			if (!state.turns[at]) throw error; // It hadn't begun.
			await this.mend(session, state, at).catch((other) => {
				throw new Error(`${reason(error)} Some files went back, and can't be as they were yet: ${reason(other)}`);
			});
			throw new Error(`Nothing was taken back. ${reason(error)}`);
		}
	}

	/** As it was before this restore or undo began. */
	private async mend(session: SessionInfo, state: State, first: number): Promise<Restored> {
		const { was = null } = state.turns[first];
		const done = await this.back(session, state, first, "mend");
		state.undo = was;
		this.save(session.id, state);
		return done;
	}

	/** The turn of this message; -1 when there is no copy from before it. */
	private placeOf(session: SessionInfo, { turns }: State, item: number): number {
		const first = turns.findLastIndex((turn) => turn.item === item);
		return first >= 0 && (turns[first].from || this.changes.since(session.id, first).length) ? first : -1;
	}

	private atRest = <Result>(session: SessionInfo, run: (state: State) => Promise<Result>): Promise<Result> => this.alone(session.id, async () => {
		await this.close(session).catch(() => {});
		return run(this.state(session.id));
	});

	look = (session: SessionInfo, item: number | null): Promise<Omit<Restored, "mark"> | null> => this.atRest(session, async (state) => {
		const first = item === null ? state.undo ?? -1 : this.placeOf(session, state, item);
		if (first < 0) return null;
		const { stayed, changed } = await this.back(session, state, first, "look");
		return { stayed, changed };
	});

	restore = (session: SessionInfo, item: number): Promise<Restored | null> => this.atRest(session, async (state) => {
		const first = this.placeOf(session, state, item);
		return first < 0 ? null : this.whole(session, state, first);
	});

	undo = (session: SessionInfo, since?: number): Promise<Restored | null> => this.atRest(session, async (state) => {
		if (since !== undefined) {
			const first = state.turns.findIndex(({ was, began }) => was !== undefined && began >= since);
			return first < 0 ? null : this.mend(session, state, first);
		}
		if (state.undo === null) throw new Error("There is no restore to take back.");
		return isHalf(state) ? this.mend(session, state, state.undo) : this.whole(session, state, state.undo);
	});

	begin = async (folder: string): Promise<void> => void (this.host?.setting("checkpoints.on") !== false && await beginIn(folder));
	clear = clearIn;

	bringBack(session: SessionInfo, from: number | string, name: string, does: boolean): Promise<WayBack & { mark?: string }> {
		return this.alone(session.id, async () => {
			const no = (says: string, change = "") => ({ can: false, says, change });
			const state = this.state(session.id);
			const last = state.turns.at(-1);
			if (this.open.has(session.id) || (last?.ended === null && last.by !== process.pid && isAlive(last.by))) return no("The session works just now. Stop it, or wait until it is through.");
			const path = pathOf(session.folder, name);
			const itself = itselfAt(path);
			let change = "";
			try {
				// It came out of the bin, and goes there again.
				if (from === BIN) {
					if (!entryAt(itself)) return no("It isn't there any more.");
					const why = this.trash && this.host ? neverDeleted(itself, { session, host: this.host }) ?? await this.trash.refuses(itself) : "there is none";
					if (why) return no(`It can't go into the recycle bin: ${why}.`);
					if (does) await this.trash?.take(itself);
					return { can: true, says: "It goes into the recycle bin again.", change };
				}
				const first = typeof from === "number" ? state.turns.findLastIndex(({ item }) => item === from) : /^\d+$/.test(from) ? Number(from) : -1;
				const turn = state.turns[first];
				if (!turn) return no(WHY.none);
				const real = realPath(path);
				change = await this.changeIn(session, state.turns, first, real);
				const { outcome, later, mark } = await this.back(session, state, first, "do", { path: real, does });
				const when = typeof from === "number" ? `your message of ${timeOf(turn.began)}` : `the restore of ${timeOf(turn.began)}`;
				if (outcome === "back" || outcome === "goes") return { can: true, change, ...(does && { mark }),
					says: `${outcome === "back" ? `Back to before ${when}.` : `It goes, as it wasn't there before ${when}.`}${later ? " Its later changes go too." : ""}` };
				// A folder, or too large for a copy: only the bin has it.
				const found = outcome === "none" && !entryAt(itself) ? await this.trash?.find(itself, turn.began) : null;
				if (!found) return no(WHY[outcome], change);
				if (does) found();
				return { can: true, says: "Back out of the recycle bin.", change, ...(does && { mark: BIN }) };
			} catch (error) {
				return no(`${reason(error).replace(/^./, (sign) => sign.toUpperCase()).replace(/\.$/, "")}.`, change);
			}
		});
	}

	/** What one turn did to a file, as a unified diff; empty when that isn't known. */
	private async changeIn(session: SessionInfo, turns: Turn[], at: number, path: string): Promise<string> {
		const repository = turns[at].from ? await this.repository(session) : null;
		const step = [...await this.steps(session, repository, turns.slice(0, at + 1), at, null)].find(([one]) => spelled(one) === spelled(path))?.[1][0];
		if (!step) return "";
		let [before, after] = await this.textsOf(session, path, step);
		const next = turns.slice(at + 1).find(({ from }) => from)?.from;
		if (after === undefined && repository && next && step.after && step.after !== "?" && "print" in step.after) {
			// What a tool made of it may be in the next message's tree.
			const [id] = await this.objects(repository, [`${next}:${slashes(relative(repository.top, path))}`]);
			const bytes = id && (await this.contents(repository, [id])).get(id);
			if (bytes && print(bytes) === step.after.print) after = decode(bytes)?.text;
		}
		return before === undefined || after === undefined ? "" : diffOf(before ?? "", after ?? "");
	}

	/** Both sides as texts. Null: it wasn't there; undefined: nobody knows, or it is none. */
	private textsOf = (session: SessionInfo, path: string, { before, after }: Pick<Step, "before" | "after">) => Promise.all([before, after].map(async (side) => {
		if (side === null) return null;
		// Of what a tool wrote only the print is kept: what stands there now may be another.
		if (side === "?" || (!("id" in side) && !side.copy && printOf(path) !== side.print)) return undefined;
		const bytes = await this.content(session, path, side);
		return (bytes && decode(bytes)?.text) ?? undefined;
	}));

	changedIn(session: SessionInfo, item: number): Promise<Changed[] | null> {
		return this.alone(session.id, async () => {
			const { turns } = this.state(session.id);
			const at = turns.findLastIndex((turn) => turn.item === item);
			const turn = turns[at];
			if (!turn || this.open.get(session.id) === at) return null;
			if (turn.plain) return [];
			return turn.from && turn.to && turn.alone ? this.changesOf(session, turns, at, false) : null;
		});
	}

	/** What a turn changed, for the history. `all`: also what the tools have told themselves, and what has only other line ends. */
	private async changesOf(session: SessionInfo, turns: Turn[], at: number, all: boolean, more: Before[] = []): Promise<Changed[]> {
		const repository = turns[at].from ? await this.repository(session) : null;
		const steps = [...await this.steps(session, repository, turns.slice(0, at + 1), at, null, more)].map(([path, [step]]) => ({ path, ...step })).filter(({ sure }) => sure);
		const told = new Map(all ? [] : this.changes.of(session.id).filter(({ turn, after }) => turn === at && after !== undefined).map(({ path, after }) => [spelled(realPath(path)), after]));
		const asked = steps.filter(({ path, after }) => told.has(spelled(path)) && after && after !== "?" && "id" in after).map(({ after }) => (after as { id: string }).id);
		const prints = new Map(repository && asked.length ? [...await this.contents(repository, asked)].map(([id, bytes]) => [id, print(bytes)]) : []);
		// A command may have gone on with what a tool wrote: that is there without its lines.
		const isTold = ({ path, after, own }: (typeof steps)[number]) => {
			const tool = told.get(spelled(path));
			return !all && (own || (tool !== undefined && tool !== "?" && isSame(after, tool === null ? null : { print: tool }, prints)));
		};
		const rows = await this.counted(session, repository, steps.filter((step) => !isTold(step)), all);
		return Promise.all(rows.map(async ({ path, before, after, added, removed }): Promise<Changed> => {
			const [one, two] = added === null ? await this.textsOf(session, path, { before, after }) : [];
			const size = told.has(spelled(path)) ? { added: 0, removed: 0 } : added !== null ? { added, removed: removed ?? 0 }
				: one === undefined || two === undefined ? { added: 0, removed: 0 } : sizeOf(compare(linesOf(one ?? ""), linesOf(two ?? "")));
			return { ...kindOf(path, session, this.host?.data ?? this.folder), state: before === null ? "new" : after === null ? "gone" : "changed", ...size, kept: before !== "?" };
		}));
	}

	async forget(session: string): Promise<void> {
		await this.alone(session, async () => rmSync(join(this.folder, session), { recursive: true, force: true }));
		for (const map of [this.running, this.open]) map.delete(session);
		this.changes.forget(session);
	}

	/** What the session changed, by whole paths: each file before its first change and after its last one. */
	changed(session: SessionInfo): Promise<{ path: string; before: Side; after: Side; added: number | null; removed: number | null }[]> {
		return this.alone(session.id, async () => {
			const state = this.state(session.id);
			const { turns } = state;
			const repository = turns.some(({ from }) => from) ? await this.repository(session) : null;
			await this.settle(session, state, repository);
			const running = turns[this.open.get(session.id) ?? -1];
			const last = turns.at(-1);
			const now = repository && last?.from && !last.to && !last.plain ? (await this.take(session, repository)).tree : null;
			if (running?.from && now) [running.to, running.alone] = [now, running.alone && !this.isCrowded(session, running.began)];
			const steps = await this.steps(session, repository, turns, 0, now);
			const rows = [...steps].map(([path, all]) => ({ path, all: all.filter(({ sure }) => sure) })).filter(({ all }) => all.length)
				.map(({ path, all }) => ({ path, before: all[0].before, after: all[all.length - 1].after }));
			return this.counted(session, repository, rows);
		});
	}

	/** With their lines, where git has both sides, and unless it is for `all`, without those that differ in nothing but line ends. */
	private async counted(session: SessionInfo, repository: Repository | null, rows: { path: string; before: Side; after: Side }[], all = false) {
		const isGits = (side: Side) => side === null || (side !== "?" && "id" in side);
		const both = new Set(repository ? rows.filter(({ before, after }) => isGits(before) && isGits(after)) : []);
		const sizes = new Map<string, [string, string]>();
		if (repository && both.size) {
			const trees: string[] = [];
			for (const side of ["before", "after"] as const) trees.push(await this.treeOf(session, repository, null,
				new Map([...both].filter((row) => row[side]).map((row) => [slashes(relative(repository.top, row.path)), row[side]]))));
			for (const line of names(await this.need(repository, ["diff-tree", "-r", "-z", "--no-renames", "--ignore-cr-at-eol", "--numstat", ...trees]))) {
				const [added, removed, ...name] = line.split("\t");
				sizes.set(name.join("\t"), [added, removed]);
			}
		}
		return rows.flatMap(({ path, before, after }) => {
			const row = { path, before, after };
			if (!isGits(before) || !isGits(after) || !repository) return { ...row, added: null, removed: null };
			const size = sizes.get(slashes(relative(repository.top, path)));
			if (!all && (!size || (before && after && size.join() === "0,0"))) return [];
			return { ...row, added: Number(size?.[0]) || 0, removed: Number(size?.[1]) || 0 };
		});
	}

	/** The bytes of one side; null when it isn't there. What the tools wrote has no copy of its own: it is what stands there. */
	async content(session: SessionInfo, path: string, side: Side): Promise<Buffer | null> {
		if (side === null) return null;
		if (side !== "?" && "id" in side) {
			const repository = await this.repository(session);
			return (repository && (await this.contents(repository, [side.id])).get(side.id)) ?? null;
		}
		if (side !== "?" && side.copy) return this.changes.content(session.id, side.copy);
		return foundAt(path)?.isFile() ? readFileSync(path) : null;
	}
}
