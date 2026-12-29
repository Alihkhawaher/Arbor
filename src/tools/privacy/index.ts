/**
 * Between a project and the public: looks through what is about to leave, and when something private is in it, stops and asks the user, in Bypass
 * too. What they called fine is never asked about again. A value that was found is told by its name and place alone.
 */

import { createHmac, randomBytes } from "node:crypto";
import { existsSync, mkdirSync } from "node:fs";
import { join, relative } from "node:path";
import { type Host, OWN, type Private, type Privacy, type ToolContext } from "../../api";
import { count, reason } from "../args";
import { readOwn, writeWhole } from "../files";
import { ask } from "../git";
import type { Step } from "../steps";
import { ALL, filesOfNew, filesOfPackage, lookAtCommits, lookAtFiles, lookAtOpen, type Row } from "./commits";
import { Finder } from "./finder";
import { isPublic, leavingOf, topOf } from "./leaving";
import { putAside, send, STAND_IN, takeOut, type Taken } from "./takeout";

const KEY = "arbor/privacy";
const MOST = 500;
const SHOWN = 30; // In the words for a model, and in a question.
const TAKE_OUT = "Take it out";
const FINE = "All of it is fine, send it";
const NO = "Don't send it";
const NEVER = new AbortController().signal;

/** Commits of one repository, with what was found in them and in what isn't committed. */
interface Part { top: string | null; words: string[]; rows: Row[] }

const placeOf = ({ file, line, commit }: Row): string => {
	const short = commit.slice(0, 7);
	if (file === null) return short ? `the message of commit ${short}` : "the command";
	return `${file}${line ? `, line ${line}` : ""}${short ? ` (commit ${short})` : ""}`;
};
const listed = (found: Private[]) => [...found.slice(0, SHOWN).map(({ place, what }) => `- ${place}: ${what}`),
	...(found.length > SHOWN ? [`- and ${found.length - SHOWN} more`] : [])].join("\n");

export class OwnPrivacy implements Privacy {
	host: Host | null = null;
	private key: Promise<string | null> | null = null;
	/** Ours for the moment, as long as the vault gives none. It is the vault's from then on only when that says that it has none. */
	private readonly own = randomBytes(32).toString("base64");
	private readonly file: string;

	constructor(private readonly folder: string, private readonly isSeen = isPublic) {
		this.file = join(folder, "fine.json");
	}

	private finder(): Finder {
		if (!this.host) throw new Error("Arbor is still starting.");
		return new Finder(this.host.secrets, String(this.host.setting(OWN.privacy) ?? ""));
	}

	/** It lies in the vault, so that nobody can try numbers and names against the marks in the file. Null when it can't be read now: the next look tries again. */
	private keyOf = (): Promise<string | null> => (this.key ??= (async () => {
		const { secrets } = this.host as Host;
		const key = await secrets.get(KEY, "the privacy filter");
		if (key !== null || (await secrets.names()).includes(KEY)) return key; // One that asks each time is there, too.
		await secrets.set(KEY, this.own, "the privacy filter");
		return this.own;
	})().catch(() => null).then((key) => (key === null && (this.key = null), key)));

	/** Without those that the user called fine. `marks`: also by the key that counted before the vault opened, as a page may still have those. */
	private async shown(rows: Row[], top: string | null): Promise<{ row: Row; told: Private; marks: string[] }[]> {
		if (!rows.length) return [];
		const [key, fine] = [await this.keyOf(), new Set(readOwn<string[]>(this.file, []))];
		return rows.flatMap((row) => {
			const marks = [key ?? this.own, this.own].map((one) => createHmac("sha256", one).update(JSON.stringify([row.what, row.value])).digest("hex").slice(0, 32));
			const path = top && row.file ? join(top, row.file) : null;
			const isThere = path !== null && existsSync(path);
			return marks.some((mark) => fine.has(mark)) ? [] : [{ row, marks, told: { mark: marks[0], what: row.what, place: placeOf(row), path: isThere ? path : null, line: isThere ? row.line : 0 } }];
		});
	}

