import {
	type Answer, type Ask, applyChange, type Change, type Chat, type Event, type Item, type Message, type Privacy, type Private, type Program, type SessionInfo, type ToolItem, type Usage,
} from "../api";
import { madeUpSession } from "./host";
import { MODEL, PROVIDER } from "./models";

/** What a made-up turn can do in its session. Each call is a change of the chat, told to who listens. */
export interface Play {
	session: SessionInfo;
	message: Message;
	/** Text in pieces, a moment between them when `slow` is given. */
	text(text: string, slow?: number): Promise<void>;
	think(text: string, took: number): void;
	note(text: string, level?: "info" | "error"): void;
	/** A step that begins now; `set` changes it. */
	tool(fields: Partial<ToolItem>): { item: ToolItem; set(fields: Partial<ToolItem>): void; more(output: string): void };
	/** Waits for the user. */
	ask(fields: Partial<ToolItem> & { ask: Ask }): Promise<Answer>;
	/** A sub session with a turn of its own; done when that is over. */
	sub(title: string, turn: Played): Promise<void>;
	stopped: AbortSignal;
}
export type Played = (play: Play) => Promise<void>;

export interface MadeUpProgram extends Omit<Program, "shell"> {
	list: SessionInfo[];
	/** Every call that changes something, as [name, ...arguments]. */
	calls: unknown[][];
	tell(event: Event): void;
}

export const FOUND: Private[] = [
	{ mark: "a1", what: "the password of “Shop”", place: "src/shop.ts, line 12 (commit a1b2c3d)", path: "/made-up/src/shop.ts", line: 12 },
	...["b2c3d4e", "c3d4e5f", "d4e5f6a", "e5f6a7b"].map((commit) => ({ mark: "a1", what: "the password of “Shop”", place: `src/shop.ts, line 12 (commit ${commit})`, path: "/made-up/src/shop.ts", line: 12 })),
	{ mark: "b2", what: "a mail address", place: "the message of commit a1b2c3d", path: null, line: 0 },
];
export const madeUpPrivacy: Privacy = { look: async () => ({ found: FOUND, more: 0, remotes: ["origin"] }), fine: async () => {}, takeOut: async () => "REMOVED stands there now." };
const MADE_UP_USAGE: Usage = {
	model: { provider: PROVIDER.id, model: MODEL.id }, at: 0, prompt: 1000, cached: 900, written: 50, readSpeed: 1000, writeSpeed: 50, measured: false,
	firstPiece: 1, time: 2, drafted: 0, draftsKept: 0, cost: null,
};

