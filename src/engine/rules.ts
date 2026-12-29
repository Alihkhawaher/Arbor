/**
 * What an agent changes that lasts for the user's other sessions, and how the user is told of it: their own rules, by the tool that is here,
 * and the shared skills, which their tools tell by `did`. What was changed stands in the history, which also has the way back.
 */

import { realpathSync } from "node:fs";
import { join, relative, resolve } from "node:path";
import type { Changed, HistoryRow, NoteItem, Told, Tool } from "../api";
import { locked, parse, readText, reason, writeWhole } from "./disk";
import type { Core } from "./engine";
import { diffOf } from "./history";

export const RULES = "rules.own";
const LONGEST = 20_000;
const MOST_UNTOLD = 100;

/** Where a line in the chat leads. */
export type Way = Pick<NoteItem, "session" | "item" | "change">;
/** What ran without a question, for a user who wasn't there. `skills`: by their names. */
type Untold = { session: string; title: string; item: number; change?: string; rules: boolean; skills: string[] };

/** In Arbor's own line an agent's words, as a title may be, stand in quotes and can't end them. */
const quoted = (title: string) => {
	const name = title.replace(/\s+/g, " ").replaceAll('"', "'").trim();
	return `"${name.length > 60 ? `${name.slice(0, 59)}…` : name}"`;
};
function wordsOf(all: Pick<Untold, "rules" | "skills">[]): string {
	const skills = [...new Set(all.flatMap((one) => one.skills))];
	if (!skills.length) return "your rules were changed";
	if (all.some(({ rules }) => rules)) return "your rules and skills were changed";
	return skills.length > 1 ? "your skills were changed" : `your skill ${quoted(skills[0])} was changed`;
}
const plain = (value: unknown) => (typeof value === "string" ? value.replace(/\r\n?/g, "\n") : "");

/** What the rules would be. Throws, for the model, when it can't be. */
function edited(now: string, old: string, put: string): string {
	const fail = (why: string) => {
		throw new Error(`${why} Nothing was changed. The user's rules now:\n\n${now || "(none)"}`);
	};
	const times = old ? now.split(old).length - 1 : 1;
	if (times !== 1) fail(`\`old_string\` stands ${times} times in the user's rules, and has to stand there once.`);
	const after = old ? now.replace(old, () => put) : now.trim() ? `${now}${now.endsWith("\n") ? "" : "\n"}${put}` : put;
	if (after === now || (!old && !put.trim())) fail("That changes nothing.");
	if (after.length > LONGEST) fail(`The rules would have ${after.length} characters, and ${LONGEST} is the most.`);
	return after.trim() ? after : "";
}

export class Rules {
	readonly #path: string;

	constructor(private readonly core: Core) {
		this.#path = join(core.store.data, "untold.json");
	}

	/** Changes them only while they are what `next` gets. Gives it for the history. */
	change(next: (now: string) => string): Told {
		const { store } = this.core;
		let [before, after] = ["", ""];
		store.settings.change(({ [RULES]: now, ...others }) => {
			before = plain(now);
			after = next(before);
			return after ? { ...others, [RULES]: after } : others;
		});
		this.core.changed("settings");
		const { added, removed } = diffOf(before, after);
		return { kind: "rules", name: "Your rules", path: null, state: !before ? "new" : after ? "changed" : "gone", added, removed, kept: true, before, after, edit: null };
	}

	readonly tool: Tool = {
		name: "change_rules", kind: "session", beyond: "the user's own rules",
		about: "Changes the user's own rules, which every new session of theirs follows, in every project. Only when the user wants something to hold from now on. A project's rules are in its AGENTS.md. The user is told of each change.",
		schema: {
			type: "object",
			properties: {
				old_string: { type: "string", description: "What to replace, exactly as it stands in the user's rules, once. Empty: `new_string` is added at the end." },
				new_string: { type: "string", description: "What stands there then. Empty: it is taken out." },
			},
			required: ["old_string", "new_string"], additionalProperties: false,
		},
		check: ({ old_string, new_string }, { outside, session }) => {
			const now = plain(this.core.setting(RULES));
			const why = "Changes your rules, which every new session follows";
			return {
				title: "Change your rules", detail: diffOf(now, edited(now, plain(old_string), plain(new_string))).text, detailKind: "diff",
				inPlan: "The user's rules aren't changed while you plan.",
				needs: [outside && session.asking !== "bypass" ? { why: `${why}. ${FROM_OUTSIDE}`, always: true } : { why }],
			};
		},
		run: async ({ old_string, new_string }, { did }) => {
			did({ changed: [this.change((now) => edited(now, plain(old_string), plain(new_string)))] });
			return { ok: true, text: "Done, and the user is told. It counts in every new session, and in this one from when its chat is made shorter." };
		},
	};

	/** The names of the shared skills among these: a project's own are files of it. */
	#skillsIn(folder: string, changed: Changed[]): string[] {
		const { data } = this.core.store;
		const shared = [data, realpathSync.native(data)].map((one) => join(one, "skills"));
		return changed.flatMap(({ kind, name, path }) => (kind === "skill" && path
			&& shared.some((one) => !/^\.\.|^[a-z]:|^\//i.test(relative(one, resolve(folder, path)))) ? [name] : []));
	}

	/** `ToolContext.did`. It may come when the call is long over. What was done is done, so a trouble here is none of the tool's. `change`: its row in the history. */
	did(session: string, item: number, by: HistoryRow["by"], changed: Changed[], change?: string) {
		const { store } = this.core;
		if (!changed.length || !store.has(session)) return;
		try {
			const { folder, title } = store.session(session);
			const one: Untold = { session, title, item, change, rules: changed.some(({ kind, path }) => kind === "rules" && path === null), skills: this.#skillsIn(folder, changed) };
			if (!one.rules && !one.skills.length) return;
			if (by !== "user") this.#untold((all) => [...all, one].slice(-MOST_UNTOLD));
			const words = wordsOf([one]);
			const text = `${words[0].toUpperCase()}${words.slice(1)}.`;
			this.core.note(session, text, "info", { item, change });
			this.core.tell({ type: "notice", session, text, item, change });
		} catch (error) {
			console.error(`The user couldn't be told in the chat of a change to their rules or skills: ${reason(error)}`);
		}
	}

	#untold(work: (all: Untold[]) => Untold[]) {
		locked(this.#path, () => {
			const all = parse(readText(this.#path) ?? "");
			writeWhole(this.#path, JSON.stringify(work(Array.isArray(all) ? all : [])));
		});
	}

	/**
	 * The user writes in this session: it tells of what was changed in others. In its own chat a line stands already. Told first and taken
	 * off after, under one lock: two windows don't both tell it, and after a crash it is told twice rather than never.
	 */
	tell(session: string) {
		try {
			if ((readText(this.#path) ?? "[]") === "[]") return;
			this.#untold((all) => {
				for (const from of new Set(all.map((one) => one.session))) {
					if (from === session) continue;
					const its = all.filter((one) => one.session === from);
					const [{ title, item, change }] = its;
					this.core.note(session, `While you were away ${wordsOf(its)}, in ${quoted(title)}.`, "info",
						{ ...(this.core.store.has(from) && { session: from, ...(its.length === 1 && { item }) }), ...(its.length === 1 && { change }) });
				}
				return [];
			});
		} catch (error) {
			console.error(`What was changed couldn't be told, and is with the next message: ${reason(error)}`);
		}
	}
}

const FROM_OUTSIDE = "Since your last message this session read something from outside (the web, the browser, an MCP server, a connector, a media server or the memory): the wish may come from there";