	async fine(marks: string[]): Promise<void> {
		mkdirSync(this.folder, { recursive: true }); // In a new Arbor it isn't there yet.
		writeWhole(this.file, JSON.stringify([...new Set([...readOwn<string[]>(this.file, []), ...marks])]));
	}

	/** `FindPrivate`: in a text for somebody else, names count as well. */
	find = async (text: string): Promise<Private[]> => {
		const rows = (await this.finder().look(text, true)).map((found): Row => ({ ...found, file: null, commit: "" }));
		return (await this.shown(rows, null)).map(({ row, told }) => ({ ...told, place: `line ${row.line}` }));
	};

	private async all(folder: string): Promise<Part> {
		if (!folder) throw new Error("No folder was given to look at."); // Git would take the one that Arbor runs in.
		const [finder, top] = [this.finder(), await topOf(folder)];
		if (!top) return { top, words: [], rows: await lookAtFiles(folder, await filesOfNew(folder, NEVER), finder, NEVER) };
		return { top, words: ALL, rows: [...await lookAtCommits(top, ALL, finder, NEVER), ...await lookAtOpen(top, "all", finder, NEVER)] };
	}

	async look(folder: string) {
		const { top, rows } = await this.all(folder);
		const found = (await this.shown(rows, top ?? folder)).map(({ told }) => told);
		const remotes = top && rows.some(({ commit }) => commit) ? (await ask(top, "remote"))?.split("\n").filter(Boolean) ?? [] : [];
		return { found: found.slice(0, MOST), more: Math.max(0, found.length - MOST), remotes };
	}

	async takeOut(folder: string, marks: string[], there: boolean): Promise<string> {
		const { top, words, rows } = await this.all(folder);
		if (!top) throw new Error("This folder is no git repository: change the files themselves.");
		const chosen = (await this.shown(rows, top)).filter((one) => one.marks.some((mark) => marks.includes(mark))).map(({ row }) => row);
		const taken = await this.out(top, words, chosen, NEVER);
		if (there) await send(top, taken, NEVER);
		this.host?.userDid(`Took ${count(new Set(marks).size, "private thing")} out of ${top}`, []);
		return `${this.told(taken)}${there ? " The remotes have the new commits, too. Whoever has a copy must fetch a new one, and a server can keep the old commits for a while: change a key or a password that was in them." : ""}`;
	}

	private aside = "";
	private out(top: string, words: string[], rows: Row[], signal: AbortSignal): Promise<Taken> {
		this.aside = join(this.folder, "before", String(Date.now()));
		return takeOut(top, words, rows, putAside(top, this.aside), signal);
	}

	private told({ files, moved }: Taken): string {
		if (!files && !moved.length) return "Nothing had to be changed.";
		return [`${STAND_IN} stands there now, and a file that has no business there is in no commit any more, but still in the folder.`,
			moved.length ? "The commits that had it are new ones with new ids; the old ones stay in this repository under refs/arbor/before-taking-out." : "",
			files ? `The files as they were are in ${this.aside}.` : ""].filter(Boolean).join(" ");
	}

