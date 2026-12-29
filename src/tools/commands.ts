/** The tool that runs a command line. */

import { randomUUID } from "node:crypto";
import { existsSync } from "node:fs";
import { join } from "node:path";
import type { Args, Host, Message, Need, Origin, SessionInfo, Tool, ToolContext, ToolResult } from "../api";
import { count, isTrue, neededText, oneLine, schema, stopIfAsked } from "./args";
import type { Changes } from "./changes";
import { lookAt, type Look } from "./guard";
import type { Bin } from "./gone";
import { keepFolder, keepGone, keepOwn, settle, type Kept } from "./kept";
import type { Copies } from "./losses";
import type { OwnPrivacy } from "./privacy";
import { Run } from "./run";
import { shellFor, type ShellProgram } from "./shells";
import { survivorsIn, writeDown } from "./survivors";

const EARLY = 3_000; // How long one that is to be left running is watched: most that fail do it at once.
const TAIL = 2_000; // Characters of its output in the message at its end.

interface Left { session: string; stop(): Promise<void> }

/** What the user has to have seen before it runs. */
const warns = ({ session }: ToolContext) => ({ always, final }: Need) => final || (always && session.asking !== "bypass");

export class Commands {
	/** Why each command asked, by session and command: what is new when it runs wasn't seen by anybody. */
	private readonly asked = new Map<string, Set<string>>();
	private readonly left = new Set<Left>();

	constructor(
		private readonly copies: Copies, private readonly changes: Changes, private readonly bin: Bin | null = null,
		private readonly privacy: Pick<OwnPrivacy, "holds"> = { holds: async () => null },
	) {}

	private shell = ({ host }: Pick<ToolContext, "host">) => shellFor(String(host.setting("commands.shell")));

	tool(shell: ShellProgram, seconds: number): Tool {
		return {
			name: "run_shell_command",
			about: `Runs one command line in ${shell.name}, in a new shell that starts in the session's folder: a \`cd\` or a variable ends with it. ${shell.hints}
Nobody can type into it: a login or a prompt fails. One that takes longer than ${count(seconds, "second")} is left running,
	and a message comes when it ends: don't wait for it or look after it.
Read, search, change and delete files with the tools for that. Delete with delete_file, which keeps them in the recycle bin.`,
			schema: schema({
				command: ["string", "The command line."],
				"run_in_background?": ["boolean", "True for what doesn't end by itself, such as a server: it is left running at once."],
			}),
			kind: "command",
			also: ["run_commands", "bash", "shell", "shell_command", "exec_command", "execute_command", "execute_bash", "run",
				"run_command", "run_terminal_cmd", "powershell"],
			check: async (args, context) => {
				const command = neededText(args, "command");
				const { needs, inPlan, changes, to } = await this.look(command, args, context);
				const why = needs.filter(warns(context)).map((need) => need.why);
				this.asked.set(`${context.session.id} ${command}`, new Set(why));
				return { title: oneLine(command), detail: command, detailKind: "command", needs, inPlan, changes, to };
			},
			run: (args, context) => this.run(args, context),
		};
	}

	private look = (command: string, args: Args, context: ToolContext): Promise<Look> =>
		lookAt(command, this.shell(context).kind, context, this.copies, isTrue(args, "run_in_background"), this.bin);

	private async run(args: Args, context: ToolContext): Promise<ToolResult> {
		const { session, host, signal } = context;
		const command = neededText(args, "command");
		const look = await this.look(command, args, context);
		const key = `${session.id} ${command}`;
		const known = this.asked.get(key);
		this.asked.delete(key);
		// Files may have come or changed since the user said yes.
		const fresh = look.needs.filter(warns(context)).find((need) => !known?.has(need.why));
		if (fresh) throw new Error(`Nothing was run, as something has changed since it was looked at: ${fresh.why}. Run it again if it is still right.`);
		const held = look.steps ? await this.privacy.holds(look.steps.all, look.steps.sure, command, context) : null;
		if (held !== null) return { ok: false, text: held };
		const undo = [...look.undo];
		const kept: Kept[] = [];
		const end = async (goesOn = false) => (await Promise.all(kept.map((one) => settle(this.changes, one, context, goesOn)))).filter(Boolean).join(" ");
		const failed = (what: string) => async (error: Error) => {
			await end();
			throw new Error(`Nothing was run: it may ${what}, and no copy of them could be made: ${error.message}`);
		};
		const { copy, over = [], own = [] } = look;
		if (copy.length || over.length) {
			const isHeld = await this.copies.hasGit?.(session) ?? true;
			const hold = async (paths: string[]) => void (isHeld ? undo.push(await this.copies.now(session, paths, signal)) : kept.push(await keepOwn(this.changes, session.id, paths)));
			// Nothing waits for a copy of what is only written over.
			await (over.length ? hold([...copy, ...over]).catch(() => (copy.length ? hold(copy) : undefined)) : hold(copy)).catch(failed("take away files"));
		}
		if (own.length) await keepGone(this.changes, session.id, own).then((one) => kept.push(one), failed("take away files"));
		if (look.keeps) await keepFolder(this.changes, session.id, look.keeps).then((one) => kept.push(one), failed("change the user's skills"));
		const id = randomUUID().slice(0, 8);
		const begin = () => {
			stopIfAsked(context);
			return Run.begin(this.shell(context), command, session, join(host.data, "commands", session.id, `${id}.log`), look.inPlan === true);
		};
		const run = await (async () => begin())().catch(async (error) => {
			await end();
			throw error;
		});
		const start = Date.now();
		let isWaited = true;
		writeDown(() => ({ ...run.started, id, session: session.id, title: oneLine(command), log: run.log, isLeft: !isWaited,
			foreign: context.foreign }), run.over);
		run.onOutput = context.output;
		const stop = () => void run.stop();
		signal.addEventListener("abort", stop, { once: true });
		if (signal.aborted) stop();
		const isLeft = isTrue(args, "run_in_background");
		const most = isLeft ? EARLY : Number(host.setting("commands.timeout")) * 1000;
		let timer: NodeJS.Timeout | undefined;
		const isOver = await Promise.race([
			run.over.then(() => true),
			new Promise<false>((resolve) => {
				timer = setTimeout(resolve, most, false);
			}),
		]);
		clearTimeout(timer);
		signal.removeEventListener("abort", stop);
		run.onOutput = null;
		const text = run.text().trimEnd();
		if (!isOver) {
			isWaited = false;
			const changed = await end(true);
			this.leave(run, id, command, session, context, start, end);
			const why = isLeft ? "It is left running" : `It still runs after ${count(most / 1000, "second")} and is left running`;
			return { ok: true, left: true, text: `${text}\n[${changed ? `${changed} ` : ""}${why}, as process ${run.pid}. All its output goes to ${run.log}. A message comes when it ends: go on with something else, or end your turn.]`.trimStart() };
		}
		const changed = await end();
		if (run.stopped) return { ok: false, text: `${text}\n[${[run.trouble || "The user stopped it.", changed].filter(Boolean).join(" ")}]`.trimStart() };
		const news = undo.filter((line) => !text.includes(/\b[0-9a-f]{40}\b/.exec(line)?.[0].slice(0, 7) ?? "\0"));
		const notes = [run.code ? `Exit code ${run.code}.` : text ? "" : "It ended without output.", ...news, changed].filter(Boolean);
		return { ok: run.code === 0, ...(run.goesOn && { left: true as const }), text: [text, notes.length ? `[${notes.join(" ")}]` : ""].filter(Boolean).join("\n") };
	}

