/**
 * The user's own commands that Arbor runs by itself: before and after a call, with a message, and at the end of the work. Their
 * files have the form that Claude Code gave them. They can make Arbor stricter, never looser: a hook stops a call or lets the user
 * be asked, and all other questions come all the same. Nothing of a file runs before the user said yes to exactly this text, and to
 * the project's files that its commands name, as they are, in this shell. They are no lock: when a hook fails, the work goes on without
 * it. But a guard, which looks at calls before they run, is never off without a word: when it fails, or was changed since its yes, the
 * user is asked about each call that it is for.
 */

import { createHash } from "node:crypto";
import { readFileSync, statSync } from "node:fs";
import { isAbsolute, join, relative, resolve } from "node:path";
import { type Args, type Need, OUTPUT_KEPT, type ShellKind, type Tool, type ToolResult } from "../api";
import { isIn, tooLate } from "./calls";
import { reason } from "./disk";
import { foldersOf, titleOf } from "./prompt";
import { samePath } from "./store";
import { type Turn, untilStop } from "./turn";

const EVENTS = ["PreToolUse", "PostToolUse", "UserPromptSubmit", "Stop"] as const;
type HookEvent = (typeof EVENTS)[number];

/** `shell`: null for the one of the settings. */
interface Hook {
	event: HookEvent; matcher: string; fits(names: string[]): boolean; command: string; shell: ShellKind | null; seconds: number; key: string;
}
/** What the user says yes to: a file with exactly this in it. */
interface Mark { path: string; hash: string }
/** `no`: why not. `more`: for the model. `halts`: the turn ends. `needs`: what the user must look at, also as a guard didn't. */
interface End { no: string | null; more: string; halts: boolean; needs: Need[] }
const SILENT: End = { no: null, more: "", halts: false, needs: [] };
const more = (ends: End[]) => short(ends.map((end) => end.more).filter(Boolean).join("\n"), TOLD);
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
const COVERS = "A yes is to all of them and to the files they name, as these are now, in the shell that is set now, but not to what those load.";
/** Without these a hook would do something else than its writer meant. */
const DECIDES = ["args", "if"];
const SHELLS: Record<ShellKind, string> = { powershell: "PowerShell", bash: "Bash" };
const KINDS = Object.keys(SHELLS) as ShellKind[];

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

/**
 * What a hook answers in JSON, in all forms of Claude Code's that say no. `odd`: what may be an answer that Arbor doesn't know, `left`: what
 * it leaves out, and that is none.
 */
