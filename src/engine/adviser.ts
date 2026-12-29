/** A stronger model that a session asks: a sub session without tools, rules or folder, which has only what was written to it. And the commands an agent may give. */

import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { type Check, commandIn, type FindPrivate, type ModelRef, OWN, type SessionInfo, SLASH, type Tool, type ToolContext, type ToolResult } from "../api";
import type { Core } from "./engine";
import { readRef } from "./servers";

/** Its name for `send_to_session`, in chats that began before there was the tool for commands. */
export const ADVISER = "adviser";
/** The tool for commands. */
export const GIVES = "arbor";
/** So many models stand beside the question which one it is to be; the page shows all. */
const MOST_OFFERED = 10;

/** All that it is told beside the questions. */
export const ADVISES = `You give advice to another model, which does a task for its user and has come to a point where a second judgment is worth more than its own. It writes to you, and your answer goes back to it.

You have no tools, and you know nothing of the computer, the files or the user beyond what stands in the messages.

- Begin with your answer to what was asked, then the reasons it rests on. When the question itself goes the wrong way, say that first and name the better one.
- The other model carries it out, and may be much weaker than you. Give it steps in their order, and with each how it sees that the step worked.
- Say what you assumed. When something you don't know would change the advice, name it, and answer for the likeliest case all the same.
- Letters and numbers in place of names, like "PERSON-1", are there on purpose. Keep them as they are. Never ask who or what is behind them, nor for addresses, keys or anything of that kind.
- Tell what you know from what you guess, and how a guess can be checked. Versions, prices and laws may have changed since you learned them.
- No longer than it needs to be, and nothing of the question over again.`;

/** What the agent reads when it is about to ask for the first time, which is when it counts. */
const BEFORE = `Not sent yet. The adviser is a model on a server that may be anyone's, so it gets what the question needs and nothing about who it is for. Go through your text once:

- Whoever could be recognised by it: people, companies, customers and projects by name, addresses, telephone numbers, mail addresses, domains, names of computers, paths with a user's name. Write a stand-in, the same one each time: PERSON-1, COMPANY-1, C:\\project.
- Passwords, keys, tokens and account numbers, also in a line of code, a log or a part of one. They are never needed.
- The adviser sees neither this chat nor any file. So it needs the goal, what was tried and what came of it, the exact words of an error, the few lines of code it is about, and what is not to be done.

Then send the whole question again. In what comes back, put the real names in place of the stand-ins. This is said only once.`;

const isSame = (one: ModelRef | null, other: ModelRef) => one?.provider === other.provider && one.model === other.model;

export class Advisers {
	readonly tool: Tool;

	constructor(private readonly core: Core, private readonly find: FindPrivate | undefined, private readonly models: (words: string) => Promise<string>, private readonly limit: (session: string) => void) {
		this.tool = this.#make();
	}

	/** What the model is told with a message of the user's that is about it; empty: nothing. `knows`: the chat began with the tool for commands. */
	lead(text: string, knows: boolean): string {
		// Also as people type it: /adviser, /advicer, /advisr.
		const at = text.search(/(?<!\S)\/ad\w*[sc]\w*r(?![\w/.])/i);
		if (at < 0) return "";
		const way = knows ? `the tool ${GIVES}, with the command "/advisor" and your question behind it` : `send_to_session, with "${ADVISER}" as the session and your question as the message`;
		if (!text.slice(0, at).trim())
			return `The user wants you to ask their adviser, a stronger model that sees only what you write to it. That goes by ${way}. Write the question so that it can be understood without this chat. The answer comes to you as a message.`;
		return knows ? "" : `"/advisor" in this message is a command of Arbor's that asks a stronger model. If the user wants that from you, it goes by ${way}.`;
	}

	/** The row of a question. The first one in a chat is there to read what may go out: that is no failure, and it doesn't say that something was sent. */
	look({ id }: SessionInfo, question: string): Check {
		return { title: this.core.talk(id).advised ? "Ask the adviser" : "Read what may go to an adviser", detail: question, inPlan: true, changes: [] };
	}

	/** A question of the agent's. Every one goes this way, whichever tool it came by. */
	async ask(context: ToolContext, words: string, to?: SessionInfo): Promise<ToolResult> {
		const { core } = this;
		const { session } = context;
		const talk = core.talk(session.id);
		const [named, question] = to ? [to.model, words] : this.#named(words);
		if (!question) throw new Error("The question is missing.");
		if (!talk.advised) {
			talk.advised = true;
			return { ok: true, notYet: true, text: BEFORE };
		}
		const found = (await this.find?.(question)) ?? [];
		if (found.length) {
			const what = [...new Set(found.map((one) => `- ${one.what}, ${one.place}`))].join("\n");
			return { ok: false, text: `Not sent. This in your question isn't for an adviser:\n${what}\n\nPut a stand-in in place of each, such as PERSON-1 or KEY-1, and send the whole question again.` };
		}
		const model = named ?? this.#chosen() ?? (await this.#choose(context));
		if (typeof model === "string") return { ok: false, text: model };
		this.limit(session.id);
		const id = to?.id ?? this.#of(session, model);
		core.send(id, { text: question, files: [] }, { by: "session", session: session.id });
		return { ok: true, text: `Sent to your adviser, ${model.model} (session ${id}). The answer comes to you as a message: go on with something else, or end your turn. It remembers what you asked it before.`, session: id };
	}

