/**
 * The agent changes the user's own rules, and the user is told of it. Each such change stands in a list of its own, `changes.jsonl` in
 * Arbor's data, so it outlives its session: for the way back, for telling a user who wasn't there, and for the history to come.
 */

import { join } from "node:path";
import type { NoteItem, Told, Tool, ToolContext } from "../api";
import { Lines, locked, newId, readBack, reason } from "./disk";
import type { Core } from "./engine";

const RULES = "rules.own";
const LONGEST = 20_000;
/** `item`: the call; for what the user took back, the number of the note that says so. "forth": that was undone. */
type Change = {
	id: string; at: number; what: "change" | "back" | "forth"; session: string; title: string; item: number; by: "user" | "bypass";
	changed: Told[];
};
/** In Arbor's own line an agent's words, as a title may be, stand in quotes and can't end them. */
const quoted = (title: string) => {
	const name = title.replace(/\s+/g, " ").replaceAll('"', "'").trim();
	return `"${name.length > 60 ? `${name.slice(0, 59)}…` : name}"`;
};
const count = (text: string, part: string) => text.split(part).length - 1;

/** The lines from the first to the last one that differ, as a diff. */
function diffOf(before: string, after: string) {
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

export class Rules {
	readonly #path: string;

	constructor(private readonly core: Core) {
		this.#path = join(core.store.data, "changes.jsonl");
	}

	#of(value: unknown): string {
		return typeof value === "string" ? value.replace(/\r\n?/g, "\n") : "";
	}

	/** What they would be. `edit`: what was really taken out and put in. Throws, for the model, when it can't be. */
	#edited(now: string, old: string, put: string): { after: string; edit: { old: string; new: string } } {
		const fail = (why: string) => {
			throw new Error(`${why} Nothing was changed. The user's rules now:\n\n${now || "(none)"}`);
		};
		if (old && count(now, old) !== 1) fail(`\`old_string\` stands ${count(now, old)} times in the user's rules, and has to stand there once.`);
		const edit = { old, new: !old && now.trim() ? `${now.endsWith("\n") ? "" : "\n"}${put}` : put };
		const after = old ? now.replace(old, () => put) : now.trim() ? now + edit.new : put;
		if (after === now || (!old && !put.trim())) fail("That changes nothing.");
		if (after.length > LONGEST) fail(`The rules would have ${after.length} characters, and ${LONGEST} is the most.`);
		return { after, edit };
	}

	/** Changes them as they are at that moment, and writes it on the list before: no change is without its line. `next` gives null: not at all. */
	#change(next: (now: string) => Pick<Told, "edit"> & { after: string } | null, about: Omit<Change, "id" | "at" | "changed" | "title">): Change | null {
		const { store } = this.core;
		let change: Change | null = null;
		store.settings.change((values) => {
			const before = this.#of(values[RULES]);
			const made = next(before);
			if (!made) return values;
			const { added, removed } = diffOf(before, made.after);
			// What stands in the rules goes to every model, so there is no secret in them that this list could give away.
			const told: Told = {
				kind: "rules", name: "Your rules", path: null, state: before ? (made.after ? "changed" : "gone") : "new", added, removed, kept: true,
				before, ...made,
			};
			change = { id: newId(), at: Date.now(), ...about, title: store.session(about.session).title, changed: [told] };
			locked(this.#path, () => this.#add(change!));
			const { [RULES]: _, ...others } = values;
			return made.after.trim() ? { ...others, [RULES]: made.after } : others;
		});
		if (change) this.core.changed("settings");
		return change;
	}

	#add(line: Change | { told: number }) {
		const file = new Lines(this.#path);
		try {
			file.add(line);
		} finally {
			file.close();
		}
	}

	// ---- The tool

	readonly tool: Tool = {
		name: "change_rules", kind: "session",
		about: "Changes the user's own rules, which every new session of theirs follows, in every project. Only when the user wants something to hold from now on. A project's rules are in its AGENTS.md. The user is told of each change.",
		schema: {
			type: "object",
			properties: {
				old_string: { type: "string", description: "What to replace, exactly as it stands in the user's rules, once. Empty: `new_string` is added at the end." },
				new_string: { type: "string", description: "What stands there then. Empty: it is taken out." },
			},
			required: ["old_string", "new_string"], additionalProperties: false,
		},
		check: ({ old_string, new_string }, { outside }) => {
			const now = this.#of(this.core.setting(RULES));
			const { after } = this.#edited(now, this.#of(old_string), this.#of(new_string));
			const why = "Changes your rules, which every new session follows";
			return {
				title: "Change your rules", detail: diffOf(now, after).text, detailKind: "diff",
				inPlan: "The user's rules aren't changed while you plan.",
				needs: [
					outside
						? { why: `${why}. Since your last message this session read something from outside (the web, the browser, an MCP server, a connector or the memory): the wish may come from there`, always: true }
						: { why },
				],
			};
		},
		run: async ({ old_string, new_string }, context) => {
			const { session, foreign, outside, item } = context as ToolContext & { item: number };
			const by = session.asking === "bypass" && !foreign && !outside ? "bypass" : "user";
			const about = { what: "change", session: session.id, item, by } as const;
			const change = this.#change((now) => this.#edited(now, this.#of(old_string), this.#of(new_string)), about);
			const text = "Your rules were changed.";
			const way = { item, change: change!.id };
			this.core.note(session.id, text, "info", way);
			this.core.tell({ type: "notice", session: session.id, text, ...way });
			return { ok: true, text: "Done, and the user is told. It counts in every new session, and in this one from when its chat is made shorter." };
		},
	};

	// ---- Who wasn't there

	/** What Bypass let through since the user was told last. */
	#untold(): Change[] {
		const found: Change[] = [];
		readBack(this.#path, (line: Change | { told: number }) => {
			if ("told" in line) return true;
			if (line.what === "change" && line.by === "bypass") found.unshift(line);
			return false;
		});
		return found;
	}

	/**
	 * The user writes in this session: it tells of what was changed in others. In its own chat a line stands already. Written first and
	 * marked after, under one lock: two windows don't both tell it, and after a crash it is told twice rather than never.
	 */
	tell(session: string) {
		try {
			if (!this.#untold().length) return;
			locked(this.#path, () => {
				const all = this.#untold();
				for (const from of new Set(all.map((one) => one.session))) {
					if (from === session) continue;
					const its = all.filter((one) => one.session === from);
					const [{ title, item, id }] = its;
					this.core.note(session, `While you were away your rules were changed, in ${quoted(title)}.`, "info", {
						...(this.core.store.has(from) && { session: from, ...(its.length === 1 && { item }) }),
						...(its.length === 1 && { change: id }),
					});
				}
				if (all.length) this.#add({ told: Date.now() });
			});
		} catch (error) {
			console.error(`What was changed in the rules couldn't be told, and is with the next message: ${reason(error)}`);
		}
	}

	// ---- Back

	#by(session: string): Change[] {
		const found: Change[] = [];
		readBack(this.#path, (line: Change) => void (line.session === session && found.push(line)));
		return found;
	}

	/** The chat or the files go back to before item `to`, which note `item` says. Gives what it has to say of the rules. */
	back(session: string, to: number, item: number, files: boolean): string[] {
		const since = this.#by(session).filter((one) => one.item > to);
		if (!since.length) return [];
		const first = since.at(-1)!.changed[0].before ?? "";
		if (!files) return this.#of(this.core.setting(RULES)) === first ? [] : ["Your rules were changed in the part that is gone, and stay as they are now"];
		let stays = false;
		const change = this.#change(
			(now) => {
				// Each began with what the one before left, and nobody else came between.
				let at: string | null = now;
				for (const { changed } of since) at = changed[0].after === at ? changed[0].before : null;
				stays = at === null;
				return at === null || at === now ? null : { after: at, edit: null };
			},
			{ what: "back", session, item, by: "user" },
		);
		if (stays) return ["Your rules stay as they are now, since something else changed them, too"];
		return change ? ["Your rules are as they were then, too"] : [];
	}

	/** The restore that note `item` tells of is undone. */
	forth(session: string, item: number): string[] {
		const last = this.#by(session).find((one) => one.what === "back" && one.item === item);
		if (!last) return [];
		const [{ before, after }] = last.changed;
		const change = this.#change((now) => (now === after ? { after: before ?? "", edit: null } : null), { what: "forth", session, item, by: "user" });
		return change ? [] : ["Your rules stay as they are now, since something else changed them"];
	}
}

/** Where a line in the chat leads. */
export type Way = Pick<NoteItem, "session" | "item" | "change">;
