/**
 * Session memory: what was said and done in every session, to search. The engine tells of each turn at its end; the texts wait in a
 * list and are written a little later, so nobody waits for the disk. A file that is broken is made anew from what can be read.
 */

import { setImmediate as rest, setTimeout as sleep } from "node:timers/promises";
import type { Args, Host, Item, Memo, Memory, SessionInfo, Tool, ToolContext, ToolItem, ToolSource } from "../../api";
import { date, number, text, toldOf } from "../args";
import { Hidden } from "../secrets";
import { type Gone, OldMemory } from "./old";
import { type Entry, isBroken, isBusy, type Known, Lasting, type Line, Store } from "./store";
import { clip, clipEnds, snippet, wordsOf } from "./text";

/** How many entries a page of the list has, and how much of each. */
const PAGE = 40;
const SHOWN = 1_200;
/** The longest text that is kept of one item. */
const MOST = 20_000;
/** Lines written at a time: some 20 ms, which nobody notices. */
const STEP = 40;
/** After a failure it waits so long, in ms. */
const AGAIN = 1_000;
/** Between two steps while whole chats are read: after a move from an older Arbor there can be hundreds. */
const PAUSE = 100;
/** So long after the start, and then again and again, it looks for turns that it missed, in ms. */
const MISSED = [10_000, 10 * 60_000];
const plain = new Hidden();
const KINDS: Memo["kind"][] = ["user", "message", "answer", "tool", "network"];

/** What is kept of an item; null: nothing. Of files that were read only the name: they are on the disk, and may hold a secret. */
export function keep(item: Item): Line | null {
	const line = (kind: Memo["kind"], text: string) => (text.trim() ? { item: item.id, at: item.at, kind, text: clip(text.trim(), MOST) } : null);
	if (item.type === "text") return line("answer", item.text);
	if (item.type === "message") {
		const { from } = item;
		const words = [item.text, ...item.files].join("\n");
		if (from.by === "user" || !words.trim()) return line("user", words);
		const who = from.by === "session" ? `session ${from.session}` : from.by === "itself" ? "its own timer or command" : from.name;
		return line("message", `From ${who}:\n${words}`);
	}
	// The memory's own answers would be found again by every later search.
	if (item.type !== "tool" || item.kind === "memory") return null;
	return line("tool", describe(item));
}

/** What a program printed may have keys in it. They go before a text is cut, as half of one isn't known any more. */
function describe({ kind, state, ...item }: ToolItem): string {
	const [title, detail, output] = [item.title, item.detail ?? "", item.output].map((text) => plain.clean(text));
	const parts = [state === "done" ? title : `${title} (${state})`];
	if (detail && detail !== title) parts.push(clip(detail, 2_000));
	if (state === "failed" || !["read", "edit"].includes(kind)) parts.push(clipEnds(output.trim(), kind === "session" ? 4_000 : 1_500));
	return parts.filter(Boolean).join("\n");
}

export class SessionMemory {
	private store: Promise<Store> | null = null;
	private host: Host | null = null;
	private readonly queue: { session: Known; lines: Line[] }[] = [];
	private writing: Promise<void> | null = null;
	private missed: NodeJS.Timeout | undefined;
	private ended = false;
	/** Whether it was on at the last look, and since when: what was said before that, while it was off, never gets in. */
	private wasOn = true;
	private since = 0;
	/** The file can't be used while this program runs. The user was told. */
	private lost = false;
	/** When a session was forgotten: what is just being read of it doesn't come back. */
	private readonly forgotten = new Map<string, number>();
	private taking: Promise<void> | null = null;
	/** The older memory while it is read. A copy of it can be large, so that one is kept until it isn't needed any more. */
	private older: Promise<OldMemory | null> | null = null;
	private readers = 0;
	private taken = false;

	/** `old`: the data of the Arbor before this one. */
	constructor(private readonly folder: string, private readonly old = "") {}

	private open(): Promise<Store> {
		this.store ??= rest()
			.then(() => Store.open(this.folder))
			.catch((error) => {
				if (isBroken(error)) return Store.rescue(Store.newest(this.folder));
				throw error;
			});
		// One that fails is tried again at the next need, if that can help.
		this.store.catch((error) => error instanceof Lasting || (this.store = null));
		return this.store;
	}

	/** Does something with the file. Is it broken, once more with the new one. */
	private async with<T>(work: (store: Store) => T | Promise<T>): Promise<T> {
		const store = await this.open();
		try {
			return await work(store);
		} catch (error) {
			if (!isBroken(error)) throw error;
			store.close();
			this.store = Store.rescue(store.file);
			this.store.catch(() => (this.store = null));
			return work(await this.store);
		}
	}