/** A program whose sessions play the given turns, one for each message; for whoever shows sessions. It keeps nothing on the disk. */
export function madeUpProgram(turns: Played[], more: Partial<Record<Exclude<keyof Program, "listen" | "shell">, object>> = {}): MadeUpProgram {
	const hearers = new Set<(event: Event) => void>();
	const chats = new Map<string, Chat>();
	const waiting = new Map<string, (answer: Answer) => void>();
	const stoppers = new Map<string, AbortController>();
	const providers = [PROVIDER];
	let ids = 0;
	const tell = (event: Event) => hearers.forEach((hear) => hear(structuredClone(event)));
	const infoOf = (id: string) => {
		const found = program.list.find((one) => one.id === id);
		if (!found) throw new Error(`There is no session ${id}.`);
		return found;
	};
	const set = (id: string, fields: Partial<SessionInfo>) => {
		tell({ type: "session", info: Object.assign(infoOf(id), fields) });
	};
	const chatOf = (id: string) => {
		if (!chats.has(id)) chats.set(id, { session: id, rev: 0, items: [], more: false });
		return chats.get(id)!;
	};
	const change = (id: string, made: Change) => {
		const chat = chatOf(id);
		const rev = chat.rev + 1;
		applyChange(chat, rev, structuredClone(made));
		tell({ type: "chat", session: id, rev, change: made });
	};
	const add = <T extends Item>(id: string, item: T): T => {
		change(id, { type: "add", item });
		return item;
	};
	const next = () => ({ id: ++ids, at: Date.now() });

	async function play(session: SessionInfo, message: Message, turn: Played): Promise<void> {
		const { id } = session;
		const stopper = new AbortController();
		stoppers.set(id, stopper);
		const tool: Play["tool"] = (fields) => {
			const item = add(id, {
				...next(), type: "tool", tool: "run", kind: "command", state: "running", title: "", detail: "", detailKind: "text", written: 0, ask: null,
				output: "", files: [], session: null, took: null, cut: false, ...fields,
			});
			return {
				item,
				set: (changed) => change(id, { type: "set", id: item.id, fields: changed }),
				more: (text) => change(id, { type: "more", id: item.id, text }),
			};
		};
		add(id, { ...next(), type: "message", from: { by: "user" }, ...message });
		set(id, { state: "working" });
		try {
			await turn({
				session, message, tool, stopped: stopper.signal,
				async text(text, slow = 0) {
					const item = add(id, { ...next(), type: "text", text: "" });
					for (const piece of text.match(/[\s\S]{1,7}/g) ?? []) {
						if (slow) await new Promise((done) => setTimeout(done, slow));
						if (stopper.signal.aborted) return;
						change(id, { type: "more", id: item.id, text: piece });
					}
				},
				think: (text, took) => void add(id, { ...next(), type: "thinking", text, took }),
				note: (text, level = "info") => void add(id, { ...next(), type: "note", level, text }),
				async ask(fields) {
					const { item, set: changed } = tool({ state: "waits", ...fields });
					set(id, { state: "waitsForYou" });
					const answer = await new Promise<Answer>((done) => waiting.set(`${id} ${item.id}`, done));
					changed({ ask: null, took: 5, ...(answer.type === "approval" && !answer.yes ? { state: "refused", refusedBy: answer.nobody ? "nobody" : "user" } : { state: "done" }) });
					set(id, { state: "working" });
					return answer;
				},
				async sub(title, its) {
					const sub = madeUpSession({ id: `sub-${++ids}`, title, parent: id, folder: session.folder, state: "idle" });
					program.list.push(sub);
					await play(sub, { text: title, files: [] }, its);
				},
			});
			set(id, { state: "idle", updated: Date.now() });
		} catch (error) {
			add(id, { ...next(), type: "note", level: "error", text: (error as Error).message });
			set(id, { state: "failed", updated: Date.now() });
		}
	}

	/** What the test gives, then what is here; anything else fails and says so. */
	const service = (name: string, here: object = {}) =>
		new Proxy({ ...here, ...more[name as keyof typeof more] } as Record<string, unknown>, {
			get: (all, call) => (typeof call === "symbol" || call === "then" || call in all ? all[call as string] : async () => {
				throw new Error(`The made-up program has no ${name}.${call}.`);
			}),
			has: () => true,
		}) as never;
	const noted = <Args extends unknown[], Result>(name: string, work: (...args: Args) => Result) => async (...args: Args) => {
		program.calls.push([name, ...args]);
		return work(...args);
	};

	const program: MadeUpProgram = {
		list: [], calls: [], tell,
		listen(hear) {
			hearers.add(hear);
			return () => void hearers.delete(hear);
		},
		backend: service("backend", {
			sessions: async () => structuredClone(program.list),
			create: noted("create", (made) => {
				const info = madeUpSession({ title: "", ...(made as object), id: `made-${++ids}`, state: "idle", created: Date.now(), updated: Date.now() });
				program.list.push(info);
				tell({ type: "session", info });
				return structuredClone(info);
			}),
			remove: noted("remove", (id: string) => {
				program.list.splice(program.list.indexOf(infoOf(id)), 1);
				tell({ type: "sessionGone", session: id });
			}),
			change: noted("change", (id: string, changed: object) => set(id, changed)),
			open: async (id: string) => structuredClone(chatOf(id)),
			close: async () => {},
			item: async (id: string, item: number) => structuredClone(chatOf(id).items.find((one) => one.id === item)),
			send: noted("send", (id: string, message: Message) => {
				const turn = turns.shift();
				if (!turn) throw new Error("The test gives no more turns.");
				void play(infoOf(id), message, turn);
			}),
			carryOut: noted("carryOut", (id: string) => (set(id, { mode: "act" }), false)),
			stop: noted("stop", (id: string) => stoppers.get(id)?.abort()),
			answer: noted("answer", (id: string, item: number, answer: Answer) => {
				const take = waiting.get(`${id} ${item}`);
				if (!take) throw new Error("Nothing waits for this answer any more.");
				take(answer);
				waiting.delete(`${id} ${item}`);
			}),
			chatFile: async (id: string, as: "markdown" | "html" | "text") => ({
				name: `${infoOf(id).title || "Session"}.${{ markdown: "md", html: "html", text: "txt" }[as]}`, text: `# ${infoOf(id).title}\n\n${chatOf(id).items.map((item) => ("text" in item ? `${item.text}\n` : "")).join("\n")}`,
			}),
			context: async () => ({ window: 32_000, compactAt: 28_000, least: 0, stays: 0, mostStays: 0, parts: { system: 3000, rules: 0, tools: 5000, user: 0, answers: 0, results: 0, media: 0, summary: 0 } }),
			stats: async () => [MADE_UP_USAGE],
			providers: async () => providers,
			models: async () => [MODEL],
		}),
		workspace: service("workspace", { skills: async () => [], exist: async (_: string, paths: string[]) => paths.map(() => null), find: async () => [], changes: async () => [] }),
		mcp: service("mcp"), vault: service("vault"), vaultSync: service("vaultSync", { state: async () => ({ can: false, why: "", now: null, last: null }) }), connectors: service("connectors"), media: service("media", { makes: async () => [] }), memory: service("memory"), browser: service("browser"), schedules: service("schedules"), history: service("history"), files: service("files"),
		notices: service("notices", { list: async () => ({ rows: [], more: false, fresh: 0 }), seen: async () => {} }), privacy: service("privacy", madeUpPrivacy), accounts: service("accounts"),
	};
	return program;
}
