/**
 * Going back to before one of the user's messages, and forth again. The files, the user's rules and the chat go together or not at all:
 * what is about to happen is written down before the first file, it is done once the chat has its line, and what ended in between is
 * put back at once, or by the next program that finds it. Nothing leaves the chat's file: see `walk` in `log.ts`.
 */

import { existsSync, mkdirSync, readdirSync, rmSync } from "node:fs";
import { join } from "node:path";
import type { Changed, Restored, Rewind, Stayed, ToolItem } from "../api";
import { parse, readText, reason, writeWhole } from "./disk";
import type { Core } from "./engine";
import { type Entry, findMessage, itemsSince, lastBack, type Turned } from "./log";
import { titleOf } from "./prompt";

/** The user's rules: what they are to be, when they still are the second. */
type Rules = [to: string, now: string];
type Begun = { since: number; rules?: Rules };

const MOST_NAMED = 20;
/** Commands whose work isn't in the session's files, or not only there. */
const LEAVES = new RegExp(
	String.raw`\b(git\s+(\S+\s+){0,3}(push|commit|tag|merge|rebase|reset|checkout|switch|branch|stash|pull|cherry-pick|revert|am)|gh\s+\w+\s+(create|merge|close|edit|delete)`
	+ String.raw`|(npm|pnpm|yarn|bun|pip3?|uv|cargo|gem|brew|apt(-get)?|dnf|choco|scoop|winget|dotnet|go)\s+(\S+\s+){0,3}(i|install|add|remove|uninstall|update|upgrade|publish|link)`
	+ String.raw`|psql|mysql|sqlite3?|mongosh?|redis-cli|sqlcmd|docker|podman|kubectl|helm|terraform|ssh|scp|rsync|sftp|systemctl|sc\.exe|reg|schtasks|crontab|setx|migrate|deploy)\b`, "i");

const some = (names: string[]) => names.slice(0, MOST_NAMED).join(", ") + (names.length > MOST_NAMED ? ` and ${names.length - MOST_NAMED} more` : "");

/** Names the files that stayed as they are. */
const left = (stayed: Stayed[]): string[] =>
	(["changed", "unclear", "noCopy"] as const).flatMap((why) => {
		const names = stayed.filter((one) => one.why === why).map(({ path }) => path);
		if (!names.length) return [];
		const [as, them] = names.length === 1 ? ["it is", "it"] : ["they are", "them"];
		const since = why === "noCopy" ? `there is no copy of ${them}` : `something else ${why === "changed" ? "changed" : "may have changed"} ${them}`;
		return [`Left as ${as}, since ${since}: ${some(names)}`];
	});

const baseOf = (last: Turned) => last.what ?? (last.t === "back" ? last.note?.text : undefined) ?? "The last restore";

export class Rewinder {
	/** A file for each session that goes back right now. */
	readonly #folder: string;
	/** What this program couldn't put back: not again and again. */
	readonly #tried = new Set<string>();

	constructor(private readonly core: Core) {
		this.#folder = join(core.store.data, "rewinds");
	}

	// ---- What it would do

	look = (id: string, item: number | null) => this.core.whileAtRest(id, () => this.#look(id, item));

	async #look(id: string, item: number | null): Promise<Rewind> {
		const last = item === null ? this.#last(id) : null;
		if (item !== null) this.#message(id, item);
		const from = last ? this.#after(last) : item!;
		const calls = itemsSince(this.core.store.log(id), from).filter((item): item is ToolItem => item.type === "tool" && !["refused", "writing", "waits"].includes(item.state));
		const rows = await this.core.history.rowsOf(id, calls);
		const beyond = this.#beyond(id, calls, rows);
		if (last && !last.files) {
			const names = new Set([...rows.values()].flatMap(({ changed }) => changed.map(({ name }) => name)));
			if (names.size) beyond.unshift(`Changed ${some([...names])}`);
			return { back: [], stays: [], beyond, why: "Only the chat went back, so the files stay as they are now." };
		}
		let found: Omit<Restored, "mark"> | null = null;
		let why = "There is no copy of the files from before this message.";
		try {
			found = await this.core.checkpoints.look(this.core.info(id), item);
		} catch (error) {
			why = reason(error);
		}
		if (!found) return { back: [], stays: [], beyond, why };
		const rules = await this.#rules(id, last, from, true);
		const own: Changed[] = rules.set ? [this.core.history.rulesAs(rules.set)] : [];
		return { back: [...found.changed, ...own], stays: found.stayed, beyond: [...rules.says, ...beyond], why: "" };
	}

