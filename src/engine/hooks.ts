/**
 * The user's own commands that Arbor runs by itself: before and after a call, with a message, and at the end of the work. Their
 * files have the form that Claude Code gave them. They can make Arbor stricter, never looser: a hook stops a call or lets the user
 * be asked, and all other questions come all the same. Nothing of a file runs before the user said yes to exactly this text, and to
 * the project's files that its commands name, as they are. They are no lock: when a hook fails, the work goes on without it. But one
 * that looks at calls and had a yes isn't switched off by a change: until there is a yes to it again, the user is asked about each call.
 */

import { createHash } from "node:crypto";
import { readFileSync, statSync } from "node:fs";
import { isAbsolute, join, relative, resolve } from "node:path";
import { type Args, type Need, OUTPUT_KEPT, type Tool, type ToolItem, type ToolResult } from "../api";
import { isIn, tooLate } from "./calls";
import { reason } from "./disk";
import { foldersOf, titleOf } from "./prompt";
import { samePath } from "./store";
import { type Turn, untilStop } from "./turn";

const EVENTS = ["PreToolUse", "PostToolUse", "UserPromptSubmit", "Stop"] as const;
type HookEvent = (typeof EVENTS)[number];

interface Hook { event: HookEvent; matcher: string; fits(names: string[]): boolean; command: string; seconds: number; key: string }
/** What the user says yes to: a file with exactly this in it. */
interface Mark { path: string; hash: string }
interface End { hook: Hook; code: number | null; out: string; error: string }
interface HookFile { path: string; own: boolean; hash: string; hooks: Hook[]; odd: string[] }

/** `name`: as the model wrote it. */
interface HookedCall { tool: Tool; name: string; args: Args; changes: string[] | undefined }
const namesOf = ({ tool, name }: HookedCall) => [tool.name, name, ...(tool.also ?? [])];

const SECONDS = 60;
const LONGEST = 86_400;
/** Of what a hook says is read, and of that goes to a model. */
const READ = 100_000;
const TOLD = 10_000;
/** So often in a row a hook may keep the model from ending. */
const MOST_ENDS = 3;
const RUN = "Run them";
const NOT_NOW = "Not now";
const COVERS = "A yes is to all of them and to the files they name, as these are now, but not to what those load.";
/** Without these a hook would do something else than its writer meant. */
const DECIDES = ["args", "if", "shell"];

const isFields = (value: unknown): value is Record<string, unknown> =>
	typeof value === "object" && value !== null && !Array.isArray(value);

/** A list of whole names, or else a regular expression that may fit anywhere in one; small and capital letters are alike. */
function matching(matcher: string): (names: string[]) => boolean {
	if (!matcher || matcher === "*") return () => true;
	if (/^[\w\-\s,|]+$/.test(matcher)) {
		const wanted = matcher.split(/[|,]/).map((name) => name.trim().toLowerCase());
		return (names) => names.some((name) => wanted.includes(name.toLowerCase()));
	}
	const pattern = new RegExp(matcher, "i");
	return (names) => names.some((name) => pattern.test(name));
}