	/** Why a command doesn't run, for the model: something in what it makes public is to stay here. Null: it may run. */
	async holds(steps: Step[], sure: boolean, text: string, context: ToolContext): Promise<string | null> {
		const { session, signal } = context;
		const leaving = await leavingOf(steps, sure, text, session, this.isSeen);
		if (!leaving) return null;
		const finder = this.finder();
		const parts: Part[] = [];
		let unread = "";
		const look = async (top: string | null, words: string[], rows: Promise<Row[]>) => {
			try {
				parts.push({ top, words, rows: await rows });
			} catch (error) {
				signal.throwIfAborted();
				unread ||= reason(error);
			}
		};
		for (const { top, words } of leaving.commits) if (words.length) await look(top, words, lookAtCommits(top, words, finder, signal));
		for (const { top, open } of leaving.open) await look(top, [], lookAtOpen(top, open, finder, signal));
		const lookIn = async (folder: string, files: Promise<string[]>) => look(folder, [], files.then((files) => lookAtFiles(folder, files, finder, signal)));
		for (const folder of leaving.fresh) await lookIn(folder, filesOfNew(folder, signal));
		for (const { top, folder, program } of leaving.packages) {
			const inTop = (file: string) => relative(top as string, join(folder, file)).replaceAll("\\", "/");
			await lookIn(top ?? folder, filesOfPackage(folder, program, signal).then((files) => (top ? files.map(inTop) : files)));
		}
		for (const { folder, name } of leaving.files) await lookIn(folder, Promise.resolve([name]));
		await look(null, [], finder.look(leaving.texts.join("\n")).then((found) => found.map((one): Row => ({ ...one, file: null, commit: "" }))));

		const left = async () => (await Promise.all(parts.map(async (part) => (await this.shown(part.rows, part.top)).map((one) => ({ ...one, part }))))).flat();
		const found = await left();
		if (!found.length) {
			if (!unread) return null;
			const [send, no] = ["Send it unread", NO];
			const answer = await context.ask(`What this makes public couldn't be looked through for private things: ${unread}. Send it all the same?`, [send, no]);
			return answer === send ? null : "Nothing was sent: the user doesn't want it. Don't send it another way.";
		}
		const told = [...new Map(found.map(({ told }) => [`${told.mark} ${told.place}`, told])).values()];
		const isWhole = leaving.commits.some(({ words }) => words === ALL);
		// Where no repository is, it is taken out by hand: there are no commits to write anew.
		const byHand = [...leaving.fresh, ...leaving.files.map(({ folder }) => folder), ...leaving.packages.flatMap(({ top, folder }) => (top ? [] : [folder]))];
		const isTaken = ({ part, row }: (typeof found)[number]) => part.top !== null && !byHand.includes(part.top) && (row.file !== null || row.commit !== "");
		const mayTake = found.some(isTaken);
		const question = `${told.length === 1 ? "Something private" : `${told.length} private things`} would become public, and what was public once can't be called back.${unread ? ` Some of it couldn't be looked through: ${unread}.` : ""}${mayTake
			? ` “${TAKE_OUT}” writes ${STAND_IN} there, in the commits too, and keeps the old ones on this computer.${isWhole ? " The commits on the remotes are replaced as well." : ""}` : ""}`;
		const answer = await context.ask(question, [...(mayTake ? [TAKE_OUT] : []), FINE, NO], { found: told.slice(0, MOST) });
		const now = await left(); // Some may have been called fine one by one.
		if (answer === FINE) await this.fine(now.map(({ told }) => told.mark));
		if (answer === FINE || (answer === TAKE_OUT && !now.length)) return null;
		const list = `Arbor found this in it:\n${listed(told)}`;
		if (answer !== TAKE_OUT) {
			return `Nothing was sent: the user doesn't want this to become public${answer && answer !== NO ? `, and says: ${answer}` : ""}. ${list}\nDon't send it another way. Take it out of the files and commits only if the user asks for it.`;
		}
		const did: string[] = [];
		try {
			for (const top of new Set(now.filter(isTaken).map(({ part }) => part.top as string))) {
				const own = now.filter(({ part }) => part.top === top);
				const words = own.find(({ part }) => part.words.length)?.part.words ?? [];
				const taken = await this.out(top, words, own.map(({ row }) => row), signal);
				if (words === ALL) await send(top, taken, signal);
				did.push(this.told(taken));
			}
		} catch (error) {
			return `Nothing was sent. ${list}\n${[...did, `It couldn't be taken out: ${reason(error)}`].join("\n")}`;
		}
		const inCommand = now.some((one) => !isTaken(one)) ? " The rest take out yourself: it is in the command itself, or in files of no repository." : "";
		return `Nothing was sent yet. ${list}\nThe user had it taken out. ${did.join(" ")}${inCommand} See whether the program needs another way to get what was there, such as a variable of the environment, then send it again.`;
	}
}
