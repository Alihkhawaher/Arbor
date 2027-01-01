/**
 * What the providers by the user's own program share. The program, as its maker made it and as the user signed in to it, does the asking;
 * Arbor never sees that sign-in. It has only Arbor's tools: a call ends the answer, and the program waits until Arbor has the result. So
 * a call is asked about, shown and counted like any other. The program is only a cache of the chat: one that goes on as it began goes to
 * the same program, and for anything else, such as after a stop, a new one is told the whole.
 */

import { createHash } from "node:crypto";
import { type ModelAnswer, ModelError, type ModelInfo, type ModelRequest, type Piece, type Provider, type Server } from "../api";
import { Out } from "./answer";
import { all, type Json, Print } from "./common";
import { type Limits, load } from "./files";
import { answerOf, type Block, turnsOf } from "./messages";
import { type Find, Program } from "./program";
import { nearest } from "./table";

const IDLE = 5 * 60_000; // Windows lets nobody rename or delete the folder that it runs in.
const MOST = 4; // So many wait for the next message; each takes some 150 MB.

export type Turn = { role: string; content: Block[] };
/** What a chat begins with: anything else here is another chat. */
export type Start = Pick<ModelRequest, "model" | "tools" | "system" | "folder"> & { level: string; most: number };

export const isOlder = (one: string, other: string) => one.localeCompare(other, "en", { numeric: true }) < 0;
const printOf = (value: Json) => createHash("sha256").update(JSON.stringify(value)).digest("hex");

/** "until Monday 14:00", from a time in seconds or in ms; empty without one. */
export function until(at: number): string {
	return at ? ` until ${new Date(at * (at < 1e11 ? 1000 : 1)).toLocaleString([], { weekday: "long", hour: "2-digit", minute: "2-digit" })}` : "";
}

/** A chat's program, and how far it knows the chat. */
export abstract class Chat extends Program {
	head = "";
	told: string[] = []; // A print of each turn that it has.
	open: string[] = []; // The calls it waits for.
	busy = true;
	last = Date.now();
	account = ""; // Whose plan it began with.
	home?: string; // The folder of an own sign-in.
	private readonly results = new Map<string, Json>();
	private readonly calls = new Map<string, (result: Json) => void>();
	private rest?: ReturnType<typeof setTimeout>;

	/** Its first words, and whether Arbor may use it. Without a start it is only asked for its models. */
	abstract begin(start: Start | null, signal: AbortSignal): Promise<unknown>;
	/** Tells a new program the whole, and asks for the answer to its last turn. */
	abstract tellAll(turns: Turn[], signal: AbortSignal): Promise<void>;
	/** Asks a program that knows the rest. */
	abstract ask(content: Block[], signal: AbortSignal): Promise<void>;
	/** Reads one answer; false when the program must not go on after it, as it would by itself. */
	abstract read(out: Out, signal: AbortSignal): Promise<boolean>;
	/** A tool's result in the program's own words. */
	protected abstract resultOf(content: Block[], isError: boolean): Json;

	/** Whether these turns begin with all that it knows, and it can be told the rest. */
	goesOn(head: string, turns: string[], rest: Turn[]): boolean {
		if (this.gone || this.busy || this.head !== head || rest.length !== 1 || rest[0].role !== "user") return false;
		if (this.told.some((print, at) => print !== turns[at])) return false;
		const results = rest[0].content.filter(({ type }) => type === "tool_result");
		// A PDF has no form as a tool's result there.
		return results.length === this.open.length && (results.length ? results.length === rest[0].content.length
			&& !JSON.stringify(results.map(({ content }) => all(content).map(({ type }) => type))).includes("document") : true);
	}

	async goOn({ content }: Turn, signal: AbortSignal) {
		if (!this.open.length) return this.ask(content, signal);
		for (const { tool_use_id: id, content: said, is_error } of content) {
			const result = this.resultOf(typeof said === "string" ? [{ type: "text", text: said }] : all(said), !!is_error);
			const answer = this.calls.get(id);
			if (answer) answer(result);
			else this.results.set(id, result); // It may ask for one after the other.
			this.calls.delete(id);
		}
		this.open = [];
	}

	/** The program wants this call's result, now or when Arbor has it. */
	protected wants(id: string, answer: (result: Json) => void) {
		if (this.results.has(id)) answer(this.results.get(id));
		else this.calls.set(id, answer);
		this.results.delete(id);
	}

	wait(on: boolean) {
		this.busy = !on;
		this.last = Date.now();
		clearTimeout(this.rest);
		this.hold(!on);
		if (on) this.rest = setTimeout(() => this.end(), IDLE).unref();
	}
}

/** One program for all of a kind. `find`: its file and first arguments, or null. */
export interface Kind {
	find: Find;
	missing: string; // What to say then.
	limits: Limits;
	tool: string; // Stands before each tool's name in the program.
	open(command: string[], provider: Provider, start: Start | null, home?: string): Chat;
	account(command: string[], signal: AbortSignal, home?: string): Promise<string | null>; // The mail address, empty when it isn't said; null: nobody is signed in with a plan.
	hosts: string[]; // Where its maker has the user sign in.
	signIn(command: string[], home: string, signal: AbortSignal, open: (address: string) => boolean, at: { code?: (code: string) => void }): Promise<void>; // `open`: false when it isn't the maker's.
	signOut(command: string[], signal: AbortSignal, home: string): Promise<unknown>;
	models(told: Json, provider: Provider): ModelInfo[];
}

