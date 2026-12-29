/** The tools by which sessions find, start, tell and read each other. A sub session's report goes to its parent by the engine. */

import { resolve } from "node:path";
import {
	type Args, type Asking, type Check, covers, type FindPrivate, type ModelRef, type SessionInfo, type State, type Tool, type ToolContext, type ToolResult,
	type ToolSource,
} from "../api";
import { ADVISER, Advisers } from "./adviser";
import { isIn } from "./calls";
import type { Core } from "./engine";
import { reason } from "./disk";
import { lastWords, Log, sentAs } from "./log";
import { dayOf } from "./prompt";
import { readRef } from "./servers";
import { samePath } from "./store";

/** So that sessions can't keep each other busy without end. */
const MOST_STARTS = { count: 5, within: 10 * 60_000 };
const MOST_SENT = { count: 6, within: 60_000 };
const DEEPEST = 3;
const LONGEST_MESSAGE = 8_000;
const MOST_LISTED = 30;
/** Of what is looked up in the chat itself, in characters at a time. */
const ONE_PART = 12_000;
const MOST_MODELS = 60;

/** As the user sees them. */
const NAMES: Record<Asking, string> = { secure: "Secure", auto: "Auto", bypass: "Bypass" };
const STATES: Record<State, string> = {
	idle: "rests",
	working: "works",
	waitsForYou: "waits for the user",
	waitsForOthers: "waits for something it started",
	failed: "failed",
};

const text = (args: Args, key: string): string => {
	const value = args[key];
	return typeof value === "string" ? value.trim() : typeof value === "number" ? String(value) : "";
};
const line = (words: string, most = 100) => {
	const one = words.replace(/\s+/g, " ").trim();
	return one.length > most ? `${one.slice(0, most - 1)}…` : one;
};
const schema = (properties: Record<string, string>, required: string[] = []) => ({
	type: "object",
	properties: Object.fromEntries(Object.entries(properties).map(([key, description]) => [key, { type: "string", description }])),
	required, additionalProperties: false,
});
const listed = (models: ModelRef[]) => models.slice(0, MOST_MODELS).map(({ provider, model }) => `- ${provider}/${model}`).join("\n");
const fine = (words: string, session?: string): ToolResult => ({ ok: true, text: words, ...(session && { session }) });

export class SessionTools implements ToolSource {
	readonly #recent = new Map<string, number[]>();
	readonly #tools: Tool[];
	readonly advisers: Advisers;

	constructor(private readonly core: Core, find?: FindPrivate) {
		this.advisers = new Advisers(core, find, (words) => this.#allModels(words), (session) => this.#limit("messages", session, MOST_SENT));
		this.#tools = [...this.#make(), this.advisers.tool, core.rules.tool];
	}

	tools(): Tool[] {
		return this.#tools;
	}

	/** Throws when there were too many lately. */
	#limit(what: string, session: string, { count, within }: typeof MOST_SENT) {
		const key = `${what} ${session}`;
		const recent = (this.#recent.get(key) ?? []).filter((at) => at > Date.now() - within);
		if (recent.length >= count) {
			throw new Error(
				`Not done: ${count} ${what} within ${within / 60_000} min is the most. End your turn; answers come to you by themselves.`,
			);
		}
		this.#recent.set(key, [...recent, Date.now()]);
	}

	/** In Secure only its parent, and what works in its folder. */
	#sees({ id, folder, asking, parent }: SessionInfo, other: SessionInfo): boolean {
		return asking !== "secure" || [id, parent].includes(other.id) || (other.adviser === true && other.parent === id) || isIn(samePath(folder), samePath(other.folder));
	}