/** What such a file holds; `odd`: what of it Arbor passes over. */
export function parseHooks(text: string): { hooks: Hook[]; odd: string[] } {
	const hooks: Hook[] = [];
	const odd = new Set<string>();
	const others = (value: Record<string, unknown>, known: string[]) => {
		for (const name of Object.keys(value)) if (!known.includes(name)) odd.add(`the field "${name}"`);
	};
	let all: unknown;
	try {
		all = JSON.parse(text.replace(/^\uFEFF/, ""));
	} catch (error) {
		return { hooks, odd: [`all of it, as it isn't valid JSON (${reason(error)})`] };
	}
	if (!isFields(all) || !isFields(all.hooks)) return { hooks, odd: ['all of it, as it has no "hooks": { … }'] };
	others(all, ["hooks"]);
	for (const [event, groups] of Object.entries(all.hooks)) {
		const known = EVENTS.find((one) => one === event);
		if (!known) odd.add(`the event "${event}"`);
		else if (!Array.isArray(groups)) odd.add(`"${event}", which must be a list`);
		else for (const group of groups) {
			if (!isFields(group) || !Array.isArray(group.hooks)) {
				odd.add(`an entry of "${event}" without a list "hooks"`);
				continue;
			}
			others(group, ["matcher", "hooks"]);
			const matcher = group.matcher ?? "";
			let fits: Hook["fits"];
			try {
				if (typeof matcher !== "string") throw new Error();
				fits = matching(matcher);
			} catch {
				odd.add(`an entry of "${event}" with the matcher ${JSON.stringify(matcher)}, which is no pattern`);
				continue;
			}
			for (const hook of group.hooks) {
				if (!isFields(hook) || hook.type !== "command") odd.add(`the type ${JSON.stringify(isFields(hook) ? hook.type : hook)}`);
				else if (typeof hook.command !== "string" || !hook.command.trim()) odd.add(`a hook of "${event}" without a command`);
				else {
					const { command, timeout } = hook;
					const decides = DECIDES.find((name) => name in hook);
					if (decides) {
						odd.add(`the hook \`${visible(command)}\`, as Arbor doesn't know its field "${decides}"`);
						continue;
					}
					others(hook, ["type", "command", "timeout"]);
					const isTime = typeof timeout === "number" && timeout > 0;
					if (timeout !== undefined && !isTime) odd.add(`the timeout ${JSON.stringify(timeout)}`);
					const seconds = isTime ? Math.min(timeout, LONGEST) : SECONDS;
					hooks.push({ event: known, matcher, fits, command, seconds, key: `${event} ${command}` });
				}
			}
		}
	}
	return { hooks, odd: [...odd] };
}

