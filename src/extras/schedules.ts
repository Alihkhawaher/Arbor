/**
 * Schedules: a message of the user's that begins a new session at its times. Each is a small file, and all programs on this folder
 * look at it. For a time that has come each tries to make the same file, `<id>.<time>.went`, before anything else; who made it begins
 * the session. So no time begins two, and one at which a program ends right then is left out. One without Arbor's seal waits for the user.
 */

import { randomBytes } from "node:crypto";
import { existsSync, mkdirSync } from "node:fs";
import { join, resolve } from "node:path";
import type { Args, Host, Need, Schedule, ScheduleInfo, Schedules, SessionInfo, Tool, ToolContext } from "../api";
import { date, text, toldOf } from "./args";
import { claim, namesIn, readText, remove, writeWhole } from "./disk";
import { clock } from "./timers";
import { forFar, isFar, realOf } from "./place";
import type { Bell } from "./notices";
import { Seals } from "./seal";
import { latest, next, read, words } from "./times";

const MINUTE = 60_000;
/** It looks at least so often: another program may have changed one, the clock may be put forward, the computer may sleep. */
const LOOK = MINUTE / 2;
/** After the program's start, before what was missed goes off. */
const START = 5_000;
/** A time that is done already is further ahead than this: the clock was wrong then. Up to here it isn't done again. */
const DAY = 24 * 60 * MINUTE;

/** `since`: the times before that, when it was made, changed or switched on, are none of its. */
interface Kept extends Schedule { since: number; seal?: string }
type Last = ScheduleInfo["past"][number];

export class Timetable {
	private host: Host | null = null;
	private timer: NodeJS.Timeout | undefined;
	private started = 0;
	private ended = false;
	/** What the pages were last told of. */
	private told = "";
	/** What came of a schedule when the disk didn't take that. */
	private readonly unsaved = new Map<string, Last>();
	/** What came after the first seals stands at the end, and only where it is set: else no seal from before would fit any more. */
	private readonly seals = new Seals<Kept>("schedule", ({ name, on, message, when, project, folder, model, thinking, mode, asking }) =>
		[name, on, message, when, project, folder, model, thinking, mode, ...(asking ? [asking] : [])]);
	/** Why it waits for the user; empty for one that is theirs. */
	private readonly waits = new Map<string, string>();

	/** Hears of the times that failed, and when that is over. */
	bell: Pick<Bell, "note" | "settle"> | null = null;

	/** `once`: the program doesn't stay, or shows only its own sessions, so none goes off in it. `now` is for tests. */
	constructor(private readonly folder: string, private readonly once = false, private readonly now = Date.now) {}

	private path = (id: string, what = "json") => join(this.folder, `${id}.${what}`);

	start(host: Host): void {
		this.host = host;
		this.started = this.now();
		this.wait(START);
	}

	stop(): void {
		this.ended = true;
		clearTimeout(this.timer);
	}

	/** Null: it is gone, or a hand has broken it. One that isn't whole would take the list of all others with it. */
	private get(id: string): Kept | null {
		try {
			const kept = JSON.parse(readText(this.path(id)) ?? "null");
			const texts = [kept.name, kept.message.text, ...kept.message.files, kept.project ?? "", kept.folder ?? "", ...(kept.model ? [kept.model.provider, kept.model.model] : [])];
			return words(kept.when) && texts.every((one) => typeof one === "string") ? { ...kept, id } : null;
		} catch {
			return null;
		}
	}

	private all = () => namesIn(this.folder).flatMap((name) => (/^[a-z\d]+\.json$/i.test(name) && this.get(name.slice(0, -5))) || []);

	/** Whether it is as the user saved it. If not, it is off until they save it. */
	private async ours(kept: Kept): Promise<boolean> {
		const why = this.host ? await this.seals.wrong(this.host.secrets, kept) : "Arbor is still starting.";
		this.waits.set(kept.id, why);
		return !why;
	}