/** The API wants one turn of each side after the other, results first. */
const joined = (turns: Turn[]) => turns.reduce<Turn[]>((out, { role, content }) => {
	if (out.at(-1)?.role === role) out.at(-1)!.content.push(...content);
	else out.push({ role, content: [...content] });
	return out;
}, []);

/** `homeOf`: the folder of a provider's own sign-in. */
export function byProgram(kind: Kind, homeOf: (account?: string) => string | undefined) {
	const chats = new Map<string, Chat>();
	const open = (found: string[] | null, provider: Provider, start: Start | null) => {
		if (!found) throw new ModelError("refused", `${provider.name}: ${kind.missing}`);
		const home = homeOf(provider.account);
		return Object.assign(kind.open(found, provider, start, home), { home });
	};
	const find = async () => await kind.find() ?? Promise.reject(new ModelError("refused", kind.missing));
	/** Asked anew each time. A chat that began there with another account gets a new program for its next message. */
	async function account(home?: string) {
		const command = await find();
		const name = await kind.account(command, AbortSignal.timeout(30_000), home).catch((error) => error.kind === "refused" ? Promise.reject(error) : null);
		if (name) for (const chat of chats.values()) if (chat.home === home && chat.account !== name) chat.busy ? (chat.head = "") : chat.end();
		return { command, name };
	}
	/** A call has the program's name for the tool in the program, and Arbor's in Arbor. */
	const named = (turns: Turn[]): Turn[] => turns.map(({ role, content }) =>
		({ role, content: content.map((block) => block.type === "tool_use" ? { ...block, name: kind.tool + block.name } : block) }));

	async function send({ provider }: Server, request: ModelRequest, signal: AbortSignal, piece: (piece: Piece) => void): Promise<ModelAnswer> {
		const { name, id: of } = provider;
		const { model, tools, system, folder } = request;
		const out = new Out(piece);
		const by = `${of}/${model.id}`;
		const messages = await load(request.messages, model.takes, kind.limits);
		const start: Start = { model, tools, system, folder, level: nearest(request.thinking, model.thinking), most: request.maxOutput || model.maxOutput };
		const turns = named(turnsOf({ ...request, messages }, by, new Print()));
		const prints = turns.map(printOf);
		const found = await kind.find();
		const head = printOf([found, provider.account ?? "", { ...start, model: model.id }]);
		const key = `${of} ${request.session}`;
		let chat = chats.get(key);
		if (chat?.busy) chat = undefined;
		const rest = turns.slice(chat?.told.length);
		try {
			if (chat?.goesOn(head, prints, rest)) {
				chat.wait(false);
				await chat.goOn(rest[0], signal);
			} else {
				chat?.end();
				chat = open(found, provider, start);
				chat.head = head;
				await chat.begin(start, signal);
				await chat.tellAll(joined(turns), signal);
			}
			const isWhole = await chat.read(out, signal);
			const answer = out.whole(of, model, null);
			if (!isWhole || !request.session) chat.end();
			else {
				chat.open = answer.calls.map(({ id }) => id);
				chat.told = [...prints, ...named([{ role: "assistant", content: answerOf(answer, by, new Print()) }]).map(printOf)];
				chat.wait(true);
				if (chats.get(key) !== chat) chats.get(key)?.end();
				chats.set(key, chat);
				for (const [other, one] of [...chats].filter(([, one]) => !one.busy).sort(([, a], [, b]) => a.last - b.last).slice(0, -MOST)) {
					one.end();
					chats.delete(other);
				}
			}
			return answer;
		} catch (error) {
			chat?.end();
			const { kind: why, message, wait } = signal.aborted ? new ModelError("stopped", "Stopped.")
				: error instanceof ModelError ? error : new ModelError("refused", `${name} couldn't be asked: ${error}`);
			throw new ModelError(why, message, wait, out.begun, false, [], out.said.prompt || out.said.written ? out.usage(of, model) : null);
		}
	}

	return {
		send, find: kind.find, async list({ provider }: Server, signal: AbortSignal) {
			const chat = open(await kind.find(), provider, null);
			try {
				return kind.models(await chat.begin(null, signal), provider);
			} finally {
				chat.end();
			}
		},
		account, hosts: kind.hosts,
		async signIn(home: string, signal: AbortSignal, page: (address: string) => boolean, at: { code?: (code: string) => void }) {
			await kind.signIn(await find(), home, signal, page, at);
			signal.throwIfAborted();
			if ((await account(home)).name === null) throw new ModelError("key", "Nobody was signed in with a subscription. Try it again.");
		},
		/** Signs out in this folder. Without a connection or the program it is enough that the folder goes. */
		async leave(home: string) {
			for (const chat of chats.values()) if (chat.home === home) chat.end();
			await find().then((command) => kind.signOut(command, AbortSignal.timeout(15_000), home)).catch(() => {});
		},
		close: () => chats.forEach((chat) => chat.end()),
	};
}
