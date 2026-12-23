/** The project's files before each message, as git trees with an index and a store of the session's own: the user's index, commits and
 * hooks are never touched. What git doesn't hold is put back from the copies that `changes` keeps. */

import { copyFileSync, existsSync, mkdirSync, readFileSync, rmdirSync, rmSync, statSync, writeFileSync } from "node:fs";
import { dirname, isAbsolute, join, relative } from "node:path";
import type { Checkpoints, Host, SessionInfo } from "../api";
import { count } from "./args";
import type { Before, Changes } from "./changes";
import { isFar, isInside, realPath, shown, slashes, upFrom } from "./files";
import { ask, git, type Answer } from "./git";
import type { Copies } from "./losses";
import { set } from "./words";

/** So many files go into one pack: a file for each is some ms of a virus scanner's time. */
const PACKED = 50;
/** Git's name of a folder without files, by the kind of its names. */
const NOTHING: Record<string, string> = {
	sha1: "4b825dc642cb6eb9a060e54bf8d69288fbee4904", sha256: "6ef19b41225c5369f1c104d45d8d85efa9b057b53b14b4b9b939dd74decc5321",
};
const LARGE = 100 * 2 ** 20;
const MOST_NEW = 20_000; // Git takes one in about a ms.
const MOST_BYTES = 2 ** 30;
/** What a build makes again: git ignores it, and nobody misses it. */
const BUILT = set("target dist build out node_modules __pycache__ .next coverage");

interface State {
	trees: Record<string, string>; // By the message's number.
	undo: { tree: string | null; copies: Before[] } | null;
	told: string[]; // What the user was told: once is enough.
}
interface Repository {
	top: string;
	index: string; // The user's own.
	/** Settings and environment that leave every byte as it is: no line ends turned, no filter's program run. */
	exact: { settings: string[]; env: Record<string, string> };
	env: Record<string, string>;
	how?: string[]; // More settings.
}

const exactly = (repository: Repository): Repository =>
	({ ...repository, env: { ...repository.env, ...repository.exact.env }, how: repository.exact.settings });
const plain = (bytes: Buffer) => bytes.toString("latin1").replaceAll("\r", "");
const names = (answer: Answer) => answer.out.toString().split("\0").filter(Boolean);

export class OwnCheckpoints implements Checkpoints, Copies {
	host: Host | null = null;
	private readonly running = new Map<string, Promise<unknown>>();

	constructor(private readonly folder: string, private readonly changes: Changes) {}

	/** One after the other in a session, as they share an index. */
	private alone<Result>(session: string, run: () => Promise<Result>): Promise<Result> {
		const result = (this.running.get(session) ?? Promise.resolve()).then(run, run);
		this.running.set(session, result.catch(() => {}));
		return result;
	}

	private file = (session: string, name: string) => join(this.folder, session, name);
	state(session: string): State {
		const file = this.file(session, "state.json");
		return existsSync(file) ? (JSON.parse(readFileSync(file, "utf8")) as State) : { trees: {}, undo: null, told: [] };
	}
	private save(session: string, state: State): void {
		mkdirSync(join(this.folder, session), { recursive: true });
		writeFileSync(this.file(session, "state.json"), JSON.stringify(state));
	}

	/** Null: the folder is in no repository, git isn't there, or the user wants no checkpoints. */
	async repository({ id, folder }: SessionInfo): Promise<Repository | null> {
		if (isFar(folder) || this.host?.setting("checkpoints.on") === false) return null;
		const asked = await ask(folder, "rev-parse", "--show-toplevel", "--git-path", "objects", "--git-path", "index",
			"--show-object-format");
		const [top, objects, index, format] = asked?.trim().split("\n") ?? [];
		if (!top || !objects) return null;
		const whole = (path: string) => (isAbsolute(path) ? path : join(folder, path));
		mkdirSync(this.file(id, "objects"), { recursive: true });
		return {
			top: realPath(top),
			index: whole(index),
			exact: { settings: ["-c", "core.autocrlf=false"], env: { GIT_ATTR_SOURCE: NOTHING[format] ?? NOTHING.sha1 } },
			env: {
				GIT_INDEX_FILE: this.file(id, "index"), GIT_OBJECT_DIRECTORY: this.file(id, "objects"),
				GIT_ALTERNATE_OBJECT_DIRECTORIES: whole(objects),
			},
		};
	}

