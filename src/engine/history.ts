/**
 * What was done in all sessions, and what the user changed on Arbor's pages: one file, `history.jsonl` in Arbor's data. A call has a line
 * when it begins, so that a crash doesn't lose it, and another one with what came of it at its end. All programs on this folder write it.
 */

import { statSync } from "node:fs";
import { join, relative, resolve } from "node:path";
import {
	type Changed, type Check, fits, type History as Api, type HistoryRow, type Restored, type Setting, type SettingValue,
	type Told, type ToolContext, type ToolItem, type WayBack,
} from "../api";
import { Lines, locked, newId, readBack, reason, writeWhole } from "./disk";
import type { Core } from "./engine";
import { readItem } from "./log";
import { RULES } from "./rules";

const PAGE = 200;
const MOST_CHANGED = 100;
const MOST_ROWS = 100_000;
/** From this size on it is looked whether there are too many rows, in bytes. */
const LARGE = 60_000_000;

type Any = Changed | Told;
/** `turn`: the message that the call works on. `key`: the setting that was changed. `mark`: of a restore, to take one file of it back. `over`: a stopped call that isn't running any more. */
export type Row = Omit<HistoryRow, "changed"> & { changed: Any[]; turn?: number; key?: string; mark?: string; over?: true };
type Line = { row: Row } | { id: string; then: Partial<Row> };
export type Did = Parameters<ToolContext["did"]>[0];

/** The lines from the first to the last one that differ, as a diff. */
export function diffOf(before: string, after: string) {
	const [old, now] = [before, after].map((text) => (text ? text.split("\n") : []));
	let from = 0;
	while (from < old.length && from < now.length && old[from] === now[from]) from++;
	let end = 0;
	while (end < old.length - from && end < now.length - from && old.at(-1 - end) === now.at(-1 - end)) end++;
	const [gone, come] = [old.slice(from, old.length - end), now.slice(from, now.length - end)];
	const place = (lines: string[]) => `${lines.length ? from + 1 : from},${lines.length}`;
	const text = [`@@ -${place(gone)} +${place(come)} @@`, ...gone.map((line) => `-${line}`), ...come.map((line) => `+${line}`)].join("\n");
	return { text, added: come.length, removed: gone.length };
}

const slashes = (path: string) => path.replaceAll("\\", "/");
/** Another one when somebody wrote the file. */
const markOf = (path: string) => {
	const found = statSync(path, { throwIfNoEntry: false });
	return found ? `${found.mtimeMs} ${found.size}` : null;
};
const asText = (value: SettingValue) => (typeof value === "string" ? value : JSON.stringify(value, null, "\t"));
const isTold = (one: Any): one is Told => "before" in one;
/** The setting that a row's change is of. An agent changes none but the user's rules. */
const keyOf = ({ key }: Row, { kind }: Any) => key ?? (kind === "rules" ? RULES : undefined);

export class History implements Api {
	readonly #file: Lines;
	#work: Promise<unknown> = Promise.resolve();
	/** Calls that run in this program. */
	readonly #runs = new Set<string>();
	#large = LARGE;
	#tells: NodeJS.Timeout | null = null;

	constructor(private readonly core: Core) {
		this.#file = new Lines(join(core.store.data, "history.jsonl"));
	}

	// ---- Writing

	/** One after the other, as the vault takes a moment. Whatever fails here is no fault of the call. */
	#write(line: Line) {
		this.#work = this.#work
			.then(async () => {
				await this.#clean("row" in line ? line.row : line.then);
				locked(this.#file.path, () => {
					this.#file.add(line);
					this.#file.close(); // Another program may write it anew.
				});
				if (statSync(this.#file.path).size > this.#large) this.#anew(() => true);
				this.#tells ??= setTimeout(() => ((this.#tells = null), this.core.changed("history")), 300).unref();
			})
			.catch((error) => console.error(`The history couldn't be written: ${reason(error)}`));
	}

