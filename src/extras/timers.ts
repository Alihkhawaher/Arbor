/**
 * "Go on later": the model asks to be woken at a time, again and again, or when a command, a file or an address says something else.
 * Each timer is a small file, so it outlives the program. In the file's name stands the program that serves it, which gives a sign of
 * life at each look; the timers of one that is gone are taken over by another, which moves the file. On Windows two can do that at the
 * same moment, so each looks once more, before it wakes a session, whether the file is its own. One without Arbor's seal waits.
 */

import { spawn } from "node:child_process";
import { createHash, randomBytes } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, renameSync, rmSync, statSync, utimesSync } from "node:fs";
import { join, resolve } from "node:path";
import type { Args, Host, Job, Need, Origin, Tool, ToolContext, ToolSource } from "../api";
import { NetError, request } from "../net";
import { date, number, text } from "./args";
import { namesIn, writeWhole } from "./disk";
import { clip } from "./memory/text";
import { forFar, forSite, isFar, outside, placeOf, realOf } from "./place";
import { endAll } from "./process";
import { Seals } from "./seal";

const SECOND = 1_000;
const MINUTE = 60 * SECOND;
const DAY = 24 * 60 * MINUTE;
/** It looks at the clock at least so often: that may be put forward or back, and the computer may sleep. */
const LOOK = 30 * SECOND;
/** Without a sign of life for so long, another program takes the timers over. */
const SILENT = 100 * SECOND;
/** After the program's start, before what was missed goes off. */
const START = 5 * SECOND;
const MOST = 10;
const FURTHEST = 30 * DAY;
/** A command that is waited for may take so long, each time. */
const COMMAND = MINUTE;
const READ = 5_000_000;

interface Watch {
	kind: "command" | "file" | "url"; what: string; folder: string;
	has: string; // Waits for this text; empty: for any change.
	seen: string; // What there was at the last look, shortened to a hash.
	pause: number;
}
interface Timer {
	id: string; session: string; note: string; from: Origin; since: number;
	due: number; // When it goes off, or looks next.
	delay: number; // From when it was set, to see that the clock was put back; 0: it is for a time of the clock.
	every: number; // Again after so many ms; 0: once.
	until: number; // A watcher gives up then.
	watch: Watch | null;
	seal?: string;
}
/** `waits`: it doesn't go off before the user has allowed it. */
interface Known { timer: Timer; waits: Job["waits"]; over(): void }

export class Timers {
	private host: Host | null = null;
	private readonly known = new Map<string, Known>();
	private next: NodeJS.Timeout | undefined;
	/** Those that look, or send, just now. */
	private readonly busy = new Map<string, AbortController>();
	private started = 0;
	private ended = false;
	private readonly seals = new Seals<Timer>("timer", ({ session, note, from, every, until, watch }) =>
		[session, note, from, every, until, watch && [watch.kind, watch.what, watch.folder, watch.has, watch.pause]]);
	/** The sessions that had a turn in this program. */
	private readonly open = new Set<string>();

	/**
	 * `once`: the program ends after one turn, so no timer goes off in it. `chat`: only those of the sessions that are open in it, as
	 * nobody would see the others. `now` and `mark` are for tests: another clock, another program.
	 */
	constructor(private readonly folder: string, private readonly once = false, private readonly chat = false, private readonly now = Date.now, private readonly mark = `${process.pid}`) {}

	private file = (id: string) => join(this.folder, `${id}.${this.mark}.json`);

	/** Ours, and those of programs that are gone. */
	private async load(): Promise<void> {
		if (!this.host || this.ended) return;
		await this.seals.old(this.host.secrets, this.folder);
		const now = new Date(this.now());
		for (const name of namesIn(this.folder)) {
			const [, id, mark] = /^(\w+)\.(\w+)\.json$/.exec(name) ?? [];
			if (!id) continue;
			const path = join(this.folder, name);
			try {
				if (this.chat && !this.known.has(id) && !this.open.has(JSON.parse(readFileSync(path, "utf8")).session)) continue;
				if (mark !== this.mark) {
					if (isAlive(mark) && this.now() - statSync(path).mtimeMs < SILENT) continue;
					renameSync(path, this.file(id));
				}
				utimesSync(this.file(id), now, now);
				const known = this.known.get(id);
				if (known && !known.waits) continue;
				const timer: Timer = { ...JSON.parse(readFileSync(this.file(id), "utf8")), id };
				const why = await this.seals.wrong(this.host.secrets, timer);
				const waits = why ? { why, whole: this.whole(timer) } : undefined;
				// Allowed or removed meanwhile, it stays so.
				if (this.ended || !this.has(id) || this.known.get(id) !== known) continue;
				if (!known || JSON.stringify(waits) !== JSON.stringify(known.waits)) this.show(timer, waits);
			} catch {
				// Another program was quicker, or the file is no timer any more.
			}
		}
		for (const [id, { over }] of this.known) {
			if (this.has(id)) continue;
			this.known.delete(id);
			over();
		}
	}