	private on = () => this.host?.setting("memory.on") === true;

	/** Puts lines on the list. `updated`: with them the session is here until then; 0: that isn't said. */
	add(session: SessionInfo, lines: Line[], updated = 0): void {
		if (!this.on() || this.ended || (!lines.length && !updated)) return;
		const { id, title, folder, project } = session;
		this.put({ id, title, folder, project: project ?? "", updated }, lines);
	}

	private put(session: Known, lines: Line[]): void {
		if (this.lost) return;
		this.queue.push({ session, lines });
		this.writing ??= this.write().finally(() => (this.writing = null));
	}

	private turn(session: SessionInfo, items: Item[]): void {
		this.add(session, items.filter(({ at }) => at > this.since).map(keep).filter((line) => line !== null), session.updated);
	}

	/** While it is off nothing is written. When it is switched on, a line without a session says so to all programs. */
	private switched(): void {
		const on = this.on();
		if (on && !this.wasOn) {
			this.since = Date.now();
			this.put({ id: "", title: "", folder: "", project: "", updated: this.since }, []);
		}
		this.wasOn = on;
	}

	/** Reads the chats that say more than what is here: after a crash, a broken file, or when they came from an older Arbor. */
	private async complete(): Promise<void> {
		const { host } = this;
		if (!host || !this.on()) return;
		await this.writing;
		const known = await this.with((store) => store.known());
		const rests = host.sessions().filter(({ state, recorded }) => !recorded && state !== "working" && state !== "waitsForYou");
		for (const session of rests.sort((a, b) => b.updated - a.updated)) {
			const until = Math.max(known.get(session.id) ?? 0, known.get("") ?? 0);
			if (session.updated <= until) continue;
			const items = await host.items(session.id).catch(() => null);
			const missed = items?.filter(({ at }) => at > until) ?? [];
			// Only with its last piece is a session here: what a stop cuts off is read again.
			for (let from = 0; items && (from === 0 || from < missed.length); from += STEP) {
				const lines = missed.slice(from, from + STEP).map(keep).filter((line) => line !== null);
				if (!(await this.slowly({ ...session, project: session.project ?? "", updated: from + STEP >= missed.length ? session.updated : 0 }, lines))) return;
			}
		}
	}

	/** One step of something long. False: it is to end here. */
	private async slowly({ id, title, folder, project, updated }: Known, lines: Line[]): Promise<boolean> {
		if (this.ended || !this.on()) return false;
		const forgotten = this.forgotten.get(id) ?? 0;
		this.put({ id, title, folder, project, updated }, lines.filter(({ at }) => at > forgotten));
		await this.writing;
		await sleep(PAUSE, undefined, { ref: false });
		return true;
	}

	/** Does something with the old memory and the sessions that only it knows. A session that was forgotten here is known. */
	private async withOld<T>(work: (old: OldMemory, gone: Gone[]) => T | Promise<T>): Promise<T | null> {
		const { host } = this;
		if (!host || !this.on() || !this.old || this.taken || this.ended) return null;
		const known = await this.with((store) => store.known());
		const sessions = new Set(host.sessions().map(({ id }) => id));
		this.readers++;
		try {
			const old = await (this.older ??= OldMemory.open(this.old, this.folder));
			return old && (await work(old, old.gone((id) => sessions.has(id) || (known.get(id) ?? 0) > 0)));
		} finally {
			this.readers--;
			await this.closeOld();
		}
	}

	private async closeOld(): Promise<void> {
		const old = await this.older?.catch(() => null);
		if (!this.older || this.readers || (old?.copy && !this.taken && !this.ended)) return;
		this.older = null;
		old?.close();
	}

	private async take(): Promise<void> {
		const projects = new Map(this.host?.projects().map(({ id, name }) => [name, id]));
		await this.withOld(async (old, gone) => {
			for (const { entries: _, ...session } of gone) {
				const known = { ...session, project: projects.get(session.project) ?? session.project };
				let last = 1;
				for (const lines of old.lines(session.id, STEP)) {
					last = Math.max(last, ...lines.map(({ at }) => at));
					const clean = lines.map((line) => ({ ...line, text: clip(["tool", "network"].includes(line.kind) ? plain.clean(line.text) : line.text, MOST) }));
					if (!(await this.slowly({ ...known, updated: 0 }, clean))) return;
				}
				// Only now it is here: what a stop cuts off is offered again.
				if (!(await this.slowly({ ...known, updated: last }, []))) return;
			}
			this.taken = true;
		}).catch((error: Error) => {
			throw new Error(`The older memory can't be read: ${error.message}`);
		});
	}