	/** It goes on without the call, and wakes the session at its end. */
	private leave(run: Run, id: string, command: string, session: SessionInfo, context: ToolContext, start: number, end: () => Promise<string>): void {
		const { host, foreign } = context;
		run.keep();
		const left: Left = { session: session.id, stop: async () => {
			await run.stop();
			// Until it is seen to have ended, it counts as one that goes on.
			await Promise.race([run.over, new Promise((resolve) => setTimeout(resolve, 2_000))]);
		} };
		this.left.add(left);
		const title = oneLine(command);
		let isStopped = false;
		const done = host.addJob(session.id, { id, kind: "command", title, since: start, until: null, log: run.log }, () => {
			isStopped = true;
			void run.stop();
		});
		void run.over.then(async () => {
			done();
			const changed = await end();
			// Nobody is there to read it when the program ends or the session is gone.
			if (!this.left.delete(left)) return;
			const how = isStopped ? "was stopped by the user" : run.code === 0 ? "ended well" : run.code === null ? "was stopped"
				: `failed with exit code ${run.code}`;
			const tail = run.tail(TAIL).trim();
			const text = `The command \`${title}\` that was left running ${how}, after ${count(Math.round((Date.now() - start) / 1000), "second")}. ${run.trouble && `${run.trouble} `}${changed && `${changed} `}${tail ? `All its output is in ${run.log}; it ends so:\n${tail}` : "It had no output."}`;
			await this.wake(host, session.id, text, foreign);
		});
	}

	private wake(host: Host, session: string, text: string, foreign: boolean): Promise<void> {
		const message: Message = { text, files: [] };
		const from: Origin = foreign ? { by: "elsewhere", name: "a command left running" } : { by: "itself" };
		return host.send(session, message, from).catch(() => {}); // The session is gone.
	}

	/** Gives each session what outlived an Arbor that was killed, and tells of what ended meanwhile. */
	async findSurvivors(host: Host): Promise<void> {
		for (const survivor of await survivorsIn(join(host.data, "commands"))) {
			const { id, session, title, since, isLeft, foreign, log } = survivor.written;
			if (!host.sessions().some((one) => one.id === session)) continue;
			const hasLog = existsSync(log);
			const output = hasLog ? `Its output until then is in ${log}` : "Its output is lost";
			const tell = async (how: string) => {
				survivor.forget();
				const text = `The command \`${title}\` ${how}. ${output}.`;
				// The model was promised a message only for what it left running.
				if (isLeft) await this.wake(host, session, text, foreign);
				else host.note(session, text);
			};
			if (!survivor.parts.length) {
				await tell("has ended, but Arbor was ended before it: nobody saw how it went");
				continue;
			}
			host.note(session, `The command \`${title}\` still runs, as process ${survivor.parts[0].pid}, though Arbor was ended meanwhile. ${output}.`);
			let isStopped = false;
			const left: Left = { session, stop: () => survivor.stop() };
			this.left.add(left);
			const done = host.addJob(session, { id, kind: "command", title, since, until: null, log: hasLog ? log : null }, () => {
				isStopped = true;
				void left.stop().catch((error: Error) => host.note(session, `The command \`${title}\` wasn't stopped: ${error.message}`));
			});
			void survivor.over().then(async () => {
				done();
				if (this.left.delete(left)) await tell(isStopped ? "was stopped by the user"
					: "that went on while Arbor was ended is over: nobody saw how it went");
				else survivor.forget();
			});
		}
	}

	/** Ends all that a session left running, or all there is. */
	async end(session?: string): Promise<void> {
		const all = [...this.left].filter((left) => session === undefined || left.session === session);
		for (const left of all) this.left.delete(left);
		await Promise.all(all.map((left) => left.stop().catch(() => {})));
	}
}