	private has = (id: string) => existsSync(this.file(id));

	/** Puts it on the session's list of what runs beside it. */
	private show(timer: Timer, waits?: Known["waits"]): void {
		this.known.get(timer.id)?.over();
		const job = { id: timer.id, kind: "timer" as const, title: waits ? `Waits for your yes: ${clip(timer.note, 100)}` : timer.note, waits, since: timer.since, until: timer.watch ? timer.until : timer.due, log: null };
		// Allowed is what was shown, whatever the file says by now, and its note never as the user's words. A yes to one that is gone does nothing.
		const allow = async () => {
			const sealed = this.host && (await this.seals.put(this.host.secrets, { ...timer, from: { by: "elsewhere", name: "a timer" } }));
			if (sealed && this.known.get(timer.id)?.timer === timer && this.has(timer.id)) this.put(sealed, false);
		};
		const over = this.host?.addJob(timer.session, job, () => this.remove(timer.id), waits && allow) ?? (() => {});
		this.known.set(timer.id, { timer, waits, over });
	}

	private remove(id: string): void {
		this.busy.get(id)?.abort();
		rmSync(this.file(id), { force: true });
		const known = this.known.get(id);
		this.known.delete(id);
		known?.over();
	}

	/** The files of a session's timers that another program has, or had. It sees that they are gone. */
	private clear(session: string): void {
		for (const name of namesIn(this.folder)) {
			try {
				if (JSON.parse(readFileSync(join(this.folder, name), "utf8")).session === session) rmSync(join(this.folder, name), { force: true });
			} catch {
				// Half a file, or it is gone already.
			}
		}
	}

	/** `known`: its next time counts here also when the disk doesn't take it, or the one before would go off again and again. */
	private put(timer: Timer, known = true): void {
		try {
			mkdirSync(this.folder, { recursive: true });
			writeWhole(this.file(timer.id), JSON.stringify(timer));
		} catch (error) {
			if (!known) throw error;
			console.error(`A timer couldn't be saved: ${error instanceof Error ? error.message : error}`);
		}
		this.show(timer);
		this.wait();
	}

	private wait(): void {
		if (this.ended || this.once) return;
		clearTimeout(this.next);
		const first = Math.min(...[...this.known].filter(([id, { waits }]) => !waits && !this.busy.has(id)).map(([, { timer }]) => timer.due));
		const least = Math.max(this.started + START - this.now(), 50);
		this.next = setTimeout(() => void this.tick(), Math.max(Math.min(first - this.now(), LOOK), least)).unref();
	}

	/** Looks at the clock; what is due goes off. */
	async tick(): Promise<void> {
		await this.load();
		if (this.ended) return;
		const now = this.now();
		for (const { timer } of [...this.known.values()].filter(({ waits }) => !waits)) {
			// The clock was put back: it would wait for the whole difference too.
			if (timer.delay && timer.due - now > timer.delay) this.put({ ...timer, due: now + timer.delay });
			else if (timer.due <= now && !this.busy.has(timer.id)) {
				const stopper = new AbortController();
				this.busy.set(timer.id, stopper);
				const later = () => this.again({ ...timer, due: this.now() + MINUTE, delay: MINUTE });
				void this.fire(timer, stopper.signal).catch(later).finally(() => {
					this.busy.delete(timer.id);
					this.wait();
				});
			}
		}
		this.wait();
	}