	private look(after: number): void {
		this.missed = setTimeout(() => void this.complete().catch(() => {}).finally(() => !this.ended && this.look(MISSED[1])), after).unref();
	}

	private async write(): Promise<void> {
		await rest();
		while (this.queue.length) {
			const { session, lines } = this.queue[0];
			try {
				const updated = lines.length > STEP ? 0 : session.updated;
				await this.with((store) => store.add({ ...session, updated }, lines.slice(0, STEP)));
				lines.splice(0, STEP);
				if (!lines.length) this.queue.shift();
				await rest();
			} catch (error) {
				if (error instanceof Lasting) {
					this.queue.length = 0;
					if (!session.id) return;
					this.lost = true;
					this.host?.note(session.id, `The session memory keeps nothing new until Arbor starts again. ${error.message}`);
					return;
				}
				// Another program writes, or the disk is full: later. At the end there is no later.
				if (this.ended && !isBusy(error)) return;
				await new Promise((done) => setTimeout(done, this.ended ? 50 : AGAIN));
			}
		}
		this.host?.tell({ type: "changed", what: "memory" });
	}

	/** For the pages. */
	readonly memory: Memory = {
		old: async () => {
			const gone = (await this.withOld((_, gone) => gone).catch(() => null)) ?? [];
			return gone.length || this.taking ? { sessions: gone.length, entries: gone.reduce((sum, { entries }) => sum + entries, 0), taking: this.taking !== null } : null;
		},
		takeOld: () => {
			this.taking ??= this.take().then(() => this.host?.userDid("Brought over the memory of the Arbor before", [toldOf("memory", "The memory of the Arbor before", "new")])).finally(() => {
				this.taking = null;
				this.host?.tell({ type: "changed", what: "memory" });
			});
			return this.taking;
		},
		counts: async () => ({
			...(await this.with((store) => store.counts())), waiting: this.queue.reduce((sum, { lines }) => sum + lines.length, 0),
		}),
		search: async ({ words, session, project }, from) => {
			const given = wordsOf(words);
			const wanted = { words: given, session, places: project ? [project] : undefined, before: from ? Number(from) : undefined };
			const found = await this.with((store) => store.search({ ...wanted, most: PAGE + 1 }));
			const more = found.length > PAGE && found.pop() !== undefined;
			return { found: found.map((entry) => this.memo(entry, SHOWN, given)), next: more ? String(found[PAGE - 1].id) : null };
		},
		read: async (id) => {
			const [entry] = await this.with((store) => store.around(id, 0));
			if (!entry) throw new Error("This entry is no longer in the memory.");
			return this.memo(entry, MOST, []);
		},
		forget: async (session) => {
			this.forgotten.set(session, Date.now());
			for (const waiting of this.queue) if (waiting.session.id === session) waiting.lines.length = 0;
			const [last] = await this.with((store) => store.search({ words: [], session, most: 1 }));
			await this.with((store) => store.forget(session));
			const title = this.host?.sessions().find(({ id }) => id === session)?.title || last?.title || "(no name)";
			this.host?.userDid(`Took the session "${title}" out of the memory`, [toldOf("memory", title, "gone")]);
			this.host?.tell({ type: "changed", what: "memory" });
		},
	};

	private memo({ id, session, title, at, kind, text }: Entry, most: number, words: string[]): Memo {
		const now = this.host?.sessions().find((info) => info.id === session)?.title;
		const cut = text.length > most;
		return { id, session, title: now || title || "(no name)", at, kind, text: cut && words.length ? snippet(text, words, most) : clip(text, most), cut };
	}

	readonly source: ToolSource = {
		settings: [{
			key: "memory.on", page: "Memory", label: "Session memory",
			help: "Keeps what is said and done in every session on this computer, so that you and the model can search it later.",
			kind: { type: "switch" }, default: true,
		}],
		start: (host) => {
			this.host = host;
			this.wasOn = this.on();
			this.look(MISSED[0]);
		},
		tools: () => (this.on() ? [this.searchTool, this.readTool] : []),
		turnEnded: (session, items) => this.turn(session, items),
		changed: (what) => what === "settings" && this.switched(),
		stop: async () => {
			this.ended = true;
			clearTimeout(this.missed);
			// Two seconds are enough for a whole list; the program's end doesn't wait for a file that stays locked.
			await Promise.race([Promise.allSettled([this.writing, this.taking]).then(() => this.closeOld()), new Promise((done) => setTimeout(done, 2_000).unref())]);
			await this.store?.then((store) => store.close(), () => {});
		},
	};

