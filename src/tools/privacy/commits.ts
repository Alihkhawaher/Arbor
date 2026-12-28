/** What a push, a release or a package takes out of a project: the lines that are new in its commits, their messages, and files by their name alone. */

import { readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { onWindows } from "../files";
import { ask, git, programAt, runProgram } from "../git";
import type { Finder, Found } from "./finder";
import { badFile, isMedia } from "./shapes";

/** Something private by its place. `file`: from the repository's top, with "/"; null: a message. `line` 0: the file itself. `commit`: empty for a file of the folder. */
export interface Row extends Found { file: string | null; commit: string }
/** What of a folder isn't committed: all of it, what git knows, what is staged, or that and these files. */
export type Open = "all" | "tracked" | "staged" | string[];

export const ALL = ["--branches", "--tags", "--remotes"];
const LARGEST = 16 * 2 ** 20; // A larger file that is no text is a film or a program.
const PART = 2 ** 20; // So much is looked through at once: other work goes on in between.
const AT_ONCE = 50; // Commits.
/** Whatever the user's settings of git say. */
const QUOTES = ["--literal-pathspecs", "-c", "core.quotePath=false"];
const DIFF = ["--src-prefix=a/", "--dst-prefix=b/", "--no-color", "--no-ext-diff", "--no-textconv", "--no-renames", "--submodule=short", "--inter-hunk-context=0", "-U0"];

/** What git gives; fails with its reason. */
export async function need(folder: string, args: string[], more: Parameters<typeof git>[2] = {}): Promise<Buffer> {
	const answer = await git(folder, args, { seconds: 600, ...more });
	if (!answer.ok) throw new Error(answer.error.split("\n")[0] || `git ${args.find((arg) => /^[a-z]/.test(arg) && !arg.includes("="))} failed`);
	return answer.out;
}
const listed = (out: Buffer) => out.toString().split("\0").filter(Boolean);

/** A name as git prints it: in quotes when it has odd signs. */
export function nameOf(printed: string): string {
	const name = printed.replace(/[\t\r]+$/, "");
	return /^".*"$/s.test(name) ? name.slice(1, -1).replace(/\\(?:([0-7]{3})|(.))/g, (_, code, sign) =>
		(code ? String.fromCharCode(Number.parseInt(code, 8)) : ({ t: "\t", n: "\n", r: "\r" } as Record<string, string>)[sign] ?? sign)) : name;
}

class Reader {
	readonly rows: Row[] = [];
	/** What git takes for no text. */
	others: { commit: string; file: string }[] = [];
	commit = "";
	file: string | null = null;
	private readonly seen = new Set<string>();
	private lines: string[] = [];
	private size = 0;
	/** From which of `lines` on the file's own lines begin. */
	private starts: [at: number, line: number][] = [];
	private rested = Date.now();

	constructor(private readonly finder: Finder) {}

	put(found: Found): void {
		// The same in a later commit, or moved within the file: once is enough to see it.
		const key = JSON.stringify([found.what, found.value, this.file]);
		if (!this.seen.has(key)) this.rows.push({ ...found, file: this.file, commit: this.commit });
		this.seen.add(key);
	}

	byName(): void {
		const what = this.file && badFile(this.file);
		if (what) this.put({ what, personal: false, line: 0, value: this.file as string, raw: "" });
	}

	private begin = (line: number) => this.starts.push([this.lines.length, line]);
	private lineOf(at: number): number {
		const [from, line] = this.starts.findLast(([from]) => from <= at) ?? [0, 1];
		return line + at - from;
	}

	private add(text: string): void {
		this.lines.push(text);
		this.size += text.length;
	}

	private async flush(): Promise<void> {
		if (this.lines.length) for (const found of await this.finder.look(this.lines.join("\n"))) this.put({ ...found, line: this.lineOf(found.line - 1) });
		[this.lines, this.starts, this.size] = [[], [], 0];
		if (Date.now() - this.rested > 30) await new Promise((resolve) => setImmediate(resolve));
		this.rested = Date.now();
	}

	/** What `git log` or `git diff` says, without lines around the new ones. A line of a file has its sign before it, so none passes for git's own. */
	async read(out: Buffer): Promise<void> {
		let [isMessage, isNew, olds] = [false, false, 0]; // `olds`: how many files a hunk compares with, more than one in a merge.
		for (let from = 0, to = 0; from < out.length; from = to + 1) {
			to = out.indexOf(10, from);
			if (to < 0) to = out.length;
			const line = out.toString("utf8", from, to);
			if (line.startsWith("\x01commit ")) {
				await this.flush();
				[this.commit, this.file, isMessage, olds] = [line.slice(8).trim(), null, true, 0];
			} else if (isMessage) {
				if (line.startsWith("\x01diff")) await this.flush();
				else this.add(line);
				isMessage = !line.startsWith("\x01diff");
			} else if (line.startsWith("diff --")) {
				await this.flush();
				[this.file, isNew, olds] = [null, false, 0];
			} else if (line.startsWith("@@")) {
				olds = /^@+/.exec(line)![0].length - 1;
				this.begin(Number(/ \+(\d+)/.exec(line)?.[1] ?? 1));
			} else if (olds) {
				if (!line.startsWith("+".repeat(olds))) continue;
				this.add(line.slice(olds));
				if (this.size < PART) continue;
				const next = this.lineOf(this.lines.length);
				await this.flush();
				this.begin(next);
			} else if (line.startsWith("new file mode ")) isNew = true;
			else {
				const [, text, other] = /^(?:\+\+\+ ("?b\/.*)|Binary files .*? and ("?b\/.*) differ)$/.exec(line) ?? [];
				if (!text && !other) continue;
				this.file = nameOf(text ?? other).slice(2);
				if (isNew) this.byName();
				if (other && !isMedia(this.file)) this.others.push({ commit: this.commit, file: this.file });
			}
		}
		await this.flush();
	}

	/** Files as they lie in the folder. */
	async readFiles(top: string, files: string[], signal: AbortSignal): Promise<void> {
		this.commit = "";
		for (const file of files) {
			signal.throwIfAborted();
			this.file = file.replaceAll("\\", "/");
			this.byName();
			const about = statSync(join(top, file), { throwIfNoEntry: false });
			if (!about?.isFile() || about.size > LARGEST || isMedia(file)) continue;
			for (const found of await this.finder.lookIn(readFileSync(join(top, file)))) this.put(found);
			await this.flush();
		}
	}

	/** Text with two bytes for each sign, databases, programs, out of the commits. */
	async readOthers(top: string, signal: AbortSignal): Promise<void> {
		const others = this.others.splice(0).filter(({ file }) => !file.includes("\n"));
		if (!others.length) return;
		const about = await need(top, ["cat-file", "--batch-check=%(objectname) %(objecttype) %(objectsize)"], { input: others.map(({ commit, file }) => `${commit}:${file}\n`).join(""), signal });
		const seen = new Set<string>();
		for (const [at, line] of about.toString().trim().split("\n").entries()) {
			const [id, type, size] = line.split(" ");
			if (type !== "blob" || Number(size) > LARGEST || seen.has(id)) continue;
			seen.add(id);
			[this.commit, this.file] = [others[at].commit, others[at].file];
			for (const found of await this.finder.lookIn(await need(top, ["cat-file", "blob", id], { signal }))) this.put(found);
			await this.flush();
		}
	}
}

/** All that is private in what these commits bring. `words`: as `git rev-list` takes them. */
export async function lookAtCommits(top: string, words: string[], finder: Finder, signal: AbortSignal): Promise<Row[]> {
	const reader = new Reader(finder);
	const ids = (await need(top, ["rev-list", "--reverse", "--topo-order", ...words, "--"], { signal })).toString().split("\n").filter(Boolean);
	for (let at = 0; at < ids.length; at += AT_ONCE) {
		await reader.read(await need(top, [...QUOTES, "log", "--stdin", "--no-walk=unsorted", "--encoding=UTF-8", "--no-show-signature", "--no-notes", "--root", "--cc", "-p", ...DIFF,
			"--format=%x01commit %H%n%B%n%x01diff"], { input: ids.slice(at, at + AT_ONCE).join("\n"), signal }));
	}
	await reader.readOthers(top, signal);
	return reader.rows;
}

/** The same in what isn't committed yet. */
export async function lookAtOpen(top: string, open: Open, finder: Finder, signal: AbortSignal): Promise<Row[]> {
	const reader = new Reader(finder);
	const paths = Array.isArray(open) ? ["--", ...open] : [];
	const look = async (...more: string[]) => reader.read(await need(top, [...QUOTES, "diff", ...DIFF, ...more], { signal }));
	await look("--cached");
	if (open !== "staged") await look(...paths);
	const others = reader.others.splice(0).map(({ file }) => file);
	const fresh = open === "all" || paths.length ? listed(await need(top, [...QUOTES, "ls-files", "-z", "--others", "--exclude-standard", ...paths], { signal })) : [];
	await reader.readFiles(top, [...new Set([...others, ...fresh])], signal);
	return reader.rows;
}

/** The same in files as they lie there: a package takes them, no commit. */
export async function lookAtFiles(folder: string, files: string[], finder: Finder, signal: AbortSignal): Promise<Row[]> {
	const reader = new Reader(finder);
	await reader.readFiles(folder, files, signal);
	return reader.rows;
}

/** All that git would take of a folder which is no repository yet. */
export const filesOfNew = async (folder: string, signal: AbortSignal) =>
	listed((await git(folder, ["grep", "--no-index", "--exclude-standard", "-l", "-z", "-e", ""], { signal, seconds: 600 })).out);

/** What a package of this folder takes along, by the program that makes it; else what git has or would add. */
export async function filesOfPackage(folder: string, program: string, signal: AbortSignal): Promise<string[]> {
	const said = async (path: string | null | undefined, args: string[], env = {}) => {
		const answer = path ? await runProgram(path, args, folder, { signal, env, seconds: 120 }).catch(() => null) : null;
		return answer?.ok ? answer.out.toString() : null;
	};
	if (/^(?:npm|pnpm|yarn|bun|lerna|changeset|np|release-it|semantic-release)$/.test(program)) {
		const args = ["pack", "--dry-run", "--json", "--ignore-scripts"];
		// npm is a script for cmd on Windows, which must not take one that lies in the project.
		const text = await (onWindows ? said(process.env.ComSpec, ["/d", "/s", "/c", `npm ${args.join(" ")}`], { NoDefaultCurrentDirectoryInExePath: "1" }) : said(programAt("npm"), args));
		try {
			const [{ files }] = JSON.parse(text ?? "") as [{ files: { path: string }[] }];
			return files.map(({ path }) => path);
		} catch {} // Then what git has.
	}
	const ofCargo = program === "cargo" ? await said(programAt("cargo"), ["package", "--list", "--allow-dirty", "--offline"]) : null;
	if (ofCargo) return ofCargo.split(/\r?\n/).filter(Boolean);
	const known = await ask(folder, "ls-files", "-z", "--cached", "--others", "--exclude-standard");
	return known === null ? filesOfNew(folder, signal) : listed(Buffer.from(known));
}