	private async fire(timer: Timer, signal: AbortSignal): Promise<void> {
		const { id, session, note, every, watch, due, until } = timer;
		const info = this.host?.sessions().find((info) => info.id === session);
		if (!info) return this.remove(id);
		const now = this.now();
		let said = "";
		if (watch) {
			const seen = await look(watch, signal);
			const came = watch.has ? seen.has : seen.hash !== watch.seen;
			if (!came && now < until) return this.again({ ...timer, due: this.now() + watch.pause, delay: watch.pause, watch: { ...watch, seen: seen.hash } });
			const what = `${{ command: "the command", file: "the file", url: "the address" }[watch.kind]} ${watch.what}`;
			said = came ? (watch.has ? `"${watch.has}" is there now: ${what}.` : `There is a change: ${what}.`) : `It didn't come in time: ${watch.has ? `"${watch.has}" in` : "a change of"} ${what}.`;
			if (watch.kind === "command") said += `\nIt says:\n${seen.text.trim().slice(-1_500) || "(nothing)"}`;
		} else if (now - due > MINUTE) said = `It was for ${date(due)}, but Arbor or the computer didn't run then.`;
		// It has become another program's, or the user stopped it meanwhile.
		if (this.ended || !this.known.has(id) || !this.has(id)) return;
		const after = { ...timer, due: due + every * Math.max(1, Math.ceil((now - due + 1) / every)) };
		// What comes again and again doesn't pile up behind a turn that still runs.
		if (every && ["working", "waitsForYou"].includes(info.state)) return this.again(after);
		const text = [`The timer you set at ${date(timer.since)} went off: ${note}`, said].filter(Boolean).join("\n");
		await this.host?.send(session, { text, files: [] }, timer.from);
		if (every) this.again(after);
		else this.remove(id);
	}

	private again(timer: Timer): void {
		if (!this.ended && this.known.has(timer.id) && this.has(timer.id)) this.put(timer);
	}

	private of = (session: string) => [...this.known.values()].map(({ timer }) => timer).filter((timer) => timer.session === session);

	readonly source: ToolSource = {
		start: (host) => {
			this.host = host;
			this.started = this.now();
			// The user sees them at once; what was missed goes off a little later.
			if (!this.once) setImmediate(() => !this.ended && void this.load().then(() => this.wait()));
		},
		tools: ({ id }) => (this.open.add(id), [this.tool]),
		sessionGone: (session) => {
			for (const { id } of this.of(session)) this.remove(id);
			this.clear(session);
		},
		stop: async () => {
			this.ended = true;
			clearTimeout(this.next);
			for (const stopper of this.busy.values()) stopper.abort();
		},
	};