	private async run({ top, env, how = [] }: Repository, args: string[], input?: string, signal?: AbortSignal): Promise<Answer> {
		const settings = ["-c", "core.safecrlf=false", "-c", "core.longpaths=true", "-c", "core.quotePath=false", "-c",
			"core.splitIndex=false", "-c", "advice.addEmbeddedRepo=false"];
		return git(top, [...settings, ...how, ...args], { env, input, signal, seconds: 300 });
	}
	private async need(repository: Repository, args: string[], input?: string, signal?: AbortSignal): Promise<Answer> {
		const answer = await this.run(repository, args, input, signal);
		if (!answer.ok) throw new Error(answer.error.split("\n").slice(-3).join(" ") || `git ${args[0]} failed`);
		return answer;
	}

	/** All files as they are now, as a tree, and what is left out of it. */
	private async take(session: SessionInfo, repository: Repository, signal?: AbortSignal, again = true): Promise<{ tree: string;
		left: string[] }> {
		const index = this.file(session.id, "index");
		rmSync(`${index}.lock`, { force: true }); // Of a run that was killed: nobody else uses this index.
		try {
			if (!existsSync(index)) {
				// The user's own knows the time of every file, so that only what is new has to be read.
				if (existsSync(repository.index)) copyFileSync(repository.index, index);
				else await this.run(repository, ["read-tree", "HEAD"]); // Without a commit it stays empty.
			}
			const exact = exactly(repository);
			const listed = names(await this.need(exact, ["ls-files", "-z", "--modified", "--others", "--exclude-standard"], undefined,
				signal));
			const left = new Set<string>();
			let [all, bytes] = [0, 0];
			const paths = [...new Set(listed)].filter((name) => {
				const found = statSync(join(repository.top, name), { throwIfNoEntry: false });
				// Another repository in this one has its own history.
				if (found?.isDirectory()) return false;
				if (!found || (found.size <= LARGE && ++all <= MOST_NEW && (bytes += found.size) <= MOST_BYTES)) return true;
				left.add(name);
				return false;
			});
			if (paths.length) {
				const [input, each] = [paths.join("\0"), ["add", "-A", "--ignore-errors", "--pathspec-from-file=-", "--pathspec-file-nul"]];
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
				left: [...left] };
		} catch (error) {
			if (signal?.aborted || !again) throw error;
			rmSync(index, { force: true }); // It may be damaged. From the user's own once more.
			return this.take(session, repository, signal, false);
		}
	}