	/** No secret of the vault stands in it. Where nobody can look, the words are left out. */
	async #clean(row: Partial<Row>) {
		const clean = (text: string, else_: string | null) => this.core.secrets.hide(text).catch(() => else_);
		if (row.what) row.what = (await clean(row.what, "A step whose words can't be shown, as the vault is closed"))!.slice(0, 300); // Cut before, half a value would stay.
		if (row.to) row.to = (await Promise.all(row.to.map((to) => clean(to, "an address")))) as string[];
		for (const one of row.changed ?? []) {
			if (!isTold(one)) continue;
			const [before, after] = await Promise.all([one.before, one.after].map((text) => text && clean(text, null)));
			if (before !== one.before || after !== one.after) Object.assign(one, { before, after, edit: null, kept: false });
		}
	}

	add(row: Partial<Row> & Pick<Row, "what" | "kind" | "by">): string {
		const id = newId();
		const { changed = [], session = null } = row;
		const { title = "", project = null } = session !== null && this.core.store.has(session) ? this.core.store.session(session) : {};
		this.#write({ row: { id, at: Date.now(), session, item: 0, title, project, state: "done", to: [], secrets: [], ...row, ...most(changed) } });
		return id;
	}

	/** A call that may run now. What it gives hears what comes of it. One that only reads has a row when it told of something after all. */
	begins({ id, item, turn, kind, check, by }: { id: string; item: number; turn: number; kind: ToolItem["kind"]; check: Check; by: Row["by"] }) {
		const folder = this.core.store.session(id).folder;
		const paths = (check.changes ?? []).map((path) => resolve(folder, path));
		const before = paths.map(markOf);
		const all: Pick<Row, "changed" | "to" | "secrets"> = { changed: [], to: [...(check.to ?? [])], secrets: [] };
		const at = Date.now();
		let row: string | null = null;
		const begin = (state: Row["state"]) => (row = this.add({ session: id, item, turn, at, kind, what: check.title, by, state, ...all }));
		const tell = (then: Partial<Row>) => (row ??= begin("done")) && this.#write({ id: row, then: { ...then, ...all, ...most(all.changed) } });
		if (kind !== "question" && (check.changes?.length !== 0 || all.to.length)) this.#runs.add(begin("stopped"));
		return {
			did: ({ changed = [], to, secret }: Did) => {
				all.changed.push(...changed);
				if (to && !all.to.includes(to)) all.to.push(to);
				if (secret && !all.secrets.includes(secret)) all.secrets.push(secret);
				if (changed.length || to || secret) tell({});
				return row;
			},
			ends: (state: Row["state"]) => {
				if (!row) return;
				// What the tool didn't tell itself is seen by the files it named.
				if (!all.changed.length) all.changed.push(...paths.flatMap((path, n): Changed[] => {
					const now = markOf(path);
					if (now === before[n]) return [];
					const lines = paths.length === 1 && check.detailKind === "diff" ? (check.detail ?? "").split("\n") : [];
					const count = (sign: RegExp) => lines.filter((line) => sign.test(line)).length;
					return [{ ...this.#place(folder, path), state: !before[n] ? "new" : now ? "changed" : "gone", added: count(/^\+(?!\+\+ )/), removed: count(/^-(?!-- )/), kept: true }];
				}));
				this.#runs.delete(row);
				tell({ state, over: true });
			},
		};
	}

	/** What a file is to the user goes by where it lies. */
	#place(folder: string, path: string): Pick<Changed, "kind" | "name" | "path"> {
		const own = slashes(relative(this.core.store.data, path));
		const inside = slashes(relative(folder, path));
		const shown = /^(\.\.\/|[a-z]:|\/)/i.test(inside) ? slashes(path) : inside;
		const [, part, name] = /^(skills|connectors)\/([^/]+)\/./.exec(own) ?? /(?:^|\/)\.arbor\/(skills)\/([^/]+)\/./.exec(inside) ?? [];
		if (part) return { kind: part === "skills" ? "skill" : "connector", name, path: shown };
		if (own === "hooks.json" || /(^|\/)\.arbor\/hooks\.json$/.test(inside)) return { kind: "hooks", name: own === "hooks.json" ? "Your hooks" : shown, path: shown };
		return { kind: /(^|\/)(AGENTS|CLAUDE)\.md$/.test(shown) ? "rules" : "file", name: shown, path: shown };
	}

	/** The files that a turn's commands changed, once it is over. */
	turnEnded(id: string, messages: Set<number>) {
		const session = this.core.info(id);
		const look = async () => {
			for (const turn of messages) {
				const changed = await this.core.checkpoints.changedIn(session, turn);
				if (changed?.length) this.add({ session: id, item: turn, turn, kind: "command", what: "Files that this turn's commands changed", by: "itself", changed });
			}
		};
		void look().catch((error) => console.error(`What a turn's commands changed isn't in the history: ${reason(error)}`));
	}

	/** The user took a session's files back, or took that back. */
	back(session: string, item: number, what: string, { changed, mark }: Restored) {
		this.add({ session, item, kind: "back", what, by: "user", changed, mark });
	}

	/** What the user changed on a page. */
	own(what: string, changed: Told[], key?: string) {
		this.add({ kind: "own", by: "user", what, changed, ...(key && { key }) });
	}

	/** The user changed a setting. How things look is no matter of the history. */
	set({ key, label }: Setting, was: SettingValue) {
		if (key.startsWith("look.")) return;
		const [before, after] = [was, this.core.setting(key)].map(asText);
		if (before === after) return;
		const { added, removed } = diffOf(before, after);
		const kind = key.startsWith("rules.") ? "rules" : key.startsWith("skills.") ? "skill" : "setting";
		this.own(`Changed "${label}"`, [{ kind, name: label, path: null, state: "changed", added, removed, kept: true, before, after, edit: null }], key);
	}

	/** Writes it anew with the rows that stay, each in one line. */
	#anew(stays: (row: Row) => boolean) {
		locked(this.#file.path, () => {
			const rows: string[] = [];
			this.#each((row) => {
				if (stays(row)) rows.push(`${JSON.stringify({ row })}\n`);
				return rows.length >= MOST_ROWS;
			});
			writeWhole(this.#file.path, rows.reverse().join(""));
			this.#large = Math.max(LARGE, statSync(this.#file.path).size * 1.2);
		});
	}

	async close() {
		if (this.#tells) clearTimeout(this.#tells);
		await this.#work;
	}

	// ---- Reading

	/** The rows, the newest first, until `take` returns true. */
	#each(take: (row: Row) => boolean | void) {
		const later = new Map<string, Partial<Row>>();
		readBack(this.#file.path, (line: { row?: Row; id?: string; then?: object }) => {
			if (line.id && line.then) return void later.set(line.id, { ...line.then, ...later.get(line.id) });
			if (!line.row?.id || !Array.isArray(line.row.changed)) return; // Of a later version, or no line of Arbor's.
			const then = later.get(line.row.id);
			later.delete(line.row.id);
			return take({ ...line.row, ...then });
		});
	}

	async list({ words = "", project, session, who, only, kind }: Parameters<Api["list"]>[0], before: string | null) {
		await this.#work;
		const { store } = this.core;
		const wanted = words.trim().toLowerCase();
		const rows: HistoryRow[] = [];
		let more = false;
		let isPast = before === null;
		this.#each(({ turn, key, mark, over, ...row }) => {
			if (!isPast) return void (isPast = row.id === before);
			if (row.state === "stopped" && !over && (this.#runs.has(row.id) || store.elsewhere.has(row.session ?? ""))) return; // It has a row at its end.
			if (row.session && store.has(row.session)) ({ title: row.title, project: row.project } = store.session(row.session));
			if (project && row.project !== project || session && row.session !== session) return;
			if (who && (who === "user") !== (row.kind === "back" || row.kind === "own")) return;
			if (kind && !row.changed.some((one) => one.kind === kind)) return;
			if (only === "changes" && !row.changed.length || only === "commands" && row.kind !== "command" || only === "left" && !row.to.length) return;
			if (wanted && ![row.what, row.title, ...row.to, ...row.changed.map(({ name }) => name)].join("\n").toLowerCase().includes(wanted)) return;
			if (rows.length === PAGE) return (more = true);
			rows.push({ ...row, changed: row.changed.map(({ kind, name, path, state, added, removed, kept }) => ({ kind, name, path, state, added, removed, kept })) });
			return false;
		});
		return { rows, more };
	}

	// ---- Back

	async #find(id: string, at: number) {
		await this.#work;
		let found: Row | null = null;
		this.#each((row) => row.id === id && ((found = row), true));
		const row = found as Row | null;
		if (!row?.changed[at]) throw new Error("This change isn't in the history any more.");
		return { row, one: row.changed[at] };
	}

	look = async (id: string, at: number) => this.#way(await this.#find(id, at), false);

	async bringBack(id: string, at: number) {
		const found = await this.#find(id, at);
		const { row: { session, item }, one } = found;
		const work = () => this.#way(found, true);
		const { can, says, mark } = isTold(one) || !session || !this.core.store.has(session) ? await work() : await this.core.whileAtRest(session, work);
		if (!can) throw new Error(says);
		const state = ({ new: "gone", gone: "new", changed: "changed" } as const)[one.state];
		const back = { ...one, state, added: one.removed, removed: one.added, ...(isTold(one) && { before: one.after, after: one.before }) };
		this.add({ session, item, kind: "back", what: `Brought back ${one.name}`, by: "user", changed: [back], key: isTold(one) ? keyOf(found.row, one) : undefined, mark });
	}

	/** What bringing it back means, and with `does` that it is done: then it can be taken back by what this gives. */
	async #way({ row, one }: { row: Row; one: Any }, does: boolean): Promise<WayBack & { mark?: string }> {
		const { core } = this;
		const no = (says: string, change = "") => ({ can: false, says, change });
		if (isTold(one)) {
			const { before, after } = one;
			const change = before === null && after === null ? "" : diffOf(before ?? "", after ?? "").text;
			const setting = core.settings.find(({ key }) => key === keyOf(row, one));
			if (!setting) return no("The history only says that it was changed. It can be changed again on its own page.", change);
			if (!one.kept || before === null) return no("Arbor didn't keep what was there before.", change);
			if (asText(core.setting(setting.key)) !== after) return no("It was changed again since, so it stays as it is.", change);
			const value: unknown = typeof setting.default === "string" ? before : JSON.parse(before);
			if (!fits(setting, value)) return no("This version of Arbor doesn't take what was there before.", change);
			if (does) {
				core.store.set(setting.key, before === asText(setting.default) ? null : value);
				core.changed("settings");
				core.lookAgain();
			}
			return { can: true, says: "Back to how it was before this change.", change };
		}
		const { session, item } = row;
		if (!session || !core.store.has(session)) return no("The session is deleted, and its copies of the files with it.");
		const from = row.mark ?? row.turn;
		const shown = row.changed.length === 1 && row.kind === "edit" ? readItem(core.store.log(session), item) : null;
		const own = shown?.type === "tool" && shown.detailKind === "diff" ? shown.detail : "";
		if (from === undefined || !one.path) return no("There is no copy of it from before.", own);
		if (!does && !["idle", "failed"].includes(core.info(session).state)) return no("The session works just now. It can be brought back when it rests.", own);
		const way = await core.checkpoints.bringBack(core.info(session), from, one.path, does);
		return { ...way, change: own || way.change };
	}

	/**
	 * What the user's rules were before item `to`, when the files of this session go back to there; `does` false: only the chat does, and they
	 * stay. They stay, too, when anything else changed them since: each change has to begin with what the one before left. `set`: for `rulesAgain`.
	 */
	async rulesBefore(session: string, to: number, does: boolean): Promise<{ says: string[]; set?: [was: string, now: string] }> {
		await this.#work;
		const all: { one: Told; isSince: boolean }[] = [];
		this.#each((row) => {
			if (row.session === session) for (const one of row.changed) if (isTold(one) && keyOf(row, one) === RULES) all.push({ one, isSince: row.kind !== "back" && row.item > to });
		});
		const now = this.rulesNow();
		const since = all.slice(0, all.findLastIndex(({ isSince }) => isSince) + 1);
		if (!since.length || since.at(-1)!.one.before === now) return { says: [] };
		let was: string | null = now;
		for (const { one } of since) was = one.kept && one.after === was ? one.before : null;
		if (!does) return { says: ["Your rules were changed in the part that is gone, and stay as they are now"] };
		if (was === null) return { says: ["Your rules stay as they are now: something else changed them, too, or a secret stood in them"] };
		return { says: [], set: [was, now] };
	}

	rulesNow = () => asText(this.core.setting(RULES));

	/** What that would be to them. */
	rulesAs([was, now]: [was: string, now: string]): Changed {
		const { added, removed } = diffOf(now, was);
		return { kind: "rules", name: "Your rules", path: null, state: "changed", added, removed, kept: true };
	}

	/** What came of these calls, by their numbers in the chat. A call that only looked has none. */
	async rowsOf(session: string, items: ToolItem[]): Promise<Map<number, Row>> {
		const rows = new Map<number, Row>();
		if (!items.length) return rows;
		await this.#work;
		const ids = new Set(items.map(({ id }) => id));
		const first = Math.min(...items.map(({ at }) => at));
		this.#each((row) => {
			if (row.session === session && ids.has(row.item) && row.kind !== "back") rows.set(row.item, row);
			return row.at < first;
		});
		return rows;
	}

	/** They are `was` again, when they still are `now`. */
	async rulesAgain(set?: [was: string, now: string]): Promise<{ says: string[]; changed: Told[]; set?: [now: string, was: string] }> {
		if (!set) return { says: [], changed: [] };
		const [was, now] = set;
		try {
			const told = this.core.rules.change((is) => {
				if (is !== now) throw new Error("something else changed them since");
				return was;
			});
			return { says: [], changed: [told], set: [now, was] };
		} catch (error) {
			return { says: [`Your rules stay as they are now: ${reason(error)}`], changed: [] };
		}
	}

	async forget(session: string | null) {
		await this.#work;
		this.#anew((row) => session !== null && row.session !== session);
		this.core.changed("history");
	}
}

/** A change of what is kept in the settings, by its name alone. */
export const settingOf = (name: string, state: Told["state"] = "changed"): Told =>
	({ kind: "setting", name, path: null, state, added: 0, removed: 0, kept: false, before: null, after: null, edit: null });

/** The first of them, plain files last. */
function most(changed: Any[]): Pick<Row, "changed" | "more"> {
	const sorted = changed.toSorted((a, b) => Number(a.kind === "file") - Number(b.kind === "file"));
	return { changed: sorted.slice(0, MOST_CHANGED), more: Math.max(0, changed.length - MOST_CHANGED) };
}