	/** The session's adviser on this model: the one it has, else a new one. */
	#of(session: SessionInfo, model: ModelRef): string {
		const { store } = this.core;
		const there = store.sessions().find((one) => one.adviser && one.parent === session.id && isSame(one.model, model));
		if (there) return there.id;
		const folder = join(store.data, "advisers");
		mkdirSync(folder, { recursive: true });
		const given = { parent: session.id, folder, title: `Adviser: ${model.model}`, model, thinking: "default", limit: null, stays: null, whenFull: "summary", mode: "act" } as const;
		return this.core.create(given, { by: "session", session: session.id }, { adviser: true }).id;
	}

	/** A model's whole name may stand before the question: then it is for that one. */
	#named(words: string): [ModelRef | null, string] {
		const [, first = "", rest = ""] = /^(\S+)\s+([^]*)$/.exec(words.trim()) ?? [];
		const ref = readRef(first);
		return ref && this.core.store.model(ref) ? [ref, rest.trim()] : [null, words.trim()];
	}

	#chosen(): ModelRef | null {
		const ref = readRef(String(this.core.setting(OWN.adviser)));
		return ref && this.core.servers.has(ref.provider) ? ref : null;
	}

	/** Nobody has said yet which model it is: the user does, once for all sessions. Words when they don't. */
	async #choose({ ask }: ToolContext): Promise<ModelRef | string> {
		const { core } = this;
		const all = core.store.providers.get().flatMap(({ id }) => (core.store.offers(id)?.models ?? []).map((model) => ({ name: `${id}/${model.id}`, id: model.id, costs: model.price?.prompt ?? 0 })));
		// What costs more is likelier the stronger one.
		const options = all.toSorted((a, b) => b.costs - a.costs).slice(0, MOST_OFFERED).map(({ name }) => name);
		const said = (await ask("Which model is your adviser? It gets the questions your agents write to it and nothing else. You are asked once, and the settings can change it.", options, { models: true }))?.trim();
		// Another session may have asked the same meanwhile.
		const chosen = this.#chosen();
		if (chosen) return chosen;
		if (!said) return "Not sent: the user chose no adviser.";
		const named = all.filter(({ name, id }) => [name, id].some((one) => one.toLowerCase() === said.toLowerCase()));
		const ref = readRef(named.length === 1 ? named[0].name : said);
		if (!ref || !core.servers.has(ref.provider)) return `Not sent: the user was asked which model is to be the adviser, and chose none. Their answer: ${said}`;
		const setting = core.settings.find(({ key }) => key === OWN.adviser)!;
		const before = core.setting(OWN.adviser);
		core.store.set(OWN.adviser, `${ref.provider}/${ref.model}`);
		core.history.set(setting, before);
		core.changed("settings");
		return ref;
	}

	#make(): Tool {
		const agents = SLASH.filter(({ agent }) => agent);
		/** Of the user's own ones the agent hears how to come by them. */
		const read = (given: unknown) => {
			const text = String(given ?? "").trim();
			const found = commandIn(text.startsWith("/") ? text : `/${text}`);
			if (!found) throw new Error(`There is no command "${text.slice(0, 40)}". There are: ${agents.map(({ name }) => `/${name}`).join(", ")}.`);
			const { name, about, agent } = found.command;
			if (!agent) throw new Error(`Only the user gives /${name} (${about}). If it is needed, ask them to write it in the message box, and say why.`);
			return { name, words: found.words };
		};
		return {
			name: GIVES, kind: "session",
			about: `Gives one of Arbor's commands, as the user does with a slash: ${agents.map(({ name, words, about }) => `/${[name, words].filter(Boolean).join(" ")} (${about})`).join("; ")}. Ask the adviser when a decision is hard to take back, or when two tries have failed.`,
			schema: { type: "object", properties: { command: { type: "string", description: 'The command with what belongs to it, such as "/models large". A question to the adviser has all it needs in it: it sees neither your chat nor files.' } }, required: ["command"], additionalProperties: false },
			check: ({ command }, { session }): Check => {
				const { name, words } = read(command);
				if (name === "advisor") return this.look(session, words);
				const title = name === "models" ? `List the models${words && ` with "${words.slice(0, 60)}"`}` : `Look at /${name}`;
				return { title, inPlan: true, changes: [] };
			},
			run: async ({ command }, context) => {
				const { name, words } = read(command);
				if (name === "advisor") return this.ask(context, words);
				if (name === "models") return { ok: true, text: await this.models(words) };
				return { ok: true, text: SLASH.map(({ name, words, about, agent }) => `/${[name, words].filter(Boolean).join(" ")}: ${about}${agent ? "" : " (only the user)"}`).join("\n") };
			},
		};
	}
}
