/** Follows a session as it runs, and with it each of its sub sessions while that waits for the user. For the chat and for scripts. */

import { applyChange, type Ask, type Chat, type Event, type Item, type Live, type Message, type ModelRef, type NewSession, type Program, type SessionInfo, type ToolItem } from "../api";
import type { Options } from "./args";

/** What the command line has of the program; a page in a browser gets a shell of its own besides. */
export type Core = Omit<Program, "shell">;

export interface Waiting { session: string; item: ToolItem & { ask: Ask } }
type Held = { chat: Chat | null; early: Extract<Event, { type: "chat" }>[] };

export const rests = (info: SessionInfo | null) => !info || info.state === "idle" || info.state === "failed";

export class Following {
	live: Live | null = null;
	/** All calls that wait for the user, those of this session first. */
	waiting: Waiting[] = [];
	/** Every session there is, by its id. */
	readonly sessions = new Map<string, SessionInfo>();
	#held = new Map<string, Held>();
	#leave: () => void;

	/** `changed` is called after every change of anything here; `failed` when a chat can't be opened. */
	private constructor(private readonly program: Core, readonly id: string, private readonly changed: () => void, private readonly failed: (error: unknown) => void) {
		this.#leave = program.listen((event) => this.#hear(event));
	}

	static async start(program: Core, id: string, changed: () => void, failed: (error: unknown) => void): Promise<Following> {
		const following = new Following(program, id, changed, failed);
		try {
			for (const info of await program.backend.sessions()) {
				if (!following.sessions.has(info.id)) following.sessions.set(info.id, info);
			}
			await following.#open(id);
			for (const info of following.sessions.values()) following.#lookAfter(info);
		} catch (error) {
			following.end();
			throw error;
		}
		return following;
	}