	make(session: SessionInfo, item: number, signal: AbortSignal): Promise<string | null> {
		return this.alone(session.id, async () => {
			this.changes.begin(session.id, item);
			if (this.host?.setting("checkpoints.on") === false) return null;
			const state = this.state(session.id);
			delete state.trees[item];
			let said: string | null = "There is no git repository here, so a restore brings back only files that Arbor's own tools changed.";
			try {
				const repository = await this.repository(session);
				if (repository) {
					const { tree, left } = await this.take(session, repository, signal);
					state.trees[item] = tree;
					said = left.length ? `Not in the checkpoints, as they are too large or can't be read: ${left.slice(0, 5).join(", ")}${left.length > 5 ? ` and ${count(left.length - 5, "other")}` : ""}.` : null;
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

	now(session: SessionInfo, paths: string[], signal: AbortSignal): Promise<string> {
		return this.alone(session.id, async () => {
			const repository = await this.repository(session);
			if (!repository) throw new Error("there is no git repository here");
			const { tree, left } = await this.take(session, repository, signal);
			const wanted = paths.map((path) => slashes(relative(repository.top, realPath(path))));
			const missing = left.filter((name) => wanted.some((one) => !one || name === one || name.startsWith(`${one}/`)));
			if (missing.length) throw new Error(`${missing.slice(0, 3).join(", ")}${missing.length > 3 ? ` and ${count(missing.length - 3, "other")}` : ""} can't be read, or there is too much that is new for one checkpoint`);
			return `The files as they were before it are in git's tree ${tree}, with GIT_ALTERNATE_OBJECT_DIRECTORIES=${slashes(repository.env.GIT_OBJECT_DIRECTORY)}: git restore --source=<tree> -- <file>`;
		});
	}

	async without(session: SessionInfo, paths: string[]): Promise<(string | null)[]> {
		const repository = paths.length ? await this.repository(session).catch(() => null) : null;
		if (!repository) return paths.map(() => "no checkpoint can be made here");
		return Promise.all(paths.map(async (path) => {
			const real = realPath(path);
			if (!isInside(repository.top, real)) return "it is outside the project";
			const isOther = (folder: string) => folder !== repository.top && isInside(repository.top, folder) && existsSync(join(folder, ".git"));
			if (upFrom(dirname(real)).some(isOther)) return "it is in another repository";
			const name = slashes(relative(repository.top, real));
			const isBuilt = (name: string) => name.split("/").some((part) => BUILT.has(part));
			const list = (...more: string[]) => this.need({ ...repository, env: {} },
				["ls-files", "-z", ...more, "--", name || "."]).then(names);
			const lists = await Promise.all([list("--others", "--ignored", "--exclude-standard", "--directory"),
				list("--others", "--exclude-standard"), list("--stage")]).catch(() => null);
			if (!lists) return "git can't say what is in it";
			const [ignored, fresh, known] = lists;
			const lost = ignored.find((one) => !isBuilt(one));
			if (lost) return lost.replace(/\/$/, "") === name ? "git ignores it" : `git ignores ${lost}`;
			// 160000: a submodule, of which git holds only a commit's name.
			if (fresh.some((one) => one.endsWith("/")) || known.some((one) => one.startsWith("160000 "))) return "there is another repository in it";
			const files = statSync(real, { throwIfNoEntry: false })?.isFile() ? [name] : fresh;
			const large = files.find((one) => (statSync(join(repository.top, one), { throwIfNoEntry: false })?.size ?? 0) > LARGE);
			return large ? `${large} is too large for a checkpoint` : null;
		}));
	}

	/** Makes the session's folder as a tree has it. Files that are in neither stay. */
	private async put(session: SessionInfo, repository: Repository, from: string, to: string): Promise<void> {
		const { top } = repository;
		const own = relative(top, realPath(session.folder)) || ".";
		const changed = names(await this.need(repository, ["diff-tree", "-r", "-z", "--no-renames", from, to, "--", slashes(own)]));
		const gone: string[] = [];
		const back: { id: string; name: string }[] = [];
		for (let at = 0; at + 1 < changed.length; at += 2) {
			const [, , , id, state] = changed[at].split(" ");
			if (state === "D") gone.push(changed[at + 1]);
			else back.push({ id, name: changed[at + 1] });
		}
		await this.need(repository, ["read-tree", "-m", "-i", to]);
		for (const name of gone) {
			rmSync(join(top, name), { force: true });
			for (let folder = dirname(join(top, name)); folder !== realPath(session.folder) && isInside(session.folder, folder);
				folder = dirname(folder)) {
				try {
					rmdirSync(folder);
				} catch {
					break; // Something else is in it.
				}
			}
		}
		if (!back.length) return;
		// Files of our own store are there as they were. The user's store has them as git turned them, so git turns them back.
		const alone = { ...repository, env: { ...repository.env, GIT_ALTERNATE_OBJECT_DIRECTORIES: "" } };
		const found = (await this.need(alone, ["cat-file", "--batch-check"],
			back.map(({ id }) => `${id}\n`).join(""))).out.toString().split("\n");
		const isOwn = (at: number) => !found[at].endsWith("missing");
		for (const [how, some] of [[exactly(repository), back.filter((_, at) => isOwn(at))],
			[repository, back.filter((_, at) => !isOwn(at))]] as const) {
			if (some.length) await this.need(how, ["checkout-index", "-f", "-u", "-z", "--stdin"],
				some.map(({ name }) => name).join("\0"));
		}
	}

	/** `save` gets the way back before anything is changed: it may fail halfway. */
	private async swap(session: SessionInfo, tree: string | null, copies: Before[], save: (undo: State["undo"]) => void): Promise<void> {
		const repository = tree ? await this.repository(session) : null;
		if (tree && !repository) throw new Error("The project's git repository isn't there any more.");
		if (!repository || !tree) {
			save({ tree: null, copies: this.changes.now(session.id, copies) });
			return this.changes.restore(session.id, copies);
		}
		if (!(await this.run(repository, ["rev-parse", "--verify", "--quiet",
			`${tree}^{tree}`])).ok) throw new Error("The copy of the files is damaged, so nothing was changed.");
		const now = (await this.take(session, repository)).tree;
		save({ tree: now, copies: this.changes.now(session.id, copies) });
		await this.put(session, repository, now, tree);
		// Git may turn a file's line ends. Our own copy has them as they were; else it counts only for what no tree holds.
		const held = await this.held(repository, [now, tree], copies.map(({ path }) => path));
		const isSame = ({ path, copy }: Before) =>
			copy !== null && existsSync(path) && plain(readFileSync(path)) === plain(this.changes.content(session.id, copy));
		this.changes.restore(session.id, copies.filter((one, at) => !held[at] || isSame(one)));
	}

	/** Which of these paths are files in one of the trees. They go by git's input: there may be more than fit in a command line. */
	private async held(repository: Repository, trees: string[], paths: string[]): Promise<boolean[]> {
		const { top } = repository;
		const real = paths.map(realPath);
		const inside = real.filter((path) => isInside(top, path) && !path.includes("\n"));
		const asked = inside.flatMap((path) => trees.map((tree) => `${tree}:${slashes(relative(top, path))}\n`));
		const answer = await this.need(repository, ["cat-file", "--batch-check"], asked.join(""));
		const rows = answer.out.toString().split("\n");
		const found = new Set(inside.filter((_, at) => trees.some((_, n) => / blob \d+$/.test(rows[at * trees.length + n]))));
		return real.map((path) => found.has(path));
	}

	restore(session: SessionInfo, item: number): Promise<void> {
		return this.alone(session.id, async () => {
			const state = this.state(session.id);
			const copies = this.changes.since(session.id, item);
			const tree = state.trees[item] ?? null;
			if (!tree && !copies.length) throw new Error("There is no copy of the files from before this message.");
			await this.swap(session, tree, copies, (undo) => this.save(session.id, { ...state, undo }));
		});
	}

	undo(session: SessionInfo): Promise<void> {
		return this.alone(session.id, async () => {
			const state = this.state(session.id);
			if (!state.undo) throw new Error("There is no restore to take back.");
			await this.swap(session, state.undo.tree, state.undo.copies, () => {}); // Until it is through, it can be tried again.
			state.undo = null;
			this.save(session.id, state);
		});
	}

	async forget(session: string): Promise<void> {
		await this.alone(session, async () => rmSync(join(this.folder, session), { recursive: true, force: true }));
		this.running.delete(session);
		this.changes.forget(session);
	}

	/** What is different from before the session's first message: paths from the folder's repository on, with their first tree. */
	changed(session: SessionInfo): Promise<{ top: string; tree: string;
		rows: { path: string; state: string; added: number; removed: number }[] } | null> {
		return this.alone(session.id, async () => {
			const [first] = Object.entries(this.state(session.id).trees).sort(([a], [b]) => Number(a) - Number(b));
			const repository = first ? await this.repository(session) : null;
			if (!repository) return null;
			const now = (await this.take(session, repository)).tree;
			const what = ["diff-tree", "-r", "-z", "--no-renames", "--ignore-cr-at-eol"];
			const [states, sizes] = await Promise.all(["--name-status", "--numstat"]
				.map(async (how) => names(await this.need(repository, [...what, how, first[1], now]))));
			const stateOf = new Map(states.flatMap((state, at) => (at % 2 ? [] : [[states[at + 1], state]])));
			const rows = sizes.map((line) => {
				const [added, removed, ...rest] = line.split("\t");
				const path = rest.join("\t");
				return { path, state: stateOf.get(path) ?? "M", added: Number(added) || 0, removed: Number(removed) || 0,
					isSame: added === "0" && removed === "0" };
			}).filter(({ state, isSame }) => state !== "M" || !isSame);
			return { top: repository.top, tree: first[1], rows };
		});
	}

	/** A file as the first tree has it; null when it isn't there. */
	async first(session: SessionInfo, path: string): Promise<Buffer | null> {
		const [first] = Object.entries(this.state(session.id).trees).sort(([a], [b]) => Number(a) - Number(b));
		const repository = first ? await this.repository(session) : null;
		if (!repository || !isInside(repository.top, realPath(path))) return null;
		const answer = await this.run(repository,
			["cat-file", "blob", `${first[1]}:${slashes(shown(repository.top, realPath(path)))}`]);
		return answer.ok ? answer.out : null;
	}
}