	/** The times that were claimed. */
	private went = (id: string) => namesIn(this.folder).filter((name) => name.startsWith(`${id}.`) && name.endsWith(".went")).map((name) => Number(name.split(".")[1]));

	private done = ({ id, since }: Kept) => Math.max(since, ...this.went(id));

	private info({ since, seal: _, ...kept }: Kept): ScheduleInfo {
		const { id, when } = kept;
		const done = this.done({ ...kept, since });
		const waits = this.waits.get(id) ?? "";
		const on = kept.on && !waits && !(typeof when === "number" && when <= done);
		return { ...kept, on, waits, words: words(when), next: on ? next(when, Math.max(done, this.now())) : null, past: [this.last(id)].filter((last) => last !== null) };
	}

	private last(id: string): Last | null {
		const unsaved = this.unsaved.get(id);
		try {
			const last: Last | null = JSON.parse(readText(this.path(id, "last")) ?? "null");
			if (unsaved && !(last && last.at > unsaved.at)) return unsaved;
			// The program ended after the session had begun, and before that was written down.
			const began = last?.what === "failed" ? this.newest(id) : undefined;
			return last && began && began.created >= last.at ? { ...last, what: "began", session: began.id, why: "" } : last;
		} catch {
			return unsaved ?? null;
		}
	}

	private setLast(id: string, what: Last["what"], session: string | null, why = ""): void {
		const last: Last = { at: this.now(), what, session, why };
		this.unsaved.delete(id);
		if (!this.get(id)) return;
		try {
			writeWhole(this.path(id, "last"), JSON.stringify(last));
		} catch {
			this.unsaved.set(id, last);
		}
	}

	/** The last session that it began. */
	private newest = (id: string): SessionInfo | undefined =>
		this.host?.sessions().filter(({ origin }) => origin.by === "schedule" && origin.id === id).sort((a, b) => b.created - a.created)[0];

	/** It works or waits for the user, itself or a sub session. A command or a timer of its own doesn't count: that may run for ever. */
	private works({ id, state }: SessionInfo): boolean {
		return state === "working" || state === "waitsForYou" || !!this.host?.sessions().some((other) => other.parent === id && this.works(other));
	}

	/** What is due goes off. */
	async look(): Promise<void> {
		const failed = (error: unknown) => console.error(`The schedules failed: ${error instanceof Error ? error.message : error}`);
		try {
			if (this.host) await this.seals.old(this.host.secrets, this.folder);
			for (const kept of this.all()) if ((await this.ours(kept)) && !this.ended) void this.goOff(kept).catch(failed);
			if (!this.ended) this.tell();
		} catch (error) {
			failed(error);
			this.wait(LOOK);
		}
	}

	/** The pages hear of what is new, also of what another program did. Then it waits for the next time. */
	private tell(): void {
		const infos = this.infos();
		const told = JSON.stringify(infos);
		if (told !== this.told) this.host?.tell({ type: "changed", what: "schedules" });
		this.told = told;
		this.wait(Math.min(LOOK, ...infos.map((info) => (info.next ?? Number.POSITIVE_INFINITY) - this.now())));
	}

	private wait(pause: number): void {
		clearTimeout(this.timer);
		if (!this.ended && !this.once) this.timer = setTimeout(() => void this.look(), Math.max(pause, this.started + START - this.now(), 50)).unref();
	}