/** As it stands there: what a page would hide, or show in another order, is written out. */
const visible = (text: string) =>
	text
		.replace(/[^\S\n]{20,}/g, (run) => `[${run.length} spaces]`)
		.replace(/[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/gu, (one) =>
			one === "\n" ? "\n    " : one === "\t" ? one : `\\u{${one.codePointAt(0)?.toString(16)}}`,
		);

const listed = ({ hooks }: HookFile) =>
	hooks.map(({ event, matcher, command }) => `${event}${matcher ? ` (${visible(matcher)})` : ""}: ${visible(command)}`).join("\n");

const hashOf = (bytes: Buffer) => createHash("sha256").update(bytes).digest("hex");

/** What a system or a program adds to a name by itself. */
const ENDS = ["", ".js", ".cmd", ".bat", ".ps1", ".exe"];

/** In place of a hash: a file that had a yes and isn't there. Before a hash: a hooks file whose end the user was told of. */
const GONE = "gone";

/**
 * The project's files that a command names, as they are now. What it only writes to (`> file`) is none of them. `agreed`: those
 * with a yes, as one of them counts also when it isn't there any more.
 */
export function filesOf(command: string, folder: string, agreed: Record<string, string> = {}): Mark[] {
	const top = foldersOf(folder)[0];
	const read = command.replace(/>>?\s*(?:"[^"]*"|'[^']*'|[^\s;&|]+)/g, " ");
	const quoted = [...read.matchAll(/"([^"]*)"|'([^']*)'/g)].map((match) => match[1] ?? match[2]);
	const words = [...quoted, ...read.split(/[\s"'`]+/), ...read.split(/[\s"'`;&|<>()=,]+/)];
	const found = new Map<string, Mark>();
	for (let word of new Set(words)) {
		// A variable before the path is taken for the folder.
		word = word.replace(/^(?:\$\(pwd\)|\$\{?[\w:]+\}?|%\w+%)[\\/]/i, "./");
		if (process.platform === "win32") word = word.replace(/^\/([a-z])\//i, "$1:/");
		for (const end of ENDS) {
			const path = resolve(folder, word + end);
			const inside = relative(top, path);
			if (inside.startsWith("..") || isAbsolute(inside) || found.has(samePath(path))) continue;
			try {
				if (statSync(path, { throwIfNoEntry: false })?.isFile()) found.set(samePath(path), { path, hash: hashOf(readFileSync(path)) });
				else if (samePath(path) in agreed) found.set(samePath(path), { path, hash: GONE });
			} catch {
				found.set(samePath(path), { path, hash: "can't be read" });
			}
		}
	}
	return [...found.values()];
}

const short = (text: string, most: number) => (text.length > most ? `${text.slice(0, most)}\n[cut here]` : text);

/**
 * Of the hooks of all sessions, and the calls that change a file of theirs: these wait for each other. The files are compared with
 * the user's yes before a hook runs, but its shell reads them a while later.
 */
export class Gate {
	readonly #under = { hook: new Set<Promise<unknown>>(), change: new Set<Promise<unknown>>() };

	async pass<T>(as: "hook" | "change", work: () => Promise<T>, signal: AbortSignal): Promise<T> {
		const others = this.#under[as === "hook" ? "change" : "hook"];
		while (others.size) await untilStop(Promise.allSettled(others), signal);
		const own = work();
		this.#under[as].add(own);
		return own.finally(() => this.#under[as].delete(own));
	}
}

/** The hooks of one turn, as their files were at its beginning. */
export class Hooks {
	#hooks: (Hook & { file: HookFile })[] = [];
	/** Of the files that the user hasn't answered about yet. */
	#open: Hook[] = [];
	#loaded = false;
	/** The question about a file that waits: calls side by side need only one. */
	readonly #asking = new Map<HookFile, Promise<boolean>>();

	constructor(private readonly turn: Turn) {}

	/** Whether a hook looks at this, or may do so after the user's answer. */
	has(event: HookEvent): boolean {
		return [...this.#hooks, ...this.#open].some((hook) => hook.event === event);
	}

	// ---- The files

	async load() {
		if (this.#loaded) return;
		this.#loaded = true;
		const open: HookFile[] = [];
		for (const file of this.#files()) {
			// Back as it was at the yes: that still counts.
			if (file.hooks.length && this.#yes[samePath(file.path)] === `${GONE} ${file.hash}`) this.#keep(file.path, file.hash);
			if (file.hooks.length && !this.#isAgreed(this.#marks(file))) open.push(file);
			else this.#take(file);
		}
		this.#open = open.flatMap(({ hooks }) => hooks);
		for (const file of open) {
			if (await this.#allowed(file)) this.#take(file);
			else this.#hooks.push(...file.hooks.filter((hook) => this.#isGuard(hook, file)).map((hook) => ({ ...hook, file })));
		}
		this.#open = [];
	}

	#files(): HookFile[] {
		const { core } = this.turn;
		const own = join(core.store.data, "hooks.json");
		const paths = [own, ...foldersOf(this.turn.info().folder).map((folder) => join(folder, ".arbor", "hooks.json"))];
		const files: HookFile[] = [];
		for (const path of paths) {
			if (files.some((file) => samePath(file.path) === samePath(path))) continue;
			const isThere = statSync(path, { throwIfNoEntry: false }) !== undefined;
			if (!isThere && !(samePath(path) in this.#yes)) continue;
			let file: HookFile = { path, own: path === own, hash: isThere ? "" : GONE, hooks: [], odd: [] };
			if (isThere) try {
				const bytes = readFileSync(path);
				file = { ...file, hash: hashOf(bytes), ...parseHooks(bytes.toString("utf8")) };
				// The user could not be shown what they say yes to.
				if (listed(file).length > OUTPUT_KEPT) file = { ...file, hooks: [], odd: ["all of it, as it is too long"] };
			} catch (error) {
				file.odd.push(`all of it, as it can't be read (${reason(error)})`);
			}
			files.push(file);
		}
		return files;
	}

	#take(file: HookFile) {
		const { path, hash, hooks, odd } = file;
		this.#hooks.push(...hooks.map((hook) => ({ ...hook, file })));
		const passes = `Arbor passes over some of ${path}: ${odd.join("; ")}.`;
		const before = this.#yes[samePath(path)];
		if (hooks.length || !before || before.startsWith(GONE)) {
			if (odd.length) this.#once(`${path} ${hash}`, passes);
			return;
		}
		const why = odd.length ? passes : hash === GONE ? `${path} isn't there.` : `${path} has none.`;
		this.#once(`${path} ${GONE}`, `Hooks that you said yes to are gone, and nothing of them runs any more: ${why}`);
		// A chat of the user's own has told it: others needn't.
		if (!this.turn.info().parent) this.#keep(path, `${GONE} ${before}`);
	}

	/** One that looks at calls, where the user has said yes to its file once: a change doesn't switch it off. */
	#isGuard({ event }: Hook, { path }: HookFile): boolean {
		return event === "PreToolUse" && samePath(path) in this.#yes;
	}

	/** What the user said yes to: the hash of each file, by its path. */
	get #yes() {
		return this.turn.core.store.hooks.get();
	}

	#keep(path: string, hash: string) {
		try {
			this.turn.core.store.hooks.change((all) => ({ ...all, [samePath(path)]: hash }));
		} catch {
			// The disk is busy: the next turn does it.
		}
	}

	#once(key: string, text: string) {
		const { talk } = this.turn;
		if (talk.toldOfHooks.has(key)) return;
		talk.toldOfHooks.add(key);
		this.turn.note(text);
	}

	#marks({ path, hash, hooks }: HookFile, of = hooks): Mark[] {
		return [{ path, hash }, ...of.flatMap(({ command }) => filesOf(command, this.turn.info().folder, this.#yes))];
	}

	#isAgreed(marks: Mark[]): boolean {
		const agreed = this.#yes;
		return marks.every(({ path, hash }) => agreed[samePath(path)] === hash);
	}

	/** Whether these hooks of a file may run now, with the user's yes where there is none to them as they are. */
	async #allowed(file: HookFile, hooks = file.hooks): Promise<boolean> {
		// They may change again while the question stands.
		while (!this.#isAgreed(this.#marks(file, hooks))) {
			let asking = this.#asking.get(file);
			if (!asking) {
				asking = this.#agree(file).finally(() => this.#asking.delete(file));
				this.#asking.set(file, asking);
			}
			if (!(await asking)) return false;
		}
		return true;
	}

	/** Asks the user, in Bypass too. A no counts for this session and those it starts, until one of the files is another one. */
	async #agree(file: HookFile): Promise<boolean> {
		const { turn } = this;
		const { core, talk, signal } = turn;
		const { path, own } = file;
		const marks = this.#marks(file);
		const refused = `not ${JSON.stringify(marks)}`;
		for (let id: string | null = talk.id; id && core.store.has(id); id = core.store.session(id).parent)
			if (core.talk(id).toldOfHooks.has(refused)) return false;
		const agreed = this.#yes;
		const named = marks.slice(1).map((mark) => {
			const before = agreed[samePath(mark.path)];
			const how = mark.hash === GONE ? " (gone)" : before && before !== mark.hash ? " (changed)" : "";
			return `${visible(relative(turn.info().folder, mark.path))}${how}`;
		});
		const scripts = named.length ? `\n\nFiles they name:\n${[...new Set(named)].join("\n")}` : "";
		const list = `${listed(file)}${scripts}`;
		// The session has no name before its first message is in. One that a hook may stop gives none.
		const first = talk.queue[0]?.message;
		if (first && !turn.info().title && !this.has("UserPromptSubmit")) core.update(talk.id, { title: titleOf(first.text, first.files) });
		const item: ToolItem = {
			type: "tool", id: turn.number(), at: Date.now(), tool: "hooks", kind: "question", state: "running", title: `Hooks in ${path}`,
			detail: list, detailKind: "text", written: 0, ask: null, output: "", files: [], session: null, took: null, cut: false,
		};
		talk.change({ type: "add", item });
		const whose = own ? "Your own hooks, or files they run, are new or were changed"
			: "This project's hooks, or files they run, are new to you or were changed";
		const hasGuard = file.hooks.some((hook) => this.#isGuard(hook, file));
		const without = hasGuard ? " Without a yes Arbor asks you about each call that they look at." : "";
		// The page goes by this form: Arbor's own words, an empty line, then what it shows letter by letter. The first option is the yes.
		const words = `${whose}: commands that Arbor runs by itself from now on, without a question. ${COVERS}${without} Run them?`;
		const question = `${words}\n\n${visible(path)}\n\n${list}`;
		let yes = this.#isAgreed(marks);
		while (!yes) {
			// Another session may ask the same: one answer is enough for both.
			const again = new AbortController();
			core.askingHooks.add(again);
			const ask = { type: "question" as const, question, options: [RUN, NOT_NOW] };
			const answer = await turn.calls.wait(item.id, ask, AbortSignal.any([signal, again.signal]));
			core.askingHooks.delete(again);
			yes = this.#isAgreed(marks);
			if (yes || signal.aborted) break;
			if (answer?.type !== "question") continue;
			if (answer.text.trim() !== RUN) break;
			yes = true;
			core.store.hooks.change((all) => ({ ...all, ...Object.fromEntries(marks.map((mark) => [samePath(mark.path), mark.hash])) }));
			for (const other of core.askingHooks) other.abort();
		}
		const state = yes ? "done" : signal.aborted ? "stopped" : "refused";
		const { type, ask, output, written, cut, ...shown } = item;
		// No call of the model's: it doesn't read this.
		turn.add({ ...shown, t: "result", call: "", state, text: yes ? "They run." : "They don't run.", media: [] });
		turn.check();
		if (!yes) this.#once(refused, `Hooks in ${path} don't run in this session as they are now: nobody said yes to them.`);
		return yes;
	}

	// ---- Running them

	/** Runs all that fit side by side. Gives those that ended with 0 or 2, and with null those that wait for a yes. */
	async #run(event: HookEvent, fields: object, names: string[] = []): Promise<End[]> {
		const { turn } = this;
		const { core, talk, signal } = turn;
		const hooks = this.#hooks.filter((hook) => hook.event === event && (!names.length || hook.fits(names)));
		if (!hooks.length) return [];
		const session = turn.info();
		const bypass = talk.asking === "bypass" && !talk.foreign;
		const input = JSON.stringify({
			session_id: session.id,
			cwd: session.folder,
			permission_mode: session.mode === "plan" ? "plan" : bypass ? "bypassPermissions" : "default",
			hook_event_name: event,
			...fields,
		});
		const ends = await Promise.all(hooks.map(async (hook) => {
			const { command, seconds } = hook;
			const failed = (how: string) =>
				this.#once(hook.key, `A hook of ${event} did not do its work, and Arbor goes on without it: \`${visible(command)}\` ${how}`);
			try {
				const { commands } = core;
				if (!commands) throw new Error("this Arbor can't run hooks");
				const isAgreed = () => this.#isAgreed(this.#marks(hook.file, [hook]));
				const how = { session, input, seconds, most: READ, signal };
				const run = async () => (isAgreed() ? Promise.race([commands.run(command, how), tooLate(signal)]) : "changed");
				let end: Awaited<ReturnType<typeof run>>;
				do {
					if (!(await this.#allowed(hook.file, [hook])))
						return this.#isGuard(hook, hook.file) ? [{ hook, code: null, out: "", error: "" }] : [];
					end = await core.gate.pass("hook", run, signal);
				} while (end === "changed");
				if (!end || signal.aborted) return [];
				const { code, late, out, error } = end;
				if (code === 0 || code === 2) return [{ hook, code, out: out.trim(), error: error.trim() }];
				failed(late ? `took longer than ${seconds} s.` : `ended with ${code}. ${short(error.trim(), 500)}`);
			} catch (error) {
				if (!signal.aborted) failed(`could not be started: ${reason(error)}`);
			}
			return [];
		}));
		turn.check();
		return ends.flat();
	}

	#why(ends: End[]): string | null {
		const blocked = ends.filter(({ code }) => code === 2);
		if (!blocked.length) return null;
		return short(blocked.map(({ hook, error }) => error || `\`${hook.command}\` gave no reason.`).join("\n"), TOLD);
	}

	/**
	 * `tool_input` has the schema's own names, whatever the model wrote: a hook looks for these. `tool_files` isn't in Claude Code's
	 * form: the files the call changes, missing when that isn't known.
	 */
	#fields({ tool, args, changes }: HookedCall) {
		const { folder } = this.turn.info();
		let input = args;
		try {
			input = tool.named?.(args) ?? args;
		} catch {
			// The tool will say what is wrong with them.
		}
		return { tool_name: tool.name, tool_input: input, tool_files: changes?.map((path) => resolve(folder, path)) };
	}

	/** Before a call: why it may not run, or what the user must be asked besides. */
	async before(call: HookedCall): Promise<{ no: string | null; needs: Need[] }> {
		const ends = await this.#run("PreToolUse", this.#fields(call), namesOf(call));
		const needs: Need[] = [];
		const refusals = [this.#why(ends)];
		for (const { hook, code, out } of ends) {
			if (code === null) {
				const why = `A guard you agreed to doesn't run: it, or a file it names, was changed or is gone since your yes.\n${visible(hook.command)}`;
				needs.push({ why, always: true, inPerson: true });
			}
			if (code !== 0 || !out.startsWith("{")) continue;
			let said: unknown;
			try {
				said = JSON.parse(out);
			} catch {
				this.#once(hook.key, `A hook of PreToolUse printed what is no JSON, so it decided nothing: \`${visible(hook.command)}\``);
				continue;
			}
			const own = isFields(said) && isFields(said.hookSpecificOutput) ? said.hookSpecificOutput : {};
			const why = short(String(own.permissionDecisionReason ?? "").trim() || `\`${hook.command}\` gave no reason.`, TOLD);
			if (own.permissionDecision === "deny") refusals.push(why);
			if (own.permissionDecision === "ask") needs.push({ why: `A hook wants you to look at it: ${why}`, always: true });
		}
		return { no: refusals.filter(Boolean).join("\n") || null, needs };
	}

	/** After a call that worked: what the model should know besides its result. */
	async after(call: HookedCall, { text, files }: ToolResult): Promise<string | null> {
		const fields = { ...this.#fields(call), tool_response: { text, files: files ?? [] } };
		return this.#why(await this.#run("PostToolUse", fields, namesOf(call)));
	}

	/** With a message: why the model doesn't get it, or what it gets besides. */
	async submit(prompt: string): Promise<{ no: string | null; more: string }> {
		const ends = await this.#run("UserPromptSubmit", { prompt });
		return { no: this.#why(ends), more: short(ends.map(({ out }) => out).filter(Boolean).join("\n"), TOLD) };
	}

	/** Whether this is a file of hooks with a yes, one that they name, or a folder with one: `paths` as `samePath` gives them. */
	areChangedBy(paths: string[]): boolean {
		return paths.some((path) => Object.keys(this.#yes).some((one) => isIn(path, one)));
	}

	/** When the model has ended: why it must go on. */
	async end(): Promise<string | null> {
		const { talk } = this.turn;
		const why = this.#why(await this.#run("Stop", { stop_hook_active: talk.keptOn > 0 }));
		if (why === null) {
			talk.keptOn = 0;
			return null;
		}
		const ends = talk.keptOn >= MOST_ENDS;
		if (!ends) talk.keptOn++;
		this.turn.note(ends ? `A hook would have the model go on once more. After ${MOST_ENDS} times it ends all the same: ${why}` : `A hook has the model go on: ${why}`);
		return ends ? null : why;
	}
}