function readAnswer(event: HookEvent, out: string): { end: End; tells: string; odd: string[]; left: string[] } {
	const end: End = { ...SILENT, needs: [] };
	let all: unknown;
	try {
		all = JSON.parse(out);
	} catch {
		return { end, tells: "", odd: ["it begins like JSON and is none"], left: [] };
	}
	const { continue: goes, stopReason, suppressOutput: _, systemMessage, decision, reason: why, hookSpecificOutput: own, ...others } = all as Record<string, unknown>;
	const { hookEventName: __, permissionDecision, permissionDecisionReason, additionalContext, ...rest } = isFields(own) ? own : {};
	const odd = [...Object.keys(others), ...Object.keys(rest)].map((name) => `the field "${name}"`);
	const know = (name: string, value: unknown, known: unknown[]) => {
		if (value !== undefined && value !== null && !known.includes(value)) odd.push(`"${name}": ${short(JSON.stringify(value), 100)}`);
	};
	know("continue", goes, [true, false]);
	know("decision", decision, ["approve", "block"]);
	know("permissionDecision", permissionDecision, event === "PreToolUse" ? ["allow", "ask", "deny"] : []);
	if (!isFields(own)) know("hookSpecificOutput", own, []);
	const words = (value: unknown) => (typeof value === "string" ? value.trim() : "");
	// "Go no further" is a no to all but the end itself.
	end.halts = goes === false;
	if (end.halts) end.no = words(stopReason) || words(why);
	else if (decision === "block") end.no = words(why);
	else if (permissionDecision === "deny") end.no = words(permissionDecisionReason);
	else if (permissionDecision === "ask")
		end.needs.push({ why: `A hook wants you to look at it: ${short(words(permissionDecisionReason) || "it gave no reason.", TOLD)}`, always: true, final: true });
	const context = words(additionalContext);
	const takes = event === "UserPromptSubmit" || event === "PostToolUse";
	if (takes) end.more = context;
	return { end, tells: words(systemMessage), odd, left: context && !takes ? ['the field "additionalContext"'] : [] };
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
					const shell = KINDS.find((kind) => kind === hook.shell) ?? null;
					if ("shell" in hook && !shell) {
						odd.add(`the hook \`${visible(command)}\`, as Arbor doesn't know its shell ${JSON.stringify(hook.shell)}`);
						continue;
					}
					others(hook, ["type", "command", "timeout", "shell"]);
					const isTime = typeof timeout === "number" && timeout > 0;
					if (timeout !== undefined && !isTime) odd.add(`the timeout ${JSON.stringify(timeout)}`);
					const seconds = isTime ? Math.min(timeout, LONGEST) : SECONDS;
					hooks.push({ event: known, matcher, fits, command, shell, seconds, key: `${event} ${command}` });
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
	hooks.map(({ event, matcher, shell, command }) =>
		`${event}${matcher ? ` (${visible(matcher)})` : ""}${shell ? ` in ${SHELLS[shell]}` : ""}: ${visible(command)}`).join("\n");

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

/** Beside a hooks file in the list of what had a yes: the shell in which its hooks may run, with the file's hash at that yes. */
const inShell = (path: string, kind: ShellKind, named: boolean) => `${path} (${named ? "" : "the settings' "}${kind})`;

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
	/** Whether it is known which there are. */
	loaded = false;
	/** The one of the settings; null when there is none, and `#noShell` says why. */
	#shell: ShellKind | null = null;
	#noShell = "";
	/** The question about a file that waits: calls side by side need only one. */
	readonly #asking = new Map<HookFile, Promise<boolean>>();

	constructor(private readonly turn: Turn) {}

	/** Whether a hook looks at this, or may do so after the user's answer. */
	has(event: HookEvent): boolean {
		return [...this.#hooks, ...this.#open].some((hook) => hook.event === event);
	}

	// ---- The files

	async load() {
		if (this.loaded) return;
		this.loaded = true;
		if (this.turn.info().adviser) return; // What one adds would go to the adviser.
		const open: HookFile[] = [];
		const files = this.#files();
		if (files.length) await this.#findShell();
		for (const file of files) {
			// Back as it was at the yes: that still counts.
			if (file.hooks.length && this.#yes[samePath(file.path)] === `${GONE} ${file.hash}`) this.#keep(file.path, file.hash);
			this.#fillIn(file);
			if (file.hooks.length && !this.#mayRun(file)) open.push(file);
			else this.#take(file);
		}
		this.#open = open.flatMap(({ hooks }) => hooks);
		for (const file of open) {
			if (await this.#allowed(file)) this.#take(file);
			else this.#hooks.push(...file.hooks.filter((hook) => this.#isGuard(hook, file)).map((hook) => ({ ...hook, file })));
		}
		this.#open = [];
	}

	async #findShell() {
		try {
			const { commands } = this.turn.core;
			if (!commands) throw new Error("this Arbor can't run hooks");
			this.#shell = await commands.shell();
		} catch (error) {
			[this.#shell, this.#noShell] = [null, reason(error)];
		}
	}

	/** A yes to an earlier Arbor says nothing of the shell: it is taken for the one of now. It wasn't to hooks that name theirs, which didn't run. */
	#fillIn({ path, hash, hooks }: HookFile) {
		const yes = this.#yes;
		if (!this.#shell || !hooks.length || yes[samePath(path)] !== hash || hooks.some(({ shell }) => shell)) return;
		if (!KINDS.some((kind) => samePath(inShell(path, kind, false)) in yes)) this.#keep(inShell(path, this.#shell, false), hash);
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

	#named(hooks: Hook[]): Mark[] {
		return hooks.flatMap(({ command }) => filesOf(command, this.turn.info().folder, this.#yes));
	}

	#marks({ path, hash, hooks }: HookFile, of = hooks): Mark[] {
		const shells = of.flatMap(({ shell }) => (shell ?? this.#shell ? [inShell(path, shell ?? this.#shell!, shell !== null)] : []));
		return [{ path, hash }, ...this.#named(of), ...[...new Set(shells)].map((shell) => ({ path: shell, hash }))];
	}

	#isAgreed(marks: Mark[]): boolean {
		const agreed = this.#yes;
		return marks.every(({ path, hash }) => agreed[samePath(path)] === hash);
	}

	/** With the user's yes to them as they are, or in Bypass, where nobody is asked and no yes is kept. A no counts there, too. */
	#mayRun(file: HookFile, hooks = file.hooks): boolean {
		return this.#isAgreed(this.#marks(file, hooks)) || (this.turn.info().asking === "bypass" && !this.#isRefused(this.#noTo(file)));
	}

	#noTo(file: HookFile): string {
		return `not ${JSON.stringify(this.#marks(file))}`;
	}

	/** Here, or in the session that started this one. */
	#isRefused(no: string): boolean {
		const { core, talk } = this.turn;
		for (let id: string | null = talk.id; id && core.store.has(id); id = core.store.session(id).parent)
			if (core.talk(id).toldOfHooks.has(no)) return true;
		return false;
	}

	/** Whether these hooks of a file may run now, with the user's yes where one is needed. */
	async #allowed(file: HookFile, hooks = file.hooks): Promise<boolean> {
		// They may change again while the question stands.
		while (!this.#mayRun(file, hooks)) {
			if (await this.turn.core.bypass.read(this.turn.talk.id, this.turn.signal)) continue;
			let asking = this.#asking.get(file);
			if (!asking) {
				asking = this.#agree(file).finally(() => this.#asking.delete(file));
				this.#asking.set(file, asking);
			}
			if (!(await asking)) return false;
		}
		return true;
	}

	/** Asks the user. A no counts for this session and those it starts, until one of the files is another one. */
	async #agree(file: HookFile): Promise<boolean> {
		const { turn } = this;
		const { core, talk, signal } = turn;
		const { path, own } = file;
		const marks = this.#marks(file);
		const refused = this.#noTo(file);
		if (this.#isRefused(refused)) return false;
		const agreed = this.#yes;
		const named = this.#named(file.hooks).map((mark) => {
			const before = agreed[samePath(mark.path)];
			const how = mark.hash === GONE ? " (gone)" : before && before !== mark.hash ? " (changed)" : "";
			return `${visible(relative(turn.info().folder, mark.path))}${how}`;
		});
		const scripts = named.length ? `\n\nFiles they name:\n${[...new Set(named)].join("\n")}` : "";
		const list = `${listed(file)}${scripts}`;
		// The session has no name before its first message is in. One that a hook may stop gives none.
		const first = talk.queue[0]?.message;
		if (first && !turn.info().title && !this.has("UserPromptSubmit")) core.update(talk.id, { title: titleOf(first.text, first.files) });
		const item = turn.question("hooks", `Hooks in ${path}`, list);
		// The file is as it was: is it the shell?
		const before = this.#shell && agreed[samePath(path)] === file.hash && this.#isAgreed(this.#named(file.hooks))
			&& KINDS.find((kind) => kind !== this.#shell && agreed[samePath(inShell(path, kind, false))] === file.hash);
		const whose = this.#shell && before
			? `${own ? "Your own" : "This project's"} hooks would run in ${SHELLS[this.#shell]} now, the shell for commands, and your yes was for ${SHELLS[before]}`
			: own ? "Your own hooks, or files they run, are new or were changed"
			: "This project's hooks, or files they run, are new to you or were changed";
		const hasGuard = file.hooks.some((hook) => this.#isGuard(hook, file));
		const without = hasGuard ? " Without a yes Arbor asks you about each call that they look at." : "";
		// The page goes by this form: Arbor's own words, an empty line, then what it shows letter by letter. The first option is the yes.
		const words = `${whose}: commands that Arbor runs by itself from now on, without a question. ${COVERS}${without} Run them?`;
		const question = `${words}\n\n${visible(path)}\n\n${list}`;
		const isSettled = () => this.#isAgreed(marks) || turn.info().asking === "bypass";
		let yes = isSettled();
		while (!yes) {
			// Another session may ask the same: one answer is enough for both. And the user may choose Bypass meanwhile.
			const again = new AbortController();
			core.askingHooks.set(again, talk.id);
			const ask = { type: "question" as const, question, options: [RUN, NOT_NOW] };
			const answer = await turn.calls.wait(item.id, ask, AbortSignal.any([signal, again.signal]));
			core.askingHooks.delete(again);
			// An answer counts for what it says, also where the user chose Bypass right after it.
			if (answer?.type !== "question") {
				yes = isSettled();
				if (signal.aborted) break;
				continue;
			}
			yes = answer.text.trim() === RUN;
			if (!yes) break;
			core.store.hooks.change((all) => ({ ...all, ...Object.fromEntries(marks.map((mark) => [samePath(mark.path), mark.hash])) }));
			for (const other of core.askingHooks.keys()) other.abort();
		}
		turn.answered(item, yes, yes ? "They run." : "They don't run.");
		if (!yes) this.#once(refused, `Hooks in ${path} don't run in this session as they are now: nobody said yes to them.`);
		return yes;
	}

	// ---- Running them

	/** Runs all that fit side by side, and gives what they said. */
	async #run(event: HookEvent, fields: object, names: string[] = []): Promise<End[]> {
		const { turn } = this;
		const { core, talk, signal } = turn;
		const hooks = this.#hooks.filter((hook) => hook.event === event && (!names.length || hook.fits(names)));
		if (!hooks.length) return [];
		await this.#findShell();
		const session = turn.info();
		const bypass = talk.asking === "bypass";
		const input = JSON.stringify({
			session_id: session.id,
			cwd: session.folder,
			permission_mode: session.mode === "plan" ? "plan" : bypass ? "bypassPermissions" : "default",
			hook_event_name: event,
			...fields,
		});
		const ends = await Promise.all(hooks.map(async (hook) => {
			const { command, seconds } = hook;
			const unseen = (need: Need): End[] => [{ ...SILENT, needs: [{ always: true, final: true, inPerson: true, ...need }] }];
			const failed = (how: string, error = ""): End[] => {
				// In Bypass only a guard of the user's own asks: from their file, or one they said yes to once.
				const isTheirs = hook.file.own || this.#isGuard(hook, hook.file);
				if (event === "PreToolUse" && (!bypass || isTheirs)) {
					const why = `A guard could not do its work: it ${how}\n${visible(command)}${error && `\n${visible(error)}`}`;
					// The user may have seen enough of this one fault; another one asks again.
					return unseen({ why, final: isTheirs || undefined, again: { keys: [`guard:${hook.key} ${how}`], label: "for this guard, while it fails like this", until: "session" } });
				}
				this.#once(hook.key, `A hook of ${event} did not do its work, and Arbor goes on without it: \`${visible(command)}\` ${how} ${error}`);
				return [];
			};
			try {
				const run = async () => {
					if (!this.#mayRun(hook.file, [hook])) return "changed";
					const shell = hook.shell ?? this.#shell;
					if (!shell || !core.commands) throw new Error(this.#noShell);
					return Promise.race([core.commands.run(command, { shell, session, input, seconds, most: READ, signal }), tooLate(signal)]);
				};
				let end: Awaited<ReturnType<typeof run>>;
				do {
					if (!(await this.#allowed(hook.file, [hook])))
						return this.#isGuard(hook, hook.file)
							? unseen({ why: `A guard you agreed to doesn't run: since your yes it, a file it names or the shell for commands was changed.\n${visible(command)}` }) : [];
					end = await core.gate.pass("hook", run, signal);
				} while (end === "changed");
				if (!end || signal.aborted) return [];
				const { code, late, out, error } = end;
				if (code === 0) return this.#read(event, hook, out.trim(), failed);
				if (code === 2) return [{ ...SILENT, no: error.trim() || `\`${command}\` gave no reason.` }];
				return failed(late ? `took longer than ${seconds} s.` : `ended with ${code}.`, short(error.trim(), 500));
			} catch (error) {
				return signal.aborted ? [] : failed(`could not be started: ${reason(error)}`);
			}
		}));
		turn.check();
		return ends.flat();
	}

	/** What a hook printed that ended with 0. `failed`: a guard whose answer Arbor doesn't know has not done its work. */
	#read(event: HookEvent, hook: Hook, out: string, failed: (how: string) => End[]): End[] {
		if (!out.startsWith("{")) return [{ ...SILENT, more: event === "UserPromptSubmit" ? out : "" }];
		const { end, tells, odd, left } = readAnswer(event, out);
		if (end.no === "") end.no = `\`${hook.command}\` gave no reason.`;
		if (tells) this.#once(`${hook.key} ${tells}`, `A hook says: ${short(tells, TOLD)}`);
		if (event === "PreToolUse" && odd.length && end.no === null) return [end, ...failed(`answered what Arbor doesn't know: ${odd.join(", ")}.`)];
		const passed = [...odd, ...left].join(", ");
		if (passed) this.#once(`${hook.key} ${passed}`, `Arbor passes over some of what a hook of ${event} answered, \`${visible(hook.command)}\`: ${passed}.`);
		return [end];
	}

	#why(ends: End[]): string | null {
		return short(ends.map(({ no }) => no).filter((no) => no !== null).join("\n"), TOLD) || null;
	}

	#halt(ends: End[]) {
		if (ends.some(({ halts }) => halts)) this.turn.halted = `A hook ended the turn: ${this.#why(ends)}`;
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
		this.#halt(ends);
		return { no: this.#why(ends), needs: ends.flatMap(({ needs }) => needs) };
	}

	/** After a call that worked: what the model should know besides its result. */
	async after(call: HookedCall, { text, files }: ToolResult): Promise<string | null> {
		const fields = { ...this.#fields(call), tool_response: { text, files: files ?? [] } };
		const ends = await this.#run("PostToolUse", fields, namesOf(call));
		this.#halt(ends);
		return [this.#why(ends), more(ends)].filter(Boolean).join("\n") || null;
	}

	/** With a message: why the model doesn't get it, or what it gets besides. */
	async submit(prompt: string): Promise<{ no: string | null; more: string }> {
		const ends = await this.#run("UserPromptSubmit", { prompt });
		return { no: this.#why(ends), more: more(ends) };
	}

	/** Whether this is a file of hooks with a yes, one that they name, or a folder with one: `paths` as `samePath` gives them. */
	areChangedBy(paths: string[]): boolean {
		return paths.some((path) => Object.keys(this.#yes).some((one) => isIn(path, one)));
	}

	/** When the model has ended: why it must go on. */
	async end(): Promise<string | null> {
		const { talk } = this.turn;
		const all = await this.#run("Stop", { stop_hook_active: talk.keptOn > 0 });
		const why = all.some(({ halts }) => halts) ? null : this.#why(all);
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