	private async goOff(kept: Kept): Promise<void> {
		const { id, when } = kept;
		const now = this.now();
		const done = this.done(kept);
		if (done > now + DAY) {
			const still = this.get(id); // Another window may have saved it just now.
			if (still) writeWhole(this.path(id), JSON.stringify({ ...still, since: now }));
			for (const time of this.went(id)) if (time > now) remove(this.path(id, `${time}.went`));
			return this.tell();
		}
		const due = kept.on ? latest(when, done, now) : null;
		if (due === null) return;
		try {
			if (!claim(this.path(id, `${due}.went`))) return void this.unsaved.delete(id);
		} catch (error) {
			// Without the file two programs could begin it. It is tried again at each look.
			const why = `Arbor can't write in ${this.folder}, so it didn't begin. ${(error as Error).message}`;
			this.unsaved.set(id, { at: due, what: "failed", session: null, why });
			this.failed(kept, why, due);
			return this.tell();
		}
		// Meanwhile the user may have changed it, or another program was at a later time already.
		const still = this.get(id);
		if (!still?.on || still.when !== when || this.done(still) !== due || !(await this.ours(still))) return remove(this.path(id, `${due}.went`));
		const before = this.newest(id);
		if (before && this.works(before)) this.setLast(id, "passed", before.id);
		else {
			this.setLast(id, "failed", null, "Arbor ended just when it was to begin.");
			await this.begin(still, due).then(({ id: session }) => this.setLast(id, "began", session), (error) => {
				this.setLast(id, "failed", null, error.message);
				this.failed(still, error.message, due);
			});
		}
		this.tell();
		// Last, so that one that can't be taken away keeps nothing from beginning.
		for (const time of this.went(id)) if (time < due) remove(this.path(id, `${time}.went`));
	}

	/** The user hears of it: one row for each schedule, however often. It stays on, and no number of failures changes that. */
	private failed({ id, name, project = null }: Kept, text: string, due: number): void {
		try {
			this.bell?.note(`schedule:${id}`, { kind: "schedule", schedule: id, project, title: name, text }, due);
		} catch {} // The disk again: the schedule's own page says why.
	}

	private async begin({ id, name, message, project, folder, model, thinking, mode }: Kept, due: number): Promise<SessionInfo> {
		const { host } = this;
		if (!host) throw new Error("Arbor is still starting.");
		if (project && !folder && !host.projects().some((one) => one.id === project)) throw new Error("Its project is not there any more.");
		const now = this.now();
		const late = now - due > MINUTE ? `[This was for ${date(due)}, but Arbor or the computer didn't run then.]\n\n` : "";
		return host.start({ title: `${name}, ${date(now).slice(0, 10)}`, project, folder, model, thinking, mode }, { text: `${late}${message.text}`, files: message.files }, { by: "schedule", id, name });
	}

	private infos = () => this.all().map((kept) => this.info(kept)).sort((a, b) => a.name.localeCompare(b.name));

	private async find(id: string): Promise<Kept> {
		const kept = this.get(id);
		if (!kept) throw new Error("This schedule is not there any more.");
		await this.ours(kept);
		return kept;
	}

	/** As it would be kept, or what is wrong with it. */
	private checked({ id, name, on, message, when, project, folder, model, thinking, mode }: Schedule): Kept {
		if (!/^[a-z\d]{0,64}$/i.test(id)) throw new Error("The id of a schedule has only letters and digits.");
		if (!name.trim()) throw new Error("It needs a name.");
		if (!message.text.trim() && !message.files.length) throw new Error("It needs a message for the session to begin with.");
		if (!project && !folder) throw new Error("It needs a project or a folder.");
		words(when);
		const now = this.now();
		if (on && next(when, now) === null) throw new Error("This time is over already.");
		const was = id ? this.get(id) : null;
		// Another message or name takes nothing from its times.
		const goesOn = on && was?.when === when && this.info(was).on;
		return {
			id: id || randomBytes(5).toString("hex"), name: name.replace(/\s+/g, " ").trim(), on, message, when, project, folder, model, thinking, mode,
			since: goesOn ? was.since : now,
		};
	}

	private async save(schedule: Schedule): Promise<ScheduleInfo> {
		if (!this.host) throw new Error("Arbor is still starting.");
		const kept = await this.seals.put(this.host.secrets, this.checked(schedule));
		mkdirSync(this.folder, { recursive: true });
		writeWhole(this.path(kept.id), JSON.stringify(kept));
		this.waits.delete(kept.id);
		this.over(kept.id);
		this.tell();
		return this.info(kept);
	}

