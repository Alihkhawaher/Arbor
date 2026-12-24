/** Tools, and what they may ask of the engine. A tool never draws and never talks to a page. */

import type { Changed, Told } from "./changed";
import type { DetailKind, Event, Item } from "./chat";
import type { ModelInfo, ModelRef, Provider, Server, ToolSpec } from "./models";
import type { Setting, SettingValue } from "./settings";
import type { Job, Message, NewSession, Origin, Project, SessionInfo } from "./session";

/** What a tool does, for its mark in the chat. Whether it asks says `Check`, not this. */
export type ToolKind =
	| "read" | "edit" | "command" | "web" | "browser" | "mcp" | "connector" | "media" | "memory" | "session" | "question";

/** The arguments as the model gave them, an object; not yet looked at. */
export type Args = Record<string, unknown>;

export interface Tool extends ToolSpec {
	kind: ToolKind;
	also?: string[]; // Names of older chats and of other programs' tools that mean this one. They are offered to no model.
	outside?: boolean; // Whether what it gives comes from outside, where its kind says it wrongly: ask `isOutside`. `ToolContext.outside` has what follows.
	mostChars?: number; // What the model reads of a result, 8,000 when missing: its start and end, and the file with the rest.
	/** The arguments as the tool will take them, under its schema's own names: for a hook, which looks for these. Missing: they are so already. */
	named?(args: Args): Args;
	/** What this call would do. The engine asks it before every run; it changes nothing. A throw is the call's result, as in `run`. */
	check(args: Args, context: ToolContext): Check | Promise<Check>;
	/** Does it. A throw is a failed result: its message goes to the model. Ends soon after `context.signal`. */
	run(args: Args, context: ToolContext): Promise<ToolResult>;
}

/** What a call would do: the row in the chat, the question to the user, and what may run beside it. */
export interface Check {
	title: string; // One line, e.g. "Edit src/main.ts".
	detail?: string; detailKind?: DetailKind; // What the user says yes to: the command, or the change as a unified diff.
	inPlan: true | string; // True: it may run in Plan mode. Else the words that refuse it there, for the model; nobody is asked.
	changes?: string[]; // Files. Calls that share none run side by side (none at all: it only reads); without this it runs alone.
	needs?: Need[]; // Empty or missing: it runs without a question.
	to?: string[]; // Where it sends something, also where that needs no yes: `ToolItem.to`.
}

/**
 * One reason why a call wants the user's yes. The engine passes over those that are settled (Bypass, a switch, a lasting yes) and
 * asks once for all that are left. The rules are in `docs/asking.md`; here is what they need.
 */
export interface Need {
	/** As the user reads it: "Changes files", "Pushes to github.com/a/b, which is public". What it names may follow, one in a line. */
	why: string;
	always?: boolean; // It asks in Bypass too: what is lost has no copy, or something leaves this computer.
	inPerson?: true; // Only whoever looks at it now can say yes, no answer given beforehand (`arbor -p --allow`): a guard of theirs doesn't run.
	allowedBy?: string; // The key of a switch in the settings which, when on, is the yes.
	/** What a lasting yes is for. Missing: it asks each time. */
	again?: {
		keys: string[]; // All of them must have been allowed, e.g. ["command:npm test", "command:git commit"]. See `Host.allowed`.
		label: string; // After "Don't ask again": "for `npm test` in this project".
		until: "session" | "project" | "ever";
	};
	once?: boolean; // A plain yes is lasting as well, until the session ends: once for each place that something is sent to.
	instead?: string; // In Bypass this goes to the model in place of a question to the user: a way that loses nothing.
}

export interface ToolResult {
	ok: boolean;
	text: string; // What the model reads: plain text, no JSON around it.
	files?: string[]; // Media for a model that takes it, and for the row.
	session?: string; // The session it started or wrote to.
	left?: true; // `ToolItem.left`.
}

const OUTSIDE: ToolKind[] = ["web", "browser", "mcp", "connector"];
/** Whether what this tool gives comes from outside. By its kind, so that no part can forget to say it. */
export const isOutside = ({ kind, outside }: Pick<Tool, "kind" | "outside">) => outside ?? OUTSIDE.includes(kind);

/** One call of a tool. */
export interface ToolContext {
	session: SessionInfo; // As it is now: its folder, its mode.
	foreign: boolean; // Words from elsewhere are in this turn: what a tool starts now wakes the session as "elsewhere", too.
	/**
	 * A result from outside (`isOutside`) came in since the user's last message that began a turn, here or in a session whose words are in this
	 * one. Neither what they write while it runs ends that, nor a chat made shorter, nor a message after a failed turn in which no answer had
	 * dealt with the result yet. What lasts for other sessions, the user's rules and the shared skills, then asks in Bypass, too.
	 */
	outside: boolean;
	signal: AbortSignal; // The user's stop.
	host: Host;
	output(text: string): void; // Shows more output while it runs.
	ask(question: string, options: string[]): Promise<string | null>; // Asks the user and waits; null when the turn was stopped.
	askSecret(name: string, why: string): Promise<boolean>; // The user types it into the vault, or not. No tool sees it.
	/**
	 * What it changed, as it happens and as often as it does. It counts also when the call fails or is stopped, and after its end, for a command
	 * left running; once the session is deleted it is dropped. For now only what the user is told of: the shared skills.
	 */
	did(what: { changed?: (Changed | Told)[] }): void;
}