	get chat(): Chat { return this.#held.get(this.id)!.chat!; }
	get info(): SessionInfo | null { return this.sessions.get(this.id) ?? null; }

	end(): void {
		this.#leave();
		for (const id of this.#held.keys()) this.program.backend.close(id).catch(() => {});
		this.#held.clear();
	}

	async #open(id: string): Promise<void> {
		// While it is opened anew, the chat as it was stays to be seen.
		const before = this.#held.get(id);
		const held: Held = { chat: before?.chat ?? null, early: [] };
		this.#held.set(id, held);
		const chat = await this.program.backend.open(id);
		if (before) void this.program.backend.close(id).catch(() => {});
		if (this.#held.get(id) !== held) return;
		held.chat = { ...chat, items: [...chat.items] };
		const { early } = held;
		held.early = [];
		this.#opening.delete(id);
		for (const { rev, change } of early) applyChange(held.chat, rev, change);
		this.#look();
	}
	/** Chats that are on their way: their changes are kept until they are there. */
	#opening = new Set<string>();

	#hear(event: Event): void {
		if (event.type === "chat") {
			const held = this.#held.get(event.session);
			if (!held) return;
			if (!held.chat || this.#opening.has(event.session)) held.early.push(event);
			else if (!applyChange(held.chat, event.rev, event.change)) {
				this.#opening.add(event.session);
				this.#open(event.session).catch(this.failed);
			}
			this.#look();
		} else if (event.type === "live" && event.session === this.id) {
			this.live = event.live;
			this.changed();
		} else if (event.type === "session") {
			this.sessions.set(event.info.id, event.info);
			this.#lookAfter(event.info);
			this.changed();
		} else if (event.type === "sessionGone") {
			this.sessions.delete(event.session);
			if (event.session !== this.id) this.#held.delete(event.session);
			this.#look();
		}
	}

	/** Opens a sub session, however deep, when it waits for the user, and lets it go afterwards. */
	#lookAfter(info: SessionInfo): void {
		if (info.id === this.id) return;
		let parent: SessionInfo | undefined = info;
		for (let deep = 0; parent && parent.id !== this.id && deep < 20; deep++) parent = this.sessions.get(parent.parent ?? "");
		if (parent?.id !== this.id) return;
		const waits = info.state === "waitsForYou";
		if (waits && !this.#held.has(info.id)) this.#open(info.id).catch(this.failed);
		if (!waits && this.#held.delete(info.id)) {
			this.program.backend.close(info.id).catch(() => {});
			this.#look();
		}
	}

	#look(): void {
		const own = this.#held.get(this.id);
		const others = [...this.#held.values()].filter((held) => held !== own);
		this.waiting = [own, ...others].flatMap((held) =>
			(held?.chat?.items ?? []).filter((item): item is Waiting["item"] => item.type === "tool" && item.state === "waits" && !!item.ask)
				.map((item) => ({ session: held!.chat!.session, item })));
		if (own?.chat) this.changed();
	}
}

/** Gives the items of a chat in their order, each once and as soon as nothing of it changes any more. */
export class Flow {
	/** The last one given. */
	last = 0;

	/** `resting`: no turn runs. The first item that still changes stops it: it is `open`. */
	next(items: readonly Item[], resting: boolean): { done: Item[]; open: Item[] } {
		let at = items.length;
		while (at > 0 && items[at - 1].id > this.last) at--;
		const from = at;
		while (at < items.length && (resting || over(items[at], at === items.length - 1))) at++;
		if (at > from) this.last = items[at - 1].id;
		return { done: items.slice(from, at), open: items.slice(at) };
	}
}

function over(item: Item, last: boolean): boolean {
	if (item.type === "tool") return ["done", "failed", "refused", "stopped"].includes(item.state);
	if (item.type === "thinking") return !last || item.took !== null;
	return item.type !== "text" || !last;
}

/** The session with this id, or with the only one that begins so. */
export function sessionNamed(sessions: SessionInfo[], id: string): SessionInfo {
	const found = sessions.filter((one) => one.id.startsWith(id));
	const exact = found.find((one) => one.id === id) ?? (found.length === 1 ? found[0] : null);
	if (!exact) throw new Error(found.length ? `Several sessions begin with "${id}": give more of it.` : `There is no session "${id}". See: arbor sessions`);
	return exact;
}

/** A session to go on with, by the options: the folder's last one, or one by its id or the beginning of that. */
export function pastSession(sessions: SessionInfo[], options: Options): SessionInfo | null {
	if (options.resume) {
		const exact = sessionNamed(sessions, options.resume);
		if (exact.recorded) throw new Error("This session came with Arbor: it is there to look at, not to go on with.");
		return exact;
	}
	if (!options.continue) return null;
	const same = (folder: string) => (process.platform === "win32" ? folder.toLowerCase() : folder);
	const here = sessions.filter((one) => !one.recorded && !one.parent && same(one.folder) === same(options.folder));
	if (!here.length) throw new Error("There is no session in this folder yet.");
	return here.reduce((last, one) => (one.updated > last.updated ? one : last));
}

/** The model that is meant by "provider/model", or by the model's name alone when only one provider has it. */
export async function modelNamed(program: Core, words: string): Promise<ModelRef> {
	const providers = await program.backend.providers();
	const given = providers.find(({ id }) => words.startsWith(`${id}/`));
	// With its provider named, it is taken at its word: some servers don't list all they have.
	if (given) return { provider: given.id, model: words.slice(given.id.length + 1) };
	const lists = await Promise.all(providers.map(async ({ id }) => {
		const models = await program.backend.models(id, false).catch(() => []);
		return models.filter((model) => model.id === words || model.name === words).map((model) => ({ provider: id, model: model.id }));
	}));
	const found = lists.flat();
	if (found.length === 1) return found[0];
	throw new Error(found.length ? `Several providers have "${words}": ${found.map(({ provider, model }) => `${provider}/${model}`).join(", ")}` : `No provider has a model "${words}". See: arbor providers`);
}

/** What the options say of a session; the engine fills in the rest. */
export async function wanted(program: Core, options: Options): Promise<Omit<NewSession, "folder">> {
	return {
		...(options.model ? { model: await modelNamed(program, options.model) } : {}),
		...(options.thinking ? { thinking: options.thinking } : {}),
		...(options.plan ? { mode: "plan" as const } : {}),
		...(options.bypass || options.secure ? { asking: options.bypass ? "bypass" as const : "secure" as const } : {}),
	};
}

/** A message with the files it names as "@path", so far as they are there. */
export async function messageOf(program: Core, folder: string, text: string, files: string[] = []): Promise<Message> {
	const named = [...text.matchAll(/(?:^|\s)@(?:"([^"\n]+)"|(\S+))/g)].map((match) => match[1] ?? match[2]);
	const there = named.length ? await program.workspace.exist(folder, named) : [];
	return { text, files: [...new Set([...files, ...there.filter((path) => path !== null)])] };
}