	/** The user, or the model with their yes, has dealt with it. */
	private over(id: string): void {
		try {
			this.bell?.settle(`schedule:${id}`);
		} catch {}
	}

	private remove({ id }: Kept): void {
		remove(this.path(id));
		this.over(id);
		for (const name of namesIn(this.folder)) if (name.startsWith(`${id}.`)) remove(join(this.folder, name));
		this.tell();
	}

	/** All of it in lines, for the history. */
	private whole(kept: Kept): string {
		const { name, on, words, project, folder, model, thinking, mode, asking, message: { text, files } } = this.info(kept);
		const how = [model?.model ?? "The model of the settings", thinking && `thinking ${thinking}`, mode === "plan" && "Plan", asking === "bypass" && "Bypass"];
		return [name, on ? "On" : "Off", words, `In ${folder || (this.host?.projects().find(({ id }) => id === project)?.name ?? "a project that is gone")}`, how.filter(Boolean).join(", "), "", text, ...files].join("\n");
	}

	readonly schedules: Schedules = {
		list: async () => {
			for (const kept of this.all()) await this.ours(kept);
			return this.infos();
		},
		save: async (schedule) => {
			const was = schedule.id ? this.get(schedule.id) : null;
			const did = !was ? "Added" : (await this.ours(was)) ? "Changed" : "Allowed";
			const before = was && this.whole(was);
			const saved = await this.save(schedule);
			const after = this.whole(this.get(saved.id) ?? { ...saved, since: 0 });
			if (did === "Allowed" || before !== after) this.host?.userDid(`${did} the schedule ${saved.name}`, [toldOf("schedule", saved.name, was ? "changed" : "new", before, after)]);
			return saved;
		},
		remove: async (id) => {
			const was = await this.find(id);
			const before = this.whole(was);
			this.remove(was);
			this.host?.userDid(`Removed the schedule ${was.name}`, [toldOf("schedule", was.name, "gone", before)]);
		},
		run: async (id) => {
			const kept = await this.find(id);
			if (this.waits.get(id)) throw new Error(`${this.waits.get(id)} Allow it first.`);
			const began = await this.begin(kept, this.now());
			this.setLast(id, "began", began.id);
			this.tell();
			return began;
		},
		read: async (when) => read(when, this.now()),
	};

	// ---- The model's tool

	/** What the arguments ask for: a new one like this session, or one that is there with what they change. */
	private async asked(args: Args, { session }: ToolContext): Promise<{ was: Kept | null; will: Kept }> {
		const id = text(args, "id");
		const was = id ? await this.find(id) : null;
		// The question wouldn't show all of what a strange hand has changed.
		if (was && this.waits.get(id)) throw new Error(`Only the user can allow or change this one, on the page "Schedules". ${this.waits.get(id)}`);
		const { model, thinking, project } = session;
		const all: Schedule = was ? { ...was, on: this.info(was).on } : {
			id, name: "", on: true, when: "", message: { text: "", files: [] }, folder: session.folder, project: project ?? undefined, model: model ?? undefined, thinking,
		};
		const [name, when, words, folder] = ["name", "when", "message", "folder"].map((key) => text(args, key));
		if (name) all.name = name;
		if (when) all.when = when.includes(":") ? clock(when, this.now()) : when;
		if (words) all.message = { ...all.message, text: words };
		if (folder) Object.assign(all, { folder: resolve(session.folder, folder), project: undefined });
		if (folder && !isFar(realOf(all.folder ?? "")) && !existsSync(all.folder ?? "")) throw new Error(`There is no folder ${all.folder}.`);
		if (typeof args.on === "boolean" || text(args, "on")) all.on = /^(true|yes|on)$/i.test(String(args.on));
		return { was, will: this.checked(all) };
	}