	/** Whether this session may tell it nothing. The one that started it always hears it. */
	#isAbove(to: SessionInfo, { id, asking, parent }: SessionInfo): boolean {
		return to.id !== id && to.id !== parent && !covers(asking, to.asking);
	}

	/** What a new session may do. */
	#permission(args: Args, { asking }: SessionInfo): Asking {
		const wanted = text(args, "permission").toLowerCase() || asking;
		if (!Object.hasOwn(NAMES, wanted)) throw new Error(`"${wanted}" is no permission. There are: ${Object.keys(NAMES).join(", ")}.`);
		if (!covers(asking, wanted as Asking))
			throw new Error(`Not started: this session is in ${NAMES[asking]}, and one that it starts may do no more than itself. Leave \`permission\` out for the same. Only the user gives a session more, in that session.`);
		return wanted as Asking;
	}

	#find(id: string, session: SessionInfo): SessionInfo {
		if (!this.core.store.has(id) || !this.#sees(session, this.core.info(id))) throw new Error(`There is no session "${id}". list_sessions names them.`);
		return this.core.info(id);
	}

	/** When a message is for an adviser: the one it names, or whichever this session has. */
	#adviser(args: Args, session: SessionInfo): SessionInfo | typeof ADVISER | null {
		const id = text(args, "session");
		if (/^\/?advis[eo]r$/i.test(id)) return ADVISER;
		const to = this.core.store.has(id) ? this.core.info(id) : null;
		if (!to?.adviser) return null;
		if (to.parent !== session.id) throw new Error("Not sent: that is the adviser of another session, and its answers go there. Ask your own.");
		return to;
	}

	#list({ session }: ToolContext): string {
		const all = this.core.sessions().filter((one) => !one.recorded && this.#sees(session, one));
		const shown = all.filter((one, n) => n < MOST_LISTED || one.state !== "idle" || one.id === session.id);
		const rows = shown.map((one) => {
			const what = [
				one.id === session.id ? "this is you" : STATES[one.state],
				one.id === session.parent && "started you",
				one.parent === session.id && (one.adviser ? "your adviser" : "your sub session"),
				one.adviser && one.parent !== session.id && "an adviser, which only the session that asked it can write to",
				!one.adviser && this.#isAbove(one, session) && "may do more than you, so you can't write to it",
			];
			return `- ${one.id}: "${line(one.title)}", ${what.filter(Boolean).join(", ")}, last used ${dayOf(one.updated)}, in ${one.folder}`;
		});
		const rest = all.length - shown.length;
		return rows.join("\n") + (rest ? `\n${rest} older ones are not listed.` : "");
	}

	/** Of all providers, for `/models`. One whose server doesn't answer is named with the reason. */
	async #allModels(words: string): Promise<string> {
		const { core } = this;
		const lists = await Promise.all(core.store.providers.get().map(async ({ id, name }) => {
			const list = await this.#models(id, words).catch((error) => `Its server gave no list: ${reason(error)}`);
			return `${name}:\n${list}`;
		}));
		return lists.join("\n\n") || "No provider is set up.";
	}

	async #models(provider: string, words: string): Promise<string> {
		const { core } = this;
		const providers = core.store.providers.get();
		if (!provider && words.trim()) {
			const { found } = await core.servers.named(words);
			return found.length ? listed(found) : "No provider has a model of that name.";
		}
		if (!provider) {
			const rows = providers.map(({ id, name }) => `- ${id}: ${name}`);
			return rows.length
				? `Providers. With \`provider\` you get the models of one:\n${rows.join("\n")}`
				: "No provider is set up.";
		}
		if (!providers.some(({ id }) => id === provider))
			throw new Error(`There is no provider "${provider}". There are: ${providers.map(({ id }) => id).join(", ")}.`);
		const wanted = words.toLowerCase().split(/\s+/);
		const models = (await core.servers.models(provider, false)).filter(({ id, name }) =>
			wanted.every((word) => `${id} ${name}`.toLowerCase().includes(word)),
		);
		const rows = models.slice(0, MOST_MODELS).map(({ id, context, takes }) => {
			const about = [
				context ? `${Math.round(context / 1000)}k context` : "",
				takes.length ? `takes ${takes.join(", ")}` : "",
			].filter(Boolean);
			return `- ${provider}/${id}${about.length ? ` (${about.join("; ")})` : ""}`;
		});
		if (models.length > MOST_MODELS) rows.push(`${models.length - MOST_MODELS} more: give words of the name.`);
		return rows.join("\n") || "No model there has these words in its name.";
	}

	/** The model a new session is asked for, as "provider/model" or by its name alone, or an error that names what there is. */
	async #model(name: string) {
		if (!name.trim()) return undefined;
		const { found, silent } = await this.core.servers.named(name);
		if (found.length === 1) return found[0];
		if (found.length) throw new Error(`Several models fit "${name}". Write one of them:\n${listed(found)}`);
		const without = silent.length ? ` These providers didn't say what they have: ${silent.join(", ")}.` : "";
		const ref = readRef(name);
		const of = this.core.store.providers.get().some(({ id }) => id === ref?.provider) ? ref!.provider : "";
		throw new Error(`No model fits "${name}".${without}\n${await this.#models(of, "").catch(() => "")}`.trimEnd());
	}

	#depth(id: string): number {
		let depth = 0;
		for (let at = this.core.store.session(id).parent; at && this.core.store.has(at); at = this.core.store.session(at).parent)
			depth++;
		return depth;
	}

	#make(): Tool[] {
		const { core } = this;
		const reads = (title: string): Check => ({ title, inPlan: true, changes: [] });
		return [
			{
				name: "list_sessions", kind: "session", schema: schema({}),
				about: "Lists the user's sessions: id, name, state and folder of each.",
				check: () => reads("List the sessions"),
				run: async (_, context) => fine(this.#list(context)),
			},
			{
				name: "read_session", kind: "session",
				about: "Gives what another session said last.",
				schema: schema({ session: "Its id.", answers: "How many of its last answers, 1 when left out, 20 at most." }, [
					"session",
				]),
				check: (args, { session }) => {
					const { id, title } = this.#find(text(args, "session"), session);
					return reads(`Read "${line(title || id)}"`);
				},
				async run(args, { session }) {
					const id = text(args, "session");
					// Its words may say what it read there.
					if (new Log(core.store.log(id)).outside) core.talk(session.id).outside = true;
					const words = lastWords(core.store.log(id), Math.min(20, Math.max(1, Number(text(args, "answers")) || 1)));
					return {
						...fine(`It ${STATES[core.info(id).state]}.\n\n${words.join("\n\n---\n\n") || "It has said nothing yet."}`),
						session: id,
					};
				},
			},
			{
				name: "look_back", kind: "session", mostChars: ONE_PART + 200,
				about: "Gives you what stood at a number of this chat: a message, an answer, or a call with its result. For what was taken out when the chat got too long.",
				schema: schema({ number: "The number.", part: "Which part of a long one, 1 when left out." }, ["number"]),
				check: (args) => reads(`Look back at number ${text(args, "number")}`),
				run: async (args, { session }) => {
					const number = Number(text(args, "number").replace(/\D/g, ""));
					const found = sentAs(core.store.log(session.id), number);
					if (!found?.text) throw new Error(`There is nothing for you at number ${number}. The note at the start of the chat has the numbers of what was taken out.`);
					const parts = Math.ceil(found.text.length / ONE_PART);
					const part = Math.min(parts, Math.max(1, Math.floor(Number(text(args, "part"))) || 1));
					const words = found.text.slice((part - 1) * ONE_PART, part * ONE_PART);
					return { ...fine(parts > 1 ? `[Part ${part} of ${parts}]\n${words}` : words), files: part === 1 ? found.files : [] };
				},
			},
			{
				name: "send_to_session", kind: "session",
				about: "Sends a message to another session that may do no more than you, or to the one that started you. One that rests begins a turn with it, one that works gets it at its next step. An answer comes to you as a message, so don't wait for it.",
				schema: schema(
					{ session: "Its id, from list_sessions.", message: "All it needs to know: it doesn't see your chat." },
					["session", "message"],
				),
				check: async (args, { session, signal }) => {
					const adviser = this.#adviser(args, session);
					if (adviser) return this.advisers.look(session, text(args, "message"));
					let to = this.#find(text(args, "session"), session);
					if (to.id === session.id) throw new Error("That is your own session.");
					const message = text(args, "message");
					if (!message) throw new Error("The message is empty.");
					if (message.length > LONGEST_MESSAGE)
						throw new Error(
							`The message has ${message.length} characters, ${LONGEST_MESSAGE} is the most. Put the rest into a file and name it.`,
						);
					if (await core.bypass.read(to.id, signal)) to = core.info(to.id); // Either one's Bypass from before a start may be on its way.
					if (this.#isAbove(to, session) && (await core.bypass.read(session.id, signal))) session = core.info(session.id);
					// Else a plan could have its changes made by a session that acts.
					const inPlan =
						to.mode === "plan" ||
						to.id === session.parent ||
						"That session isn't in plan mode and could change files on your message.";
					if (this.#isAbove(to, session))
						throw new Error(`Not sent: that session is in ${NAMES[to.asking]} and may do more than this one, which is in ${NAMES[session.asking]}. If it has to know, tell the user, who can write there.`);
					return { title: `Send to "${line(to.title || to.id)}"`, detail: message, inPlan };
				},
				run: async (args, context) => {
					const { session } = context;
					const id = text(args, "session");
					const adviser = this.#adviser(args, session);
					// From a chat that began before there was `/advisor` as a tool, the command may stand before the question.
					if (adviser) return this.advisers.ask(context, text(args, "message").replace(/^\/advis[eo]r\b\s*/i, ""), adviser === ADVISER ? undefined : adviser);
					this.#limit("messages", session.id, MOST_SENT);
					const { state } = core.info(id);
					core.send(id, { text: text(args, "message"), files: [] }, { by: "session", session: session.id });
					return fine(
						state === "working" || state === "waitsForYou"
							? "Sent. It gets it at its next step."
							: "Sent. It has begun a turn with it.",
						id,
					);
				},
			},
			{
				name: "start_session", kind: "session",
				about: "Starts another session beside this one for a task of its own, with a fresh view. Its last answer comes to you as a message when it is done: go on with something else, or end your turn. Without `model`, `folder` and `permission` it has yours.",
				schema: schema(
					{
						message: "The task, with all it needs to know: it doesn't see your chat.", title: "A short name for it.",
						model: "As provider/model, or by its name alone, such as Opus 5.5.", folder: "The folder it works in.",
						permission: "What it may do without asking the user: bypass, auto or secure (only its folder). Yours or a lower one.",
					},
					["message"],
				),
				check: async (args, { session: { id }, signal }) => {
					const session = (await core.bypass.read(id, signal), core.info(id));
					const message = text(args, "message");
					if (!message) throw new Error("The message is empty.");
					if (this.#depth(session.id) >= DEEPEST)
						throw new Error("This session is a sub session of a sub session already. Do the work here.");
					const permission = this.#permission(args, session);
					const model = await this.#model(text(args, "model"));
					const folder = resolve(session.folder, text(args, "folder"));
					const away = samePath(folder) !== samePath(session.folder);
					return {
						title: `Start "${line(text(args, "title") || message)}"${model ? ` on ${line(model.model, 50)}` : ""}${permission !== session.asking ? ` in ${NAMES[permission]}` : ""}`,
						detail: message,
						inPlan: true,
						needs: away
							? [
									{
										why: `The new session works in another folder: ${folder}`,
										...(!isIn(samePath(session.folder), samePath(folder)) && { beyond: true as const }),
										again: {
											keys: [`session.folder:${samePath(folder)}`],
											label: `for ${folder}`,
											until: "session",
										},
									},
								]
							: [],
					};
				},
				run: async (args, { session }) => {
					this.#limit("new sessions", session.id, MOST_STARTS);
					const model = await this.#model(text(args, "model"));
					const title = text(args, "title");
					const made = await core.start(
						{
							parent: session.id,
							folder: resolve(session.folder, text(args, "folder")),
							...(title && { title }),
							...(model && { model }),
							asking: this.#permission(args, session),
						},
						{ text: text(args, "message"), files: [] },
						{ by: "session", session: session.id },
					);
					return fine(
						`Started ${made.id} on ${made.model?.model}. Its report comes to you as a message.`,
						made.id,
					);
				},
			},
			{
				name: "list_models", kind: "session",
				about: "Lists the providers the user has set up, or the models of one, or finds a model by its name on all of them.",
				schema: schema({ provider: "Its id. Without it `words` are looked for on every provider.", words: "Only models with these words in their name." }),
				check: (args) => reads(`List the models${text(args, "provider") && ` of ${text(args, "provider")}`}`),
				run: async (args) => fine(await this.#models(text(args, "provider"), text(args, "words"))),
			},
		];
	}
}