/** What a part may ask of the engine at any time. */
export interface Host {
	readonly data: string; // The folder where Arbor keeps everything. Each part keeps to a folder of its own in it.
	setting(key: string): SettingValue; // Its value now; a key that isn't in the table is a fault in the program.
	readonly secrets: Secrets;

	sessions(): SessionInfo[];
	projects(): Project[];
	items(session: string): Promise<Item[]>; // All of its chat, whole, read from the disk; no page gets it by this. One at a time.
	/** Gives a session a message that its user didn't write: at the running turn's next step, else in a new turn. */
	send(session: string, message: Message, from: Origin): Promise<void>;
	/** Starts a session with its first message. It reports back to its parent by a tool, not by this. Fails, and leaves none, without a folder or a model. */
	start(session: NewSession, message: Message, from: Origin): Promise<SessionInfo>;
	/** Something runs beside the session, and will `send` at its end. `stop`: the user's stop. Call what this returns when it is over. */
	addJob(session: string, job: Job, stop: () => void): () => void;
	note(session: string, text: string): void; // A line in the chat for the user; the model doesn't read it.

	allowed(session: string, key: string): boolean; // Whether the user's lasting yes to this key counts in this session now.
	attached(session: string): string[]; // The files the user gave the session with their messages: reading them asks nothing.

	/** One question to a model outside of any session. Null: the session's own model, or the settings'. */
	complete(model: ModelRef | null, message: Message, signal: AbortSignal, session?: string): Promise<string>;
	providers(): Provider[];
	server(provider: string): Promise<Server | null>; // With its secrets, for a tool that uses the same server.
	models(provider: string): Promise<ModelInfo[]>; // What it offers, from the engine's own list.

	tell(event: Event): void; // Tells the pages. Parts use "changed" and "frame"; the others are the engine's.
}

/** The vault, for the program itself; pages have `Vault`. `src/connect` does it. Every reading is in the vault's log, with `who`. */
export interface Secrets {
	get(name: string, who: string): Promise<string | null>;
	set(name: string, value: string | null, who: string): Promise<void>; // Null removes it.
	names(): Promise<string[]>;
	/**
	 * The text with a mark in place of every hidden value of the vault, also of what asks each time. Fewer than four characters stay, as a
	 * card's code, and fewer than eight go only as a whole word. It is no reading: the log has nothing of it. Fails when not all can be read.
	 * No model hears whether something was found: it could try its guesses.
	 */
	hide(text: string): Promise<string>;
}

/** What a part gives the engine: its tools, its settings, and what it wants to know. */
export interface ToolSource {
	settings?: Setting[];
	start?(host: Host): void; // Once, before anything else but `settings`. Returns at once: what is slow begins at its first use.
	/** Waited for before `tools`, at the start of a turn: for an answer that is under way. Ends after about 2 seconds at the latest. */
	ready?(session: SessionInfo): Promise<void>;
	/** The tools for a session, asked at the start of a turn. The engine keeps what a chat began with, so that its cache holds. */
	tools(session: SessionInfo): Tool[];
	prompt?(session: SessionInfo): Promise<string>; // More for the system prompt of a new session, e.g. the skills there are.
	turnEnded?(session: SessionInfo, items: Item[]): void; // A turn ended: the items it added, the message that began it first. Returns at once.
	sessionGone?(session: string): void;
	changed?(what: "providers" | "settings"): void; // The user changed these. Returns at once.
	stop?(): Promise<void>; // The program ends: processes are stopped, files closed.
}

/** A file, from the session's folder on, that a restore left as it is: something else changed it, or it is unclear who did. */
export interface Stayed { path: string; why: "changed" | "unclear" }

/** The files as they were before each message. `src/tools` does it, the engine says when. */
export interface Checkpoints {
	/** Before the first request that answers this message. Gives what the user should know: a file left out, none possible. */
	make(session: SessionInfo, item: number, signal: AbortSignal): Promise<string | null>;
	/** Takes back what the session itself did to the files since then; gives what stayed. Fails when there is no copy. */
	restore(session: SessionInfo, item: number): Promise<Stayed[]>;
	undo(session: SessionInfo): Promise<Stayed[]>; // Takes the last restore back, once, by the same rule.
	forget(session: string): Promise<void>;
}

export type ShellKind = "powershell" | "bash";
/** Commands that no model wrote: the user's hooks. `src/tools` runs them with the environment that its own tool gives. */
export interface CommandRunner {
	shell(): Promise<ShellKind>; // What the setting for commands means now. Fails when there is no shell.
	/**
	 * Runs it in this shell and the session's folder, with `input` on its stdin. Ends with all it started: at its end, when its time is
	 * up, and at the stop. Fails only when this shell isn't there or can't be started.
	 */
	run(command: string, how: { shell: ShellKind; session: SessionInfo; input: string; seconds: number; most: number; signal: AbortSignal }): Promise<{
		code: number | null; // Null: it was ended, by the signal or as its time was up.
		late: boolean; // Its time was up.
		out: string; error: string; // At most `most` characters of each; the rest is read and dropped.
	}>;
}
