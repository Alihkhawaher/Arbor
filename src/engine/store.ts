/** What is kept beside the chats: the list of sessions, projects, providers, settings, lasting answers, models and sums. */

import { existsSync, mkdirSync, readdirSync, statSync } from "node:fs";
import { join, resolve } from "node:path";
import type { ModelInfo, ModelRef, Project, Provider, SessionInfo, SettingValue, State, Total, Usage } from "../api";
import { firstLine, Lines, newId, Programs, putAside, readBack, readOn, Shared, writeWhole } from "./disk";
import { dayOf } from "./prompt";
import { COMMANDS } from "./talk";

/** Tokens: of fewer the time for the way there says more than the speed. */
const ENOUGH_READ = 2_000;
const MOST_LOOKED = 500;

/** What is kept of a session. `own`: Arbor made its folder. The rest of `SessionInfo` is only known to the program it works in. */
export type Kept = Omit<SessionInfo, "state" | "asking" | "commands" | "now" | "jobs" | "queued"> & { asking?: "secure"; own?: true };
export type Allowed = { key: string; label: string; folder: string | null };
/** `of`: the provider as it was when its server said this. */
/** So many requests say how fast a server reads. */
const SPEEDS = 10;
type Known = Record<string, { at: number; models: ModelInfo[]; of?: string }>;
/**
 * `saved` is another one each time, as a new key changes nothing else that is kept here. `keyFor`: the host that its keys were given for,
 * sealed: whoever writes another address into the file can't write this beside it.
 */
export type Saved = Provider & { saved?: string; keyFor?: string };

/** One folder in two spellings is one folder. */
export function samePath(path: string): string {
	const full = resolve(path);
	return process.platform === "win32" ? full.toLowerCase() : full;
}

/**
 * The list of sessions is one file of lines, `sessions/list.jsonl`: the newest line about a session counts. Each program adds
 * its lines and reads those of the others, so all of them see every session, and no list ever reads a chat.
 */
export class Store {
	readonly programs: Programs;
	readonly settings: Shared<Record<string, unknown>>;
	readonly projects: Shared<Project[]>;
	readonly providers: Shared<Saved[]>;
	readonly allowed: Shared<Allowed[]>;
	readonly models: Shared<Known>;
	/** The hooks the user said yes to, and the files their commands name: the hash of each, by its path. */
	readonly hooks: Shared<Record<string, string>>;
	/** A seal for each session that the user put into Bypass (`bypass.ts`). */
	readonly bypass: Shared<Record<string, unknown>>;
	/** The files with an old name that the user was told of. */
	readonly oldNames: Shared<string[]>;
	/** What sessions do that work in another program. */
	readonly elsewhere = new Map<string, State>();
	/** The sessions whose last turn failed, in whichever program, also before a start: it can still go on. */
	readonly failed = new Set<string>();
	readonly #owners = new Map<string, string>();
	readonly #sessions = new Map<string, Kept>();
	readonly #list: Lines;
	readonly #sums: Lines;
	#read = 0; // How far the list was read.

	constructor(readonly data: string) {
		mkdirSync(join(data, "sessions"), { recursive: true });
		const file = <T>(name: string, empty: T, isOurs = false) => new Shared<T>(join(data, name), empty, isOurs);
		this.settings = file("settings.json", {});
		this.projects = file("projects.json", []);
		this.providers = file("providers.json", []);
		this.allowed = file("allowed.json", []);
		this.models = file("models.json", {}, true);
		this.hooks = file("hooks-allowed.json", {});
		this.bypass = file("bypass.json", {}, true);
		this.oldNames = file("oldnames.json", [], true);
		this.programs = new Programs(data);
		this.#list = new Lines(join(data, "sessions", "list.jsonl"));
		this.#sums = new Lines(join(data, "sums.jsonl"));
		this.#open();
	}

	folder(session: string): string {
		return join(this.data, "sessions", session);
	}

	log(session: string): string {
		return join(this.folder(session), "log.jsonl");
	}

	// ---- Sessions