	/** What these calls did that no copy takes back, in the user's words. */
	#beyond(id: string, calls: ToolItem[], rows: ReadonlyMap<number, unknown>): string[] {
		const { core } = this;
		const says = new Set<string>();
		let commands = 0;
		let steps = 0;
		for (const { id: item, tool, kind, title, detail, detailKind, state, to, session } of calls) {
			if (to?.length) says.add(`${state === "done" ? "Sent" : "May have sent"} data to ${to.join(", ")}`);
			if (session && ["start_session", "send_to_session"].includes(tool)) {
				const name = core.store.has(session) ? core.store.session(session).title || session : null;
				const works = name !== null && ["working", "waitsForYou", "waitsForOthers"].includes(core.info(session).state);
				if (tool === "send_to_session") says.add(`Wrote to the session “${name ?? session}”`);
				else if (name !== null) says.add(`Started the session “${name}”${works ? ", which goes on with its work" : ""}`);
			}
			if (!rows.has(item)) continue; // It only looked.
			if (kind === "command") {
				if (LEAVES.test(detailKind === "command" ? detail : title)) says.add(`Ran “${title}”`);
				else commands++;
			} else if (kind === "connector" || kind === "mcp") says.add(`Used ${kind === "mcp" ? "an MCP server" : "a connector"}: ${title}`);
			else if (kind === "memory") says.add(title);
			else if (kind === "browser") steps++;
		}
		for (const { job } of core.talk(id).jobs.values()) if (job.kind === "command" && calls.some((one) => one.left && one.at <= job.since)) says.add(`Still runs: “${job.title}”`);
		if (steps) says.add(`Did ${steps === 1 ? "a step" : `${steps} steps`} in the browser`);
		if (commands) says.add(`Ran ${commands === 1 ? "another command" : `${commands} other commands`}: only what changed in the session's folder can go back`);
		const all = [...says];
		return all.length > MOST_NAMED ? [...all.slice(0, MOST_NAMED), `And ${all.length - MOST_NAMED} more, which the chat shows`] : all;
	}

	// ---- Doing it

	async restore(id: string, item: number, { files, chat }: { files: boolean; chat: boolean }, seen?: Rewind): Promise<string[]> {
		if (!files && !chat) return [];
		const { core } = this;
		const { store, checkpoints } = core;
		const stayed = await core.whileAtRest(id, async () => {
			const message = this.#message(id, item);
			if (files && seen) {
				const now = await this.#look(id, item);
				const more = now.stays.filter(({ path }) => !seen.stays.some((one) => one.path === path)).map(({ path }) => path);
				if (more.length) throw new Error(`Nothing was taken back: since you looked, something changed, and more files would stay as they are now: ${some(more)}. Look again.`);
				if (now.why && !seen.why) throw new Error(now.why);
			}
			const name = `"${titleOf(message.text, message.files)}"`;
			const what = `${!files ? "The chat is as it was" : `The ${chat ? "chat and the files are" : "files are"} as they were`} before the message ${name}`;
			const rules = await this.#rules(id, null, item, files);
			const before = lastBack(store.log(id));
			const { back, ruled, note } = await this.#both(id, files ? () => checkpoints.restore(core.info(id), item) : null, rules.set, (note, { back, ruled }) => ({
				t: "back", to: chat ? item : null, files, what, ...(store.failed.has(id) && { failed: true }), ...(ruled.set && { rules: ruled.set }),
				note: { ...note, text: [what, ...rules.says, ...ruled.says, ...(ruled.set ? ["Your rules are as they were then, too"] : []), ...left(back?.stayed ?? [])].join(". ") },
			}));
			if (back) core.history.back(id, item, `Brought back the files from before ${name}`, { ...back, changed: [...back.changed, ...ruled.changed] });
			const talk = core.talk(id);
			if (before?.note) talk.change({ type: "set", id: before.note.id, fields: { undo: false } });
			if (chat) {
				talk.change({ type: "cut", from: item });
				store.failed.delete(id);
				this.#forgetCopies(id, item);
			}
			talk.show({ type: "note", level: "info", ...note, undo: true });
			return back?.stayed ?? [];
		});
		core.update(id, chat ? { usage: null } : {}); // Other programs hear of it by that, too.
		return stayed.map(({ path }) => path);
	}

	/** Takes back the last `restore` or the last of these. What the chat had since then leaves it, and is there again when this is taken back. */
	async undo(id: string): Promise<string[]> {
		const { core } = this;
		const { store, checkpoints } = core;
		const stayed = await core.whileAtRest(id, async () => {
			const last = this.#last(id);
			const from = this.#after(last);
			const went = itemsSince(store.log(id), from);
			const count = went.filter(({ type }) => type === "message").length;
			const again = last.t === "forth" && !last.again;
			const what = baseOf(last);
			const rules = await this.#rules(id, last, from, last.files === true);
			const { back, ruled } = await this.#both(id, last.files ? () => checkpoints.undo(core.info(id)) : null, rules.set, (note, { back, ruled }) => ({
				t: "forth", files: last.files === true, what, ...(again && { again }), ...(store.failed.has(id) && { failed: true }), ...(ruled.set && { rules: ruled.set }),
				note: { ...note, text: [`${again ? "Again" : "Undone"}: ${what}`, ...(count ? [count === 1 ? "The message after it left the chat" : `The ${count} messages after it left the chat`] : []),
					...rules.says, ...ruled.says, ...left(back?.stayed ?? [])].join(". ") },
			}));
			if (back) core.history.back(id, last.note?.id ?? 0, again ? "Did the last restore of the files again" : "Took back the last restore of the files", { ...back, changed: [...back.changed, ...ruled.changed] });
			this.#forgetCopies(id, from);
			if (last.failed) store.failed.add(id);
			else if (went.length || last.t === "forth" || last.to !== null) store.failed.delete(id);
			core.talk(id).anew();
			return back?.stayed ?? [];
		});
		core.update(id, { usage: null });
		core.reportTo(id);
		return stayed.map(({ path }) => path);
	}

	/** The files, the rules and the chat's line, or nothing of them. `line` is asked for once the others are done. */
	async #both(
		id: string, files: (() => Promise<Restored | null>) | null, rules: Rules | undefined,
		line: (note: { id: number; at: number }, done: { back: Restored | null; ruled: Awaited<ReturnType<Core["history"]["rulesAgain"]>> }) => Extract<Entry, { t: "back" | "forth" }> & { note: { id: number; at: number; text: string } },
	) {
		const { core } = this;
		const begun: Begun = { since: Date.now(), ...(rules && { rules }) };
		const path = this.#path(id);
		if (files) {
			mkdirSync(this.#folder, { recursive: true });
			writeWhole(path, JSON.stringify(begun));
		}
		try {
			const back = files ? await files() : null;
			if (files && !back) throw new Error("There is no copy of the files from before this message.");
			const ruled = await core.history.rulesAgain(rules);
			const note = core.write(core.talk(id), (log) => {
				const entry = line({ id: log.next++, at: Date.now() }, { back, ruled });
				log.add(entry);
				return entry.note;
			});
			this.#done(id);
			return { back, ruled, note };
		} catch (error) {
			if (files) await this.#putBack(id, begun).catch((other) => {
				this.#tried.add(id);
				throw new Error(`${reason(error)} Some files had gone back by then, and can't be as they were yet: ${reason(other)} Arbor tries it again when it is started the next time.`);
			});
			throw error;
		}
	}

	/** As it was before what began then. */
	async #putBack(id: string, { since, rules }: Begun) {
		await this.core.checkpoints.undo(this.core.info(id), since);
		if (rules) await this.core.history.rulesAgain([rules[1], rules[0]]);
		this.#done(id);
	}

	/** What a program didn't live to end: its session is as it was before, and says so. */
	mend() {
		if (!existsSync(this.#folder)) return;
		const { store } = this.core;
		for (const name of readdirSync(this.#folder).filter((one) => one.endsWith(".json"))) {
			const id = name.slice(0, -".json".length);
			if (this.#tried.has(id)) continue;
			if (!store.has(id)) {
				rmSync(join(this.#folder, name), { force: true });
				continue;
			}
			const talk = this.core.talk(id);
			if (talk.turn || talk.held || !store.programs.claim(store.folder(id))) continue; // It is at it right now, here or in another program.
			this.#tried.add(id);
			void this.core.whileAtRest(id, async () => {
				const begun = parse(readText(this.#path(id)) ?? "") as Begun | null;
				if (!begun) return this.#done(id);
				if ((lastBack(store.log(id))?.note?.at ?? 0) >= begun.since) return this.#done(id); // It was through.
				await this.#putBack(id, begun);
				this.core.note(id, "Arbor ended while it took this session back to an earlier message. Nothing of that is done: the chat and the files are as they were before.");
			}).catch((error) => {
				if (store.has(id)) this.core.note(id, `Arbor ended while it took this session's files back, and some can't be as they were before yet: ${reason(error)} It tries it again at its next start.`, "error");
			}).catch((error) => console.error(`A session couldn't be put back: ${reason(error)}`));
		}
	}

	#path = (id: string) => join(this.#folder, `${id}.json`);

	#done(id: string) {
		rmSync(this.#path(id), { force: true });
		this.#tried.delete(id);
	}

	// ---- What there is

	#message(id: string, item: number) {
		const message = findMessage(this.core.store.log(id), item);
		if (!message) throw new Error("There is no such message in this chat.");
		return message;
	}

	#last(id: string) {
		const last = lastBack(this.core.store.log(id));
		if (!last) throw new Error("There is nothing to take back: this chat was never taken back to an earlier message.");
		return last;
	}

	/** The first number after it. */
	#after = ({ note, next }: Turned) => (note ? note.id + 1 : next);

	/** What the user's rules are to be. With `last`: before that one, what the messages since then did to them is taken back first. */
	async #rules(id: string, last: Turned | null, from: number, does: boolean): Promise<{ says: string[]; set?: Rules }> {
		// The numbers of the changes since then are higher than that of the message itself.
		const since = await this.core.history.rulesBefore(id, last ? from - 1 : from, does);
		if (!last?.rules || !does) return since;
		const now = since.set?.[1] ?? this.core.history.rulesNow();
		if ((since.set?.[0] ?? now) !== last.rules[1]) return { says: ["Your rules stay as they are now: something else changed them since"] };
		return { says: since.says, set: [last.rules[0], now] };
	}

	/** Messages that left the chat need no copy of the files. */
	#forgetCopies(id: string, from: number) {
		const { uncopied } = this.core.talk(id);
		uncopied.splice(0, uncopied.length, ...uncopied.filter((item) => item < from));
	}
}