	readonly tool: Tool = {
		name: "schedule", kind: "session", beyond: "schedules, which begin sessions that aren't in Secure",
		about: "Schedules of the user: each begins a new session with a message at its times, e.g. every morning. They go off only while Arbor is open in VS Code or as `arbor web`. To wake this session itself, use continue_later. The user is asked before one is made, changed or removed.",
		schema: {
			type: "object", additionalProperties: false, required: ["do"],
			properties: {
				do: { type: "string", enum: ["list", "save", "remove"], description: '"save" makes a new one, or changes the one with this id: only what you give.' },
				id: { type: "string", description: "From the list." },
				name: { type: "string", description: "Short; its sessions are named after it." },
				when: { type: "string", description: 'The five fields of cron by this computer\'s clock, "0 8 * * 1-5" for Monday to Friday at 08:00, or once: "2026-12-31 18:05".' },
				message: { type: "string", description: "The first message of each session, with all it needs to know: it doesn't see this chat." },
				folder: { type: "string", description: "Where the sessions work; this session's folder when left out." },
				on: { type: "boolean", description: "False: it is kept, but doesn't go off." },
			},
		},
		check: async (args, context) => {
			const what = text(args, "do");
			if (what === "list") return { title: "List the schedules", inPlan: true, changes: [] };
			const inPlan = "In Plan mode no schedule is made, changed or removed.";
			const needs = (...lines: string[]): Need[] =>
				[lines.join("\n"), ...(context.foreign ? ["Words from elsewhere are in this turn. In a schedule they would count as your own"] : [])].map((why) => ({ why, always: true }));
			if (what === "remove") {
				const { name, when, message } = await this.find(text(args, "id"));
				return { title: `Remove the schedule "${name}"`, detail: message.text, inPlan, needs: needs(`Removes your schedule: ${words(when)}`) };
			}
			if (what !== "save") throw new Error('"do" is "list", "save" or "remove".');
			const { was, will } = await this.asked(args, context);
			const { name, on, when, message, folder, project, model } = will;
			const lines = [
				on ? "Begins a new session with this message, by itself, while nobody looks" : "Keeps this message for new sessions. It is off",
				`${words(when)}${on ? `; next on ${date(next(when, this.now()) ?? 0)}` : ""}`,
				`In ${folder ?? context.host.projects().find(({ id }) => id === project)?.folder ?? "a project that is gone"}`,
				model && `With ${model.model}`,
				message.files.length && `With the files ${message.files.join(", ")}`,
				was && on && !this.info(was).on && "It was off: this switches it on",
				was && was.when !== when && `Until now: ${words(was.when)}`,
			].filter((line) => typeof line === "string");
			const real = realOf(folder ?? "");
			return { title: `${was ? "Change the schedule" : "Schedule"} "${name}"`, detail: message.text, inPlan, needs: [...needs(...lines), ...(isFar(real) ? [forFar(real, "Works in")] : [])] };
		},
		run: async (args, context) => {
			const what = text(args, "do");
			if (what === "save") return { ok: true, text: `Saved: ${this.line(await this.save((await this.asked(args, context)).will))}` };
			if (what === "remove") this.remove(await this.find(text(args, "id")));
			const all = (await this.schedules.list()).map((info) => `${this.line(info)}\n${info.waits ? "(Its message may not be the user's, so it isn't shown.)" : info.message.text}`);
			return { ok: true, text: `${what === "remove" ? "Removed. " : ""}${all.length ? `The schedules:\n${all.join("\n\n")}` : "There is no schedule."}` };
		},
	};

	private line({ id, name, on, words, next, past: [last], waits }: ScheduleInfo): string {
		const came = last && `last on ${date(last.at)}: ${{ began: `began ${last.session}`, passed: `passed over, as ${last.session} still worked`, failed: `failed. ${last.why}` }[last.what]}`;
		return [`${id}: "${name}"`, words, waits ? `waits for the user's yes. ${waits}` : next ? `next on ${date(next)}` : on ? "" : "off", came].filter(Boolean).join("; ");
	}
}