	/** What the arguments ask for. */
	private read(args: Args, { session, foreign }: ToolContext): Timer {
		const now = this.now();
		const minutes = number(args, "minutes");
		const every = number(args, "every");
		if ((minutes !== null && minutes <= 0) || (every !== null && every <= 0)) throw new Error('"minutes" and "every" must be more than 0.');
		const note = text(args, "note");
		if (!note) throw new Error('"note" is missing: what you want to do when it goes off.');
		const at = text(args, "at") ? clock(text(args, "at"), now) : null;
		const kinds = (["command", "file", "url"] as const).filter((kind) => text(args, kind));
		if (kinds.length > 1) throw new Error("A timer waits for one thing: a command, a file or an address.");
		const base = { id: randomBytes(5).toString("hex"), session: session.id, note: clip(note, 2_000), since: now, from: (foreign ? { by: "elsewhere", name: "a timer" } : { by: "itself" }) as Origin };
		const wait = minutes === null ? null : minutes * MINUTE;
		const until = at ?? now + (wait ?? DAY);
		if (Math.max(until, now + (every ?? 0) * MINUTE) > now + FURTHEST) throw new Error("A timer goes 30 days ahead at most.");
		if (kinds.length) {
			const [kind] = kinds;
			const what = kind === "file" ? resolve(session.folder, text(args, kind)) : text(args, kind);
			if (kind === "url" && !/^https?:\/\//.test(what)) throw new Error('"url" is an address that begins with http:// or https://.');
			const pause = Math.max(every === null ? (kind === "file" ? 5 * SECOND : MINUTE) : every * MINUTE, 5 * SECOND);
			return { ...base, due: now + pause, delay: pause, every: 0, until, watch: { kind, what, folder: session.folder, has: text(args, "has"), seen: "", pause } };
		}
		if (minutes === null && every === null && at === null) throw new Error('Say when: "minutes", "at" or "every", or what to wait for: "command", "file" or "url".');
		if (every !== null && every < 1) throw new Error('"every" is one minute at least.');
		const delay = wait ?? (every ?? 0) * MINUTE;
		return { ...base, due: at ?? now + delay, delay: at === null ? Math.max(delay, (every ?? 0) * MINUTE) : 0, every: (every ?? 0) * MINUTE, until: 0, watch: null };
	}

	private when({ due, every, until, watch }: Timer): string {
		if (watch) return `when ${watch.has ? `"${clip(watch.has, 40)}" is in` : "there is a change of"} ${clip(watch.what, 80)}, until ${date(until)}`;
		return every ? `every ${every / MINUTE} minutes from ${date(due)} on` : `at ${date(due)}`;
	}

	/** All that it would do, for the user to judge. */
	private whole = (timer: Timer): string => [
		timer.watch?.kind === "command" ? `Runs this command by itself, every ${timer.watch.pause / SECOND} seconds until ${date(timer.until)}, in ${timer.watch.folder}:\n${timer.watch.what}`
			: timer.watch ? `Looks every ${timer.watch.pause / SECOND} seconds until ${date(timer.until)} at ${timer.watch.what}` : `Goes off ${this.when(timer)}`,
		timer.watch?.has && `Until this is in it: ${timer.watch.has}`,
		timer.watch && timer.every && `And again and again without an end, every ${timer.every / MINUTE} minutes`, `Then the session goes on with this:\n${timer.note}`,
	].filter(Boolean).join("\n");

	readonly tool: Tool = {
		name: "continue_later", kind: "session",
		about: "Wakes this session with your note, so that you can end your turn now instead of waiting: in some minutes, at a time, again and again, or as soon as a command, a file or an address says something else. It goes on when Arbor is closed and opened again. Times are by this computer's clock.",
		schema: {
			type: "object", additionalProperties: false,
			properties: {
				note: { type: "string", description: "What you want to do then. Write what you need to know, as if to someone else." },
				minutes: { type: "number", description: "In so many minutes. With something to wait for: give up after so many, a day when left out." },
				at: { type: "string", description: 'At this time: "18:05", or "2026-12-31 18:05".' },
				every: { type: "number", description: "Again and again after so many minutes, until it is stopped. With something to wait for: the pause between two looks." },
				command: { type: "string", description: `Waits until this command says something else than now. It runs again and again in the session's folder, by ${process.platform === "win32" ? "cmd.exe" : "sh"}, a minute each time at most, so it must change nothing.` },
				file: { type: "string", description: "Waits until this file is there, changes or goes." },
				url: { type: "string", description: "Waits until this address answers something else than now." },
				has: { type: "string", description: "With one of these three: waits until this text is in it, not for any change." },
				stop: { type: "string", description: 'Ends a timer instead, by its id, or "all" of this session.' },
			},
		},
		check: async (args, context) => {
			if (text(args, "stop")) return { title: `Stop the timer ${text(args, "stop")}`, inPlan: true };
			const timer = this.read(args, context);
			const { watch } = timer;
			const needs: Need[] = [];
			// What a command does can't be known here, and it runs while nobody looks.
			if (watch?.kind === "command") needs.push({ beyond: true, why: `Runs this command every ${watch.pause / SECOND} seconds until ${date(timer.until)}`, always: true });
			if (watch?.kind === "url") {
				const place = await placeOf(watch.what);
				// Else nobody asks about these: a need for Secure alone.
				if (context.session.asking === "secure" && (place.kind !== "web" || !context.session.browser)) needs.push({ why: `Asks ${place.name} again and again`, beyond: true });
				if (place.kind === "near") needs.push(forSite(place, `Asks ${place.name}, in your own network, again and again`));
			}
			const real = watch?.kind === "file" ? realOf(watch.what) : "";
			const isOut = watch?.kind === "file" && outside(real, realOf(context.session.folder)) && !context.host.attached(context.session.id).includes(watch.what);
			if (isOut && context.session.asking === "secure") needs.push({ why: `Looks again and again at ${watch.what}`, beyond: true });
			if (isFar(real)) needs.push(forFar(real, "Looks again and again at"));
			// Whether a text is in it tells what is in it.
			else if (isOut && watch.has) needs.push({ why: `Looks for a text in ${watch.what}, outside of the session's folder` });
			return {
				title: `Go on ${this.when(timer)}`, needs, inPlan: watch?.kind !== "command" || "In Plan mode a timer can't run a command.",
				...(watch?.kind === "command" ? { detail: watch.what, detailKind: "command" as const } : { detail: timer.note }),
			};
		},
		run: async (args, context) => {
			const { id } = context.session;
			const stop = text(args, "stop");
			if (stop) {
				const ends = this.of(id).filter((timer) => stop === "all" || timer.id === stop);
				if (!ends.length && stop !== "all") throw new Error(`This session has no timer ${stop}. ${this.list(id)}`);
				for (const timer of ends) this.remove(timer.id);
				return { ok: true, text: `Stopped: ${ends.length}. ${this.list(id)}` };
			}
			if (this.of(id).length >= MOST) throw new Error(`This session has ${MOST} timers already; stop one first. ${this.list(id)}`);
			const timer = await this.seals.put(context.host.secrets, this.read(args, context));
			if (timer.watch) {
				const seen = await look(timer.watch, context.signal);
				if (timer.watch.has && seen.has) return { ok: true, text: `"${timer.watch.has}" is there already, so no timer was set.` };
				timer.watch.seen = seen.hash;
			}
			this.put(timer, false);
			return { ok: true, text: `Set. You are woken ${this.when(timer)}. End your turn when nothing else is left to do. ${this.list(id)}` };
		},
	};

	private list(session: string): string {
		const all = [...this.known.values()].filter(({ timer }) => timer.session === session)
			.map(({ timer, waits }) => `${timer.id}: ${waits ? `waits for the user's yes. ${waits.why}` : `${this.when(timer)}, ${clip(timer.note, 100)}`}`);
		return all.length ? `The timers of this session:\n${all.join("\n")}` : "This session has no timer now.";
	}
}

function isAlive(pid: string): boolean {
	try {
		return process.kill(Number(pid), 0);
	} catch (error) {
		return (error as NodeJS.ErrnoException).code === "EPERM";
	}
}

/** "18:05" is the next one there is. */
export function clock(given: string, now: number): number {
	const [, day, hour, minute] = /^(?:(\d{4}-\d\d-\d\d)[ T])?(\d{1,2}):(\d\d)$/.exec(given) ?? [];
	const time = new Date(day ? `${day}T00:00` : now);
	time.setHours(Number(hour), Number(minute), 0, 0);
	if (!day && time.getTime() <= now) time.setDate(time.getDate() + 1);
	if (!hour || Number(hour) > 23 || Number(minute) > 59 || Number.isNaN(time.getTime())) throw new Error(`A time is such as 18:05 or 2026-12-31 18:05, not "${given}".`);
	if (time.getTime() <= now) throw new Error(`${given} is over: it is ${date(now)} now.`);
	return time.getTime();
}

/** How it is now. What fails is an answer too: a server that comes up, or goes, is a change. */
async function look(watch: Watch, signal?: AbortSignal): Promise<{ hash: string; has: boolean; text: string }> {
	const { kind, what, folder, has } = watch;
	const read = {
		command: () => run(what, folder, signal),
		file: async () => {
			try {
				const { mtimeMs, size } = statSync(what);
				return has ? (size > READ ? "" : readFileSync(what, "utf8")) : `${mtimeMs} ${size}`;
			} catch {
				return "";
			}
		},
		url: () => request(what, { signal, silence: 20 * SECOND }).then((reply) => reply.text(READ)).catch((error) => {
			if (signal?.aborted || !(error instanceof NetError)) throw error;
			return error.kind === "refused" ? `${error.status} ${error.body}` : "";
		}),
	}[kind];
	const text = await read();
	return { hash: createHash("sha256").update(text).digest("hex").slice(0, 32), has: has !== "" && text.includes(has), text };
}

/** All that a command says, and how it ended. After a minute it is ended, with all that it has started. */
function run(command: string, cwd: string, signal?: AbortSignal): Promise<string> {
	return new Promise((done, fail) => {
		const child = spawn(command, { cwd, shell: true, windowsHide: true, detached: process.platform !== "win32", stdio: ["ignore", "pipe", "pipe"] });
		let said = "";
		for (const stream of [child.stdout, child.stderr]) stream.setEncoding("utf8").on("data", (piece) => (said = (said + piece).slice(-READ)));
		const kill = () => endAll(child);
		const late = setTimeout(kill, COMMAND);
		signal?.addEventListener("abort", kill, { once: true });
		const end = () => {
			clearTimeout(late);
			signal?.removeEventListener("abort", kill);
		};
		child.on("error", (error) => (end(), fail(error)));
		child.on("close", (code) => {
			end();
			if (signal?.aborted) fail(new Error("Stopped."));
			else done(`${said}${code ? `\n(it ended with ${code})` : ""}`);
		});
	});
}
