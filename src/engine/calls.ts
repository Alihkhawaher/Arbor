/** The calls of an answer: which run side by side, which ask first, and that each has a result, whatever happens. */

import { appendFileSync, mkdirSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import {
	type Args, type Ask, type Asking, type Check, type HistoryRow, isOutside, type ModelAnswer, type Need, type Now, OUTPUT_KEPT, type Tool, type ToolContext, type ToolItem,
	type ToolResult,
} from "../api";
import { fitArgs, readArgs } from "./args";
import { reason } from "./disk";
import type { Did } from "./history";
import { refusedBySecure } from "./secure";
import { INTERRUPTED, type ResultEntry, type Whole } from "./log";
import { pause, patience } from "./servers";
import { samePath } from "./store";
import { COMMANDS } from "./talk";
import { type Turn, untilStop } from "./turn";

const MOST_CHARS = 8_000;
const SAME_WARNS = 3;
const SAME_ENDS = 6;

interface Call {
	id: string; item: number; name: string; tool: Tool; args: Args;
	/** All of what the user is asked about, where the item holds only its start. */
	detail: string;
	since: number | null;
	over?(): void; // It runs no more, for `Calls.now`.
	did?(what: Did): string | null; // For the history, from when it runs: gives the row.
	by: HistoryRow["by"]; // Who let it.
	free: boolean; // It was looked at while the user's yes to any command counted.
	asking?: Asking; // As it was then.
	context: ToolContext;
}
type End = Pick<ResultEntry, "state" | "text" | "refusedBy"> & Partial<Pick<ToolResult, "files" | "session" | "left" | "show">>;
/** Why a call may not run: what the model is told, and who says so. */
type No = { text: string; refusedBy: NonNullable<ToolItem["refusedBy"]> };

/** Files that a call changes, as compared; null: it runs alone. */
type Way = string[] | null;

export class Calls {
	/** Why the arguments of a call can't be read, by its id. */
	readonly broken = new Map<string, string>();
	/** The call made last, its result, and how often in a row. */
	#same = { key: "", times: 0 };
	readonly #details = new Map<number, string>();
	/** What waits and what runs; and since when a call's question waits, also when it was looked at again meanwhile. */
	readonly #going = new Set<Now>();
	readonly #since = new Map<number, number>();

	constructor(private readonly turn: Turn) {}

	toolOf(name: string): Tool | undefined {
		return this.turn.tools.find((tool) => tool.name === name) ?? this.turn.tools.find((tool) => tool.also?.includes(name));
	}

	/** An item that is cut, with all of it, while its call waits or runs. */
	whole(item: ToolItem): ToolItem {
		return { ...item, detail: this.#details.get(item.id) ?? item.detail };
	}

	async run(answer: ModelAnswer) {
		const { turn } = this;
		const open = turn.chat.openCalls();
		const flying = new Set<{ way: Way; done: Promise<void> }>();
		for (const { id, call } of open) {
			if (turn.signal.aborted) break;
			const made = this.#make(id, call);
			if (!made) continue;
			for (;;) {
				// What it would do now: a call before it may have changed that.
				const check = await this.#check(made);
				if (!check) break;
				const way = this.#changesHooks(check) ? null : this.#paths(check);
				const before = [...flying].filter((other) => clash(way, other.way));
				if (before.length) {
					await Promise.all(before.map(({ done }) => done));
					continue;
				}
				const one = { way, done: this.#finish(made, check).finally(() => (flying.delete(one), made.over?.())) };
				flying.add(one);
				break;
			}
		}
		await Promise.all([...flying].map(({ done }) => done));
		turn.check();
		this.#circles(answer);
	}

	#paths({ changes }: Check): Way {
		return changes?.map((path) => samePath(resolve(this.turn.info().folder, path))) ?? null;
	}

	#changesHooks(check: Check): boolean {
		return this.turn.hooks.areChangedBy(this.#paths(check) ?? []);
	}

	/** The same calls again and again, with the same results, lead nowhere. */
	#circles({ calls }: ModelAnswer) {
		for (const { id, name, args } of calls) {
			const result = this.turn.chat.entries.findLast((entry) => entry.t === "result" && entry.call === id) as
				| ResultEntry
				| undefined;
			const key = JSON.stringify([name, args, result?.text]);
			this.#same = key === this.#same.key ? { key, times: this.#same.times + 1 } : { key, times: 1 };
			if (this.#same.times >= SAME_ENDS) {
				throw new Error(
					`The model made the same call (${name}) ${SAME_ENDS} times in a row, each time with the same result. Tell it how to go on.`,
				);
			}
		}
		if (this.#same.times >= SAME_WARNS) {
			this.turn.nudge(
				`[The last ${this.#same.times} calls were the same and gave the same result. It won't change: do something else, or say what stands in the way.]`,
			);
		}
	}

	/** Null when it has ended already: there is no such tool, or its arguments can't be read. */
	#make(item: number, { id, name, args: text }: ModelAnswer["calls"][number]): Call | null {
		const { turn } = this;
		const tool = this.toolOf(name);
		const base = { id, item, name, detail: "", since: null, free: false, by: "itself" as const };
		const fail = (why: string) => {
			this.#end({ ...base, tool: tool ?? NO_TOOL }, { state: "failed", text: why });
			return null;
		};
		if (!tool) {
			if (turn.chat.head?.tools.some((one) => one.name === name)) {
				return fail(
					`The tool ${name} isn't there right now: its server doesn't run, or the user switched it off. Go on without it.`,
				);
			}
			return fail(`There is no tool ${name}. There are: ${turn.chat.head?.tools.map((one) => one.name).join(", ")}.`);
		}
		const broken = this.broken.get(id);
		if (broken) return fail(`Nothing was done: ${tool.name} got arguments, but ${broken}`);
		const call: Call = { ...base, tool, args: fitArgs(readArgs(text), tool.schema) as Args, context: this.#context(item, (what) => {
			const row = call.did?.(what);
			turn.core.rules.did(turn.talk.id, item, call.by, what.changed ?? [], row ?? undefined);
		}) };
		return call;
	}

	#context(item: number, did: ToolContext["did"]): ToolContext {
		const { turn } = this;
		const { core, talk, signal } = turn;
		return {
			get session() {
				return turn.info();
			},
			get foreign() {
				return talk.foreign;
			},
			get outside() {
				return talk.outside;
			},
			signal,
			host: core.host,
			output: (text) => {
				if (talk.isLive(item) && !signal.aborted) talk.more(item, text);
			},
			ask: async (question, options, more) => {
				const answer = await this.wait(item, { type: "question", question, options, ...more });
				return answer?.type === "question" ? answer.text : null;
			},
			askSecret: async (name, why) => {
				const answer = await this.wait(item, { type: "secret", name, why });
				if (answer?.type !== "secret" || !answer.value) return false;
				await core.secrets.set(name, answer.value, "the user");
				return true;
			},
			askUse: async (use) => {
				const answer = await this.wait(item, { type: "use", ...use });
				return answer?.type === "use" && answer.yes;
			},
			did,
		};
	}

	/** `SessionInfo.now`: the question that waits longest, else the call that began first. */
	get now(): Now | undefined {
		return [...this.#going].sort((a, b) => Number(!a.asks) - Number(!b.asks) || a.since - b.since)[0];
	}

	/** Of the vault's own question nothing but the label: who the user is on that site is for the chat alone. */
	#nowOf(item: number, since: number, ask?: Ask): Now {
		const words = ask?.type === "question" ? ask.question : ask?.type === "use" ? ask.label : (this.turn.talk.item(item) as ToolItem | null)?.title ?? "";
		return { asks: ask?.type ?? null, title: words.replace(/\s+/g, " ").trim().slice(0, 200), since };
	}

	/** A call runs, until what this gives is called. The list hears of it when it isn't over at once, and shows another one by that. */
	#running(item: number, since: number): () => void {
		const now = this.#nowOf(item, since);
		const tell = (how: "add" | "delete") => {
			const was = this.now;
			if (this.#going[how](now) && this.now !== was) this.turn.core.touch(this.turn.talk.id);
		};
		const soon = setTimeout(tell, 500, "add");
		return () => (clearTimeout(soon), tell("delete"));
	}

	async wait(item: number, ask: Ask, signal = this.turn.signal) {
		const { core, talk } = this.turn;
		const now = this.#nowOf(item, this.#since.get(item) ?? Date.now(), ask);
		this.#going.add(now);
		this.#since.set(item, now.since);
		const answer = talk.wait(item, ask, signal);
		core.touch(talk.id);
		const given = await answer;
		this.#going.delete(now);
		if (given) this.#since.delete(item);
		core.touch(talk.id);
		return given;
	}

	#look(call: Call): Promise<Check> {
		const { core, talk, signal } = this.turn;
		call.free = core.isAllowed(talk.id, COMMANDS);
		call.asking = this.turn.info().asking;
		return untilStop(Promise.resolve(call.tool.check(call.args, call.context)), signal);
	}

	/** What it would do, shown on its row. Null when that failed, which is the call's result. */
	async #check(call: Call): Promise<Check | null> {
		const { talk, signal } = this.turn;
		try {
			const check = await this.#look(call);
			call.detail = check.detail ?? "";
			const cut = call.detail.length > OUTPUT_KEPT;
			if (cut) this.#details.set(call.item, call.detail);
			const fields = {
				title: check.title,
				detail: call.detail.slice(0, OUTPUT_KEPT),
				detailKind: check.detailKind ?? "text",
				cut,
			};
			talk.change({ type: "set", id: call.item, fields });
			return check;
		} catch (error) {
			if (!signal.aborted) this.#end(call, { state: "failed", text: reason(error) });
			return null;
		}
	}

	async #finish(call: Call, check: Check) {
		const { talk, signal, hooks, core } = this.turn;
		let row: ReturnType<typeof core.history.begins> | undefined;
		let state: HistoryRow["state"] = "stopped";
		try {
			const hooked = { tool: call.tool, name: call.name, args: call.args, changes: check.changes };
			const { no, needs } = await hooks.before(hooked);
			if (no !== null) return this.#end(call, { state: "refused", refusedBy: "hook", text: `A hook stopped this call, and nothing of it was done: ${no}` });
			const refused = await this.#permit(call, check, needs);
			if (signal.aborted) return;
			if (refused) return this.#end(call, { state: "refused", ...refused });
			talk.change({ type: "set", id: call.item, fields: { state: "running", ...(check.to?.length && { to: check.to }) } });
			call.over = this.#running(call.item, (call.since = Date.now()));
			const run = () => {
				row = core.history.begins({ id: talk.id, item: call.item, turn: this.turn.message, kind: call.tool.kind, check, by: call.by });
				call.did = row.did;
				return Promise.race([call.tool.run(call.args, call.context), tooLate(signal)]);
			};
			const result = await (this.#changesHooks(check) ? core.gate.pass("change", run, signal) : run());
			if (!result) return;
			const end = { ...result, state: signal.aborted ? ("stopped" as const) : result.ok ? ("done" as const) : ("failed" as const) };
			state = end.state;
			// A stop while a hook runs doesn't undo what the call did.
			const after = end.state === "done" && !result.notYet ? await hooks.after(hooked, result).catch(() => null) : null;
			this.#end(call, end, after);
		} catch (error) {
			if (row && !signal.aborted) state = "failed";
			this.#end(call, { state: signal.aborted ? "stopped" : "failed", text: signal.aborted ? INTERRUPTED : reason(error) });
		} finally {
			row?.ends(state);
		}
	}

	// ---- Asking

	/** Waits for the user's yes where one is needed. Null: it may run. */
	async #permit(call: Call, check: Check, ofHooks: Need[]): Promise<No | null> {
		const { turn } = this;
		const { tool, item } = call;
		const { core, talk, signal } = turn;
		for (;;) {
			// The yes to any command was taken back since: now it needs one of its own.
			if ((call.free && !core.isAllowed(talk.id, COMMANDS)) || call.asking !== turn.info().asking) check = await this.#look(call);
			// Looked at again after each wait: the user can switch while it waits.
			const { mode, folder, asking } = turn.info();
			const refused = refusedBySecure(turn.info(), tool, check);
			if (refused) return { text: refused, refusedBy: "guard" };
			if (mode === "plan" && check.inPlan !== true) return { text: `Refused, as the session is in plan mode. ${check.inPlan}`, refusedBy: "plan" };
			const bypass = asking === "bypass";
			const needs = [...(check.needs ?? []), ...ofHooks];
			const let_ = needs.map((need) => this.#lets(need, bypass));
			const left = needs.filter((_, n) => !let_[n]);
			call.by = (["earlier", "setting", "bypass"] as const).find((one) => let_.includes(one)) ?? "itself";
			if (!left.length) return null;
			if (await core.bypass.read(talk.id, signal)) continue; // The user's Bypass from before a start was on its way.
			const instead = bypass && left.find((need) => need.instead)?.instead;
			if (instead) return { text: instead, refusedBy: "guard" };
			const labels = left.every((need) => need.again) ? [...new Set(left.map((need) => need.again?.label))].join(" and ") : null;
			const commands = labels !== null && left.some((need) => need.again?.keys.includes(COMMANDS));
			const again = commands ? labels.replaceAll(", until this session ends", "") : labels; // "in this session and in C:\work" says it.
			const answer = await this.wait(item, {
				type: "approval", why: left.map(({ why }) => why),
				again: again && talk.isStrict ? `${again}, until your next message` : again,
				...(left.some((need) => need.inPerson) && { inPerson: true as const }),
				...(left.some((need) => need.always || need.final) && { warns: true as const }),
				...(commands && { commands: true as const }),
			});
			if (signal.aborted) return null; // The caller looks for that first.
			if (answer?.type !== "approval") continue;
			if (!answer.yes) {
				const words = answer.words.trim();
				const text = `The user said no to this ${tool.kind === "command" ? "command" : "call"}, and nothing of it was done.${words ? ` In their words: ${words}` : " Ask what they want instead, if that isn't clear."}`;
				return { text, refusedBy: answer.nobody ? "nobody" : "user" };
			}
			call.by = "user";
			this.#remember(left, answer.again, folder);
			return null;
		}
	}

	/** Who lets it without a question; null: nobody. */
	#lets({ again, allowedBy, final }: Need, bypass: boolean): Exclude<HistoryRow["by"], "user" | "itself"> | null {
		const { core, talk } = this.turn;
		// A yes to any command is for those that come: a tool looks for it before it asks, and the user has this one in front of them.
		if (again?.keys.length && again.keys.every((key) => key !== COMMANDS && core.isAllowed(talk.id, key))) return "earlier";
		if (allowedBy && core.setting(allowedBy) === true) return "setting";
		return bypass && !final ? "bypass" : null;
	}

	/** What a yes is for beyond this call. */
	#remember(needs: Need[], again: boolean, folder: string) {
		const { core, talk } = this.turn;
		for (const need of needs) {
			if (!need.again || !(again || need.once)) continue;
			const { keys, label, until } = need.again;
			for (const key of keys) (talk.isStrict ? talk.foreignYes : talk.yes).add(key);
			if (talk.isStrict || !again || until === "session") continue;
			try {
				core.store.allow(keys, label, until === "ever" ? null : folder);
				// Beside what is kept, this list would go on allowing what the user takes back in the settings.
				for (const key of keys) talk.yes.delete(key);
				core.changed("settings");
			} catch (error) {
				this.turn.note(`That is allowed until this session ends. It could not be kept for longer: ${reason(error)}`);
			}
		}
		core.touch(talk.id);
		core.lookAgain();
	}

	// ---- Results

	#end(call: Pick<Call, "id" | "item" | "name" | "tool" | "detail" | "since">, end: End, after: string | null = null) {
		const { turn } = this;
		const shown = turn.talk.item(call.item);
		// It has a result already: it was stopped, and ended after all.
		if (shown?.type !== "tool" || !turn.log) return;
		const { text, whole } = this.#shorten(call, end.text);
		const more = after === null ? "" : `\n\n[A hook says: ${after}]`;
		if (more && whole?.output) appendFileSync(whole.output, more);
		const files: string[] = [];
		const media: string[] = [];
		for (const file of end.files ?? []) {
			let kept: string | null = null;
			try {
				kept = turn.keepMedia(resolve(file));
			} catch {
				// Another program has it open: its path stays.
			}
			files.push(kept ?? file);
			if (kept && !end.show) media.push(kept);
		}
		this.#details.delete(call.item);
		const { at, title, detail, detailKind, to } = shown;
		// Also when it failed or was stopped: what it had until then may be from there.
		if (isOutside(call.tool) && call.since !== null) turn.talk.outside = true;
		turn.add({
			t: "result", id: call.item, at, call: call.id, tool: call.tool.name || call.name, kind: call.tool.kind, state: end.state,
			title, detail, detailKind, text: text + more, media, files, session: end.session ?? null,
			...(to && { to }), ...(end.left && { left: end.left }), ...(end.show && { show: end.show }), ...(end.refusedBy && { refusedBy: end.refusedBy }),
			took: call.since === null ? null : Date.now() - call.since,
			...(whole && { whole }),
			...(turn.talk.outside && { outside: true }),
		});
	}

	/** A long result has its start and its end here, and all of it in a file that the model can read. */
	#shorten({ item, tool, detail }: Pick<Call, "item" | "tool" | "detail">, text: string): { text: string; whole?: Whole } {
		const whole: Whole = {};
		const keep = (name: string, content: string) => {
			const folder = join(this.turn.folder, "files");
			mkdirSync(folder, { recursive: true });
			const path = join(folder, `${item}-${name}.txt`);
			writeFileSync(path, content);
			return path;
		};
		if (detail.length > OUTPUT_KEPT) whole.detail = keep("detail", detail);
		const most = Math.min(tool.mostChars ?? MOST_CHARS, this.turn.roomForResult);
		if (text.length > most) {
			whole.output = keep("result", text);
			const half = Math.floor(most / 2);
			const start = text.slice(0, half).replace(/[\uD800-\uDBFF]$/, "");
			const end = text.slice(-half).replace(/^[\uDC00-\uDFFF]/, "");
			text = `${start}\n\n[${text.length - start.length - end.length} characters are left out here. All of it: ${whole.output}]\n\n${end}`;
		}
		return whole.detail || whole.output ? { text, whole } : { text };
	}

	/** Gives every call without a result this one. */
	close(text: string) {
		const { turn } = this;
		for (const { id, call } of turn.chat.openCalls()) {
			const tool = this.toolOf(call.name) ?? NO_TOOL;
			const item = turn.talk.item(id);
			const shown =
				item?.type === "tool" ? item : { at: Date.now(), title: call.name, detail: "", detailKind: "text" as const };
			const { at, title, detail, detailKind } = shown;
			const file = this.#details.has(id)
				? this.#shorten({ item: id, tool, detail: this.#details.get(id) ?? "" }, "").whole
				: undefined;
			turn.add({
				t: "result", id, at, call: call.id, tool: tool.name || call.name, kind: tool.kind, state: "stopped", title, detail, detailKind, text,
				media: [], files: [], session: null, took: null, ...(file && { whole: file }), ...("to" in shown && shown.to && { to: shown.to }),
			});
		}
	}
}

const NO_TOOL: Tool = {
	name: "",
	about: "",
	schema: {},
	kind: "read",
	check: () => ({ title: "", inPlan: true }),
	run: async () => ({ ok: false, text: "" }),
};

/** Resolves with nothing when a tool didn't end soon after the stop. */
export async function tooLate(signal: AbortSignal): Promise<null> {
	await new Promise<void>((done) => {
		if (signal.aborted) done();
		else signal.addEventListener("abort", () => done(), { once: true });
	});
	await pause(patience.stop, new AbortController().signal);
	return null;
}

/** Calls that change files wait for those of the same file, or of a folder it is in; one that only reads, for all that change. */
function clash(one: Way, other: Way): boolean {
	if (!one || !other) return true;
	if (!one.length || !other.length) return one.length !== other.length;
	return one.some((a) => other.some((b) => isIn(a, b) || isIn(b, a)));
}

/** Whether a path is this one, or in this folder. */
export function isIn(folder: string, path: string): boolean {
	const start = /[\\/]$/.test(folder) ? folder : `${folder}${folder.includes("\\") ? "\\" : "/"}`;
	return path === folder || path.startsWith(start);
}