	private readonly searchTool: Tool = {
		name: "memory_search", kind: "memory", outside: true, mostChars: 20_000, // Words of a page that another session read are in it, too.
		about: "Searches the user's earlier sessions: what they wrote, messages from other sessions and timers, answers, tool steps, requests of the browser. Use it before you ask the user to repeat something, and when they speak of earlier work, a decision or a name you don't know. An entry is found when it has all the words, also as parts of longer ones, in any language. The newest come first; memory_read gives one whole.",
		schema: {
			type: "object", required: ["words"], additionalProperties: false,
			properties: {
				words: { type: "string", description: "One to three telling words find more than a sentence." },
				kind: { type: "string", enum: KINDS, description: "user: what the user wrote; message: from other sessions, timers or outside; tool: tool steps; network: requests of the browser." },
				project: { type: "string", description: "Only sessions whose project or folder has this in its name." },
				days: { type: "number", description: "Only the last so many days." },
				session: { type: "string", description: "Only the session with this id. Your own is left out unless you name it." },
				most: { type: "number", description: "How many to give, 10 when left out, 50 at most." },
			},
		},
		check: (args) => ({ title: `Search the memory for "${clip(text(args, "words"), 60)}"`, inPlan: true, changes: [] }),
		run: async (args, context) => {
			const words = wordsOf(text(args, "words"));
			if (!words.length) throw new Error('"words" is empty. Give one or more words to look for.');
			const kind = KINDS.find((kind) => kind === args.kind);
			if (args.kind && !kind) throw new Error(`"kind" is one of ${KINDS.join(", ")}.`);
			const days = number(args, "days");
			const session = text(args, "session") || undefined;
			const most = Math.min(Math.max(number(args, "most") ?? 10, 1), 50);
			const wanted = {
				words, kind, session, most: most + 1, places: this.places(text(args, "project"), context.host),
				not: session || kind === "network" ? undefined : context.session.id, since: days ? Date.now() - days * 86_400_000 : undefined,
			};
			const found = await this.with((store) => store.search(wanted, () => context.signal.aborted));
			if (!found.length) return { ok: true, text: "Nothing found. Try fewer or shorter words, or another spelling." };
			const lines = found.slice(0, most).map((entry) => `${head(this.memo(entry, MOST, []))}\n  ${snippet(entry.text, words, 300)}`);
			if (found.length > most) lines.push("There are more: narrow it with another word, days, project or kind.");
			return { ok: true, text: lines.join("\n") };
		},
	};

	/** The projects and folders that have this in their name. */
	private places(name: string, host: Host): string[] | undefined {
		if (!name) return undefined;
		const has = (place: string) => place.toLowerCase().includes(name.toLowerCase());
		const folders = host.sessions().map((session) => session.folder).filter(has);
		return [...new Set([...host.projects().filter((project) => has(project.name) || has(project.folder)).map(({ id }) => id), ...folders, name])];
	}

	private readonly readTool: Tool = {
		name: "memory_read", kind: "memory", outside: true, mostChars: 30_000,
		about: "Gives an entry of the memory whole, and what stood around it in its session.",
		schema: {
			type: "object", required: ["id"], additionalProperties: false,
			properties: {
				id: { type: "number", description: "The number after # in what memory_search gave." },
				around: { type: "number", description: "So many entries before and after it too, 10 at most." },
			},
		},
		check: (args) => ({ title: `Read entry #${number(args, "id") ?? "?"} of the memory`, inPlan: true, changes: [] }),
		run: async (args: Args, _context: ToolContext) => {
			const id = number(args, "id");
			if (id === null) throw new Error('"id" is missing: memory_search gives it, after #.');
			const around = Math.min(Math.max(number(args, "around") ?? 0, 0), 10);
			const found = await this.with((store) => store.around(id, around));
			if (!found.length) throw new Error(`There is no entry #${id}. memory_search gives the numbers.`);
			const lines = found.map((entry) => `${head(this.memo(entry, MOST, []))}\n${clip(entry.text, entry.id === id ? MOST : 1_500)}`);
			return { ok: true, text: `Session ${found[0].session}, folder ${found[0].folder || "unknown"}\n\n${lines.join("\n\n")}` };
		},
	};
}

const WHAT: Record<Memo["kind"], string> = { user: "the user wrote", message: "a message", answer: "answer", tool: "tool step", network: "request of the browser" };
const head = (memo: Memo) => `#${memo.id} ${date(memo.at)}, ${WHAT[memo.kind]} in "${clip(memo.title, 80)}" (${memo.session})`;