	#open() {
		const { lines, end } = readOn(this.#list.path, 0);
		this.#read = end;
		// Asked once for each program: the disk is slow, and there may be a hundred thousand lines.
		const alive = new Map<string, boolean>();
		const lives = (id: string) => alive.get(id) ?? (alive.set(id, this.programs.lives(id)), alive.get(id)!);
		for (const line of lines) this.#take(line, lives);
		const there = new Set(
			readdirSync(join(this.data, "sessions"), { withFileTypes: true })
				.filter((entry) => entry.isDirectory())
				.map(({ name }) => name),
		);
		for (const id of this.#sessions.keys()) if (!there.has(id)) this.#sessions.delete(id);
		for (const id of there) {
			if (this.#sessions.has(id)) continue;
			const first = firstLine(this.log(id));
			if (first?.t === "session" && first.info?.id === id) this.#sessions.set(id, first.info);
		}
		if (!this.programs.alone()) return;
		// Nobody else reads or writes them now, so they can be made short.
		if (lines.length > 2 * this.#sessions.size + 200) {
			const text = [...this.#sessions.values()].map((kept) => `${JSON.stringify({ kept, ...(this.failed.has(kept.id) && { state: "failed" }) })}\n`).join("");
			writeWhole(this.#list.path, text);
			this.#read = Buffer.byteLength(text);
		}
		const sums = this.#readSums();
		if (sums.lines > 2 * sums.totals.length + 1000) {
			writeWhole(this.#sums.path, sums.totals.map((total) => `${JSON.stringify(total)}\n`).join(""));
		}
	}

	#take(line: { kept?: Kept; gone?: string; state?: State; by?: string }, lives = (id: string) => this.programs.lives(id)): string | null {
		const id = line.gone ?? line.kept?.id;
		if (!id) return null;
		if (line.kept) this.#sessions.set(id, line.kept);
		else this.#sessions.delete(id);
		if (line.kept && !line.state) return id;
		this.elsewhere.delete(id);
		this.failed.delete(id);
		if (line.state === "failed") this.failed.add(id);
		else if (line.state && line.state !== "idle" && line.by && line.by !== this.programs.id && lives(line.by)) {
			this.elsewhere.set(id, line.state);
			this.#owners.set(id, line.by);
		}
		return id;
	}

	/** What other programs wrote since the last time: the sessions it is about. */
	follow(): string[] {
		const changed = new Set<string>();
		for (const id of this.elsewhere.keys()) {
			if (this.programs.lives(this.#owners.get(id) ?? "")) continue;
			this.elsewhere.delete(id);
			changed.add(id);
		}
		const size = statSync(this.#list.path, { throwIfNoEntry: false })?.size ?? 0;
		if (size < this.#read) this.#read = 0;
		const { lines, end } = readOn(this.#list.path, this.#read);
		this.#read = end;
		for (const line of lines) {
			if (line.by === this.programs.id) continue;
			const id = this.#take(line);
			if (id) changed.add(id);
		}
		return [...changed];
	}

	sessions(): Kept[] {
		return [...this.#sessions.values()];
	}

	session(id: string): Kept {
		const kept = this.#sessions.get(id);
		if (!kept) throw new Error("This session is not there any more.");
		return kept;
	}

	has(id: string): boolean {
		return this.#sessions.has(id);
	}

	/** `lines`: what its chat begins with. The folder is there whole or not at all. */
	add(kept: Kept, lines: object[] = []) {
		const making = join(this.data, "sessions", `.${newId()}`);
		mkdirSync(making);
		const log = new Lines(join(making, "log.jsonl"));
		log.add({ t: "session", next: 1, info: kept }, ...lines);
		log.close();
		putAside(making, join(this.data, "sessions"), kept.id);
		this.keep(kept, "idle");
	}

	/** `state`: what it does in this program. While it works in another one, only that one says. */
	keep(kept: Kept, state: State) {
		this.#sessions.set(kept.id, kept);
		this.#list.add({ kept, by: this.programs.id, ...(!this.elsewhere.has(kept.id) && { state }) });
	}

	/** Into the trash, where it can be found by its id. */
	remove(id: string) {
		putAside(this.folder(id), join(this.data, "trash"), id);
		this.#sessions.delete(id);
		this.#list.add({ gone: id, by: this.programs.id });
	}

	// ---- Settings and lasting answers

	setting(key: string): unknown {
		return this.settings.get()[key];
	}

	/** `look` gets what is there at that moment, and throws when it isn't to be changed. */
	set(key: string, value: SettingValue | null, look = (_: unknown) => {}) {
		this.settings.change(({ [key]: now, ...others }) => {
			look(now);
			return value === null ? others : { ...others, [key]: value };
		});
	}

	isAllowed(key: string, folder: string): boolean {
		const place = samePath(folder);
		return this.allowed.get().some((one) => one.key === key && (one.folder === null || samePath(one.folder) === place));
	}

	allow(keys: string[], label: string, folder: string | null) {
		const isNew = (all: Allowed[]) => (key: string) => !all.some((one) => one.key === key && one.folder === folder) && key !== COMMANDS; // For one session.
		this.allowed.change((all) => [...all, ...keys.filter(isNew(all)).map((key) => ({ key, label, folder }))]);
	}

	forbid(key: string, folder: string | null) {
		this.allowed.change((all) => all.filter((one) => one.key !== key || one.folder !== folder));
	}

	// ---- Numbers

	count(session: string | null, usage: Usage) {
		const { model, prompt, cached, written, time, cost } = usage;
		this.#sums.add({ day: dayOf(usage.at), requests: 1, model, prompt, cached, written, time, cost } satisfies Total);
		if (session === null || !existsSync(this.folder(session))) return;
		const file = new Lines(join(this.folder(session), "usage.jsonl"));
		file.add(usage);
		file.close();
	}

	/** How many tokens a second this model's server reads for a session, by the last request that had enough to read; 0 when nobody knows. */
	readSpeed(session: string): number {
		const { model } = this.session(session);
		let speed = 0;
		let looked = 0;
		readBack(join(this.folder(session), "usage.jsonl"), (one: Usage) => {
			if (one.model?.model === model?.model && one.model?.provider === model?.provider && one.prompt - one.cached >= ENOUGH_READ) speed = one.readSpeed;
			return speed > 0 || ++looked === MOST_LOOKED;
		});
		return speed;
	}

	stats(session: string): Usage[] {
		const all: Usage[] = [];
		readBack(join(this.folder(session), "usage.jsonl"), (line) => void all.push(line));
		return all.reverse();
	}

	/**
	 * How many tokens a second a model's server reads that its cache doesn't have; 0 when nobody knows yet. From the newest requests of this
	 * chat, then the last one of each other chat. A long prompt counts for more, as a short one says more about the way there.
	 */
	readSpeed({ provider, model }: ModelRef, session?: string): number {
		const others = this.sessions().flatMap(({ id, usage }) => (usage && id !== session ? [usage] : [])).sort((a, b) => b.at - a.at);
		const own = session && this.has(session) ? this.stats(session).reverse() : [];
		let [tokens, seconds, left] = [0, 0, SPEEDS];
		for (const { model: of, prompt, cached, readSpeed } of [...own, ...others]) {
			const read = prompt - cached;
			if (of.provider !== provider || of.model !== model || !(readSpeed > 0) || read <= 0) continue;
			tokens += read;
			seconds += read / readSpeed;
			if (!--left) break;
		}
		return seconds ? tokens / seconds : 0;
	}

	#readSums(): { totals: Total[]; lines: number } {
		const totals = new Map<string, Total>();
		const { lines } = readOn(this.#sums.path, 0);
		for (const line of lines as Total[]) {
			const key = JSON.stringify([line.day, line.model.provider, line.model.model]);
			const sum = totals.get(key);
			if (!sum) {
				totals.set(key, { ...line });
				continue;
			}
			for (const name of ["requests", "prompt", "cached", "written", "time"] as const) sum[name] += line[name];
			if (line.cost !== null) sum.cost = (sum.cost ?? 0) + line.cost;
		}
		return { totals: [...totals.values()], lines: lines.length };
	}

	totals(since: number): Total[] {
		const first = dayOf(since);
		return this.#readSums()
			.totals.filter(({ day }) => day >= first)
			.sort((a, b) => (a.day < b.day ? -1 : a.day > b.day ? 1 : 0));
	}

	// ---- Models

	/** A provider as it was saved last, in whichever window. Null: it is gone. */
	markOf(id: string): string | null {
		const provider = this.providers.get().find((one) => one.id === id);
		return provider ? JSON.stringify({ ...provider, keyFor: undefined }) : null;
	}

	/** What a provider offers, as far as its server said it since the provider was saved last. */
	offers(id: string): { at: number; models: ModelInfo[] } | null {
		const known = this.models.get()[id];
		if (!known) return null;
		// An older Arbor didn't write down of what it was.
		const isOfNow = known.of === undefined ? !this.providers.get().some((one) => one.id === id && one.saved) : known.of === this.markOf(id);
		return isOfNow ? known : null;
	}

	/** What is known of a model, and since when. */
	model({ provider, model }: ModelRef): { info: ModelInfo; at: number } | null {
		const known = this.offers(provider);
		const info = known?.models.find(({ id }) => id === model);
		return known && info ? { info, at: known.at } : null;
	}

	close() {
		this.#list.close();
		this.#sums.close();
		this.programs.close();
	}
}
